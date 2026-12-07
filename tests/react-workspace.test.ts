import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { WorkspaceView, sortWorkspaceJobs, type WorkspaceActions, type WorkspaceState } from "../src/web/components/workspace.js";
import type { BridgeJob, BridgeSession, LibraryEntry } from "../src/core/bridge-protocol.js";
import { PiUsageMeter } from "../src/core/usage.js";

const actions: WorkspaceActions = {
  show() {}, close() {}, search() {}, openBook() {}, complete() {}, task() {}, pause() {}, concurrency() {},
};
const session = (jobs: BridgeJob[] = []): BridgeSession => ({
  protocol: 2, generate: true, reader: { audience: "test reader", minutes: 12, language: "zh" },
  pipeline: { excerpts: "reader", analysis: "reader", narrative: "writer", review: "reviewer" },
  jobs, queue: { paused: false, concurrency: 2, running: 1, waiting: 1 },
});
const state = (overrides: Partial<WorkspaceState> = {}): WorkspaceState => ({
  session: session(), entries: [], tab: "library", opened: true, query: "", message: "", connected: true, busy: new Set(), ...overrides,
});
const render = (value: WorkspaceState) => renderToStaticMarkup(createElement(WorkspaceView, { state: value, actions }));

test("React workspace escapes imported metadata and preserves reader history controls", () => {
  const book: LibraryEntry = { id: "a".repeat(64), paperId: "b".repeat(64), title: '<script>alert("book")</script>',
    paperTitle: "A paper", authors: ["<img onerror=bad()>"], concepts: ["Q & A"], language: "zh", audience: "test", minutes: 12,
    generatedAt: "2026-12-08", addedAt: "2026-12-08", completed: false, opens: 1,
    position: { anchor: "method", label: "04 本文方法", progress: .42, offset: 0 } };
  const html = render(state({ entries: [book], tab: "recent" }));
  assert.ok(html.includes("&lt;script&gt;")); assert.ok(!html.includes("<script>"));
  assert.ok(html.includes("&lt;img onerror=bad()&gt;"));
  assert.ok(html.includes('data-library-id="' + book.id + '"'));
  assert.ok(html.includes("继续阅读")); assert.ok(html.includes("42%"));
  assert.ok(html.includes('data-completed="true"')); assert.ok(html.includes("标记已读"));
});

test("React task cards expose independent token totals and only valid task actions", () => {
  const meter = new PiUsageMeter(); meter.add({ input: 500, cacheRead: 500, cacheWrite: 0, output: 100, totalTokens: 1100, cacheReadReported: true });
  const jobs: BridgeJob[] = [
    { id: "run", status: "running", logs: ["<script>log</script>"], piUsage: meter.snapshot() },
    { id: "wait", status: "queued", position: 1, logs: [] },
    { id: "fail", status: "failed", error: "Fixture failure", logs: [] },
  ];
  const html = render(state({ session: session(jobs), tab: "queue" }));
  assert.ok(html.includes("↑ 1,000 (c 50.0%) ↓ 100"));
  assert.ok(html.includes('data-task-action="prioritize" data-task-id="wait"'));
  assert.ok(!html.includes('data-task-action="prioritize" data-task-id="run"'));
  assert.ok(html.includes('data-task-action="retry" data-task-id="fail"'));
  assert.ok(html.includes("&lt;script&gt;log&lt;/script&gt;"));
  const readonly = session(jobs); readonly.generate = false;
  const readHtml = render(state({ session: readonly, tab: "queue" }));
  assert.ok(!readHtml.includes("data-task-action="));
  assert.ok(readHtml.includes('id="queue-controls" hidden=""'));
});

test("React queue sorting is stable by task state and queue position without changing the API data", () => {
  const jobs: BridgeJob[] = [
    { id: "complete", status: "complete", logs: [] },
    { id: "second", status: "queued", position: 2, logs: [] },
    { id: "running", status: "running", logs: [] },
    { id: "first", status: "queued", position: 1, logs: [] },
  ];
  assert.deepEqual(sortWorkspaceJobs(jobs).map(job => job.id), ["running", "first", "second", "complete"]);
  assert.equal(jobs[0]!.id, "complete");
  assert.ok(render(state({ query: "missing" })).includes("没有匹配的论文。"));
});
