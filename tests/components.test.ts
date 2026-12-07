import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { compile } from "vega-lite";
import { createComponentsDemo } from "../src/fixtures/components-demo.js";
import { createDemo } from "../src/fixtures/demo.js";
import { parseReport } from "../src/core/report.js";
import { visualEntries } from "../src/core/content.js";
import { chartSpec } from "../src/reader/charts.js";
import { layoutDiagram } from "../src/reader/diagram.js";
import { renderReportBody } from "../src/export/report-html.js";
import { renderReport } from "../src/export/html.js";
import { explainPaper } from "../src/application/explain.js";
import { narrativeSchema } from "../src/core/schema.js";
import type { ReportV2, VisualBlock } from "../src/core/schema.js";

let root: string;
let report: ReportV2;
before(async () => {
  root = await mkdtemp(join(tmpdir(), "vispaper-components-"));
  report = await createComponentsDemo(join(root, "demo"), "json");
});
after(async () => { await rm(root, { recursive: true, force: true }); });

function visual<K extends VisualBlock["kind"]>(data: ReportV2, kind: K): Extract<VisualBlock, { kind: K }> {
  return visualEntries(data.narrative).find(entry => entry.visual.kind === kind)!.visual as Extract<VisualBlock, { kind: K }>;
}

test("v2 multi-block pipeline exports all components, resumes from cache, and round-trips independently", async () => {
  const output = join(root, "pipeline");
  let calls = 0;
  const options = {
    input: resolve("tests/fixtures/blocks-paper.md"), output, reader: report.reader, format: "json" as const,
    provider: {
      name: "components-fixture",
      async complete(request: { schema?: unknown; prompt: string; stage?: string }) {
        calls++;
        const writing = !!(request.schema as any).properties.sections;
        if (writing) {
          assert.ok(request.prompt.includes("ordered blocks array"));
          assert.ok(request.prompt.includes("BOTH coordinates"));
          assert.ok(request.prompt.includes("Only flow has step-through"));
        }
        return { text: JSON.stringify(request.stage === "background" ? { concepts: report.background!.concepts } : writing ? report.narrative : report.analysis), provider: "fixture", durationMs: 1 };
      },
    },
  };
  const generated = await explainPaper(options);
  assert.equal(generated.version, 2);
  assert.equal(calls, 3);
  await explainPaper(options);
  assert.equal(calls, 3);
  const portable = parseReport(JSON.parse(await readFile(join(output, "report.portable.json"), "utf8")), true);
  assert.equal(portable.version, 2);
  assert.deepEqual(portable.narrative, report.narrative);
  const moved = join(root, "moved");
  await mkdir(moved);
  await renderReport(portable, moved);
  const html = await readFile(join(moved, "index.html"), "utf8");
  for (const marker of ['class="report-table"', 'plot-line', 'plot-scatter', 'class="diagram"', 'data-node="0"'])
    assert.ok(html.includes(marker), marker);
  assert.ok(html.includes("虚构"));
  assert.ok(!/<script[^>]+src=/.test(html));
});

test("v1 reports keep their version and content while using the same reader", async () => {
  const legacy = await createDemo(join(root, "legacy"), "json");
  const parsed = parseReport(legacy);
  assert.equal(parsed.version, 1);
  assert.deepEqual(parsed.narrative, legacy.narrative);
  const html = renderReportBody(parsed);
  assert.ok(html.includes('id="chart-results"'));
  assert.ok(html.includes('data-visual="method"'));
  const serialized = JSON.parse(await readFile(join(root, "legacy/report.portable.json"), "utf8"));
  assert.equal(serialized.version, 1);
  assert.ok(serialized.narrative.sections[0].paragraphs);
});

test("table rejects fabricated numbers, missing/duplicate columns and unlisted cell citations", () => {
  const fabricated = structuredClone(report);
  visual(fabricated, "table").rows[0]!.cells[0]!.value = 999;
  assert.throws(() => parseReport(fabricated), /table value 999/);
  const textNumber = structuredClone(report);
  visual(textNumber, "table").rows[0]!.cells[0]!.value = "999%";
  assert.throws(() => parseReport(textNumber), /table value 999/);
  const missing = structuredClone(report);
  visual(missing, "table").rows[0]!.cells.pop();
  assert.throws(() => parseReport(missing), /declared columns/);
  const duplicate = structuredClone(report);
  visual(duplicate, "table").rows[0]!.cells[1]!.columnId = "success";
  assert.throws(() => parseReport(duplicate), /duplicate IDs/);
  const uncited = structuredClone(report);
  visual(uncited, "table").rows[0]!.cells[0]!.evidenceIds = ["e1"];
  assert.throws(() => parseReport(uncited), /listed evidence/);
});

