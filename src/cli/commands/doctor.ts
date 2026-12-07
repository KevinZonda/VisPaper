import { diagnoseProvider } from "../../agent/provider-factory.js";
import { runProcess } from "../../runtime/process.js";
import type { CliContext } from "../context.js";

export async function diagnose(context: CliContext, version: string): Promise<void> {
  const { flags, pipeline, options, jsonOutput } = context;
  const targets = flags.provider
    ? [flags.provider]
    : [
        ...new Set(
          Object.values(pipeline).filter(
            (name): name is string => name !== null,
          ),
        ),
      ];
  const results = await Promise.all(
    targets.map(name => diagnoseProvider(options(name), name, !!flags.smoke)),
  );
  const python = process.env.VISPAPER_PYTHON ?? "python3";
  let pdf: {
    python: string;
    available: boolean;
    version?: string;
    error?: string;
  };
  try {
    const result = await runProcess(
      python,
      ["-c", "import pymupdf; print(pymupdf.VersionBind)"],
      { timeoutMs: 10000 },
    );
    pdf =
      result.exitCode === 0
        ? { python, available: true, version: result.stdout.trim() }
        : {
            python,
            available: false,
            error: "Install PyMuPDF: python3 -m pip install pymupdf",
          };
  } catch (error) {
    pdf = {
      python,
      available: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
  const result = { version, node: process.version, pdf, providers: results };
  console.log(JSON.stringify(result, null, jsonOutput ? undefined : 2));
  if (
    !pdf.available ||
    results.some((result) => !result.installed || result.error)
  )
    process.exitCode = 1;
}
