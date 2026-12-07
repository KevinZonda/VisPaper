import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { startBridge } from "../dist/local/bridge.js";
import { normalizeConfig } from "../dist/agent/config.js";
import { createComponentsDemo } from "../dist/fixtures/components-demo.js";
import { LocalLibrary } from "../dist/local/library.js";

const output = resolve(process.argv[2] ?? "output/qa-workspace");
await mkdir(output, { recursive: true });
const run = await mkdtemp(join(output, "run-")), state = join(run, "state");
const report = await createComponentsDemo(join(run, "fixture"), "json");
const library = new LocalLibrary(state);
await library.add(report);
const variant = structuredClone(report); variant.reader.language = "en"; variant.narrative.title = "QA English reading fixture";
await library.add(variant);
const releases = new Map(), started = []; let running = 0, peak = 0, calls = 0;
const execute = async task => {
  calls++; running++; peak = Math.max(peak, running); started.push(task.input);
  task.log("analysis: fictional browser test executor; no model call");
  try {
    await new Promise((done, reject) => { releases.set(task.input, done); task.signal.addEventListener("abort", () => reject(new Error("Cancelled")), { once: true }); });
    const result = structuredClone(report); result.narrative.title = `QA generated fixture ${new URL(task.input).pathname}`;
    await mkdir(task.output, { recursive: true }); await writeFile(join(task.output, "report.portable.json"), JSON.stringify(result));
  } finally { running--; }
};
const options = { config: normalizeConfig([]), output: join(run, "jobs"), stateDirectory: state, generate: true, execute };
let bridge = await startBridge(options);
const base = process.env.VISPAPER_WEBBRIDGE ?? "http://127.0.0.1:10086";
async function call(action, args = {}) {
  const response = await fetch(`${base}/command`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, args, session: "vispaper-workspace" }) });
  const result = await response.json(); if (!result.ok) throw new Error(JSON.stringify(result.error)); return result.data;
}
async function evaluate(code) { return (await call("evaluate", { code: `(() => { ${code} })()` })).value; }
async function wait(check, label) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) { if (await check()) return; await new Promise(done => setTimeout(done, 100)); }
  throw new Error(`Timed out: ${label}`);
}
const flatten = tree => tree.flatMap(item => [item, ...flatten(item.children ?? [])]);
async function click(name) {
  const item = flatten((await call("snapshot")).tree).find(item => item.role === "button" && item.name === name);
  assert.ok(item?.ref, `Visible button ${name}`); await call("click", { selector: item.ref });
}
async function tab(name) {
  const item = flatten((await call("snapshot")).tree).find(item => item.role === "tab" && item.name.startsWith(name));
  assert.ok(item?.ref, `Visible tab ${name}`); await call("click", { selector: item.ref });
}
async function session() { return (await fetch(`${bridge.endpoint}/v1/session`, { headers: { Origin: "https://papervis.kevinzonda.com", Authorization: `Bearer ${bridge.token}` } })).json(); }
try {
  await call("navigate", { url: bridge.localUrl, group_title: "VisPaper 书架与队列验收" });
  await call("cdp", { method: "Emulation.setFocusEmulationEnabled", params: { enabled: true } });
  await call("cdp", { method: "Emulation.setDeviceMetricsOverride", params: { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false } });
  await wait(() => evaluate('return !document.querySelector("#workspace-content").hidden && document.querySelectorAll("[data-library-id]").length===2;'), "library connect");
  await evaluate('window.__workspaceErrors=[];addEventListener("error",e=>window.__workspaceErrors.push(e.message));addEventListener("unhandledrejection",e=>window.__workspaceErrors.push(String(e.reason)));return true;');
  await evaluate('window.__readingCalls=[];const originalFetch=window.fetch;window.fetch=async(...args)=>{const result=await originalFetch(...args);if(String(args[0]).includes("/reading"))window.__readingCalls.push({body:args[1]?.body,response:await result.clone().json()});return result;};return true;');
  await call("fill", { selector: "#library-search", value: "QA English" });
  await wait(() => evaluate('return document.querySelectorAll("[data-library-id]").length===1;'), "metadata search");
  const bookId = await evaluate('return document.querySelector("[data-library-id]").dataset.libraryId;');
  await click("打开解读 ↗");
  await wait(() => evaluate('return !document.querySelector("#reader-root").hidden && !document.querySelector("[data-toggle-read]").hidden;'), "reader and history");
  await evaluate('return new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))));');
  await evaluate('document.querySelector("#method").scrollIntoView({behavior:"instant",block:"start"});window.scrollBy({top:180,behavior:"instant"});return true;');
  await wait(async () => (await library.list()).find(entry => entry.id === bookId)?.position?.anchor === "method", "saved reading anchor");
  const before = await evaluate('return document.querySelector("#method").getBoundingClientRect().top;');
  await click("Library");
  await tab("最近阅读");
  await wait(() => evaluate('return !!document.querySelector(".reading-location");'), "recent reading");
  await click("继续阅读 ↗");
  await wait(() => evaluate(`return Math.abs(document.querySelector("#method").getBoundingClientRect().top-(${before}))<20;`), "reading position restored");
  await click("Library");
  await call("click", { selector: `[data-library-id="${bookId}"] [data-reading-complete]` });
  await wait(async () => (await library.list()).find(entry => entry.id === bookId)?.completed, "manual completed state");
  const readingTitle = await evaluate("return document.title;");
  await evaluate('document.querySelector("#bridge-panel").open=true;return true;');
  await call("fill", { selector: 'textarea[name="url"]', value: "https://example.org/qa-a.pdf\nhttps://example.org/qa-b.pdf\nhttps://example.org/qa-c.pdf" });
  await click("加入创建队列");
  await wait(async () => { const value = await session(); return running === 2 && value.queue.waiting === 1; }, "two running one waiting");
  const firstJob = (await session()).jobs.find(job => job.label.includes("qa-a")); assert.ok(firstJob);
  await wait(() => evaluate('return document.querySelectorAll("[data-job-id]").length===3;'), "queue list");
  await evaluate('document.querySelector("#bridge-panel").open=false;document.querySelector("#workspace-panel").scrollIntoView({behavior:"instant",block:"start"});return true;');
  await call("screenshot", { path: join(output, "queue-desktop.png") });
  await click("暂停启动新任务");
  await wait(async () => (await session()).queue.paused, "pause queue");
  await click("移到队首");
  await call("click", { selector: `[data-job-id="${firstJob.id}"] [data-task-action="cancel"]` });
  await wait(() => running === 1, "individual cancel");
  await wait(() => evaluate('return !![...document.querySelectorAll("button")].find(b=>b.textContent==="重试");'), "retry button");
  await click("重试");
  releases.get("https://example.org/qa-b.pdf")();
  await wait(() => running === 0, "paused queue does not start more");
  assert.equal((await session()).queue.waiting, 2);
  await click("继续队列");
  await wait(() => started.length === 4, "resume waiting work");
  releases.get("https://example.org/qa-a.pdf")(); releases.get("https://example.org/qa-c.pdf")();
  await wait(async () => (await session()).jobs.every(job => job.status === "complete"), "all tasks completed");
  await wait(() => evaluate('return document.querySelector("#queue-tab-count").textContent==="0" && document.querySelectorAll(".task-complete").length===3;'), "completed queue rendered");
  assert.equal(await evaluate("return document.title;"), readingTitle, "Completion must preserve the current reader");
  assert.equal(peak, 2);
  await call("cdp", { method: "Emulation.setDeviceMetricsOverride", params: { width: 390, height: 844, deviceScaleFactor: 1, mobile: true } });
  await call("snapshot");
  assert.equal(await evaluate("return document.documentElement.scrollWidth>innerWidth;"), false);
  await call("screenshot", { path: join(output, "queue-mobile.png") });
  await tab("我的论文");
  await wait(() => evaluate('return document.querySelectorAll("[data-library-id]").length===5;'), "completed tasks in shelf");
  await call("screenshot", { path: join(output, "library-mobile.png") });
  assert.deepEqual(await evaluate("return window.__workspaceErrors;"), []);
  await bridge.close(); const callsBefore = calls; bridge = await startBridge(options);
  await call("navigate", { url: bridge.localUrl });
  await wait(() => evaluate('return !document.querySelector("#workspace-content").hidden && document.querySelectorAll("[data-library-id]").length===5;'), "library after restart");
  await tab("最近阅读");
  await wait(() => evaluate('return document.querySelector("#workspace-list").textContent.includes("已读");'), "history after restart");
  assert.equal(calls, callsBefore);
  const record = (await library.list("", true)).find(entry => entry.id === bookId);
  assert.equal(record.position.anchor, "method"); assert.equal(record.completed, true);
  await call("navigate", { url: `${bridge.endpoint}/viewer/` });
  await wait(() => evaluate('return document.querySelectorAll("[data-library-id]").length===5;'), "bare local URL reconnects");
  await call("click", { selector: `[data-library-id="${bookId}"] [data-book-id]` });
  await wait(() => evaluate(`return !document.querySelector("#reader-root").hidden && new URLSearchParams(location.search).get("book")==="${bookId}" && document.querySelector("#method").getBoundingClientRect().top<0;`), "book route and restored position");
  const positionBeforeReload = await evaluate('return document.querySelector("#method").getBoundingClientRect().top;');
  await call("cdp", { method: "Page.reload", params: {} });
  await wait(() => evaluate(`return document.querySelector("#reader-root")?.hidden===false && document.querySelector("[data-toggle-read]")?.hidden===false && Math.abs(document.querySelector("#method").getBoundingClientRect().top-(${positionBeforeReload}))<20;`), "refresh restores the same paper and position");
  await click("Library"); await tab("任务队列");
  await call("cdp", { method: "Page.reload", params: {} });
  await wait(() => evaluate('return document.querySelector("[data-workspace-tab=queue]")?.getAttribute("aria-selected")==="true" && document.querySelectorAll(".task-complete").length===3;'), "refresh restores queue");
  await tab("最近阅读");
  await call("cdp", { method: "Page.reload", params: {} });
  await wait(() => evaluate('return document.querySelector("[data-workspace-tab=recent]")?.getAttribute("aria-selected")==="true" && document.querySelectorAll("[data-library-id]").length===1;'), "refresh restores recent reading");
  assert.equal(calls, callsBefore, "Refreshing must not restart generation");
  const result = { passed: true, peakConcurrency: peak, queuedJobs: 3, executions: calls, individualCancel: true, retry: true,
    search: true, readingPosition: record.position.anchor, manualRead: true, restartRecovery: true, libraryEntries: (await library.list()).length, mobileOverflow: false,
    refresh: { bareUrl: true, reader: true, queue: true, recent: true } };
  await writeFile(join(output, "checks.json"), JSON.stringify(result, null, 2)); console.log(JSON.stringify(result));
} catch (error) {
  console.error(JSON.stringify({ error: String(error), entries: (await library.list()).map(entry => ({ title: entry.title, position: entry.position })), page: await evaluate('return {scrollY,errors:window.__workspaceErrors,status:document.querySelector("#import-status").textContent,readingCalls:window.__readingCalls};') }));
  throw error;
} finally {
  await bridge.close();
  await call("cdp", { method: "Emulation.clearDeviceMetricsOverride", params: {} }).catch(() => {});
  await call("cdp", { method: "Emulation.setFocusEmulationEnabled", params: { enabled: false } }).catch(() => {});
}
