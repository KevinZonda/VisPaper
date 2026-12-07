import { resolve, join } from "node:path";
import { mkdir, readFile, cp } from "node:fs/promises";
import { createDemo } from "../../fixtures/demo.js";
import { createComponentsDemo } from "../../fixtures/components-demo.js";
import { createPaperExample } from "../../fixtures/example.js";
import { analysisSchema, narrativeSchema, reportSchema, jsonSchema } from "../../core/schema.js";
import { parseReport } from "../../core/report.js";
import { createPortableReport } from "../../ingest/portable.js";
import { renderReport } from "../../export/html.js";
import { saveJSON } from "../../runtime/files.js";
import type { CliContext } from "../context.js";
import type { BridgeLauncher } from "../launch.js";

export async function demoReport(context: CliContext, launchBridge: BridgeLauncher): Promise<void> {
  const { flags, outputFormat, register, print, artifactText, artifacts } = context;
  const output = resolve(
    flags.out ?? (flags.components ? "output/components-demo" : flags.teaching ? "output/teaching-demo" : "output/demo"),
  );
  if (flags.components) await createComponentsDemo(output, outputFormat);
  else if (flags.teaching) await createDemo(output, outputFormat);
  else await createPaperExample(output, outputFormat);
  await register(output);
  print(
    `${flags.components ? "Component showcase · fictional teaching data" : flags.teaching ? "Teaching fixture" : "The Override Gap · arXiv:2604.23750v3"}\n${artifactText(output)}`,
    artifacts(output),
  );
  if (flags.open) await launchBridge(join(output, "report.json"));
}

export async function exportSchemas(context: CliContext): Promise<void> {
  const { flags, print } = context;
  const output = resolve(flags.out ?? "schemas");
  await mkdir(output, { recursive: true });
  await saveJSON(
    join(output, "analysis.schema.json"),
    jsonSchema(analysisSchema),
  );
  await saveJSON(
    join(output, "narrative.schema.json"),
    jsonSchema(narrativeSchema),
  );
  await saveJSON(
    join(output, "report.schema.json"),
    jsonSchema(reportSchema),
  );
  print(`Schemas: ${output}`, { output });
}

export async function exportReport(context: CliContext, command: "render" | "export", source: string | undefined, launchBridge: BridgeLauncher): Promise<void> {
  const { flags, library, outputFormat, print, artifactText, artifacts } = context;
  if (!source) throw new Error("Provide a report.json path");
  const input = resolve(source),
    origin = resolve(input, "..");
  const report = parseReport(JSON.parse(await readFile(input, "utf8")));
  const output = resolve(flags.out ?? origin);
  await mkdir(output, { recursive: true });
  if (
    command === "render" &&
    output !== origin &&
    report.source.pages.some(
      (page) => page.image && !page.image.startsWith("data:"),
    )
  )
    await cp(join(origin, "assets"), join(output, "assets"), {
      recursive: true,
    });
  const selectedFormat = command === "export" ? "json" : outputFormat;
  await renderReport(report, output, selectedFormat, origin);
  try { await library.add(await createPortableReport(report, origin)); }
  catch (error) { console.error(`讲解已保存，但未加入书架：${String(error)}`); }
  print(
    artifactText(output, selectedFormat),
    artifacts(output, selectedFormat),
  );
  if (flags.open) await launchBridge(input);
}
