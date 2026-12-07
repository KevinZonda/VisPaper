import { readFile, writeFile, rename } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import katex from "katex";
import type { Report, Visual } from "./schema.js";

export const escapeHTML = (value: string): string =>
  value.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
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
        `<button class="flow-step${i === 0 ? " active" : ""}" data-step="${i}" aria-pressed="${i === 0}"><span class="step-no">${String(i + 1).padStart(2, "0")}</span><span>${e(item.title)}</span></button>`,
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
    v.kind === "chart"
      ? t.measurement
      : v.kind === "equation"
        ? t.equation
        : v.kind === "source"
          ? t.original
          : t.schematic;
  let content = "";
  if (v.kind === "flow")
    content = `<div class="stepper" data-visual="${e(id)}"><div class="flow-track">${steps(v.steps)}</div><p class="step-detail" aria-live="polite">${e(v.steps[0]!.detail)}</p><div class="flow-controls"><button data-action="prev" disabled>${e(t.previous)}</button><span class="step-count">1 / ${v.steps.length}</span><button data-action="next">${e(t.next)} →</button><button data-action="all">${e(t.all)}</button></div><ol class="full-flow" hidden>${v.steps.map((s) => `<li><strong>${e(s.title)}</strong><p>${e(s.detail)}</p></li>`).join("")}</ol></div>`;
  if (v.kind === "comparison")
    content = `<div class="comparison">${[v.left, v.right].map((side, i) => `<div class="compare-side side-${i}"><p class="compare-label">${i === 0 ? "A" : "B"} / ${e(side.title)}</p><ol>${side.steps.map((s) => `<li><strong>${e(s.title)}</strong><p>${e(s.detail)}</p></li>`).join("")}</ol></div>`).join("")}</div>`;
  if (v.kind === "chart")
    content = `<div class="chart" id="chart-${e(id)}" role="img" aria-label="${e(v.label)}"></div><details open class="chart-data"><summary>${e(t.data)}</summary><div class="table-scroll"><table><thead><tr><th>${e(v.xLabel)}</th><th>${e(v.yLabel)}${v.unit ? ` (${e(v.unit)})` : ""}</th><th>${e(t.source)}</th></tr></thead><tbody>${v.data.map((row) => `<tr><td>${e(row.label)}</td><td class="number">${row.value}</td><td>${evidenceButtons([row.evidenceId], report, t)}</td></tr>`).join("")}</tbody></table></div></details>`;
  if (v.kind === "equation")
    content = `<div class="equation">${katex.renderToString(v.latex, { throwOnError: false, trust: false, displayMode: true, output: "mathml" })}</div><dl class="variables">${v.variables.map((item) => `<div><dt>${e(item.symbol)}</dt><dd>${e(item.meaning)}</dd></div>`).join("")}</dl>`;
  if (v.kind === "source")
    content = `<button class="source-image-trigger" data-page="${v.page}"><img data-source-page="${v.page}" alt="${e(t.original)} ${v.page}" loading="lazy"><span>${e(t.original)} ${v.page} ↗</span></button>`;
  return `<figure class="visual visual-${v.kind}"><figcaption><span class="visual-type">${e(kindLabel)}</span><h3>${e(v.label)}</h3></figcaption>${content}<p class="visual-note">${e(v.note)}</p><div class="citations">${evidenceButtons(v.evidenceIds, report, t)}</div></figure>`;
}

