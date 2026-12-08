import { teachingPlanSchema, type TeachingPlan } from "./teaching-plan.js";
import { z } from "zod";
import { backgroundSchema, conceptPlanSchema, readingContextSchema, type Background, type ReadingContext } from "./background-schema.js";
import { overviewSchema } from "./overview-schema.js";
import { methodWalkthroughSchema } from "./method-schema.js";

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
    overview: overviewSchema.optional(),
    concepts: z.array(conceptPlanSchema).max(6).optional(),
  evidence: z.array(evidenceSchema).min(6).max(100),
    claims: z.array(claimSchema).min(6).max(35),
  })
  .strict();

// Existing reports may omit 00; every newly generated analysis supplies it.
export const analysisGenerationSchema = analysisSchema.extend({ overview: overviewSchema });

const step = z.object({ title: text, detail: text }).strict();
const visualBase = { label: text, note: text, evidenceIds: ids };
export const legacyVisualSchema = z.discriminatedUnion("kind", [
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
export const legacyNarrativeSchema = z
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
            visual: legacyVisualSchema,
          })
          .strict(),
      )
      .length(6),
  })
  .strict();

export type Analysis = z.infer<typeof analysisSchema>;
const key = z.string().regex(/^[a-z][a-z0-9-]*$/);
export const tableSchema = z.object({
  kind: z.literal("table"),
  ...visualBase,
  conditions: text,
  rowLabel: text,
  columns: z.array(z.object({ id: key, label: text, unit: z.string().max(100) }).strict()).min(1).max(8),
  rows: z.array(z.object({
    label: text,
    cells: z.array(z.object({
      columnId: key,
      value: z.union([z.number().finite(), z.string().min(1).max(1000)]),
      evidenceIds: ids,
    }).strict()).min(1).max(8),
  }).strict()).min(1).max(30),
}).strict();
export const plotSchema = z.object({
  kind: z.literal("plot"),
  ...visualBase,
  chartType: z.enum(["line", "scatter"]),
  conditions: text,
  xLabel: text,
  xUnit: z.string().max(100),
  yLabel: text,
  yUnit: z.string().max(100),
  data: z.array(z.object({
    x: z.number().finite(),
    y: z.number().finite(),
    series: z.string().min(1).max(120),
    evidenceId: z.string().regex(/^e[0-9]+$/),
  }).strict()).min(2).max(120),
}).strict();
export const diagramSchema = z.object({
  kind: z.literal("diagram"),
  ...visualBase,
  nodes: z.array(z.object({
    id: key,
    label: z.string().min(1).max(80),
    detail: text,
    evidenceIds: ids,
  }).strict()).min(2).max(12),
  edges: z.array(z.object({
    from: key,
    to: key,
    label: z.string().min(1).max(160),
    evidenceIds: ids,
  }).strict()).min(1).max(24),
}).strict();

const [, ...legacyComponents] = legacyVisualSchema.options;
const visualComponents = [
  ...legacyComponents, tableSchema, plotSchema, diagramSchema,
] as const;
export const visualSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("none") }).strict(), ...visualComponents,
]);
export const blockSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("paragraph"), text, claimIds: ids }).strict(),
  ...visualComponents,
]);
export const narrativeSchema = legacyNarrativeSchema.extend({
  sections: z.array(legacyNarrativeSchema.shape.sections.element.omit({ paragraphs: true, visual: true }).extend({
    blocks: z.array(blockSchema).min(1).max(12),
    walkthrough: methodWalkthroughSchema.optional(),
  })).length(6),
}).strict();

export type LegacyNarrative = z.infer<typeof legacyNarrativeSchema>;
export type BlockNarrative = z.infer<typeof narrativeSchema>;
export type Narrative = LegacyNarrative | BlockNarrative;
export type ContentBlock = z.infer<typeof blockSchema>;
export type Visual = z.infer<typeof visualSchema>;
export type VisualBlock = Exclude<Visual, { kind: "none" }>;
export type Plot = z.infer<typeof plotSchema>;
export type Diagram = z.infer<typeof diagramSchema>;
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
interface ReportBase {
  generatedAt: string;
  provider: string;
  reader: ReaderOptions;
  source: PaperSource;
  analysis: Analysis;
  verification: { passed: boolean; checks: string[]; warnings: string[] };
}
export interface ReportV1 extends ReportBase { version: 1; narrative: LegacyNarrative; }
export interface ReportV2 extends ReportBase { version: 2; narrative: BlockNarrative; background?: Background; readingContext?: ReadingContext; teachingPlan?: TeachingPlan; }
export type Report = ReportV1 | ReportV2;

// Reports are also opened directly in the browser, outside the generation pipeline.
export const inlineImagePattern = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
const httpURL = z.url({ protocol: /^https?$/ });
export const reportV1Schema = z.object({
  version: z.literal(1),
  generatedAt: z.iso.datetime(),
  provider: text,
  reader: z.object({
    audience: text,
    minutes: z.number().int().min(3).max(60),
    language: z.enum(["zh", "en"]),
  }).strict(),
  source: z.object({
    version: z.literal(1),
    title: text,
    fileName: text,
    kind: z.enum(["pdf", "text"]),
    sha256: z.string().regex(/^[a-f0-9]{64}$/i),
    originUrl: httpURL.optional(),
    pages: z.array(z.object({
      number: z.number().int().positive(),
      text: z.string().max(400000),
      image: z.string().min(1).optional(),
    }).strict()).min(1),
    warnings: z.array(text),
    attribution: z.object({
      url: httpURL,
      version: text,
      authors: z.array(text).min(1),
      license: text,
      licenseUrl: httpURL,
      adaptationNotice: text,
    }).strict().optional(),
  }).strict(),
  analysis: analysisSchema,
  narrative: legacyNarrativeSchema,
  verification: z.object({
    passed: z.boolean(),
    checks: z.array(text),
    warnings: z.array(text),
  }).strict(),
}).strict();
export const reportV2Schema = reportV1Schema.extend({
  version: z.literal(2), narrative: narrativeSchema, background: backgroundSchema.optional(), readingContext: readingContextSchema.optional(), teachingPlan: teachingPlanSchema.optional(),
}).strict();
export const reportSchema = z.discriminatedUnion("version", [reportV1Schema, reportV2Schema]);

export const jsonSchema = (schema: z.ZodType): Record<string, unknown> =>
  z.toJSONSchema(schema) as Record<string, unknown>;
