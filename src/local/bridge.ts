import { assistanceSelectionSchema, assistanceContext, type AssistanceResult, type AssistanceSelection } from "../core/reading-assistance.js";
import { assistReading } from "../agent/assist.js";
import { saveJSON } from "../runtime/files.js";
import { compareReports } from "../core/report-diff.js";
import type { RunEvent } from "../core/run-events.js";
import { loadReviewCandidate } from "../agent/recheck.js";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { packagePath } from "../runtime/paths.js";
import { z } from "zod";
import type { Config } from "../agent/config.js";
import { getProfile } from "../agent/config.js";
import { createAIProvider } from "../agent/provider-factory.js";
import { prepareInput, inputURL, inputName } from "../ingest/input.js";
import { explainPaper } from "../application/explain.js";
import { parseReport } from "../core/report.js";
import { connectionUrl, defaultViewerUrl } from "../core/bridge-protocol.js";
import { readingContextSchema, type ReadingContext } from "../core/background-schema.js";
import { LocalLibrary } from "./library.js";
import { TaskQueue } from "./task-queue.js";
import { ProviderLimiter } from "../agent/provider-limiter.js";
import { enrichPrerequisite } from "../agent/enrich.js";
import { prerequisiteConcept } from "../core/prerequisites.js";
import type { Background } from "../core/background-schema.js";
import type { Report } from "../core/schema.js";
import type { PiUsageSummary } from "../core/usage.js";
import { bridgeConfigHash, publishBridge, forgetBridge } from "./bridge-discovery.js";

