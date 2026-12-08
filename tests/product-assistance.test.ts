import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDemo } from "../src/fixtures/demo.js";
import { toBlockNarrative } from "../src/core/content.js";
import { assistReading } from "../src/agent/assist.js";
import { compareReports } from "../src/core/report-diff.js";
import type { AIProvider } from "../src/agent/providers.js";
import { LocalLibrary } from "../src/local/library.js";
import { startBridge } from "../src/local/bridge.js";
import { normalizeConfig } from "../src/agent/config.js";
import type { BridgeJob } from "../src/core/bridge-protocol.js";

let root: string, fixture: Awaited<ReturnType<typeof createDemo>>;
before(async () => { root = await mkdtemp(join(tmpdir(), "vispaper-product-assist-")); fixture = await createDemo(join(root, "fixture"), "json"); });
after(async () => { await rm(root, { recursive: true, force: true }); });
const provider = (name: string, complete: AIProvider["complete"]): AIProvider => ({ name, complete });
const answer = () => ({ title: "原文约束", paragraphs: [fixture.analysis.claims[0]!.statement], evidenceIds: fixture.analysis.claims[0]!.evidenceIds, pedagogical: true, limitations: [] });
const selection = { libraryId: "a".repeat(64), sectionId: "background", action: "explain" as const };
const accepted = provider("reviewer", async () => ({ text: JSON.stringify({ summary: "supported", issues: [] }), provider: "reviewer", durationMs: 1 }));

test("reading answers require independent review and retain blocking judgments", async () => {
  const writer = provider("writer", async () => ({ text: JSON.stringify(answer()), provider: "writer", durationMs: 1 }));
  const result = await assistReading({ report: fixture, selection, output: join(root, "accepted"), writer, reviewer: accepted });
  assert.equal(result.answer?.title, answer().title);
  let calls = 0;
  const rejected = provider("reviewer", async () => { calls++; return { text: JSON.stringify({ summary: "unsupported", issues: [{ sectionId: "background", severity: "error", category: "factual", message: "Unsupported simplification" }] }), provider: "reviewer", durationMs: 1 }; });
  const output = join(root, "rejected");
  await assert.rejects(assistReading({ report: fixture, selection, output, writer, reviewer: rejected, agent: { maxRevisions: 1 } }), /Review requires correction/);
  assert.equal(calls, 2); await assert.rejects(readFile(join(output, "assistance.json")), /ENOENT/);
  assert.equal(JSON.parse(await readFile(join(output, "review-1.gate.json"), "utf8")).passed, false);
});

test("selected-section revision creates a new checked version and preserves every other section", async () => {
  const sections = toBlockNarrative(fixture.narrative).sections;
  const replacement = structuredClone(sections[0]!); replacement.title += "（更清楚的解释）";
  const result = await assistReading({ report: fixture, selection: { ...selection, action: "rewrite", instruction: "解释清楚" }, output: join(root, "rewrite"), reviewer: accepted,
    writer: provider("writer", async () => ({ text: JSON.stringify(replacement), provider: "writer", durationMs: 1 })) });
  assert.ok(result.report); assert.equal(result.report.version, 2);
  assert.deepEqual(result.report.narrative.sections.slice(1), sections.slice(1));
  const diff = compareReports(fixture, result.report);
  assert.equal(diff.sections[0]?.changed, true); assert.equal(diff.sections.filter(section => section.changed).length, 1);
  const library = new LocalLibrary(join(root, "versions"));
  const old = await library.add(fixture), next = await library.add(result.report);
  assert.notEqual(old.id, next.id); assert.equal((await library.versions(next.id)).length, 2);
  const wrong = structuredClone(result.report); wrong.source.sha256 = "b".repeat(64);
  assert.throws(() => compareReports(fixture, wrong), /同一篇/);
});

test("assistance API pins server-side content, deduplicates completed answers and enforces review configuration", async () => {
  let calls = 0;
  const config = normalizeConfig([{ pipeline: { review: "codex" } }]);
  const bridge = await startBridge({ config, output: join(root, "bridge"), stateDirectory: join(root, "bridge-state"), generate: true,
    assist: async (_task, report, requested) => { calls++; assert.equal(report.source.sha256, fixture.source.sha256); assert.equal(requested.sectionId, "background"); return { answer: answer() }; } });
  const api = async (path: string, method = "GET", data?: unknown) => fetch(`${bridge.endpoint}/v1/${path}`, { method,
    headers: { Origin: bridge.endpoint, Authorization: `Bearer ${bridge.token}`, "Content-Type": "application/json" }, ...(data ? { body: JSON.stringify(data) } : {}) });
  try {
    const entry = await (await api("library", "POST", fixture)).json() as {id: string};
    const body = { ...selection, libraryId: entry.id };
    assert.equal((await api("assistance", "POST", { ...body, arbitraryPrompt: "do something else" })).status, 400);
    let job = await (await api("assistance", "POST", body)).json() as BridgeJob;
    for (let i = 0; i < 100 && ["queued", "running"].includes(job.status); i++) { await new Promise(done => setTimeout(done, 5)); job = await (await api(`jobs/${job.id}`)).json() as BridgeJob; }
    assert.equal(job.status, "complete");
    const repeated = await (await api("assistance", "POST", body)).json() as BridgeJob;
    assert.equal(repeated.id, job.id); assert.equal(calls, 1);
    assert.equal((await (await api(`jobs/${repeated.id}/answer`)).json() as any).answer.title, answer().title);
    assert.equal((await api(`library/${entry.id}/versions`)).status, 200);
    assert.equal((await api(`jobs/${job.id}/retry`, "POST", { from: "review" })).status, 400);
  } finally { await bridge.close(); }
});
