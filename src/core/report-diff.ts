import type { Report } from "./schema.js";
import { sectionBlocks, toBlockNarrative } from "./content.js";

export function compareReports(before: Report, after: Report) {
  if (before.source.sha256 !== after.source.sha256) throw new Error("只能比较同一篇论文的不同解读版本");
  const text = (section: Report["narrative"]["sections"][number]) => [section.title, section.question, ...sectionBlocks(section).map(block => block.kind === "paragraph" ? block.text : `[${block.kind}] ${block.label}\n${JSON.stringify(block)}`), section.takeaway, ...("walkthrough" in section && section.walkthrough ? [JSON.stringify(section.walkthrough)] : [])].join("\n\n");
  const previous = before.version === 2 ? before.narrative : toBlockNarrative(before.narrative);
  const current = after.version === 2 ? after.narrative : toBlockNarrative(after.narrative);
  return { readerChanged: JSON.stringify(before.reader) !== JSON.stringify(after.reader),
    summaryChanged: JSON.stringify([before.narrative.title, before.narrative.dek, before.narrative.takeaways]) !== JSON.stringify([after.narrative.title, after.narrative.dek, after.narrative.takeaways]),
    backgroundChanged: JSON.stringify(before.version === 2 ? before.background : undefined) !== JSON.stringify(after.version === 2 ? after.background : undefined),
    addedEvidence: after.analysis.evidence.filter(item => !before.analysis.evidence.some(old => JSON.stringify(old) === JSON.stringify(item))).map(item => item.id),
    removedEvidence: before.analysis.evidence.filter(item => !after.analysis.evidence.some(next => JSON.stringify(next) === JSON.stringify(item))).map(item => item.id),
    sections: current.sections.map(section => {
      const old = previous.sections.find(item => item.id === section.id) ?? previous.sections.find(item => item.kind === section.kind);
      return { id: section.id, title: section.title, changed: JSON.stringify(old) !== JSON.stringify(section), before: old ? text(old) : "", after: text(section) };
    }) };
}
export interface ReportVersion { bookId: string; revision?: string; title: string; generatedAt: string; audience: string; language: string }
export type ReportComparison = ReturnType<typeof compareReports>;
