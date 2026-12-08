import { readFile, writeFile } from "node:fs/promises";
import { relative, join } from "node:path";
import type { EvaluationResult } from "./schema.js";
import { saveJSON } from "../runtime/files.js";

const escape = (value: unknown): string => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
export async function readEvaluation(file: string): Promise<EvaluationResult> {
  const value = JSON.parse(await readFile(file, "utf8")) as EvaluationResult;
  if (value.version !== 1 || typeof value.suiteSha256 !== "string" || !Array.isArray(value.cases)
    || value.cases.some(item => !item.id || !item.checks || !item.telemetry)) throw new Error("Invalid evaluation baseline: expected version 1 results");
  return value;
}
export async function writeEvaluation(result: EvaluationResult, directory: string): Promise<void> {
  await saveJSON(join(directory, "evaluation.json"), result);
  await saveJSON(join(directory, "human-review.template.json"), { version: 1,
    cases: result.cases.filter(item => item.reportSha256 && item.htmlSha256).map(item => ({ id: item.id, reportSha256: item.reportSha256, htmlSha256: item.htmlSha256,
      reviewer: "", evidence: "not_run", method: "not_run", desktop: "not_run", mobile: "not_run", notes: "" })) });
  const link = (file: string, label: string) => `<a href="${escape(relative(directory, file).split("\\").join("/"))}">${escape(label)}</a>`;
  const rows = result.cases.map(item => `<tr><th>${escape(item.title)}<small>${escape(item.id)} · ${escape(item.mode)} · ${escape(item.tags.join(", "))}</small></th>
${[item.checks.integrity, item.checks.structure, item.checks.semantic, item.checks.browser, item.checks.human].map(value => `<td class="${value.status}">${escape(value.status)}<details><summary>说明</summary>${value.notes.map(note => `<p>${escape(note)}</p>`).join("")}</details></td>`).join("")}
<td>${item.telemetry.durationMs === null ? "未记录" : `${(item.telemetry.durationMs / 1000).toFixed(1)} 秒`}<small>输入 ${item.telemetry.usage?.reportedRequests ? (item.telemetry.usage.unmeteredRequests ? "≥" : "") + item.telemetry.usage.inputTokens.toLocaleString("en-US") : "--"} / 输出 ${item.telemetry.usage?.reportedRequests ? (item.telemetry.usage.unmeteredRequests ? "≥" : "") + item.telemetry.usage.outputTokens.toLocaleString("en-US") : "--"}</small><small>修正 ${item.telemetry.revisions ?? "--"} · ${escape(item.telemetry.convergence)}</small></td>
<td>${item.htmlFile ? link(item.htmlFile, "阅读产物") : ""} ${item.reportFile ? link(item.reportFile, "报告 JSON") : ""}${item.browser?.viewports.flatMap(view => (view.screenshots ?? [{ kind: "method", file: view.screenshot }]).map(shot => `<p>${link(shot.file, `${view.name} · ${{ method: "方法", results: "实验", evidence: "证据" }[shot.kind] ?? shot.kind}`)}</p>`)).join("") ?? ""}${item.failure ? `<p>${escape(item.failure.category)} / ${escape(item.failure.stage)}: ${escape(item.failure.message)}</p>` : ""}</td></tr>`).join("");
  const percentage = (value: { passed: number; total: number; rate: number | null }) => value.rate === null ? "未评估" : `${value.passed}/${value.total} (${(value.rate * 100).toFixed(1)}%)`;
  const summary = result.summary;
  const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>VisPaper 质量评测</title>
<style>body{font:14px/1.7 system-ui,sans-serif;color:#203c35;background:#f7f8f4;margin:32px}main{max-width:1500px;margin:auto}h1{font-size:28px}table{border-collapse:collapse;width:100%;background:white}th,td{text-align:left;vertical-align:top;padding:12px;border:1px solid #d5ded5}th{min-width:200px}small{display:block;color:#64756d}a{color:#246750}details{max-width:270px}summary{cursor:pointer}.scroll{overflow-x:auto}.fail{background:#fff0eb}.pass{background:#edf6ee}.not_run{color:#6f776e}.note{padding:16px;background:#eaf0e9}code{overflow-wrap:anywhere}</style>
<main><h1>VisPaper 质量评测</h1><p>${escape(result.suite)} · ${escape(result.createdAt)} · 版本 ${escape(result.environment.version)} · 提交 ${escape(result.environment.revision ?? "未记录")}</p>
<p class="note">结构校验、模型语义审查、浏览器自动检查和人工阅读判断分别记录。not_run 表示尚未评估。截图与交互检查不能代替人工视觉判断；快照复查耗时不能用作模型生成耗时。报告完整质量通过 ${summary.qualityPassed}/${summary.qualityTotal}，质量待评估 ${summary.qualityIncomplete}；预期拒绝样本另计。</p>
<p>生成完成 ${percentage(summary.generation)} · 结构通过 ${percentage(summary.validation)} · 语义通过 ${percentage(summary.semantic)} · 预期拒绝 ${percentage(summary.expectedRejections)}</p>
<p><a href="evaluation.json">机器可读结果</a> · <a href="human-review.template.json">人工评审表</a></p>
<div class="scroll"><table><thead><tr><th>样本</th><th>输入版本</th><th>结构与证据</th><th>模型语义</th><th>浏览器</th><th>人工阅读</th><th>原生成运行</th><th>产物与问题</th></tr></thead><tbody>${rows}</tbody></table></div>
${result.comparison ? `<h2>与基线比较</h2><p>${result.comparison.notes.map(escape).join("<br>")}</p><ul>${result.comparison.changes.map(change => `<li>${escape(change.id)} · ${escape(change.kind)} · ${escape(change.detail)}</li>`).join("")}</ul>` : ""}</main></html>`;
  await writeFile(join(directory, "index.html"), html);
}
