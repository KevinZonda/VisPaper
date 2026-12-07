import type { Analysis, PaperSource } from "./schema.js";
import type { Background, BackgroundSource, ConceptPlan } from "./background-schema.js";
import { groundSourceQuote } from "./grounding.js";

export const titleKey = (value: string): string => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const contains = (text: string, quote: string): boolean => groundSourceQuote(quote, text) !== undefined;

export function validateConceptPlans(plans: ConceptPlan[], analysis: Analysis, source: PaperSource): string[] {
  const errors: string[] = [];
  const ids = new Set<string>(), terms = new Map<string, string>();
  for (const plan of plans) {
    if (ids.has(plan.id)) errors.push(`Concept ${plan.id}: duplicate ID`);
    ids.add(plan.id);
    for (const term of [plan.term, ...plan.aliases]) {
      const key = titleKey(term);
      if (!key || (terms.has(key) && terms.get(key) !== plan.id)) errors.push(`Concept ${plan.id}: ambiguous alias ${term}`);
      terms.set(key, plan.id);
    }
    for (const id of plan.evidenceIds) if (!analysis.evidence.some(item => item.id === id)) errors.push(`Concept ${plan.id}: unknown evidence ${id}`);
    if (plan.reference) {
      const page = source.pages.find(page => page.number === plan.reference!.page);
      if (!page || !contains(page.text, plan.reference.quote)) errors.push(`Concept ${plan.id}: reference is not an exact source extract`);
      if (!titleKey(plan.reference.quote).includes(titleKey(plan.reference.title))) errors.push(`Concept ${plan.id}: reference title is absent from its citation`);
    }
  }
  return errors;
}

export function validateBackground(background: Background, analysis: Analysis, source: PaperSource): string[] {
  const errors: string[] = [];
  if (new Set(background.sources.map(item => item.id)).size !== background.sources.length) errors.push("Background sources have duplicate IDs");
  if (new Set(background.sources.map(item => item.url)).size !== background.sources.length) errors.push("Background sources have duplicate papers");
  for (const item of background.sources) {
    if (new Set(item.pages.map(page => page.number)).size !== item.pages.length) errors.push(`${item.id}: duplicate page numbers`);
    if (item.pages.reduce((size, page) => size + page.text.length, 0) > 400000) errors.push(`${item.id}: background source exceeds text limit`);
  }
  errors.push(...validateConceptPlans(background.concepts, analysis, source));
  const prerequisites = new Set<number>();
  for (const concept of background.concepts) {
    if (concept.prerequisiteIndex !== undefined) {
      if (concept.prerequisiteIndex >= analysis.prerequisites.length || prerequisites.has(concept.prerequisiteIndex)) errors.push(`Concept ${concept.id}: invalid or duplicate prerequisite index`);
      prerequisites.add(concept.prerequisiteIndex);
    }
    for (const support of concept.support) {
      const pages = support.sourceId === "paper" ? source.pages : background.sources.find(item => item.id === support.sourceId)?.pages;
      const page = pages?.find(page => page.number === support.page);
      if (!page || !contains(page.text, support.quote)) errors.push(`Concept ${concept.id}: support is not an exact extract from ${support.sourceId} page ${support.page}`);
    }
    if (concept.paperSourceId && (!background.sources.some(item => item.id === concept.paperSourceId) || !concept.support.some(item => item.sourceId === concept.paperSourceId)))
      errors.push(`Concept ${concept.id}: original paper must have cited support`);
  }
  return errors;
}

/** Keep only the original pages actually cited by a card in its portable artifact. */
export function compactBackground(background: Background): Background {
  return { ...background, sources: background.sources.flatMap(source => {
    const pages = new Set(background.concepts.flatMap(concept => concept.support.filter(item => item.sourceId === source.id).map(item => item.page)));
    return pages.size ? [{ ...source, pages: source.pages.filter(page => pages.has(page.number)) }] : [];
  }) };
}

export function backgroundContext(source: PaperSource, analysis: Analysis, sources: BackgroundSource[], budget = 50000): string {
  const ids = new Set(analysis.concepts?.flatMap(plan => plan.evidenceIds));
  const perSource = Math.max(1000, Math.min(14000, Math.floor((budget - 16000) / Math.max(1, sources.length))));
  return JSON.stringify({
    plans: analysis.concepts,
    currentPaper: { id: "paper", title: source.title, evidence: analysis.evidence.filter(item => ids.has(item.id)) },
    originalPapers: sources.map(item => {
      let remaining = perSource;
      return { ...item, pages: item.pages.slice(0, 6).flatMap(page => {
        const text = page.text.slice(0, Math.min(4000, remaining));
        remaining -= text.length;
        return text ? [{ number: page.number, text }] : [];
      }) };
    }),
  });
}
