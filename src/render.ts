import { readFile, writeFile, rename } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Report } from "./schema.js";
import { createPortableReport } from "./portable.js";
import { escapeHTML, safeJSON, renderReportForHydration } from "./report-html.js";
export { escapeHTML, safeJSON } from "./report-html.js";

export type OutputFormat = "html" | "json" | "both";

export async function renderReport(
  report: Report,
  output: string,
  format: OutputFormat = "both",
  assetDirectory = output,
  allowDraft = false,
): Promise<void> {
  const portable = await createPortableReport(report, assetDirectory, allowDraft);
  if (format !== "html") {
    const path = join(output, "report.portable.json");
    await writeFile(`${path}.tmp`, JSON.stringify(portable, null, 2));
    await rename(`${path}.tmp`, path);
  }
  if (format === "json") return;
  const css = await readFile(
    fileURLToPath(new URL("./styles.css", import.meta.url)),
    "utf8",
  ).catch(() =>
    readFile(
      fileURLToPath(new URL("../src/styles.css", import.meta.url)),
      "utf8",
    ),
  );
  const bundledFile = fileURLToPath(
    new URL("./client.bundle.js", import.meta.url),
  );
  let client: string;
  try {
    client = await readFile(bundledFile, "utf8");
  } catch {
    const { build } = await import("esbuild");
    const result = await build({
      entryPoints: [fileURLToPath(new URL("./client.ts", import.meta.url))],
      bundle: true,
      write: false,
      minify: true,
      format: "iife",
      platform: "browser",
      target: "es2022",
      jsx: "automatic",
      define: { "process.env.NODE_ENV": '"production"' },
    });
    client = result.outputFiles[0]!.text;
  }
  const html = `<!doctype html><html lang="${report.reader.language === "zh" ? "zh-CN" : "en"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHTML(report.narrative.title)} · VisPaper</title><style>${css}</style></head><body>${allowDraft ? '<p role="note" style="padding:16px;background:#f9e9df;color:#713b24">草稿预览 / Draft preview · 尚未通过独立审查 / Independent review pending</p>' : ""}<div id="offline-reader-root"${allowDraft ? ' data-draft="true"' : ""}>${renderReportForHydration(portable)}</div>
  <script id="report-data" type="application/json">${safeJSON(portable)}</script><script>${client.replace(/<\/script/gi, "<\\/script")}</script></body></html>`;
  const path = join(output, "index.html");
  await writeFile(`${path}.tmp`, html);
  await rename(`${path}.tmp`, path);
}
