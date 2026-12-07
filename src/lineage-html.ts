import type { Report } from "./schema.js";
import type { LineageKind } from "./overview-schema.js";
import { escapeHTML as e, renderInlineMath as m } from "./format.js";
import { domainMembers, layoutLineage } from "./lineage-layout.js";
import { methodStepId } from "./method-html.js";

export const lineageLabels: Record<"zh" | "en", Record<LineageKind, string>> = {
  zh: { used_by: "采用", extended_by: "扩展", compared_with: "比较", unified_by: "统一", basis_for: "思想与理论基础" },
  en: { used_by: "Used by", extended_by: "Extended by", compared_with: "Compared with", unified_by: "Unified by", basis_for: "Foundation for" },
};
function citations(ids: string[], report: Report): string {
  const zh = report.reader.language === "zh";
  return ids.map(id => {
    const evidence = report.analysis.evidence.find(item => item.id === id)!;
    return `<button class="citation" data-evidence="${e(id)}" aria-label="${zh ? "查看证据" : "View evidence"} ${e(id)}">${e(id)} <span>↗ ${zh ? "页" : "p."} ${evidence.page}</span></button>`;
  }).join("");
}
export function renderLineage(report: Report): string {
  const overview = report.analysis.overview;
  if (!overview?.nodes.length) return "";
  const zh = report.reader.language === "zh", labels = lineageLabels[report.reader.language];
  const layout = layoutLineage(overview), focus = overview.nodes.find(node => node.role === "focus")!;
  const further = overview.nodes.filter(node => (layout.distances.get(node.id) ?? 0) > 1).length;
  const domains = overview.domains ?? [], method = report.narrative.sections.find(section => section.kind === "method");
  const stepLink = (id: string): string => {
    const step = method && "walkthrough" in method ? method.walkthrough?.steps.find(step => step.lineageNodeIds?.includes(id)) : undefined;
    return step ? `<a class="lineage-method-link" href="#${methodStepId(step.id)}" data-method-jump="${methodStepId(step.id)}">${zh ? "在方法里看怎么用" : "See where the method uses this"} ↗</a>` : "";
  };
  const domainTags = (ids: string[] = []): string => ids.map(id => {
    const index = domains.findIndex(domain => domain.id === id);
    return `<span class="lineage-domain-tag domain-${index}">${e(domains[index]!.label)}</span>`;
  }).join("");
  return `<div class="lineage" data-lineage><div class="lineage-heading"><h3>${zh ? "本文接在哪条研究线上？" : "Where does this work fit?"}</h3><p>${zh ? "领域圈可以重叠。选择概念或连线，查看关系与出处。" : "Research areas may overlap. Select a concept or connection to inspect its sources."}</p></div>
    <div class="lineage-controls"><button data-lineage-depth="1" aria-pressed="true">${zh ? "直接关联 · 1 跳" : "Direct · 1 hop"}</button><button data-lineage-depth="2" aria-pressed="false"${further ? "" : " disabled"}>${zh ? "展开研究背景" : "Expand background"} · ${further}</button></div>
    ${domains.length ? `<div class="lineage-domains" aria-label="${zh ? "研究领域" : "Research areas"}">${domains.map((domain, index) => `<button class="domain-${index}" data-lineage-domain="${e(domain.id)}" aria-pressed="false" aria-controls="lineage-detail"><i></i>${e(domain.label)}${domain.parentId ? `<small> ⊂ ${e(domains.find(parent => parent.id === domain.parentId)!.label)}</small>` : ""}</button>`).join("")}</div>` : ""}
    <p class="lineage-distance-note">${zh ? "一跳直接连接本文；两跳沿前作再追溯一步。Related Work 中的工作也可能是一跳。" : "One hop connects directly to this work; two hops trace one further relationship. Related Work does not determine distance."}</p>
    <div class="lineage-scroll" tabindex="0" aria-label="${zh ? "核心概念关系图" : "Core concept relationships"}"><div class="lineage-board" style="width:${layout.width}px;height:${layout.height}px">
    <svg class="lineage-links" width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}" aria-label="${zh ? "概念连线" : "Concept connections"}"><defs><marker id="lineage-arrow" markerUnits="userSpaceOnUse" viewBox="0 0 8 8" refX="8" refY="4" markerWidth="8" markerHeight="8" orient="auto"><path d="M 0 0 L 8 4 L 0 8 z" /></marker></defs><g class="lineage-geometry" transform="translate(${layout.shiftX},${layout.shiftY})">
    ${domains.map((domain, index) => { const region = layout.regions.find(region => region.id === domain.id); return `<ellipse class="lineage-domain-region domain-${index}" data-lineage-region="${e(domain.id)}" cx="${region?.cx ?? 0}" cy="${region?.cy ?? 0}" rx="${region?.rx ?? 0}" ry="${region?.ry ?? 0}" aria-hidden="true"${region ? "" : " hidden"}/>`; }).join("")}
    ${overview.edges.map(edge => {
      const index = layout.relations.indexOf(edge), visible = index >= 0;
      const from = overview.nodes.find(node => node.id === edge.from)!, to = overview.nodes.find(node => node.id === edge.to)!;
      const distant = Math.max(layout.distances.get(edge.from) ?? 0, layout.distances.get(edge.to) ?? 0) > 1;
      return `<path class="lineage-edge${distant ? " lineage-background-edge" : ""}" data-lineage-edge="${e(edge.id)}" d="${layout.edges[index]?.path ?? ""}" marker-end="url(#lineage-arrow)" role="button" tabindex="0" aria-pressed="false" aria-label="${e(`${from.term} → ${to.term}: ${edge.label}`)}" aria-controls="lineage-detail"${visible ? "" : " hidden"}/><text class="lineage-edge-label" data-lineage-label="${e(edge.id)}"${visible ? "" : " hidden"}>${e(labels[edge.kind])}</text>`;
    }).join("")}</g></svg>
    ${overview.nodes.map(node => {
      const position = layout.nodes.find(item => item.node.id === node.id), distance = layout.distances.get(node.id) ?? 0;
      const role = node.role === "focus" ? zh ? "本文方法" : "THIS WORK" : node.role === "prior" ? zh ? "已有方法" : "PRIOR WORK" : zh ? "基础概念" : "FOUNDATION";
      return `<button class="lineage-node${node.role === "focus" ? " lineage-focus active" : ""}" data-lineage-node="${e(node.id)}" aria-pressed="${node.role === "focus"}" aria-controls="lineage-detail" style="left:${(position?.x ?? 0) + layout.shiftX}px;top:${(position?.y ?? 0) + layout.shiftY}px;width:${layout.nodeWidth}px;height:${layout.nodeHeight}px"${position ? "" : " hidden"}><span>${role}${distance ? ` · ${distance} ${zh ? "跳" : "hop(s)"}` : ""}</span><strong>${m(node.term)}</strong><span class="lineage-domain-dots">${(node.domainIds ?? []).map(id => `<i class="domain-${domains.findIndex(domain => domain.id === id)}"></i>`).join("")}</span></button>`;
    }).join("")}</div></div>
    <div class="lineage-relation-list" aria-label="${zh ? "研究关系" : "Research relationships"}">${overview.edges.map(edge => `<button data-lineage-edge="${e(edge.id)}" aria-pressed="false" aria-controls="lineage-detail"${layout.relations.includes(edge) ? "" : " hidden"}><span>${e(overview.nodes.find(node => node.id === edge.from)!.term)} → ${e(overview.nodes.find(node => node.id === edge.to)!.term)}</span> ${e(edge.label)}</button>`).join("")}</div>
    <div id="lineage-detail" class="lineage-detail" aria-live="polite">${overview.nodes.map(node => {
      const concept = report.version === 2 ? report.background?.concepts.find(item => item.id === node.conceptId) : undefined;
      const original = report.version === 2 ? report.background?.sources.find(item => item.id === concept?.paperSourceId) : undefined;
      const reference = report.analysis.concepts?.find(item => item.id === node.conceptId)?.reference;
      const paper = node.role === "focus" ? `<p class="lineage-paper-title">${e(report.source.title)}</p>` : original
        ? `<div class="lineage-paper"><p class="lineage-paper-title">${e(original.title)}</p><p>${original.authors?.map(e).join(" · ") ?? ""}${original.year ? ` · ${original.year}` : ""}</p><a href="${e(original.url)}" target="_blank" rel="noopener noreferrer">${zh ? "打开原论文" : "Open original paper"} ↗</a></div>`
        : reference ? `<p class="lineage-paper-title">${e(reference.title)}</p><p class="overview-missing">${zh ? "参考文献中的条目；原论文尚未取得。" : "Reference-list entry; the original paper has not been retrieved."}</p>` : "";
      return `<section data-lineage-node-detail="${e(node.id)}"${node.id !== focus.id ? " hidden" : ""}><p class="eyebrow">${node.role === "focus" ? zh ? "本文" : "THIS WORK" : `${layout.distances.get(node.id)} ${zh ? "跳关联" : "hop relationship"}`}</p><h4>${m(node.term)}</h4><div class="lineage-domain-tags">${domainTags(node.domainIds)}</div><p>${m(node.summary)}</p>${paper}${stepLink(node.id)}${concept ? `<button class="lineage-concept-link" data-concept="${e(concept.id)}" aria-controls="concept-dialog">${zh ? "查看概念原理与出处" : "Explore concept and sources"} ↗</button>` : ""}<div class="citations">${citations(node.evidenceIds, report)}</div></section>`;
    }).join("")}${overview.edges.map(edge => {
      const context = edge.context === "method" ? zh ? "本文方法" : "Method" : edge.context === "related_work" ? "Related Work" : edge.context === "preliminaries" ? zh ? "预备知识" : "Preliminaries" : zh ? "本文出处" : "Source context";
      return `<section data-lineage-edge-detail="${e(edge.id)}" hidden><p class="eyebrow">${e(labels[edge.kind])} · ${context}</p><h4>${m(overview.nodes.find(node => node.id === edge.from)!.term)} → ${m(overview.nodes.find(node => node.id === edge.to)!.term)}</h4><p class="lineage-edge-title">${m(edge.label)}</p><p>${m(edge.explanation)}</p>${stepLink(edge.from)}<div class="citations">${citations(edge.evidenceIds, report)}</div></section>`;
    }).join("")}${domains.map(domain => `<section data-lineage-domain-detail="${e(domain.id)}" hidden><p class="eyebrow">${zh ? "领域归属 · 可与其他领域交汇" : "RESEARCH AREA · MAY OVERLAP"}</p><h4>${m(domain.label)}</h4><p>${m(domain.description)}</p><div class="lineage-domain-members">${domainMembers(overview, domain.id).map(id => `<button data-lineage-node="${e(id)}">${m(overview.nodes.find(node => node.id === id)!.term)} ↗</button>`).join("")}</div><div class="citations">${citations(domain.evidenceIds, report)}</div></section>`).join("")}</div></div>`;
}
