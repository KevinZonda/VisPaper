import type { Analysis, PaperSource, Diagram } from "./schema.js";
import type { Overview } from "./overview-schema.js";
import { groundSourceQuote } from "./grounding.js";

const words = (value: string): string => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

export function validateOverview(overview: Overview, analysis: Analysis, source: PaperSource): string[] {
  const errors: string[] = [];
  const checkQuote = (support: { page: number; quote: string }, label: string): void => {
    const page = source.pages.find(page => page.number === support.page);
    if (!page || !groundSourceQuote(support.quote, page.text)) errors.push(`${label}: quotation is not on source page ${support.page}`);
  };
  const authorNames = new Set<string>();
  for (const author of overview.authors) {
    if (authorNames.has(words(author.name))) errors.push(`Overview: duplicate author ${author.name}`);
    authorNames.add(words(author.name));
    for (const support of author.support) checkQuote(support, `Author ${author.name}`);
    for (const value of [author.name, ...author.affiliations])
      if (!author.support.some(item => words(item.quote).includes(words(value)))) errors.push(`Author ${author.name}: ${value} is absent from its support`);
  }
  if (overview.year) {
    checkQuote(overview.year.support, "Overview year");
    if (!overview.year.support.quote.match(/\b\d{4}\b/g)?.includes(String(overview.year.value))) errors.push("Overview year is absent from its support");
  }
  for (const [label, ids] of [
    ["node", overview.nodes.map(node => node.id)],
    ["edge", overview.edges.map(edge => edge.id)],
  ] as const) if (new Set(ids).size !== ids.length) errors.push(`Overview: duplicate ${label} IDs`);
  const nodes = new Map(overview.nodes.map(node => [node.id, node]));
  if (overview.nodes.length && overview.nodes.filter(node => node.role === "focus").length !== 1)
    errors.push("Overview graph needs exactly one focus node");
  for (const node of overview.nodes) {
    if (node.conceptId) {
      const plan = analysis.concepts?.find(plan => plan.id === node.conceptId);
      if (!plan || ![plan.term, ...plan.aliases].some(term => words(term) === words(node.term))) errors.push(`Overview node ${node.id}: unknown or mismatched concept`);
    }
    if (overview.nodes.length > 1 && !overview.edges.some(edge => edge.from === node.id || edge.to === node.id))
      errors.push(`Overview node ${node.id}: disconnected from the research lineage`);
  }
  const relations = new Set<string>();
  for (const edge of overview.edges) {
    if (!nodes.has(edge.from) || !nodes.has(edge.to)) errors.push(`Overview edge ${edge.id}: unknown endpoint`);
    if (edge.from === edge.to) errors.push(`Overview edge ${edge.id}: self relation`);
    const relation = `${edge.from}:${edge.to}:${edge.kind}`;
    if (relations.has(relation)) errors.push(`Overview edge ${edge.id}: duplicate relation`);
    relations.add(relation);
  }
  for (const item of [...overview.nodes, ...overview.edges])
    for (const id of item.evidenceIds)
      if (!analysis.evidence.some(evidence => evidence.id === id)) errors.push(`Overview ${item.id}: unknown evidence ${id}`);
  return errors;
}

export function groundOverview(overview: Overview, source: PaperSource): Overview {
  const ground = (support: { page: number; quote: string }) => {
    const page = source.pages.find(page => page.number === support.page);
    return { ...support, quote: page ? groundSourceQuote(support.quote, page.text) ?? support.quote : support.quote };
  };
  return { ...overview,
    authors: overview.authors.map(author => ({ ...author, support: author.support.map(ground) })),
    ...(overview.year ? { year: { ...overview.year, support: ground(overview.year.support) } } : {}),
  };
}

/** Reuse the deterministic diagram layout, keeping graph semantics in the overview. */
export function overviewDiagram(overview: Overview): Diagram {
  return { kind: "diagram", label: "Research lineage", note: "Source-grounded concept relationships",
    evidenceIds: [...new Set(overview.nodes.flatMap(node => node.evidenceIds))],
    nodes: overview.nodes.map(node => ({ id: node.id, label: node.term, detail: node.summary, evidenceIds: node.evidenceIds })),
    edges: overview.edges.map(edge => ({ from: edge.from, to: edge.to, label: edge.label, evidenceIds: edge.evidenceIds })),
  };
}

/** Supply front matter and the start of the bibliography when analysis uses excerpts. */
export function overviewSourceContext(source: PaperSource): string {
  const first = source.pages.slice(0, 2);
  const bibliography = source.pages.findIndex(page => /^\s*(?:references|bibliography|参考文献)\s*$/im.test(page.text));
  const selected = [...first, ...(bibliography >= 0 ? source.pages.slice(bibliography, bibliography + 3) : [])];
  const seen = new Set<number>();
  let remaining = 10000;
  return selected.flatMap(page => {
    if (seen.has(page.number) || remaining <= 0) return [];
    seen.add(page.number);
    let text = page.text.slice(0, Math.min(3600, remaining));
    while (new TextEncoder().encode(text).length > remaining) text = text.slice(0, Math.floor(text.length * 0.8));
    remaining -= new TextEncoder().encode(text).length;
    return [`[PAGE ${page.number}]\n${text}`];
  }).join("\n\n");
}
