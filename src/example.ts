import { readFile, mkdir, copyFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { analysisSchema, legacyNarrativeSchema as narrativeSchema, type ReportV1 as Report } from "./schema.js";
import { extractSource } from "./source.js";
import { validateAnalysis, validateNarrative } from "./validation.js";
import { saveJSON } from "./pipeline.js";
import { renderReport, type OutputFormat } from "./render.js";

/** Render the checked-in real-paper example without another model call. */
export async function createPaperExample(output: string, format: OutputFormat = "both"): Promise<Report> {
  const example = fileURLToPath(
    new URL("../examples/override-gap/", import.meta.url),
  );
  const report = JSON.parse(
    await readFile(join(example, "report.json"), "utf8"),
  ) as Report;
  const analysis = analysisSchema.parse(report.analysis);
  const narrative = narrativeSchema.parse(report.narrative);
  await mkdir(output, { recursive: true });
  const source = await extractSource(
    fileURLToPath(new URL("../examples/2604.23750v3.pdf", import.meta.url)),
    output,
  );
  if (source.sha256 !== report.source.sha256)
    throw new Error("Example PDF differs from the reviewed v3 snapshot");
  source.attribution = report.source.attribution;
  const errors = [
    ...validateAnalysis(analysis, source),
    ...validateNarrative(narrative, analysis, source),
  ];
  if (errors.length)
    throw new Error(
      `Real-paper example failed validation:\n${errors.join("\n")}`,
    );
  const result: Report = { ...report, source, analysis, narrative };
  for (const [name, value] of Object.entries({
    source,
    analysis,
    narrative,
    report: result,
  }))
    await saveJSON(join(output, `${name}.json`), value);
  await copyFile(join(example, "review.json"), join(output, "review.json"));
  await renderReport(result, output, format);
  await saveJSON(join(output, "run.json"), {
    status: "complete",
    example: "arXiv:2604.23750v3",
    mode: "reviewed snapshot",
    generatedAt: result.generatedAt,
  });
  return result;
}
