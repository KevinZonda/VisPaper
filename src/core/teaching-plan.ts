import { z } from "zod";
import type { Analysis, PaperSource, ReaderOptions } from "./schema.js";

const kinds = ["background", "problem", "prior", "method", "results", "limits"] as const;
export const teachingPlanSchema = z.object({
  version: z.literal(1), audience: z.string(), prerequisites: z.array(z.string()).max(8),
  examplePolicy: z.string(), sections: z.array(z.object({
    kind: z.enum(kinds), question: z.string(), claimIds: z.array(z.string()), evidenceIds: z.array(z.string()),
    visualIntent: z.enum(["explanation", "comparison", "walkthrough", "reported_evidence"]), visualReason: z.string(),
  }).strict()).length(6),
}).strict();
export type TeachingPlan = z.infer<typeof teachingPlanSchema>;

/** Plan from checked claims before writing; this step adds no scientific assertions. */
export function buildTeachingPlan(analysis: Analysis, reader: ReaderOptions): TeachingPlan {
  const zh = reader.language === "zh";
  const questions = zh ? ["理解这篇论文需要什么背景？", "现有方法在哪个具体问题上遇到困难？", "别人怎样解决，本文接续了什么？", "用一个例子，逐步说明本文改了什么？", "哪些实验支持结论，比较条件是什么？", "结论在什么条件下成立，有哪些边界？"]
    : ["What background does the reader need?", "What concrete problem remains?", "How do earlier methods address it?", "How does this method work, step by step?", "Which experiments support the claims, under which conditions?", "Where do the conclusions apply?"];
  return { version: 1, audience: reader.audience, prerequisites: analysis.prerequisites,
    examplePolicy: zh ? "用一个明确标为教学说明的例子串联方法步骤；保留假设，不编造实验测量。" : "Use one labeled teaching example across method steps; preserve assumptions and do not invent measurements.",
    sections: kinds.map((kind, index) => {
      const claimKind = kind === "results" ? "result" : kind === "limits" ? "limitation" : kind;
      const claims = analysis.claims.filter(claim => claim.kind === claimKind);
      return { kind, question: questions[index]!, claimIds: claims.map(claim => claim.id), evidenceIds: [...new Set(claims.flatMap(claim => claim.evidenceIds))],
        visualIntent: kind === "method" ? "walkthrough" : kind === "prior" ? "comparison" : kind === "results" ? "reported_evidence" : "explanation",
        visualReason: zh ? (kind === "method" ? "展示输入、操作、输出及状态变化。" : kind === "prior" ? "对照解决方式与成立条件。" : kind === "results" ? "只有数值、坐标和比较条件均有依据时重绘；否则展示原图或带出处的表格。" : "文字优先；图形应回答本节问题。")
          : (kind === "method" ? "Show inputs, actions, outputs and state changes." : kind === "prior" ? "Compare mechanisms and assumptions." : kind === "results" ? "Redraw only supported values, paired coordinates and conditions; otherwise use the source figure or a cited table." : "Use prose; add a visual only when it answers this section's question.") };
    }) };
}
export function validateTeachingPlan(plan: TeachingPlan, analysis: Analysis, _source: PaperSource): string[] {
  const errors: string[] = [];
  if (plan.sections.some((section, index) => section.kind !== kinds[index])) errors.push("Teaching plan must preserve the six-section order");
  for (const section of plan.sections) {
    if (section.claimIds.some(id => !analysis.claims.some(claim => claim.id === id))) errors.push("Unknown teaching-plan claim");
    const allowed = new Set(analysis.claims.filter(claim => section.claimIds.includes(claim.id)).flatMap(claim => claim.evidenceIds));
    if (section.evidenceIds.some(id => !allowed.has(id))) errors.push("Teaching-plan evidence must support its planned claims");
  }
  return errors;
}
