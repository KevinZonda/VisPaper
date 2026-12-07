#!/usr/bin/env node
import { parseArgs } from "node:util";
import { resolve, join } from "node:path";
import { mkdir, readFile, cp } from "node:fs/promises";
import { createAIProvider, diagnoseProvider } from "./provider-factory.js";
import { loadConfig, getProfile, resolvePipeline } from "./config.js";
import { explainPaper, saveJSON } from "./pipeline.js";
import { createDemo } from "./demo.js";
import { createComponentsDemo } from "./components-demo.js";
import { createPaperExample } from "./example.js";
import { renderReport, type OutputFormat } from "./render.js";
import { serve } from "./server.js";
import {
  analysisSchema,
  narrativeSchema,
  reportSchema,
  jsonSchema,
  type ReaderOptions,
} from "./schema.js";
import { prepareInput, inputName } from "./input.js";
import { runProcess } from "./process.js";
import { parseReport } from "./report.js";
import { startBridge, type BridgeOptions } from "./bridge.js";
import { startWeb } from "./web.js";
import { loadReviewCandidate } from "./recheck.js";
import { TerminalProgress } from "./progress.js";
import { LocalLibrary, defaultStateDirectory } from "./library.js";
import { createPortableReport } from "./portable.js";
import { stat } from "node:fs/promises";

const version = (
  JSON.parse(
    await readFile(new URL("../package.json", import.meta.url), "utf8"),
  ) as { version: string }
).version;
const jsonOutput = process.argv.includes("--json");
const print = (text: string, data: unknown): void =>
  console.log(jsonOutput ? JSON.stringify(data) : text);

const help = `VisPaper — 本地论文 → 有出处的交互式 HTML

  vispaper explain <paper.pdf | PDF_URL> [options]
  vispaper review <report.json | output-directory> [options]
  vispaper doctor [--smoke] [--provider NAME]
  vispaper config [--config FILE] [--json]
  vispaper demo [--out directory]
  vispaper demo --teaching
  vispaper demo --components
  vispaper render output/paper/report.json [--out directory]
  vispaper export output/paper/report.json [--out directory]
  vispaper view output/paper/report.json [--local]
  vispaper web [--port 0] [--no-open]
  vispaper bridge [--local] [--port 0] [--no-open]
  vispaper library [report.json | output-directory] [--json]
  vispaper serve output/demo [--port 4173]
  vispaper schemas [--out schemas]

explain options:
  --provider NAME              覆盖摘录、分析、讲解三阶段的连接
  --excerpts NAME              单独指定摘录阶段连接
  --analysis NAME              单独指定分析阶段连接
  --writer NAME                单独指定讲解阶段连接
  --reviewer NAME|none         指定审查连接；none 关闭审查
  --model NAME                 覆盖生成阶段模型；审查沿用其连接配置
  --out, -o DIRECTORY          默认 output/<文件名>
  --audience TEXT              读者的背景
  --minutes NUMBER             3–60 分钟，默认 12
  --language zh|en             默认 zh
  --timeout SECONDS            每次模型调用的超时，默认 600 秒
  --force                      忽略已验证的缓存，重新调用模型
  --config FILE                默认读取 .vispaper.json（可选）
  --format both|json|html       默认 both；json 生成便携 JSON，跳过 HTML
  --python PATH                指定安装了 PyMuPDF 的 Python
  --open                       完成后打开 Viewer 并自动导入结果
  --viewer URL                 Viewer 地址，默认 https://papervis.kevinzonda.com/
  --local                      使用 CLI 自带的新版 Viewer
  --no-open                    web/bridge/view 只打印连接链接，不启动浏览器
  --state-dir DIRECTORY        本地书架、阅读历史和队列的保存目录
  --library DIRECTORY          桥接启动时加入此目录中的报告，可重复指定
  --concurrency NUMBER         同时运行的论文任务数，1–8，默认 2
  --json                       输出机器可读的结果；进度写到 stderr
  --version, -V                显示版本
  --help, -h                   显示帮助

输入支持本地 PDF、Markdown、TXT，以及 PDF URL / arXiv 摘要链接。
doctor --smoke 会实际调用 AI；普通 doctor 只检查本机安装。
Pi 嵌入式循环：--config vispaper.pi.example.json；模型凭证通过 apiKeyEnv 或 apiKeyFile 指定。
Pi 用量在 stderr 显示输入、输出与缓存读取比例，按每次模型请求结束刷新。
agent.mode=auto 时，选用 Pi 连接会启用审查修正循环；CLI 连接保留阶段模式。
扫描 PDF 需先做 OCR。
HTML 内嵌脚本和页面图像，可离线打开。Ctrl+C 取消当前模型进程。
export 将已有讲解导出为 report.portable.json，可直接拖入静态 Viewer。
web 启动本地工作区并自动打开浏览器，可查询书架、阅读记录和创建任务。
review 只复审已有候选；要求启用 reviewer，通过后导出，原始审查与门槛判断分别保留。
`;

