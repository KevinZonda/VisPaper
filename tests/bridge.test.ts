import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { request as httpRequest } from "node:http";
import { startBridge, type BridgeOptions } from "../src/local/bridge.js";
import { normalizeConfig } from "../src/agent/config.js";
import { createDemo } from "../src/fixtures/demo.js";
import { connectionUrl, parseConnection, validateEndpoint, type BridgeJob } from "../src/core/bridge-protocol.js";
import { toBlockNarrative } from "../src/core/content.js";

const origin = "https://papervis.kevinzonda.com";
async function fixture(run: (context: {
  root: string;
  portable: string;
  start: (options?: Partial<BridgeOptions>) => ReturnType<typeof startBridge>;
}) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "vispaper-bridge-"));
  const bridges: Awaited<ReturnType<typeof startBridge>>[] = [];
  try {
    await createDemo(join(root, "report"), "json");
    const portable = await readFile(join(root, "report", "report.portable.json"), "utf8");
    await run({ root, portable, start: async options => {
      const bridge = await startBridge({ config: normalizeConfig([]), output: join(root, "jobs"), ...options });
      bridges.push(bridge); return bridge;
    } });
  } finally {
    await Promise.all(bridges.map(bridge => bridge.close()));
    await rm(root, { recursive: true, force: true });
  }
}
function client(bridge: Awaited<ReturnType<typeof startBridge>>) {
  return (path: string, init: RequestInit = {}) => fetch(`${bridge.endpoint}/v1/${path}`, {
    ...init, headers: { Origin: origin, Authorization: `Bearer ${bridge.token}`, ...init.headers },
  });
}
async function terminal(api: ReturnType<typeof client>, id: string): Promise<BridgeJob> {
  for (let i = 0; i < 200; i++) {
    const job = await (await api(`jobs/${id}`)).json() as BridgeJob;
    if (job.status !== "running" && job.status !== "queued") return job;
    await setTimeout(10);
  }
  throw new Error("Job did not finish");
}

test("handoff URLs use fragments and accept only authenticated loopback connections", () => {
  const connection = { endpoint: "http://127.0.0.1:43100", token: "a".repeat(64), report: "initial" };
  const url = new URL(connectionUrl(`${origin}/papers/`, connection));
  assert.equal(url.search, "");
  assert.deepEqual(parseConnection(url.hash), connection);
  assert.equal(parseConnection("#background"), undefined);
  for (const endpoint of ["https://evil.test/", "http://localhost:43100", "http://127.0.0.1.evil.test:43100", "http://127.0.0.1:43100/api", "http://user@127.0.0.1:43100", "file:///etc/passwd"]) assert.throws(() => validateEndpoint(endpoint));
  assert.throws(() => parseConnection("#bridge=http://127.0.0.1:43100&token=short"));
});

test("bridge protects data with origin, token and host checks; read mode cannot generate", async () => fixture(async ({ root, portable, start }) => {
  const bridge = await start({ report: join(root, "report/report.json") });
  const api = client(bridge);
  assert.equal((await api("session", { headers: { Authorization: "Bearer bad" } })).status, 401);
  assert.equal((await api("session", { headers: { Origin: "https://hostile.test" } })).status, 403);
  assert.equal((await fetch(`${bridge.endpoint}/v1/session`, { headers: { Authorization: `Bearer ${bridge.token}` } })).status, 403);
  const hostileHost = await new Promise<number | undefined>((resolve, reject) => {
    const request = httpRequest(`${bridge.endpoint}/v1/session`, { headers: { Host: "hostile.test", Origin: origin, Authorization: `Bearer ${bridge.token}` } }, response => { response.resume(); resolve(response.statusCode); });
    request.on("error", reject); request.end();
  });
  assert.equal(hostileHost, 403);
  const preflight = await fetch(`${bridge.endpoint}/v1/jobs`, { method: "OPTIONS", headers: { Origin: origin, "Access-Control-Request-Private-Network": "true" } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), origin);
  assert.equal(preflight.headers.get("access-control-allow-private-network"), "true");
  const session = await (await api("session")).json();
  assert.equal(session.generate, false);
  assert.equal(JSON.stringify(session).includes("command"), false);
  assert.deepEqual(await (await api("reports/initial")).json(), JSON.parse(portable));
  assert.equal((await api("jobs", { method: "POST" })).status, 403);
  assert.equal((await api("reports/../../config.json")).status, 404);
  const local = await fetch(`${bridge.endpoint}/v1/session`, { headers: { Authorization: `Bearer ${bridge.token}`, "Sec-Fetch-Site": "same-origin" } });
  assert.equal(local.status, 200);
}));

test("local Viewer can reconnect without a fragment while cross-site pages cannot retrieve pairing credentials", async () => fixture(async ({ root, start }) => {
  const bridge = await start({ report: join(root, "report/report.json") });
  const url = `${bridge.endpoint}/viewer/connection.json`;
  const headers = { "Sec-Fetch-Site": "same-origin", "Sec-Fetch-Dest": "empty" };
  const response = await fetch(url, { headers });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { endpoint: bridge.endpoint, token: bridge.token, report: "initial" });
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("cross-origin-resource-policy"), "same-origin");
  assert.equal(response.headers.get("access-control-allow-origin"), null);
  for (const bad of [{}, { ...headers, "Sec-Fetch-Site": "cross-site" }, { ...headers, "Sec-Fetch-Site": "same-site" },
    { ...headers, "Sec-Fetch-Dest": "document" }, { ...headers, Origin: origin }, { ...headers, Origin: "https://hostile.test" }]) {
    const rejected = await fetch(url, { headers: bad });
    assert.equal(rejected.status, 403); assert.equal((await rejected.text()).includes(bridge.token), false);
  }
}));

