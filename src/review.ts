import { cp, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

export const reviewCategorySchema = z.enum([
  "factual", "evidence", "numeric", "comparison", "clarity", "presentation",
]);
export const reviewSchema = z.object({
  summary: z.string(),
  issues: z.array(z.object({
    category: reviewCategorySchema,
    severity: z.enum(["error", "warning"]),
    sectionId: z.string(),
    message: z.string(),
  }).strict()).max(20),
}).strict();

type Issue = Omit<z.infer<typeof reviewSchema>["issues"][number], "category"> & {
  // Historical reviews without a category remain conservative: errors block.
  category?: z.infer<typeof reviewCategorySchema>;
};

/** Derive the publication decision without modifying the model's raw review. */
export function gateReview(review: { issues: Issue[] }) {
  const issues = review.issues.map(issue => ({
    ...issue,
    modelSeverity: issue.severity,
    severity: issue.category === "clarity" || issue.category === "presentation"
      ? "warning" as const : issue.severity,
  }));
  const blockers = issues.filter(issue => issue.severity === "error");
  const warnings = issues.filter(issue => issue.severity === "warning");
  return { policy: "factual-gate-v1", passed: blockers.length === 0, issues, blockers, warnings };
}

export function reviewWarning(issue: ReturnType<typeof gateReview>["warnings"][number], language: "zh" | "en"): string {
  const adjusted = issue.modelSeverity !== issue.severity
    ? language === "zh" ? "；模型原标记为 error，按问题分类作为建议保留" : "; model labeled error, retained as advisory by category"
    : "";
  return `${issue.sectionId} [${issue.category ?? "unclassified"}${adjusted}]: ${issue.message}`;
}

export const reviewInstructions = `Review the explanation against the original paper and its cited evidence. Return each issue with an explicit category and severity:
- factual: false or unsupported scientific statements, method semantics, formulas or conclusions.
- evidence: incorrect attribution, citation, quotation, or a cited passage that does not support the associated claim.
- numeric: incorrect or invented measurements, labels or units.
- comparison: an asserted comparison that mixes incompatible metrics, populations, settings or scoring protocols, or omits a condition needed to make the claim true.
- clarity: wording, organization, terminology or explanation that could be easier to understand while the underlying statements and stated conditions are correct.
- presentation: layout or visual communication suggestions that do not change scientific meaning.
Use error for a concrete factual, evidence, numeric or comparison defect requiring correction; use warning for uncertain concerns or advisory improvements. Clarity and presentation are nonblocking advisories. Do not classify a wrong value, false statement or incompatible comparison as clarity/presentation merely because rewriting could fix it. A missing qualifier that makes an assertion false or overgeneralizes a result is a factual/comparison defect, even if the proposed fix is just adding words. If one issue combines a scientific defect with wording advice, use the scientific category. If values and conditions are already correct and explicitly distinguished, a suggestion to emphasize that distinction is clarity, not a numeric or comparison error. Identify the actual incorrect assertion and supporting source for every blocking issue. Do not invent problems or fill a quota. Preserve unfavorable findings and limitations.
Check every table cell's method, metric, units and conditions. Check plots for paired x/y observations within the same series; numeric containment alone does not establish pairing. Check diagram nodes, edges, order and branches against the method. If analysis.overview is present, also check its author-to-affiliation assignments, publication versus version year, concept identities and each lineage edge's type, direction and explanation. A citation or earlier date alone does not establish method inheritance; distinguish using an optimizer from modifying its objective. Check domain assignments and nesting against their cited context. Distinguish a relation's source section from its graph distance; every segment of a two-hop path must be supported. If a method walkthrough is present, verify every input/action/output, running-example transition and branch, and its consistency with the technical blocks. A labeled teaching example must not introduce unsupported measurements or missing algorithm rules. Dense exposition and missing explanations are clarity warnings; false simplifications remain factual errors. Use sectionId overview for these front-matter issues, and existing sectionId values for the six main sections. Write the review in the reader's language.`;

/** Preserve old failed runs and raw judgments before rechecking a candidate. */
export async function archiveReviewHistory(output: string, runId: string): Promise<void> {
  const destination = join(output, ".reviews", runId, "previous");
  await mkdir(destination, { recursive: true });
  for (const name of ["run.json", "review.json", "review.gate.json", "background.review.json", "background.review.gate.json", "background.json", "report.json", ".loop"]) {
    try { await cp(join(output, name), join(destination, name), { recursive: true, errorOnExist: true, force: false }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
}