const readerSchema = z.object({
  audience: z.string().trim().min(1).max(2000).optional(),
  minutes: z.number().int().min(3).max(60).optional(),
  language: z.enum(["zh", "en"]).optional(),
}).strict();
const urlJobSchema = readerSchema.extend({ readingContext: readingContextSchema.optional(), url: z.url().max(4096).refine(value => {
  const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password;
}, "请输入 HTTPS PDF 或 arXiv 链接") });
const queueUpdate = z.object({ paused: z.boolean().optional(), concurrency: z.number().int().min(1).max(8).optional() }).strict();
export interface BridgeTask {
  input: string; output: string; reader: Config["reader"]; signal: AbortSignal;
  log: (message: string) => void; readingContext?: ReadingContext;
  onUsage: (usage: PiUsageSummary) => void;
  onEvent?: (event: RunEvent) => void | Promise<void>; resumeFrom?: "auto" | "review";
}
export interface BridgeOptions {
  config: Config; output: string; port?: number; viewer?: string; report?: string; generate?: boolean;
  execute?: (task: BridgeTask) => Promise<void>; cacheIdentity?: string;
  assist?: (task: BridgeTask, report: Report, selection: AssistanceSelection) => Promise<AssistanceResult>;
  enrich?: (task: BridgeTask, report: Report, index: number) => Promise<Background>;
  stateDirectory?: string; concurrency?: number; libraryRoots?: string[];
}
class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
async function body(request: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of request) { size += chunk.length; if (size > limit) throw new HttpError(413, "文件或请求超过大小上限"); chunks.push(chunk); }
  return Buffer.concat(chunks);
}
export async function executeBridgeTask(config: Config, task: BridgeTask, limiter?: ProviderLimiter): Promise<void> {
  const connection = (name: string) => {
    const provider = createAIProvider(getProfile(config, name), name); return limiter ? limiter.wrap(provider) : provider;
  };
  const candidate = task.resumeFrom === "review" ? await loadReviewCandidate(task.output, { reader: task.reader, provider: config.pipeline.analysis }) : undefined;
  const prepared = candidate ? { file: task.input, url: undefined } : await prepareInput(task.input, task.output, task.signal);
  await explainPaper({ input: prepared.file, sourceUrl: prepared.url, output: task.output,
    provider: connection(config.pipeline.analysis), excerpts: connection(config.pipeline.excerpts), writer: connection(config.pipeline.narrative),
    reviewer: config.pipeline.review === null ? undefined : connection(config.pipeline.review), reader: task.reader,
    format: "json", signal: task.signal, log: task.log, onUsage: task.onUsage, agent: config.agent, readingContext: task.readingContext, onEvent: task.onEvent, resumeCandidate: candidate?.report });
}
export async function startBridge(options: BridgeOptions) {
  const viewer = new URL(options.viewer ?? defaultViewerUrl);
  if (viewer.username || viewer.password || viewer.search || viewer.hash ||
    !(viewer.protocol === "https:" || (viewer.protocol === "http:" && ["localhost", "127.0.0.1"].includes(viewer.hostname))))
    throw new Error("Viewer URL must be HTTPS, or HTTP on localhost, without query or fragment");
  const output = resolve(options.output), directory = resolve(options.stateDirectory ?? join(output, ".workspace"));
  await mkdir(output, { recursive: true });
  const library = new LocalLibrary(directory);
  const limiter = new ProviderLimiter(options.config.queue.providerConcurrency, options.concurrency ?? options.config.queue.concurrency);
  const queue = new TaskQueue(directory, async (payload, signal, log, onUsage, onEvent) => {
    await mkdir(payload.output, { recursive: true });
    const task: BridgeTask = { ...payload, signal, log, onUsage, onEvent };
    if (payload.assistance) {
      const selection = payload.assistance, report = await library.read(selection.libraryId);
      if (!payload.config.pipeline.review) throw new Error("阅读辅助需要配置事实审查连接。");
      const connection = (name: string) => limiter.wrap(createAIProvider(getProfile(payload.config, name), name));
      const result = options.assist ? await options.assist(task, report, selection) : await assistReading({
        report, selection, output: payload.output, writer: connection(payload.config.pipeline.narrative), reviewer: connection(payload.config.pipeline.review),
        signal, log, onUsage, onEvent, agent: payload.config.agent,
      });
      signal.throwIfAborted();
      const libraryId = result.report ? (await library.add(result.report)).id : selection.libraryId;
      await saveJSON(join(payload.output, "assistance.json"), { ...result, libraryId });
      return libraryId;
    }
    if (payload.prerequisite) {
      const { libraryId, index } = payload.prerequisite, report = await library.read(libraryId);
      signal.throwIfAborted();
      if (prerequisiteConcept(report, index)) return libraryId;
      const connection = (name: string) => limiter.wrap(createAIProvider(getProfile(payload.config, name), name));
      if (!options.enrich && !payload.config.pipeline.review) throw new Error("请先配置 review provider，补充解释需要事实审查。");
      const background = options.enrich ? await options.enrich(task, report, index) : await enrichPrerequisite({
        report, index, output: payload.output, signal, log, onUsage, onEvent, agent: payload.config.agent,
        planner: connection(payload.config.pipeline.analysis), writer: connection(payload.config.pipeline.narrative),
        reviewer: connection(payload.config.pipeline.review!),
      });
      signal.throwIfAborted(); await library.enrich(libraryId, background, index);
      return libraryId;
    }
    await (options.execute ? options.execute(task) : executeBridgeTask(payload.config, task, limiter));
    signal.throwIfAborted();
    const report = parseReport(JSON.parse(await readFile(join(payload.output, "report.portable.json"), "utf8")), true);
    return (await library.add(report)).id;
  });
  await queue.init(!!options.generate, options.concurrency, options.config.queue.concurrency);
  limiter.setDefault(queue.state().concurrency);
  let initialLibraryId: string | undefined;
  try {
    if (options.report) initialLibraryId = (await library.addFile(options.report)).id;
    for (const root of options.libraryRoots ?? []) await library.importDirectory(root);
  } catch (error) { await queue.close(); throw error; }
  const service = { version: (JSON.parse(await readFile(packagePath("package.json"), "utf8")) as {version: string}).version, startedAt: new Date().toISOString(), features: ["run-events", "checkpoints", "job-details", "reading-assistance", "versions"], connections: Object.entries(options.config.pipeline).flatMap(([stage, connection]) => { if (!connection) return []; const profile = getProfile(options.config, connection); return [{ stage, connection, runtime: profile.runtime, model: profile.model }]; }) };
  const token = randomBytes(32).toString("hex");
  let endpoint = "", closing = false, shutdown: Promise<void> | undefined, discoveryOwner: string | undefined;
  const json = (response: ServerResponse, status: number, value: unknown): void => {
    response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" }); response.end(JSON.stringify(value));
  };
  const server = createServer(async (request, response) => {
    response.setHeader("Cache-Control", "no-store"); response.setHeader("X-Content-Type-Options", "nosniff"); response.setHeader("Referrer-Policy", "no-referrer");
    try {
      if (request.headers.host !== new URL(endpoint).host) throw new HttpError(403, "Invalid host");
      const url = new URL(request.url ?? "/", endpoint);
      if (url.pathname === "/viewer/connection.json" && request.method === "GET") {
        // Only a fetch from this Agent's own page can bootstrap a connection.
        if (request.headers["sec-fetch-site"] !== "same-origin" || request.headers["sec-fetch-dest"] !== "empty" ||
          (request.headers.origin !== undefined && request.headers.origin !== endpoint)) throw new HttpError(403, "Same-origin viewer fetch required");
        if (closing) throw new HttpError(503, "Agent 正在关闭");
        response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
        json(response, 200, { endpoint, token, ...(options.report ? { report: "initial" } : {}) }); return;
      }
      const assets: Record<string, [string, string]> = {
        "/viewer/": ["index.html", "text/html; charset=utf-8"], "/viewer/viewer.js": ["viewer.js", "text/javascript; charset=utf-8"],
        "/viewer/styles.css": ["styles.css", "text/css; charset=utf-8"], "/viewer/demo.json": ["demo.json", "application/json"],
      };
      const asset = assets[url.pathname];
      if (asset && ["GET", "HEAD"].includes(request.method ?? "")) {
        const data = await readFile(packagePath("dist/viewer", asset[0]));
        response.writeHead(200, { "Content-Type": asset[1], "Content-Length": data.length, "Content-Security-Policy": "frame-ancestors 'none'" });
        response.end(request.method === "HEAD" ? undefined : data); return;
      }
      const origin = request.headers.origin ?? (request.headers["sec-fetch-site"] === "same-origin" ? endpoint : undefined);
      if (origin !== viewer.origin && origin !== endpoint) throw new HttpError(403, "Origin is not allowed");
      response.setHeader("Access-Control-Allow-Origin", origin!); response.setHeader("Vary", "Origin");
      if (request.method === "OPTIONS") {
        response.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
        response.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type"); response.setHeader("Access-Control-Allow-Private-Network", "true");
        response.writeHead(204); response.end(); return;
      }
      const supplied = Buffer.from(request.headers.authorization?.replace(/^Bearer /, "") ?? ""), expected = Buffer.from(token);
      if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) throw new HttpError(401, "Invalid bridge token");
      if (closing) throw new HttpError(503, "Agent 正在关闭");
      await queue.refresh();
      if (request.method === "GET" && url.pathname === "/v1/session") {
        json(response, 200, { protocol: 2, generate: !!options.generate, reader: options.config.reader,
          pipeline: options.config.pipeline, jobs: queue.list(), queue: queue.state(), initialLibraryId, service }); return;
      }
      if (request.method === "POST" && url.pathname === "/v1/service/stop") {
        if (!options.generate) throw new HttpError(403, "此连接不能停止 Agent");
        const data = z.object({ force: z.boolean().optional() }).strict().parse(JSON.parse((await body(request, 4096)).toString("utf8")));
        if (queue.state().running && !data.force) throw new HttpError(409, "仍有运行中的任务；完成后再停止，或显式使用 --force。");
        closing = true; queue.stopAccepting();
        json(response, 202, { stopping: true }); setImmediate(() => { void closeBridge().catch(console.error); }); return;
      }
      if (request.method === "GET" && url.pathname === "/v1/jobs") { json(response, 200, { jobs: queue.list(), queue: queue.state() }); return; }
      if (request.method === "GET" && url.pathname === "/v1/library") {
        json(response, 200, { entries: await library.list(url.searchParams.get("q") ?? "", url.searchParams.get("recent") === "1") }); return;
      }
      if (request.method === "POST" && url.pathname === "/v1/library") {
        const raw = JSON.parse((await body(request, 100 * 1024 * 1024)).toString("utf8"));
        let report;
        try { report = parseReport(raw, true); } catch (error) { throw new HttpError(400, error instanceof Error ? error.message : String(error)); }
        json(response, 200, await library.add(report)); return;
      }
      const versionRoute = /^\/v1\/library\/([a-f0-9]{64})\/(versions|diff)$/.exec(url.pathname);
      if (versionRoute && request.method === "GET") {
        const id = versionRoute[1]!;
        if (versionRoute[2] === "versions") json(response, 200, { versions: await library.versions(id) });
        else {
          const target = url.searchParams.get("book") ?? id;
          json(response, 200, compareReports(await library.readVersion(target, url.searchParams.get("revision") ?? undefined), await library.read(id)));
        }
        return;
      }
      const book = /^\/v1\/library\/([a-f0-9]{64})\/(report|reading)$/.exec(url.pathname);
      if (book?.[2] === "report" && request.method === "GET") { json(response, 200, await library.read(book[1]!)); return; }
      if (book?.[2] === "reading" && request.method === "POST") {
        json(response, 200, await library.reading(book[1]!, JSON.parse((await body(request, 4096)).toString("utf8")))); return;
      }
      if (url.pathname === "/v1/queue" && request.method === "POST") {
        if (!options.generate) throw new HttpError(403, "此连接只用于阅读");
        const state = await queue.configure(queueUpdate.parse(JSON.parse((await body(request, 4096)).toString("utf8"))));
        limiter.setDefault(state.concurrency); json(response, 200, state); return;
      }
      const action = /^\/v1\/jobs\/([a-zA-Z0-9-]{1,80})\/(retry|prioritize)$/.exec(url.pathname);
      if (action && request.method === "POST") {
        if (!options.generate) throw new HttpError(403, "此连接只用于阅读");
        if (!queue.get(action[1]!)) throw new HttpError(404, "任务不存在");
        const raw = await body(request, 4096);
        const data = z.object({ from: z.enum(["auto", "review"]).optional() }).strict().parse(raw.length ? JSON.parse(raw.toString("utf8")) : {});
        if (data.from === "review") {
          const payload = queue.payload(action[1]!)!;
          if (payload.prerequisite || payload.assistance || !payload.config.pipeline.review) throw new HttpError(400, "此任务不能从 review 恢复");
          await loadReviewCandidate(payload.output, { reader: payload.reader, provider: payload.config.pipeline.analysis });
        }
        json(response, 202, await (action[2] === "retry" ? queue.retry(action[1]!, data.from) : queue.prioritize(action[1]!))); return;
      }
      const answerRoute = /^\/v1\/jobs\/([a-f0-9-]{36})\/answer$/.exec(url.pathname);
      if (answerRoute && request.method === "GET") {
        const job = queue.get(answerRoute[1]!), payload = queue.payload(answerRoute[1]!);
        if (job?.status !== "complete" || !payload?.assistance) throw new HttpError(404, "补充回答尚未完成");
        json(response, 200, JSON.parse(await readFile(join(payload.output, "assistance.json"), "utf8"))); return;
      }
      const match = /^\/v1\/(jobs|reports)\/([a-zA-Z0-9-]{1,80})$/.exec(url.pathname);
      if (match && request.method === "GET") {
        if (match[1] === "reports") {
          const id = match[2] === "initial" ? initialLibraryId : queue.get(match[2]!)?.libraryId;
          if (!id) throw new HttpError(404, "讲解尚未生成或不存在");
          const report = await library.read(id), context = queue.payload(match[2]!)?.readingContext;
          if (context && report.version === 2) report.readingContext = context;
          json(response, 200, report); return;
        }
        const job = queue.get(match[2]!); if (!job) throw new HttpError(404, "任务不存在"); json(response, 200, job); return;
      }
      if (match?.[1] === "jobs" && request.method === "DELETE") {
        if (!options.generate) throw new HttpError(403, "此连接只用于阅读");
        if (!queue.get(match[2]!)) throw new HttpError(404, "任务不存在");
        json(response, 202, await queue.cancel(match[2]!)); return;
      }
      if (url.pathname === "/v1/jobs" && request.method === "POST") {
        if (!options.generate) throw new HttpError(403, "此连接只用于阅读；请运行 vispaper web 来生成论文讲解");
        const id = randomUUID(), jobOutput = join(output, id);
        let input: string, identity: string, label: string, readingContext: ReadingContext | undefined;
        let reader: Config["reader"];
        if (request.headers["content-type"]?.split(";")[0] === "application/pdf") {
          const raw = Object.fromEntries(url.searchParams); if (raw.minutes !== undefined) (raw as Record<string, unknown>).minutes = Number(raw.minutes);
          reader = { ...options.config.reader, ...readerSchema.parse(raw) };
          const pdf = await body(request, 60 * 1024 * 1024);
          if (!pdf.subarray(0, 1024).includes(Buffer.from("%PDF-"))) throw new HttpError(400, "请选择有效的 PDF 文件");
          identity = createHash("sha256").update(pdf).digest("hex"); label = `PDF · ${identity.slice(0, 8)}`;
          await mkdir(jobOutput, { recursive: true }); input = join(jobOutput, "upload.pdf"); await writeFile(input, pdf);
        } else if (request.headers["content-type"]?.split(";")[0] === "application/json") {
          const data = urlJobSchema.parse(JSON.parse((await body(request, 16384)).toString("utf8")));
          const { url: inputUrl, readingContext: context, ...overrides } = data;
          input = inputURL(inputUrl)!.href; identity = input; reader = { ...options.config.reader, ...overrides };
          readingContext = context; label = context ? `${context.conceptTerm} · 原论文解读` : inputName(input);
        } else throw new HttpError(415, "Use application/json or application/pdf");
        const key = createHash("sha256").update(JSON.stringify({ input: identity, reader, pipeline: options.config.pipeline,
          providers: options.config.providers, overrides: options.cacheIdentity })).digest("hex");
        let cachedId: string | undefined;
        if (readingContext) {
          const legacyKey = createHash("sha256").update(JSON.stringify({ url: input, reader, pipeline: options.config.pipeline,
            providers: options.config.providers, overrides: options.cacheIdentity })).digest("hex");
          try { cachedId = (await library.add(JSON.parse(await readFile(join(output, ".library", `${legacyKey}.json`), "utf8")))).id; }
          catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT" && !(error instanceof SyntaxError)) { /* Invalid legacy cache is not a completed task. */ } }
        }
        const job = await queue.enqueue(key, label, { input, output: jobOutput, reader, config: structuredClone(options.config), readingContext }, cachedId, id);
        if (job.id !== id || (job.reused && job.status === "complete")) await rm(jobOutput, { recursive: true, force: true });
        json(response, job.reused && job.status === "complete" ? 200 : 202, job); return;
      }
      if (url.pathname === "/v1/assistance" && request.method === "POST") {
        if (!options.generate) throw new HttpError(403, "请连接可生成内容的本机 Agent。");
        if (!options.config.pipeline.review) throw new HttpError(400, "阅读辅助需要先配置事实审查连接。");
        const selection = assistanceSelectionSchema.parse(JSON.parse((await body(request, 8192)).toString("utf8")));
        const report = await library.read(selection.libraryId);
        assistanceContext(report, selection);
        const id = randomUUID(), key = createHash("sha256").update(JSON.stringify({ operation: "assistance-v1", selection,
          source: report.source.sha256, generatedAt: report.generatedAt, analysis: report.analysis, narrative: report.narrative, pipeline: options.config.pipeline, providers: options.config.providers, overrides: options.cacheIdentity })).digest("hex");
        const job = await queue.enqueue(key, `${selection.action === "rewrite" ? "改写章节" : selection.action === "equation" ? "展开公式" : "阅读解释"} · ${selection.sectionId}`,
          { input: `library:${selection.libraryId}`, output: join(output, id), reader: report.reader, config: structuredClone(options.config), assistance: selection }, undefined, id);
        json(response, job.status === "complete" ? 200 : 202, job); return;
      }
      if (url.pathname === "/v1/prerequisites" && request.method === "POST") {
        if (!options.generate) throw new HttpError(403, "此连接只用于阅读；请连接可生成内容的本机 Agent。");
        const data = z.object({ libraryId: z.string().regex(/^[a-f0-9]{64}$/), index: z.number().int().min(0).max(7) }).strict()
          .parse(JSON.parse((await body(request, 4096)).toString("utf8")));
        const report = await library.read(data.libraryId), selected = report.analysis.prerequisites[data.index];
        if (!selected) throw new HttpError(400, "知识点不存在");
        const key = createHash("sha256").update(JSON.stringify({ operation: "prerequisite-v1", ...data,
          pipeline: options.config.pipeline, providers: options.config.providers, overrides: options.cacheIdentity })).digest("hex");
        const id = randomUUID(), cached = prerequisiteConcept(report, data.index) ? data.libraryId : undefined;
        const job = await queue.enqueue(key, `${selected.slice(0, 100)} · 补充解释`, { input: `library:${data.libraryId}`,
          output: join(output, id), reader: report.reader, config: structuredClone(options.config), prerequisite: data }, cached, id);
        json(response, job.reused && job.status === "complete" ? 200 : 202, job); return;
      }
      throw new HttpError(404, "Not found");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      json(response, error instanceof HttpError ? error.status : error instanceof z.ZodError || error instanceof SyntaxError ? 400
        : message === "Book not found" ? 404 : /只能|只有|相同任务|100 个/.test(message) ? 409 : 500, { error: message });
    }
  });
  function closeBridge(): Promise<void> {
      if (shutdown) return shutdown; closing = true; queue.stopAccepting();
      shutdown = (async () => {
        // Remove pairing data while this process still owns the queue lock.
        try { if (discoveryOwner) await forgetBridge(directory, discoveryOwner); }
        finally {
          try { await queue.close(); }
          finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
        }
      })();
      return shutdown;
  }
  server.requestTimeout = 120000;
  try { await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(options.port ?? 0, "127.0.0.1", resolve); }); }
  catch (error) { await queue.close(); throw error; }
  endpoint = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    if (options.generate) discoveryOwner = await publishBridge(directory, { endpoint, token, output,
      configHash: bridgeConfigHash(options.config), viewerOrigin: viewer.origin });
  } catch (error) { await queue.close(); await new Promise<void>(resolve => server.close(() => resolve())); throw error; }
  const connection = { endpoint, token, ...(options.report ? { report: "initial" } : {}) };
  queue.start();
  return { endpoint, token, url: connectionUrl(viewer.href, connection), localUrl: connectionUrl(`${endpoint}/viewer/`, connection),
    close: closeBridge };
}
