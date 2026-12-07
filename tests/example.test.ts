import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPaperExample } from "../src/fixtures/example.js";

test("default example reproduces the real v3 paper, correct C-Deep column, attribution and offline HTML", async () => {
  const output = await mkdtemp(join(tmpdir(), "vispaper-real-example-"));
  try {
    const report = await createPaperExample(output);
    assert.equal(report.source.fileName, "2604.23750v3.pdf");
    assert.equal(report.source.pages.length, 31);
    assert.equal(report.source.attribution?.url, "https://arxiv.org/abs/2604.23750v3");
    assert.equal(report.source.attribution?.license, "CC BY-NC-SA 4.0");
    const results = report.narrative.sections.find(section => section.kind === "results")!;
    assert.equal(results.visual.kind, "chart");
    if (results.visual.kind === "chart") assert.deepEqual(results.visual.data.map(row => row.value), [46.4, 60.9, 71, 71]);
    const text = report.narrative.sections.flatMap(section => section.paragraphs).join("\n");
    assert.ok(text.includes("少答对两道"), "CA's Mistral recall tradeoff is preserved");
    assert.ok(text.includes("87.2%") && text.includes("83.0%"), "Mixed-knowledge retention is preserved");
    const html = await readFile(join(output, "index.html"), "utf8");
    assert.ok(html.includes("data:image/jpeg;base64,"));
    assert.ok(html.includes("Shuaizhi Cheng"));
    assert.ok(html.includes("https://creativecommons.org/licenses/by-nc-sa/4.0/"));
    assert.ok(html.includes("<math"));
    assert.ok(!/<script[^>]+src=/.test(html));
    const review = JSON.parse(await readFile(join(output, "review.json"), "utf8"));
    assert.ok(!review.issues.some((issue: {severity: string}) => issue.severity === "error"));
  } finally { await rm(output, { recursive: true, force: true }); }
});
