import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout } from "node:timers/promises";
import { startBridge, type BridgeOptions } from "../src/local/bridge.js";
import { normalizeConfig } from "../src/agent/config.js";
import { createDemo } from "../src/fixtures/demo.js";
import { LocalLibrary } from "../src/local/library.js";
import { ProviderLimiter } from "../src/agent/provider-limiter.js";
import type { BridgeJob, BridgeSession } from "../src/core/bridge-protocol.js";
import type { AIProvider } from "../src/agent/providers.js";

const origin = "https://papervis.kevinzonda.com";
async function fixture(run: (context: { root: string; report: any; start: (options?: Partial<BridgeOptions>) => ReturnType<typeof startBridge> }) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "vispaper-workspace-"));
  const bridges: Awaited<ReturnType<typeof startBridge>>[] = [];
  try {
    await createDemo(join(root, "source"), "json");
    const report = JSON.parse(await readFile(join(root, "source/report.portable.json"), "utf8"));
    await run({ root, report, start: async options => {
      const bridge = await startBridge({ config: normalizeConfig([]), output: join(root, "jobs"), ...options }); bridges.push(bridge); return bridge;
    } });
  } finally { await Promise.all(bridges.map(bridge => bridge.close())); await rm(root, { recursive: true, force: true }); }
}
function client(bridge: Awaited<ReturnType<typeof startBridge>>) {
  return async (path: string, method = "GET", value?: unknown) => fetch(`${bridge.endpoint}/v1/${path}`, {
    method, headers: { Origin: origin, Authorization: `Bearer ${bridge.token}`, ...(value !== undefined ? { "Content-Type": "application/json" } : {}) },
    ...(value !== undefined ? { body: JSON.stringify(value) } : {}),
  });
}
async function until(check: () => Promise<boolean> | boolean, label: string) {
  for (let i = 0; i < 300; i++) { if (await check()) return; await setTimeout(10); }
  throw new Error(`Timed out: ${label}`);
}

test("queue executes two papers, retains waiting work, deduplicates input and cancels only the selected task", async () => fixture(async ({ root, report, start }) => {
  const started: string[] = [], finish = new Map<string, () => void>(); let active = 0, peak = 0;
  const bridge = await start({ generate: true, execute: async task => {
    const name = new URL(task.input).pathname; started.push(name); active++; peak = Math.max(active, peak);
    try { await new Promise<void>((resolve, reject) => { finish.set(name, resolve); task.signal.addEventListener("abort", () => reject(new Error("Cancelled")), { once: true }); });
      const result = structuredClone(report); result.narrative.title = `Fixture ${name}`;
      await mkdir(task.output, { recursive: true }); await writeFile(join(task.output, "report.portable.json"), JSON.stringify(result));
    } finally { active--; }
  } });
  const api = client(bridge), post = async (name: string) => (await api("jobs", "POST", { url: `https://example.org/${name}.pdf` })).json() as Promise<BridgeJob>;
  const a = await post("a"), b = await post("b"), c = await post("c"), d = await post("d");
  await until(() => started.length === 2, "parallel starts");
  assert.equal((await post("a")).id, a.id);
  assert.equal((await (await api(`jobs/${c.id}`)).json()).status, "queued");
  await api(`jobs/${d.id}/prioritize`, "POST");
  await api(`jobs/${a.id}`, "DELETE");
  await until(() => started.includes("/d.pdf"), "priority start");
  assert.equal((await (await api(`jobs/${b.id}`)).json()).status, "running");
  assert.equal(started.includes("/c.pdf"), false);
  finish.get("/b.pdf")!(); finish.get("/d.pdf")!();
  await until(() => started.includes("/c.pdf"), "next waiting task"); finish.get("/c.pdf")!();
  await until(async () => (await (await api("session")).json() as BridgeSession).queue.running === 0, "all done");
  assert.equal(peak, 2);
  const session = await (await api("session")).json() as BridgeSession;
  assert.equal(session.jobs.find(job => job.id === a.id)!.status, "cancelled");
  assert.equal(session.jobs.filter(job => job.status === "complete").length, 3);
  assert.equal((await (await api("library")).json()).entries.length, 3);
  const persisted = JSON.parse(await readFile(join(root, "jobs/.workspace/queue.json"), "utf8"));
  assert.equal(persisted.jobs.length, 4);
  assert.equal(JSON.stringify(session).includes('"payload"'), false);
  assert.equal(JSON.stringify(session).includes('"command"'), false);
}));

