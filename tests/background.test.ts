import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createDemo } from "../src/fixtures/demo.js";
import { toBlockNarrative } from "../src/core/content.js";
import { parseReport } from "../src/core/report.js";
import { createPortableReport } from "../src/ingest/portable.js";
import { renderReportBody } from "../src/export/report-html.js";
import { explainPaper } from "../src/application/explain.js";
import { validateAnalysis } from "../src/core/validation.js";
import { loadBackgroundSource, resolveReference } from "../src/ingest/background-source.js";
import { backgroundTools } from "../src/agent/paper-tools.js";
import { compactBackground } from "../src/core/background.js";
import { loadReviewCandidate } from "../src/agent/recheck.js";
import type { ReportV2 } from "../src/core/schema.js";
import type { AIProvider } from "../src/agent/providers.js";
import type { ConceptPlan, BackgroundSource, Concept } from "../src/core/background-schema.js";

let root: string, base: ReportV2;
const plan: ConceptPlan = { id: "windows", term: "窗口检索", aliases: ["窗口方法"], evidenceIds: ["e4"],
  reference: { title: "Neighboring Context: A Fictional Teaching Reference", page: 5, quote: "Neighboring Context: A Fictional Teaching Reference. Fictional fixture, not a published paper." } };
const original: BackgroundSource = { id: "b1", title: plan.reference!.title, url: "https://arxiv.org/abs/9999.00001v1", sha256: "a".repeat(64),
  pages: [{ number: 1, text: "This fictional reference attaches neighboring passages to each seed and merges overlapping windows." }] };
const concept: Concept = { id: plan.id, term: plan.term, aliases: plan.aliases,
  summary: "给种子片段补入邻近上下文。", explanation: "按种子补入邻居，再合并重叠窗口。", relation: "本文用这个步骤保留可能出现在邻近片段中的限定条件。", evidenceIds: ["e4"],
  support: [{ sourceId: "b1", page: 1, quote: original.pages[0]!.text }], paperSourceId: "b1" };
before(async () => {
  root = await mkdtemp(join(tmpdir(), "vispaper-background-"));
  const legacy = await createDemo(join(root, "base"), "json");
  base = { ...legacy, version: 2, narrative: toBlockNarrative(legacy.narrative) };
});
after(async () => { await rm(root, { recursive: true, force: true }); });
function report(): ReportV2 { return { ...structuredClone(base), background: { sources: [structuredClone(original)], concepts: [structuredClone(concept)] } }; }

test("background sources remain separate, portable, escaped, and compatible with old reports", async () => {
  const value = report();
  const external = value.background!.sources[0]!;
  external.pages[0]!.text += ' <script>alert("source")</script>';
  value.background!.concepts[0]!.support[0]!.quote = external.pages[0]!.text;
  value.background!.concepts[0]!.summary += ' <img onerror="bad()">';
  assert.deepEqual(parseReport(value), value);
  const packed = await createPortableReport(value, root);
  assert.equal(packed.analysis.evidence.length, base.analysis.evidence.length);
  const html = renderReportBody(packed);
  assert.ok(html.includes('id="concept-dialog"'));
  assert.ok(html.includes('data-explain-concept="windows"'));
  assert.ok(html.includes("补充原论文"));
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(!html.includes('<img onerror="bad()">'));
  assert.equal(parseReport(base).version, 2);
  assert.ok(renderReportBody(base).includes('data-enrich-prerequisite="0" disabled'));
});

test("background validation rejects invented quotations, ambiguous aliases, dangling sources and unsafe task URLs", () => {
  const fake = report(); fake.background!.concepts[0]!.support[0]!.quote = "This was never written in the original paper.";
  assert.throws(() => parseReport(fake), /not an exact extract/);
  const wrongPage = report(); wrongPage.background!.concepts[0]!.support[0]!.page = 99;
  assert.throws(() => parseReport(wrongPage), /not an exact extract/);
  const wrongEvidence = report(); wrongEvidence.background!.concepts[0]!.evidenceIds = ["e999"];
  assert.throws(() => parseReport(wrongEvidence), /unknown evidence/);
  const duplicate = report(); duplicate.background!.concepts.push({ ...concept, id: "other", term: "another", aliases: ["窗口方法"] });
  assert.throws(() => parseReport(duplicate), /ambiguous alias/);
  for (const url of ["javascript:alert(1)", "https://127.0.0.1/p.pdf", "https://arxiv.org.evil.test/abs/1707.06347", "https://arxiv.org/abs/1707.06347?redirect=bad", "https://arxiv.org/abs/1707.06347"]) {
    const unsafe = report(); unsafe.background!.sources[0]!.url = url;
    assert.throws(() => parseReport(unsafe));
  }
  const noSupport = report(); noSupport.background!.concepts[0]!.paperSourceId = "b2";
  assert.throws(() => parseReport(noSupport), /must have cited support/);
  const ids = report(); ids.narrative.sections[0]!.id = "concept-dialog";
  assert.throws(() => parseReport(ids), /conflict/);
});

test("concept planning requires a literal reference title and quotation in the current paper", () => {
  const analysis = structuredClone(base.analysis); analysis.concepts = [structuredClone(plan)];
  assert.ok(validateAnalysis(analysis, base.source).some(error => error.includes("reference is not an exact")));
  const source = structuredClone(base.source); source.pages.push({ number: 5, text: plan.reference!.quote });
  assert.deepEqual(validateAnalysis(analysis, source), []);
  analysis.concepts[0]!.reference!.title = "Another invented reference title";
  assert.ok(validateAnalysis(analysis, source).some(error => error.includes("title is absent")));
});

