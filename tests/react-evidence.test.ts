import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createDemo } from "../src/fixtures/demo.js";
import { EvidenceContent, EvidenceDialogHost, EvidenceDialogMarkup, selectEvidence } from "../src/reader/components/evidence.js";
import type { Report } from "../src/core/schema.js";

let directory: string, report: Report;
before(async () => { directory = await mkdtemp(join(tmpdir(), "vispaper-react-evidence-")); report = await createDemo(directory, "json"); });
after(async () => { await rm(directory, { recursive: true, force: true }); });

test("evidence hosts expose the existing dialog contract in both languages", () => {
  const host = renderToStaticMarkup(createElement(EvidenceDialogHost, { language: "zh" }));
  assert.equal(host, '<dialog id="evidence-dialog" aria-labelledby="evidence-title"></dialog>');
  const markup = renderToStaticMarkup(createElement(EvidenceDialogMarkup, { language: "en" }));
  for (const id of ["evidence-title", "close-evidence", "evidence-meta", "evidence-quote", "evidence-image", "evidence-page-text"]) assert.ok(markup.includes(`id="${id}"`));
  assert.ok(markup.includes("View evidence")); assert.ok(markup.includes("Read the source page"));
});

test("source quotations and pages render verbatim as escaped text rather than math or HTML", () => {
  const value = structuredClone(report), evidence = value.analysis.evidence[0]!, page = value.source.pages.find(item => item.number === evidence.page)!;
  evidence.quote = 'Literal $s_h$ <img src=x onerror="bad()"> & source quote.';
  page.text = 'Original <script>bad()</script>\nKeep $x_i$ exactly.';
  const selection = selectEvidence(value, page.number, evidence.id)!;
  assert.equal(selection.quote, evidence.quote); assert.equal(selection.pageText, page.text);
  const markup = renderToStaticMarkup(createElement(EvidenceContent, { selection }));
  assert.ok(markup.includes("Literal $s_h$ &lt;img")); assert.ok(markup.includes("&lt;script&gt;bad()&lt;/script&gt;"));
  assert.ok(markup.includes("Keep $x_i$ exactly.")); assert.ok(!markup.includes("<math")); assert.ok(!markup.includes("<script>"));
});

test("page selection rejects mismatched evidence and drops a previous page image", () => {
  const value = structuredClone(report), first = value.source.pages[0]!, second = value.source.pages[1]!;
  first.image = "data:image/png;base64,YQ=="; delete second.image;
  const firstView = renderToStaticMarkup(createElement(EvidenceContent, { selection: selectEvidence(value, first.number) }));
  const secondView = renderToStaticMarkup(createElement(EvidenceContent, { selection: selectEvidence(value, second.number) }));
  assert.ok(firstView.includes('src="data:image/png;base64,YQ=="')); assert.ok(!secondView.includes("src="));
  assert.ok(secondView.includes('id="evidence-image"')); assert.ok(secondView.includes("hidden"));
  const evidence = value.analysis.evidence[0]!;
  assert.equal(selectEvidence(value, 999), undefined);
  assert.equal(selectEvidence(value, evidence.page, "missing"), undefined);
  assert.equal(selectEvidence(value, 999, evidence.id), undefined);
});
