import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDemo } from "../src/fixtures/demo.js";
import { gateReview, reviewSchema } from "../src/agent/review.js";
import { loadReviewCandidate } from "../src/agent/recheck.js";
import { explainPaper } from "../src/application/explain.js";
import { parseReport } from "../src/core/report.js";
import { paperTools } from "../src/agent/paper-tools.js";
import { applyRevision } from "../src/core/revision.js";
import type { AIProvider } from "../src/agent/providers.js";
import type { ReportV1 } from "../src/core/schema.js";

let root: string;
let report: ReportV1;
before(async () => {
  root = await mkdtemp(join(tmpdir(), "vispaper-review-"));
  report = await createDemo(join(root, "demo"), "json");
});
after(async () => { await rm(root, { recursive: true, force: true }); });
const unused: AIProvider = { name: "original-generator", async complete() { throw new Error("Generation must not run during re-review"); } };
const reviewer = (issues: unknown[]): AIProvider => ({
  name: "category-reviewer", async complete(request) {
    assert.ok(request.prompt.includes("explicitly distinguished"));
    return { provider: "category-reviewer", durationMs: 1, text: JSON.stringify({ summary: "Reviewed candidate", issues }) };
  },
});

test("advisories never block and preserve the model's raw severity; factual categories still block", () => {
  const issues = ["clarity", "presentation", "factual", "evidence", "numeric", "comparison"].map(category => ({
    category, severity: "error", sectionId: "results", message: "Could be clearer; this is a wrong scientific value.",
  }));
  const raw = reviewSchema.parse({ summary: "Mixed issues", issues });
  const original = structuredClone(raw);
  const gate = gateReview(raw);
  assert.equal(gate.passed, false);
  assert.deepEqual(gate.blockers.map(issue => issue.category), ["factual", "evidence", "numeric", "comparison"]);
  assert.deepEqual(gate.warnings.map(issue => issue.category), ["clarity", "presentation"]);
  assert.ok(gate.warnings.every(issue => issue.modelSeverity === "error" && issue.severity === "warning"));
  assert.deepEqual(raw, original);
  assert.equal(gateReview({ issues: [{ severity: "error", sectionId: "results", message: "Legacy issue without category" }] }).passed, false);
  assert.throws(() => reviewSchema.parse({ summary: "Invalid", issues: [{ ...issues[0], category: "other" }] }));
  assert.throws(() => reviewSchema.parse({ summary: "Legacy", issues: [{ severity: "error", sectionId: "results", message: "No classification" }] }));
});

test("re-review exports an advisory-only candidate without generation and archives the original failed review", async () => {
  const output = join(root, "saved-candidate");
  await mkdir(join(output, ".loop"), { recursive: true });
  const candidate = await loadReviewCandidate(join(root, "demo/report.json"), { reader: report.reader, provider: unused.name });
  const oldReview = { summary: "Old gate blocked clarity advice", issues: [{ severity: "error", sectionId: "results", message: "Emphasize the already distinct scoring protocols." }] };
  await Promise.all([
    writeFile(join(output, "source.json"), JSON.stringify(candidate.report.source)),
    writeFile(join(output, "analysis.json"), JSON.stringify(candidate.report.analysis)),
    writeFile(join(output, "narrative.json"), JSON.stringify(candidate.report.narrative)),
    writeFile(join(output, "run.json"), JSON.stringify({ status: "failed", provider: unused.name, reader: report.reader })),
    writeFile(join(output, "review.json"), JSON.stringify(oldReview)),
    writeFile(join(output, ".loop/review-3.json"), JSON.stringify(oldReview)),
  ]);
  const saved = await loadReviewCandidate(output, { reader: { ...report.reader, minutes: 60 }, provider: "fallback" });
  assert.deepEqual(saved.report.reader, report.reader);
  const advisory = { category: "clarity", severity: "error", sectionId: "results", message: "Both scoring protocols are correct and labeled; emphasize their distinction." };
  const result = await explainPaper({ input: output, output, provider: unused, writer: unused, reviewer: reviewer([advisory]),
    reader: saved.report.reader, resumeCandidate: saved.report, format: "both", agent: { mode: "staged", maxRevisions: 0 } });
  assert.equal(result.verification.passed, true);
  assert.equal(result.provider, unused.name);
  assert.deepEqual(result.analysis, saved.report.analysis);
  assert.deepEqual(result.narrative, saved.report.narrative);
  assert.ok(result.verification.warnings.some(warning => warning.includes("模型原标记为 error") && warning.includes(advisory.message)));
  const raw = JSON.parse(await readFile(join(output, "review.json"), "utf8"));
  assert.deepEqual(raw.issues, [advisory]);
  const gate = JSON.parse(await readFile(join(output, "review.gate.json"), "utf8"));
  assert.equal(gate.passed, true); assert.equal(gate.issues[0].modelSeverity, "error");
  const state = JSON.parse(await readFile(join(output, "run.json"), "utf8"));
  assert.equal(state.operation, "review"); assert.equal(state.agent.revisions, 0); assert.equal(state.agent.steps, 1);
  const history = join(output, ".reviews", state.agent.runId);
  assert.deepEqual(JSON.parse(await readFile(join(history, "previous/review.json"), "utf8")), oldReview);
  assert.deepEqual(JSON.parse(await readFile(join(history, "previous/.loop/review-3.json"), "utf8")), oldReview);
  assert.deepEqual(JSON.parse(await readFile(join(history, "review-0.raw.json"), "utf8")), raw);
  const portable = parseReport(JSON.parse(await readFile(join(output, "report.portable.json"), "utf8")), true);
  assert.deepEqual(portable.verification, result.verification);
  assert.ok((await readFile(join(output, "index.html"), "utf8")).includes(advisory.message));
});

