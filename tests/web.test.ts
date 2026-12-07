import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { startWeb } from "../src/local/web.js";
import { startBridge, type BridgeOptions } from "../src/local/bridge.js";
import { normalizeConfig } from "../src/agent/config.js";
import { createDemo } from "../src/fixtures/demo.js";
import { discoverBridge } from "../src/local/bridge-discovery.js";

async function fixture(run: (root: string, options: BridgeOptions) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "vispaper-web-"));
  try { await run(root, { config: normalizeConfig([]), output: join(root, "output"), stateDirectory: join(root, "state"), generate: true }); }
  finally { await rm(root, { recursive: true, force: true }); }
}
const api = (bridge: Awaited<ReturnType<typeof startBridge>>, path: string) => fetch(`${bridge.endpoint}/v1/${path}`, {
  headers: { Origin: bridge.endpoint, Authorization: `Bearer ${bridge.token}` },
});

test("web opens an existing workspace, keeps one scheduler and never closes its owner", async () => fixture(async (root, options) => {
  const first = await startWeb(options);
  try {
    assert.equal(first.reused, false);
    const discovery = await discoverBridge(options.stateDirectory!);
    assert.equal(discovery!.endpoint, first.endpoint);
    assert.equal((await stat(join(root, "state/bridge.json"))).mode & 0o777, 0o600);
    const second = await startWeb(options);
    assert.equal(second.reused, true); assert.equal(second.endpoint, first.endpoint);
    assert.equal(second.token, first.token);
    await second.close(); assert.equal((await api(first, "session")).status, 200);
    await assert.rejects(startBridge(options), /already in use/);
    const viewer = await startBridge({ ...options, generate: false });
    await viewer.close(); assert.ok(await discoverBridge(options.stateDirectory!));
  } finally { await first.close(); }
  assert.equal(await discoverBridge(options.stateDirectory!), undefined);
  await assert.rejects(readFile(join(root, "state/bridge.json")), /ENOENT/);
}));

test("simultaneous web launches converge on one listener and preserve queued work", async () => fixture(async (_root, options) => {
  const bridges = await Promise.all([startWeb(options), startWeb(options), startWeb(options)]);
  try {
    assert.equal(new Set(bridges.map(bridge => bridge.endpoint)).size, 1);
    assert.equal(bridges.filter(bridge => !bridge.reused).length, 1);
  } finally { for (const bridge of bridges.filter(bridge => bridge.reused)) await bridge.close(); await bridges.find(bridge => !bridge.reused)!.close(); }
}));

test("reused web can open another report and update concurrency without losing history", async () => fixture(async (root, options) => {
  const first = await startWeb(options);
  try {
    await createDemo(join(root, "demo"), "json");
    const second = await startWeb({ ...options, report: join(root, "demo/report.portable.json"), concurrency: 3 });
    assert.ok(new URL(second.localUrl).searchParams.get("book"));
    assert.equal(new URL(second.localUrl).hash.includes("report=initial"), false);
    assert.equal((await (await api(first, "library")).json()).entries.length, 1);
    assert.equal((await (await api(first, "session")).json()).queue.concurrency, 3);
  } finally { await first.close(); }
}));

test("web rejects conflicting explicit settings and ignores stale discovery records", async () => fixture(async (root, options) => {
  const first = await startWeb(options);
  try {
    const config = structuredClone(options.config); config.reader.minutes++;
    await assert.rejects(startWeb({ ...options, config }), /配置不同/);
    const port = Number(new URL(first.endpoint).port);
    await assert.rejects(startWeb({ ...options, port: port === 65535 ? 65534 : port + 1 }), /省略 --port/);
    await assert.rejects(startWeb({ ...options, output: join(root, "different") }, true), /省略 --out/);
    assert.equal((await api(first, "session")).status, 200);
    const path = join(root, "state/bridge.json"), raw = JSON.parse(await readFile(path, "utf8"));
    await writeFile(path, JSON.stringify({ ...raw, owner: `${process.pid}:00000000-0000-0000-0000-000000000000` }));
    assert.equal(await discoverBridge(options.stateDirectory!), undefined);
    await writeFile(path, JSON.stringify({ ...raw, endpoint: "https://example.org" }));
    assert.equal(await discoverBridge(options.stateDirectory!), undefined);
    await writeFile(path, JSON.stringify(raw));
  } finally { await first.close(); }
}));
