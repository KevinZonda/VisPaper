import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createComponentsDemo } from "../src/fixtures/components-demo.js";
import { MethodWalkthroughView } from "../src/reader/components/method.js";
import { methodStepId } from "../src/reader/method-ids.js";
import { mountMethod } from "../src/reader/method-reader.js";
import type { ReportV2 } from "../src/core/schema.js";
import type { MethodWalkthrough } from "../src/core/method-schema.js";

let directory: string, report: ReportV2, guide: MethodWalkthrough;
before(async () => {
  directory = await mkdtemp(join(tmpdir(), "vispaper-react-method-"));
  report = await createComponentsDemo(directory, "json");
  guide = report.narrative.sections.find(section => section.kind === "method")!.walkthrough!;
});
after(async () => { await rm(directory, { recursive: true, force: true }); });
const render = (value = guide, source = report) => renderToStaticMarkup(createElement(MethodWalkthroughView, { guide: value, report: source }));

test("React method walkthrough preserves stable anchors, evidence and initial step accessibility", () => {
  const original = structuredClone({ report, guide }), html = render();
  assert.ok(html.includes('data-react-method=""'));
  assert.ok(html.includes('data-method-walkthrough=""'));
  assert.equal((html.match(/class="method-step"/g) ?? []).length, guide.steps.length);
  for (const [index, step] of guide.steps.entries()) {
    const anchor = methodStepId(step.id);
    assert.ok(html.includes(`id="${anchor}"`));
    assert.ok(html.includes(`aria-controls="${anchor}" aria-pressed="${index === 0}"`));
    assert.ok(html.includes(`data-method-index="${index}"${index ? ' hidden=""' : ">"}`));
    for (const claimId of step.claimIds) {
      for (const id of report.analysis.claims.find(claim => claim.id === claimId)!.evidenceIds) assert.ok(html.includes(`data-evidence="${id}"`));
    }
  }
  assert.ok(html.includes('data-method-prev="" disabled=""'));
  assert.ok(html.includes('data-method-all="" aria-expanded="false"'));
  assert.ok(html.includes("回到刚才的例子"));
  assert.deepEqual({ report, guide }, original);
});

test("method prose uses escaped inline mathematics and retains source versus illustrative labels", () => {
  const modified = structuredClone(guide);
  modified.overview = '<img src=x onerror="bad()"> 状态 $s_h$';
  modified.example.setup = "<script>bad()</script>";
  modified.steps[0]!.input = String.raw`价值 $Q_\pi$`;
  let html = render(modified);
  assert.ok(html.includes("&lt;img")); assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(!/<(?:script|img)\b/.test(html));
  assert.ok(html.includes("<msub>")); assert.ok(html.includes("<mi>π</mi>"));
  modified.example.kind = "illustrative";
  const english = structuredClone(report); english.reader.language = "en";
  html = render(modified, english);
  assert.ok(html.includes("ILLUSTRATIVE EXAMPLE")); assert.ok(html.includes("Show all steps"));
  assert.ok(html.includes('aria-label="Method steps"'));
});

test("legacy method adapter leaves React-owned steps untouched", () => {
  const reactRoot = { hasAttribute: (name: string) => name === "data-react-method", querySelectorAll() { throw new Error("Must not bind native step controls"); } };
  const container = { querySelector: () => reactRoot } as unknown as HTMLElement;
  const cleanup = mountMethod(container, "zh");
  assert.equal(typeof cleanup, "function"); cleanup();
});
