import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BridgePanel } from "../src/web/components/bridge-panel.js";
import { createBridgeStore } from "../src/web/components/bridge-state.js";
import { PiUsageMeter } from "../src/core/usage.js";

test("bridge panel server markup contains the pairing and generation controls without a browser", () => {
  const html = renderToStaticMarkup(createElement(BridgePanel, { store: createBridgeStore() }));
  for (const id of ["bridge-panel", "bridge-status", "bridge-connect", "bridge-link", "generate-form", "paper-file", "bridge-route", "generate-submit", "generate-cancel", "bridge-usage", "bridge-logs"])
    assert.ok(html.includes(`id="${id}"`), id);
  assert.ok(/<form id="generate-form" hidden/.test(html));
  assert.ok(html.includes('name="audience"')); assert.ok(html.includes('name="minutes"')); assert.ok(html.includes('name="language"'));
});

test("bridge panel renders token usage separately and escapes metadata and logs", () => {
  const meter = new PiUsageMeter();
  meter.add({ input: 500, cacheRead: 500, cacheWrite: 0, output: 100, totalTokens: 1100, cacheReadReported: true });
  const store = createBridgeStore({ connected: true, generate: true, reader: { audience: '<img src=x onerror="bad()">', minutes: 15, language: "en" },
    message: "<script>message</script>", selectedJob: { id: "job", status: "running", logs: ["Required skills: hidden", "<script>log</script>"], piUsage: meter.snapshot() } });
  const html = renderToStaticMarkup(createElement(BridgePanel, { store }));
  assert.ok(html.includes("↑ 1,000 (c 50.0%) ↓ 100"));
  assert.ok(html.includes("&lt;script&gt;message&lt;/script&gt;")); assert.ok(html.includes("&lt;script&gt;log&lt;/script&gt;"));
  assert.ok(!html.includes("<script>")); assert.ok(!html.includes("Required skills: hidden"));
  assert.ok(!/<form id="generate-form" hidden/.test(html));
});

test("bridge store keeps a stable server snapshot and dispatches the current controller actions", () => {
  const store = createBridgeStore(), initial = store.getSnapshot(); let notifications = 0, connected = "";
  const remove = store.subscribe(() => { notifications++; });
  store.patch({ connected: true, message: "live" });
  assert.notEqual(store.getSnapshot(), initial); assert.equal(store.getServerSnapshot(), initial);
  assert.equal(store.getServerSnapshot().connected, false); assert.equal(notifications, 1);
  store.setActions({ connect: value => { connected = value; }, submit() {}, cancel() {} });
  store.actions.connect("local-link"); assert.equal(connected, "local-link");
  const html = renderToStaticMarkup(createElement(BridgePanel, { store }));
  assert.ok(!html.includes(">live<"), "SSR never leaks a live browser snapshot");
  remove(); store.reset(); assert.equal(notifications, 1); assert.equal(store.getSnapshot().connected, false);
});
