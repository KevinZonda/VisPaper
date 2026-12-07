import type { Narrative, LegacyNarrative, BlockNarrative, ContentBlock, VisualBlock } from "./schema.js";

type Section = Narrative["sections"][number];

/** Adapt v1 for rendering without modifying its serialized report or version. */
export function sectionBlocks(section: Section): ContentBlock[] {
  if ("blocks" in section) return section.blocks;
  return [
    ...section.paragraphs.map(text => ({ kind: "paragraph" as const, text, claimIds: section.claimIds })),
    ...(section.visual.kind === "none" ? [] : [section.visual]),
  ];
}

export function toBlockNarrative(narrative: LegacyNarrative): BlockNarrative {
  return {
    ...narrative,
    sections: narrative.sections.map(({ paragraphs, visual, ...section }) => ({
      ...section, blocks: sectionBlocks({ ...section, paragraphs, visual }),
    })),
  };
}

export function sectionClaimIds(section: Section): string[] {
  return [...new Set([
    ...section.claimIds,
    ...sectionBlocks(section).flatMap(block => block.kind === "paragraph" ? block.claimIds : []),
    ...("walkthrough" in section && section.walkthrough ? [
      ...section.walkthrough.example.claimIds, ...section.walkthrough.steps.flatMap(step => step.claimIds),
      ...section.walkthrough.terms.flatMap(term => term.claimIds),
    ] : []),
  ])];
}

export function visualEntries(narrative: Narrative): { id: string; sectionId: string; visual: VisualBlock }[] {
  return narrative.sections.flatMap(section => sectionBlocks(section).flatMap((block, index) =>
    block.kind === "paragraph" ? [] : [{
      id: "blocks" in section ? `${section.id}-block-${index + 1}` : section.id,
      sectionId: section.id,
      visual: block,
    }],
  ));
}
