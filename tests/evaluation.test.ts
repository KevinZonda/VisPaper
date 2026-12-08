import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { evaluateSuite } from "../src/evaluation/runner.js";
import { loadCorpus, selectCases, verifyInput, prepareCorpusCase } from "../src/evaluation/corpus.js";
import { readRunMetrics, compareEvaluation, summarize } from "../src/evaluation/metrics.js";
import { humanCheck, validateQualityReview } from "../src/evaluation/assess.js";
import { criteria, type QualityReview } from "../src/evaluation/schema.js";
import { normalizeConfig } from "../src/agent/config.js";
import { createDemo } from "../src/fixtures/demo.js";
import { toBlockNarrative } from "../src/core/content.js";
import type { AIProvider } from "../src/agent/providers.js";
import { PiUsageMeter } from "../src/core/usage.js";
import { runProcess } from "../src/runtime/process.js";

async function fixture(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "vispaper-evaluation-"));
  try { await run(root); } finally { await rm(root, { recursive: true, force: true }); }
}
test("fixed corpus pins every local input, separates real papers from fixtures, and rejects drift", async () => fixture(async root => {
  const { corpus } = await loadCorpus();
  assert.equal(corpus.cases.length, 8);
  assert.equal(corpus.cases.filter(item => item.kind === "paper").length, 4);
  assert.equal(selectCases(corpus.cases, undefined).length, 5);
  assert.throws(() => selectCases(corpus.cases, ["unknown"]), /Unknown evaluation/);
  for (const item of corpus.cases.filter(item => item.source.path)) await verifyInput(item, root);
  const paper = corpus.cases.find(item => item.id === "ppo-v2")!;
  await mkdir(join(root, paper.id)); await writeFile(join(root, paper.id, "paper.pdf"), "incorrect version");
  await assert.rejects(prepareCorpusCase(paper, root), /SHA-256 mismatch/);
}));

test("offline evaluation validates artifacts and expected OCR rejection without claiming semantic quality or zero generation cost", async () => fixture(async root => {
  const result = await evaluateSuite({ output: root, config: normalizeConfig([]), cases: ["teaching-text", "components", "image-only"] });
  assert.equal(result.summary.passed, 3); assert.equal(result.summary.failed, 0);
  assert.equal(result.summary.qualityIncomplete, 2);
  assert.deepEqual(result.summary.generation, { passed: 0, total: 0, rate: null });
  assert.equal(result.summary.usage.inputTokens, null); assert.equal(result.summary.medianGenerationMs, null);
  assert.deepEqual(result.summary.expectedRejections, { passed: 1, total: 1, rate: 1 });
  assert.equal(result.cases[0]!.checks.semantic.status, "not_run");
  assert.equal(result.cases[0]!.checks.human.status, "not_run");
  assert.equal(result.cases[2]!.qualityStatus, "pass");
  const unknownUsage = structuredClone(result.cases[0]!);
  const meter = new PiUsageMeter(); meter.add({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cacheReadReported: false });
  unknownUsage.telemetry.usage = meter.snapshot();
  assert.equal(summarize([unknownUsage]).usage.inputTokens, null);
  assert.equal(summarize([unknownUsage]).usage.partial, true);
  const html = await readFile(join(root, "index.html"), "utf8");
  assert.ok(html.includes("截图与交互检查不能代替人工视觉判断"));
  assert.ok(html.includes("未记录"));
  const template = JSON.parse(await readFile(join(root, "human-review.template.json"), "utf8"));
  assert.equal(template.cases.length, 2); assert.equal(template.cases[0].desktop, "not_run");
  const artifact = JSON.parse(await readFile(join(root, "cases/teaching-text/report.json"), "utf8"));
  artifact.analysis.evidence[0].quote = "A fabricated quotation that never occurs in this source.";
  await writeFile(join(root, "cases/teaching-text/report.json"), JSON.stringify(artifact));
  const rejected = await evaluateSuite({ output: join(root, "rejected"), config: normalizeConfig([]),
    cases: ["teaching-text"], artifacts: join(root, "cases") });
  assert.equal(rejected.summary.failed, 1); assert.equal(rejected.cases[0]!.checks.structure.status, "fail");
  const numeric = JSON.parse(await readFile(join(root, "cases/components/report.json"), "utf8"));
  numeric.narrative.sections.find((section: any) => section.kind === "results").blocks.find((block: any) => block.kind === "table").rows[0].cells[0].value = 999;
  await writeFile(join(root, "cases/components/report.json"), JSON.stringify(numeric));
  const numericRejected = await evaluateSuite({ output: join(root, "numeric-rejected"), config: normalizeConfig([]),
    cases: ["components"], artifacts: join(root, "cases") });
  assert.equal(numericRejected.cases[0]!.checks.structure.status, "fail");
  await writeFile(join(root, "cases/teaching-text/run.json"), JSON.stringify({ status: "failed", error: "Agent token budget exhausted",
    agent: { runId: "failed-later-attempt", elapsedMs: 1000, revisions: 0, unmeteredCalls: 0 } }));
  const failedAttempt = await evaluateSuite({ output: join(root, "failed-attempt"), config: normalizeConfig([]),
    cases: ["teaching-text"], artifacts: join(root, "cases") });
  assert.equal(failedAttempt.cases[0]!.status, "fail");
  assert.equal(failedAttempt.cases[0]!.checks.structure.status, "not_run");
  assert.equal(failedAttempt.cases[0]!.failure!.category, "budget");
}));

