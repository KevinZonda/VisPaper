import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { createDemo } from "../src/fixtures/demo.js";
import { toBlockNarrative } from "../src/core/content.js";
import { buildTeachingPlan, validateTeachingPlan } from "../src/core/teaching-plan.js";
import { classifyFailure, runStages, type RunEvent } from "../src/core/run-events.js";
import { withTransientRetry } from "../src/agent/retry.js";
import { AgentRun } from "../src/agent/run.js";
import { generateReport } from "../src/agent/generate.js";
import { TaskQueue } from "../src/local/task-queue.js";
import { normalizeConfig } from "../src/agent/config.js";

let root: string, fixture: Awaited<ReturnType<typeof createDemo>>;
before(async () => { root = await mkdtemp(join(tmpdir(), "vispaper-product-runtime-")); fixture = await createDemo(join(root, "fixture"), "json"); });
after(async () => { await rm(root, { recursive: true, force: true }); });

test("transport retries are bounded, cancellable and do not retry factual or validation failures", async () => {
  let calls = 0; const waits: number[] = [];
  assert.equal(await withTransientRetry(async () => { if (++calls < 3) throw new Error("HTTP 429 rate limited"); return "ok"; }, { stage: "analysis", wait: async ms => { waits.push(ms); } }), "ok");
  assert.equal(calls, 3); assert.deepEqual(waits, [600, 1200]);
  calls = 0;
  await assert.rejects(withTransientRetry(async () => { calls++; throw new Error("Review requires correction: network comparison is unsupported"); }, { stage: "review", wait: async () => { throw new Error("Must not wait"); } }), /Review requires correction/);
  assert.equal(calls, 1);
  assert.equal(classifyFailure("Review requires correction; revision limit 2 reached").code, "review");
  const controller = new AbortController(); calls = 0;
  await assert.rejects(withTransientRetry(async () => { calls++; throw new Error("fetch failed"); }, { stage: "analysis", signal: controller.signal,
    wait: async () => { controller.abort(); } }), { name: "AbortError" });
  assert.equal(calls, 1);
});

test("public run events omit arbitrary payloads while the private journal retains audit data", async () => {
  const output = join(root, "event-fixture"), events: RunEvent[] = [];
  await createDemo(output, "json");
  const run = new AgentRun(output, {}, undefined, undefined, event => { events.push(event); });
  await run.init();
  await run.event({ type: "stage_start", stage: "analysis", privatePrompt: "PRIVATE SOURCE", cachePath: "/private/file" });
  assert.ok(!JSON.stringify(events).includes("PRIVATE SOURCE"));
  assert.ok(!JSON.stringify(events).includes("/private/file"));
  assert.ok((await readFile(join(output, "agent-events.jsonl"), "utf8")).includes("PRIVATE SOURCE"));
});

test("headless generation creates evidence-grounded plans and explicit validated checkpoints", async () => {
  const events: RunEvent[] = []; let calls = 0;
  const options = { input: resolve("tests/fixtures/teaching-paper.md"), output: join(root, "checkpoints"), reader: fixture.reader,
    onEvent: (event: RunEvent) => { events.push(event); }, provider: { name: "checkpoint-fixture", async complete(request: any) {
      calls++;
      if (request.stage === "narrative") assert.ok(request.prompt.includes("TEACHING PLAN"));
      return { text: JSON.stringify(request.stage === "narrative" ? toBlockNarrative(fixture.narrative) : fixture.analysis), provider: "fixture", durationMs: 1 };
    } } };
  const report = await generateReport(options);
  assert.ok(report.version === 2 && report.teachingPlan);
  assert.deepEqual(validateTeachingPlan(buildTeachingPlan(report.analysis, report.reader), report.analysis, report.source), []);
  const checkpoint = JSON.parse(await readFile(join(options.output, ".checkpoints/analysis.json"), "utf8"));
  assert.equal(checkpoint.stage, "analysis"); assert.match(checkpoint.cacheKey, /^[a-f0-9]{64}$/);
  await generateReport(options); assert.equal(calls, 2);
  assert.ok(events.some(event => event.type === "checkpoint_restored" && event.stage === "narrative"));
  assert.equal(runStages(events).find(stage => stage.name === "analysis")?.status, "cached");
});

test("queue persists typed events, failure advice and checkpoints across restarts", async () => {
  const directory = join(root, "queue"), config = normalizeConfig([]), runId = randomUUID();
  let queue = new TaskQueue(directory, async (_payload, _signal, _log, _usage, onEvent) => {
    await onEvent({ runId, sequence: 1, at: new Date().toISOString(), type: "stage_start", stage: "analysis" });
    await onEvent({ runId, sequence: 2, at: new Date().toISOString(), type: "checkpoint_saved", stage: "analysis" });
    throw new Error("Review requires correction: unsupported comparison");
  });
  await queue.init(true); queue.start();
  const job = await queue.enqueue("a".repeat(64), "fixture", { input: "fixture", output: join(root, "job"), config, reader: config.reader });
  for (let i = 0; i < 100 && queue.get(job.id)?.status === "running"; i++) await new Promise(done => setTimeout(done, 5));
  assert.equal(queue.get(job.id)?.failure?.code, "review"); assert.deepEqual(queue.get(job.id)?.checkpoints, ["analysis"]);
  await queue.close(); queue = new TaskQueue(directory, async () => "unused"); await queue.init(false);
  assert.equal(queue.get(job.id)?.events?.length, 2); assert.equal(queue.get(job.id)?.failure?.retryable, false);
});
