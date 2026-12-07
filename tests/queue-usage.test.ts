import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout } from "node:timers/promises";
import { startBridge } from "../src/local/bridge.js";
import { normalizeConfig } from "../src/agent/config.js";
import { createDemo } from "../src/fixtures/demo.js";
import { PiUsageMeter } from "../src/core/usage.js";
import type { BridgeJob } from "../src/core/bridge-protocol.js";

test("structured job usage survives log rollover, failure, retry and bridge restart", async () => {
  const root = await mkdtemp(join(tmpdir(), "vispaper-queue-usage-"));
  let bridge: Awaited<ReturnType<typeof startBridge>> | undefined, finish: (() => void) | undefined, attempts = 0;
  try {
    await createDemo(join(root, "demo"), "json");
    const report = await readFile(join(root, "demo/report.portable.json"), "utf8");
    const config = normalizeConfig([]), output = join(root, "jobs");
    bridge = await startBridge({ config, output, generate: true, execute: async task => {
      const attempt = ++attempts, meter = new PiUsageMeter();
      meter.add({ input: attempt === 1 ? 20 : 200, cacheRead: attempt === 1 ? 80 : 800, cacheWrite: 0,
        output: attempt === 1 ? 10 : 50, totalTokens: attempt === 1 ? 110 : 1050, cacheReadReported: true });
      task.onUsage(meter.snapshot()); task.onUsage(meter.snapshot());
      if (attempt === 1) {
        meter.add({ input: 100, cacheRead: 0, cacheWrite: 0, output: 20, totalTokens: 120, cacheReadReported: false });
        task.onUsage(meter.snapshot());
      }
      for (let i = 0; i < 70; i++) task.log(`tool progress ${i}`);
      await new Promise<void>((resolve, reject) => { finish = resolve; task.signal.addEventListener("abort", () => reject(new Error("Cancelled")), { once: true }); });
      if (attempt === 1) throw new Error("Fixture failure after metering");
      await mkdir(task.output, { recursive: true }); await writeFile(join(task.output, "report.portable.json"), report);
    } });
    const api = (path: string, method = "GET", value?: unknown) => fetch(`${bridge!.endpoint}/v1/${path}`, { method,
      headers: { Origin: "https://papervis.kevinzonda.com", Authorization: `Bearer ${bridge!.token}`, "Content-Type": "application/json" },
      ...(value ? { body: JSON.stringify(value) } : {}) });
    const created = await (await api("jobs", "POST", { url: "https://example.org/paper.pdf" })).json() as BridgeJob;
    const get = async () => (await (await api(`jobs/${created.id}`)).json()) as BridgeJob;
    const until = async (check: (job: BridgeJob) => boolean) => {
      for (let i = 0; i < 300; i++) { const value = await get(); if (check(value)) return value; await setTimeout(10); }
      throw new Error("Timed out");
    };
    let job = await until(value => value.piUsage?.requests === 2);
    assert.equal(job.logs.length, 50); assert.equal(job.piUsage!.inputTokens, 200); assert.equal(job.piUsage!.cacheReadPercentage, 80);
    assert.equal(job.piUsage!.cacheReportedRequests, 1); finish!();
    job = await until(value => value.status === "failed"); assert.equal(job.piUsage!.outputTokens, 30);
    await api(`jobs/${created.id}/retry`, "POST");
    job = await until(value => value.piUsage?.requests === 3); finish!();
    job = await until(value => value.status === "complete");
    assert.equal(job.piUsage!.inputTokens, 1200); assert.equal(job.piUsage!.outputTokens, 80);
    assert.equal(job.piUsage!.cacheReadPercentage, 80); assert.equal(job.piUsage!.cacheReportedRequests, 2);
    await bridge.close(); bridge = await startBridge({ config, output, generate: false });
    const restored = await get(); assert.deepEqual(restored.piUsage, job.piUsage);
    assert.equal(attempts, 2);
  } finally { await bridge?.close(); await rm(root, { recursive: true, force: true }); }
});
