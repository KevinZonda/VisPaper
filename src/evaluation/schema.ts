import { z } from "zod";

export const verdictSchema = z.enum(["pass", "fail", "not_run"]);
export type Verdict = z.infer<typeof verdictSchema>;
export const checkSchema = z.object({ status: verdictSchema, notes: z.array(z.string()) }).strict();
export type Check = z.infer<typeof checkSchema>;
export const check = (status: Verdict, ...notes: string[]): Check => ({ status, notes });
export const corpusCaseSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]+$/), title: z.string().min(1),
  kind: z.enum(["paper", "fixture"]), tags: z.array(z.string()).min(1),
  source: z.object({
    path: z.string().optional(), url: z.url().optional(), sha256: z.string().regex(/^[a-f0-9]{64}$/),
  }).strict().refine(value => !!value.path !== !!value.url, "Choose one pinned local path or URL"),
  snapshot: z.enum(["teaching", "components", "override-gap"]).optional(),
  expected: z.enum(["report", "ocr_required"]),
  rubric: z.array(z.string().min(1)).min(1),
}).strict();
export const corpusSchema = z.object({ version: z.literal(1), id: z.string(), cases: z.array(corpusCaseSchema).min(1) }).strict()
  .refine(value => new Set(value.cases.map(item => item.id)).size === value.cases.length, "Duplicate corpus case ID");
export type CorpusCase = z.infer<typeof corpusCaseSchema>;
export const criteria = ["evidence", "comparison", "method", "limitations"] as const;
const assessment = z.object({
  status: verdictSchema, explanation: z.string().min(1).max(3000),
  source: z.array(z.object({ page: z.number().int().positive(), quote: z.string().min(8).max(1500) }).strict()).max(6),
  reportQuotes: z.array(z.string().min(1).max(1500)).max(8),
}).strict();
export const qualityReviewSchema = z.object({
  evidence: assessment, comparison: assessment, method: assessment, limitations: assessment,
}).strict();
export type QualityReview = z.infer<typeof qualityReviewSchema>;
export const humanReviewSchema = z.object({ version: z.literal(1), cases: z.array(z.object({
  id: z.string(), reportSha256: z.string().regex(/^[a-f0-9]{64}$/), htmlSha256: z.string().regex(/^[a-f0-9]{64}$/), reviewer: z.string(),
  evidence: verdictSchema, method: verdictSchema, desktop: verdictSchema, mobile: verdictSchema,
  notes: z.string(),
}).strict()) }).strict();
export type HumanReview = z.infer<typeof humanReviewSchema>["cases"][number];

export interface CaseResult {
  id: string; title: string; kind: "paper" | "fixture"; tags: string[]; expected: CorpusCase["expected"];
  status: "pass" | "fail" | "not_run"; qualityStatus: "pass" | "fail" | "incomplete";
  mode: "live" | "snapshot" | "artifact"; evaluationMs: number;
  generationCompleted: boolean;
  sourceSha256: string; reportSha256?: string; htmlSha256?: string; reportFile?: string; htmlFile?: string;
  checks: { integrity: Check; structure: Check; semantic: Check; browser: Check; human: Check };
  qualityReview?: QualityReview;
  browser?: { viewports: { name: string; width: number; height: number; screenshot: string; sha256: string;
    screenshots: { kind: string; file: string; sha256: string }[]; checks: Record<string, boolean>;
    findings?: { code: string; severity: "error" | "warning"; message: string }[] }[]; errors: string[] };
  telemetry: RunMetrics;
  judgeTelemetry?: RunMetrics;
  failure?: { category: string; stage: string; message: string };
}
export interface RunMetrics {
  runId: string | null; status: string | null; durationMs: number | null;
  failure: { message: string; stage: string | null } | null;
  modelRequests: number; cacheHits: number; revisions: number | null;
  reviews: { revision: number; blockers: number; warnings: number }[];
  convergence: "accepted" | "exhausted" | "stopped" | "not_observed";
  usage: import("../core/usage.js").PiUsageSummary | null;
  unmeteredCalls: number | null;
  stages: { name: string; durationMs: number; requests: number; tools: number }[];
}
export interface EvaluationResult {
  version: 1; suite: string; suiteSha256: string; createdAt: string;
  environment: { version: string; revision: string | null; implementationSha256: string; readerSha256: string | null;
    extractor: string | null; node: string; platform: string };
  requested: { live: boolean; judge: boolean; browser: boolean; strict: boolean };
  connections: Record<string, { name: string; runtime?: string; provider?: string; backend?: string; model?: string }>;
  cases: CaseResult[]; summary: ReturnType<typeof import("./metrics.js").summarize>;
  comparison?: { baseline: string; comparable: boolean; notes: string[]; changes: { id: string; kind: string; detail: string }[] };
}
