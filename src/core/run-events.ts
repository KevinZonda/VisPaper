import { z } from "zod";

export const runEventSchema = z.object({
  type: z.string().min(1).max(80), runId: z.string().uuid(), sequence: z.number().int().positive(), at: z.string().datetime(),
  stage: z.string().max(100).optional(), provider: z.string().max(100).optional(), name: z.string().max(100).optional(),
  failed: z.boolean().optional(),
  message: z.string().max(4000).optional(), cached: z.boolean().optional(), step: z.number().optional(),
  revision: z.number().optional(), errors: z.number().optional(), warnings: z.number().optional(),
  delayMs: z.number().optional(), attempt: z.number().optional(),
  issues: z.array(z.object({ sectionId: z.string(), message: z.string(), category: z.string().optional(), blocking: z.boolean() })).max(100).optional(),
});
export type RunEvent = z.infer<typeof runEventSchema>;
export const failureSchema = z.object({
  code: z.enum(["cancelled", "rate_limit", "network", "auth", "budget", "validation", "review", "unknown"]),
  retryable: z.boolean(), advice: z.string(),
});
export type RunFailure = z.infer<typeof failureSchema>;
export function classifyFailure(message: string, aborted = false): RunFailure {
  if (aborted || /^(?:Cancelled|AbortError)/i.test(message)) return { code: "cancelled", retryable: false, advice: "任务已停止，可从已验证的阶段继续。" };
  if (/budget exhausted|超出.*预算/i.test(message)) return { code: "budget", retryable: false, advice: "检查 token、步骤或修正次数额度，再重试。" };
  if (/Review requires correction|blocking.*review|事实审查|阻断/i.test(message)) return { code: "review", retryable: false, advice: "查看审查问题，修正相关内容后从 review 继续。" };
  if (/\b(?:401|403)\b|unauthori[sz]ed|invalid.api.key|authentication|凭证/i.test(message)) return { code: "auth", retryable: false, advice: "检查连接凭证；可运行 vispaper providers test <连接名>。" };
  if (/\b429\b|rate.?limit|too many requests/i.test(message)) return { code: "rate_limit", retryable: true, advice: "连接被限流，稍后重试或降低并发数。" };
  if (/\b(?:408|502|503|504)\b|ECONNRESET|ETIMEDOUT|ENOTFOUND|fetch failed|network|timed? out|timeout/i.test(message)) return { code: "network", retryable: true, advice: "检查网络或服务状态；已完成阶段会保留。" };
  if (/validation|not an exact extract|schema|invalid JSON|failed.*repair/i.test(message)) return { code: "validation", retryable: false, advice: "查看验证错误及候选，修正证据或输出结构后重试。" };
  return { code: "unknown", retryable: false, advice: "展开任务详情查看原因；重试会复用已验证的缓存。" };
}
export interface StageState { name: string; status: "running" | "complete" | "cached" | "blocked"; at: string; durationMs?: number }
export function runStages(events: RunEvent[]): StageState[] {
  const stages = new Map<string, StageState>();
  const latestRun = events.at(-1)?.runId;
  for (const event of events.filter(event => event.runId === latestRun)) {
    if (!event.stage) continue;
    if (event.type === "stage_start") stages.set(event.stage, { name: event.stage, status: "running", at: event.at });
    if (event.type === "review_end" && (event.errors ?? 0) > 0) stages.set(event.stage, { name: event.stage, status: "blocked", at: event.at });
    if (["stage_complete", "cache_hit", "checkpoint_restored"].includes(event.type)) {
      const prior = stages.get(event.stage);
      stages.set(event.stage, { name: event.stage, status: event.cached || event.type !== "stage_complete" ? "cached" : "complete", at: event.at,
        ...(prior ? { durationMs: Math.max(0, Date.parse(event.at) - Date.parse(prior.at)) } : {}) });
    }
  }
  return [...stages.values()];
}
export const stageLabel = (stage: string): string => ({ source: "提取原文", analysis: "分析证据", plan: "制定讲解计划", narrative: "编写讲解", review: "事实审查", background: "补充背景", publication: "导出产物" }[stage] ?? (stage.startsWith("excerpts-") ? "分块摘录" : stage.startsWith("revision-") ? "修正内容" : stage.startsWith("review-") ? "再次审查" : stage));
