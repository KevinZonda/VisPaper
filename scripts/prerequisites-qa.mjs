import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { startBridge } from "../dist/bridge.js";
import { normalizeConfig } from "../dist/config.js";
import { createComponentsDemo } from "../dist/components-demo.js";
import { PiUsageMeter } from "../dist/usage.js";

const output = resolve("output/qa-prerequisites");
await mkdir(output, { recursive: true });
const run = await mkdtemp(join(output, "run-"));
const report = await createComponentsDemo(join(run, "fixture"), "json");
const known = report.background.concepts[0];
report.analysis.prerequisites[0] = `${known.term}与状态 $s_h$（虚构交互测试）`;
const file = join(run, "fixture/report.portable.json");
await writeFile(file, JSON.stringify(report));
let calls = 0, modelCalls = 0;
const bridge = await startBridge({ config: normalizeConfig([]), output: join(run, "jobs"), report: file, generate: true,
  enrich: async (task, value, index) => {
    task.signal.throwIfAborted(); calls++;
    const meter = new PiUsageMeter();
    meter.add({ input: 500, cacheRead: 500, cacheWrite: 0, output: 100, totalTokens: 1100, cacheReadReported: true });
    task.onUsage(meter.snapshot()); task.log("正在核对来源（虚构交互测试）");
    if (index === 1) await new Promise((_resolve, reject) => task.signal.addEventListener("abort", () => reject(new Error("Cancelled")), { once: true }));
    await new Promise(done => setTimeout(done, 2000));
    meter.add({ input: 200, cacheRead: 800, cacheWrite: 0, output: 200, totalTokens: 1200, cacheReadReported: true });
    task.onUsage(meter.snapshot());
    const evidence = value.analysis.evidence[0];
    return { sources: [{ id: "b1", title: "Fictional prerequisite original paper for browser QA", url: "https://arxiv.org/abs/9999.00001v1", sha256: "f".repeat(64), pages: [{ number: 1, text: "Fictional prerequisite quotation for browser interaction testing." }] }],
      concepts: [{ id: `prerequisite-${index}`, prerequisiteIndex: index, term: "窗口背景与状态", aliases: [], summary: "虚构测试卡：用状态 $s_h$ 表示当前上下文。",
        explanation: "本卡片只用于验证页面交互，公式 $s_{h+1}$ 应正确排版。", relation: "验证背景卡可以在原文旁边展开，并保留阅读位置。", evidenceIds: [evidence.id],
        support: [{ sourceId: "paper", page: evidence.page, quote: evidence.quote }, { sourceId: "b1", page: 1, quote: "Fictional prerequisite quotation for browser interaction testing." }], paperSourceId: "b1" }] };
  }, execute: async task => {
    modelCalls++;
    const meter = new PiUsageMeter();
    meter.add({ input: 2000, cacheRead: 0, cacheWrite: 0, output: 75, totalTokens: 2075, cacheReadReported: false });
    task.onUsage(meter.snapshot());
    const child = structuredClone(report); child.narrative.title = "虚构原论文解读 · 交互测试";
    await mkdir(task.output, { recursive: true }); await writeFile(join(task.output, "report.portable.json"), JSON.stringify(child));
  } });