test("telemetry isolates the selected attempt and records review convergence, stages and unknown counters", async () => fixture(async root => {
  await writeFile(join(root, "run.json"), JSON.stringify({ status: "complete", agent: { runId: "current", elapsedMs: 3000,
    revisions: 1, limits: { maxRevisions: 2 }, unmeteredCalls: 1 } }));
  const events = [
    { runId: "old", type: "model_request", stage: "analysis", at: "2026-12-08T00:00:00Z" },
    { runId: "old", type: "review_end", revision: 0, errors: 20, warnings: 0 },
    { runId: "current", type: "model_request", stage: "analysis", at: "2026-12-08T00:01:00Z" },
    { runId: "current", type: "model_usage", stage: "analysis", at: "2026-12-08T00:01:02Z" },
    { runId: "current", type: "cache_hit", stage: "narrative", at: "2026-12-08T00:01:02Z" },
    { runId: "current", type: "review_end", revision: 0, errors: 2, warnings: 1 },
    { runId: "current", type: "review_end", revision: 1, errors: 0, warnings: 1 },
  ];
  await writeFile(join(root, "agent-events.jsonl"), events.map(event => JSON.stringify(event)).join("\n") + "\n");
  const metrics = await readRunMetrics(root);
  assert.equal(metrics.modelRequests, 1); assert.equal(metrics.cacheHits, 1);
  assert.equal(metrics.usage, null); assert.equal(metrics.unmeteredCalls, 1);
  assert.equal(metrics.convergence, "accepted"); assert.equal(metrics.revisions, 1);
  assert.deepEqual(metrics.reviews.map(review => review.blockers), [2, 0]);
  assert.equal(metrics.stages[0]!.durationMs, 2000);
  await writeFile(join(root, "run.json"), JSON.stringify({ status: "complete", mode: "reviewed snapshot" }));
  assert.equal((await readRunMetrics(root)).durationMs, null);
  await writeFile(join(root, "run.json"), JSON.stringify({ status: "complete", agent: { runId: "current", elapsedMs: -1 } }));
  await assert.rejects(readRunMetrics(root), /Invalid run telemetry/);
}));

test("live evaluator measures a corrected generation and an independent judge without mixing their usage", async () => fixture(async root => {
  const base = await createDemo(join(root, "fixture"), "json"), narrative = toBlockNarrative(base.narrative);
  const wrongAnalysis = structuredClone(base.analysis);
  wrongAnalysis.claims.find(item => item.id === "c4")!.statement = "窗口方法会重新训练模型权重。";
  const wrongNarrative = structuredClone(narrative);
  wrongNarrative.sections.find(item => item.kind === "method")!.blocks[0] = { kind: "paragraph", text: "窗口方法会重新训练模型权重。", claimIds: ["c4"] };
  const quality = Object.fromEntries(criteria.map(name => [name, { status: "pass", explanation: "Fixture judge inspected the candidate and source.",
    source: [{ page: base.analysis.evidence[0]!.page, quote: base.analysis.evidence[0]!.quote }], reportQuotes: [narrative.title] }])) as QualityReview;
  let reviews = 0, judged = 0;
  const provider: AIProvider = { name: "fixture", runtime: "pi", async complete(request) {
    const stage = request.stage!;
    await request.run!.step(stage, "fixture");
    await request.run!.usage(stage, 100, { input: 60, cacheRead: 30, cacheWrite: 0, output: 10, totalTokens: 100, cacheReadReported: true });
    let answer: unknown;
    if (stage === "analysis") {
      assert.ok(!request.prompt.includes("Keep the same three seed passages and ranking function, then attach"), "Held-out rubric must not enter generation prompts");
      answer = wrongAnalysis;
    } else if (stage === "narrative") answer = wrongNarrative;
    else if (stage.startsWith("review")) answer = { summary: "Fixture review", issues: ++reviews === 1
      ? [{ category: "factual", severity: "error", sectionId: "method", message: "The source explicitly states no trained weights change." }] : [] };
    else if (stage.startsWith("revision")) answer = { appendEvidence: [], replaceClaims: [base.analysis.claims.find(item => item.id === "c4")], replaceSections: [narrative.sections.find(item => item.kind === "method")] };
    else if (stage === "quality-rubric-v1") { judged++; answer = quality; }
    else throw new Error("Unexpected fixture stage " + stage);
    return { text: JSON.stringify(answer), provider: "fixture", durationMs: 1 };
  } };
  const config = normalizeConfig([{ defaultProvider: "codex", stages: { reviewer: "mcode" }, agent: { mode: "loop", maxRevisions: 1 } }]);
  const result = await evaluateSuite({ output: join(root, "live"), config, cases: ["teaching-text"], live: true, judge: true,
    providers: { codex: provider, mcode: provider } });
  const entry = result.cases[0]!;
  assert.equal(result.summary.failed, 0); assert.equal(judged, 1);
  assert.equal(entry.telemetry.convergence, "accepted"); assert.equal(entry.telemetry.revisions, 1);
  assert.deepEqual(entry.telemetry.reviews.map(review => review.blockers), [1, 0]);
  assert.equal(entry.telemetry.usage!.inputTokens, 450);
  assert.equal(entry.judgeTelemetry!.usage!.inputTokens, 90);
  assert.equal(result.summary.usage.inputTokens, 450); assert.equal(result.summary.judgeUsage.inputTokens, 90);
  assert.equal(entry.checks.semantic.status, "pass"); assert.equal(entry.qualityStatus, "incomplete");
  assert.deepEqual(result.summary.generation, { passed: 1, total: 1, rate: 1 });
  const invalid = structuredClone(quality); invalid.method.source[0]!.quote = "A source quotation invented by the judge.";
  assert.ok(validateQualityReview(invalid, base).some(error => error.includes("continuous extract")));
  const ledgerOnly = structuredClone(quality); ledgerOnly.method.reportQuotes = [base.analysis.evidence[0]!.quote];
  assert.ok(validateQualityReview(ledgerOnly, base).some(error => error.includes("report quotation is absent")));
}));

