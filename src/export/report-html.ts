import { createElement } from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import type { Report } from "../core/schema.js";
import { ReportView } from "../reader/components/report.js";
export { escapeHTML } from "../reader/format.js";

export const safeJSON = (value: unknown): string =>
  JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");

/** Server-only adapter; browser readers import ReportView directly. */
export function renderReportBody(report: Report, allowImport = false): string {
  return renderToStaticMarkup(createElement(ReportView, { report, allowImport }));
}

/** A matching React tree with a separately mounted concept drawer. */
export function renderReportForHydration(report: Report, allowImport = false): string {
  return renderToString(createElement(ReportView, { report, allowImport, conceptHostOnly: true }));
}
