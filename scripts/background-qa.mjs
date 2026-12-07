import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { startBridge } from "../dist/bridge.js";
import { normalizeConfig } from "../dist/config.js";
import { createComponentsDemo } from "../dist/components-demo.js";
import { renderReport } from "../dist/render.js";

// Local synthetic sources and a fixture executor exercise the complete browser flow without model calls.
const output = resolve(process.argv[2] ?? "output/qa-background");
await mkdir(output, { recursive: true });
const parent = await createComponentsDemo(join(output, "parent"), "json");
const concept = parent.background.concepts.find(item => item.id === "windowed-retrieval");
parent.background.sources = [{ id: "b1", title: "Windowed Retrieval: Fictional Browser Test Source", url: "https://arxiv.org/abs/9999.00001v1", sha256: parent.source.sha256,
  pages: parent.source.pages.map(({ number, text }) => ({ number, text })) }];
concept.paperSourceId = "b1";
concept.support = concept.support.map(item => ({ ...item, sourceId: "b1" }));
await writeFile(join(output, "parent/report.json"), JSON.stringify(parent));
await renderReport(parent, join(output, "parent"));
const child = structuredClone(parent);
child.narrative.title = "原论文解读 · 浏览器验收";
child.background = { sources: [], concepts: [] };
let executions = 0;
const bridge = await startBridge({ config: normalizeConfig([]), output: await mkdtemp(join(output, "jobs-")), report: join(output, "parent/report.json"), generate: true,
  execute: async task => {
    executions++;
    if (executions === 1) await new Promise((_, reject) => {
      if (task.signal.aborted) return reject(new Error("Cancelled"));
      task.signal.addEventListener("abort", () => reject(new Error("Cancelled")), { once: true });
    });
    await mkdir(task.output, { recursive: true });
    await writeFile(join(task.output, "report.portable.json"), JSON.stringify(child));
  } });
