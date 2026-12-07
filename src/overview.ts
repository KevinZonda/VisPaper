import type { Analysis, PaperSource, Diagram } from "./schema.js";
import type { Overview } from "./overview-schema.js";
import { groundSourceQuote } from "./grounding.js";

const words = (value: string): string => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

export const overviewInstructions = `Create overview for section 00 (authors and research lineage), separate from the six narrative sections.
- authors: copy names in source order from the paper front matter. Each author has affiliations and support (exact current-paper page/quote extracts). Include an affiliation only when the author-to-institution assignment is unambiguous. Leave authors empty when they are not given. Do not copy a cited paper's authors into the current paper's authors.
- Optional year: {value, kind: publication|version, support:{page,quote}}. Distinguish a stated publication year from a preprint/version date; omit when not explicit.
- nodes: a small graph of the core method and its essential conceptual precursors, normally 3-7 nodes. Each node has a stable id, term, summary, role (exactly one focus; others prior or foundation), and evidenceIds from the current-paper ledger. A node referring to an existing concepts plan also supplies that plan's conceptId and uses its exact term or alias. Resolve acronyms from THIS paper. Nodes may be empty when the source gives no supported lineage.
- domains: 2–4 supported research areas, each {id,label,description,evidenceIds,parentId?}. Classify ideas using the inspected paper, not acronym memory. Domains may overlap; optional parentId represents a broader area. Nodes supply domainIds and may belong to several areas, including the focus at an intersection. Omit unsupported classifications. Include relevant Related Work strands as well as optimizers; explain where the central idea comes from, not only which optimizer updates parameters.
- edges: {id,from,to,kind,label,explanation,evidenceIds,context:method|related_work|preliminaries}. Direction is precursor -> the work that uses, extends or discusses it. kind used_by means the target USES the source (e.g. an optimizer); extended_by means the target changes or extends the source method; compared_with means comparison, unified_by means the target unifies the source, basis_for means conceptual/theoretical foundation. Name the actual mechanism or branch in label and explanation. Mere citation, similar names or chronology never establish inheritance. Do not turn 'uses PPO in an online branch' into 'improves PPO's objective'. Each edge needs current-paper evidence supporting the relationship, not merely the two names. context records WHERE that relationship is established, independently of distance. Include useful two-edge paths only when BOTH relationships are supported in the inspected paper; a directly related work is one hop even when discussed in Related Work. Keep at most two hops from the focus, up to 12 nodes and 20 edges. No recursive literature survey or reference-list-only inference. Omit unsupported nodes and edges instead of guessing. Keep every non-focus node connected to the focus through supported relationships.\n\n`;

export function validateOverview(overview: Overview, analysis: Analysis, source: PaperSource): string[] {
  const errors: string[] = [];
  const domains = new Map(overview.domains?.map(domain => [domain.id, domain]) ?? []);
  if (domains.size !== (overview.domains?.length ?? 0)) errors.push("Overview: duplicate domain IDs");
  for (const domain of domains.values()) {
    const parents = new Set([domain.id]); let parent = domain.parentId;
    while (parent) {
      if (!domains.has(parent)) { errors.push(`Overview domain ${domain.id}: unknown parent`); break; }
      if (parents.has(parent)) { errors.push(`Overview domain ${domain.id}: cyclic parent`); break; }
      parents.add(parent); parent = domains.get(parent)!.parentId;
    }
  }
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
    if (new Set(node.domainIds).size !== (node.domainIds?.length ?? 0)) errors.push(`Overview node ${node.id}: duplicate domains`);
    for (const id of node.domainIds ?? []) if (!domains.has(id)) errors.push(`Overview node ${node.id}: unknown domain ${id}`);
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
  const focus = overview.nodes.find(node => node.role === "focus");
  if (focus) {
    const connected = new Set([focus.id]);
    let previous = 0;
    while (connected.size !== previous) {
      previous = connected.size;
      for (const edge of overview.edges) {
        if (connected.has(edge.from) && nodes.has(edge.to)) connected.add(edge.to);
        if (connected.has(edge.to) && nodes.has(edge.from)) connected.add(edge.from);
      }
    }
    if (overview.nodes.some(node => !connected.has(node.id))) errors.push("Overview graph has a component disconnected from the focus");
  }
  for (const item of [...overview.nodes, ...overview.edges, ...domains.values()])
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
    evidenceIds: [...new Set([...overview.nodes, ...overview.edges].flatMap(item => item.evidenceIds))],
    nodes: overview.nodes.map(node => ({ id: node.id, label: node.term, detail: node.summary, evidenceIds: node.evidenceIds })),
    edges: overview.edges.map(edge => ({ from: edge.from, to: edge.to, label: edge.label, evidenceIds: edge.evidenceIds })),
  };
}

/** Retain author metadata, Related Work and references when analysis uses excerpts. */
export function overviewSourceContext(source: PaperSource): string {
  const first = source.pages.slice(0, 2);
  const related = source.pages.findIndex(page => /^\s*(?:\d+[.\s]+)?(?:related\s+work|related\s+literature|相关工作|文献综述)\s*$/im.test(page.text));
  const bibliography = source.pages.findIndex(page => /^\s*(?:references|bibliography|参考文献)\s*$/im.test(page.text));
  const selected = [...first.slice(0, 1), ...(related >= 0 ? source.pages.slice(related, related + 2) : []),
    ...(bibliography >= 0 ? source.pages.slice(bibliography, bibliography + 3) : []), ...first.slice(1)];
  const seen = new Set<number>();
  let remaining = 20000;
  return selected.flatMap(page => {
    if (seen.has(page.number) || remaining <= 0) return [];
    seen.add(page.number);
    const relatedPage = related >= 0 && source.pages.slice(related, related + 2).some(item => item.number === page.number);
    let text = page.text.slice(0, Math.min(relatedPage ? 6000 : 2600, remaining));
    while (new TextEncoder().encode(text).length > remaining) text = text.slice(0, Math.floor(text.length * 0.8));
    remaining -= new TextEncoder().encode(text).length;
    return [`[PAGE ${page.number}]\n${text}`];
  }).join("\n\n");
}