test("pause, restart, interrupted recovery and retry retain queued settings and stage output directories", async () => fixture(async ({ root, report, start }) => {
  const seen: { minutes: number; output: string }[] = [];
  const execute: NonNullable<BridgeOptions["execute"]> = async task => {
    seen.push({ minutes: task.reader.minutes, output: task.output });
    await mkdir(task.output, { recursive: true }); await writeFile(join(task.output, "report.portable.json"), JSON.stringify(report));
  };
  const first = await start({ generate: true, concurrency: 1, execute }); const api = client(first);
  await api("queue", "POST", { paused: true });
  const queued = await (await api("jobs", "POST", { url: "https://example.org/one.pdf", minutes: 19 })).json() as BridgeJob;
  await first.close(); assert.equal(seen.length, 0);
  const file = join(root, "jobs/.workspace/queue.json"), saved = JSON.parse(await readFile(file, "utf8"));
  saved.jobs.push({ ...saved.jobs[0], id: "11111111-1111-4111-8111-111111111111", key: "b".repeat(64), status: "running", payload: { ...saved.jobs[0].payload, output: join(root, "jobs/interrupted") } });
  await writeFile(file, JSON.stringify(saved));
  const second = await start({ generate: true, execute }); const next = client(second);
  const restored = await (await next("session")).json() as BridgeSession;
  assert.equal(restored.queue.paused, true); assert.equal(restored.queue.concurrency, 1);
  assert.equal(restored.jobs.find(job => job.id === queued.id)!.status, "queued");
  assert.equal(restored.jobs.find(job => job.id.startsWith("11111111"))!.status, "interrupted");
  assert.equal((await next("queue", "POST", { concurrency: 0 })).status, 400);
  await next("queue", "POST", { paused: false });
  await until(async () => (await (await next(`jobs/${queued.id}`)).json()).status === "complete", "restored task");
  await next("jobs/11111111-1111-4111-8111-111111111111/retry", "POST");
  await until(() => seen.length === 2, "interrupted retry");
  assert.equal(seen[0]!.minutes, 19); assert.equal(seen[1]!.output, join(root, "jobs/interrupted"));
}));

test("one scheduler owns a workspace while read-only clients can browse history and cannot control tasks", async () => fixture(async ({ report, start }) => {
  const owner = await start({ generate: true }); const api = client(owner);
  await assert.rejects(start({ generate: true }), /already in use/);
  const entry = await (await api("library", "POST", report)).json();
  await api(`library/${entry.id}/reading`, "POST", { opened: true, position: { anchor: "method", label: "04 本文方法", blockIndex: 0, offset: -45, progress: 0.5 }, completed: true });
  const read = client(await start());
  assert.equal((await (await read("library?recent=1")).json()).entries[0].position.anchor, "method");
  assert.equal((await read("queue", "POST", { paused: true })).status, 403);
  assert.equal((await read("jobs", "POST", { url: "https://example.org/a.pdf" })).status, 403);
  assert.equal((await read(`library/${entry.id}/reading`, "POST", { position: { anchor: "method", offset: 0, progress: 99 } })).status, 400);
  assert.equal((await read("library", "POST", { path: "/etc/passwd" })).status, 400);
  await owner.close();
}));

