import { mkdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import type { Report } from "../core/schema.js";
import { renderReport, type OutputFormat } from "./html.js";
import type { GenerationContext } from "../core/contracts.js";
import { saveJSON } from "../runtime/files.js";

/** Publish a checked report only after every selected artifact has been built. */
export async function publishReport(report: Report, output: string, format: OutputFormat, context: GenerationContext): Promise<void> {
  const pending = join(output, `.pending-${context.runId}`);
  await mkdir(pending);
  try {
    await saveJSON(join(pending, "report.json"), report);
    await renderReport(report, pending, format, output);
    context.assertAvailable();
    for (const name of ["report.json", ...(format !== "json" ? ["index.html"] : []), ...(format !== "html" ? ["report.portable.json"] : [])])
      await rename(join(pending, name), join(output, name));
  } finally { await rm(pending, { recursive: true, force: true }); }
}
