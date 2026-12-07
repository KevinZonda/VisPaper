import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";

const url = process.argv[2] ?? "http://127.0.0.1:4185";
const output = resolve(process.argv[3] ?? "output/qa-overview");
const base = process.env.VISPAPER_WEBBRIDGE ?? "http://127.0.0.1:10086";
await mkdir(output, { recursive: true });
async function call(action, args = {}) {
  const response = await fetch(`${base}/command`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, args, session: "vispaper-overview" }) });
  const result = await response.json();
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.data;
}
async function evaluate(code) { return (await call("evaluate", { code: `(() => { ${code} })()` })).value; }
const flatten = tree => tree.flatMap(item => [item, ...flatten(item.children ?? [])]);
async function click(name) {
  const buttons = flatten((await call("snapshot")).tree).filter(item => item.role === "button");
  const item = buttons.find(item => item.name === name);
  assert.ok(item?.ref, `Visible button ${name}`);
  await call("click", { selector: item.ref });
}
async function viewport(width, height, mobile) {
  await call("cdp", { method: "Emulation.setDeviceMetricsOverride", params: { width, height, deviceScaleFactor: 1, mobile } });
}
try {
  await call("navigate", { url, newTab: true, group_title: "VisPaper 00 导读验收" });
  await call("snapshot");
  await viewport(1280, 1000, false);
  await evaluate('window.__overviewErrors=[];addEventListener("error",e=>window.__overviewErrors.push(e.message));addEventListener("unhandledrejection",e=>window.__overviewErrors.push(String(e.reason)));document.querySelector("#research-overview").scrollIntoView({behavior:"instant",block:"start"});return true;');
  const initial = JSON.parse(await evaluate('return JSON.stringify({sections:document.querySelectorAll(".paper-section").length,nodes:document.querySelectorAll("[data-lineage-node]").length,edges:document.querySelectorAll("path[data-lineage-edge]").length,authors:document.querySelectorAll(".overview-author").length,overflow:document.documentElement.scrollWidth>innerWidth,nav:document.querySelector(".sidebar a[href=\\"#research-overview\\"]").textContent});'));
  assert.equal(initial.sections, 6);
  assert.equal(initial.nodes, 3);
  assert.equal(initial.edges, 2);
  assert.equal(initial.authors, 4);
  assert.equal(initial.overflow, false);
  assert.ok(initial.nav.includes("00"));
  await call("snapshot");
  await call("screenshot", { path: join(output, "desktop.png") });
  await evaluate('document.querySelector(".lineage").scrollIntoView({behavior:"instant",block:"start"});return true;');
  await call("snapshot");
  await call("screenshot", { path: join(output, "desktop-graph.png") });
  const tree = flatten((await call("snapshot")).tree);
  const ppo = tree.find(item => item.role === "button" && item.name.includes("PPO") && item.name.includes("已有方法"));
  assert.ok(ppo?.ref); await call("click", { selector: ppo.ref });
  assert.ok(await evaluate('return document.querySelector("[data-lineage-node-detail=ppo]").textContent.includes("John Schulman");'));
  await click("查看概念原理与出处 ↗");
  assert.equal(await evaluate('return document.querySelector("#concept-dialog").open;'), true);
  assert.ok(await evaluate('return document.querySelector("[data-concept-card=ppo]").textContent.includes("Proximal Policy Optimization Algorithms");'));
  await call("click", { selector: "#close-concept" });
  const relation = flatten((await call("snapshot")).tree).find(item => item.role === "button" && item.name === "PPO → GPO 用于在线训练分支");
  assert.ok(relation?.ref); await call("click", { selector: relation.ref });
  assert.equal(await evaluate('return document.querySelector("[data-lineage-edge-detail=ppo-branch]").hidden;'), false);
  assert.ok(await evaluate('return document.querySelector("[data-lineage-edge-detail=ppo-branch]").textContent.includes("再使用 PPO 更新策略");'));
  const evidenceName = await evaluate('return document.querySelector("[data-lineage-edge-detail=ppo-branch] [data-evidence]").getAttribute("aria-label");');
  await click(evidenceName);
  assert.equal(await evaluate('return document.querySelector("#evidence-dialog").open;'), true);
  await call("click", { selector: "#close-evidence" });
  // SVG paths have no native click/keyboard activation; verify the explicit handler.
  await evaluate('document.querySelector("path[data-lineage-edge=dpo-branch]").dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}));return true;');
  assert.equal(await evaluate('return document.querySelector("[data-lineage-edge-detail=dpo-branch]").hidden;'), false);
  await viewport(390, 844, true);
  await call("snapshot");
  const mobile = JSON.parse(await evaluate('return JSON.stringify({width:innerWidth,overflow:document.documentElement.scrollWidth>innerWidth,diagramWidth:document.querySelector(".lineage-scroll").clientWidth});'));
  assert.equal(mobile.width, 390); assert.equal(mobile.overflow, false);
  await evaluate('document.querySelector("#research-overview").scrollIntoView({behavior:"instant",block:"start"});return true;');
  await call("snapshot");
  await call("screenshot", { path: join(output, "mobile.png") });
  await evaluate('document.querySelector(".lineage").scrollIntoView({behavior:"instant",block:"start"});return true;');
  await call("snapshot");
  await call("screenshot", { path: join(output, "mobile-graph.png") });
  assert.deepEqual(await evaluate('return window.__overviewErrors;'), []);
  await call("network", { cmd: "start" });
  await click("查看概念原理与出处 ↗").catch(async () => {
    await call("click", { selector: '[data-lineage-node="ppo"]' });
    await click("查看概念原理与出处 ↗");
  });
  assert.equal((await call("network", { cmd: "list" })).count, 0);
  await call("network", { cmd: "stop" });
  await call("click", { selector: "#close-concept" });
  const result = { desktop: initial, mobile, conceptCard: true, relationEvidence: true, keyboardEdge: true, readingCalls: 0, errors: [] };
  await writeFile(join(output, "checks.json"), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
} finally {
  await call("cdp", { method: "Emulation.clearDeviceMetricsOverride", params: {} }).catch(() => {});
}
