import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderInlineMath, renderMathSymbol, escapeHTML } from "../src/reader/format.js";
import { createDemo } from "../src/fixtures/demo.js";
import { renderReportBody } from "../src/export/report-html.js";

test("inline LaTeX renders subscripts and expressions amid escaped prose", () => {
  const html = renderInlineMath(String.raw`状态 $s_h$、动作 \(y_h\)，新状态 $s_{h+1}$；$x < y$ & 条件`);
  assert.equal((html.match(/<math /g) ?? []).length, 4);
  assert.equal((html.match(/<msub>/g) ?? []).length, 3);
  assert.ok(html.includes("状态 "));
  assert.ok(html.includes("&amp; 条件"));
  assert.ok(html.includes('encoding="application/x-tex">s_{h+1}'));
});

test("inline math does not guess file names, currency, display formulas or malformed delimiters", () => {
  for (const value of ["file_name and s_h stay plain", "Prices $5 and $10", String.raw`Price \$5`, "$$s_h$$", "$s_h", String.raw`\(s_h`, "$two words $", '<img src=x onerror="alert(1)">'])
    assert.equal(renderInlineMath(value), escapeHTML(value), value);
  assert.equal(renderInlineMath(""), "");
});

test("invalid or untrusted LaTeX falls back to escaped text without emitting active HTML", () => {
  for (const value of [String.raw`$\unknowncommand{<img src=x onerror=alert(1)>}$`,
    String.raw`$\href{javascript:alert(1)}{x}$`, String.raw`$\htmlClass{evil}{x}$`,
    String.raw`$\includegraphics{https://example.com/track.png}$`, String.raw`$\def\a{\a}\a$`]) {
    const html = renderInlineMath(value);
    assert.equal(html, escapeHTML(value));
    assert.ok(!/<(?:img|script|a|iframe)\b/i.test(html));
  }
});

test("equation symbols render bare and delimited LaTeX, including prefixes and policy subscripts", () => {
  for (const symbol of ["x", "y_i", "y_{0:i-1}", String.raw`Q_\pi`, String.raw`A_\pi`]) {
    const rendered = renderMathSymbol(symbol);
    assert.match(rendered, /<math /);
    assert.equal(renderMathSymbol(`$${symbol}$`), rendered);
    assert.equal(renderMathSymbol(`\\(${symbol}\\)`), rendered);
    if (symbol.includes("_")) assert.match(rendered, /<msub>/);
    if (symbol.includes("\\pi")) assert.match(rendered, /<mi>π<\/mi>/);
  }
  for (const symbol of [String.raw`\unknown{<img src=x>}`, String.raw`\href{javascript:alert(1)}{x}`])
    assert.equal(renderMathSymbol(symbol), escapeHTML(symbol));
  // Prose still requires delimiters; a variable field does not change its behavior.
  assert.equal(renderInlineMath("y_i is a file_name"), "y_i is a file_name");
});

test("the equation variable column typesets every symbol without mutating stored data", async () => {
  const root = await mkdtemp(join(tmpdir(), "vispaper-symbols-"));
  try {
    const report = await createDemo(root, "json");
    const symbols = ["x", "y_i", "y_{0:i-1}", String.raw`Q_\pi`, String.raw`A_\pi`];
    report.narrative.sections[0]!.visual = { kind: "equation", label: "按步优势的定义",
      note: String.raw`教学性说明：RL 中 $A(s_t,a_t)=Q(s_t,a_t)-V(s_t)$，此处保留原文的确定性转移、零中间奖励条件。`,
      latex: String.raw`A_\pi=Q_\pi-V_\pi`, evidenceIds: ["e1"],
      variables: symbols.map(symbol => ({ symbol, meaning: "对应符号的说明" })) };
    const before = structuredClone(report);
    const html = renderReportBody(report);
    const column = html.match(/<dl class="variables">([^]*?)<\/dl>/)![1]!;
    assert.equal((column.match(/<dt><span class="katex">/g) ?? []).length, 5);
    assert.equal((column.match(/<msub>/g) ?? []).length, 4);
    assert.equal((column.match(/<mi>π<\/mi>/g) ?? []).length, 2);
    const note = html.match(/<p class="visual-note">([^]*?)<\/p>/)![1]!;
    assert.match(note, /教学性说明：RL 中 <span class="katex">/);
    assert.equal((note.match(/<msub>/g) ?? []).length, 5);
    assert.ok(note.includes("确定性转移、零中间奖励"));
    assert.deepEqual(report, before);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("flow titles, initial detail, full steps and authored prose share inline math rendering", async () => {
  const root = await mkdtemp(join(tmpdir(), "vispaper-math-"));
  try {
    const report = await createDemo(root, "json");
    const flow = report.narrative.sections.find(section => section.visual.kind === "flow")!.visual;
    if (flow.kind !== "flow") throw new Error("Fixture has no flow");
    flow.steps = [{ title: "状态 $s_h$", detail: "前缀 $x$ < 条件" },
      { title: "动作 $y_h$", detail: "生成 $s_{h+1}$" }];
    report.narrative.sections[0]!.paragraphs[0] = "正文也解释 $s_h$。";
    const originalQuote = report.analysis.evidence[0]!.quote;
    const html = renderReportBody(report);
    assert.match(html, /class="flow-step active"[^]*?<msub>/);
    assert.match(html, /class="step-detail"[^]*?<math[^]*?&lt; 条件<\/p>/);
    assert.match(html, /class="full-flow"[^]*?<msub>/);
    assert.match(html, /正文也解释 <span[^]*?<msub>/);
    assert.equal(report.analysis.evidence[0]!.quote, originalQuote);
  } finally { await rm(root, { recursive: true, force: true }); }
});
