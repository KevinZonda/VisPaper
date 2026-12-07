import { readFile, mkdir, cp } from "node:fs/promises";
import { basename, extname, join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { runProcess } from "./process.js";
import type { PaperSource } from "./schema.js";

export async function extractSource(
  input: string,
  output: string,
  signal?: AbortSignal,
): Promise<PaperSource> {
  const file = resolve(input),
    bytes = await readFile(file);
  if (bytes.length > 60 * 1024 * 1024) throw new Error("Source exceeds 60 MiB");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const kind = extname(file).toLowerCase() === ".pdf" ? "pdf" : "text";
  await mkdir(join(output, "assets"), { recursive: true });
  if (kind === "pdf") {
    const script = fileURLToPath(
      new URL("../scripts/extract_pdf.py", import.meta.url),
    );
    const result = await runProcess(
      process.env.VISPAPER_PYTHON ?? "python3",
      [script, file, join(output, "assets")],
      { timeoutMs: 120000, signal },
    );
    if (result.exitCode !== 0)
      throw new Error(`PDF extraction failed: ${result.stderr.slice(-1800)}`);
    const extracted = JSON.parse(result.stdout) as Pick<
      PaperSource,
      "pages" | "title"
    >;
    if (!extracted.pages.length) throw new Error("PDF has no pages");
    if (extracted.pages.reduce((sum, p) => sum + p.text.trim().length, 0) < 100)
      throw new Error(
        "No usable text layer found. Run OCR first; this version does not infer a paper from scanned images.",
      );
    await cp(file, join(output, "assets", "source.pdf"));
    return {
      version: 1,
      title: extracted.title,
      fileName: basename(file),
      kind,
      sha256,
      pages: extracted.pages.map((p) => ({ ...p, image: `assets/${p.image}` })),
      warnings: extracted.pages.some((p) => !p.text.trim())
        ? [
            "Some pages have no extractable text; their original page images are preserved.",
          ]
        : [],
    };
  }
  if (![".md", ".txt", ".markdown"].includes(extname(file).toLowerCase()))
    throw new Error("Supported inputs: .pdf, .md, .txt");
  const text = bytes.toString("utf8");
  const parts = text.split(/\f|\n<!--\s*page\s*-->\n/i);
  if (text.trim().length < 100)
    throw new Error("Source text is too short to explain reliably");
  return {
    version: 1,
    title: text.match(/^#\s+(.+)$/m)?.[1] ?? basename(file, extname(file)),
    fileName: basename(file),
    kind,
    sha256,
    pages: parts.map((text, i) => ({ number: i + 1, text })),
    warnings: [],
  };
}