const offline = createServer(async (_request, response) => { response.setHeader("Content-Type", "text/html; charset=utf-8"); response.end(await readFile(join(output, "parent/index.html"))); });
await new Promise(resolve => offline.listen(0, "127.0.0.1", resolve));
const base = process.env.VISPAPER_WEBBRIDGE ?? "http://127.0.0.1:10086";
async function call(action, args = {}) {
  const response = await fetch(`${base}/command`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, args, session: "vispaper-viewer" }) });
  const result = await response.json(); if (!result.ok) throw new Error(JSON.stringify(result.error)); return result.data;
}
async function evaluate(code) { return (await call("evaluate", { code: `(() => { ${code} })()` })).value; }
async function waitFor(code, label) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) { if (await evaluate(code)) return; await new Promise(resolve => setTimeout(resolve, 100)); }
  throw new Error(`Timed out: ${label}`);
}
async function viewport(width, height, mobile) {
  await call("cdp", { method: "Emulation.setDeviceMetricsOverride", params: { width, height, deviceScaleFactor: 1, mobile } });
}
const flatten = tree => tree.flatMap(item => [item, ...flatten(item.children ?? [])]);
async function click(name) {
  const button = flatten((await call("snapshot")).tree).find(item => item.role === "button" && item.name === name);
  assert.ok(button?.ref, `Visible button: ${name}`); await call("click", { selector: button.ref });
}
try {
  await call("navigate", { url: bridge.localUrl, newTab: true, group_title: "VisPaper Viewer 验收" });
  await waitFor('return !!document.querySelector(".concept-term");', "inline concepts");
  await evaluate('window.__knowledgeErrors=[];addEventListener("error",e=>window.__knowledgeErrors.push(e.message));addEventListener("unhandledrejection",e=>window.__knowledgeErrors.push(String(e.reason)));return true;');
  await viewport(1280, 1000, false);
  await call("network", { cmd: "start" });
  await evaluate('document.querySelector("#method").scrollIntoView({behavior:"instant",block:"start"});return true;');
  let parentScroll = await evaluate("return scrollY;");
  await click("窗口方法");
  assert.equal(await evaluate('return document.querySelector("#concept-dialog").open;'), true);
  assert.equal(executions, 0, "Opening a card does not run a model");
  await call("screenshot", { path: join(output, "concept-desktop.png") });
  await click("本文证据 e4 ↗");
  assert.equal(await evaluate('return document.querySelector("#evidence-dialog").open;'), true);
  await call("click", { selector: "#close-evidence" });
  assert.equal(await evaluate('return document.querySelector("#concept-dialog").open;'), true);
  await viewport(390, 844, true);
  await call("screenshot", { path: join(output, "concept-mobile.png") });
  assert.equal(await evaluate('const d=document.querySelector("#concept-dialog");return d.getBoundingClientRect().right<=innerWidth && d.scrollWidth<=d.clientWidth && document.documentElement.scrollWidth<=innerWidth;'), true);
  await click("解读原论文");
  await waitFor('return !document.querySelector("[data-cancel-concept=windowed-retrieval]").hidden;', "cancellable task");
  await click("取消任务");
  await waitFor('return document.querySelector("[data-concept-card=windowed-retrieval] [data-concept-status]").textContent.includes("已取消");', "cancel state");
  await waitFor('return !document.querySelector("[data-explain-concept=windowed-retrieval]").disabled;', "retry after cancel");
  await click("解读原论文");
  await waitFor('return document.querySelector("[data-explain-concept=windowed-retrieval]").textContent.includes("打开原论文解读");', "child ready");
  assert.equal(await evaluate("return document.querySelector('#reader-root h1').textContent;"), parent.narrative.title, "Task completion preserves the current reading");
  parentScroll = await evaluate("return scrollY;");
  await click("打开原论文解读");
  await waitFor(`return document.querySelector("#reader-root h1")?.textContent===${JSON.stringify(child.narrative.title)};`, "child navigation");
  assert.ok(await evaluate('return document.querySelector(".reading-context").textContent.includes("窗口检索");'));
  await click("← 返回上篇论文");
  await waitFor(`return document.querySelector("#reader-root h1")?.textContent===${JSON.stringify(parent.narrative.title)};`, "parent navigation");
  console.log(JSON.stringify({positionExpected:parentScroll,positionActual:await evaluate("return scrollY;"),title:await evaluate("return document.querySelector(\"#reader-root h1\").textContent;")}));
  await waitFor(`return Math.abs(scrollY-${parentScroll})<10;`, "reading position restored");
  await click("窗口方法"); await click("解读原论文");
  await waitFor('return document.querySelector("[data-explain-concept=windowed-retrieval]").textContent.includes("打开原论文解读");', "cached child ready");
  assert.equal(executions, 2, "Completed child is reused; cancelled run is not cached");
  assert.deepEqual(await evaluate("return window.__knowledgeErrors;"), []);
  const network = await call("network", { cmd: "list" });
  await writeFile(join(output, "checks.json"), JSON.stringify({ executions, parentScroll, requests: network.count, desktop: true, mobile: true, cancellation: true, cache: true, backNavigation: true }, null, 2));
  await call("network", { cmd: "stop" });
  await call("navigate", { url: `http://127.0.0.1:${offline.address().port}/` });
  await waitFor('return !!document.querySelector(".concept-term");', "self-contained HTML");
  await call("network", { cmd: "start" });
  await click("窗口方法");
  assert.equal(await evaluate('return document.querySelector("[data-explain-concept=windowed-retrieval]").disabled;'), true);
  assert.equal((await call("network", { cmd: "list" })).count, 0, "Offline cards require no network requests");
  await call("network", { cmd: "stop" });
  console.log(JSON.stringify({ passed: true, executions, output }));
} finally {
  await bridge.close();
  await new Promise(resolve => offline.close(resolve));
  await call("cdp", { method: "Emulation.clearDeviceMetricsOverride", params: {} }).catch(() => {});
}
