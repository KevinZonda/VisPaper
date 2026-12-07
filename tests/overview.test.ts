import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createDemo } from "../src/fixtures/demo.js";
import { analysisGenerationSchema, type ReportV2 } from "../src/core/schema.js";
import { toBlockNarrative } from "../src/core/content.js";
import { parseReport } from "../src/core/report.js";
import { renderReportBody } from "../src/export/report-html.js";
import { createPortableReport } from "../src/ingest/portable.js";
import { applyRevision } from "../src/core/revision.js";
import { explainPaper } from "../src/application/explain.js";
import { overviewSourceContext } from "../src/core/overview.js";
import { resolveReference } from "../src/ingest/background-source.js";
import { layoutDiagram } from "../src/reader/diagram.js";
import type { Diagram } from "../src/core/schema.js";
import type { AIProvider } from "../src/agent/providers.js";

let root: string, base: ReportV2;
before(async () => {
  root = await mkdtemp(join(tmpdir(), "vispaper-overview-"));
  const legacy = await createDemo(join(root, "base"), "json");
  base = { ...legacy, version: 2, narrative: toBlockNarrative(legacy.narrative) };
});
after(async () => { await rm(root, { recursive: true, force: true }); });
const metadata = "Alice Example and Bob Example. Fictional Research Lab. Teaching version 2026.";

test("compact lineage keeps a three-node overview short and usable on desktop and mobile", () => {
  const diagram: Diagram = { kind: "diagram", label: "Research lineage", note: "Layout fixture", evidenceIds: ["e1"],
    nodes: ["PPO", "DPO", "GPO"].map(label => ({ id: label, label, detail: label, evidenceIds: ["e1"] })),
    edges: ["PPO", "DPO"].map(from => ({ from, to: "GPO", label: "Uses", evidenceIds: ["e1"] })),
  };
  const standard = layoutDiagram(diagram), compact = layoutDiagram(diagram, 800, "compact");
  assert.equal(standard.nodeWidth, 210); assert.equal(standard.nodeHeight, 128);
  assert.ok(compact.height < standard.height * 0.6, "An overview should not occupy a full screen");
  assert.ok(compact.height < 220); assert.ok(compact.width < 450);
  for (const layout of [compact, layoutDiagram(diagram, 300, "compact")]) {
    assert.equal(layout.nodes.length, 3); assert.equal(layout.edges.length, 2);
    assert.ok(layout.nodeWidth >= 104 && layout.nodeHeight >= 64, "Labels remain readable and easy to select");
    for (const [i, a] of layout.nodes.entries()) for (const b of layout.nodes.slice(i + 1))
      assert.ok(a.x + layout.nodeWidth <= b.x || b.x + layout.nodeWidth <= a.x ||
        a.y + layout.nodeHeight <= b.y || b.y + layout.nodeHeight <= a.y, "Nodes must not overlap");
  }
  assert.ok(layoutDiagram(diagram, 300, "compact").width <= 300);
  const long = structuredClone(diagram); long.nodes[0]!.label = "马尔可夫决策过程与按步优势的蒙特卡洛估计";
  assert.ok(layoutDiagram(long, 300, "compact").nodeHeight > compact.nodeHeight, "Long labels grow instead of clipping");
});
function fixture(): ReportV2 {
  const report = structuredClone(base);
  report.source.pages.push({ number: 5, text: metadata });
  report.analysis.overview!.authors = [{ name: "Alice Example", affiliations: ["Fictional Research Lab"], support: [{ page: 5, quote: metadata }] }];
  report.analysis.overview!.year = { value: 2026, kind: "version", support: { page: 5, quote: metadata } };
  return report;
}

test("00 preserves six narrative sections, round-trips portably, and old reports need no migration", async () => {
  const report = fixture();
  assert.deepEqual(parseReport(report), report);
  const portable = await createPortableReport(report, root);
  assert.deepEqual(parseReport(portable, true), report);
  const html = renderReportBody(report);
  assert.ok(html.includes('<a href="#research-overview"><span>00</span>'));
  assert.ok(html.includes('id="research-overview"'));
  assert.equal((html.match(/class="paper-section"/g) ?? []).length, 6);
  assert.ok(html.includes("Alice Example") && html.includes("Fictional Research Lab"));
  assert.ok(html.includes('data-lineage-edge="add-neighbors"'));
  assert.ok(html.includes('data-lineage-edge-detail="add-neighbors"'));
  assert.ok(html.includes("版本年份"));
  const old = structuredClone(base); delete old.analysis.overview;
  assert.deepEqual(parseReport(old), old);
  assert.ok(!renderReportBody(old).includes('id="research-overview"'));
  assert.throws(() => analysisGenerationSchema.parse(old.analysis), /overview/);
});

test("author metadata requires exact source support and does not invent affiliations or years", () => {
  const author = fixture(); author.analysis.overview!.authors[0]!.name = "Invented Author";
  assert.throws(() => parseReport(author), /absent from its support/);
  const affiliation = fixture(); affiliation.analysis.overview!.authors[0]!.affiliations = ["Another University"];
  assert.throws(() => parseReport(affiliation), /absent from its support/);
  const quote = fixture(); quote.analysis.overview!.authors[0]!.support[0]!.page = 99;
  assert.throws(() => parseReport(quote), /not on source page/);
  const year = fixture(); year.analysis.overview!.year!.value = 2025;
  assert.throws(() => parseReport(year), /year is absent/);
});