async function call(action, args = {}) {
  const result = await (await fetch("http://127.0.0.1:10086/command", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, args, session: "vispaper-prerequisites" }) })).json();
  if (!result.ok) throw new Error(JSON.stringify(result.error)); return result.data;
}
async function evaluate(code) { return (await call("evaluate", { code: `(() => { ${code} })()` })).value; }
const flatten = tree => tree.flatMap(item => [item, ...flatten(item.children ?? [])]);
async function click(name) {
  const item = flatten((await call("snapshot")).tree).find(item => item.role === "button" && item.name === name);
  assert.ok(item?.ref, `Visible button ${name}`); await call("click", { selector: item.ref });
}
async function wait(check, label) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) { if (await check()) return; await new Promise(done => setTimeout(done, 100)); }
  throw new Error(`Timed out: ${label}`);
}
const api = path => fetch(`${bridge.endpoint}/v1/${path}`, { headers: { Origin: "https://papervis.kevinzonda.com", Authorization: `Bearer ${bridge.token}` } }).then(response => response.json());
try {
  await call("navigate", { url: bridge.localUrl, newTab: true, group_title: "VisPaper 背景知识验收" });
  await call("cdp", { method: "Emulation.setFocusEmulationEnabled", params: { enabled: true } });
  await call("cdp", { method: "Emulation.setDeviceMetricsOverride", params: { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false } });
  await wait(() => evaluate('return !document.querySelector("#reader-root").hidden && !!document.querySelector(".prerequisites");'), "report opens");
  await evaluate('window.__prerequisiteErrors=[];addEventListener("error",e=>window.__prerequisiteErrors.push(e.message));addEventListener("unhandledrejection",e=>window.__prerequisiteErrors.push(String(e.reason)));document.querySelector(".prerequisites").open=true;document.querySelector(".prerequisites").scrollIntoView({block:"center"});return true;');
  assert.ok(await evaluate('return !!document.querySelector(".prerequisites math msub");'));
  await click(known.term);
  assert.equal(calls, 0);
  assert.ok(await evaluate(`return !document.querySelector('[data-concept-card="${known.id}"]').hidden;`));
  await click("关闭");
  await click("补充解释 ↗");
  await evaluate('window.__prerequisiteTop=document.querySelector(".prerequisites").getBoundingClientRect().top;return true;');
  assert.equal(calls, 0);
  await click("补充解释");
  await wait(() => evaluate('return document.querySelector("[data-prerequisite-card] [data-token-usage]").textContent==="In: 1,000 (Cache 50.0%), Out: 100";'), "live structured usage");
  await wait(() => evaluate('return !!document.querySelector("[data-concept-card=prerequisite-0]");'), "enriched card");
  assert.equal(calls, 1);
  assert.equal(await evaluate('return document.querySelector("[data-concept-card=prerequisite-0] [data-token-usage]").textContent;'), "In: 2,000 (Cache 65.0%), Out: 300");
  assert.ok(await evaluate('return !!document.querySelector("[data-concept-card=prerequisite-0] math msub");'));
  await call("screenshot", { path: join(output, "card-desktop.png") });
  await click("关闭");
  await wait(() => evaluate('return Math.abs(document.querySelector(".prerequisites").getBoundingClientRect().top-window.__prerequisiteTop)<5;'), "reading position preserved");
  await click("查看解释 ↗"); assert.equal(calls, 1);
  await click("解读原论文");
  await wait(() => evaluate('return document.querySelector("[data-explain-concept=prerequisite-0]").textContent==="打开原论文解读";'), "child explanation");
  assert.equal(await evaluate('return document.querySelector("[data-concept-card=prerequisite-0] [data-token-usage]").textContent;'), "In: 2,000 (Cache --), Out: 75");
  await click("打开原论文解读");
  await wait(() => evaluate('return document.querySelector("#reader-root h1").textContent.includes("虚构原论文解读");'), "child opens");
  await click("← 返回上篇论文");
  await wait(() => evaluate('return !!document.querySelector("[data-concept-card=prerequisite-0]");'), "parent restores card");
  assert.equal(modelCalls, 1);
  const session = await api("session"), libraryId = session.initialLibraryId;
  assert.equal(session.jobs[0].piUsage.inputTokens, 2000);
  assert.equal((await api("library")).entries.length, 2);
  assert.ok((await api(`library/${libraryId}/report`)).background.concepts.some(card => card.prerequisiteIndex === 0));
  await evaluate('document.querySelector(".prerequisites").open=true;document.querySelector(".prerequisites").scrollIntoView({block:"center"});return true;');
  await click("补充解释 ↗"); await click("补充解释");
  await wait(async () => calls === 2, "cancel task starts");
  await click("取消任务");
  await wait(() => evaluate('return document.querySelectorAll("[data-prerequisite-card]")[1].querySelector("[data-prerequisite-status]").textContent.includes("取消");'), "cancel visible");
  await click("关闭");
  await call("cdp", { method: "Emulation.setDeviceMetricsOverride", params: { width: 390, height: 844, deviceScaleFactor: 1, mobile: true } });
  await evaluate('document.querySelector(".prerequisites").scrollIntoView({block:"center"});return true;');
  await call("screenshot", { path: join(output, "prerequisites-mobile.png") });
  await click("查看解释 ↗");
  assert.ok(await evaluate('const box=document.querySelector("#concept-dialog").getBoundingClientRect();return box.width<=innerWidth&&box.left>=0&&box.right<=innerWidth+1;'));
  await call("screenshot", { path: join(output, "card-mobile.png") });
  await click("关闭"); await click("书架");
  const queueTab = flatten((await call("snapshot")).tree).find(item => item.role === "tab" && item.name.startsWith("任务队列"));
  assert.ok(queueTab?.ref); await call("click", { selector: queueTab.ref });
  await wait(() => evaluate('return [...document.querySelectorAll("#workspace-list [data-token-usage]")].filter(el=>!el.hidden).length===3;'), "saved queue usage");
  assert.ok(await evaluate('return [...document.querySelectorAll("#workspace-list [data-token-usage]")].some(el=>el.textContent==="In: 2,000 (Cache 65.0%), Out: 300");'));
  await call("screenshot", { path: join(output, "token-queue-mobile.png") });
  assert.deepEqual(await evaluate("return window.__prerequisiteErrors;"), []);
  console.log(JSON.stringify({ passed: true, enrichCalls: calls, originalPaperCalls: modelCalls, libraryEntries: (await api("library")).entries.length, screenshots: output }));
} finally {
  await call("cdp", { method: "Emulation.clearDeviceMetricsOverride", params: {} }).catch(() => {});
  await call("cdp", { method: "Emulation.setFocusEmulationEnabled", params: { enabled: false } }).catch(() => {});
  await bridge.close();
}
