import type { Background, Concept } from "./background-schema.js";
import { backgroundSchema } from "./background-schema.js";
import type { Report, ReportV2 } from "./schema.js";
import { toBlockNarrative } from "./content.js";
import { validateBackground, compactBackground } from "./background.js";

export function prerequisiteConcept(report: Report, index: number): Concept | undefined {
  return report.version === 2 ? report.background?.concepts.find(concept => concept.prerequisiteIndex === index) : undefined;
}

/** Merge one checked card without replacing another task's concurrently saved card. */
export function mergePrerequisite(report: Report, raw: Background, index: number): ReportV2 {
  if (!Number.isInteger(index) || !report.analysis.prerequisites[index]) throw new Error("Unknown prerequisite");
  const addition = backgroundSchema.parse(raw);
  if (addition.concepts.length !== 1 || addition.concepts[0]!.prerequisiteIndex !== index) throw new Error("Expected the selected prerequisite card");
  const invalid = validateBackground(addition, report.analysis, report.source);
  if (invalid.length) throw new Error(invalid.join("\n"));
  const existing = report.version === 2 ? report.background : undefined;
  const card = addition.concepts[0]!;
  if (existing?.concepts.some(item => item.id === card.id && item.prerequisiteIndex !== index)) throw new Error("Concept ID already belongs to another card");
  const sources = structuredClone(existing?.sources ?? []), remap = new Map<string, string>();
  for (const source of addition.sources) {
    let saved = sources.find(item => item.url === source.url && item.sha256 === source.sha256);
    if (!saved) {
      const id = Array.from({ length: 6 }, (_, i) => `b${i + 1}`).find(id => !sources.some(item => item.id === id));
      if (!id) throw new Error("补充原论文已达 6 篇上限，请先下载当前解读。");
      saved = { ...structuredClone(source), id }; sources.push(saved);
    } else for (const page of source.pages) {
      const previous = saved.pages.find(item => item.number === page.number);
      if (previous && previous.text !== page.text) throw new Error("Background source page changed");
      if (!previous) saved.pages.push(structuredClone(page));
    }
    remap.set(source.id, saved.id);
  }
  const next = { ...card, support: card.support.map(item => ({ ...item, sourceId: remap.get(item.sourceId) ?? item.sourceId })),
    ...(card.reviewNotes ? { reviewNotes: card.reviewNotes.map(note => note.replace(/\bb[1-6]\b/g, id => remap.get(id) ?? id)) } : {}),
    ...(card.paperSourceId ? { paperSourceId: remap.get(card.paperSourceId)! } : {}) };
  const background = backgroundSchema.parse(compactBackground({ sources,
    concepts: [...(existing?.concepts.filter(item => item.prerequisiteIndex !== index) ?? []), next] }));
  const errors = validateBackground(background, report.analysis, report.source);
  if (errors.length) throw new Error(errors.join("\n"));
  return { ...report, version: 2, narrative: report.version === 2 ? report.narrative : toBlockNarrative(report.narrative), background };
}
