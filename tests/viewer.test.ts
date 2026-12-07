import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createDemo } from "../src/fixtures/demo.js";
import { toBlockNarrative } from "../src/core/content.js";
import { extractSource } from "../src/ingest/source.js";
import { createPortableReport } from "../src/ingest/portable.js";
import { parseReport } from "../src/core/report.js";
import { renderReport } from "../src/export/html.js";
import { renderReportBody } from "../src/export/report-html.js";
import { explainPaper } from "../src/application/explain.js";
import type { ReportV1 as Report } from "../src/core/schema.js";

let root: string;
let report: Report;
before(async () => {
  root = await mkdtemp(join(tmpdir(), "vispaper-viewer-"));
  report = await createDemo(join(root, "text"), "json");
});
after(async () => { await rm(root, { recursive: true, force: true }); });

test("JSON-only generation exports a validated portable report without rendering HTML", async () => {
  let calls = 0;
  const output = join(root, "pipeline");
  await explainPaper({
    input: resolve("tests/fixtures/teaching-paper.md"), output,
    reader: report.reader, format: "json",
    provider: {
      name: "viewer-fixture",
      async complete(request) {
        calls++;
        return { text: JSON.stringify((request.schema as any).properties.sections ? toBlockNarrative(report.narrative) : report.analysis), provider: "fixture", durationMs: 1 };
      },
    },
  });
  assert.equal(calls, 2);
  const portable = parseReport(JSON.parse(await readFile(join(output, "report.portable.json"), "utf8")), true);
  assert.equal(portable.narrative.title, report.narrative.title);
  assert.equal(JSON.parse(await readFile(join(output, "run.json"), "utf8")).status, "complete");
  await assert.rejects(readFile(join(output, "index.html")), /ENOENT/);
});

test("PDF portable JSON survives moving away from assets and can regenerate offline HTML", async () => {
  const assets = join(root, "pdf");
  const source = await extractSource(resolve("tests/fixtures/teaching-paper.pdf"), assets);
  const original: Report = { ...report, source };
  const portable = await createPortableReport(original, assets);
  assert.ok(portable.source.pages.every(p => p.image?.startsWith("data:image/jpeg;base64,")));
  assert.equal(original.source.pages[0]!.image, "assets/page-1.jpg");
  const moved = join(root, "moved");
  await mkdir(moved);
  await renderReport(JSON.parse(JSON.stringify(portable)), moved);
  const exported = parseReport(JSON.parse(await readFile(join(moved, "report.portable.json"), "utf8")), true);
  assert.deepEqual(exported.analysis, original.analysis);
  const html = await readFile(join(moved, "index.html"), "utf8");
  assert.ok(html.includes("data:image/jpeg;base64,"));
  assert.ok(!/<script[^>]+src=/.test(html));
});

test("Viewer refuses incompatible, incomplete and unsupported reports before rendering", () => {
  assert.throws(() => parseReport({ ...report, version: 99 }), /version/);
  assert.throws(() => parseReport({ ...report, source: { pages: null } }), /source/);
  const bad = structuredClone(report);
  bad.analysis.evidence[0]!.quote = "This quotation is entirely invented.";
  assert.throws(() => parseReport(bad), /not an exact extract/);
  bad.analysis = structuredClone(report.analysis);
  bad.narrative.sections[0]!.claimIds = ["missing"];
  assert.throws(() => parseReport(bad), /unknown claim/);
  bad.narrative = structuredClone(report.narrative);
  bad.narrative.sections[0]!.id = "evidence-dialog";
  assert.throws(() => parseReport(bad), /conflict/);
  bad.narrative = structuredClone(report.narrative);
  bad.source.pages[0]!.image = "assets/page-1.jpg";
  assert.throws(() => parseReport(bad, true), /vispaper export/);
  bad.source.pages[0]!.image = "https://example.com/tracker.jpg";
  assert.throws(() => parseReport(bad, true), /vispaper export/);
});

test("portable export rejects image traversal and symlinks escaping the report directory", async () => {
  const directory = join(root, "confined");
  await mkdir(directory);
  const image = join(root, "outside.jpg");
  await writeFile(image, Buffer.from([255, 216, 255, 0]));
  await symlink(image, join(directory, "linked.jpg"));
  for (const name of ["../outside.jpg", "linked.jpg", "data:image/svg+xml;base64,PHN2Zz4="]) {
    const bad = structuredClone(report);
    bad.source.pages[0]!.image = name;
    await assert.rejects(createPortableReport(bad, directory), /inside the report directory|local JPEG/);
  }
});

test("shared browser renderer escapes imported prose and exposes the import action", () => {
  const imported = structuredClone(report);
  imported.narrative.title = '<img src=x onerror="alert(1)">';
  imported.narrative.sections[0]!.paragraphs = ["</p><script>alert(1)</script>"];
  const body = renderReportBody(parseReport(imported, true), true);
  assert.ok(body.includes("&lt;img"));
  assert.ok(!body.includes("<script>"));
  assert.ok(body.includes("data-open-report"));
});
