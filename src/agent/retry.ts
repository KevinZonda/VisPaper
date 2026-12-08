import { setTimeout } from "node:timers/promises";
import { classifyFailure } from "../core/run-events.js";
import type { AgentRun } from "./run.js";

/** Retry only a failed transport call; validation and review have their own repair rules. */
export async function withTransientRetry<T>(work: () => Promise<T>, options: {
  stage: string; signal?: AbortSignal; run?: AgentRun; retries?: number; delayMs?: number;
  wait?: (ms: number, signal?: AbortSignal) => Promise<void>;
}): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    options.signal?.throwIfAborted(); options.run?.assertAvailable();
    try { return await work(); }
    catch (error) {
      options.signal?.throwIfAborted(); options.run?.assertAvailable();
      const failure = classifyFailure(error instanceof Error ? error.message : String(error));
      if (!failure.retryable || attempt >= (options.retries ?? 2)) throw error;
      const delayMs = Math.min(5000, (options.delayMs ?? 600) * 2 ** attempt);
      await options.run?.event({ type: "retry_scheduled", stage: options.stage, attempt: attempt + 1, delayMs, message: failure.advice });
      await (options.wait ?? ((ms, signal) => setTimeout(ms, undefined, { signal })))(delayMs, options.signal);
    }
  }
}