test("reference lookup matches full titles rather than ambiguous acronyms and rejects duplicate matches", async () => {
  const reference = { title: "Generalized Preference Optimization: A Unified Approach to Offline Alignment", page: 1, quote: "Generalized Preference Optimization: A Unified Approach to Offline Alignment" };
  const entry = (title: string, id: string) => `<entry><id>http://arxiv.org/abs/${id}</id><title>${title}</title></entry>`;
  let query = "";
  const found = await resolveReference(reference, undefined, async input => {
    query = String(input);
    return new Response(`<feed>${entry("Group Preference Optimization: Few-Shot Alignment of Large Language Models", "2310.11523v1")}${entry(reference.title, "2402.05749v2")}</feed>`);
  });
  assert.equal(new URL(query).searchParams.get("search_query"), `ti:"${reference.title}"`);
  assert.equal(found.url, "https://arxiv.org/abs/2402.05749v2");
  await assert.rejects(resolveReference(reference, undefined, async () => new Response(`<feed>${entry(reference.title, "2402.05749v2")}${entry(reference.title, "2402.05750v1")}</feed>`)), /exactly one/);
  const cancelled = AbortSignal.abort();
  await assert.rejects(resolveReference(reference, cancelled), /abort/i);
});

test("source caches and inspection tools preserve source identity and page boundaries", async () => {
  const directory = join(root, "cached", ".background", createHash("sha256").update(JSON.stringify(plan.reference)).digest("hex"));
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, "source.json"), JSON.stringify(original));
  const loaded = await loadBackgroundSource(plan, join(root, "cached"), "b2");
  assert.equal(loaded!.id, "b2"); assert.equal(loaded!.url, original.url);
  const tool = backgroundTools([original])[0]!;
  assert.deepEqual((await tool.execute({ sourceId: "b1", page: 1 })).data, { sourceId: "b1", page: 1, offset: 0, text: original.pages[0]!.text, nextOffset: null });
  await assert.rejects(tool.execute({ sourceId: "paper", page: 1 }), /Unknown/);
  assert.equal(compactBackground({ sources: [original], concepts: [] }).sources.length, 0);
});

async function pipelineFixture(name: string, reviewBackground = false, failLookup = false) {
  const input = join(root, `${name}.md`), output = join(root, name), calls: string[] = [];
  await writeFile(input, `${await readFile(resolve("tests/fixtures/teaching-paper.md"), "utf8")}\n<!-- page -->\n${plan.reference!.quote}`);
  const analysis = { ...structuredClone(base.analysis), concepts: [plan] };
  const { paperSourceId: _, ...draftConcept } = concept;
  const provider: AIProvider = { name: "background-fixture", async complete(request) {
    calls.push(request.stage!);
    const value = request.stage === "analysis" ? analysis : request.stage === "background"
      ? { concepts: [failLookup ? { ...draftConcept, support: [{ sourceId: "paper", page: 2, quote: analysis.evidence.find(item => item.id === "e4")!.quote }] } : draftConcept] }
      : base.narrative;
    return { text: JSON.stringify(value), provider: "fixture", durationMs: 1 };
  } };
  const reviewer: AIProvider = { name: "background-judge", async complete(request) {
    calls.push(request.stage!);
    return { text: JSON.stringify({ summary: "Fixture review", issues: request.stage === "background-review" && reviewBackground ? [{ category: "factual", severity: "error", sectionId: plan.id, message: "The fixture explanation is unsupported." }] : [] }), provider: "fixture", durationMs: 1 };
  } };
  const options = { input, output, provider, reviewer, reader: base.reader, format: "json" as const,
    referenceLoader: async () => { if (failLookup) throw new Error("offline fixture"); return structuredClone(original); } };
  return { options, calls };
}

test("generation builds and independently reviews sourced cards, preserves six sections and reuses validated model caches", async () => {
  const { options, calls } = await pipelineFixture("pipeline");
  const value = await explainPaper(options);
  assert.equal(value.version, 2);
  assert.equal(value.version === 2 && value.background!.concepts[0]!.paperSourceId, "b1");
  assert.equal(value.narrative.sections.length, 6);
  assert.deepEqual(calls, ["analysis", "narrative", "review", "background", "background-review"]);
  parseReport(JSON.parse(await readFile(join(options.output, "report.portable.json"), "utf8")), true);
  const recheck = await loadReviewCandidate(options.output, { reader: base.reader, provider: options.provider.name });
  assert.deepEqual(recheck.report.background, value.version === 2 ? value.background : undefined);
  await explainPaper(options);
  assert.equal(calls.length, 5);
});

test("lookup failures retain current-paper cards and explicit warnings; rejected background cards are omitted with their review retained", async () => {
  const offline = await pipelineFixture("offline", false, true);
  const result = await explainPaper(offline.options);
  assert.ok(result.verification.warnings.some(warning => warning.includes("offline fixture")));
  assert.ok(result.version === 2 && result.background!.concepts.length === 1);
  assert.equal(result.version === 2 && result.background!.concepts[0]!.paperSourceId, undefined);
  const rejected = await pipelineFixture("rejected", true);
  const checked = await explainPaper(rejected.options);
  assert.ok(checked.version === 2 && checked.background!.concepts.length === 0);
  assert.ok(checked.verification.warnings.some(warning => warning.includes("omitted after review")));
  const raw = JSON.parse(await readFile(join(rejected.options.output, "background.review.json"), "utf8"));
  assert.equal(raw.issues[0].severity, "error");
});
