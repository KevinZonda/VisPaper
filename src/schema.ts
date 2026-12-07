import { z } from "zod";

const text = z.string().min(1).max(6000);
const ids = z.array(z.string().min(1)).min(1).max(30);
export const evidenceSchema = z
  .object({
    id: z.string().regex(/^e[0-9]+$/),
    page: z.number().int().positive(),
    quote: z.string().min(8).max(1000),
  })
  .strict();
export const claimSchema = z
  .object({
    id: z.string().regex(/^c[0-9]+$/),
    kind: z.enum([
      "background",
      "problem",
      "prior",
      "method",
      "result",
      "limitation",
    ]),
    statement: text,
    evidenceIds: ids,
    status: z.enum(["supported", "interpretation"]),
  })
  .strict();
export const analysisSchema = z
  .object({
    title: text,
    subtitle: text,
    oneSentence: text,
    prerequisites: z.array(text).max(8),
    evidence: z.array(evidenceSchema).min(6).max(50),
    claims: z.array(claimSchema).min(6).max(35),
  })
  .strict();

const step = z.object({ title: text, detail: text }).strict();
const visualBase = { label: text, note: text, evidenceIds: ids };
export const visualSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("none") }).strict(),
  z
    .object({
      kind: z.literal("flow"),
      ...visualBase,
      steps: z.array(step).min(2).max(7),
    })
    .strict(),
  z
    .object({
      kind: z.literal("comparison"),
      ...visualBase,
      left: z
        .object({ title: text, steps: z.array(step).min(1).max(5) })
        .strict(),
      right: z
        .object({ title: text, steps: z.array(step).min(1).max(5) })
        .strict(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("chart"),
      ...visualBase,
      xLabel: text,
      yLabel: text,
      unit: z.string().max(100),
      direction: z.enum(["higher", "lower", "neutral"]),
      data: z
        .array(
          z
            .object({
              label: text,
              value: z.number().finite(),
              evidenceId: z.string().min(1),
            })
            .strict(),
        )
        .min(2)
        .max(16),
    })
    .strict(),
  z
    .object({
      kind: z.literal("equation"),
      ...visualBase,
      latex: z.string().min(1).max(2000),
      variables: z
        .array(z.object({ symbol: text, meaning: text }).strict())
        .min(1)
        .max(10),
    })
    .strict(),
  z
    .object({
      kind: z.literal("source"),
      ...visualBase,
      page: z.number().int().positive(),
    })
    .strict(),
]);
export const narrativeSchema = z
  .object({
    title: text,
    dek: text,
    takeaways: z.array(text).min(1).max(4),
    sections: z
      .array(
        z
          .object({
            id: z.string().regex(/^[a-z][a-z0-9-]*$/),
            kind: z.enum([
              "background",
              "problem",
              "prior",
              "method",
              "results",
              "limits",
            ]),
            title: text,
            question: text,
            paragraphs: z.array(text).min(1).max(5),
            takeaway: text,
            claimIds: ids,
            visual: visualSchema,
          })
          .strict(),
      )
      .length(6),
  })
  .strict();

export type Analysis = z.infer<typeof analysisSchema>;
export type Narrative = z.infer<typeof narrativeSchema>;
export type Visual = z.infer<typeof visualSchema>;
export type Evidence = z.infer<typeof evidenceSchema>;
export interface SourcePage {
  number: number;
  text: string;
  image?: string;
}
export interface PaperSource {
  version: 1;
  title: string;
  fileName: string;
  kind: "pdf" | "text";
  sha256: string;
  originUrl?: string;
  pages: SourcePage[];
  warnings: string[];
  attribution?: {
    url: string;
    version: string;
    authors: string[];
    license: string;
    licenseUrl: string;
    adaptationNotice: string;
  };
}
export interface ReaderOptions {
  audience: string;
  minutes: number;
  language: "zh" | "en";
}
export interface Report {
  version: 1;
  generatedAt: string;
  provider: string;
  reader: ReaderOptions;
  source: PaperSource;
  analysis: Analysis;
  narrative: Narrative;
  verification: { passed: boolean; checks: string[]; warnings: string[] };
}

export const jsonSchema = (schema: z.ZodType): Record<string, unknown> =>
  z.toJSONSchema(schema) as Record<string, unknown>;
