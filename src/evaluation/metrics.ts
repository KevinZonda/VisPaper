import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { piUsageSchema } from "../core/usage-schema.js";
import type { CaseResult, EvaluationResult, RunMetrics } from "./schema.js";
import { redact } from "../runtime/process.js";

export const emptyMetrics = (): RunMetrics => ({ runId: null, status: null, durationMs: null, failure: null, modelRequests: 0,
  cacheHits: 0, revisions: null, reviews: [], convergence: "not_observed", usage: null, unmeteredCalls: null, stages: [] });
async function optionalJSON(file: string): Promise<any> {
  try { return JSON.parse(await readFile(file, "utf8")); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
}
export async function readRunMetrics(directory: string): Promise<RunMetrics> {
  const run = await optionalJSON(join(directory, "run.json"));
  const result = emptyMetrics();
  if (!run) return result;
  result.status = typeof run.status === "string" ? run.status : null;
  const agent = run.agent;
  // Snapshots without an instrumented run are never counted as zero-cost generations.
  if (!agent || typeof agent.runId !== "string") return result;
  result.runId = agent.runId;
  for (const key of ["elapsedMs", "revisions", "unmeteredCalls"])
    if (agent[key] !== undefined && (!Number.isSafeInteger(agent[key]) || agent[key] < 0)) throw new Error(`Invalid run telemetry: ${key}`);
  result.durationMs = agent.elapsedMs ?? null;
  result.revisions = agent.revisions ?? null;
  result.unmeteredCalls = agent.unmeteredCalls ?? null;
  result.usage = agent.piUsage === undefined ? null : piUsageSchema.parse(agent.piUsage);
  let text = "";
  try { text = await readFile(join(directory, "agent-events.jsonl"), "utf8"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  const stages = new Map<string, { start: number; end: number; requests: number; tools: number }>();
  for (const line of text.split("\n").filter(Boolean)) {
    const event = JSON.parse(line);
    if (event.runId !== result.runId) continue;
    if (event.type === "model_request") result.modelRequests++;
    if (event.type === "cache_hit") result.cacheHits++;
    if (event.type === "review_end") {
      for (const key of ["revision", "errors", "warnings"])
        if (!Number.isSafeInteger(event[key]) || event[key] < 0) throw new Error(`Invalid review telemetry: ${key}`);
      result.reviews.push({ revision: event.revision, blockers: event.errors, warnings: event.warnings });
    }
    const at = Date.parse(event.at);
    if (typeof event.stage === "string" && Number.isFinite(at)) {
      const stage = stages.get(event.stage) ?? { start: at, end: at, requests: 0, tools: 0 };
      stage.end = Math.max(stage.end, at);
      if (event.type === "model_request") stage.requests++;
      if (event.type === "tool_start") stage.tools++;
      stages.set(event.stage, stage);
    }
  }
  result.stages = [...stages].map(([name, stage]) => ({ name, durationMs: stage.end - stage.start, requests: stage.requests, tools: stage.tools }));
  if (run.status === "failed" && typeof run.error === "string") result.failure = { message: redact(run.error), stage: result.stages.at(-1)?.name ?? null };
  if (result.reviews.length) result.convergence = run.status === "complete" && result.reviews.at(-1)!.blockers === 0 ? "accepted"
    : run.status === "failed" && result.reviews.at(-1)!.blockers > 0 && result.revisions !== null && result.revisions >= agent.limits?.maxRevisions ? "exhausted" : "stopped";
  return result;
}
const ratio = (passed: number, total: number) => ({ passed, total, rate: total ? passed / total : null });
export function summarize(cases: CaseResult[]) {
  const positive = cases.filter(item => item.expected === "report");
  const live = positive.filter(item => item.mode === "live");
  const assessed = positive.filter(item => item.checks.structure.status !== "not_run");
  const semantic = positive.filter(item => item.checks.semantic.status !== "not_run");
  const measured = cases.filter(item => item.telemetry.durationMs !== null);
  const durations = measured.map(item => item.telemetry.durationMs!).sort((a, b) => a - b);
  const usage = cases.flatMap(item => item.telemetry.usage ? [item.telemetry.usage] : []);
  const judgeUsage = cases.flatMap(item => item.judgeTelemetry?.usage ? [item.judgeTelemetry.usage] : []);
  const measuredUsage = usage.filter(item => item.reportedRequests > 0), measuredJudgeUsage = judgeUsage.filter(item => item.reportedRequests > 0);
  const failures: Record<string, number> = {};
  for (const item of cases) if (item.failure) failures[item.failure.category] = (failures[item.failure.category] ?? 0) + 1;
  return {
    selected: cases.length, passed: cases.filter(item => item.status === "pass").length,
    failed: cases.filter(item => item.status === "fail").length, notRun: cases.filter(item => item.status === "not_run").length,
    qualityTotal: positive.length,
    qualityPassed: positive.filter(item => item.qualityStatus === "pass").length,
    qualityIncomplete: positive.filter(item => item.qualityStatus === "incomplete").length,
    generation: ratio(live.filter(item => item.generationCompleted).length, live.length),
    validation: ratio(assessed.filter(item => item.checks.structure.status === "pass").length, assessed.length),
    semantic: ratio(semantic.filter(item => item.checks.semantic.status === "pass").length, semantic.length),
    expectedRejections: ratio(cases.filter(item => item.expected !== "report" && item.status === "pass").length, cases.filter(item => item.expected !== "report").length),
    measuredRuns: measured.length,
    medianGenerationMs: durations.length ? (durations[Math.floor((durations.length - 1) / 2)]! + durations[Math.ceil((durations.length - 1) / 2)]!) / 2 : null,
    usage: { measuredRuns: measuredUsage.length, inputTokens: measuredUsage.length ? measuredUsage.reduce((n, item) => n + item.inputTokens, 0) : null,
      outputTokens: measuredUsage.length ? measuredUsage.reduce((n, item) => n + item.outputTokens, 0) : null,
      unmeteredRequests: usage.reduce((n, item) => n + item.unmeteredRequests, 0),
      partial: cases.some(item => (item.telemetry.unmeteredCalls ?? 0) > 0 || (item.telemetry.usage?.unmeteredRequests ?? 0) > 0),
      unmeteredCalls: cases.reduce((n, item) => n + (item.telemetry.unmeteredCalls ?? 0), 0) },
    judgeUsage: { measuredRuns: measuredJudgeUsage.length,
      inputTokens: measuredJudgeUsage.length ? measuredJudgeUsage.reduce((n, item) => n + item.inputTokens, 0) : null,
      outputTokens: measuredJudgeUsage.length ? measuredJudgeUsage.reduce((n, item) => n + item.outputTokens, 0) : null,
      partial: cases.some(item => (item.judgeTelemetry?.unmeteredCalls ?? 0) > 0 || (item.judgeTelemetry?.usage?.unmeteredRequests ?? 0) > 0),
      unmeteredCalls: cases.reduce((n, item) => n + (item.judgeTelemetry?.unmeteredCalls ?? 0), 0) },
    convergence: { accepted: cases.filter(item => item.telemetry.convergence === "accepted").length,
      exhausted: cases.filter(item => item.telemetry.convergence === "exhausted").length,
      stopped: cases.filter(item => item.telemetry.convergence === "stopped").length },
    failures,
  };
}
export function compareEvaluation(current: EvaluationResult, baseline: EvaluationResult, path: string): NonNullable<EvaluationResult["comparison"]> {
  const comparable = baseline.version === 1 && current.suiteSha256 === baseline.suiteSha256;
  const result: NonNullable<EvaluationResult["comparison"]> = { baseline: path, comparable, notes: [], changes: [] };
  if (!comparable) { result.notes.push("Corpus or evaluation format changed; quality and performance deltas are not comparable."); return result; }
  if (JSON.stringify(current.connections) !== JSON.stringify(baseline.connections)) result.notes.push("Model connections differ; this is a model/configuration comparison.");
  if (current.environment.extractor !== baseline.environment.extractor) result.notes.push("PDF extractor versions differ; inspect extraction-related changes separately.");
  if (current.environment.readerSha256 !== baseline.environment.readerSha256) result.notes.push("Reader bundle changed; inspect the new screenshots and browser checks.");
  for (const item of current.cases) {
    const previous = baseline.cases.find(other => other.id === item.id);
    if (!previous) { result.changes.push({ id: item.id, kind: "added", detail: "No baseline result for this case." }); continue; }
    for (const name of Object.keys(item.checks) as (keyof CaseResult["checks"])[]) {
      const before = previous.checks[name].status, after = item.checks[name].status;
      if (before === after) continue;
      result.changes.push({ id: item.id, kind: before === "pass" && after === "fail" ? "regression" : after === "not_run" ? "coverage_lost" : before === "not_run" ? "coverage_added" : "change", detail: `${name}: ${before} → ${after}` });
    }
    // Replay wall time is not model latency; compare generation timings only for live runs.
    if (item.mode === "live" && previous.mode === "live" && item.telemetry.durationMs !== null && previous.telemetry.durationMs !== null)
      result.changes.push({ id: item.id, kind: "generation_ms", detail: `${item.telemetry.durationMs - previous.telemetry.durationMs} ms` });
  }
  for (const previous of baseline.cases) if (!current.cases.some(item => item.id === previous.id)) result.changes.push({ id: previous.id, kind: "coverage_lost", detail: "Baseline case was not selected in this run." });
  return result;
}
