import { inspectReport } from "./inspect.js";
import { resolve, join } from "node:path";
import { explainPaper } from "../../application/explain.js";
import { prepareInput, inputName } from "../../ingest/input.js";
import { loadReviewCandidate } from "../../agent/recheck.js";
import type { ReaderOptions } from "../../core/schema.js";
import { TerminalProgress } from "../progress.js";
import type { CliContext } from "../context.js";
import type { BridgeLauncher } from "../launch.js";

export async function generate(context: CliContext, command: "explain" | "review", input: string | undefined, launchBridge: BridgeLauncher): Promise<void> {
  const { flags, config, pipeline, number, connection, outputFormat, register, print, artifactText, artifacts } = context;
  if (!input)
    throw new Error(command === "review" ? "Provide a saved report.json or output directory" : "Provide a local .pdf, .md, .txt file or a PDF URL");
  if (command === "review" && pipeline.review === null)
    throw new Error("review requires a reviewer; --reviewer none cannot bypass review");
  const source = input;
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
    const inspection = flags["visual-check"] ? await inspectReport({ ...context, flags: { ...flags, out: join(output, "visual-check") } }, join(output, "report.json"), true) : undefined;
    progress.finish();
    print(
      `\n${artifactText(output)}\nEvidence & intermediate files: ${output}`,
      { ...artifacts(output), ...(inspection ? { visualCheck: inspection } : {}) },
    );
  } finally {
    progress.finish();
    clearInterval(heartbeat);
    process.removeListener("SIGINT", abort);
    process.removeListener("SIGTERM", abort);
  }
  if (flags.open) await launchBridge(join(output, "report.json"));
}
