#!/usr/bin/env node
import { parseArgs } from "node:util";
import { resolve, join } from "node:path";
import { mkdir, readFile, cp } from "node:fs/promises";
import {
  CliProvider,
  doctor,
  providerNames,
  type ProviderName,
} from "./providers.js";
import { loadConfig } from "./config.js";
import { explainPaper, saveJSON } from "./pipeline.js";
import { createDemo } from "./demo.js";
import { createPaperExample } from "./example.js";
import { renderReport } from "./render.js";
import { serve } from "./server.js";
import {
  analysisSchema,
  narrativeSchema,
  jsonSchema,
  type Report,
} from "./schema.js";
import { validateAnalysis, validateNarrative } from "./validation.js";
import { prepareInput, inputName } from "./input.js";
import { runProcess } from "./process.js";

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
  vispaper doctor [--smoke] [--provider kimi|mcode|codex]
  vispaper demo [--out directory]
  vispaper demo --teaching
  vispaper render output/paper/report.json [--out directory]
  vispaper serve output/demo [--port 4173]
  vispaper schemas [--out schemas]

explain options:
  --provider kimi|mcode|codex    默认 kimi；复用本机 CLI 登录
  --writer kimi|mcode|codex      讲解阶段使用另一 CLI（可选）
  --reviewer kimi|mcode|codex    增加模型审查，严重问题阻止导出（可选）
  --model NAME                 覆盖主 provider 的模型；默认使用该 CLI 配置
  --out, -o DIRECTORY          默认 output/<文件名>
  --audience TEXT              读者的背景
  --minutes NUMBER             3–60 分钟，默认 12
  --language zh|en             默认 zh
  --timeout SECONDS            每次模型调用的超时，默认 600 秒
  --force                      忽略已验证的缓存，重新调用模型
  --config FILE                默认读取 .vispaper.json（可选）
  --python PATH                指定安装了 PyMuPDF 的 Python
  --json                       输出机器可读的结果；进度写到 stderr
  --version, -V                显示版本
  --help, -h                   显示帮助

