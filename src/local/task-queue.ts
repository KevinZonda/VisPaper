import { assistanceSelectionSchema, type AssistanceSelection } from "../core/reading-assistance.js";
import { runEventSchema, failureSchema, classifyFailure, type RunEvent } from "../core/run-events.js";
import { redact } from "../runtime/process.js";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { atomicJSON, readJSON, fileLock } from "./local-state.js";
import { normalizeConfig, type Config } from "../agent/config.js";
import { readingContextSchema } from "../core/background-schema.js";
import type { ReadingContext } from "../core/background-schema.js";
import type { BridgeJob, QueueState } from "../core/bridge-protocol.js";
import { addPiUsage, type PiUsageSummary } from "../core/usage.js";
import { piUsageSchema } from "../core/usage-schema.js";

export interface QueuePayload {
  input: string; output: string; reader: Config["reader"]; config: Config; readingContext?: ReadingContext;
  assistance?: AssistanceSelection;
  resumeFrom?: "auto" | "review";
  prerequisite?: { libraryId: string; index: number };
}
interface StoredJob extends BridgeJob { key: string; payload: QueuePayload }
const savedSchema = z.object({
  version: z.literal(1), paused: z.boolean(), concurrency: z.number().int().min(1).max(8),
  jobs: z.array(z.object({
    id: z.string().uuid(), key: z.string().regex(/^[a-f0-9]{64}$/),
    status: z.enum(["queued", "running", "complete", "failed", "cancelled", "interrupted"]),
    logs: z.array(z.string()), error: z.string().optional(), reused: z.boolean().optional(), label: z.string(),
    createdAt: z.string(), startedAt: z.string().optional(), endedAt: z.string().optional(), attempts: z.number().int().nonnegative(),
    libraryId: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    piUsage: piUsageSchema.optional(), events: z.array(runEventSchema).optional(), checkpoints: z.array(z.string()).optional(), failure: failureSchema.optional(), resumeFrom: z.enum(["auto", "review"]).optional(),
    payload: z.object({ input: z.string(), output: z.string(), config: z.custom<Config>(value => !!value && typeof value === "object"),
      reader: z.object({ audience: z.string(), minutes: z.number().int().min(3).max(60), language: z.enum(["zh", "en"]) }),
      readingContext: readingContextSchema.optional(),
      assistance: assistanceSelectionSchema.optional(),
      resumeFrom: z.enum(["auto", "review"]).optional(),
      prerequisite: z.object({ libraryId: z.string().regex(/^[a-f0-9]{64}$/), index: z.number().int().min(0).max(7) }).strict().optional() }),
  })),
});

