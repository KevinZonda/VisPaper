#!/usr/bin/env node
import { parseArgs } from "node:util";
import { resolve, basename, extname, join } from "node:path";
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

const help = `VisPaper — 本地论文 → 有出处的交互式 HTML

  npm run vispaper -- explain paper.pdf [options]
  npm run vispaper -- doctor [--smoke] [--provider kimi|mcode|codex]
  npm run demo
  npm run vispaper -- demo --teaching
  npm run vispaper -- render output/paper/report.json [--out directory]
  npm run vispaper -- serve output/demo [--port 4173]
  npm run vispaper -- schemas [--out schemas]

explain options:
  --provider kimi|mcode|codex    默认 kimi；复用本机 CLI 登录
  --writer kimi|mcode|codex      讲解阶段使用另一 CLI（可选）
  --reviewer kimi|mcode|codex    增加模型审查，严重问题阻止导出（可选）
  --model NAME                 覆盖主 provider 的模型；默认使用该 CLI 配置
  --out DIRECTORY              默认 output/<文件名>
  --audience TEXT              读者的背景
  --minutes NUMBER             3–60 分钟，默认 12
  --language zh|en             默认 zh
  --timeout SECONDS            每次模型调用的超时，默认 600 秒
  --force                      忽略已验证的缓存，重新调用模型
  --config FILE                默认读取 .vispaper.json（可选）

输入支持本地 PDF、Markdown、TXT；扫描 PDF 需先做 OCR。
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
      out: { type: "string" },
      audience: { type: "string" },
      minutes: { type: "string" },
      language: { type: "string" },
      timeout: { type: "string" },
      config: { type: "string" },
      port: { type: "string" },
      force: { type: "boolean" },
      smoke: { type: "boolean" },
      teaching: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  const command = positionals[0];
  if (!command || flags.help || command === "help") {
    console.log(help);
    return;
  }
  const config = await loadConfig(
    resolve(flags.config ?? ".vispaper.json"),
    !!flags.config,
  );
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
    console.log(JSON.stringify(results, null, 2));
    if (results.some((result) => !result.installed || result.error))
      process.exitCode = 1;
    return;
  }
  if (command === "demo") {
    const output = resolve(
      flags.out ?? (flags.teaching ? "output/teaching-demo" : "output/demo"),
    );
    if (flags.teaching) await createDemo(output);
    else await createPaperExample(output);
    console.log(
      `${flags.teaching ? "Teaching fixture" : "The Override Gap · arXiv:2604.23750v3"}: ${join(output, "index.html")}`,
    );
    return;
  }
  if (command === "serve") {
    await serve(
      resolve(positionals[1] ?? "output/demo"),
      number(flags.port, 4173, 1, 65535),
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
    console.log(`Schemas: ${output}`);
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
    console.log(`HTML: ${join(output, "index.html")}`);
    return;
  }
  if (command !== "explain")
    throw new Error(`Unknown command: ${command}\n${help}`);
  if (!positionals[1])
    throw new Error("Provide a local .pdf, .md or .txt file");
  const input = resolve(positionals[1]);
  const output = resolve(
    flags.out ?? join("output", basename(input, extname(input))),
  );
  const language = flags.language ?? config.reader.language;
  if (language !== "zh" && language !== "en")
    throw new Error("language must be zh or en");
  const controller = new AbortController();
  const abort = (): void => controller.abort();
  process.once("SIGINT", abort);
  process.once("SIGTERM", abort);
  const log = (message: string): void => {
    console.log(`[${new Date().toLocaleTimeString()}] ${message}`);
  };
  const heartbeat = setInterval(
    () => log("Working… Ctrl+C to cancel; completed stages are cached."),
    20000,
  );
  heartbeat.unref();
  try {
    const writer = flags.writer ?? config.stages.writer,
      reviewer = flags.reviewer ?? config.stages.reviewer;
    await explainPaper({
      input,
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
    console.log(
      `\nHTML: ${join(output, "index.html")}\nEvidence & intermediate files: ${output}`,
    );
  } finally {
    clearInterval(heartbeat);
    process.removeListener("SIGINT", abort);
    process.removeListener("SIGTERM", abort);
  }
}
main().catch((error) => {
  console.error(
    `VisPaper: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
