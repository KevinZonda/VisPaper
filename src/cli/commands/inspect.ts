import { resolve, dirname, join } from "node:path";
import { mkdir, readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { parseReport } from "../../core/report.js";
import { compareReports } from "../../core/report-diff.js";
import { renderReport } from "../../export/html.js";
import { createPortableReport } from "../../ingest/portable.js";
import { BrowserEvaluator } from "../../evaluation/browser.js";
import { saveJSON } from "../../runtime/files.js";
import type { CliContext } from "../context.js";

export async function inspectReport(context: CliContext, source?: string, quiet = false) {
  if (!source) throw new Error("Provide a report.json path");
  const input = resolve(source), report = await createPortableReport(parseReport(JSON.parse(await readFile(input, "utf8"))), dirname(input));
  const output = resolve(context.flags.out ?? join(dirname(input), `visual-check-${randomUUID().slice(0, 8)}`));
  await mkdir(output, { recursive: true });
  await renderReport(report, output, "html");
  console.error("正在使用浏览器扩展进行桌面/手机验收；页面保留在 VisPaper 质量评测标签组，可手动关闭。");
  const browser = new BrowserEvaluator("vispaper-quality");
  const result = await browser.inspect(join(output, "index.html"), report, output);
  await saveJSON(join(output, "visual-check.json"), result);
  const passed = !result.errors.length && result.viewports.length === 2 && result.viewports.every(view => Object.values(view.checks).every(Boolean));
  if (!quiet) context.print(`${passed ? "显示检查通过" : "显示检查发现问题"}：${output}\n截图与检查结果已保存；科学含义需单独审查。`, { passed, output, ...result });
  if (!passed) process.exitCode = 1;
  return { passed, output, ...result };
}
export async function diffReports(context: CliContext, before?: string, after?: string): Promise<void> {
  if (!before || !after) throw new Error("Use diff <old-report.json> <new-report.json>");
  const reports = await Promise.all([before, after].map(async file => parseReport(JSON.parse(await readFile(resolve(file), "utf8")))));
  const result = compareReports(reports[0]!, reports[1]!);
  context.print(JSON.stringify(result, null, 2), result);
}
