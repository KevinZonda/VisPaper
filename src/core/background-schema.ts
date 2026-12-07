import { z } from "zod";

const key = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);
const short = z.string().trim().min(1).max(180);
const evidenceIds = z.array(z.string().regex(/^e[0-9]+$/)).min(1).max(12);
export const conceptPlanSchema = z.object({
  id: key,
  term: short,
  aliases: z.array(short).max(4),
  evidenceIds,
  reference: z.object({
    title: z.string().min(8).max(500),
    page: z.number().int().positive(),
    quote: z.string().min(8).max(1500),
  }).strict().optional(),
}).strict();

export const backgroundSourceSchema = z.object({
  id: z.string().regex(/^b[1-6]$/),
  title: z.string().min(8).max(500),
  authors: z.array(short).min(1).max(100).optional(),
  year: z.number().int().min(1900).max(2100).optional(),
  url: z.url({ protocol: /^https$/ }).refine(value => {
    const url = new URL(value);
    return url.hostname === "arxiv.org" && /^\/abs\/(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})v[1-9]\d*$/.test(url.pathname)
      && !url.username && !url.password && !url.search && !url.hash;
  }, "Expected a resolved arXiv paper URL"),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  pages: z.array(z.object({ number: z.number().int().positive(), text: z.string().min(1).max(400000) }).strict()).min(1).max(100),
}).strict();
export const conceptSchema = z.object({
  id: key,
  term: short,
  aliases: z.array(short).max(4),
  summary: z.string().min(1).max(400),
  explanation: z.string().min(1).max(2400),
  relation: z.string().min(1).max(1000),
  evidenceIds,
  support: z.array(z.object({
    sourceId: z.string().regex(/^(?:paper|b[1-6])$/),
    page: z.number().int().positive(),
    quote: z.string().min(8).max(1500),
  }).strict()).min(1).max(6),
  paperSourceId: z.string().regex(/^b[1-6]$/).optional(),
  prerequisiteIndex: z.number().int().min(0).max(7).optional(),
  reviewNotes: z.array(z.string().min(1).max(6000)).max(20).optional(),
}).strict();
export const backgroundSchema = z.object({
  sources: z.array(backgroundSourceSchema).max(6),
  concepts: z.array(conceptSchema).max(14),
}).strict();
export const conceptDraftSchema = z.object({
  concepts: z.array(conceptSchema.omit({ paperSourceId: true })).max(6),
}).strict();
export type ConceptPlan = z.infer<typeof conceptPlanSchema>;
export type BackgroundSource = z.infer<typeof backgroundSourceSchema>;
export type Background = z.infer<typeof backgroundSchema>;
export type Concept = z.infer<typeof conceptSchema>;
export const readingContextSchema = z.object({
  parentTitle: z.string().min(1).max(6000),
  parentSha256: z.string().regex(/^[a-f0-9]{64}$/),
  conceptId: key,
  conceptTerm: short,
}).strict();
export type ReadingContext = z.infer<typeof readingContextSchema>;