test("lineage rejects dangling evidence, ambiguous concept bindings, duplicate nodes and invented endpoints", () => {
  const endpoint = fixture(); endpoint.analysis.overview!.edges[0]!.to = "unknown";
  assert.throws(() => parseReport(endpoint), /unknown endpoint|disconnected/);
  const evidence = fixture(); evidence.analysis.overview!.edges[0]!.evidenceIds = ["e999"];
  assert.throws(() => parseReport(evidence), /unknown evidence/);
  const focus = fixture(); focus.analysis.overview!.nodes[0]!.role = "focus";
  assert.throws(() => parseReport(focus), /exactly one focus/);
  const duplicate = fixture(); duplicate.analysis.overview!.nodes.push(duplicate.analysis.overview!.nodes[0]!);
  assert.throws(() => parseReport(duplicate), /duplicate node/);
  const concept = fixture(); concept.analysis.overview!.nodes[0]!.conceptId = "unresolved-acronym";
  assert.throws(() => parseReport(concept), /mismatched concept/);
  const reserved = fixture(); reserved.narrative.sections[0]!.id = "research-overview";
  assert.throws(() => parseReport(reserved), /conflict/);
});

test("lineage nodes reuse sourced concept cards and metadata while escaping imported text", () => {
  const report = fixture();
  report.analysis.concepts = [{ id: "independent", term: "独立片段检索", aliases: [], evidenceIds: ["e3"] }];
  report.analysis.overview!.nodes[0]!.conceptId = "independent";
  report.background = { sources: [{ id: "b1", title: "A Fictional Retrieval Paper", url: "https://arxiv.org/abs/9999.00001v1", sha256: "a".repeat(64), authors: ["Original Author"], year: 2020, pages: [{ number: 1, text: "This fictional method returns three independent passages." }] }],
    concepts: [{ id: "independent", term: "独立片段检索", aliases: [], summary: "返回三个片段。", explanation: "按排序取出三个片段。", relation: "这是本文的检索基线。", evidenceIds: ["e3"], paperSourceId: "b1", support: [{ sourceId: "b1", page: 1, quote: "This fictional method returns three independent passages." }] }] };
  parseReport(report);
  const html = renderReportBody(report);
  assert.ok(html.includes('data-concept="independent"'));
  assert.ok(html.includes("Original Author · 2020"));
  assert.ok(html.includes("https://arxiv.org/abs/9999.00001v1"));
  report.analysis.overview!.edges[0]!.label = '<img src=x onerror="bad()">';
  const escaped = renderReportBody(parseReport(report));
  assert.ok(escaped.includes("&lt;img"));
  assert.ok(!escaped.includes('<img src=x'));
});

test("fresh generation requires 00 and independent review can correct its relation without rewriting the six sections", async () => {
  let reviews = 0;
  const analysis = structuredClone(base.analysis);
  analysis.overview!.edges[0]!.explanation = "This needs correction.";
  const corrected = structuredClone(base.analysis.overview!);
  const provider: AIProvider = { name: "overview-fixture", async complete(request) {
    assert.ok(request.stage !== "analysis" || request.prompt.includes("Mere citation, similar names or chronology never establish inheritance"));
    const value = request.stage === "analysis" ? analysis : request.stage?.startsWith("revision-")
      ? { appendEvidence: [], replaceClaims: [], replaceSections: [], replaceOverview: corrected }
      : base.narrative;
    return { provider: "fixture", durationMs: 1, text: JSON.stringify(value) };
  } };
  const reviewer: AIProvider = { name: "overview-reviewer", async complete() {
    return { provider: "fixture", durationMs: 1, text: JSON.stringify({ summary: "Reviewed", issues: reviews++ ? [] : [{ category: "factual", severity: "error", sectionId: "overview", message: "Correct the unsupported relationship explanation." }] }) };
  } };
  const output = join(root, "pipeline");
  const report = await explainPaper({ input: resolve("tests/fixtures/teaching-paper.md"), output, provider, reviewer,
    reader: base.reader, format: "json", agent: { mode: "loop", maxRevisions: 1 } });
  assert.equal(reviews, 2);
  assert.deepEqual(report.analysis.overview, corrected);
  assert.deepEqual(report.narrative, base.narrative);
  assert.ok(JSON.parse(await readFile(join(output, "report.portable.json"), "utf8")).analysis.overview);
  assert.throws(() => applyRevision(base.analysis, base.narrative, { appendEvidence: [], replaceClaims: [], replaceSections: [], replaceOverview: { ...corrected, edges: [{ ...corrected.edges[0]!, evidenceIds: ["e999"] }] } }, base.source), /unknown evidence/);
});

test("long-paper supplements preserve page identities for front matter and bibliography", () => {
  const source = structuredClone(base.source);
  source.pages.push({ number: 5, text: "References\n[8] John Schulman. Proximal Policy Optimization Algorithms. arXiv:1707.06347." });
  const context = overviewSourceContext(source);
  assert.ok(context.includes("[PAGE 1]") && context.includes("[PAGE 5]"));
  assert.ok(context.includes("Proximal Policy Optimization Algorithms"));
});

test("original-paper author and year metadata comes from the resolved paper, not a reference's author list", async () => {
  const title = "Proximal Policy Optimization Algorithms";
  const result = await resolveReference({ title, page: 1, quote: `[8] Wrong Author. ${title}. arXiv:1707.06347, 2017.` }, undefined,
    async () => new Response(`<feed><entry><id>http://arxiv.org/abs/1707.06347v2</id><title>${title}</title><published>2017-07-20T00:00:00Z</published><author><name>John Schulman</name></author><author><name>Filip Wolski</name></author></entry></feed>`));
  assert.deepEqual(result.authors, ["John Schulman", "Filip Wolski"]);
  assert.equal(result.year, 2017);
});