export async function renderReport(
  report: Report,
  output: string,
): Promise<void> {
  const t = dictionary[report.reader.language];
  const css = await readFile(
    fileURLToPath(new URL("./styles.css", import.meta.url)),
    "utf8",
  ).catch(() =>
    readFile(
      fileURLToPath(new URL("../src/styles.css", import.meta.url)),
      "utf8",
    ),
  );
  const bundledFile = fileURLToPath(
    new URL("./client.bundle.js", import.meta.url),
  );
  let client: string;
  try {
    client = await readFile(bundledFile, "utf8");
  } catch {
    const { build } = await import("esbuild");
    const result = await build({
      entryPoints: [fileURLToPath(new URL("./client.ts", import.meta.url))],
      bundle: true,
      write: false,
      minify: true,
      format: "iife",
      platform: "browser",
      target: "es2022",
    });
    client = result.outputFiles[0]!.text;
  }
  const portable = structuredClone(report);
  for (const page of portable.source.pages)
    if (page.image) {
      if (/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(page.image))
        continue;
      const path = resolve(output, page.image);
      if (!path.startsWith(resolve(output) + sep))
        throw new Error("Source image must be inside the report directory");
      page.image = `data:image/jpeg;base64,${(await readFile(path)).toString("base64")}`;
    }
  const sections = report.narrative.sections;
  const teaching = /^teaching-paper\.(md|pdf)$/.test(report.source.fileName);
  const attribution = sourceAttribution(report);
  const html = `<!doctype html><html lang="${report.reader.language === "zh" ? "zh-CN" : "en"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${e(report.narrative.title)} · VisPaper</title><style>${css}</style></head><body>
  <div class="reading-progress" aria-hidden="true"></div>
  <header class="topbar"><a class="brand" href="#top"><span class="brand-mark">v<span>p</span></span>VisPaper<span class="brand-caption">PAPERS, MADE READABLE</span></a><div class="top-actions"><button id="download-report">${e(t.download)} ↓</button><a href="#verification">${e(t.checks)} ↗</a></div></header>
  <main id="top"><section class="hero"><div class="hero-main"><p class="eyebrow"><span class="status-dot"></span>${e(t.intro)}</p>${teaching ? `<p class="teaching-badge">${e(t.teaching)}</p>` : ""}<h1>${e(report.narrative.title)}</h1><p class="dek">${e(report.narrative.dek)}</p><div class="hero-meta"><span>${report.reader.minutes} ${e(t.read)}</span><span>${sections.length} ${e(t.steps)}</span><span>${report.analysis.evidence.length} ${report.reader.language === "zh" ? "处原文证据" : "source excerpts"}</span></div></div><div class="paper-card"><span class="paper-card-top">THE PAPER / 01</span><h2>${e(report.source.title)}</h2><p>${e(report.analysis.oneSentence)}</p><span class="paper-file">↳ ${e(report.source.fileName)}</span></div></section>
  <div class="reading-layout"><aside class="sidebar"><p class="sidebar-label">${e(t.outline)}</p><nav aria-label="${e(t.outline)}">${sections.map((s, i) => `<a href="#${e(s.id)}"><span>${String(i + 1).padStart(2, "0")}</span>${e(t[s.kind])}</a>`).join("")}</nav><div class="reader-note"><span>${e(t.onThisPage)}</span><p>${e(report.reader.audience)}</p></div></aside>
  <article><section class="orientation"><p class="eyebrow">START HERE</p><h2>${e(t.summary)}</h2><ul class="takeaways">${report.narrative.takeaways.map((item) => `<li>${e(item)}</li>`).join("")}</ul><details class="prerequisites"><summary>${e(t.prerequisites)}</summary><ul>${report.analysis.prerequisites.map((item) => `<li>${e(item)}</li>`).join("")}</ul></details></section>
  ${sections
    .map((s, i) => {
      const claimIds = s.claimIds.flatMap(
        (id) =>
          report.analysis.claims.find((c) => c.id === id)?.evidenceIds ?? [],
      );
      const interpretation = s.claimIds.some(
        (id) =>
          report.analysis.claims.find((c) => c.id === id)?.status ===
          "interpretation",
      );
      return `<section class="paper-section" id="${e(s.id)}"><div class="section-kicker"><span>${String(i + 1).padStart(2, "0")}</span>${e(t[s.kind])}${interpretation ? `<small>${e(t.interpretation)}</small>` : ""}</div><h2>${e(s.title)}</h2><p class="question">${e(s.question)}</p><div class="prose">${s.paragraphs.map((p) => `<p>${e(p)}</p>`).join("")}</div>${renderVisual(s.visual, s.id, report, t)}<div class="takeaway"><span>↳ ${e(t.takeaway)}</span><p>${e(s.takeaway)}</p></div><details class="section-sources"><summary>${e(t.evidence)} · ${new Set(claimIds).size}</summary><div class="citations">${evidenceButtons([...new Set(claimIds)], report, t)}</div></details></section>`;
    })
    .join("")}
  <section id="verification" class="verification"><p class="eyebrow">TRACE IT BACK</p><h2>${e(t.checks)}</h2>${attribution}<ul class="checks">${report.verification.checks.map((check) => `<li><span>✓</span>${e(check)}</li>`).join("")}</ul><details><summary>${e(t.caveat)}</summary><ul>${report.verification.warnings.map((w) => `<li>${e(w)}</li>`).join("")}</ul></details><p class="source-metadata">${e(report.source.fileName)} · SHA-256 ${e(report.source.sha256.slice(0, 16))}…<br>${e(report.generatedAt)} · ${e(report.provider)}</p></section>
  </article></div></main><footer><a class="brand" href="#top">VisPaper</a><p>${report.reader.language === "zh" ? "理解一个问题，沿着证据继续追问。" : "Understand the question. Follow the evidence."}</p><a href="#top">↑ TOP</a></footer>
  <dialog id="evidence-dialog" aria-labelledby="evidence-title"><div class="dialog-head"><h2 id="evidence-title">${e(t.evidence)}</h2><button id="close-evidence" aria-label="${e(t.close)}">×</button></div><p id="evidence-meta" class="eyebrow"></p><blockquote id="evidence-quote"></blockquote><img id="evidence-image" alt="${e(t.original)}" hidden><details><summary>${e(t.text)}</summary><pre id="evidence-page-text"></pre></details></dialog>
  <script id="report-data" type="application/json">${safeJSON(portable)}</script><script>${client.replace(/<\/script/gi, "<\\/script")}</script></body></html>`;
  const path = join(output, "index.html");
  await writeFile(`${path}.tmp`, html);
  await rename(`${path}.tmp`, path);
}