test("re-review refuses all four blocking categories and cannot bypass review or deterministic validation", async () => {
  const saved = await loadReviewCandidate(join(root, "demo/report.json"), { reader: report.reader, provider: unused.name });
  for (const category of ["factual", "evidence", "numeric", "comparison"]) {
    const output = join(root, `blocked-${category}`);
    await assert.rejects(explainPaper({ input: "not-a-paper.pdf", output, provider: unused, reviewer: reviewer([
      { category, severity: "error", sectionId: "results", message: "Wrong scientific value; wording could be clearer." },
      { category: "clarity", severity: "error", sectionId: "results", message: "Advisory only" },
    ]), reader: saved.report.reader, resumeCandidate: saved.report, agent: { mode: "staged", maxRevisions: 0 } }), /Wrong scientific value/);
    await assert.rejects(readFile(join(output, "report.json")), /ENOENT/);
    await assert.rejects(readFile(join(output, "index.html")), /ENOENT/);
    const gate = JSON.parse(await readFile(join(output, "review.gate.json"), "utf8"));
    assert.equal(gate.blockers.length, 1); assert.equal(gate.warnings.length, 1);
  }
  await assert.rejects(explainPaper({ input: "unused", output: join(root, "no-reviewer"), provider: unused,
    reader: saved.report.reader, resumeCandidate: saved.report }), /requires a reviewer/);
  const invalid = structuredClone(saved.report);
  invalid.analysis.evidence[0]!.quote = "Invented quotation that does not occur anywhere in the source.";
  await assert.rejects(explainPaper({ input: "unused", output: join(root, "invalid-evidence"), provider: unused,
    reviewer: unused, reader: invalid.reader, resumeCandidate: invalid }), /not an exact extract/);
});

test("re-review normalizes v1 and safely carries page images into a separate output directory", async () => {
  const original = join(root, "images"); await mkdir(join(original, "assets"), { recursive: true });
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jFZkAAAAASUVORK5CYII=";
  await writeFile(join(original, "assets/page.png"), Buffer.from(png, "base64"));
  const withImage = structuredClone(report); withImage.source.pages[0]!.image = "assets/page.png";
  await writeFile(join(original, "report.json"), JSON.stringify(withImage));
  const saved = await loadReviewCandidate(join(original, "report.json"), { reader: report.reader, provider: unused.name });
  assert.equal(saved.report.version, 2);
  const pageTool = paperTools({ source: saved.report.source, output: root }).find(tool => tool.name === "read_page")!;
  const page = await pageTool.execute({ page: 1, includeImage: true });
  assert.deepEqual(page.image, { mimeType: "image/png", data: png });
  const output = join(root, "moved");
  await explainPaper({ input: "not-a-paper.pdf", output, provider: unused, reviewer: reviewer([]),
    reader: saved.report.reader, resumeCandidate: saved.report, format: "json" });
  const portable = parseReport(JSON.parse(await readFile(join(output, "report.portable.json"), "utf8")), true);
  assert.equal(portable.source.pages[0]!.image, `data:image/png;base64,${png}`);
  withImage.source.pages[0]!.image = "../outside.png";
  await writeFile(join(root, "outside.png"), Buffer.from(png, "base64"));
  await writeFile(join(original, "report.json"), JSON.stringify(withImage));
  await assert.rejects(loadReviewCandidate(join(original, "report.json"), { reader: report.reader, provider: unused.name }), /inside the report directory/);
});

test("revisions can correct an unsupported overview and add evidence after the original fifty-entry limit", async () => {
  const saved = await loadReviewCandidate(join(root, "demo/report.json"), { reader: report.reader, provider: unused.name });
  const analysis = structuredClone(saved.report.analysis);
  while (analysis.evidence.length < 50) analysis.evidence.push({ ...analysis.evidence[0]!, id: `e${analysis.evidence.length + 1}` });
  const summary = { title: saved.report.narrative.title, dek: saved.report.narrative.dek,
    takeaways: ["保留相邻条件的检索方式在这个教学案例中有效。"] };
  const next = applyRevision(analysis, saved.report.narrative, { appendEvidence: [{ ...analysis.evidence[0]!, id: "e51" }],
    replaceClaims: [], replaceSections: [], replaceSummary: summary }, saved.report.source);
  assert.equal(next.analysis.evidence.length, 51);
  assert.deepEqual(next.analysis.evidence.slice(0, 50), analysis.evidence);
  assert.deepEqual(next.narrative.sections, saved.report.narrative.sections);
  assert.deepEqual(next.narrative.takeaways, summary.takeaways);
  assert.throws(() => applyRevision(next.analysis, next.narrative, { appendEvidence: [], replaceClaims: [], replaceSections: [],
    replaceSummary: summary }, saved.report.source), /makes no change/);
});
