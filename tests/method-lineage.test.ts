import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createComponentsDemo } from "../src/fixtures/components-demo.js";
import { parseReport } from "../src/core/report.js";
import { renderReportBody } from "../src/export/report-html.js";
import { lineageDistances, domainMembers, layoutLineage } from "../src/reader/lineage-layout.js";
import type { ReportV2 } from "../src/core/schema.js";
import { overviewSourceContext } from "../src/core/overview.js";

async function fixture(run: (report: ReportV2) => void | Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "vispaper-guide-"));
  try {
    const report = await createComponentsDemo(root, "json"), overview = report.analysis.overview!;
    overview.domains = [
      { id: "retrieval", label: "信息检索", description: "检索文档中的相关片段。", evidenceIds: ["e3", "e4"] },
      { id: "passages", parentId: "retrieval", label: "片段检索", description: "对片段排序与扩展。", evidenceIds: ["e3", "e4"] },
    ];
    overview.nodes.forEach(node => node.domainIds = ["passages"]);
    overview.nodes.push({ id: "split", term: "切分文档", summary: "基线先把文档切成片段。", role: "foundation", domainIds: ["retrieval"], evidenceIds: ["e3"] });
    overview.edges[0]!.context = "related_work";
    overview.edges.push({ id: "split-first", from: "split", to: "independent", kind: "basis_for", label: "先切分后检索", explanation: "切分是这条检索流程的前置步骤。", evidenceIds: ["e3"], context: "preliminaries" });
    await run(parseReport(report) as ReportV2);
  } finally { await rm(root, { recursive: true, force: true }); }
}
test("relationship hops use shortest paths independently of Related Work and support overlapping, nested areas", async () => fixture(report => {
  const overview = report.analysis.overview!, distance = lineageDistances(overview);
  assert.equal(distance.get("windowed"), 0); assert.equal(distance.get("independent"), 1); assert.equal(distance.get("split"), 2);
  assert.deepEqual(domainMembers(overview, "passages"), ["independent", "windowed"]);
  assert.deepEqual(domainMembers(overview, "retrieval"), ["independent", "windowed", "split"]);
  assert.equal(layoutLineage(overview, 700).nodes.length, 2); assert.equal(layoutLineage(overview, 700, true).nodes.length, 3);
  overview.edges.push({ ...overview.edges[1]!, id: "direct", to: "windowed" });
  assert.equal(lineageDistances(overview).get("split"), 1, "A direct path wins over a longer chain");
}));
test("research areas require valid references, hierarchy and source evidence", async () => fixture(report => {
  for (const mutate of [
    (r: ReportV2) => { r.analysis.overview!.nodes[0]!.domainIds = ["unknown"]; },
    (r: ReportV2) => { r.analysis.overview!.domains![0]!.parentId = "passages"; },
    (r: ReportV2) => { r.analysis.overview!.domains![0]!.evidenceIds = ["e999"]; },
  ]) { const bad = structuredClone(report); mutate(bad); assert.throws(() => parseReport(bad), /domain|evidence/); }
}));
test("method steps validate claim and lineage bindings, escape prose, preserve technical detail and keep old reports readable", async () => fixture(report => {
  const method = report.narrative.sections.find(section => section.kind === "method")!, guide = method.walkthrough!;
  const html = renderReportBody(report);
  assert.ok(html.includes('data-method-walkthrough')); assert.ok(html.includes('class="method-technical"'));
  assert.ok(html.includes('data-method-jump="method-step-neighbors"'));
  assert.ok(html.includes('id="method-step-merge"')); assert.ok(html.includes('data-lineage-domain="retrieval"'));
  for (const mutate of [
    (r: ReportV2) => { r.narrative.sections.find(s => s.kind === "method")!.walkthrough!.steps[0]!.claimIds = ["c999"]; },
    (r: ReportV2) => { r.narrative.sections.find(s => s.kind === "method")!.walkthrough!.steps[0]!.lineageNodeIds = ["unknown"]; },
    (r: ReportV2) => { r.narrative.sections.find(s => s.kind === "method")!.walkthrough!.steps[1]!.id = "seed"; },
    (r: ReportV2) => { r.narrative.sections[0]!.id = "method-step-seed"; },
  ]) { const bad = structuredClone(report); mutate(bad); assert.throws(() => parseReport(bad), /claim|node|duplicate|conflict/); }
  guide.steps[0]!.input = '<img src=x onerror="bad()">';
  assert.ok(renderReportBody(parseReport(report)).includes("&lt;img"));
  delete method.walkthrough; assert.deepEqual(parseReport(report), report);
  assert.ok(!renderReportBody(report).includes('data-method-walkthrough'));
}));
test("area enclosures contain their members and deterministic positions stay separate", async () => fixture(report => {
  for (const expanded of [false, true]) {
    const layout = layoutLineage(report.analysis.overview!, 320, expanded);
    assert.ok(Number.isFinite(layout.width) && Number.isFinite(layout.height));
    for (const [index, node] of layout.nodes.entries()) {
      for (const other of layout.nodes.slice(index + 1)) assert.ok(node.x + layout.nodeWidth <= other.x || other.x + layout.nodeWidth <= node.x || node.y + layout.nodeHeight <= other.y || other.y + layout.nodeHeight <= node.y);
      for (const domain of report.analysis.overview!.domains!) {
        const inside = layout.regions.filter(region => region.id === domain.id).some(region =>
          ((node.x + layout.nodeWidth / 2 - region.cx) / region.rx) ** 2 + ((node.y + layout.nodeHeight / 2 - region.cy) / region.ry) ** 2 < 1);
        assert.equal(inside, domainMembers(report.analysis.overview!, domain.id).includes(node.node.id));
      }
    }
  }
}));
test("excerpt analysis retains Related Work mechanisms alongside authors and references", async () => fixture(report => {
  report.source.pages.push({ number: 9, text: "2 Related Work\nA directly related optimizer." },
    { number: 10, text: "Critical step identification uses value functions." },
    { number: 11, text: "References\nA verified full paper title." });
  const context = overviewSourceContext(report.source);
  assert.ok(context.includes("[PAGE 9]") && context.includes("[PAGE 10]"));
  assert.ok(context.includes("Critical step identification") && context.includes("A verified full paper title"));
}));
