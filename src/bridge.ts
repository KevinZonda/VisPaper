import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, writeFile, rename, rm } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { Config } from "./config.js";
import { getProfile } from "./config.js";
import { createAIProvider } from "./provider-factory.js";
import { prepareInput, inputURL } from "./input.js";
import { explainPaper } from "./pipeline.js";
import { parseReport } from "./report.js";
import { createPortableReport } from "./portable.js";
import { connectionUrl, defaultViewerUrl, type BridgeJob } from "./bridge-protocol.js";
import { readingContextSchema, type ReadingContext } from "./background-schema.js";

const readerSchema = z.object({
  audience: z.string().trim().min(1).max(2000).optional(),
  minutes: z.number().int().min(3).max(60).optional(),
  language: z.enum(["zh", "en"]).optional(),
}).strict();
const urlJobSchema = readerSchema.extend({ readingContext: readingContextSchema.optional(), url: z.url().max(4096).refine(value => {
  const url = new URL(value);
  return url.protocol === "https:" && !url.username && !url.password;
}, "请输入 HTTPS PDF 或 arXiv 链接") });
type Reader = Config["reader"];
export interface BridgeTask {
  input: string; output: string; reader: Reader; signal: AbortSignal;
  log: (message: string) => void;
  readingContext?: ReadingContext;
}
export interface BridgeOptions {
  config: Config;
  output: string;
  port?: number;
  viewer?: string;
  report?: string;
  generate?: boolean;
  execute?: (task: BridgeTask) => Promise<void>;
  cacheIdentity?: string;
}
class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
async function body(request: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, "文件或请求超过大小上限");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
export async function executeBridgeTask(config: Config, task: BridgeTask): Promise<void> {
  const connection = (name: string) => {
    const profile = getProfile(config, name);
    return createAIProvider(profile, name);
  };
  const prepared = await prepareInput(task.input, task.output, task.signal);
  await explainPaper({
    input: prepared.file, sourceUrl: prepared.url, output: task.output,
    provider: connection(config.pipeline.analysis),
    excerpts: connection(config.pipeline.excerpts), writer: connection(config.pipeline.narrative),
    reviewer: config.pipeline.review === null ? undefined : connection(config.pipeline.review),
    reader: task.reader, format: "json", signal: task.signal, log: task.log, agent: config.agent,
    readingContext: task.readingContext,
  });
}
export async function startBridge(options: BridgeOptions) {
  const viewer = new URL(options.viewer ?? defaultViewerUrl);
  if (viewer.username || viewer.password || viewer.search || viewer.hash ||
    !(viewer.protocol === "https:" || (viewer.protocol === "http:" && ["localhost", "127.0.0.1"].includes(viewer.hostname))))
    throw new Error("Viewer URL must be HTTPS, or HTTP on localhost, without query or fragment");
  const token = randomBytes(32).toString("hex");
  const jobs = new Map<string, BridgeJob>();
  const reports = new Map<string, string>();
  let active: AbortController | undefined;
  let work: Promise<void> | undefined;
  let closing = false;
  let admitting = false;
  let endpoint = "";
  if (options.report) {
    const report = parseReport(JSON.parse(await readFile(options.report, "utf8")));
    reports.set("initial", JSON.stringify(await createPortableReport(report, dirname(options.report))));
  }
  const json = (response: ServerResponse, status: number, value: unknown): void => {
    response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
    response.end(JSON.stringify(value));
  };
  const server = createServer(async (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "no-referrer");
    try {
      if (request.headers.host !== new URL(endpoint).host) throw new HttpError(403, "Invalid host");
      const url = new URL(request.url ?? "/", endpoint);
      // The packaged frontend also works before a hosted deployment is updated.
      const assets: Record<string, [string, string]> = {
        "/viewer/": ["index.html", "text/html; charset=utf-8"],
        "/viewer/viewer.js": ["viewer.js", "text/javascript; charset=utf-8"],
        "/viewer/styles.css": ["styles.css", "text/css; charset=utf-8"],
        "/viewer/demo.json": ["demo.json", "application/json"],
      };
      const asset = assets[url.pathname];
      if (asset && ["GET", "HEAD"].includes(request.method ?? "")) {
        const base = new URL(import.meta.url.endsWith(".ts") ? "../dist/viewer/" : "./viewer/", import.meta.url);
        const data = await readFile(fileURLToPath(new URL(asset[0], base)));
        response.writeHead(200, { "Content-Type": asset[1], "Content-Length": data.length,
          "Content-Security-Policy": "frame-ancestors 'none'" });
        response.end(request.method === "HEAD" ? undefined : data);
        return;
      }
      const origin = request.headers.origin ?? (request.headers["sec-fetch-site"] === "same-origin" ? endpoint : undefined);
      if (origin !== viewer.origin && origin !== endpoint) throw new HttpError(403, "Origin is not allowed");
      response.setHeader("Access-Control-Allow-Origin", origin!);
      response.setHeader("Vary", "Origin");
      if (request.method === "OPTIONS") {
        response.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
        response.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
        response.setHeader("Access-Control-Allow-Private-Network", "true");
        response.writeHead(204); response.end(); return;
      }
      const supplied = Buffer.from(request.headers.authorization?.replace(/^Bearer /, "") ?? "");
      const expected = Buffer.from(token);
      if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) throw new HttpError(401, "Invalid bridge token");
      if (request.method === "GET" && url.pathname === "/v1/session") {
        json(response, 200, { protocol: 1, generate: !!options.generate, reader: options.config.reader,
          pipeline: options.config.pipeline, jobs: [...jobs.values()] }); return;
      }
      const match = /^\/v1\/(jobs|reports)\/([a-zA-Z0-9-]{1,80})$/.exec(url.pathname);
      if (match && request.method === "GET") {
        if (match[1] === "reports") {
          const report = reports.get(match[2]!);
          if (!report) throw new HttpError(404, "讲解尚未生成或不存在");
          response.writeHead(200, { "Content-Type": "application/json; charset=utf-8" }); response.end(report); return;
        }
        const job = jobs.get(match[2]!);
        if (!job) throw new HttpError(404, "任务不存在");
        json(response, 200, job); return;
      }
      if (match?.[1] === "jobs" && request.method === "DELETE") {
        const job = jobs.get(match[2]!);
        if (!job) throw new HttpError(404, "任务不存在");
        if (job.status === "running") active?.abort();
        json(response, 202, job); return;
      }
      if (url.pathname === "/v1/jobs" && request.method === "POST") {
        if (!options.generate) throw new HttpError(403, "此连接只用于阅读；请运行 vispaper bridge 来生成论文讲解");
        if (active || admitting || closing) throw new HttpError(409, "已有任务运行中，请完成或取消后重试");
        if (jobs.size >= 20) throw new HttpError(409, "本次会话已达到 20 个任务，请重启桥接服务");
        admitting = true;
        try {
          const id = randomUUID(), output = join(options.output, id);
          let input: string, reader: Reader, readingContext: ReadingContext | undefined, libraryFile: string | undefined;
          if (request.headers["content-type"]?.split(";")[0] === "application/pdf") {
            const raw = Object.fromEntries(url.searchParams);
            if (raw.minutes !== undefined) (raw as Record<string, unknown>).minutes = Number(raw.minutes);
            reader = { ...options.config.reader, ...readerSchema.parse(raw) };
            const pdf = await body(request, 60 * 1024 * 1024);
            if (!pdf.subarray(0, 1024).includes(Buffer.from("%PDF-"))) throw new HttpError(400, "请选择有效的 PDF 文件");
            await mkdir(output, { recursive: true });
            input = join(output, "upload.pdf");
            await writeFile(input, pdf);
          } else if (request.headers["content-type"]?.split(";")[0] === "application/json") {
            const data = urlJobSchema.parse(JSON.parse((await body(request, 16384)).toString("utf8")));
            const { url: inputUrl, readingContext: context, ...overrides } = data;
            input = inputUrl; reader = { ...options.config.reader, ...overrides };
            readingContext = context;
            if (context) {
              const key = createHash("sha256").update(JSON.stringify({ url: inputURL(input)!.href, reader, pipeline: options.config.pipeline, providers: options.config.providers, overrides: options.cacheIdentity })).digest("hex");
              libraryFile = join(options.output, ".library", `${key}.json`);
              try {
                const saved = parseReport(JSON.parse(await readFile(libraryFile, "utf8")), true);
                if (saved.version === 2) saved.readingContext = context;
                reports.set(id, JSON.stringify(saved));
                const job: BridgeJob = { id, status: "complete", reused: true, logs: ["已打开已有原论文解读"] };
                jobs.set(id, job); json(response, 200, job); return;
              } catch { /* Missing or invalid cached reports are generated again. */ }
            }
          } else throw new HttpError(415, "Use application/json or application/pdf");
          if (closing) throw new HttpError(503, "Bridge is shutting down");
          const controller = new AbortController(); active = controller;
          const job: BridgeJob = { id, status: "running", logs: ["任务已开始"] };
          jobs.set(id, job);
          const log = (message: string) => { job.logs.push(message.slice(0, 4000)); job.logs.splice(0, Math.max(0, job.logs.length - 100)); };
          work = Promise.resolve().then(async () => {
            await (options.execute ?? ((task) => executeBridgeTask(options.config, task)))({ input, output, reader, signal: controller.signal, log, readingContext });
            if (controller.signal.aborted) throw new Error("Cancelled");
            let text = await readFile(join(output, "report.portable.json"), "utf8");
            controller.signal.throwIfAborted();
            const report = parseReport(JSON.parse(text), true);
            if (readingContext && report.version === 2) { report.readingContext = readingContext; text = JSON.stringify(report); }
            if (libraryFile) {
              await mkdir(dirname(libraryFile), { recursive: true });
              const temp = `${libraryFile}.${id}.tmp`;
              try {
                controller.signal.throwIfAborted();
                await writeFile(temp, text);
                controller.signal.throwIfAborted();
                await rename(temp, libraryFile);
              } finally { await rm(temp, { force: true }); }
            }
            reports.set(id, text); job.status = "complete"; log("讲解已生成");
          }).catch(error => {
            job.status = controller.signal.aborted ? "cancelled" : "failed";
            job.error = error instanceof Error ? error.message : String(error);
            log(job.error);
          }).finally(() => { active = undefined; });
          json(response, 202, job); return;
        } finally { admitting = false; }
      }
      throw new HttpError(404, "Not found");
    } catch (error) {
      json(response, error instanceof HttpError ? error.status : error instanceof z.ZodError || error instanceof SyntaxError ? 400 : 500,
        { error: error instanceof Error ? error.message : String(error) });
    }
  });
  server.requestTimeout = 120000;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject); server.listen(options.port ?? 0, "127.0.0.1", resolve);
  });
  endpoint = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const connection = { endpoint, token, ...(options.report ? { report: "initial" } : {}) };
  return {
    endpoint, token,
    url: connectionUrl(viewer.href, connection),
    localUrl: connectionUrl(`${endpoint}/viewer/`, connection),
    async close() {
      closing = true; active?.abort();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      await work;
    },
  };
}
