import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile, writeFile, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { z } from "zod";
import { createDemo } from "../src/fixtures/demo.js";
import { toBlockNarrative } from "../src/core/content.js";
import {
  parseJSON,
  invocation,
  CliProvider,
  doctor,
  codexSchema,
  mcodeSchema,
  type AIProvider,
} from "../src/agent/providers.js";
import { runProcess } from "../src/runtime/process.js";
import { explainPaper } from "../src/application/explain.js";
import { structured } from "../src/agent/structured.js";
import { validateAnalysis, validateNarrative } from "../src/core/validation.js";
import { extractSource } from "../src/ingest/source.js";
import { escapeHTML, safeJSON } from "../src/export/html.js";
import type { ReportV1 as Report } from "../src/core/schema.js";

let root: string;
let report: Report;
before(async () => {
  root = await mkdtemp(join(tmpdir(), "vispaper-tests-"));
  report = await createDemo(join(root, "demo"));
});
after(async () => {
  await rm(root, { recursive: true, force: true });
});

test("real teaching fixture has valid quotes, references and numbers", () => {
  assert.deepEqual(validateAnalysis(report.analysis, report.source), []);
  assert.deepEqual(
    validateNarrative(report.narrative, report.analysis, report.source),
    [],
  );
});
test("rejects fabricated quotations and wrong page numbers", () => {
  const a = structuredClone(report.analysis);
  a.evidence[0]!.quote =
    "A fabricated experimental finding that does not exist.";
  a.evidence[1]!.page = 999;
  const errors = validateAnalysis(a, report.source);
  assert.ok(errors.some((e) => e.includes("not an exact extract")));
  assert.ok(errors.some((e) => e.includes("does not exist")));
});
test("rejects duplicate IDs and dangling claim references", () => {
  const a = structuredClone(report.analysis);
  a.evidence[1]!.id = "e1";
  a.claims[0]!.evidenceIds = ["missing"];
  assert.ok(
    validateAnalysis(a, report.source).some((e) => e.includes("duplicate")),
  );
  assert.ok(
    validateAnalysis(a, report.source).some((e) =>
      e.includes("unknown evidence"),
    ),
  );
});
test("rejects invented chart numbers and mislabeled evidence references", () => {
  const n = structuredClone(report.narrative);
  const v = n.sections[4]!.visual;
  assert.equal(v.kind, "chart");
  if (v.kind !== "chart") return;
  v.data[0]!.value = 99;
  assert.ok(
    validateNarrative(n, report.analysis, report.source).some((e) =>
      e.includes("absent"),
    ),
  );
  v.data[0]!.value = 72;
  v.data[0]!.evidenceId = "e1";
  assert.ok(
    validateNarrative(n, report.analysis, report.source).some((e) =>
      e.includes("listed evidence"),
    ),
  );
});
test("JSON parser respects braces inside strings and fenced responses", () => {
  assert.deepEqual(
    parseJSON('Here is the result:\n```json\n{"x":"a } { \\\" b"}\n```'),
    { x: 'a } { " b' },
  );
  assert.deepEqual(parseJSON('prefix\n{"x":{"a":1}}\nsuffix'), { x: { a: 1 } });
  assert.throws(() => parseJSON("not json"), /valid JSON/);
});
test("Codex transport converts nested discriminated unions to supported anyOf", () => {
  const input = {
    $schema: "draft",
    type: "object",
    required: ["visual"],
    properties: {
      visual: {
        oneOf: [
          { properties: { kind: { const: "flow" } }, required: ["kind"] },
          { properties: { kind: { const: "none" } }, required: ["kind"] },
        ],
      },
    },
  };
  const output = codexSchema(input) as any;
  assert.equal(output.$schema, undefined);
  assert.equal(output.properties.visual.oneOf, undefined);
  assert.equal(output.properties.visual.anyOf.length, 2);
  assert.equal(output.properties.visual.anyOf[0].properties.kind.const, "flow");
  assert.ok(input.properties.visual.oneOf);
});
test("provider commands send input without a shell and restrict CLI modes", () => {
  const prompt = "literal $(touch /tmp/should-not-exist)";
  const kimi = invocation("kimi", prompt, root, {}, false);
  assert.equal(kimi.args[kimi.args.indexOf("--prompt") + 1], prompt);
  const codex = invocation("codex", prompt, root, {}, true);
  assert.equal(codex.input, prompt);
  assert.ok(codex.args.includes("read-only"));
  const mcode = invocation("mcode", prompt, root, {}, true);
  assert.equal(mcode.input, prompt);
  assert.ok(mcode.args.includes("--output-schema"));
  assert.equal(mcode.args[mcode.args.indexOf("--permission") + 1], "smart");
  assert.throws(
    () => invocation("kimi", "中".repeat(40000), root, {}, false),
    /100 KiB/,
  );
});
test("MCode transport removes an unsupported meta-schema without discarding constraints", () => {
  const input = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    properties: { issues: { type: "array", maxItems: 20 } },
    additionalProperties: false,
  };
  const converted = mcodeSchema(input);
  assert.equal(converted.$schema, undefined);
  assert.deepEqual(converted.properties, input.properties);
  assert.equal(converted.additionalProperties, false);
  assert.ok(input.$schema);
});
test("process transport preserves literal arguments and Chinese text", async () => {
  const value = "你好 $(echo injected) `pwd`";
  const result = await runProcess(process.execPath, [
    "-e",
    "process.stdout.write(process.argv[1])",
    value,
  ]);
  assert.equal(result.stdout, value);
});
test("process timeouts and cancellation terminate calls", async () => {
  await assert.rejects(
    runProcess(process.execPath, ["-e", "setInterval(()=>{},1000)"], {
      timeoutMs: 50,
    }),
    /Timed out/,
  );
  const controller = new AbortController();
  const call = runProcess(
    process.execPath,
    ["-e", "setInterval(()=>{},1000)"],
    { signal: controller.signal },
  );
  setTimeout(() => controller.abort(), 50);
  await assert.rejects(call, /Cancelled/);
});
test("Codex/MCode adapters read final answer files rather than event logs", async () => {
  const fake = join(root, "fake-cli.mjs");
  await writeFile(
    fake,
    '#!/usr/bin/env node\nimport{writeFileSync}from"node:fs";const a=process.argv;writeFileSync(a[a.indexOf("--output-last-message")+1],JSON.stringify({ok:true}));console.log("{\\"event\\":\\"diagnostic\\"}");',
  );
  await chmod(fake, 0o755);
  for (const name of ["codex", "mcode"] as const) {
    const result = await new CliProvider(name, { command: fake }).complete({
      prompt: "input",
    });
    assert.deepEqual(parseJSON(result.text), { ok: true });
  }
});
test("doctor identifies a missing executable", async () => {
  const result = await doctor("kimi", false, {
    command: join(root, "missing-executable"),
  });
  assert.equal(result.installed, false);
  assert.ok(result.error);
});
test("structured output repairs once and reuses only validated cache", async () => {
  let calls = 0;
  const provider: AIProvider = {
    name: "fixture",
    async complete() {
      calls++;
      return {
        text: calls === 1 ? '{"ok":"bad"}' : '{"ok":true}',
        durationMs: 1,
        provider: "fixture",
      };
    },
  };
  const options = {
    name: "repair-test",
    provider,
    prompt: "test",
    schema: z.object({ ok: z.boolean() }),
    output: root,
    language: "zh" as const,
  };
  assert.deepEqual(await structured(options), { ok: true });
  assert.equal(calls, 2);
  assert.deepEqual(await structured(options), { ok: true });
  assert.equal(calls, 2);
  provider.cacheKey = "different-model";
  await structured(options);
  assert.equal(calls, 3);
});
test("PDF extraction preserves all pages, text and page images", async () => {
  const source = await extractSource(
    resolve("tests/fixtures/teaching-paper.pdf"),
    join(root, "pdf"),
  );
  assert.equal(source.pages.length, 4);
  assert.ok(source.pages[2]!.text.includes("84 successful questions"));
  assert.ok(
    (await readFile(join(root, "pdf", source.pages[0]!.image!))).length > 1000,
  );
});
test("portable HTML embeds trusted code and escapes source and JSON injection", async () => {
  assert.equal(escapeHTML('<script>"&'), "&lt;script&gt;&quot;&amp;");
  assert.ok(
    !safeJSON({ text: "</script><script>alert(1)</script>" }).includes("<"),
  );
  const html = await readFile(join(root, "demo/index.html"), "utf8");
  assert.ok(html.includes("application/json"));
  assert.ok(html.includes('data-action="next"'));
  assert.ok(!/<script[^>]+src=/.test(html));
  assert.ok(!/<link[^>]+href="https?:/.test(html));
});
test("whole pipeline exports a checked report and resumes without model calls", async () => {
  let calls = 0;
  const provider: AIProvider = {
    name: "pipeline-fixture",
    async complete(request) {
      calls++;
      assert.ok(request.prompt.includes("BEGIN REQUIRED SKILL: shuorenhua\n"));
      assert.ok(request.prompt.includes("BEGIN REQUIRED SKILL: anti-defensive-writing\n"));
      return {
        text: JSON.stringify(
          (request.schema as any).properties.sections
            ? toBlockNarrative(report.narrative)
            : report.analysis,
        ),
        provider: "fixture",
        durationMs: 1,
      };
    },
  };
  const options = {
    input: resolve("tests/fixtures/teaching-paper.md"),
    output: join(root, "pipeline"),
    provider,
    reader: report.reader,
  };
  const result = await explainPaper(options);
  assert.equal(result.verification.passed, true);
  assert.equal(calls, 2);
  assert.ok(
    (await readFile(join(options.output, "index.html"), "utf8")).includes(
      report.narrative.title,
    ),
  );
  assert.equal(
    JSON.parse(await readFile(join(options.output, "run.json"), "utf8")).status,
    "complete",
  );
  await explainPaper(options);
  assert.equal(calls, 2);
});
test("serious model review errors stop export and persist failure state", async () => {
  const provider: AIProvider = {
    name: "review-fixture",
    async complete(request) {
      return {
        text: JSON.stringify(
          (request.schema as any).properties.sections
            ? toBlockNarrative(report.narrative)
            : report.analysis,
        ),
        provider: "fixture",
        durationMs: 1,
      };
    },
  };
  const reviewer: AIProvider = {
    name: "reviewer",
    async complete(request) {
      assert.ok(request.prompt.includes("BEGIN REQUIRED SKILL: shuorenhua\n"));
      assert.ok(request.prompt.includes("BEGIN REQUIRED SKILL: anti-defensive-writing\n"));
      return {
        text: JSON.stringify({
          summary: "Needs correction",
          issues: [
            {
              severity: "error",
              category: "comparison",
              sectionId: "results",
              message: "Unsupported comparison",
            },
          ],
        }),
        provider: "reviewer",
        durationMs: 1,
      };
    },
  };
  const output = join(root, "review-failure");
  await assert.rejects(
    explainPaper({
      input: resolve("tests/fixtures/teaching-paper.md"),
      output,
      provider,
      reviewer,
      reader: report.reader,
    }),
    /Unsupported comparison/,
  );
  assert.equal(
    JSON.parse(await readFile(join(output, "run.json"), "utf8")).status,
    "failed",
  );
  await assert.rejects(readFile(join(output, "index.html")), /ENOENT/);
});
