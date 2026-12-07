import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile, mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { generateReport } from "../src/agent/generate.js";
import type { AIProvider, CompletionRequest } from "../src/agent/providers.js";
import { createDemo } from "../src/fixtures/demo.js";
import { toBlockNarrative } from "../src/core/content.js";
import { parseReport } from "../src/core/report.js";
import { publishReport } from "../src/export/publish.js";

let root: string;
let fixture: Awaited<ReturnType<typeof createDemo>>;
before(async () => {
  root = await mkdtemp(join(tmpdir(), "vispaper-generation-"));
  fixture = await createDemo(join(root, "fixture"), "json");
});
after(async () => { await rm(root, { recursive: true, force: true }); });

function provider(inspect?: (request: CompletionRequest) => Promise<void>): AIProvider {
  return { name: "headless-fixture", async complete(request) {
    await inspect?.(request);
    return { text: JSON.stringify(request.stage === "narrative" ? toBlockNarrative(fixture.narrative) : fixture.analysis),
      provider: "headless-fixture", durationMs: 1 };
  } };
}
const input = resolve("tests/fixtures/teaching-paper.md");

test("headless generation persists a checked Report and reuses stage caches without exporting HTML", async () => {
  const output = join(root, "headless");
  let calls = 0;
  const options = { input, output, reader: fixture.reader, provider: provider(async request => {
    calls++;
    assert.ok(!request.tools?.some(tool => tool.name === "render_preview"));
  }) };
  const report = await generateReport(options);
  assert.equal(parseReport(report).verification.passed, true);
  assert.deepEqual(JSON.parse(await readFile(join(output, "report.json"), "utf8")), report);
  assert.equal(JSON.parse(await readFile(join(output, "run.json"), "utf8")).status, "complete");
  for (const name of ["index.html", "report.portable.json", ".previews"])
    await assert.rejects(readFile(join(output, name)), /ENOENT/);
  await generateReport(options);
  assert.equal(calls, 2);
});

test("an injected preview adapter receives a validated draft and the asset directory", async () => {
  const output = join(root, "preview");
  let previews = 0;
  await generateReport({ input, output, reader: fixture.reader,
    provider: provider(async request => {
      if (request.stage !== "narrative") return;
      const validate = request.tools!.find(tool => tool.name === "validate_candidate")!;
      await validate.execute({ candidate: toBlockNarrative(fixture.narrative) });
      const preview = request.tools!.find(tool => tool.name === "render_preview")!;
      assert.deepEqual((await preview.execute({})).data, { artifact: "custom-preview" });
    }),
    preview: async (draft, context) => {
      previews++;
      assert.equal(draft.verification.passed, false);
      assert.equal(context.assetDirectory, output);
      assert.ok(context.directory.startsWith(join(output, ".previews")));
      return { artifact: "custom-preview" };
    },
  });
  assert.equal(previews, 1);
});

test("a failing publication adapter fails the run and preserves the previous accepted report", async () => {
  const output = join(root, "publish-failure");
  await mkdir(output);
  await writeFile(join(output, "report.json"), "previous accepted report");
  await assert.rejects(generateReport({ input, output, reader: fixture.reader, provider: provider(),
    onAccepted: async (_report, context) => {
      context.assertAvailable();
      assert.equal(context.signal.aborted, false);
      throw new Error("Publication failed");
    },
  }), /Publication failed/);
  assert.equal(await readFile(join(output, "report.json"), "utf8"), "previous accepted report");
  assert.equal(JSON.parse(await readFile(join(output, "run.json"), "utf8")).status, "failed");
});

test("cancellation before publication preserves accepted artifacts and cleans pending files", async () => {
  const output = join(root, "cancelled-publication");
  await mkdir(output);
  await writeFile(join(output, "report.json"), "previous accepted report");
  await writeFile(join(output, "report.portable.json"), "previous portable report");
  await assert.rejects(publishReport(fixture, output, "json", {
    runId: "cancelled-fixture", signal: AbortSignal.abort(),
    assertAvailable() { throw new Error("Cancelled"); },
  }), /Cancelled/);
  assert.equal(await readFile(join(output, "report.json"), "utf8"), "previous accepted report");
  assert.equal(await readFile(join(output, "report.portable.json"), "utf8"), "previous portable report");
  assert.ok(!(await readdir(output)).some(name => name.startsWith(".pending-")));
});