test("URL and PDF jobs preserve reader settings, expose progress, and return portable results", async () => fixture(async ({ portable, start }) => {
  const received: { input: string; minutes: number; language: string; pdf?: Buffer }[] = [];
  const bridge = await start({ generate: true, execute: async task => {
    received.push({ input: task.input, minutes: task.reader.minutes, language: task.reader.language,
      ...(task.input.endsWith("upload.pdf") ? { pdf: await readFile(task.input) } : {}) });
    task.log("analysis complete");
    await mkdir(task.output, { recursive: true });
    await writeFile(join(task.output, "report.portable.json"), portable);
  } });
  const api = client(bridge);
  for (const bad of [{ url: "file:///etc/passwd" }, { url: "https://example.org/p.pdf", command: "evil" }, { url: "https://example.org/p.pdf", minutes: 200 }]) {
    assert.equal((await api("jobs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(bad) })).status, 400);
  }
  const created = await api("jobs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: "https://arxiv.org/pdf/2604.23750", minutes: 8, language: "en" }) });
  assert.equal(created.status, 202);
  const job = await terminal(api, (await created.json()).id);
  assert.equal(job.status, "complete");
  assert.ok(job.logs.includes("analysis complete"));
  assert.deepEqual(await (await api(`reports/${job.id}`)).json(), JSON.parse(portable));
  const pdf = Buffer.from("%PDF-1.4\nfixture");
  const upload = await api("jobs?minutes=9&language=zh", { method: "POST", headers: { "Content-Type": "application/pdf" }, body: pdf });
  assert.equal(upload.status, 202);
  assert.equal((await terminal(api, (await upload.json()).id)).status, "complete");
  assert.equal(received[0]!.minutes, 8); assert.equal(received[0]!.language, "en");
  assert.equal(received[1]!.minutes, 9); assert.deepEqual(received[1]!.pdf, pdf);
  assert.equal((await api("jobs", { method: "POST", headers: { "Content-Type": "application/pdf" }, body: "bad" })).status, 400);
}));

test("jobs deduplicate concurrent submissions, support cancellation and record failures without unhandled rejection", async () => fixture(async ({ start }) => {
  let calls = 0;
  const bridge = await start({ generate: true, execute: async task => {
    calls++;
    if (calls === 2) throw new Error("model unavailable");
    await new Promise<void>((_, reject) => task.signal.addEventListener("abort", () => reject(new Error("Cancelled")), { once: true }));
  } });
  const api = client(bridge);
  const post = () => api("jobs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: "https://example.org/p.pdf" }) });
  const job = await (await post()).json();
  const duplicate = await (await post()).json();
  assert.equal(duplicate.id, job.id); assert.equal(duplicate.reused, true);
  for (let i = 0; i < 100 && !calls; i++) await setTimeout(10);
  assert.equal((await api(`jobs/${job.id}`, { method: "DELETE" })).status, 202);
  assert.equal((await terminal(api, job.id)).status, "cancelled");
  const failed = await (await post()).json();
  const result = await terminal(api, failed.id);
  assert.equal(result.status, "failed"); assert.equal(result.error, "model unavailable");
  assert.equal((await api(`reports/${failed.id}`)).status, 404);
}));

test("original-paper tasks reuse portable results across parents and bridge sessions while retaining reader settings", async () => fixture(async ({ portable, start }) => {
  let calls = 0;
  const legacy = JSON.parse(portable);
  const text = JSON.stringify({ ...legacy, version: 2, narrative: toBlockNarrative(legacy.narrative) });
  const execute: NonNullable<BridgeOptions["execute"]> = async task => {
    calls++; assert.equal(task.readingContext?.conceptTerm, "PPO");
    await mkdir(task.output, { recursive: true });
    await writeFile(join(task.output, "report.portable.json"), text);
  };
  const context = { parentTitle: "Parent one", parentSha256: "b".repeat(64), conceptId: "ppo", conceptTerm: "PPO" };
  const firstBridge = await start({ generate: true, execute });
  const first = client(firstBridge);
  const submit = (api: ReturnType<typeof client>, parentTitle: string, language = "zh", url = "https://arxiv.org/abs/1707.06347v2") => api("jobs", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url, language, readingContext: { ...context, parentTitle } }) });
  const initial = await (await submit(first, "Parent one")).json();
  assert.equal((await terminal(first, initial.id)).status, "complete");
  const second = await (await submit(first, "Parent two", "zh", "https://arxiv.org/pdf/1707.06347v2.pdf")).json();
  assert.equal(second.reused, true); assert.equal(calls, 1);
  assert.equal((await (await first(`reports/${second.id}`)).json()).readingContext.parentTitle, "Parent two");
  await firstBridge.close();
  const restarted = client(await start({ generate: true, execute }));
  const reused = await (await submit(restarted, "Parent three")).json();
  assert.equal(reused.reused, true); assert.equal(calls, 1);
  const differentReader = await (await submit(restarted, "Parent three", "en")).json();
  await terminal(restarted, differentReader.id); assert.equal(calls, 2);
  const invalid = await restarted("jobs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: "https://arxiv.org/abs/1707.06347", readingContext: { ...context, parentSha256: "bad" } }) });
  assert.equal(invalid.status, 400);
}));
