import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { startBridge } from "../dist/local/bridge.js";
import { normalizeConfig } from "../dist/agent/config.js";

const output = resolve(process.argv[2] ?? "output/qa-guide"); await mkdir(output, { recursive: true });
const state = await mkdtemp(join(output, "state-"));
const bridge = await startBridge({ config: normalizeConfig([]), output: join(state, "jobs"), stateDirectory: state,
  report: resolve("output/gpo-guide/report.portable.json"), generate: false });
const base = process.env.VISPAPER_WEBBRIDGE ?? "http://127.0.0.1:10086";
async function call(action, args = {}) {
  const response = await fetch(`${base}/command`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, args, session: "vispaper-workspace" }) });
  const result = await response.json(); if (!result.ok) throw new Error(JSON.stringify(result.error)); return result.data;
}
async function evaluate(code) { return (await call("evaluate", { code: `(() => { ${code} })()` })).value; }
async function wait(code, label) {
  for (let i = 0; i < 100; i++) { if (await evaluate(code)) return; await new Promise(done => setTimeout(done, 100)); }
  throw new Error(`Timed out: ${label}`);
}
const flat = tree => tree.flatMap(item => [item, ...flat(item.children ?? [])]);
async function click(name) {
  const button = flat((await call("snapshot")).tree).find(item => (item.role === "button" || item.role === "link") && item.name === name);
  assert.ok(button?.ref, name); await call("click", { selector: button.ref });
}
async function scroll(selector) { await evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({behavior:"instant",block:"start"});return true;`); }
try {
  await call("navigate", { url: bridge.localUrl });
  await call("cdp", { method: "Emulation.setFocusEmulationEnabled", params: { enabled: true } });
  await call("cdp", { method: "Emulation.setDeviceMetricsOverride", params: { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false } });
  await wait('return !!document.querySelector("[data-method-walkthrough]");', "reader mounted");
  await evaluate('window.__guideErrors=[];addEventListener("error",e=>window.__guideErrors.push(e.message));addEventListener("unhandledrejection",e=>window.__guideErrors.push(String(e.reason)));return true;');
  const visibleNodes = () => evaluate('return [...document.querySelectorAll(".lineage-board [data-lineage-node]")].filter(node=>!node.hidden).length;');
  assert.equal(await visibleNodes(), 5);
  await scroll(".lineage"); await call("screenshot", { path: join(output, "domains-desktop.png") });
  await click("展开研究背景 · 2"); assert.equal(await visibleNodes(), 7);
  await call("screenshot", { path: join(output, "two-hop-desktop.png") });
  await click("强化学习");
  assert.equal(await evaluate('return document.querySelectorAll(".lineage-board .domain-match").length;'), 5);
  assert.equal(await evaluate('return document.querySelector(".lineage-board [data-lineage-node=satori]").classList.contains("domain-match");'), false);
  await click("直接关联 · 1 跳"); assert.equal(await visibleNodes(), 5);
  await click("PPO → GPO 用于在线训练分支");
  await click("在方法里看怎么用 ↗");
  assert.equal(await evaluate('return document.querySelector(".method-step:not([hidden])").id;'), "method-step-online");
  await call("click", { selector: "[data-method-next]" });
  assert.equal(await evaluate('return document.querySelector(".method-step:not([hidden])").id;'), "method-step-offline");
  await call("click", { selector: "[data-method-prev]" });
  await call("click", { selector: "[data-method-all]" }); assert.equal(await evaluate('return document.querySelectorAll(".method-step:not([hidden])").length;'), 6);
  await call("click", { selector: "[data-method-all]" }); assert.equal(await evaluate('return document.querySelectorAll(".method-step:not([hidden])").length;'), 1);
  await scroll(".method-step-nav"); await call("screenshot", { path: join(output, "method-desktop.png") });
  await call("click", { selector: ".method-technical > summary" });
  assert.equal(await evaluate('return document.querySelector(".method-technical").open && !!document.querySelector(".method-technical math");'), true);
  await call("click", { selector: ".method-technical > summary" });
  await scroll("#method-step-online");
  await new Promise(done => setTimeout(done, 1100));
  const positionBefore = await evaluate('return document.querySelector("#method-step-online").getBoundingClientRect().top;');
  assert.deepEqual(await evaluate('return window.__guideErrors;'), []);
  await call("cdp", { method: "Page.reload", params: {} });
  await wait(`return document.querySelector("#method-step-online")?.hidden===false && Math.abs(document.querySelector("#method-step-online").getBoundingClientRect().top-(${positionBefore}))<20;`, "selected method step after reload");
  await call("cdp", { method: "Emulation.setDeviceMetricsOverride", params: { width: 390, height: 844, deviceScaleFactor: 1, mobile: true } });
  await scroll("#method-step-online");
  assert.equal(await evaluate('return document.documentElement.scrollWidth>innerWidth;'), false);
  await call("screenshot", { path: join(output, "method-mobile.png") });
  await scroll(".lineage"); await call("screenshot", { path: join(output, "domains-mobile.png") });
  assert.equal(await evaluate('return document.documentElement.scrollWidth>innerWidth;'), false);
  const result = { passed: true, domains: 3, directNodes: 5, expandedNodes: 7, methodSteps: 6, domainHighlight: true,
    relationToMethod: true, technicalDetails: true, methodStepAfterRefresh: "online", mobileOverflow: false, liveModelCalls: 0 };
  await writeFile(join(output, "checks.json"), JSON.stringify(result, null, 2)); console.log(JSON.stringify(result));
} finally {
  await bridge.close();
  await call("cdp", { method: "Emulation.clearDeviceMetricsOverride", params: {} }).catch(() => {});
  await call("cdp", { method: "Emulation.setFocusEmulationEnabled", params: { enabled: false } }).catch(() => {});
}
