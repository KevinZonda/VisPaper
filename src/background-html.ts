import type { Report } from "./schema.js";
import { escapeHTML as e, renderInlineMath as m } from "./format.js";

export function renderConceptList(report: Report): string {
  const concepts = report.version === 2 ? report.background?.concepts : undefined;
  if (!concepts?.length) return "";
  const zh = report.reader.language === "zh";
  return `<section class="background-knowledge" aria-labelledby="concepts-title"><h3 id="concepts-title">${zh ? "补上这些背景，再接着读" : "Background for this paper"}</h3><p>${zh ? "点击概念查看原理、它与本文的关系和出处。" : "Select a concept for its mechanism, role in this paper, and sources."}</p><div class="concept-list">${concepts.map(concept => `<button class="concept-preview" data-concept="${e(concept.id)}" aria-controls="concept-dialog"><strong>${e(concept.term)}</strong><span>${m(concept.summary)}</span></button>`).join("")}</div></section>`;
}

export function renderConceptDialog(report: Report): string {
  const background = report.version === 2 ? report.background : undefined;
  if (!background?.concepts.length) return "";
  const zh = report.reader.language === "zh";
  return `<dialog id="concept-dialog" class="concept-dialog" aria-labelledby="concept-title"><div class="dialog-head"><h2 id="concept-title">${zh ? "背景知识" : "Background"}</h2><button id="close-concept" aria-label="${zh ? "关闭" : "Close"}">×</button></div>${background.concepts.map(concept => {
    const original = background.sources.find(source => source.id === concept.paperSourceId);
    return `<section id="concept-${e(concept.id)}" data-concept-card="${e(concept.id)}" hidden><p class="eyebrow">${zh ? "帮助理解本文" : "FOR THIS PAPER"}</p><h3>${e(concept.term)}</h3><p class="concept-summary">${m(concept.summary)}</p><h4>${zh ? "它怎样工作" : "How it works"}</h4><p>${m(concept.explanation)}</p><h4>${zh ? "为什么本文会用到它" : "Its role in this paper"}</h4><p>${m(concept.relation)}</p><div class="citations">${concept.evidenceIds.map(id => `<button class="citation" data-evidence="${e(id)}">${zh ? "本文证据" : "Paper evidence"} ${e(id)} ↗</button>`).join("")}</div><details class="concept-sources"><summary>${zh ? "概念解释的出处" : "Sources for this explanation"}</summary>${concept.support.map(support => {
      const source = background.sources.find(source => source.id === support.sourceId);
      return `<div class="concept-source"><p>${support.sourceId === "paper" ? (zh ? "当前论文" : "Current paper") : (zh ? "补充原论文" : "Background paper")} · ${e(source?.title ?? report.source.title)} · ${zh ? "第" : "p."} ${support.page} ${zh ? "页" : ""}</p><blockquote>${e(support.quote)}</blockquote>${source ? `<a href="${e(source.url)}" target="_blank" rel="noopener noreferrer">${zh ? "查看原论文" : "View original paper"} ↗</a>` : ""}</div>`;
    }).join("")}</details>${original ? `<div class="concept-deep"><p>${e(original.title)}</p>${original.authors?.length || original.year ? `<p class="concept-paper-authors">${original.authors?.map(e).join(" · ") ?? ""}${original.year ? ` · ${original.year}` : ""}</p>` : ""}<a href="${e(original.url)}" target="_blank" rel="noopener noreferrer">${zh ? "打开原论文" : "Open original paper"} ↗</a><button data-explain-concept="${e(concept.id)}" disabled>${zh ? "解读原论文" : "Explain original paper"}</button><button data-cancel-concept="${e(concept.id)}" hidden>${zh ? "取消任务" : "Cancel task"}</button><p data-concept-connection>${zh ? "在 Viewer 中连接本机 CLI，即可生成完整解读。" : "Connect the Viewer to your local CLI to generate a full explanation."}</p><p data-concept-status role="status" aria-live="polite"></p></div>` : `<p class="concept-source-note">${zh ? "本卡片依据当前论文中的说明。尚未取得可核对的原论文，暂不提供自动解读入口。" : "This card uses the current paper. An original-paper task becomes available once its source has been resolved and inspected."}</p>`}</section>`;
  }).join("")}</dialog>`;
}
