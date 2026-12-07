import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createChartRuntime, type ChartView } from "../src/reader/components/chart-runtime.js";
import { createDemo } from "../src/fixtures/demo.js";
import { renderReport } from "../src/export/html.js";
import { build } from "esbuild";

function chartFixture() {
  const views: { surface: HTMLElement; complete(): void; fail(error: unknown): void; finalized: number }[] = [];
  const committed: HTMLElement[] = [];
  const root = {
    clientWidth: 480,
    ownerDocument: { createElement: () => ({ style: {} }) },
    replaceChildren: (surface: HTMLElement) => committed.push(surface),
    textContent: "",
  } as unknown as HTMLElement;
  const runtime = createChartRuntime(root, surface => {
    let complete!: () => void, fail!: (error: unknown) => void;
    const pending = new Promise<void>((resolve, reject) => { complete = resolve; fail = reject; });
    const entry = { surface, complete, fail, finalized: 0 }; views.push(entry);
    return { runAsync: () => pending, finalize: () => { entry.finalized++; } } satisfies ChartView;
  });
  return { runtime, views, committed, root };
}

test("chart completion after disposal never reaches the live root", async () => {
  const { runtime, views, committed, root } = chartFixture();
  const pending = runtime.draw();
  runtime.dispose(); views[0]!.complete(); await pending;
  assert.equal(committed.length, 0); assert.equal(views[0]!.finalized, 1);
  assert.equal(root.textContent, "");
  await runtime.draw(); assert.equal(views.length, 1);
});

test("only the newest chart draw is committed and stale failures stay invisible", async () => {
  const { runtime, views, committed, root } = chartFixture();
  const stale = runtime.draw(), latest = runtime.draw();
  views[1]!.complete(); await latest;
  assert.deepEqual(committed, [views[1]!.surface]);
  views[0]!.fail(new Error("Old draw failed")); await stale;
  assert.equal(root.textContent, ""); assert.equal(views[0]!.finalized, 1);
  const replacement = runtime.draw(); views[2]!.complete(); await replacement;
  assert.equal(views[1]!.finalized, 1); assert.equal(committed.length, 2);
  runtime.dispose(); runtime.dispose(); assert.equal(views[2]!.finalized, 1);
});

test("offline reports isolate React content from their data and self-contained script", async () => {
  const directory = await mkdtemp(join(tmpdir(), "vispaper-react-offline-"));
  try {
    const report = await createDemo(directory, "json");
    await renderReport(report, directory, "html");
    const html = await readFile(join(directory, "index.html"), "utf8");
    const root = html.indexOf('<div id="offline-reader-root"');
    const data = html.indexOf('<script id="report-data"');
    assert.ok(root > 0 && data > root);
    assert.ok(/<\/div>\s*<script id="report-data"/.test(html));
    assert.ok(html.includes('data-action="next"'));
    assert.ok(!/<script[^>]+src=/.test(html));
    assert.ok(!/<link[^>]+href="https?:/.test(html));
    const draft = { ...report, verification: { ...report.verification, passed: false } };
    await renderReport(draft, directory, "html", directory, true);
    const preview = await readFile(join(directory, "index.html"), "utf8");
    assert.ok(preview.includes('id="offline-reader-root" data-draft="true"'));
    assert.ok(preview.includes("Draft preview"));
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("the offline browser bundle contains no server renderer or Node built-ins", async () => {
  const result = await build({ entryPoints: ["src/client.ts"], bundle: true, write: false, metafile: true,
    platform: "browser", format: "iife", target: "es2022", jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' } });
  assert.equal(result.errors.length, 0);
  for (const path of Object.keys(result.metafile!.inputs)) {
    assert.ok(!/react-dom.*server|node:(?:fs|path|stream)/.test(path), path);
  }
});
