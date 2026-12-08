import { validateTeachingPlan } from "./teaching-plan.js";
import { reportSchema, inlineImagePattern, type Report } from "./schema.js";
import { validateAnalysis, validateNarrative } from "./validation.js";
import { visualEntries } from "./content.js";
import { validateBackground } from "./background.js";

/** Validate the full artifact at both the CLI and Viewer boundary. */
export function parseReport(value: unknown, portable = false, allowDraft = false): Report {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new Error("Expected a VisPaper report object.");
  if (![1, 2].includes((value as { version?: number }).version ?? 0))
    throw new Error("Unsupported report version. This reader supports versions 1 and 2.");
  const result = reportSchema.safeParse(value);
  if (!result.success)
    throw new Error(result.error.issues.slice(0, 5).map(
      (issue) => `${issue.path.join(".")}: ${issue.message}`,
    ).join("\n"));
  const report = result.data;
  const errors = [
    ...validateAnalysis(report.analysis, report.source),
    ...validateNarrative(report.narrative, report.analysis, report.source),
    ...(report.version === 2 && report.teachingPlan ? validateTeachingPlan(report.teachingPlan, report.analysis, report.source) : []),
    ...(report.version === 2 && report.background ? validateBackground(report.background, report.analysis, report.source) : []),
  ];
  const pages = report.source.pages.map((page) => page.number);
  if (new Set(pages).size !== pages.length) errors.push("Source page numbers must be unique.");
  if (!allowDraft && !report.verification.passed) errors.push("This report has not passed its generation checks.");
  const domIds = [
    "top", "verification", "evidence-dialog", "evidence-title", "evidence-meta",
    "evidence-quote", "evidence-image", "evidence-page-text", "close-evidence",
    "download-report", "report-data", "app-root", "offline-reader-root", "reader-root", "viewer-home", "report-file",
    "import-error", "import-status", "drop-zone", "load-demo",
    "import-title", "guide-title",
    "concept-dialog", "concept-title", "close-concept", "concepts-title", "return-parent",
    "research-overview", "lineage-detail", "lineage-arrow",
    "workspace-panel", "workspace-content", "workspace-list", "workspace-summary", "workspace-status",
    "library-search", "queue-controls", "queue-concurrency", "queue-pause", "queue-tab-count", "workspace-close",
    ...(report.version === 2 ? report.background?.concepts.map(concept => `concept-${concept.id}`) ?? [] : []),
    ...report.narrative.sections.map(s => s.id),
    ...report.narrative.sections.flatMap(s => "walkthrough" in s ? s.walkthrough?.steps.map(step => `method-step-${step.id}`) ?? [] : []),
    ...visualEntries(report.narrative).flatMap(({ id, visual }) =>
      visual.kind === "chart" || visual.kind === "plot" ? [`chart-${id}`]
      : visual.kind === "diagram" ? [`arrow-${id}`] : [],
    ),
  ];
  if (new Set(domIds).size !== domIds.length) errors.push("Section IDs conflict with reader controls.");
  if (portable && report.source.pages.some((p) => p.image && !inlineImagePattern.test(p.image)))
    errors.push("原页图片尚未内嵌。请运行 vispaper export report.json，导入生成的 report.portable.json。");
  if (errors.length) throw new Error(errors.slice(0, 8).join("\n"));
  return report;
}