test("CLI JSON output stays machine-readable and strict mode fails on unassessed quality", async () => fixture(async root => {
  const result = await runProcess(process.execPath, ["--import", "tsx", resolve("src/cli.ts"), "eval", "--case", "teaching-text",
    "--strict", "--out", join(root, "strict"), "--json"], { cwd: resolve("."), timeoutMs: 20000 });
  assert.equal(result.exitCode, 2);
  const output = JSON.parse(result.stdout);
  assert.equal(output.summary.passed, 1); assert.equal(output.summary.qualityIncomplete, 1);
  assert.ok(result.stderr.includes("eval teaching-text"));
}));

test("unavailable judgments remain unassessed, human verdicts bind to exact artifacts, and baseline changes preserve coverage", async () => fixture(async root => {
  const config = normalizeConfig([{ defaultProvider: "codex", stages: { reviewer: "mcode" } }]);
  const unavailable: AIProvider = { name: "unavailable", async complete() { throw new Error("401 Unauthorized"); } };
  const result = await evaluateSuite({ output: root, config, cases: ["teaching-text"], judge: true, providers: { mcode: unavailable } });
  assert.equal(result.summary.failed, 1); assert.equal(result.cases[0]!.checks.semantic.status, "not_run");
  assert.equal(result.cases[0]!.qualityStatus, "incomplete");
  assert.equal(result.cases[0]!.failure!.category, "authentication");
  const sha = result.cases[0]!.reportSha256!;
  const htmlSha = result.cases[0]!.htmlSha256!;
  assert.equal(humanCheck({ id: "teaching-text", reportSha256: "0".repeat(64), htmlSha256: htmlSha, reviewer: "A person", evidence: "pass", method: "pass", desktop: "pass", mobile: "pass", notes: "Checked" }, sha, htmlSha).status, "fail");
  assert.equal(humanCheck({ id: "teaching-text", reportSha256: sha, htmlSha256: htmlSha, reviewer: "", evidence: "pass", method: "pass", desktop: "pass", mobile: "pass", notes: "Checked" }, sha, htmlSha).status, "fail");
  assert.equal(humanCheck({ id: "teaching-text", reportSha256: sha, htmlSha256: "0".repeat(64), reviewer: "A person", evidence: "pass", method: "pass", desktop: "pass", mobile: "pass", notes: "Checked" }, sha, htmlSha).status, "fail");
  const baseline = structuredClone(result); baseline.cases[0]!.checks.structure.status = "pass";
  const changed = structuredClone(result); changed.cases[0]!.checks.structure.status = "fail";
  assert.ok(compareEvaluation(changed, baseline, "baseline.json").changes.some(item => item.kind === "regression"));
  changed.cases = []; assert.ok(compareEvaluation(changed, baseline, "baseline.json").changes.some(item => item.kind === "coverage_lost"));
  changed.suiteSha256 = "0".repeat(64); assert.equal(compareEvaluation(changed, baseline, "baseline.json").comparable, false);
}));
