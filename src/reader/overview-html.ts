import type { Report } from "../core/schema.js";
import type { LineageKind } from "../core/overview-schema.js";
import { escapeHTML as e, renderInlineMath as m } from "./format.js";
import { renderLineage } from "./lineage-html.js";

export { lineageLabels } from "./lineage-html.js";

export function hasOverview(report: Report): boolean {
  return !!report.analysis.overview || !!report.source.attribution?.authors.length;
}

export function renderOverview(report: Report): string {
  if (!hasOverview(report)) return "";
  const overview = report.analysis.overview, zh = report.reader.language === "zh";
  const candidateURL = report.source.originUrl ?? report.source.attribution?.url;
  const sourceURL = candidateURL && /^https?:\/\//.test(candidateURL) ? candidateURL : undefined;
  const authors = overview?.authors ?? [];
  const authorHTML = authors.length ? authors.map(author =>
    `<div class="overview-author"><strong>${e(author.name)}</strong>${author.affiliations.length ? `<span>${author.affiliations.map(e).join(" · ")}</span>` : ""}<details><summary>${zh ? "作者出处" : "Author source"}</summary>${author.support.map(item => `<blockquote>${e(item.quote)}</blockquote><button class="citation" data-page="${item.page}">${zh ? "原文第" : "Source p."} ${item.page} ${zh ? "页" : ""} ↗</button>`).join("")}</details></div>`,
  ).join("") : report.source.attribution?.authors.length
    ? `<p>${report.source.attribution.authors.map(e).join(" · ")}</p>`
    : `<p class="overview-missing">${zh ? "原文未提供可确认的作者信息。" : "Author information is not confirmed in the source."}</p>`;
  const year = overview?.year;
  const graph = renderLineage(report);
  return `<section id="research-overview" class="overview-section"><div class="section-kicker"><span>00</span>${zh ? "作者与知识脉络" : "Authors & research lineage"}</div><h2>${zh ? "先认识这篇论文" : "Meet the paper"}</h2><div class="overview-paper-meta"><p class="overview-paper-title">${e(report.source.title)}</p>${sourceURL ? `<a href="${e(sourceURL)}" target="_blank" rel="noopener noreferrer">${zh ? "原论文" : "Original paper"} ↗</a>` : ""}${year ? `<span>${year.value} · ${year.kind === "publication" ? (zh ? "发表年份" : "Publication") : (zh ? "版本年份" : "Version")}</span>` : ""}</div><div class="overview-authors">${authorHTML}</div>${graph}</section>`;
}
