import type { RunEvent, RunFailure } from "./run-events.js";
import type { PiUsageSummary } from "./usage.js";
export const defaultViewerUrl = "https://papervis.kevinzonda.com/";
export interface BridgeConnection { endpoint: string; token: string; report?: string }
export interface BridgeJob {
  id: string;
  status: "queued" | "running" | "complete" | "failed" | "cancelled" | "interrupted";
  logs: string[];
  error?: string;
  reused?: boolean;
  label?: string;
  createdAt?: string;
  startedAt?: string;
  endedAt?: string;
  attempts?: number;
  position?: number;
  libraryId?: string;
  piUsage?: PiUsageSummary;
  checkpoints?: string[];
  events?: RunEvent[]; failure?: RunFailure; resumeFrom?: "auto" | "review";
}
export interface ReadingPosition { anchor: string; label?: string; blockIndex?: number; offset: number; progress: number }
export interface LibraryEntry {
  id: string; paperId: string; title: string; paperTitle: string; authors: string[]; concepts: string[];
  language: "zh" | "en"; audience: string; minutes: number; generatedAt: string; addedAt: string;
  lastReadAt?: string; position?: ReadingPosition; completed: boolean; opens: number;
}
export interface QueueState { paused: boolean; concurrency: number; running: number; waiting: number; error?: string }
export interface BridgeSession {
  protocol: 2;
  generate: boolean;
  reader: { audience: string; minutes: number; language: "zh" | "en" };
  pipeline: { excerpts: string; analysis: string; narrative: string; review: string | null };
  jobs: BridgeJob[];
  queue: QueueState;
  initialLibraryId?: string;
  service?: { version: string; startedAt: string; features: string[]; connections?: { stage: string; connection: string; runtime: string; model?: string }[] };
}
export function validateEndpoint(value: string): string {
  const url = new URL(value);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port ||
      url.username || url.password || url.pathname !== "/" || url.search || url.hash)
    throw new Error("桥接地址必须是 http://127.0.0.1:端口");
  return url.origin;
}
export function parseConnection(hash: string): BridgeConnection | undefined {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  if (!params.has("bridge")) return undefined;
  const token = params.get("token") ?? "";
  if (!/^[a-f0-9]{64}$/.test(token)) throw new Error("桥接令牌无效，请重新打开 CLI 给出的链接。");
  const report = params.get("report") ?? undefined;
  if (report && !/^[a-zA-Z0-9-]{1,80}$/.test(report)) throw new Error("讲解标识无效。");
  return { endpoint: validateEndpoint(params.get("bridge")!), token, report };
}
export function connectionUrl(viewer: string, connection: BridgeConnection): string {
  const url = new URL(viewer);
  url.hash = new URLSearchParams({ bridge: connection.endpoint, token: connection.token,
    ...(connection.report ? { report: connection.report } : {}) }).toString();
  return url.href;
}
