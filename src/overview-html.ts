import type { Report } from "./schema.js";
import type { LineageKind } from "./overview-schema.js";
import { escapeHTML as e, renderInlineMath as m } from "./format.js";
import { layoutDiagram } from "./diagram.js";
import { overviewDiagram } from "./overview.js";

export const lineageLabels: Record<"zh" | "en", Record<LineageKind, string>> = {
  zh: { used_by: "采用", extended_by: "扩展", compared_with: "比较", unified_by: "统一", basis_for: "理论基础" },
  en: { used_by: "Used by", extended_by: "Extended by", compared_with: "Compared with", unified_by: "Unified by", basis_for: "Foundation for" },
};

function citations(ids: string[], report: Report): string {
  const zh = report.reader.language === "zh";
  return ids.map(id => {
    const evidence = report.analysis.evidence.find(item => item.id === id)!;
    return `<button class="citation" data-evidence="${e(id)}" aria-label="${zh ? "查看证据" : "View evidence"} ${e(id)}">${e(id)} <span>↗ ${zh ? "页" : "p."} ${evidence.page}</span></button>`;
  }).join("");
}

export function hasOverview(report: Report): boolean {
  return !!report.analysis.overview || !!report.source.attribution?.authors.length;
}

export function renderOverview(report: Report): string {
  if (!hasOverview(report)) return "";
  const overview = report.analysis.overview, zh = report.reader.language === "zh";
  const labels = lineageLabels[report.reader.language];
  const candidateURL = report.source.originUrl ?? report.source.attribution?.url;
  const sourceURL = candidateURL && /^https?:\/\//.test(candidateURL) ? candidateURL : undefined;
  const authors = overview?.authors ?? [];
  const authorHTML = authors.length ? authors.map(author =>
    `<div class="overview-author"><strong>${e(author.name)}</strong>${author.affiliations.length ? `<span>${author.affiliations.map(e).join(" · ")}</span>` : ""}<details><summary>${zh ? "作者出处" : "Author source"}</summary>${author.support.map(item => `<blockquote>${e(item.quote)}</blockquote><button class="citation" data-page="${item.page}">${zh ? "原文第" : "Source p."} ${item.page} ${zh ? "页" : ""} ↗</button>`).join("")}</details></div>`,
  ).join("") : report.source.attribution?.authors.length
    ? `<p>${report.source.attribution.authors.map(e).join(" · ")}</p>`
    : `<p class="overview-missing">${zh ? "原文未提供可确认的作者信息。" : "Author information is not confirmed in the source."}</p>`;
  const year = overview?.year;
  let graph = "";
  if (overview?.nodes.length) {
    const diagram = overviewDiagram(overview), layout = layoutDiagram(diagram, Infinity, "compact");
    const focus = overview.nodes.find(node => node.role === "focus")!;
    graph = `<div class="lineage" data-lineage><div class="lineage-heading"><h3>${zh ? "本文接在哪条研究线上？" : "Where does this work fit?"}</h3><p>${zh ? "选择概念或连线，查看原理、关系和原文依据。" : "Select a concept or connection to inspect its meaning and evidence."}</p></div>
      <div class="lineage-scroll" tabindex="0" aria-label="${zh ? "核心概念关系图" : "Core concept relationships"}"><div class="lineage-board" style="width:${layout.width}px;height:${layout.height}px">
      <svg class="lineage-links" width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}" aria-label="${zh ? "概念连线" : "Concept connections"}"><defs><marker id="lineage-arrow" markerUnits="userSpaceOnUse" viewBox="0 0 8 8" refX="8" refY="4" markerWidth="8" markerHeight="8" orient="auto"><path d="M 0 0 L 8 4 L 0 8 z" /></marker></defs>${layout.edges.map(({ path }, index) => {
        const edge = overview.edges[index]!;
        const from = overview.nodes.find(node => node.id === edge.from)!, to = overview.nodes.find(node => node.id === edge.to)!;
        return `<path class="lineage-edge" data-lineage-edge="${e(edge.id)}" d="${path}" marker-end="url(#lineage-arrow)" role="button" tabindex="0" aria-pressed="false" aria-label="${e(`${from.term} → ${to.term}: ${edge.label}`)}" aria-controls="lineage-detail" /><text class="lineage-edge-label" data-lineage-label="${e(edge.id)}">${e(labels[edge.kind])}</text>`;
      }).join("")}</svg>
      ${layout.nodes.map(({ node, x, y }) => {
        const item = overview.nodes.find(item => item.id === node.id)!;
        const role = item.role === "focus" ? (zh ? "本文方法" : "THIS WORK") : item.role === "prior" ? (zh ? "已有方法" : "PRIOR WORK") : (zh ? "基础概念" : "FOUNDATION");
        return `<button class="lineage-node${item.role === "focus" ? " lineage-focus active" : ""}" data-lineage-node="${e(node.id)}" aria-pressed="${item.role === "focus"}" aria-controls="lineage-detail" style="left:${x}px;top:${y}px;width:${layout.nodeWidth}px;height:${layout.nodeHeight}px"><span>${role}</span><strong>${m(node.label)}</strong></button>`;
      }).join("")}</div></div>
      <div class="lineage-relation-list" aria-label="${zh ? "研究关系" : "Research relationships"}">${overview.edges.map(edge => `<button data-lineage-edge="${e(edge.id)}" aria-pressed="false" aria-controls="lineage-detail"><span>${e(overview.nodes.find(node => node.id === edge.from)!.term)} → ${e(overview.nodes.find(node => node.id === edge.to)!.term)}</span> ${e(edge.label)}</button>`).join("")}</div>
      <div id="lineage-detail" class="lineage-detail" aria-live="polite">${overview.nodes.map(node => {
        const concept = report.version === 2 ? report.background?.concepts.find(item => item.id === node.conceptId) : undefined;
        const original = report.version === 2 ? report.background?.sources.find(item => item.id === concept?.paperSourceId) : undefined;
        const reference = report.analysis.concepts?.find(item => item.id === node.conceptId)?.reference;
        const paper = node.role === "focus" ? `<p class="lineage-paper-title">${e(report.source.title)}</p>` : original
          ? `<div class="lineage-paper"><p class="lineage-paper-title">${e(original.title)}</p>${original.authors?.length || original.year ? `<p>${original.authors?.map(e).join(" · ") ?? ""}${original.year ? ` · ${original.year}` : ""}</p>` : ""}<a href="${e(original.url)}" target="_blank" rel="noopener noreferrer">${zh ? "打开原论文" : "Open original paper"} ↗</a></div>`
          : reference ? `<p class="lineage-paper-title">${e(reference.title)}</p><p class="overview-missing">${zh ? "参考文献中的条目；原论文尚未取得。" : "Reference-list entry; the original paper has not been retrieved."}</p>` : "";
        return `<section data-lineage-node-detail="${e(node.id)}"${node.id !== focus.id ? " hidden" : ""}><p class="eyebrow">${zh ? "核心概念" : "CORE CONCEPT"}</p><h4>${m(node.term)}</h4><p>${m(node.summary)}</p>${paper}${concept ? `<button class="lineage-concept-link" data-concept="${e(concept.id)}" aria-controls="concept-dialog">${zh ? "查看概念原理与出处" : "Explore concept and sources"} ↗</button>` : ""}<div class="citations">${citations(node.evidenceIds, report)}</div></section>`;
      }).join("")}${overview.edges.map(edge => `<section data-lineage-edge-detail="${e(edge.id)}" hidden><p class="eyebrow">${e(labels[edge.kind])}</p><h4>${m(overview.nodes.find(node => node.id === edge.from)!.term)} → ${m(overview.nodes.find(node => node.id === edge.to)!.term)}</h4><p class="lineage-edge-title">${m(edge.label)}</p><p>${m(edge.explanation)}</p><div class="citations">${citations(edge.evidenceIds, report)}</div></section>`).join("")}</div></div>`;
  }
  return `<section id="research-overview" class="overview-section"><div class="section-kicker"><span>00</span>${zh ? "作者与知识脉络" : "Authors & research lineage"}</div><h2>${zh ? "先认识这篇论文" : "Meet the paper"}</h2><div class="overview-paper-meta"><p class="overview-paper-title">${e(report.source.title)}</p>${sourceURL ? `<a href="${e(sourceURL)}" target="_blank" rel="noopener noreferrer">${zh ? "原论文" : "Original paper"} ↗</a>` : ""}${year ? `<span>${year.value} · ${year.kind === "publication" ? (zh ? "发表年份" : "Publication") : (zh ? "版本年份" : "Version")}</span>` : ""}</div><div class="overview-authors">${authorHTML}</div>${graph}</section>`;
}
