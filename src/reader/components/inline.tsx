import { createElement, type HTMLAttributes } from "react";
import type { Report } from "../../core/schema.js";
import { renderInlineMath, renderMathSymbol } from "../format.js";
import type { Labels } from "../report-labels.js";

type InlineProps = HTMLAttributes<HTMLElement> & {
  text: string;
  scope?: "col" | "row" | "colgroup" | "rowgroup";
  as?: "span" | "p" | "h1" | "h2" | "h3" | "h4" | "strong" | "td" | "th";
};

/** Only the existing escaped prose/KaTeX formatter can provide inline markup. */
export function InlineMath({ text, as = "span", ...props }: InlineProps) {
  return createElement(as, { ...props, dangerouslySetInnerHTML: { __html: renderInlineMath(text) } });
}

export function MathSymbol({ symbol }: { symbol: string }) {
  return <span dangerouslySetInnerHTML={{ __html: renderMathSymbol(symbol) }} />;
}

export function EvidenceButtons({ ids, report, labels }: { ids: string[]; report: Report; labels: Labels }) {
  return <>{ids.map((id, index) => {
    const evidence = report.analysis.evidence.find(item => item.id === id);
    return evidence ? <button key={`${id}-${index}`} className="citation" data-evidence={id} aria-label={`${labels.evidence} ${id}`}>{id} <span>↗ {labels.page} {evidence.page}</span></button> : null;
  })}</>;
}