test("local book identity separates reader variants and persists searchable history without depending on original files", async () => fixture(async ({ root, report }) => {
  const directory = join(root, "library"); const one = new LocalLibrary(directory), two = new LocalLibrary(directory);
  const variant = structuredClone(report); variant.reader.language = "en"; variant.narrative.title = "English teaching version";
  const [a, b] = await Promise.all([one.add(report), two.add(variant)]);
  assert.notEqual(a.id, b.id); assert.equal(a.paperId, b.paperId);
  assert.equal((await one.add(report)).id, a.id); assert.equal((await one.list()).length, 2);
  assert.equal((await one.list("English")).length, 1);
  assert.equal((await one.list("窗口检索")).length, 2);
  assert.equal((await one.list("", true)).length, 0);
  await two.reading(a.id, { opened: true, position: { anchor: "method", offset: -25, progress: 0.4 } });
  const again = new LocalLibrary(directory), entry = (await again.list("", true))[0]!;
  assert.equal(entry.opens, 1); assert.equal(entry.completed, false); assert.equal(entry.position!.offset, -25);
  await again.reading(a.id, { completed: true }); assert.equal((await one.list("", true))[0]!.completed, true);
  await rm(join(root, "source"), { recursive: true }); assert.equal((await again.read(a.id)).source.sha256, report.source.sha256);
  await assert.rejects(again.read("../../config"), /not found/);
}));

test("explicit directory import indexes valid reports and does not traverse symlinked directories", async () => fixture(async ({ root, report }) => {
  const selected = join(root, "selected"), outside = join(root, "outside");
  await mkdir(join(selected, "one"), { recursive: true }); await mkdir(outside);
  await writeFile(join(selected, "one/report.portable.json"), JSON.stringify(report));
  const hidden = structuredClone(report); hidden.narrative.title = "Outside selected root";
  await writeFile(join(outside, "report.portable.json"), JSON.stringify(hidden));
  await symlink(outside, join(selected, "linked"));
  const library = new LocalLibrary(join(root, "state"));
  assert.equal((await library.importDirectory(selected)).imported, 1); assert.equal((await library.list()).length, 1);
}));

test("per-connection slots are shared across provider instances, preserve identity, and release cancelled waiters", async () => {
  const limiter = new ProviderLimiter({ shared: 1 }, 2); let running = 0, peak = 0, release!: () => void;
  const provider = (name: string): AIProvider => ({ name, runtime: "pi", cacheKey: "original-cache", sourceBudgetBytes: 90000,
    async complete() { running++; peak = Math.max(peak, running); await new Promise<void>(done => { release = done; }); running--; return { text: "{}", provider: name, durationMs: 1 }; } });
  const first = limiter.wrap(provider("shared")), second = limiter.wrap(provider("shared"));
  assert.equal(first.cacheKey, "original-cache"); assert.equal(first.sourceBudgetBytes, 90000);
  const work = first.complete({ prompt: "one" }); await until(() => running === 1, "first slot");
  const controller = new AbortController(), waiting = second.complete({ prompt: "two", signal: controller.signal });
  controller.abort(); await assert.rejects(waiting); release(); await work;
  const third = second.complete({ prompt: "three" }); await until(() => running === 1, "released slot"); release(); await third;
  assert.equal(peak, 1);
});

test("connection limits wake waiting work when raised and stop replacement work when lowered", async () => {
  const limiter = new ProviderLimiter({}, 1), releases: (() => void)[] = []; let calls = 0;
  const provider = limiter.wrap({ name: "shared", async complete() {
    calls++; await new Promise<void>(done => releases.push(done)); return { text: "{}", provider: "shared", durationMs: 1 };
  } });
  const a = provider.complete({ prompt: "a" }), b = provider.complete({ prompt: "b" }), c = provider.complete({ prompt: "c" });
  await until(() => calls === 1, "initial limit");
  limiter.setDefault(2); await until(() => calls === 2, "raised limit");
  limiter.setDefault(1); releases[0]!(); await a; assert.equal(calls, 2);
  releases[1]!(); await b; await until(() => calls === 3, "replacement after limit satisfied");
  releases[2]!(); await c;
});
