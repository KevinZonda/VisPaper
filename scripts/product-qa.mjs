import assert from "node:assert/strict";
import { mkdir, mkdtemp } from "node:fs/promises";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { startBridge } from "../dist/local/bridge.js";
import { LocalLibrary } from "../dist/local/library.js";
import { normalizeConfig } from "../dist/agent/config.js";
import { createComponentsDemo } from "../dist/fixtures/components-demo.js";
import { PiUsageMeter } from "../dist/core/usage.js";
import { runProcess } from "../dist/runtime/process.js";

const output = resolve(process.argv[2] ?? "output/qa-product");
await mkdir(output, { recursive: true });
const run = await mkdtemp(join(output, "run-")), state = join(run, "state");
const report = await createComponentsDemo(join(run, "fixture"), "json");
const entry = await new LocalLibrary(state).add(report);
let explanations = 0, equations = 0, revisions = 0, cancelled = 0;
const bridge = await startBridge({ config: normalizeConfig([{ pipeline: { review: "codex" } }]),
  output: join(run, "jobs"), stateDirectory: state, generate: true,
  execute: async task => {
    const runId = randomUUID();
    for (const [index, event] of [{ type: "stage_start", stage: "analysis" }, { type: "checkpoint_saved", stage: "analysis" },
      { type: "stage_complete", stage: "analysis" }, { type: "stage_start", stage: "review" },
      { type: "review_end", stage: "review", errors: 1, warnings: 0, issues: [{ sectionId: "results", message: "虚构测试：比较口径需要修正。", category: "comparison", blocking: true }] }].entries())
      await task.onEvent?.({ ...event, runId, sequence: index + 1, at: new Date().toISOString() });
    throw new Error("Review requires correction: 虚构测试比较口径");
  },
  assist: async (task, original, selection) => {
    const meter = new PiUsageMeter(); meter.add({ input: 500, cacheRead: 500, cacheWrite: 0, output: 100, totalTokens: 1100, cacheReadReported: true });
    task.onUsage(meter.snapshot()); task.log("虚构测试：正在核对所选内容与出处。");
    if (selection.instruction === "cancel-fixture") {
      await new Promise((_resolve, reject) => task.signal.addEventListener("abort", () => { cancelled++; reject(new Error("Cancelled")); }, { once: true }));
    }
    await new Promise(done => setTimeout(done, 120)); task.signal.throwIfAborted();
    if (selection.action === "rewrite") {
      revisions++; const next = structuredClone(original); next.generatedAt = new Date().toISOString();
      next.narrative.sections.find(section => section.id === selection.sectionId).title += " · 浏览器验收新版本";
      return { report: next };
    }
    selection.action === "equation" ? equations++ : explanations++;
    return { answer: { title: selection.action === "equation" ? "虚构公式展开" : "虚构段落解释",
      paragraphs: ["本段只用于浏览器交互验收，状态 $s_h$ 与下一步 $s_{h+1}$ 应正确排版。"],
      evidenceIds: [original.analysis.evidence[0].id], pedagogical: true, limitations: ["虚构验收数据，不代表真实论文结论。"] } };
  } });
