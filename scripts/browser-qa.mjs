import assert from "node:assert/strict";
import { resolve } from "node:path";
import { mkdir, writeFile } from "node:fs/promises";

const base = process.env.VISPAPER_WEBBRIDGE ?? "http://127.0.0.1:10086";
const url = process.argv[2] ?? "http://127.0.0.1:4173";
const output = resolve(process.argv[3] ?? "output/qa");
await mkdir(output, { recursive: true });
async function call(action, args = {}) {
  const response = await fetch(`${base}/command`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, args, session: "vispaper-qa" }),
  });
  const result = await response.json();
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.data;
}
async function evaluate(code) {
  const result = await call("evaluate", { code: `(() => { ${code} })()` });
  return result.value;
}
async function waitFor(code, label) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (await evaluate(code)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for ${label}`);
}
function flatten(tree) {
  return tree.flatMap((item) => [item, ...flatten(item.children ?? [])]);
}
await call("find_tab", { url });
await call("cdp", {
  method: "Emulation.setDeviceMetricsOverride",
  params: { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false },
});
try {
  await call("snapshot");
  await waitFor('return !!document.querySelector(".chart svg");', 'chart render');
  const state = await evaluate(
    'return JSON.stringify({sections:document.querySelectorAll(".paper-section").length,charts:document.querySelectorAll(".chart svg").length,width:innerWidth,overflow:document.documentElement.scrollWidth>innerWidth});',
  );
  const parsed = typeof state === "string" ? JSON.parse(state) : state;
  assert.equal(parsed.sections, 6);
  assert.ok(parsed.charts >= 1);
  assert.equal(parsed.overflow, false);
  const snapshot = await call("snapshot");
  const nodes = flatten(snapshot.tree);
  const first = nodes.find((item) => item.role === "button" && /^01\s/.test(item.name));
  if (first?.ref) await call("click", { selector: first.ref });
  const next = nodes.find(
    (item) => item.role === "button" && item.name.includes("下一步"),
  );
  assert.ok(next?.ref, "Step-through next button exists");
  await call("click", { selector: next.ref });
  const step = await evaluate(
    'return document.querySelector(".step-count").textContent;',
  );
  assert.match(step, /^2 \/ /);
  const citation = nodes.find(
    (item) => item.role === "button" && item.name.includes("查看证据"),
  );
  await call("click", { selector: citation.ref });
  const open = await evaluate('return document.querySelector("dialog").open;');
  assert.equal(open, true);
  await waitFor('const image=document.querySelector("#evidence-image");return image.hidden||image.naturalWidth>0;', 'source image');
  await call("screenshot", { path: resolve(output, "evidence.png") });
  const dialogTree = flatten((await call("snapshot")).tree);
  const close = dialogTree.find(
    (item) => item.role === "button" && item.name === "关闭",
  );
  assert.ok(close?.ref);
  await call("click", { selector: close.ref });
  await evaluate('window.scrollTo({top:0,behavior:"instant"}); return true;');
  await call("screenshot", { path: resolve(output, "desktop.png") });
  await call("cdp", {
    method: "Emulation.setDeviceMetricsOverride",
    params: { width: 390, height: 844, deviceScaleFactor: 1, mobile: true },
  });
  await call("snapshot");
  const mobile = await evaluate(
    "return JSON.stringify({width:innerWidth,overflow:document.documentElement.scrollWidth>innerWidth});",
  );
  const mobileState = typeof mobile === "string" ? JSON.parse(mobile) : mobile;
  assert.equal(mobileState.width, 390);
  assert.equal(mobileState.overflow, false);
  await call("screenshot", { path: resolve(output, "mobile.png") });
  await evaluate(
    'document.querySelector(".visual-chart").scrollIntoView({behavior:"instant"}); return true;',
  );
  await call("snapshot");
  await call("screenshot", { path: resolve(output, "mobile-chart.png") });
  const summary = {
    desktop: parsed,
    mobile: mobileState,
    stepThrough: true,
    evidenceDialog: true,
  };
  await writeFile(
    resolve(output, "checks.json"),
    JSON.stringify(summary, null, 2),
  );
  console.log(JSON.stringify(summary, null, 2));
} finally {
  await call("cdp", {
    method: "Emulation.clearDeviceMetricsOverride",
    params: {},
  });
  await evaluate('window.scrollTo({top:0,behavior:"instant"}); return true;');
}
