import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout } from "node:timers/promises";
import { createDemo } from "../src/fixtures/demo.js";
import { enrichPrerequisite } from "../src/agent/enrich.js";
import { mergePrerequisite, prerequisiteConcept } from "../src/core/prerequisites.js";
import { parseReport } from "../src/core/report.js";
import { LocalLibrary } from "../src/local/library.js";
import { startBridge, type BridgeOptions } from "../src/local/bridge.js";
import { normalizeConfig } from "../src/agent/config.js";
import { renderReportBody } from "../src/export/report-html.js";
import type { Report } from "../src/core/schema.js";
import type { Background } from "../src/core/background-schema.js";
import type { AIProvider } from "../src/agent/providers.js";
import type { BridgeJob } from "../src/core/bridge-protocol.js";

async function fixture(run: (root: string, report: Report) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "vispaper-prerequisites-"));
  try { await createDemo(join(root, "demo"), "json"); await run(root, parseReport(JSON.parse(await readFile(join(root, "demo/report.portable.json"), "utf8")), true)); }
  finally { await rm(root, { recursive: true, force: true }); }
}
function addition(report: Report, index = 0): Background {
  const evidence = report.analysis.evidence[0]!;
  return { sources: [], concepts: [{ id: `prerequisite-${index}`, prerequisiteIndex: index, term: `背景概念 ${index}`, aliases: [],
    summary: "本文使用的背景概念。", explanation: "从原文理解这一步的用途。", relation: "帮助理解原文提出的问题。", evidenceIds: [evidence.id],
    support: [{ sourceId: "paper", page: evidence.page, quote: evidence.quote }] }] };
}
async function until(check: () => Promise<boolean>) {
  for (let i = 0; i < 300; i++) { if (await check()) return; await setTimeout(10); }
  throw new Error("Timed out");
}

test("one prerequisite reuses the bounded pipeline, validates quotes, reviews separately and caches checked stages", async () => fixture(async (root, report) => {
  const calls: string[] = [], card = addition(report).concepts[0]!;
  const { prerequisiteIndex: _index, ...draft } = card;
  const provider: AIProvider = { name: "fixture", async complete(request) {
    calls.push(request.stage!);
    assert.ok(request.run); assert.ok(request.tools?.some(tool => tool.name === "read_page"));
    assert.ok(request.prompt.includes(report.analysis.prerequisites[0]!));
    const value = request.stage === "prerequisite-plan" ? { id: draft.id, term: draft.term, aliases: [], evidenceIds: draft.evidenceIds }
      : request.stage === "prerequisite-card" ? draft : { summary: "已核对", issues: [] };
    return { text: JSON.stringify(value) };
  } };
  const options = { report, index: 0, output: join(root, "task"), planner: provider, writer: provider, reviewer: provider };
  const background = await enrichPrerequisite(options);
  const merged = parseReport(mergePrerequisite(report, background, 0), true);
  assert.equal(prerequisiteConcept(merged, 0)!.id, "prerequisite-0");
  assert.deepEqual(merged.analysis, report.analysis); assert.deepEqual(merged.source, report.source);
  assert.ok(renderReportBody(merged).includes('data-prerequisite="0" aria-controls="concept-dialog">查看解释'));
  await enrichPrerequisite(options); assert.equal(calls.length, 3);
  assert.equal(JSON.parse(await readFile(join(root, "task/prerequisite.review.gate.json"), "utf8")).passed, true);
}));

test("fabricated quotations and scientific review blockers cannot publish a prerequisite card", async () => fixture(async (root, report) => {
  const make = (badQuote: boolean): AIProvider => ({ name: "fixture", async complete(request) {
    const { prerequisiteIndex: _index, ...card } = addition(report).concepts[0]!;
    if (badQuote) card.support[0]!.quote = "This invented quotation appears nowhere in the current paper.";
    const value = request.stage === "prerequisite-plan" ? { id: card.id, term: card.term, aliases: [], evidenceIds: card.evidenceIds }
      : request.stage === "prerequisite-card" ? card : { summary: "错误", issues: [{ category: "factual", severity: "error", sectionId: card.id, message: "定义未被来源支持" }] };
    return { text: JSON.stringify(value) };
  } });
  for (const badQuote of [true, false]) {
    const provider = make(badQuote), output = join(root, String(badQuote));
    await assert.rejects(enrichPrerequisite({ report, index: 0, output, planner: provider, writer: provider, reviewer: provider, agent: { maxRevisions: 0 } }), badQuote ? /exact extract/ : /定义未被来源支持/);
    await assert.rejects(readFile(join(output, "background.json")), /ENOENT/);
  }
}));

