import { readFile, mkdir, copyFile } from "node:fs/promises";
import { join } from "node:path";
import { packagePath } from "../runtime/paths.js";
import { analysisSchema, legacyNarrativeSchema as narrativeSchema, type ReportV1 as Report } from "../core/schema.js";
import { extractSource } from "../ingest/source.js";
import { validateAnalysis, validateNarrative } from "../core/validation.js";
import { saveJSON } from "../runtime/files.js";
import { renderReport, type OutputFormat } from "../export/html.js";

/** Render the checked-in real-paper example without another model call. */
export async function createPaperExample(output: string, format: OutputFormat = "both"): Promise<Report> {
  const example = packagePath("examples/override-gap/");
  const report = JSON.parse(
    await readFile(join(example, "report.json"), "utf8"),
  ) as Report;
  const analysis = analysisSchema.parse(report.analysis);
  const narrative = narrativeSchema.parse(report.narrative);
  await mkdir(output, { recursive: true });
  const source = await extractSource(
    packagePath("examples/2604.23750v3.pdf"),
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
