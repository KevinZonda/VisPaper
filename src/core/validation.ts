import type { Analysis, Narrative, PaperSource } from "./schema.js";
import { sectionBlocks, sectionClaimIds } from "./content.js";
import { validateConceptPlans } from "./background.js";
import { validateOverview } from "./overview.js";

export const normalize = (s: string): string =>
  s
    .normalize("NFKC")
    .replace(/\s+/g, "")
    .replace(/[\u00ad\u200b]/g, "");

function unique(values: string[], label: string, errors: string[]): void {
  if (new Set(values).size !== values.length)
    errors.push(`${label}: duplicate IDs`);
}

export function validateAnalysis(a: Analysis, source: PaperSource): string[] {
  const errors: string[] = [];
  errors.push(...validateConceptPlans(a.concepts ?? [], a, source));
  if (a.overview) errors.push(...validateOverview(a.overview, a, source));
  unique(
    a.evidence.map((e) => e.id),
    "evidence",
    errors,
  );
  unique(
    a.claims.map((c) => c.id),
    "claims",
    errors,
  );
  const evidence = new Map(a.evidence.map((e) => [e.id, e]));
  for (const e of a.evidence) {
    const page = source.pages.find((p) => p.number === e.page);
    if (!page) errors.push(`${e.id}: page ${e.page} does not exist`);
    else if (!normalize(page.text).includes(normalize(e.quote)))
      errors.push(`${e.id}: quote is not an exact extract from page ${e.page}`);
  }
  for (const c of a.claims)
    for (const id of c.evidenceIds) {
      if (!evidence.has(id)) errors.push(`${c.id}: unknown evidence ${id}`);
    }
  for (const kind of [
    "background",
    "problem",
    "prior",
    "method",
    "result",
    "limitation",
  ]) {
    if (!a.claims.some((c) => c.kind === kind))
      errors.push(
        `Missing ${kind} claim; uncertainty may be marked as interpretation`,
      );
  }
  return errors;
}

function hasNumber(quote: string, value: number): boolean {
  // Values must be verbatim measurements, not derived ratios or invented data.
  const values =
    quote
      .normalize("NFKC")
      .replace(/,/g, "")
      .match(/[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?/g) ?? [];
  return values.some((v) => Number(v) === value);
}

export function validateNarrative(
  n: Narrative,
  a: Analysis,
  source: PaperSource,
): string[] {
  const errors: string[] = [];
  unique(
    n.sections.map((s) => s.id),
    "sections",
    errors,
  );
  const kinds = [
    "background",
    "problem",
    "prior",
    "method",
    "results",
    "limits",
  ];
  if (n.sections.map((s) => s.kind).join(",") !== kinds.join(","))
    errors.push(`Sections must appear in order: ${kinds.join(", ")}`);
  const claims = new Map(a.claims.map((c) => [c.id, c]));
  const evidence = new Map(a.evidence.map((e) => [e.id, e]));
  for (const s of n.sections) {
    if ("walkthrough" in s && s.walkthrough) {
      if (s.kind !== "method") errors.push(`${s.id}: walkthrough belongs to the method section`);
      unique(s.walkthrough.steps.map(step => step.id), `${s.id} walkthrough steps`, errors);
      for (const step of s.walkthrough.steps)
        for (const id of step.lineageNodeIds ?? [])
          if (!a.overview?.nodes.some(node => node.id === id)) errors.push(`${s.id}: unknown walkthrough lineage node ${id}`);
    }
    for (const id of sectionClaimIds(s))
      if (!claims.has(id)) errors.push(`${s.id}: unknown claim ${id}`);
    const blocks = sectionBlocks(s);
    if (!blocks.some(block => block.kind === "paragraph"))
      errors.push(`${s.id}: each section needs at least one paragraph`);
    for (const [index, v] of blocks.entries()) {
      if (v.kind === "paragraph") continue;
      const context = `${s.id} block ${index + 1}`;
      for (const id of v.evidenceIds)
        if (!evidence.has(id))
          errors.push(`${s.id}: unknown visual evidence ${id}`);
      if (
        v.kind === "source" &&
        !source.pages.some((p) => p.number === v.page && p.image)
      )
        errors.push(`${s.id}: source page ${v.page} has no image`);
      if (
        v.kind === "source" &&
        !v.evidenceIds.some((id) => evidence.get(id)?.page === v.page)
      )
        errors.push(`${s.id}: source image must cite evidence on that page`);
      if (v.kind === "chart")
        for (const row of v.data) {
          const e = evidence.get(row.evidenceId);
          if (!e || !v.evidenceIds.includes(row.evidenceId))
            errors.push(
              `${s.id}: chart row ${row.label} needs a listed evidence ID`,
            );
          else if (!hasNumber(e.quote, row.value))
            errors.push(
              `${s.id}: value ${row.value} for ${row.label} is absent from its evidence quote`,
            );
        }
      if (v.kind === "table") {
        const columns = v.columns.map(column => column.id);
        unique(columns, `${context} table columns`, errors);
        for (const row of v.rows) {
          const cells = row.cells.map(cell => cell.columnId);
          unique(cells, `${context} row ${row.label}`, errors);
          if (cells.length !== columns.length || columns.some(id => !cells.includes(id)))
            errors.push(`${context}: table row ${row.label} must contain exactly the declared columns`);
          for (const cell of row.cells) {
            const quotes = cell.evidenceIds.flatMap(id => {
              const item = evidence.get(id);
              if (!item || !v.evidenceIds.includes(id)) {
                errors.push(`${context}: table cell needs a listed evidence ID: ${id}`);
                return [];
              }
              return [item.quote];
            });
            const values = typeof cell.value === "number" ? [cell.value]
              : (cell.value.normalize("NFKC").replace(/,/g, "").match(/[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?/g) ?? []).map(Number);
            for (const value of values)
              if (!quotes.some(quote => hasNumber(quote, value)))
                errors.push(`${context}: table value ${value} is absent from its cited excerpts`);
          }
        }
      }
      if (v.kind === "plot") {
        const series = new Set(v.data.map(point => point.series));
        if (series.size > 8) errors.push(`${context}: at most 8 plot series are supported`);
        const keys = new Set<string>();
        for (const point of v.data) {
          const item = evidence.get(point.evidenceId);
          if (!item || !v.evidenceIds.includes(point.evidenceId))
            errors.push(`${context}: plot point needs a listed evidence ID`);
          else if (!hasNumber(item.quote, point.x) || !hasNumber(item.quote, point.y))
            errors.push(`${context}: plot x/y pair (${point.x}, ${point.y}) is absent from its evidence quote`);
          const key = JSON.stringify([point.series, point.x]);
          if (v.chartType === "line" && keys.has(key)) errors.push(`${context}: line series has duplicate x coordinates`);
          keys.add(key);
        }
        if (v.chartType === "line")
          for (const name of series)
            if (v.data.filter(point => point.series === name).length < 2)
              errors.push(`${context}: each line series needs at least 2 points`);
      }
      if (v.kind === "diagram") {
        const nodes = v.nodes.map(node => node.id);
        unique(nodes, `${context} diagram nodes`, errors);
        for (const edge of v.edges)
          if (!nodes.includes(edge.from) || !nodes.includes(edge.to))
            errors.push(`${context}: diagram edge references an unknown node`);
        for (const item of [...v.nodes, ...v.edges])
          for (const id of item.evidenceIds)
            if (!evidence.has(id) || !v.evidenceIds.includes(id))
              errors.push(`${context}: diagram item needs a listed evidence ID: ${id}`);
      }
    }
  }
  return errors;
}
