import { z } from "zod";
import { evidenceSchema, claimSchema, narrativeSchema, analysisSchema, type Analysis, type BlockNarrative, type PaperSource } from "./schema.js";
import { groundQuotes } from "./grounding.js";
import { validateAnalysis, validateNarrative } from "./validation.js";
import { overviewSchema } from "./overview-schema.js";
import { groundOverview } from "./overview.js";

export const revisionSchema = z.object({
  appendEvidence: z.array(evidenceSchema).max(12),
  replaceClaims: z.array(claimSchema).max(35),
  replaceSections: z.array(narrativeSchema.shape.sections.element).max(6),
  replaceSummary: narrativeSchema.pick({ title: true, dek: true, takeaways: true }).optional(),
  replaceOverview: overviewSchema.optional(),
}).strict();
export type Revision = z.infer<typeof revisionSchema>;
export function applyRevision(analysis: Analysis, narrative: BlockNarrative, raw: Revision, source: PaperSource) {
  const patch = revisionSchema.parse(raw);
  const unique = (ids: string[]) => new Set(ids).size === ids.length;
  if (!patch.replaceClaims.length && !patch.replaceSections.length && !patch.appendEvidence.length && !patch.replaceSummary && !patch.replaceOverview) throw new Error("Revision must make a change");
  if (!unique(patch.appendEvidence.map(item => item.id)) || patch.appendEvidence.some(item => analysis.evidence.some(old => old.id === item.id)))
    throw new Error("Existing evidence is immutable; appended evidence needs unused IDs");
  if (!unique(patch.replaceClaims.map(item => item.id)) || patch.replaceClaims.some(item => !analysis.claims.some(old => old.id === item.id)))
    throw new Error("replaceClaims must contain distinct existing claim IDs");
  if (!unique(patch.replaceSections.map(item => item.id)) || patch.replaceSections.some(item => !narrative.sections.some(old => old.id === item.id)))
    throw new Error("replaceSections must contain distinct existing section IDs");
  const nextAnalysis = analysisSchema.parse({ ...analysis,
    ...(patch.replaceOverview ? { overview: groundOverview(patch.replaceOverview, source) } : {}),
    evidence: [...analysis.evidence, ...groundQuotes(patch.appendEvidence, source.pages)],
    claims: analysis.claims.map(old => patch.replaceClaims.find(item => item.id === old.id) ?? old),
  });
  const nextNarrative = narrativeSchema.parse({ ...narrative, ...patch.replaceSummary,
    sections: narrative.sections.map(old => patch.replaceSections.find(item => item.id === old.id) ?? old),
  });
  if (JSON.stringify(nextAnalysis) === JSON.stringify(analysis) && JSON.stringify(nextNarrative) === JSON.stringify(narrative))
    throw new Error("Revision makes no change");
  const errors = [...validateAnalysis(nextAnalysis, source), ...validateNarrative(nextNarrative, nextAnalysis, source)];
  if (errors.length) throw new Error(errors.join("\n"));
  return { analysis: nextAnalysis, narrative: nextNarrative };
}
