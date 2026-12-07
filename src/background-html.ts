import { renderTokenUsage } from "./usage-html.js";
import type { Report } from "./schema.js";
import { escapeHTML as e, renderInlineMath as m } from "./format.js";
import type { Concept } from "./background-schema.js";
import { prerequisiteConcept } from "./prerequisites.js";

export function renderPrerequisites(report: Report): string {
  const zh = report.reader.language === "zh";
  return `<details class="prerequisites"><summary>${zh ? "阅读前你需要知道" : "Before you begin"}</summary><p class="prerequisite-hint">${zh ? "点击术语查看已有解释；也可以按需补充整项背景。" : "Select a term to read its card, or request an explanation for an entire item."}</p><ul>${report.analysis.prerequisites.map((item, index) => `<li><span data-prerequisite-text>${m(item)}</span> <button class="prerequisite-link" data-prerequisite="${index}" aria-controls="concept-dialog">${prerequisiteConcept(report, index) ? (zh ? "查看解释" : "Read explanation") : (zh ? "补充解释" : "Explain this")} ↗</button></li>`).join("")}</ul></details>`;
}

export function renderPrerequisiteCard(report: Report, index: number): string {
  const zh = report.reader.language === "zh";
  return `<section data-prerequisite-card="${index}" hidden><p class="eyebrow">${zh ? "帮助理解本文" : "FOR THIS PAPER"}</p><h3>${zh ? "补充这项背景" : "Explain this prerequisite"}</h3><p>${m(report.analysis.prerequisites[index]!)}</p><p>${zh ? "结合本文解释定义、原理和用途，并附上出处。若能核对到引用的原论文，会一并检索。结果会保存在本机书架，也会包含在下载数据中。" : "Get a definition, mechanism and role in this paper, with sources. A verifiable original reference will also be retrieved. The result is saved locally and included in downloads."}</p><div class="concept-deep"><button data-enrich-prerequisite="${index}" disabled>${zh ? "补充解释" : "Explain this"}</button><button data-cancel-prerequisite="${index}" hidden>${zh ? "取消任务" : "Cancel task"}</button><p data-prerequisite-connection>${zh ? "在 Viewer 中连接本机 CLI 后即可补充。" : "Connect the Viewer to your local CLI to request an explanation."}</p>${renderTokenUsage()}<p data-prerequisite-status role="status" aria-live="polite"></p></div></section>`;
}

export function renderConceptList(report: Report): string {
  const concepts = report.version === 2 ? report.background?.concepts : undefined;
  if (!concepts?.length) return "";
  const zh = report.reader.language === "zh";
  return `<section class="background-knowledge" aria-labelledby="concepts-title"><h3 id="concepts-title">${zh ? "补上这些背景，再接着读" : "Background for this paper"}</h3><p>${zh ? "点击概念查看原理、它与本文的关系和出处。" : "Select a concept for its mechanism, role in this paper, and sources."}</p><div class="concept-list">${concepts.map(concept => `<button class="concept-preview" data-concept="${e(concept.id)}" aria-controls="concept-dialog"><strong>${e(concept.term)}</strong><span>${m(concept.summary)}</span></button>`).join("")}</div></section>`;
}

export function renderConceptDialog(report: Report): string {
  const background = report.version === 2 ? report.background : undefined;
  if (!background?.concepts.length && !report.analysis.prerequisites.length) return "";
  const zh = report.reader.language === "zh";
  return `<dialog id="concept-dialog" class="concept-dialog" aria-labelledby="concept-title"><div class="dialog-head"><h2 id="concept-title">${zh ? "背景知识" : "Background"}</h2><button id="close-concept" aria-label="${zh ? "关闭" : "Close"}">×</button></div>${background?.concepts.map(concept => renderConceptCard(report, concept)).join("") ?? ""}${report.analysis.prerequisites.map((_, index) => renderPrerequisiteCard(report, index)).join("")}</dialog>`;
}

export function renderConceptCard(report: Report, concept: Concept): string {
    const background = report.version === 2 ? report.background : undefined;
    const zh = report.reader.language === "zh";
    const original = background?.sources.find(source => source.id === concept.paperSourceId);
    return `<section id="concept-${e(concept.id)}" data-concept-card="${e(concept.id)}" hidden><p class="eyebrow">${zh ? "帮助理解本文" : "FOR THIS PAPER"}</p><h3>${e(concept.term)}</h3><p class="concept-summary">${m(concept.summary)}</p><h4>${zh ? "它怎样工作" : "How it works"}</h4><p>${m(concept.explanation)}</p><h4>${zh ? "为什么本文会用到它" : "Its role in this paper"}</h4><p>${m(concept.relation)}</p><div class="citations">${concept.evidenceIds.map(id => `<button class="citation" data-evidence="${e(id)}">${zh ? "本文证据" : "Paper evidence"} ${e(id)} ↗</button>`).join("")}</div><details class="concept-sources"><summary>${zh ? "概念解释的出处" : "Sources for this explanation"}</summary>${concept.support.map(support => {
      const source = background?.sources.find(source => source.id === support.sourceId);
      return `<div class="concept-source"><p>${support.sourceId === "paper" ? (zh ? "当前论文" : "Current paper") : (zh ? "补充原论文" : "Background paper")} · ${e(source?.title ?? report.source.title)} · ${zh ? "第" : "p."} ${support.page} ${zh ? "页" : ""}</p><blockquote>${e(support.quote)}</blockquote>${source ? `<a href="${e(source.url)}" target="_blank" rel="noopener noreferrer">${zh ? "查看原论文" : "View original paper"} ↗</a>` : ""}</div>`;
    }).join("")}</details>${concept.reviewNotes?.length ? `<details class="concept-sources"><summary>${zh ? "阅读提示与限制" : "Reading notes and limitations"}</summary><ul>${concept.reviewNotes.map(note => `<li>${e(note)}</li>`).join("")}</ul></details>` : ""}${renderTokenUsage()}${original ? `<div class="concept-deep"><p>${e(original.title)}</p>${original.authors?.length || original.year ? `<p class="concept-paper-authors">${original.authors?.map(e).join(" · ") ?? ""}${original.year ? ` · ${original.year}` : ""}</p>` : ""}<a href="${e(original.url)}" target="_blank" rel="noopener noreferrer">${zh ? "打开原论文" : "Open original paper"} ↗</a><button data-explain-concept="${e(concept.id)}" disabled>${zh ? "解读原论文" : "Explain original paper"}</button><button data-cancel-concept="${e(concept.id)}" hidden>${zh ? "取消任务" : "Cancel task"}</button><p data-concept-connection>${zh ? "在 Viewer 中连接本机 CLI，即可生成完整解读。" : "Connect the Viewer to your local CLI to generate a full explanation."}</p><p data-concept-status role="status" aria-live="polite"></p></div>` : `<p class="concept-source-note">${zh ? "本卡片依据当前论文中的说明。尚未取得可核对的原论文，暂不提供自动解读入口。" : "This card uses the current paper. An original-paper task becomes available once its source has been resolved and inspected."}</p>`}</section>`;
}
