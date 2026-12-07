import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createDemo } from "../src/fixtures/demo.js";
import { toBlockNarrative } from "../src/core/content.js";
import type { ReportV2 } from "../src/core/schema.js";
import type { Concept } from "../src/core/background-schema.js";
import { PiUsageMeter } from "../src/core/usage.js";
import { ConceptCard, ConceptDialogHost, ConceptDialogMarkup, PrerequisiteCard, Prerequisites } from "../src/reader/components/concepts.js";

async function fixture(run: (report: ReportV2, concept: Concept) => void) {
  const root = await mkdtemp(join(tmpdir(), "vispaper-react-concepts-"));
  try {
    const base = await createDemo(root, "json");
    const concept: Concept = { id: "context", term: "上下文", aliases: [], summary: "状态 $s_h$ 与上下文。", explanation: "解释下一状态 $s_{h+1}$。", relation: "帮助理解本文的检索步骤。",
      evidenceIds: [base.analysis.evidence[0]!.id], support: [{ sourceId: "paper", page: 1, quote: 'Exact source <script>literal</script> $s_h$' }], prerequisiteIndex: 0 };
    const report: ReportV2 = { ...base, version: 2, narrative: toBlockNarrative(base.narrative), background: { sources: [], concepts: [concept] } };
    run(report, concept);
  } finally { await rm(root, { recursive: true, force: true }); }
}

test("React concept cards escape source data and format authored math without rewriting quotes", async () => fixture((report, concept) => {
  concept.term += ' <img onerror="x">';
  const html = renderToStaticMarkup(createElement(ConceptCard, { report, concept, hidden: false }));
  assert.ok(html.includes("<math")); assert.ok(html.includes("<msub>"));
  assert.ok(html.includes("&lt;img onerror=")); assert.ok(!html.includes('<img onerror="x">'));
  assert.ok(html.includes("<blockquote>Exact source &lt;script&gt;literal&lt;/script&gt; $s_h$</blockquote>"));
  assert.ok(html.includes('data-concept-card="context"'));
  assert.ok(!html.includes('data-explain-concept="context"'));
}));

test("React prerequisite controls reflect saved cards and generation state", async () => fixture((report) => {
  const list = renderToStaticMarkup(createElement(Prerequisites, { report }));
  assert.match(list, /data-prerequisite="0"[^>]*>查看解释 ↗/);
  const meter = new PiUsageMeter(); meter.add({ input: 500, cacheRead: 500, cacheWrite: 0, output: 100, totalTokens: 1100, cacheReadReported: true });
  const running = renderToStaticMarkup(createElement(PrerequisiteCard, { report, index: 0, hidden: false, connected: true,
    state: { running: true, usage: meter.snapshot(), message: "核对出处" } }));
  assert.match(running, /data-enrich-prerequisite="0" disabled=""/);
  assert.ok(running.includes("↑ 1,000 (c 50.0%) ↓ 100"));
  assert.ok(running.includes("核对出处"));
  assert.ok(!running.includes('data-cancel-prerequisite="0" hidden'));
}));

test("React dialog host isolates the interactive root while compatibility markup retains cards", async () => fixture((report) => {
  const host = renderToStaticMarkup(createElement(ConceptDialogHost, { report }));
  assert.equal(host, '<dialog id="concept-dialog" class="concept-dialog" aria-labelledby="concept-title"></dialog>');
  const full = renderToStaticMarkup(createElement(ConceptDialogMarkup, { report }));
  assert.ok(full.includes('id="close-concept"')); assert.ok(full.includes('data-concept-card="context"'));
  assert.ok(full.includes('data-prerequisite-card="0"'));
}));
