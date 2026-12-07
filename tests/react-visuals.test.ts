import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createComponentsDemo } from "../src/fixtures/components-demo.js";
import { visualEntries } from "../src/core/content.js";
import { dictionary } from "../src/reader/report-labels.js";
import { VisualFigure } from "../src/reader/components/visual.js";
import type { Report, Visual, ReportV2 } from "../src/core/schema.js";

let directory: string, report: ReportV2;
before(async () => {
  directory = await mkdtemp(join(tmpdir(), "vispaper-react-visuals-"));
  report = await createComponentsDemo(directory, "json");
});
after(async () => { await rm(directory, { recursive: true, force: true }); });
const render = (visual: Visual, id = "test", value: Report = report) => renderToStaticMarkup(createElement(VisualFigure, { visual, id, report: value, labels: dictionary[value.reader.language] }));

test("React visual figures preserve drawing and reader interaction boundaries", () => {
  const before = structuredClone(report);
  const rendered = visualEntries(report.narrative).map(({ id, visual }) => ({ id, visual, html: render(visual, id) }));
  for (const { id, visual, html } of rendered) {
    assert.ok(html.startsWith(`<figure class="visual visual-${visual.kind}">`));
    assert.ok(html.includes('class="visual-note"'));
    for (const evidence of visual.evidenceIds) assert.ok(html.includes(`data-evidence="${evidence}"`));
    if (visual.kind === "chart" || visual.kind === "plot") assert.ok(html.includes(`id="chart-${id}"`));
    if (visual.kind === "flow") {
      assert.ok(html.includes(`data-visual="${id}"`));
      for (const marker of ['data-step="0"', 'data-action="prev" disabled', 'data-action="next"', 'class="full-flow" hidden']) assert.ok(html.includes(marker), marker);
    }
    if (visual.kind === "diagram") {
      for (const marker of ['data-node="0"', 'data-node-detail="1" hidden', `id="arrow-${id}"`, `marker-end="url(#arrow-${id})"`]) assert.ok(html.includes(marker), marker);
    }
  }
  assert.deepEqual(report, before);
  assert.equal(render({ kind: "none" }), "");
});

test("React table and equation figures retain accessible cells, exact values and safe math", () => {
  const table = visualEntries(report.narrative).find(entry => entry.visual.kind === "table")!.visual;
  if (table.kind !== "table") throw new Error("Missing fixture table");
  const imported = structuredClone(table);
  imported.columns[0]!.label = '<img src=x onerror="bad()"> $s_h$';
  const html = render(imported);
  assert.ok(html.includes('scope="col"')); assert.ok(html.includes('scope="row"'));
  assert.ok(html.includes('&lt;img')); assert.ok(!html.includes('<img src="x"'));
  assert.ok(html.includes('<msub>'));
  for (const row of imported.rows) for (const cell of row.cells) {
    assert.ok(html.includes(String(cell.value)));
    for (const id of cell.evidenceIds) assert.ok(html.includes(`data-evidence="${id}"`));
  }
  const equation = render({ kind: "equation", label: "优势定义", note: "状态 $s_h$", evidenceIds: ["e1"],
    latex: String.raw`A_\pi=Q_\pi-V_\pi`, variables: [{ symbol: String.raw`Q_\pi`, meaning: "值函数" }, { symbol: "y_i", meaning: "下一步" }] });
  assert.equal((equation.match(/<dt><span class="katex">/g) ?? []).length, 2);
  assert.equal((equation.match(/<dd>/g) ?? []).length, 2);
  assert.ok(equation.includes('<mi>π</mi>'));
  const untrusted = render({ kind: "equation", label: "不可信内容", note: "", evidenceIds: ["e1"],
    latex: String.raw`\href{javascript:alert(1)}{x}`, variables: [{ symbol: String.raw`\href{javascript:alert(1)}{x}`, meaning: "<script>bad()</script>" }] });
  assert.ok(!/<(?:a|script)\b/.test(untrusted));
  assert.ok(untrusted.includes('&lt;script&gt;'));
});

test("React source figures retain page hooks without embedding an unvalidated image URL", () => {
  const html = render({ kind: "source", label: "原文页面", note: "按原文核对", evidenceIds: ["e1"], page: 1 });
  assert.ok(html.includes('data-page="1"'));
  assert.ok(html.includes('data-source-page="1"'));
  assert.ok(html.includes('loading="lazy"'));
  assert.ok(!/<img[^>]+\ssrc=/.test(html));
});
