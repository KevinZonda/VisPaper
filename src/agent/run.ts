import { appendFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { runEventSchema, type RunEvent } from "../core/run-events.js";
import { redact } from "../runtime/process.js";
import { PiUsageMeter, type PiTokenUsage, type PiUsageSummary } from "../core/usage.js";

export interface AgentLimits {
  mode: "auto" | "staged" | "loop";
  maxSteps: number;
  maxTokens: number;
  maxDurationMs: number;
  maxRevisions: number;
}
export const defaultAgentLimits: AgentLimits = {
  mode: "auto", maxSteps: 32, maxTokens: 160000, maxDurationMs: 1200000, maxRevisions: 2,
};
export interface RuntimeEvent { type: string; stage?: string; [key: string]: unknown }
/** Shared by all model calls and revisions in one paper run. */
export class AgentRun {
  readonly id = randomUUID();
  readonly limits: AgentLimits;
  readonly signal: AbortSignal;
  private steps = 0;
  private tokens = 0;
  private toolCalls = 0;
  private unmeteredCalls = 0;
  private started = Date.now();
  private pending: Promise<void> = Promise.resolve();
  private sequence = 0;
  private piUsage = new PiUsageMeter();
  constructor(private output: string, limits: Partial<AgentLimits> = {}, signal?: AbortSignal,
    private onUsage?: (usage: PiUsageSummary) => void,
    private onEvent?: (event: RunEvent) => void | Promise<void>) {
    this.limits = { ...defaultAgentLimits, ...limits };
    for (const key of ["maxSteps", "maxTokens", "maxDurationMs", "maxRevisions"] as const) {
      if (!Number.isSafeInteger(this.limits[key]) || this.limits[key] < (key === "maxRevisions" ? 0 : 1))
        throw new Error(`Invalid agent limit: ${key}`);
    }
    this.signal = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(this.limits.maxDurationMs)]);
  }
  async init(): Promise<void> { await appendFile(join(this.output, "agent-events.jsonl"), ""); }
  assertAvailable(): void {
    this.signal.throwIfAborted();
    if (this.tokens >= this.limits.maxTokens) throw new Error("Agent token budget exhausted");
  }
  async step(stage: string, provider: string): Promise<void> {
    this.assertAvailable();
    if (this.steps >= this.limits.maxSteps) throw new Error("Agent model-step budget exhausted");
    this.steps++;
    await this.event({ type: "model_request", stage, provider, step: this.steps });
  }
  async usage(stage: string, tokens?: number, detail?: PiTokenUsage): Promise<void> {
    if (tokens !== undefined && (!Number.isFinite(tokens) || tokens < 0)) throw new Error("Invalid model token usage");
    if (detail) this.piUsage.add(detail);
    if (tokens === undefined) this.unmeteredCalls++;
    else {
      this.tokens += tokens;
    }
    if (detail) this.onUsage?.(this.piUsage.snapshot());
    await this.event({ type: "model_usage", stage, tokens: tokens ?? null, ...(detail ? { usage: detail, piUsage: this.piUsage.snapshot() } : {}) });
    this.assertAvailable();
  }
  async tool(stage: string, name: string): Promise<void> {
    this.assertAvailable();
    if (++this.toolCalls > this.limits.maxSteps * 16) throw new Error("Agent tool-call budget exhausted");
    await this.event({ type: "tool_start", stage, name });
  }
  get remainingTokens(): number { return Math.max(0, this.limits.maxTokens - this.tokens); }
  snapshot() { return { runId: this.id, steps: this.steps, tokens: this.tokens, toolCalls: this.toolCalls, unmeteredCalls: this.unmeteredCalls,
    ...(this.piUsage.snapshot().requests ? { piUsage: this.piUsage.snapshot() } : {}),
    elapsedMs: Date.now() - this.started, limits: this.limits }; }
  event(event: RuntimeEvent): Promise<void> {
    const value = { ...event, runId: this.id, sequence: ++this.sequence, at: new Date().toISOString() };
    const message = typeof event.error === "string" ? event.error : typeof event.message === "string" ? event.message : undefined;
    const publicEvent = runEventSchema.parse({ ...value, ...(typeof event.error === "boolean" ? { failed: event.error } : {}), errors: typeof event.errors === "number" ? event.errors : undefined,
      ...(message ? { message: redact(message).split(this.output).join("[output]").slice(0, 4000) } : {}) });
    this.pending = this.pending.then(async () => {
      await appendFile(join(this.output, "agent-events.jsonl"), JSON.stringify(value) + "\n");
      await this.onEvent?.(publicEvent);
    });
    return this.pending;
  }
}
