import { mkdir, readFile, writeFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import type { Config } from "../agent/config.js";
import { createAIProvider } from "../agent/provider-factory.js";
import type { AIProvider } from "../agent/providers.js";
import { explainPaper } from "../application/explain.js";
import { createDemo } from "../fixtures/demo.js";
import { createComponentsDemo } from "../fixtures/components-demo.js";
import { createPaperExample } from "../fixtures/example.js";
import { extractSource } from "../ingest/source.js";
import { createPortableReport } from "../ingest/portable.js";
import { parseReport } from "../core/report.js";
import type { Report } from "../core/schema.js";
import { renderReport } from "../export/html.js";
import { runProcess, redact } from "../runtime/process.js";
import { packagePath, packageRoot } from "../runtime/paths.js";
import { check, humanReviewSchema, type CaseResult, type CorpusCase, type EvaluationResult } from "./schema.js";
import { digest, loadCorpus, selectCases, prepareCorpusCase, verifyInput } from "./corpus.js";
import { emptyMetrics, readRunMetrics, summarize, compareEvaluation } from "./metrics.js";
import { assessQuality, qualityCheck, humanCheck } from "./assess.js";
import { BrowserEvaluator } from "./browser.js";
import { writeEvaluation, readEvaluation } from "./report.js";

export interface EvaluationOptions {
  output: string; config: Config; suite?: string; cases?: string[]; cache?: string;
  live?: boolean; judge?: boolean; browser?: boolean; strict?: boolean; force?: boolean;
  artifacts?: string; baseline?: string; humanReview?: string; signal?: AbortSignal;
  log?: (message: string) => void;
  /** Inject providers for deterministic evaluator tests without an external model. */
  providers?: Record<string, AIProvider>;
}
export function failureCategory(error: unknown, stage: string): string {
  const message = error instanceof Error ? error.message : String(error);
  if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return "missing_artifact";
  if (/abort|cancelled/i.test(message)) return "cancelled";
  if (/SHA-256|pinned source/i.test(message)) return "input_integrity";
  if (/401|403|api.?key|credential|unauthori[sz]ed/i.test(message)) return "authentication";
  if (/429|rate.?limit/i.test(message)) return "rate_limit";
  if (/timed?\s*out|timeout/i.test(message)) return "timeout";
  if (/invalid_json_schema|Invalid schema|response_format/i.test(message)) return "schema";
  if (/budget|limit exhausted/i.test(message)) return "budget";
  if (/PDF extraction|OCR|text layer|Source text/i.test(message)) return "extraction";
  if (/Review requires correction/i.test(message)) return "review";
  return stage;
}
function resolveStatus(result: CaseResult, options: EvaluationOptions): void {
  const requested = [result.checks.integrity, result.checks.structure,
    ...(options.judge && result.expected === "report" ? [result.checks.semantic] : []),
    ...(options.browser && result.expected === "report" ? [result.checks.browser] : []),
    ...(options.humanReview && result.expected === "report" ? [result.checks.human] : [])];
  result.status = requested.some(value => value.status === "fail") || (result.failure && result.failure.category !== "missing_artifact") ? "fail"
    : requested.some(value => value.status === "not_run") ? "not_run" : "pass";
  const quality = result.expected === "report" ? Object.values(result.checks) : [result.checks.integrity, result.checks.structure];
  result.qualityStatus = quality.some(value => value.status === "fail") ? "fail"
    : quality.some(value => value.status === "not_run") ? "incomplete" : "pass";
  if (result.status === "fail" && !result.failure) {
    const failed = Object.entries(result.checks).find(([, value]) => value.status === "fail");
    if (failed) result.failure = { category: failed[0], stage: failed[0], message: failed[1].notes.join("\n").slice(0, 4000) };
  }
}
async function implementationHash(): Promise<string> {
  let directory = packagePath("src");
  try { await readdir(directory); } catch { directory = packagePath("dist"); }
  const files = (await readdir(directory, { recursive: true })).filter(file => /\.(?:tsx?|js|css)$/.test(file)).sort();
  const parts = await Promise.all(files.map(async file => `${file}:${digest(await readFile(join(directory, file)))}`));
  return digest(parts.join("\n"));
}
function newCase(item: CorpusCase, options: EvaluationOptions): CaseResult {
  return { id: item.id, title: item.title, kind: item.kind, tags: item.tags, expected: item.expected,
    status: "not_run", qualityStatus: "incomplete", mode: options.live ? "live" : options.artifacts ? "artifact" : "snapshot",
    sourceSha256: item.source.sha256, evaluationMs: 0, generationCompleted: false,
    checks: { integrity: check("not_run"), structure: check("not_run"), semantic: check("not_run", "Independent evaluation judge not requested."),
      browser: check("not_run", "Desktop/mobile browser checks not requested."), human: check("not_run", "Human reading review not supplied.") }, telemetry: emptyMetrics() };
}
export async function evaluateSuite(options: EvaluationOptions): Promise<EvaluationResult> {
  if (options.live && options.artifacts) throw new Error("Choose live generation or existing artifacts, not both");
  if ((options.judge || options.live) && options.config.pipeline.review === null) throw new Error("Evaluation with model calls requires a configured independent reviewer");
  const { corpus, sha256 } = await loadCorpus(options.suite);
  const cases = selectCases(corpus.cases, options.cases, !!options.live);
  const output = resolve(options.output), cache = resolve(options.cache ?? ".vispaper/eval-corpus");
  await mkdir(output, { recursive: true });
  const human = options.humanReview ? humanReviewSchema.parse(JSON.parse(await readFile(options.humanReview, "utf8"))).cases : [];
  if (new Set(human.map(item => item.id)).size !== human.length) throw new Error("Duplicate human-review case ID");
  const connection = (name: string) => options.providers?.[name] ?? createAIProvider(options.config.providers[name]!, name);
  const connections: EvaluationResult["connections"] = {};
  for (const [stage, name] of Object.entries(options.config.pipeline)) if (name) {
    const profile = options.config.providers[name]!;
    connections[stage] = { name, runtime: profile.runtime, ...(profile.runtime === "pi" ? { provider: profile.provider, model: profile.model } : { backend: profile.backend, model: profile.model }) };
  }
  let revision: string | null = null;
  try { const git = await runProcess("git", ["rev-parse", "HEAD"], { cwd: packageRoot, timeoutMs: 3000 }); if (!git.exitCode) revision = git.stdout.trim(); } catch { /* Installed packages need not contain Git metadata. */ }
  const version = JSON.parse(await readFile(packagePath("package.json"), "utf8")).version as string;
  let extractor: string | null = null, readerSha256: string | null = null;
  try { const python = await runProcess(process.env.VISPAPER_PYTHON ?? "python3", ["-c", "import importlib.metadata; print(importlib.metadata.version('PyMuPDF'))"], { timeoutMs: 5000 }); if (!python.exitCode) extractor = `PyMuPDF ${python.stdout.trim()}`; } catch { /* Text-only evaluation can still run. */ }
  try { readerSha256 = digest(await readFile(packagePath("dist/client.bundle.js"))); } catch { /* A source checkout can render with its fallback bundler. */ }
  const result: EvaluationResult = { version: 1, suite: corpus.id, suiteSha256: sha256, createdAt: new Date().toISOString(),
    environment: { version, revision, implementationSha256: await implementationHash(), readerSha256, extractor, node: process.version, platform: process.platform },
    requested: { live: !!options.live, judge: !!options.judge, browser: !!options.browser, strict: !!options.strict }, connections, cases: [], summary: summarize([]) };
  const browser = new BrowserEvaluator(`vispaper-quality-${randomUUID()}`, options.signal);
  const baseline = options.baseline ? await readEvaluation(options.baseline) : undefined;
  for (const item of cases) {
    options.signal?.throwIfAborted();
    const started = Date.now(), entry = newCase(item, options), directory = join(output, "cases", item.id);
    await mkdir(directory, { recursive: true });
    let stage = "integrity", artifactDirectory = directory;
    options.log?.(`eval ${item.id}: ${entry.mode}`);
    try {
      const input = options.live ? await prepareCorpusCase(item, cache, options.signal) : await verifyInput(item, cache);
      entry.checks.integrity = check("pass", `Pinned input SHA-256: ${item.source.sha256}`);
      stage = "structure";
      if (item.expected === "ocr_required") {
        let rejected = false;
        try { await extractSource(input, join(directory, "extraction"), options.signal); }
        catch (error) { if (/No usable text layer found/.test(String(error))) rejected = true; else throw error; }
        entry.checks.structure = rejected ? check("pass", "Image-only PDF rejected with the OCR-required explanation before any model call.") : check("fail", "Image-only PDF was accepted without a usable text layer.");
      } else {
        let raw: unknown;
        if (options.artifacts) {
          artifactDirectory = resolve(options.artifacts, item.id);
          let savedRun: any;
          try { savedRun = JSON.parse(await readFile(join(artifactDirectory, "run.json"), "utf8")); }
          catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
          if (savedRun?.agent?.runId && savedRun.status !== "complete")
            throw new Error(`Latest artifact run has not completed: ${savedRun.error ?? savedRun.status}; an older report must not be scored as this attempt's result`);
          raw = JSON.parse(await readFile(join(artifactDirectory, "report.json"), "utf8"));
          if (savedRun?.agent?.runId && savedRun.completed && (raw as Report).generatedAt !== savedRun.completed)
            throw new Error("Saved report timestamp differs from the completed run; artifact provenance is ambiguous");
        } else if (options.live) {
          stage = "generation";
          const bindings = options.config.pipeline;
          raw = await explainPaper({ input, output: directory, sourceUrl: item.source.url,
            reader: options.config.reader, agent: options.config.agent, signal: options.signal,
            force: options.force, format: "json", log: options.log,
            provider: connection(bindings.analysis), excerpts: connection(bindings.excerpts), writer: connection(bindings.narrative), reviewer: connection(bindings.review!) });
          entry.generationCompleted = true;
        } else if (item.snapshot === "components") raw = await createComponentsDemo(directory, "json");
        else if (item.snapshot === "override-gap") raw = await createPaperExample(directory, "json");
        else if (item.snapshot === "teaching") {
          const teaching = await createDemo(directory, "json");
          teaching.source = await extractSource(input, directory, options.signal); raw = teaching;
        } else throw Object.assign(new Error(`No saved artifact for ${item.id}. Use --artifacts, or --live to generate it.`), { code: "ENOENT" });
        stage = "structure";
        const report: Report = parseReport(raw);
        if (report.source.sha256 !== item.source.sha256) throw new Error("Report does not match the pinned source SHA-256");
        entry.checks.structure = check("pass", `${report.analysis.evidence.length} evidence passages and ${report.analysis.claims.length} claims validated against source; numeric/component constraints checked.`, "This does not establish semantic entailment or human readability.");
        const portable = await createPortableReport(report, artifactDirectory);
        const reportBytes = JSON.stringify(portable, null, 2);
        entry.reportFile = join(directory, "report.json");
        entry.reportSha256 = digest(reportBytes);
        await writeFile(entry.reportFile, reportBytes);
        stage = "render";
        const readerDirectory = join(directory, "reader"); await mkdir(readerDirectory, { recursive: true });
        await renderReport(portable, readerDirectory, "html");
        entry.htmlFile = join(readerDirectory, "index.html");
        entry.htmlSha256 = digest(await readFile(entry.htmlFile));
        if (options.judge) {
          stage = "semantic";
          try {
            entry.qualityReview = await assessQuality(portable, item, connection(options.config.pipeline.review!), join(directory, "judge"), options.config.agent, options.signal, options.log);
            entry.checks.semantic = qualityCheck(entry.qualityReview);
          } catch (error) { entry.checks.semantic = check("not_run", redact(String(error))); entry.failure = { category: failureCategory(error, stage), stage, message: redact(String(error)) }; }
          finally { entry.judgeTelemetry = await readRunMetrics(join(directory, "judge")); }
        }
        if (options.browser) {
          stage = "browser";
          try {
            entry.browser = await browser.inspect(entry.htmlFile, portable, join(directory, "screenshots"));
            const failed = entry.browser.viewports.flatMap(view => Object.entries(view.checks).filter(([, passed]) => !passed).map(([name]) => `${view.name}: ${name}`));
            entry.checks.browser = check(failed.length || entry.browser.errors.length ? "fail" : "pass", ...failed, ...entry.browser.errors,
              "Screenshots and automated checks cover two viewports; visual/readability judgment remains a separate human review.");
          } catch (error) { entry.checks.browser = check("fail", redact(String(error))); entry.failure ??= { category: "browser", stage, message: redact(String(error)) }; }
        }
        entry.checks.human = humanCheck(human.find(value => value.id === item.id), entry.reportSha256, entry.htmlSha256);
      }
    } catch (error) {
      const category = failureCategory(error, stage), message = redact(error instanceof Error ? error.message : String(error));
      if (category === "missing_artifact") entry.checks[stage === "integrity" ? "integrity" : "structure"] = check("not_run", message, "Prepare the pinned corpus and supply a saved report or request live generation.");
      else entry.checks[stage === "integrity" ? "integrity" : "structure"] = check(stage === "generation" ? "not_run" : "fail", message);
      entry.failure = { category, stage, message };
    } finally {
      try { entry.telemetry = entry.mode === "snapshot" ? emptyMetrics() : await readRunMetrics(artifactDirectory); }
      catch (error) { entry.checks.structure = check("fail", `Invalid run telemetry: ${redact(String(error))}`); entry.failure ??= { category: "telemetry", stage: "telemetry", message: redact(String(error)) }; }
      if (entry.mode === "artifact" && entry.telemetry.failure) {
        const failure = entry.telemetry.failure;
        entry.checks.structure = check("not_run", "The latest saved generation failed; an earlier report is not treated as its successful result.");
        entry.failure = { category: failureCategory(new Error(failure.message), "generation"), stage: failure.stage ?? "generation", message: failure.message };
      }
      resolveStatus(entry, options);
      entry.evaluationMs = Date.now() - started;
      result.cases.push(entry); result.summary = summarize(result.cases);
      if (baseline) result.comparison = compareEvaluation(result, baseline, resolve(options.baseline!));
      await writeEvaluation(result, output);
      options.log?.(`eval ${item.id}: requested=${entry.status}, quality=${entry.qualityStatus}`);
    }
  }
  return result;
}
