import { z } from "zod";
const count = z.number().int().nonnegative();
export const piUsageSchema = z.object({
  requests: count, reportedRequests: count, unmeteredRequests: count,
  inputTokens: count, outputTokens: count, uncachedInputTokens: count,
  cacheReadTokens: count, cacheWriteTokens: count,
  cacheReportedRequests: count, cacheReportedInputTokens: count,
  cacheReadPercentage: z.number().min(0).max(100).nullable(),
}).strict();