const base = process.env.VISPAPER_WEBBRIDGE ?? "http://127.0.0.1:10086";
async function call(action, args = {}) {
  const result = await (await fetch(`${base}/command`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, args, session: "vispaper-product" }) })).json();
  if (!result.ok) throw new Error(JSON.stringify(result.error)); return result.data;
}
async function evaluate(code) { const result = await call("evaluate", { code: `(() => { ${code} })()` }); if (result.type === "error") throw new Error(String(result.value)); return result.value; }
async function wait(code, label) { for (let i = 0; i < 160; i++) { if (await evaluate(code)) return; await new Promise(done => setTimeout(done, 100)); } throw new Error(`Timed out: ${label}`); }
const flatten = tree => tree.flatMap(item => [item, ...flatten(item.children ?? [])]);
async function click(name) { const target = flatten((await call("snapshot")).tree).find(item => (item.role === "button" || item.role === "tab") && item.name === name); assert.ok(target?.ref, `Visible control: ${name}`); await call("click", { selector: target.ref }); }
const api = async (path, init = {}) => {
  const response = await fetch(`${bridge.endpoint}/v1/${path}`, { ...init, headers: { Origin: bridge.endpoint, Authorization: `Bearer ${bridge.token}`, "Content-Type": "application/json" } });
  const result = await response.json(); assert.ok(response.ok, JSON.stringify(result)); return result;
};
try {
  const failed = await api("jobs", { method: "POST", body: JSON.stringify({ url: "https://arxiv.org/pdf/9999.00001v1" }) });
  await call("navigate", { url: `${bridge.endpoint}/viewer/?tab=queue&job=${failed.id}`, newTab: true, group_title: "VisPaper 产品验收" });
  await call("cdp", { method: "Emulation.setFocusEmulationEnabled", params: { enabled: true } });
  await call("cdp", { method: "Emulation.setDeviceMetricsOverride", params: { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false } });
  await wait(`return !!document.querySelector('[data-task-details="${failed.id}"][open]') && document.body.textContent.includes('比较口径需要修正');`, "job details and review");
  assert.ok(await evaluate("return document.body.textContent.includes('复用') || document.body.textContent.includes('检查点');"));
  await call("screenshot", { path: join(output, "task-details-desktop.png") });
  await call("cdp", { method: "Page.reload", params: {} });
  await wait(`return !!document.querySelector('[data-task-details="${failed.id}"][open]');`, "task detail refresh");
  const cli = resolve("dist/cli.js");
  const shown = await runProcess(process.execPath, [cli, "jobs", "show", failed.id, "--state-dir", state, "--json"]);
  assert.equal(shown.exitCode, 0); assert.equal(JSON.parse(shown.stdout).failure.code, "review");
  const logs = await runProcess(process.execPath, [cli, "jobs", "logs", failed.id, "--state-dir", state, "--json"]);
  assert.equal(logs.exitCode, 0); assert.ok(logs.stdout.includes('"type":"review_end"'));
  const status = await runProcess(process.execPath, [cli, "agent", "status", "--state-dir", state, "--json"]);
  assert.equal(JSON.parse(status.stdout).running, true);
  await click("← 返回任务队列");
  await call("navigate", { url: `${bridge.endpoint}/viewer/?book=${entry.id}` });
  await wait("return !!document.querySelector('#method .reading-tools');", "reader controls");
  await evaluate("document.querySelector('#method .reading-tools').open=true;document.querySelector('#method .reading-tools').scrollIntoView({behavior:'instant'});return true;");
  await click("解释这段");
  await wait("return document.querySelector('#method .reading-answer')?.textContent.includes('虚构段落解释');", "explanation");
  assert.ok(await evaluate("return !!document.querySelector('#method .reading-answer .katex');"));
  await call("screenshot", { path: join(output, "reading-help-desktop.png") });
  await click("展开公式");
  await wait("return document.querySelector('#method .reading-answer')?.textContent.includes('虚构公式展开');", "equation");
  await evaluate("document.querySelector('#method .reading-tool-actions .citation').click();return true;");
  await wait("return !!document.querySelector('#evidence-dialog[open]');", "source evidence");
  await click("关闭");
  await evaluate("document.querySelector('#method .reading-rewrite').open=true;return true;");
  await call("fill", { selector: "#method .reading-rewrite textarea", value: "cancel-fixture" });
  await click("生成并审查新版本"); await wait("return document.body.textContent.includes('取消补充任务');", "cancel button");
  await click("取消补充任务");
  await wait("return !document.querySelector('#method .reading-rewrite button').disabled;", "cancellation complete");
  await call("fill", { selector: "#method .reading-rewrite textarea", value: "用更清楚的方式讲解本节，保留其余章节。" });
  await click("生成并审查新版本");
  await wait("return !![...document.querySelectorAll('button')].find(button=>button.textContent==='打开新版本');", "revision saved");
  await click("打开新版本");
  await wait("return document.querySelector('#method h2')?.textContent.includes('浏览器验收新版本');", "revision reader");
  const entries = (await api("library")).entries, next = entries.find(item => item.id !== entry.id);
  assert.ok(next);
  await call("navigate", { url: `${bridge.endpoint}/viewer/?tab=library` });
  await wait(`return !!document.querySelector('[data-library-id="${next.id}"] .version-history');`, "version history");
  await evaluate(`document.querySelector('[data-library-id="${next.id}"] .version-history summary').click();return true;`);
  await wait("return !![...document.querySelectorAll('button')].find(button=>button.textContent==='与当前版本比较');", "version list");
  await click("与当前版本比较");
  await wait("return !!document.querySelector('.version-diff details');", "version comparison");
  await call("cdp", { method: "Emulation.setDeviceMetricsOverride", params: { width: 390, height: 844, deviceScaleFactor: 1, mobile: true } });
  await evaluate("document.querySelector('.version-diff').scrollIntoView({behavior:'instant'});return true;");
  assert.ok(await evaluate("return document.documentElement.scrollWidth<=innerWidth+1;"));
  await call("screenshot", { path: join(output, "version-diff-mobile.png") });
  await call("navigate", { url: `${bridge.endpoint}/viewer/?book=${next.id}` });
  await wait("return !!document.querySelector('#method .reading-tools');", "mobile reader");
  await evaluate("document.querySelector('#method .reading-tools').open=true;document.querySelector('#method .reading-tools').scrollIntoView({behavior:'instant'});return true;");
  assert.ok(await evaluate("return document.documentElement.scrollWidth<=innerWidth+1;"));
  await call("screenshot", { path: join(output, "reading-help-mobile.png") });
  assert.equal(explanations, 1); assert.equal(equations, 1); assert.equal(revisions, 1); assert.equal(cancelled, 1);
  console.log(JSON.stringify({ passed: true, taskDetailRefresh: true, cliInspection: true, explanations, equations, revisions, cancelled, versions: entries.length, mobileOverflow: false, liveModelCalls: 0, screenshots: output }));
} finally {
  await call("cdp", { method: "Emulation.clearDeviceMetricsOverride", params: {} }).catch(() => {});
  await call("cdp", { method: "Emulation.setFocusEmulationEnabled", params: { enabled: false } }).catch(() => {});
  await bridge.close();
}
