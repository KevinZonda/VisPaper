import { z } from "zod";

const key = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);
const short = z.string().trim().min(1).max(180);
const evidenceIds = z.array(z.string().regex(/^e[0-9]+$/)).min(1).max(12);
export const pageQuoteSchema = z.object({
  page: z.number().int().positive(),
  quote: z.string().min(8).max(1500),
}).strict();

/** Source concepts point towards the work that uses, extends, or compares them. */
export const lineageKindSchema = z.enum([
  "used_by", "extended_by", "compared_with", "unified_by", "basis_for",
]);
export const overviewSchema = z.object({
  domains: z.array(z.object({
    id: key, label: short, description: z.string().min(1).max(600), parentId: key.optional(), evidenceIds,
  }).strict()).max(6).optional(),
  authors: z.array(z.object({
    name: short,
    affiliations: z.array(short).max(5),
    support: z.array(pageQuoteSchema).min(1).max(3),
  }).strict()).max(60),
  year: z.object({
    value: z.number().int().min(1900).max(2100),
    kind: z.enum(["publication", "version"]),
    support: pageQuoteSchema,
  }).strict().optional(),
  nodes: z.array(z.object({
    id: key,
    term: short,
    summary: z.string().min(1).max(600),
    role: z.enum(["focus", "prior", "foundation"]),
    conceptId: key.optional(),
    domainIds: z.array(key).max(4).optional(),
    evidenceIds,
  }).strict()).max(12),
  edges: z.array(z.object({
    id: key,
    from: key,
    to: key,
    kind: lineageKindSchema,
    label: short,
    explanation: z.string().min(1).max(1200),
    evidenceIds,
    context: z.enum(["method", "related_work", "preliminaries"]).optional(),
  }).strict()).max(20),
}).strict();

export type Overview = z.infer<typeof overviewSchema>;
export type LineageKind = z.infer<typeof lineageKindSchema>;