export class TaskQueue {
  private jobs: StoredJob[] = [];
  private active = new Map<string, { controller: AbortController; work: Promise<void> }>();
  private paused = false;
  private concurrency = 2;
  private closing = false;
  private owner = false;
  private error?: string;
  private writes: Promise<void> = Promise.resolve();
  private release?: () => Promise<void>;
  private shutdown?: Promise<void>;
  constructor(private directory: string,
    private execute: (payload: QueuePayload, signal: AbortSignal, log: (message: string) => void, onUsage: (usage: PiUsageSummary) => void, onEvent: (event: RunEvent) => Promise<void>) => Promise<string>) {}
  private file() { return join(this.directory, "queue.json"); }
  async init(owner: boolean, concurrency?: number, fallback = 2): Promise<void> {
    this.owner = owner;
    this.concurrency = fallback;
    if (owner) this.release = await fileLock(join(this.directory, "queue.lock"), 0);
    try {
      await this.load();
      if (concurrency !== undefined) this.concurrency = concurrency;
      if (!Number.isInteger(this.concurrency) || this.concurrency < 1 || this.concurrency > 8) throw new Error("Concurrency must be 1–8");
      if (owner) {
        for (const job of this.jobs) {
          job.payload.config = normalizeConfig([job.payload.config]);
          if (job.status === "running") {
            job.status = "interrupted"; job.endedAt = new Date().toISOString();
            job.logs.push("上次 Agent 在任务完成前退出；可重试并复用已验证的阶段缓存。");
          }
        }
        await this.persist();
      }
    } catch (error) { await this.release?.(); throw error; }
  }
  private async load(): Promise<void> {
    const raw = await readJSON(this.file());
    if (raw === undefined) return;
    const saved = savedSchema.parse(raw);
    this.jobs = saved.jobs; this.paused = saved.paused; this.concurrency = saved.concurrency;
  }
  async refresh(): Promise<void> { if (!this.owner) await this.load(); }
  private persist(): Promise<void> {
    const value = structuredClone({ version: 1, paused: this.paused, concurrency: this.concurrency, jobs: this.jobs });
    const next = this.writes.then(() => atomicJSON(this.file(), value));
    this.writes = next.catch(error => { this.paused = true; this.error = `任务状态保存失败：${String(error)}`; });
    return next;
  }
  private public(job: StoredJob): BridgeJob {
    const { key: _key, payload: _payload, ...value } = job;
    return { ...structuredClone(value), ...(job.piUsage ? { piUsage: { ...job.piUsage } } : {}), logs: [...value.logs], ...(job.status === "queued" ? { position: this.jobs.filter(item => item.status === "queued").indexOf(job) + 1 } : {}) };
  }
  list(): BridgeJob[] { return this.jobs.map(job => this.public(job)); }
  state(): QueueState { return { paused: this.paused, concurrency: this.concurrency,
    running: this.jobs.filter(job => job.status === "running").length, waiting: this.jobs.filter(job => job.status === "queued").length,
    ...(this.error ? { error: this.error } : {}) }; }
  get(id: string): BridgeJob | undefined { const job = this.jobs.find(item => item.id === id); return job && this.public(job); }
  payload(id: string): QueuePayload | undefined { return this.jobs.find(item => item.id === id)?.payload; }
  start(): void { this.pump(); }
  private pump(): void {
    if (!this.owner || this.paused || this.closing || this.error) return;
    while (this.active.size < this.concurrency) {
      const job = this.jobs.find(job => job.status === "queued");
      if (!job) break;
      const controller = new AbortController();
      const previousUsage = job.piUsage;
      const onUsage = (usage: PiUsageSummary): void => {
        job.piUsage = addPiUsage(previousUsage, piUsageSchema.parse(usage));
        void this.persist().catch(() => {});
      };
      job.status = "running"; job.startedAt = new Date().toISOString(); job.attempts = (job.attempts ?? 0) + 1;
      delete job.error; delete job.endedAt; delete job.failure;
      const log = (message: string): void => {
        job.logs.push(message.slice(0, 2000)); job.logs.splice(0, Math.max(0, job.logs.length - 50));
        void this.persist().catch(() => {});
      };
      const onEvent = async (event: RunEvent): Promise<void> => {
        if (["checkpoint_saved", "checkpoint_restored"].includes(event.type) && event.stage) job.checkpoints = [...new Set([...(job.checkpoints ?? []), event.stage])];
        job.events ??= []; job.events.push(runEventSchema.parse(event));
        if (job.events.length > 400) job.events.splice(0, job.events.length - 400);
        await this.persist();
      };
      const work = Promise.resolve().then(async () => {
        await this.persist(); controller.signal.throwIfAborted();
        const libraryId = await this.execute(job.payload, controller.signal, log, onUsage, onEvent);
        controller.signal.throwIfAborted();
        job.libraryId = libraryId; job.status = "complete"; log("讲解已生成，可在书架中阅读。");
      }).catch(error => {
        job.status = controller.signal.aborted ? this.closing ? "interrupted" : "cancelled" : "failed";
        job.error = controller.signal.aborted ? this.closing ? "Agent 已退出，可重试继续。" : "任务已取消。" : redact(error instanceof Error ? error.message : String(error));
        job.failure = classifyFailure(job.error, controller.signal.aborted);
        log(job.error);
      }).finally(async () => {
        job.endedAt = new Date().toISOString();
        await this.persist().catch(() => {});
        this.active.delete(job.id); this.pump();
      });
      this.active.set(job.id, { controller, work });
    }
  }
  async enqueue(key: string, label: string, payload: QueuePayload, cachedId?: string, id = randomUUID()): Promise<BridgeJob> {
    if (!this.owner || this.closing) throw new Error("此连接不能创建任务");
    if (this.error) throw new Error(this.error);
    const pending = this.jobs.find(job => job.key === key && ["queued", "running"].includes(job.status));
    if (pending) { await this.writes; return { ...this.public(pending), reused: true }; }
    const completedAssistance = payload.assistance && this.jobs.find(job => job.key === key && job.status === "complete");
    if (completedAssistance) return { ...this.public(completedAssistance), reused: true };
    const saved = cachedId ?? this.jobs.find(job => job.key === key && job.status === "complete")?.libraryId;
    if (!saved && this.jobs.filter(job => job.status === "queued" || job.status === "running").length >= 100) throw new Error("队列已有 100 个待处理任务");
    const job: StoredJob = { id, key, label, payload, createdAt: new Date().toISOString(), attempts: 0,
      status: saved ? "complete" : "queued", logs: [saved ? "已找到本地已有解读。" : "已加入队列。"],
      ...(saved ? { libraryId: saved, reused: true, endedAt: new Date().toISOString() } : {}) };
    this.jobs.push(job);
    try { await this.persist(); } catch (error) { this.jobs = this.jobs.filter(item => item !== job); throw error; }
    this.pump(); return this.public(job);
  }
  async cancel(id: string): Promise<BridgeJob> {
    this.assertOwner(); const job = this.find(id);
    if (job.status === "queued") { job.status = "cancelled"; job.endedAt = new Date().toISOString(); job.logs.push("排队任务已取消。"); }
    else if (job.status === "running") { this.active.get(id)?.controller.abort(); job.logs.push("正在取消任务…"); }
    await this.persist(); return this.public(job);
  }
  async retry(id: string, from: "auto" | "review" = "auto"): Promise<BridgeJob> {
    this.assertOwner(); const job = this.find(id);
    if (!["failed", "cancelled", "interrupted"].includes(job.status)) throw new Error("只有失败、取消或中断的任务可以重试");
    if (this.jobs.some(other => other.id !== id && other.key === job.key && ["queued", "running"].includes(other.status))) throw new Error("相同任务已在队列中");
    if (this.jobs.filter(item => item.status === "queued" || item.status === "running").length >= 100) throw new Error("队列已有 100 个待处理任务");
    job.payload.resumeFrom = from; job.resumeFrom = from;
    job.status = "queued"; delete job.error; delete job.failure; delete job.endedAt; delete job.startedAt;
    job.logs.push("已重新排队；将复用已验证的阶段缓存。");
    await this.persist(); this.pump(); return this.public(job);
  }
  async prioritize(id: string): Promise<BridgeJob> {
    this.assertOwner(); const job = this.find(id);
    if (job.status !== "queued") throw new Error("只能调整排队任务的顺序");
    this.jobs = [job, ...this.jobs.filter(item => item !== job)]; await this.persist(); this.pump(); return this.public(job);
  }
  async configure(update: { paused?: boolean; concurrency?: number }): Promise<QueueState> {
    this.assertOwner();
    if (update.concurrency !== undefined && (!Number.isInteger(update.concurrency) || update.concurrency < 1 || update.concurrency > 8)) throw new Error("Concurrency must be 1–8");
    if (update.paused !== undefined) this.paused = update.paused;
    if (update.concurrency !== undefined) this.concurrency = update.concurrency;
    await this.persist(); this.pump(); return this.state();
  }
  private assertOwner(): void { if (!this.owner || this.closing) throw new Error("此连接只用于阅读"); }
  private find(id: string): StoredJob { const job = this.jobs.find(item => item.id === id); if (!job) throw new Error("任务不存在"); return job; }
  stopAccepting(): void { this.closing = true; }
  close(): Promise<void> {
    if (this.shutdown) return this.shutdown;
    this.closing = true;
    this.shutdown = (async () => {
      for (const task of this.active.values()) task.controller.abort();
      await Promise.all([...this.active.values()].map(task => task.work));
      await this.writes;
      await this.release?.();
    })();
    return this.shutdown;
  }
}
