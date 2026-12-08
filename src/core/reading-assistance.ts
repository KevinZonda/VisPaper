import { z } from "zod";
import type { Report } from "./schema.js";
import { sectionBlocks, sectionClaimIds } from "./content.js";

export const assistanceSelectionSchema = z.object({
  libraryId: z.string().regex(/^[a-f0-9]{64}$/), sectionId: z.string().regex(/^[a-z][a-z0-9-]{0,100}$/),
  blockIndex: z.number().int().min(0).max(11).optional(), action: z.enum(["explain", "equation", "rewrite"]),
  instruction: z.string().trim().min(1).max(2000).optional(),
}).strict();
export type AssistanceSelection = z.infer<typeof assistanceSelectionSchema>;
export const readingAnswerSchema = z.object({
  title: z.string().min(1).max(240), paragraphs: z.array(z.string().min(1).max(6000)).min(1).max(8),
  evidenceIds: z.array(z.string().regex(/^e[0-9]+$/)).min(1).max(30),
  reviewNotes: z.array(z.string()).max(20).optional(),
  pedagogical: z.boolean(), limitations: z.array(z.string().min(1).max(2000)).max(8),
}).strict();
export type ReadingAnswer = z.infer<typeof readingAnswerSchema>;
export interface AssistanceResult { answer?: ReadingAnswer; report?: Report; libraryId?: string }

export function assistanceContext(report: Report, selection: Pick<AssistanceSelection, "sectionId" | "blockIndex">) {
  const section = report.narrative.sections.find(item => item.id === selection.sectionId);
  if (!section) throw new Error("章节不存在");
  const blocks = sectionBlocks(section), block = selection.blockIndex === undefined ? undefined : blocks[selection.blockIndex];
  if (selection.blockIndex !== undefined && !block) throw new Error("内容块不存在");
  const claimIds = block?.kind === "paragraph" ? block.claimIds : sectionClaimIds(section);
  const evidenceIds = block && block.kind !== "paragraph" ? block.evidenceIds : [...new Set(claimIds.flatMap(id => report.analysis.claims.find(claim => claim.id === id)?.evidenceIds ?? []))];
  return { section, block, evidenceIds, evidence: report.analysis.evidence.filter(item => evidenceIds.includes(item.id)) };
}
