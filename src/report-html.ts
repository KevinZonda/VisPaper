import katex from "katex";
import type { Report, Visual } from "./schema.js";
import { sectionBlocks, sectionClaimIds, visualEntries } from "./content.js";
import { layoutDiagram } from "./diagram.js";
import { renderConceptList, renderConceptDialog, renderPrerequisites } from "./background-html.js";
import { renderOverview, hasOverview } from "./overview-html.js";
import { renderMethodWalkthrough } from "./method-html.js";
import { escapeHTML, renderInlineMath as m, renderMathSymbol } from "./format.js";
export { escapeHTML } from "./format.js";

export const safeJSON = (value: unknown): string =>
  JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
const e = escapeHTML;
function sourceAttribution(report: Report): string {
  const source = report.source.attribution;
  if (!source) return "";
  if (![source.url, source.licenseUrl].every((url) => /^https?:\/\//.test(url)))
    throw new Error("Attribution links must use HTTP(S)");
  return `<div class="source-attribution"><p>${e(source.authors.join(" · "))}</p><p><a href="${e(source.url)}" target="_blank" rel="noopener noreferrer">arXiv · ${e(source.version)} ↗</a><span> · </span><a href="${e(source.licenseUrl)}" target="_blank" rel="noopener noreferrer">${e(source.license)}</a></p><p>${e(source.adaptationNotice)}</p></div>`;
}
const dictionary = {
  zh: {
    background: "背景",
    problem: "问题",
    prior: "已有方法",
    method: "本文方法",
    results: "实验与证据",
    limits: "适用边界",
    source: "原文",
    evidence: "查看证据",
    takeaway: "记住这一点",
    step: "点击步骤查看解释",
    previous: "上一步",
    next: "下一步",
    all: "显示完整流程",
    schematic: "概念示意",
    measurement: "论文数据",
    equation: "公式拆解",
    original: "原文页面",
    data: "查看数据与出处",
    metric: "指标",
    value: "数值",
    close: "关闭",
    outline: "阅读路线",
    prerequisites: "阅读前你需要知道",
    summary: "读完，你将能解释",
    checks: "出处与检查",
    caveat: "检查范围",
    quote: "引文",
    page: "页",
    intro: "用问题串起一篇论文",
    steps: "步骤",
    interpretation: "包含教学推断",
    download: "下载讲解数据",
    text: "展开本页原文",
    details: "图解与说明",
    teaching: "教学示例 · 数据用于演示流程",
    read: "分钟阅读",
    onThisPage: "本文",
    conditions: "比较条件",
    series: "系列",
    relations: "连线与出处",
    selectNode: "选择节点查看解释；图内可横向滚动",
  },
  en: {
    background: "Context",
    problem: "The problem",
    prior: "Prior approaches",
    method: "The method",
    results: "Results & evidence",
    limits: "Boundaries",
    source: "Source",
    evidence: "View evidence",
    takeaway: "The key idea",
    step: "Select a step to explore",
    previous: "Previous",
    next: "Next",
    all: "Show full process",
    schematic: "Conceptual diagram",
    measurement: "Reported data",
    equation: "Equation explained",
    original: "Original page",
    data: "Data & sources",
    metric: "Metric",
    value: "Value",
    close: "Close",
    outline: "Reading path",
    prerequisites: "Before you begin",
    summary: "What you will understand",
    checks: "Sources & checks",
    caveat: "Scope of verification",
    quote: "Quote",
    page: "Page",
    intro: "A paper, connected by questions",
    steps: "Steps",
    interpretation: "Includes interpretation",
    download: "Download explanation data",
    text: "Read the source page",
    details: "Diagram & explanation",
    teaching: "Teaching example · illustrative data",
    read: "min read",
    onThisPage: "On this page",
    conditions: "Comparison conditions",
    series: "Series",
    relations: "Connections & sources",
    selectNode: "Select a node to explore; scroll within the diagram",
  },
};
type Labels = typeof dictionary.zh | typeof dictionary.en;

function evidenceButtons(ids: string[], report: Report, t: Labels): string {
  return ids
    .map((id) => {
      const evidence = report.analysis.evidence.find((item) => item.id === id);
      return evidence
        ? `<button class="citation" data-evidence="${e(id)}" aria-label="${e(t.evidence)} ${e(id)}">${e(id)} <span>↗ ${e(t.page)} ${evidence.page}</span></button>`
        : "";
    })
    .join("");
}

function steps(items: { title: string; detail: string }[]): string {
  return items
    .map(
      (item, i) =>
        `<button class="flow-step${i === 0 ? " active" : ""}" data-step="${i}" aria-pressed="${i === 0}"><span class="step-no">${String(i + 1).padStart(2, "0")}</span><span>${m(item.title)}</span></button>`,
    )
    .join('<span class="flow-arrow" aria-hidden="true">→</span>');
}

function renderVisual(
  v: Visual,
  id: string,
  report: Report,
  t: Labels,
): string {
  if (v.kind === "none") return "";
  const kindLabel =
    v.kind === "chart" || v.kind === "plot" || v.kind === "table"
      ? t.measurement
      : v.kind === "equation"
        ? t.equation
        : v.kind === "source"
          ? t.original
          : t.schematic;
  let content = "";
  if (v.kind === "flow")
    content = `<div class="stepper" data-visual="${e(id)}"><div class="flow-track">${steps(v.steps)}</div><p class="step-detail" aria-live="polite">${m(v.steps[0]!.detail)}</p><div class="flow-controls"><button data-action="prev" disabled>${e(t.previous)}</button><span class="step-count">1 / ${v.steps.length}</span><button data-action="next">${e(t.next)} →</button><button data-action="all">${e(t.all)}</button></div><ol class="full-flow" hidden>${v.steps.map((s) => `<li><strong>${m(s.title)}</strong><p>${m(s.detail)}</p></li>`).join("")}</ol></div>`;
  if (v.kind === "comparison")
    content = `<div class="comparison">${[v.left, v.right].map((side, i) => `<div class="compare-side side-${i}"><p class="compare-label">${i === 0 ? "A" : "B"} / ${m(side.title)}</p><ol>${side.steps.map((s) => `<li><strong>${m(s.title)}</strong><p>${m(s.detail)}</p></li>`).join("")}</ol></div>`).join("")}</div>`;
  if (v.kind === "chart")
    content = `<div class="chart" id="chart-${e(id)}" role="img" aria-label="${e(v.label)}"></div><details open class="chart-data"><summary>${e(t.data)}</summary><div class="table-scroll"><table><thead><tr><th>${e(v.xLabel)}</th><th>${e(v.yLabel)}${v.unit ? ` (${e(v.unit)})` : ""}</th><th>${e(t.source)}</th></tr></thead><tbody>${v.data.map((row) => `<tr><td>${m(row.label)}</td><td class="number">${row.value}</td><td>${evidenceButtons([row.evidenceId], report, t)}</td></tr>`).join("")}</tbody></table></div></details>`;
  if (v.kind === "table")
    content = `<p class="comparison-conditions"><strong>${e(t.conditions)}</strong> · ${m(v.conditions)}</p><div class="table-scroll" tabindex="0" aria-label="${e(v.label)}"><table class="report-table"><thead><tr><th scope="col">${m(v.rowLabel)}</th>${v.columns.map(column => `<th scope="col">${m(column.label)}${column.unit ? ` (${m(column.unit)})` : ""}</th>`).join("")}</tr></thead><tbody>${v.rows.map(row => `<tr><th scope="row">${m(row.label)}</th>${v.columns.map(column => {
      const cell = row.cells.find(cell => cell.columnId === column.id)!;
      return `<td><span class="cell-value${typeof cell.value === "number" ? " number" : ""}">${m(String(cell.value))}</span><div class="cell-sources">${evidenceButtons(cell.evidenceIds, report, t)}</div></td>`;
    }).join("")}</tr>`).join("")}</tbody></table></div>`;
  if (v.kind === "plot")
    content = `<p class="comparison-conditions"><strong>${e(t.conditions)}</strong> · ${m(v.conditions)}</p><div class="chart plot-${v.chartType}" id="chart-${e(id)}" role="img" aria-label="${e(v.label)}"></div><details open class="chart-data"><summary>${e(t.data)}</summary><div class="table-scroll"><table><thead><tr><th scope="col">${e(t.series)}</th><th scope="col">${e(v.xLabel)}${v.xUnit ? ` (${e(v.xUnit)})` : ""}</th><th scope="col">${e(v.yLabel)}${v.yUnit ? ` (${e(v.yUnit)})` : ""}</th><th scope="col">${e(t.source)}</th></tr></thead><tbody>${v.data.map(point => `<tr><td>${e(point.series)}</td><td class="number">${point.x}</td><td class="number">${point.y}</td><td>${evidenceButtons([point.evidenceId], report, t)}</td></tr>`).join("")}</tbody></table></div></details>`;
  if (v.kind === "diagram") {
    const layout = layoutDiagram(v);
    content = `<div class="diagram" data-visual="${e(id)}"><p class="diagram-hint">${e(t.selectNode)}</p><div class="diagram-scroll" tabindex="0" aria-label="${e(v.label)}"><div class="diagram-board" style="width:${layout.width}px;height:${layout.height}px"><svg class="diagram-links" width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}" aria-hidden="true"><defs><marker id="arrow-${e(id)}" viewBox="0 0 8 8" refX="8" refY="4" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M 0 0 L 8 4 L 0 8 z" /></marker></defs>${layout.edges.map(({ path }) => `<path class="diagram-edge" d="${path}" marker-end="url(#arrow-${e(id)})" />`).join("")}</svg>${layout.nodes.map(({ node, x, y }) => {
      const index = v.nodes.findIndex(item => item.id === node.id);
      return `<button class="diagram-node${index === 0 ? " active" : ""}" data-node="${index}" aria-pressed="${index === 0}" style="left:${x}px;top:${y}px;width:${layout.nodeWidth}px;height:${layout.nodeHeight}px">${m(node.label)}</button>`;
    }).join("")}</div></div>${v.nodes.map((node, index) => `<div class="diagram-detail" data-node-detail="${index}"${index ? " hidden" : ""}><h4>${m(node.label)}</h4><p>${m(node.detail)}</p><div class="citations">${evidenceButtons(node.evidenceIds, report, t)}</div></div>`).join("")}<details class="diagram-relations"><summary>${e(t.relations)}</summary><ol>${v.edges.map(edge => `<li><p><strong>${m(v.nodes.find(node => node.id === edge.from)!.label)} → ${m(v.nodes.find(node => node.id === edge.to)!.label)}</strong><br>${m(edge.label)}</p><div class="citations">${evidenceButtons(edge.evidenceIds, report, t)}</div></li>`).join("")}</ol></details></div>`;
  }
  if (v.kind === "equation")
    content = `<div class="equation">${katex.renderToString(v.latex, { throwOnError: false, trust: false, displayMode: true, output: "mathml" })}</div><dl class="variables">${v.variables.map((item) => `<div><dt>${renderMathSymbol(item.symbol)}</dt><dd>${m(item.meaning)}</dd></div>`).join("")}</dl>`;
  if (v.kind === "source")
    content = `<button class="source-image-trigger" data-page="${v.page}"><img data-source-page="${v.page}" alt="${e(t.original)} ${v.page}" loading="lazy"><span>${e(t.original)} ${v.page} ↗</span></button>`;
  return `<figure class="visual visual-${v.kind}"><figcaption><span class="visual-type">${e(kindLabel)}</span><h3>${m(v.label)}</h3></figcaption>${content}<p class="visual-note">${m(v.note)}</p><div class="citations">${evidenceButtons(v.evidenceIds, report, t)}</div></figure>`;
}

export function renderReportBody(report: Report, allowImport = false): string {
  const t = dictionary[report.reader.language];
  const sections = report.narrative.sections;
  const teaching = /^(?:teaching|blocks)-paper\.(md|pdf)$/.test(report.source.fileName);
  const attribution = sourceAttribution(report);
  const visuals = visualEntries(report.narrative);
  return `  <div class="reading-progress" aria-hidden="true"></div>
  <header class="topbar"><a class="brand" href="#top"><span class="brand-mark">v<span>p</span></span>VisPaper<span class="brand-caption">PAPERS, MADE READABLE</span></a><div class="top-actions">${allowImport ? `<button id="return-parent" hidden>${report.reader.language === "zh" ? "← 返回上篇论文" : "← Back to parent paper"}</button>` : ""}${allowImport ? `<button data-open-report>${report.reader.language === "zh" ? "打开其他讲解" : "Open another report"}</button><button data-open-library hidden>${report.reader.language === "zh" ? "书架" : "Library"}</button><button data-toggle-read hidden>${report.reader.language === "zh" ? "标记已读" : "Mark read"}</button>` : ""}<button id="download-report">${e(t.download)} ↓</button><a href="#verification">${e(t.checks)} ↗</a></div></header>
  <main id="top">${report.version === 2 && report.readingContext ? `<p class="reading-context">${report.reader.language === "zh" ? "从" : "From"} ${e(report.readingContext.parentTitle)} · ${e(report.readingContext.conceptTerm)}</p>` : ""}<section class="hero"><div class="hero-main"><p class="eyebrow"><span class="status-dot"></span>${e(t.intro)}</p>${teaching ? `<p class="teaching-badge">${e(t.teaching)}</p>` : ""}<h1>${m(report.narrative.title)}</h1><p class="dek">${m(report.narrative.dek)}</p><div class="hero-meta"><span>${report.reader.minutes} ${e(t.read)}</span><span>${sections.length} ${e(t.steps)}</span><span>${report.analysis.evidence.length} ${report.reader.language === "zh" ? "处原文证据" : "source excerpts"}</span></div></div><div class="paper-card"><span class="paper-card-top">THE PAPER / 01</span><h2>${e(report.source.title)}</h2><p>${m(report.analysis.oneSentence)}</p><span class="paper-file">↳ ${e(report.source.fileName)}</span></div></section>
  <div class="reading-layout"><aside class="sidebar"><p class="sidebar-label">${e(t.outline)}</p><nav aria-label="${e(t.outline)}">${hasOverview(report) ? `<a href="#research-overview"><span>00</span>${report.reader.language === "zh" ? "作者与知识脉络" : "Authors & lineage"}</a>` : ""}${sections.map((s, i) => `<a href="#${e(s.id)}"><span>${String(i + 1).padStart(2, "0")}</span>${e(t[s.kind])}</a>`).join("")}</nav><div class="reader-note"><span>${e(t.onThisPage)}</span><p>${e(report.reader.audience)}</p></div></aside>
  <article>${renderOverview(report)}<section class="orientation"><p class="eyebrow">START HERE</p><h2>${e(t.summary)}</h2><ul class="takeaways">${report.narrative.takeaways.map((item) => `<li>${m(item)}</li>`).join("")}</ul>${renderPrerequisites(report)}${report.analysis.overview?.nodes.length ? "" : renderConceptList(report)}</section>
  ${sections
    .map((s, i) => {
      const allClaims = sectionClaimIds(s);
      const claimIds = allClaims.flatMap(
        (id) =>
          report.analysis.claims.find((c) => c.id === id)?.evidenceIds ?? [],
      );
      const interpretation = allClaims.some(
        (id) =>
          report.analysis.claims.find((c) => c.id === id)?.status ===
          "interpretation",
      );
      const blocks = sectionBlocks(s).map(block => block.kind === "paragraph"
        ? `<div class="prose content-block"><p>${m(block.text)}</p></div>`
        : renderVisual(block, visuals.find(entry => entry.visual === block)!.id, report, t),
      ).join("");
      const guide = "walkthrough" in s ? s.walkthrough : undefined;
      const content = guide ? `${renderMethodWalkthrough(guide, report)}<details class="method-technical"><summary>${report.reader.language === "zh" ? "展开公式、算法细节与理论依据" : "Equations, algorithm details & theory"}</summary>${blocks}</details>` : blocks;
      return `<section class="paper-section" id="${e(s.id)}"><div class="section-kicker"><span>${String(i + 1).padStart(2, "0")}</span>${e(t[s.kind])}${interpretation ? `<small>${e(t.interpretation)}</small>` : ""}</div><h2>${m(s.title)}</h2><p class="question">${m(s.question)}</p>${content}<div class="takeaway"><span>↳ ${e(t.takeaway)}</span><p>${m(s.takeaway)}</p></div><details class="section-sources"><summary>${e(t.evidence)} · ${new Set(claimIds).size}</summary><div class="citations">${evidenceButtons([...new Set(claimIds)], report, t)}</div></details></section>`;
    })
    .join("")}
  <section id="verification" class="verification"><p class="eyebrow">TRACE IT BACK</p><h2>${e(t.checks)}</h2>${attribution}<ul class="checks">${report.verification.checks.map((check) => `<li><span>✓</span>${e(check)}</li>`).join("")}</ul><details><summary>${e(t.caveat)}</summary><ul>${report.verification.warnings.map((w) => `<li>${e(w)}</li>`).join("")}</ul></details><p class="source-metadata">${e(report.source.fileName)} · SHA-256 ${e(report.source.sha256.slice(0, 16))}…<br>${e(report.generatedAt)} · ${e(report.provider)}</p></section>
  </article></div></main><footer><a class="brand" href="#top">VisPaper</a><p>${report.reader.language === "zh" ? "理解一个问题，沿着证据继续追问。" : "Understand the question. Follow the evidence."}</p><a href="#top">↑ TOP</a></footer>
  <dialog id="evidence-dialog" aria-labelledby="evidence-title"><div class="dialog-head"><h2 id="evidence-title">${e(t.evidence)}</h2><button id="close-evidence" aria-label="${e(t.close)}">×</button></div><p id="evidence-meta" class="eyebrow"></p><blockquote id="evidence-quote"></blockquote><img id="evidence-image" alt="${e(t.original)}" hidden><details><summary>${e(t.text)}</summary><pre id="evidence-page-text"></pre></details></dialog>
  ${renderConceptDialog(report)}
`;
}