输入支持本地 PDF、Markdown、TXT，以及 PDF URL / arXiv 摘要链接。
doctor --smoke 会实际调用 AI；普通 doctor 只检查本机安装。
扫描 PDF 需先做 OCR。
HTML 内嵌脚本和页面图像，可离线打开。Ctrl+C 取消当前模型进程。
`;

async function main(): Promise<void> {
  const { values: flags, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      provider: { type: "string" },
      writer: { type: "string" },
      reviewer: { type: "string" },
      model: { type: "string" },
      out: { type: "string", short: "o" },
      audience: { type: "string" },
      minutes: { type: "string" },
      language: { type: "string" },
      timeout: { type: "string" },
      config: { type: "string" },
      python: { type: "string" },
      port: { type: "string" },
      force: { type: "boolean" },
      smoke: { type: "boolean" },
      teaching: { type: "boolean" },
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
  const config = await loadConfig(
    resolve(flags.config ?? ".vispaper.json"),
    !!flags.config,
  );
  if (flags.python) process.env.VISPAPER_PYTHON = flags.python;
  else if (config.python && !process.env.VISPAPER_PYTHON)
    process.env.VISPAPER_PYTHON = config.python;
  const name = (value: string): ProviderName => {
    if (!providerNames.includes(value as ProviderName))
      throw new Error(`Unknown provider ${value}. Choose kimi, mcode, codex.`);
    return value as ProviderName;
  };
  const selected = name(flags.provider ?? config.defaultProvider);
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
  const options = (provider: ProviderName) => ({
    ...config.providers[provider],
    ...(flags.timeout
      ? { timeoutMs: number(flags.timeout, 600, 1, 3600) * 1000 }
      : {}),
    ...(provider === selected && flags.model ? { model: flags.model } : {}),
  });
  if (command === "doctor") {
    const targets = flags.provider ? [selected] : [...providerNames];
    const results = await Promise.all(
      targets.map((provider) =>
        doctor(provider, !!flags.smoke, options(provider)),
      ),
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
      flags.out ?? (flags.teaching ? "output/teaching-demo" : "output/demo"),
    );
    if (flags.teaching) await createDemo(output);
    else await createPaperExample(output);
    print(
      `${flags.teaching ? "Teaching fixture" : "The Override Gap · arXiv:2604.23750v3"}: ${join(output, "index.html")}`,
      { output, html: join(output, "index.html") },
    );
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
    print(`Schemas: ${output}`, { output });
    return;
  }
  if (command === "render") {
    if (!positionals[1]) throw new Error("Provide a report.json path");
    const input = resolve(positionals[1]),
      origin = resolve(input, "..");
    const report = JSON.parse(await readFile(input, "utf8")) as Report;
    const analysis = analysisSchema.parse(report.analysis),
      narrative = narrativeSchema.parse(report.narrative);
    const errors = [
      ...validateAnalysis(analysis, report.source),
      ...validateNarrative(narrative, analysis, report.source),
    ];
    if (errors.length) throw new Error(errors.join("\n"));
    const output = resolve(flags.out ?? origin);
    await mkdir(output, { recursive: true });
    if (
      output !== origin &&
      report.source.pages.some(
        (page) => page.image && !page.image.startsWith("data:"),
      )
    )
      await cp(join(origin, "assets"), join(output, "assets"), {
        recursive: true,
      });
    await renderReport(report, output);
    print(`HTML: ${join(output, "index.html")}`, {
      output,
      html: join(output, "index.html"),
    });
    return;
  }
  if (command !== "explain")
    throw new Error(`Unknown command: ${command}\n${help}`);
  if (!positionals[1])
    throw new Error("Provide a local .pdf, .md, .txt file or a PDF URL");
  const source = positionals[1];
  const output = resolve(flags.out ?? join("output", inputName(source)));
  const language = flags.language ?? config.reader.language;
  if (language !== "zh" && language !== "en")
    throw new Error("language must be zh or en");
  const controller = new AbortController();
  const abort = (): void => controller.abort();
  process.once("SIGINT", abort);
  process.once("SIGTERM", abort);
  const log = (message: string): void => {
    console.error(`[${new Date().toLocaleTimeString()}] ${message}`);
  };
  const heartbeat = setInterval(
    () => log("Working… Ctrl+C to cancel; completed stages are cached."),
    20000,
  );
  heartbeat.unref();
  try {
    const prepared = await prepareInput(source, output, controller.signal);
    const writer = flags.writer ?? config.stages.writer,
      reviewer = flags.reviewer ?? config.stages.reviewer;
    await explainPaper({
      input: prepared.file,
      sourceUrl: prepared.url,
      output,
      provider: new CliProvider(selected, options(selected)),
      writer: writer
        ? new CliProvider(name(writer), options(name(writer)))
        : undefined,
      reviewer: reviewer
        ? new CliProvider(name(reviewer), options(name(reviewer)))
        : undefined,
      reader: {
        ...config.reader,
        language,
        audience: flags.audience ?? config.reader.audience,
        minutes: number(flags.minutes, config.reader.minutes, 3, 60),
      },
      force: flags.force,
      signal: controller.signal,
      log,
    });
    print(
      `\nHTML: ${join(output, "index.html")}\nEvidence & intermediate files: ${output}`,
      { output, html: join(output, "index.html") },
    );
  } finally {
    clearInterval(heartbeat);
    process.removeListener("SIGINT", abort);
    process.removeListener("SIGTERM", abort);
  }
}
main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(
    jsonOutput ? JSON.stringify({ error: message }) : `VisPaper: ${message}`,
  );
  process.exitCode =
    message === "Cancelled" || error?.name === "AbortError" ? 130 : 1;
});