async function main(): Promise<void> {
  const { values: flags, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      provider: { type: "string" },
      excerpts: { type: "string" },
      analysis: { type: "string" },
      writer: { type: "string" },
      reviewer: { type: "string" },
      model: { type: "string" },
      out: { type: "string", short: "o" },
      audience: { type: "string" },
      minutes: { type: "string" },
      language: { type: "string" },
      timeout: { type: "string" },
      config: { type: "string" },
      format: { type: "string" },
      python: { type: "string" },
      port: { type: "string" },
      open: { type: "boolean" },
      viewer: { type: "string" },
      local: { type: "boolean" },
      "no-open": { type: "boolean" },
      "state-dir": { type: "string" },
      library: { type: "string", multiple: true },
      concurrency: { type: "string" },
      force: { type: "boolean" },
      smoke: { type: "boolean" },
      teaching: { type: "boolean" },
      components: { type: "boolean" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "V" },
      json: { type: "boolean" },
    },
  });
  const command = positionals[0];
  if (flags.version || command === "version") {
    print(`vispaper ${version}`, { version });
    return;
  }
  if (!command || flags.help || command === "help") {
    console.log(help);
    return;
  }
  if (positionals.length > 2)
    throw new Error("Too many arguments. Run vispaper --help.");
  const format = flags.format ?? "both";
  if (!["both", "json", "html"].includes(format))
    throw new Error("format must be both, json or html");
  const outputFormat = format as OutputFormat;
  const artifacts = (output: string, selectedFormat = outputFormat) => ({
    output,
    ...(selectedFormat !== "json" ? { html: join(output, "index.html") } : {}),
    ...(selectedFormat !== "html"
      ? { portable: join(output, "report.portable.json") }
      : {}),
  });
  const artifactText = (output: string, selectedFormat = outputFormat) =>
    [
      selectedFormat !== "json" ? `HTML: ${join(output, "index.html")}` : "",
      selectedFormat !== "html"
        ? `Viewer JSON: ${join(output, "report.portable.json")}`
        : "",
    ]
      .filter(Boolean)
      .join("\n");
  const config = await loadConfig(
    resolve(flags.config ?? ".vispaper.json"),
    !!flags.config,
  );
  if (flags.python) process.env.VISPAPER_PYTHON = flags.python;
  else if (config.python && !process.env.VISPAPER_PYTHON)
    process.env.VISPAPER_PYTHON = config.python;
  const pipeline = resolvePipeline(config, {
    provider: flags.provider,
    excerpts: flags.excerpts,
    analysis: flags.analysis,
    writer: flags.writer,
    reviewer: flags.reviewer,
  });
  if (command === "config") {
    const resolved = { ...config, pipeline };
    print(JSON.stringify(resolved, null, 2), resolved);
    return;
  }
  const number = (
    value: string | undefined,
    fallback: number,
    min: number,
    max: number,
  ): number => {
    const parsed = value === undefined ? fallback : Number(value);
    if (!Number.isInteger(parsed) || parsed < min || parsed > max)
      throw new Error(`Expected integer ${min}–${max}, got ${value}`);
    return parsed;
  };
  const options = (name: string, generation = true) => ({
    ...getProfile(config, name),
    ...(flags.timeout
      ? { timeoutMs: number(flags.timeout, 600, 1, 3600) * 1000 }
      : {}),
    ...(generation && flags.model ? { model: flags.model } : {}),
  });
  const connection = (name: string, generation = true) => createAIProvider(options(name, generation), name);
  const stateDirectory = resolve(flags["state-dir"] ?? process.env.VISPAPER_STATE_DIR ?? defaultStateDirectory);
  const library = new LocalLibrary(stateDirectory);
  const register = async (output: string): Promise<void> => {
    try { await library.addFile(join(output, "report.json")); }
    catch (error) { console.error(`讲解已保存，但未加入书架：${String(error)}`); }
  };
  if (command === "library") {
    if (positionals[1]) {
      const path = resolve(positionals[1]);
      const result = (await stat(path)).isDirectory() ? await library.importDirectory(path) : await library.addFile(path);
      print(JSON.stringify(result, null, 2), result);
    } else {
      const entries = await library.list();
      print(entries.map(entry => `${entry.title} · ${entry.language} · ${entry.completed ? "已读" : entry.lastReadAt ? "阅读中" : "未读"}`).join("\n") || "本地书架为空。", entries);
    }
    return;
  }
  const launchBridge = async (report?: string, generate = false): Promise<void> => {
    const language = flags.language ?? config.reader.language;
    if (language !== "zh" && language !== "en") throw new Error("language must be zh or en");
    const profiles = { ...config.providers };
    for (const name of new Set([pipeline.excerpts, pipeline.analysis, pipeline.narrative])) profiles[name] = options(name);
    const bridgePipeline = { ...pipeline };
    if (pipeline.review !== null) {
      if (flags.model && [pipeline.excerpts, pipeline.analysis, pipeline.narrative].includes(pipeline.review)) {
        const alias = `${pipeline.review}_bridge_review`;
        profiles[alias] = options(pipeline.review, false); bridgePipeline.review = alias;
      } else profiles[pipeline.review] = options(pipeline.review, false);
    }
    const bridgeOptions: BridgeOptions = {
      config: { ...config, providers: profiles, pipeline: bridgePipeline, reader: { ...config.reader, language,
        audience: flags.audience ?? config.reader.audience,
        minutes: number(flags.minutes, config.reader.minutes, 3, 60) } },
      output: resolve(flags.out ?? "output/bridge"),
      stateDirectory, libraryRoots: flags.library?.map(path => resolve(path)),
      concurrency: flags.concurrency ? number(flags.concurrency, 2, 1, 8) : undefined,
      port: number(flags.port, 0, 0, 65535), viewer: flags.viewer, report, generate,
      cacheIdentity: JSON.stringify({ excerpts: options(pipeline.excerpts), analysis: options(pipeline.analysis),
        narrative: options(pipeline.narrative), review: pipeline.review === null ? null : options(pipeline.review, false) }),
    };
    const bridge = command === "web" ? await startWeb(bridgeOptions, !!flags.out) : { ...await startBridge(bridgeOptions), reused: false };
    let hostedReady = false;
    const preferLocal = flags.local || (command === "web" && !flags.viewer);
    if (!preferLocal) {
      try {
        const response = await fetch(new URL(bridge.url).origin + new URL(bridge.url).pathname,
          { signal: AbortSignal.timeout(3000), redirect: "error" });
        hostedReady = response.ok && (await response.text()).includes('<meta name="vispaper-bridge" content="2">');
      } catch { /* The packaged viewer remains available without network access. */ }
      if (!hostedReady) console.error("线上 Viewer 尚未更新或无法访问，已使用 CLI 自带的本机 Viewer。");
    }
    const url = hostedReady ? bridge.url : bridge.localUrl;
    print(`Viewer: ${url}\n${hostedReady ? `本机 Viewer: ${bridge.localUrl}\n` : ""}${bridge.reused ? "已打开现有工作区；后台实例继续运行。" : `${command === "web" ? "本地工作区" : "桥接"}已启动；保持终端运行，Ctrl+C 断开连接。`}`,
      { url, localUrl: bridge.localUrl, hostedUrl: bridge.url, endpoint: bridge.endpoint, generate, reused: bridge.reused });
    const close = (): void => {
      process.removeListener("SIGINT", close); process.removeListener("SIGTERM", close);
      void bridge.close().catch(error => { console.error(String(error)); process.exitCode = 1; });
    };
    if (!bridge.reused) { process.once("SIGINT", close); process.once("SIGTERM", close); }
    if (!flags["no-open"]) {
      try {
        const command = process.platform === "darwin" ? "/usr/bin/open" : process.platform === "win32" ? "rundll32.exe" : "xdg-open";
        const args = process.platform === "win32" ? ["url.dll,FileProtocolHandler", url] : [url];
        const opened = await runProcess(command, args, { timeoutMs: 10000 });
        if (opened.exitCode !== 0) console.error("无法自动打开浏览器，请打开上面的 Viewer 链接。");
      } catch { console.error("无法自动打开浏览器，请打开上面的 Viewer 链接。"); }
    }
  };
  if (command === "view" || command === "bridge" || command === "web") {
    if (command === "view" && !positionals[1]) throw new Error("Provide a report.json or report.portable.json path");
    await launchBridge(positionals[1] ? resolve(positionals[1]) : undefined, command !== "view");
    return;
  }
  if (command === "doctor") {
    const targets = flags.provider
      ? [flags.provider]
      : [
          ...new Set(
            Object.values(pipeline).filter(
              (name): name is string => name !== null,
            ),
          ),
        ];
    const results = await Promise.all(
      targets.map(name => diagnoseProvider(options(name), name, !!flags.smoke)),
    );
    const python = process.env.VISPAPER_PYTHON ?? "python3";
    let pdf: {
      python: string;
      available: boolean;
      version?: string;
      error?: string;
    };
    try {
      const result = await runProcess(
        python,
        ["-c", "import pymupdf; print(pymupdf.VersionBind)"],
        { timeoutMs: 10000 },
      );
      pdf =
        result.exitCode === 0
          ? { python, available: true, version: result.stdout.trim() }
          : {
              python,
              available: false,
              error: "Install PyMuPDF: python3 -m pip install pymupdf",
            };
    } catch (error) {
      pdf = {
        python,
        available: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
    const result = { version, node: process.version, pdf, providers: results };
    console.log(JSON.stringify(result, null, jsonOutput ? undefined : 2));
    if (
      !pdf.available ||
      results.some((result) => !result.installed || result.error)
    )
      process.exitCode = 1;
    return;
  }
  if (command === "demo") {
    const output = resolve(
      flags.out ?? (flags.components ? "output/components-demo" : flags.teaching ? "output/teaching-demo" : "output/demo"),
    );
    if (flags.components) await createComponentsDemo(output, outputFormat);
    else if (flags.teaching) await createDemo(output, outputFormat);
    else await createPaperExample(output, outputFormat);
    await register(output);
    print(
      `${flags.components ? "Component showcase · fictional teaching data" : flags.teaching ? "Teaching fixture" : "The Override Gap · arXiv:2604.23750v3"}\n${artifactText(output)}`,
      artifacts(output),
    );
    if (flags.open) await launchBridge(join(output, "report.json"));
    return;
  }
  if (command === "serve") {
    await serve(
      resolve(positionals[1] ?? "output/demo"),
      number(flags.port, 4173, 0, 65535),
      !!flags.json,
    );
    return;
  }
  if (command === "schemas") {
    const output = resolve(flags.out ?? "schemas");
    await mkdir(output, { recursive: true });
    await saveJSON(
      join(output, "analysis.schema.json"),
      jsonSchema(analysisSchema),
    );
    await saveJSON(
      join(output, "narrative.schema.json"),
      jsonSchema(narrativeSchema),
    );
    await saveJSON(
      join(output, "report.schema.json"),
      jsonSchema(reportSchema),
    );
    print(`Schemas: ${output}`, { output });
    return;
  }
  if (command === "render" || command === "export") {
    if (!positionals[1]) throw new Error("Provide a report.json path");
    const input = resolve(positionals[1]),
      origin = resolve(input, "..");
    const report = parseReport(JSON.parse(await readFile(input, "utf8")));
    const output = resolve(flags.out ?? origin);
    await mkdir(output, { recursive: true });
    if (
      command === "render" &&
      output !== origin &&
      report.source.pages.some(
        (page) => page.image && !page.image.startsWith("data:"),
      )
    )
      await cp(join(origin, "assets"), join(output, "assets"), {
        recursive: true,
      });
    const selectedFormat = command === "export" ? "json" : outputFormat;
    await renderReport(report, output, selectedFormat, origin);
    try { await library.add(await createPortableReport(report, origin)); }
    catch (error) { console.error(`讲解已保存，但未加入书架：${String(error)}`); }
    print(
      artifactText(output, selectedFormat),
      artifacts(output, selectedFormat),
    );
    if (flags.open) await launchBridge(input);
    return;
  }
  if (command !== "explain" && command !== "review")
    throw new Error(`Unknown command: ${command}\n${help}`);
  if (!positionals[1])
    throw new Error(command === "review" ? "Provide a saved report.json or output directory" : "Provide a local .pdf, .md, .txt file or a PDF URL");
  if (command === "review" && pipeline.review === null)
    throw new Error("review requires a reviewer; --reviewer none cannot bypass review");
  const source = positionals[1];
  const language = flags.language ?? config.reader.language;
  if (language !== "zh" && language !== "en")
    throw new Error("language must be zh or en");
  const reader: ReaderOptions = { ...config.reader, language,
    audience: flags.audience ?? config.reader.audience,
    minutes: number(flags.minutes, config.reader.minutes, 3, 60) };
  const candidate = command === "review" ? await loadReviewCandidate(source, { reader, provider: pipeline.analysis }) : undefined;
  const output = resolve(flags.out ?? candidate?.directory ?? join("output", inputName(source)));
  const controller = new AbortController();
  const abort = (): void => controller.abort();
  process.once("SIGINT", abort);
  process.once("SIGTERM", abort);
  const progress = new TerminalProgress();
  const log = (message: string): void => {
    progress.log(`[${new Date().toLocaleTimeString()}] ${message}`);
  };
  const heartbeat = setInterval(
    () => log("Working… Ctrl+C to cancel; completed stages are cached."),
    20000,
  );
  heartbeat.unref();
  try {
    const prepared = candidate ? { file: resolve(source), url: undefined } : await prepareInput(source, output, controller.signal);
    await explainPaper({
      input: prepared.file,
      sourceUrl: prepared.url,
      output,
      excerpts: connection(pipeline.excerpts),
      provider: connection(pipeline.analysis),
      writer: connection(pipeline.narrative),
      reviewer:
        pipeline.review === null
          ? undefined
          : connection(pipeline.review, false),
      reader: candidate?.report.reader ?? reader,
      resumeCandidate: candidate?.report,
      agent: config.agent,
      force: flags.force,
      format: outputFormat,
      signal: controller.signal,
      log,
      onUsage: usage => progress.usage(usage),
    });
    await register(output);
    progress.finish();
    print(
      `\n${artifactText(output)}\nEvidence & intermediate files: ${output}`,
      artifacts(output),
    );
  } finally {
    progress.finish();
    clearInterval(heartbeat);
    process.removeListener("SIGINT", abort);
    process.removeListener("SIGTERM", abort);
  }
  if (flags.open) await launchBridge(join(output, "report.json"));
}
main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(
    jsonOutput ? JSON.stringify({ error: message }) : `VisPaper: ${message}`,
  );
  process.exitCode =
    message === "Cancelled" || error?.name === "AbortError" ? 130 : 1;
});
