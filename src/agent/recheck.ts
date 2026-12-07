import { readFile, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { ReaderOptions, Report, ReportV2 } from "../core/schema.js";
import { parseReport } from "../core/report.js";
import { createPortableReport } from "../ingest/portable.js";
import { toBlockNarrative } from "../core/content.js";

/** Load and fully validate a saved candidate, including a failed run's intermediates. */
export async function loadReviewCandidate(input: string, fallback: {
  reader: ReaderOptions; provider: string;
}): Promise<{ report: ReportV2; directory: string }> {
  const path = resolve(input);
  const directoryInput = (await stat(path)).isDirectory();
  const directory = directoryInput ? path : dirname(path);
  const json = async (name: string) => JSON.parse(await readFile(join(directory, name), "utf8"));
  let report: Report;
  if (!directoryInput) report = parseReport(JSON.parse(await readFile(path, "utf8")), false, true);
  else {
    // Intermediates are authoritative for failed runs; an older exported report may exist.
    let run: { reader?: ReaderOptions; provider?: string } = {};
    try { run = await json("run.json"); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    report = parseReport({
      version: 2, generatedAt: new Date().toISOString(), provider: run.provider ?? fallback.provider,
      reader: run.reader ?? fallback.reader,
      source: await json("source.json"), analysis: await json("analysis.json"), narrative: await json("narrative.json"),
      verification: { passed: false, checks: [], warnings: ["Saved candidate awaiting independent re-review."] },
    }, false, true);
    // Carry supplementary content only when the saved export describes this exact candidate.
    // A failed run can have newer intermediates than its previous successful report.
    try {
      const saved = parseReport(await json("report.json"), false, true);
      if (saved.version === 2 && report.version === 2 && saved.source.sha256 === report.source.sha256
        && JSON.stringify(saved.analysis) === JSON.stringify(report.analysis)
        && JSON.stringify(saved.narrative) === JSON.stringify(report.narrative)
        && JSON.stringify(saved.reader) === JSON.stringify(report.reader)) {
        report.background = saved.background;
        report.readingContext = saved.readingContext;
      }
    } catch (error) { if ((error as NodeJS.ErrnoException).code && (error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
  // Embed only confined local assets so a separate output directory is safe to use.
  const portable = await createPortableReport(report, directory, true);
  return { directory, report: portable.version === 2 ? portable
    : { ...portable, version: 2, narrative: toBlockNarrative(portable.narrative) } };
}