test("blocking cards are revised within budget, re-reviewed and retain raw judgments and portable advisories", async () => fixture(async (root, report) => {
  let reviews = 0;
  const { prerequisiteIndex: _index, ...card } = addition(report).concepts[0]!;
  const provider: AIProvider = { name: "fixture", async complete(request) {
    let value;
    if (request.stage === "prerequisite-plan") value = { id: card.id, term: card.term, aliases: [], evidenceIds: card.evidenceIds };
    else if (request.stage!.startsWith("prerequisite-card")) {
      if (request.stage!.endsWith("-1")) assert.ok(request.prompt.includes("定义未被来源支持"));
      value = card;
    } else value = { summary: "检查完成", issues: [{ sectionId: card.id, category: ++reviews === 1 ? "factual" : "clarity", severity: "error", message: reviews === 1 ? "定义未被来源支持" : "可补充直觉说明" }] };
    return { text: JSON.stringify(value) };
  } };
  const output = join(root, "revisions");
  const background = await enrichPrerequisite({ report, index: 0, output, planner: provider, writer: provider, reviewer: provider, agent: { maxRevisions: 1 } });
  assert.equal(reviews, 2); assert.ok(background.concepts[0]!.reviewNotes![0]!.includes("可补充直觉说明"));
  const events = (await readFile(join(output, "agent-events.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
  const history = join(output, ".reviews", events[0]!.runId);
  assert.equal(JSON.parse(await readFile(join(history, "0.raw.json"), "utf8")).issues[0].severity, "error");
  assert.equal(JSON.parse(await readFile(join(history, "1.gate.json"), "utf8")).passed, true);
  assert.ok(renderReportBody(mergePrerequisite(report, background, 0)).includes("阅读提示与限制"));
}));

test("library merges concurrent cards, rebases original source IDs, retains reading state and survives reimport", async () => fixture(async (root, report) => {
  const library = new LocalLibrary(join(root, "library")), entry = await library.add(report);
  await library.reading(entry.id, { opened: true, position: { anchor: "top", offset: 5, progress: 0.1 } });
  const a = addition(report), b = addition(report, 1);
  for (const [index, value] of [a, b].entries()) {
    value.sources.push({ id: "b1", title: `Original source number ${index}`, url: `https://arxiv.org/abs/9999.0000${index}v1`, sha256: String(index).repeat(64), pages: [{ number: 1, text: "A literal quotation from the original source." }] });
    value.concepts[0]!.support.push({ sourceId: "b1", page: 1, quote: value.sources[0]!.pages[0]!.text });
    value.concepts[0]!.paperSourceId = "b1";
    value.concepts[0]!.reviewNotes = ["来源 b1 仅用于概念定义。"];
  }
  await Promise.all([library.enrich(entry.id, a, 0), library.enrich(entry.id, b, 1)]);
  const loaded = await library.read(entry.id);
  assert.equal(loaded.version, 2);
  if (loaded.version !== 2) throw new Error("Expected v2");
  assert.equal(loaded.background!.concepts.length, 2); assert.equal(loaded.background!.sources.length, 2);
  assert.notEqual(prerequisiteConcept(loaded, 0)!.paperSourceId, prerequisiteConcept(loaded, 1)!.paperSourceId);
  for (const card of loaded.background!.concepts) assert.ok(card.reviewNotes![0]!.includes(card.paperSourceId!));
  await library.add(report);
  assert.ok(prerequisiteConcept(await library.read(entry.id), 0));
  assert.equal((await library.list()).length, 1); assert.equal((await library.list())[0]!.position!.offset, 5);
  const bad = addition(report); bad.concepts[0]!.support[0]!.quote = "An invented quotation not present in the source.";
  await assert.rejects(library.enrich(entry.id, bad, 0), /exact extract/);
  assert.ok(prerequisiteConcept(await library.read(entry.id), 1));
}));

test("authenticated prerequisite jobs share queue, cancel, cache and restore without generating another paper", async () => fixture(async (root, report) => {
  let calls = 0;
  const enrich: BridgeOptions["enrich"] = async (task, value, index) => {
    task.signal.throwIfAborted();
    calls++;
    if (index === 1) await new Promise<void>((_resolve, reject) => task.signal.addEventListener("abort", () => reject(new Error("Cancelled")), { once: true }));
    return addition(value, index);
  };
  const options = { config: normalizeConfig([]), output: join(root, "jobs"), report: join(root, "demo/report.portable.json"), generate: true, enrich };
  let bridge = await startBridge(options);
  const api = (path: string, method = "GET", value?: unknown) => fetch(`${bridge.endpoint}/v1/${path}`, { method,
    headers: { Origin: "https://papervis.kevinzonda.com", Authorization: `Bearer ${bridge.token}`, "Content-Type": "application/json" }, ...(value ? { body: JSON.stringify(value) } : {}) });
  try {
    const session = await (await api("session")).json(), libraryId = session.initialLibraryId;
    const post = (index: number) => api("prerequisites", "POST", { libraryId, index });
    const job = await (await post(0)).json() as BridgeJob;
    await until(async () => (await (await api(`jobs/${job.id}`)).json()).status === "complete");
    assert.ok(prerequisiteConcept(await (await api(`reports/${job.id}`)).json(), 0));
    assert.equal((await (await post(0)).json()).reused, true); assert.equal(calls, 1);
    assert.equal((await post(7)).status, 400);
    const pending = await (await post(1)).json() as BridgeJob;
    await until(async () => (await (await api(`jobs/${pending.id}`)).json()).status === "running");
    await until(async () => calls === 2);
    assert.equal((await (await post(1)).json()).id, pending.id);
    await api(`jobs/${pending.id}`, "DELETE");
    await until(async () => (await (await api(`jobs/${pending.id}`)).json()).status === "cancelled");
    assert.equal((await (await api("library")).json()).entries.length, 1);
    await bridge.close(); bridge = await startBridge({ ...options, generate: false });
    assert.equal((await post(0)).status, 403);
    assert.ok(prerequisiteConcept(await (await api(`library/${libraryId}/report`)).json(), 0));
    assert.equal(calls, 2);
  } finally { await bridge.close(); }
}));
