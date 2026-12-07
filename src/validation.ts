import type { Analysis, Narrative, PaperSource } from "./schema.js";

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
    for (const id of s.claimIds)
      if (!claims.has(id)) errors.push(`${s.id}: unknown claim ${id}`);
    const v = s.visual;
    if (v.kind === "none") continue;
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
  }
  return errors;
}
