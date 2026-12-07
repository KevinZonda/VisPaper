import type { Report } from "./schema.js";
import type { MethodWalkthrough } from "./method-schema.js";
import { escapeHTML as e, renderInlineMath as m } from "./format.js";

export const methodStepId = (id: string): string => `method-step-${id}`;
function citations(claimIds: string[], report: Report): string {
  const ids = [...new Set(claimIds.flatMap(id => report.analysis.claims.find(claim => claim.id === id)?.evidenceIds ?? []))];
  return ids.map(id => `<button class="citation" data-evidence="${e(id)}">${e(id)} ↗</button>`).join("");
}
export function renderMethodWalkthrough(guide: MethodWalkthrough, report: Report): string {
  const zh = report.reader.language === "zh";
  return `<div class="method-walkthrough content-block" data-method-walkthrough><p class="eyebrow">${zh ? "先走一遍，再看细节" : "FOLLOW THE PROCESS"}</p><p class="method-overview">${m(guide.overview)}</p>
    <aside class="method-running-example"><span>${guide.example.kind === "source" ? zh ? "论文中的例子" : "SOURCE EXAMPLE" : zh ? "教学示例" : "ILLUSTRATIVE EXAMPLE"}</span><h3>${m(guide.example.title)}</h3><p>${m(guide.example.setup)}</p><div class="citations">${citations(guide.example.claimIds, report)}</div></aside>
    ${guide.terms.length ? `<details class="method-terms"><summary>${zh ? "先认清这几个术语" : "Terms used below"} · ${guide.terms.length}</summary><dl>${guide.terms.map(term => `<div><dt>${m(term.term)}</dt><dd>${m(term.meaning)}<div class="citations">${citations(term.claimIds, report)}</div></dd></div>`).join("")}</dl></details>` : ""}
    <div class="method-step-nav" aria-label="${zh ? "方法步骤" : "Method steps"}">${guide.steps.map((step, index) => `<button data-method-select="${index}" aria-controls="${methodStepId(step.id)}" aria-pressed="${index === 0}"><span>${String(index + 1).padStart(2, "0")}</span>${m(step.title)}</button>`).join("")}</div>
    ${guide.steps.map((step, index) => `<section class="method-step" id="${methodStepId(step.id)}" data-method-index="${index}"${index ? " hidden" : ""}><p class="method-step-number">${zh ? "步骤" : "STEP"} ${index + 1} / ${guide.steps.length}</p><h3>${m(step.title)}</h3><dl>${[[zh ? "输入" : "Input", step.input], [zh ? "操作" : "Action", step.action], [zh ? "输出" : "Output", step.output], [zh ? "为什么需要这一步" : "Why this step", step.why]].map(([label, value]) => `<div><dt>${e(label!)}</dt><dd>${m(value!)}</dd></div>`).join("")}</dl><div class="method-example-state"><strong>${zh ? "回到刚才的例子" : "In the running example"}</strong><p>${m(step.example)}</p></div><div class="citations">${citations(step.claimIds, report)}</div></section>`).join("")}
    <div class="method-controls"><button data-method-prev disabled>${zh ? "← 上一步" : "← Previous"}</button><span data-method-count aria-live="polite">1 / ${guide.steps.length}</span><button data-method-next>${zh ? "下一步 →" : "Next →"}</button><button data-method-all aria-expanded="false">${zh ? "展开全部步骤" : "Show all steps"}</button></div></div>`;
}
