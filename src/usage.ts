/** Pi counts ordinary input separately from cache reads and writes. */
export interface PiTokenUsage {
  input: number; output: number; cacheRead: number; cacheWrite: number; totalTokens: number;
  cacheReadReported: boolean;
}
export interface PiUsageSummary {
  requests: number; reportedRequests: number; unmeteredRequests: number;
  inputTokens: number; outputTokens: number; uncachedInputTokens: number;
  cacheReadTokens: number; cacheWriteTokens: number;
  cacheReportedRequests: number; cacheReportedInputTokens: number;
  /** Weighted over requests with reported cache-read metrics; null when unavailable. */
  cacheReadPercentage: number | null;
}

/** Observe only numeric cache fields, never retain response bodies or credentials. */
export function hasReportedCacheRead(event: unknown): boolean {
  if (!event || typeof event !== "object") return false;
  const raw = event as Record<string, any>;
  const usages = [raw.usage, raw.message?.usage, raw.response?.usage];
  return usages.some(usage => usage && [
    usage.prompt_cache_hit_tokens, usage.cached_tokens, usage.cache_read_input_tokens,
    usage.prompt_tokens_details?.cached_tokens, usage.input_tokens_details?.cached_tokens,
  ].some(value => typeof value === "number" && Number.isFinite(value) && value >= 0));
}

export class PiUsageMeter {
  private totals = { requests: 0, reportedRequests: 0, unmeteredRequests: 0,
    inputTokens: 0, outputTokens: 0, uncachedInputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0,
    cacheReportedRequests: 0, cacheReportedInputTokens: 0 };
  add(usage: PiTokenUsage): void {
    for (const key of ["input", "output", "cacheRead", "cacheWrite", "totalTokens"] as const)
      if (!Number.isSafeInteger(usage[key]) || usage[key] < 0) throw new Error(`Invalid Pi token usage: ${key}`);
    const t = this.totals;
    t.requests++;
    if (!usage.totalTokens && !usage.input && !usage.output && !usage.cacheRead && !usage.cacheWrite) {
      t.unmeteredRequests++; return;
    }
    t.reportedRequests++;
    const input = usage.input + usage.cacheRead + usage.cacheWrite;
    t.inputTokens += input; t.outputTokens += usage.output;
    t.uncachedInputTokens += usage.input;
    t.cacheReadTokens += usage.cacheRead; t.cacheWriteTokens += usage.cacheWrite;
    if (usage.cacheReadReported || usage.cacheRead > 0) {
      t.cacheReportedRequests++; t.cacheReportedInputTokens += input;
    }
  }
  snapshot(): PiUsageSummary {
    const t = this.totals;
    return { ...t, cacheReadPercentage: t.cacheReportedInputTokens > 0
      ? t.cacheReadTokens / t.cacheReportedInputTokens * 100 : null };
  }
}

function count(value: number): string {
  return value >= 1_000_000 ? `${(value / 1_000_000).toFixed(1)}m`
    : value >= 1000 ? `${(value / 1000).toFixed(1)}k` : String(value);
}
export function formatPiUsage(usage: PiUsageSummary): string {
  const prefix = usage.unmeteredRequests ? ">=" : "";
  const input = usage.reportedRequests ? prefix + count(usage.inputTokens) : "--";
  const output = usage.reportedRequests ? prefix + count(usage.outputTokens) : "--";
  const cache = usage.cacheReadPercentage === null ? "--"
    : `${usage.cacheReadPercentage.toFixed(1)}%${usage.cacheReportedRequests < usage.requests ? ` (${usage.cacheReportedRequests}/${usage.requests})` : ""}`;
  return `Pi | in ${input} | out ${output} | cache read ${cache} | calls ${usage.requests}`;
}

/** Combine independent attempts; percentages are weighted by reported input. */
export function addPiUsage(previous: PiUsageSummary | undefined, current: PiUsageSummary): PiUsageSummary {
  const next = { ...current };
  if (previous) for (const key of Object.keys(current) as (keyof PiUsageSummary)[]) {
    if (key !== "cacheReadPercentage") next[key] += previous[key];
  }
  next.cacheReadPercentage = next.cacheReportedInputTokens > 0 ? next.cacheReadTokens / next.cacheReportedInputTokens * 100 : null;
  return next;
}

export function formatTokenUsage(usage?: PiUsageSummary): string {
  const count = (value: number) => `${usage?.unmeteredRequests ? "≥" : ""}${value.toLocaleString("en-US")}`;
  const input = usage?.reportedRequests ? count(usage.inputTokens) : "--";
  const output = usage?.reportedRequests ? count(usage.outputTokens) : "--";
  const cache = usage?.cacheReadPercentage == null ? "--" : `${usage.cacheReadPercentage.toFixed(1)}%${usage.cacheReportedRequests < usage.requests ? ` · ${usage.cacheReportedRequests}/${usage.requests}` : ""}`;
  return `In: ${input} (Cache ${cache}), Out: ${output}`;
}
