import { readFile, realpath } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { inlineImagePattern, type Report } from "../core/schema.js";
import { parseReport } from "../core/report.js";

/** Embed page images without changing the editable report or its asset paths. */
export async function createPortableReport(report: Report, directory: string, allowDraft = false): Promise<Report> {
  const portable = parseReport(report, false, allowDraft);
  const root = await realpath(directory);
  for (const page of portable.source.pages) {
    if (!page.image || inlineImagePattern.test(page.image)) continue;
    if (/^[a-z][a-z0-9+.-]*:/i.test(page.image))
      throw new Error("Source images must be local JPEG, PNG or WebP files.");
    const path = await realpath(resolve(root, page.image));
    if (!path.startsWith(root + sep))
      throw new Error("Source image must be inside the report directory");
    const bytes = await readFile(path);
    const mime = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff ? "jpeg"
      : bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? "png"
      : bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP" ? "webp"
      : undefined;
    if (!mime) throw new Error(`Unsupported source image: ${page.image}`);
    page.image = `data:image/${mime};base64,${bytes.toString("base64")}`;
  }
  return parseReport(portable, true, allowDraft);
}
