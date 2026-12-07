import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";

const base = process.env.VISPAPER_WEBBRIDGE ?? "http://127.0.0.1:10086";
const url = process.argv[2] ?? "http://127.0.0.1:4185/VisPaper/";
const portablePath = resolve(process.argv[3] ?? "output/viewer-fixture/report.portable.json");
const output = resolve(process.argv[4] ?? "output/qa-viewer");
await mkdir(output, { recursive: true });
const portable = JSON.parse(await readFile(portablePath, "utf8"));
const teaching = JSON.parse(await readFile("dist/viewer/demo.json", "utf8"));
const malformed = join(output, "invalid.json");
await writeFile(malformed, "{invalid json");
const unbundled = join(output, "unbundled.json");
const incomplete = structuredClone(portable);
incomplete.source.pages[0].image = "assets/page-1.jpg";
await writeFile(unbundled, JSON.stringify(incomplete));

async function call(action, args = {}) {
  const response = await fetch(`${base}/command`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, args, session: "vispaper-viewer" }),
  });
  const result = await response.json();
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.data;
}
async function evaluate(code) {
  return (await call("evaluate", { code: `(() => { ${code} })()` })).value;
}
let fileInputMode = "extension-upload";
async function importFile(path) {
  if (fileInputMode === "extension-upload") {
    try {
      await call("upload", { selector: "#report-file", files: [path] });
      return;
    } catch (error) {
      if (!String(error).includes("per-extension file access")) throw error;
      // Supply our fixture bytes to a browser File; no extension file access is needed.
      fileInputMode = "browser-file-fixture";
      console.log("Extension file access is off; testing the file-input handler with browser File fixtures.");
    }
  }
  const text = await readFile(path, "utf8");
  await evaluate("window.__qaFileParts=[]; return true;");
  for (let i = 0; i < text.length; i += 256000)
    await evaluate(`window.__qaFileParts.push(${JSON.stringify(text.slice(i, i + 256000))}); return true;`);
  await evaluate('const dt=new DataTransfer(); dt.items.add(new File(window.__qaFileParts,"fixture.json",{type:"application/json"})); delete window.__qaFileParts; const input=document.querySelector("#report-file"); input.files=dt.files; input.dispatchEvent(new Event("change",{bubbles:true})); return true;');
}
async function waitFor(code, label) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (await evaluate(code)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out: ${label}`);
}
function flatten(tree) {
  return tree.flatMap(item => [item, ...flatten(item.children ?? [])]);
}
async function clickButton(name) {
  const node = flatten((await call("snapshot")).tree).find(item => item.role === "button" && item.name.includes(name));
  assert.ok(node?.ref, `Button exists: ${name}`);
  await call("click", { selector: node.ref });
}
async function viewport(width, height, mobile) {
  await call("cdp", { method: "Emulation.setDeviceMetricsOverride", params: { width, height, deviceScaleFactor: 1, mobile } });
  await call("snapshot");
  assert.equal(await evaluate("return document.documentElement.scrollWidth > innerWidth;"), false, `No overflow at ${width}px`);
}
async function waitForReport(title) {
  await waitFor(`return document.querySelector("#reader-root h1")?.textContent === ${JSON.stringify(title)};`, "report import");
  await waitFor('return !!document.querySelector("#reader-root .chart svg");', "chart");
}

await call("navigate", { url, newTab: true, group_title: "VisPaper Viewer 验收" });
try {
  await waitFor('return !!document.querySelector("#load-demo");', "landing page");
  await evaluate('window.__viewerErrors=[]; window.addEventListener("error",e=>window.__viewerErrors.push(e.message)); window.addEventListener("unhandledrejection",e=>window.__viewerErrors.push(String(e.reason))); return true;');
  await viewport(1280, 1000, false);
  await call("screenshot", { path: join(output, "home-desktop.png") });
  await viewport(390, 844, true);
  await call("screenshot", { path: join(output, "home-mobile.png") });
  await viewport(1280, 1000, false);
  await clickButton("先读一份示例");
  await waitForReport(teaching.narrative.title);
  await waitFor('return document.querySelectorAll("#reader-root .chart svg").length===3;', "all component charts");
  assert.equal(teaching.version, 2);
  assert.equal(await evaluate('return document.querySelectorAll(".report-table tbody tr").length;'), 2);
  assert.equal(await evaluate('return document.querySelectorAll(".diagram-node").length;'), 4);
  assert.equal(await evaluate('return document.querySelectorAll(".diagram-edge").length;'), 4);
  assert.equal(await evaluate('return document.querySelectorAll(".plot-line .mark-symbol.role-mark path").length;'), 3);
  assert.equal(await evaluate('return document.querySelectorAll(".plot-scatter .mark-symbol.role-mark path").length;'), 3);
  await clickButton("补入后一个邻居");
  assert.equal(await evaluate('return document.querySelector("[data-node-detail=\\"2\\"]").hidden;'), false);
  await clickButton("查看证据 e18");
  assert.equal(await evaluate('return document.querySelector("#evidence-quote").textContent;'), teaching.analysis.evidence.find(e => e.id === "e18").quote);
  await clickButton("关闭");
  for (const [selector, name] of [[".visual-diagram", "diagram"], [".visual-table", "table"], [".plot-line", "line"], [".plot-scatter", "scatter"]]) {
    await evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({behavior:"instant",block:"start"}); return true;`);
    await call("screenshot", { path: join(output, `${name}-desktop.png`) });
  }
  await viewport(390, 844, true);
  for (const [selector, name] of [[".visual-diagram", "diagram"], [".visual-table", "table"], [".visual-plot", "line"]]) {
    await evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({behavior:"instant",block:"start"}); return true;`);
    await call("screenshot", { path: join(output, `${name}-mobile.png`) });
    assert.equal(await evaluate('return document.documentElement.scrollWidth>innerWidth;'), false);
  }
  await viewport(1280, 1000, false);
  await clickButton("下一步");
  assert.match(await evaluate('return document.querySelector(".step-count").textContent;'), /^2 \/ /);

  await call("network", { cmd: "start" });
  await importFile(portablePath);
  await waitForReport(portable.narrative.title);
  assert.equal(await evaluate('return document.querySelectorAll("#reader-root .paper-section").length;'), 6);
  assert.ok(await evaluate('return document.querySelectorAll("#reader-root math").length > 0;'));
  await clickButton("查看证据");
  await waitFor('const img=document.querySelector("#evidence-image"); return document.querySelector("dialog").open && img.naturalWidth>0;', "evidence image");
  assert.equal(await evaluate('return document.querySelector("#evidence-quote").textContent;'), portable.analysis.evidence[0].quote);
  await call("screenshot", { path: join(output, "evidence.png") });
  await clickButton("关闭");
  await evaluate('window.scrollTo({top:0,behavior:"instant"}); return true;');
  await call("screenshot", { path: join(output, "report-desktop.png") });
  await viewport(390, 844, true);
  await call("screenshot", { path: join(output, "report-mobile.png") });
  await evaluate('document.querySelector(".visual-chart").scrollIntoView({behavior:"instant"}); return true;');
  await call("screenshot", { path: join(output, "chart-mobile.png") });

  // A failed import keeps the current paper and exposes an actionable message.
  await importFile(malformed);
  await waitFor('return !document.querySelector("#import-error").hidden;', "malformed JSON error");
  assert.match(await evaluate('return document.querySelector("#import-error").textContent;'), /有效的 JSON/);
  assert.equal(await evaluate('return document.querySelector("#reader-root h1").textContent;'), portable.narrative.title);
  await importFile(unbundled);
  await waitFor('return document.querySelector("#import-error").textContent.includes("vispaper export");', "missing assets message");

  // Exercise the actual drop handler and then reimport the same physical file.
  teaching.narrative.title = "拖入 JSON 测试";
  await evaluate(`const dt=new DataTransfer(); dt.items.add(new File([${JSON.stringify(JSON.stringify(teaching))}],"dropped.json",{type:"application/json"})); document.dispatchEvent(new DragEvent("drop",{dataTransfer:dt,bubbles:true,cancelable:true})); return true;`);
  await waitForReport(teaching.narrative.title);
  await clickButton("下一步");
  assert.match(await evaluate('return document.querySelector(".step-count").textContent;'), /^2 \/ /);
  await importFile(portablePath);
  await waitForReport(portable.narrative.title);
  assert.equal(await evaluate('return document.querySelectorAll("#evidence-dialog").length;'), 1);
  assert.equal(await evaluate('return document.querySelector("#import-error").hidden;'), true);
  await clickButton("查看证据");
  assert.equal(await evaluate('return document.querySelector("#evidence-quote").textContent;'), portable.analysis.evidence[0].quote);
  await clickButton("关闭");

  // Inspect the download Blob without writing a test file into the user's Downloads.
  await evaluate('window.__originalCreateURL=URL.createObjectURL; window.__originalAnchorClick=HTMLAnchorElement.prototype.click; URL.createObjectURL=function(blob){window.__downloadBlob=blob; return window.__originalCreateURL(blob)}; HTMLAnchorElement.prototype.click=function(){}; return true;');
  try {
    await clickButton("下载讲解数据");
    const downloaded = await call("evaluate", { code: '(async()=>{const r=JSON.parse(await window.__downloadBlob.text()); return {title:r.narrative.title,images:r.source.pages.every(p=>!p.image||p.image.startsWith("data:image/"))}})()' });
    assert.equal(downloaded.value.title, portable.narrative.title);
    assert.equal(downloaded.value.images, true);
  } finally {
    await evaluate('URL.createObjectURL=window.__originalCreateURL; HTMLAnchorElement.prototype.click=window.__originalAnchorClick; return true;');
  }
  const requests = (await call("network", { cmd: "list" })).requests;
  assert.deepEqual(requests.filter(r => /^https?:/.test(r.url)), [], "Local import makes no HTTP requests");
  const errors = await evaluate("return window.__viewerErrors;");
  assert.deepEqual(errors, []);
  const checks = { projectSubpath: new URL(url).pathname, desktop: true, mobile: true, demo: true, reportVersions: [1, 2], multiBlock: true, table: true, line: true, scatter: true, diagram: true, tableCellEvidence: true, diagramNodeSelection: true, fileImport: true, fileInputMode, dragImport: true, reimport: true, malformedJson: true, missingAssets: true, flow: true, chart: true, equation: true, evidenceImage: true, portableDownload: true, importHttpRequests: 0, browserErrors: errors };
  await writeFile(join(output, "checks.json"), JSON.stringify(checks, null, 2));
  console.log(JSON.stringify(checks, null, 2));
} finally {
  await call("network", { cmd: "stop" });
  await call("cdp", { method: "Emulation.clearDeviceMetricsOverride", params: {} });
  await evaluate('window.scrollTo({top:0,behavior:"instant"}); return true;');
}