test("plot requires both coordinates in the same cited observation and well-defined line series", () => {
  const fabricated = structuredClone(report);
  visual(fabricated, "plot").data[0]!.y = 999;
  assert.throws(() => parseReport(fabricated), /x\/y pair/);
  const split = structuredClone(report);
  visual(split, "plot").data[0]!.evidenceId = "e6"; // Contains y=72 but not x=0.
  visual(split, "plot").evidenceIds.push("e6");
  assert.throws(() => parseReport(split), /x\/y pair/);
  const duplicate = structuredClone(report);
  visual(duplicate, "plot").data.push({ ...visual(duplicate, "plot").data[0]! });
  assert.throws(() => parseReport(duplicate), /duplicate x/);
  const singleton = structuredClone(report);
  visual(singleton, "plot").data[0]!.series = "one-point series";
  assert.throws(() => parseReport(singleton), /at least 2 points/);
});

test("plot specs compile actual coordinates, sort lines within series, and preserve scatter points", () => {
  const plots = visualEntries(report.narrative).filter(entry => entry.visual.kind === "plot");
  for (const { visual } of plots) {
    if (visual.kind !== "plot") continue;
    const spec = chartSpec(visual, 400) as any;
    assert.deepEqual(spec.data.values, visual.data);
    assert.equal(spec.mark.type, visual.chartType === "line" ? "line" : "point");
    if (visual.chartType === "line") {
      assert.equal(spec.mark.interpolate, "linear");
      assert.equal(spec.encoding.order.field, "x");
    }
    assert.ok(compile(spec).spec.marks?.length);
  }
});

test("diagram validates topology and per-item evidence, and can lay out a feedback cycle", () => {
  const missing = structuredClone(report);
  visual(missing, "diagram").edges[0]!.to = "unknown";
  assert.throws(() => parseReport(missing), /unknown node/);
  const duplicate = structuredClone(report);
  visual(duplicate, "diagram").nodes[1]!.id = "seeds";
  assert.throws(() => parseReport(duplicate), /duplicate IDs/);
  const uncited = structuredClone(report);
  visual(uncited, "diagram").nodes[0]!.evidenceIds = ["e1"];
  assert.throws(() => parseReport(uncited), /listed evidence/);
  const graph = structuredClone(visual(report, "diagram"));
  graph.edges.push({ from: "merge", to: "seeds", label: "Test cycle", evidenceIds: ["e4"] });
  const layout = layoutDiagram(graph);
  assert.equal(layout.nodes.length, graph.nodes.length);
  assert.equal(layout.edges.length, graph.edges.length);
  assert.ok(layout.nodes.every(node => Number.isFinite(node.x) && Number.isFinite(node.y)));
  const mobile = layoutDiagram(visual(report, "diagram"), 300);
  assert.ok(mobile.width <= 300, "A two-branch diagram fits a mobile content column");
  assert.ok(mobile.nodes.find(node => node.node.id === "merge")!.y > mobile.nodes.find(node => node.node.id === "seeds")!.y);
});

test("blocks preserve text/visual order, unique chart IDs and escaped imported labels", () => {
  const imported = structuredClone(report);
  visual(imported, "table").columns[0]!.label = '<img src=x onerror="alert(1)">';
  visual(imported, "diagram").nodes[0]!.label = '<script>alert(1)</script>';
  const html = renderReportBody(parseReport(imported));
  assert.ok(html.includes("&lt;img"));
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(!html.includes("<script>"));
  const chartIds = [...html.matchAll(/id="(chart-[^"]+)"/g)].map(match => match[1]);
  assert.equal(chartIds.length, 3);
  assert.equal(new Set(chartIds).size, 3);
  assert.ok(html.indexOf('class="report-table"') < html.indexOf('plot-line'));
  assert.ok(html.indexOf('plot-line') < html.indexOf('plot-scatter'));
  const empty = structuredClone(report);
  empty.narrative.sections[0]!.blocks = [visual(empty, "table")];
  assert.throws(() => parseReport(empty), /at least one paragraph/);
  const dangling = structuredClone(report);
  dangling.narrative.sections[0]!.blocks = [{ kind: "paragraph", text: "Unknown claim", claimIds: ["c999"] }];
  assert.throws(() => parseReport(dangling), /unknown claim/);
});

test("model schema exposes blocks without legacy fields and keeps the six-section contract", () => {
  assert.ok(narrativeSchema.safeParse(report.narrative).success);
  const wrongOrder = structuredClone(report);
  wrongOrder.narrative.sections.reverse();
  assert.throws(() => parseReport(wrongOrder), /Sections must appear in order/);
  const wrongVersion = structuredClone(report);
  assert.throws(() => parseReport({ ...wrongVersion, version: 1 }), /narrative/);
});
