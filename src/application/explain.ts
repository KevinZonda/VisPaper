import { join } from "node:path";
import { generateReport, type GenerateOptions } from "../agent/generate.js";
import { renderReport, type OutputFormat } from "../export/html.js";
import { publishReport } from "../export/publish.js";

export interface PipelineOptions extends Omit<GenerateOptions, "preview" | "onAccepted" | "runMetadata"> {
  format?: OutputFormat;
}

/** Application composition: validated generation plus optional-format publication. */
export async function explainPaper(options: PipelineOptions) {
  const { format = "both", ...generation } = options;
  return generateReport({ ...generation, runMetadata: { format },
    preview: async (draft, context) => {
      await renderReport(draft, context.directory, "html", context.assetDirectory, true);
      return { html: join(context.directory, "index.html"), sections: draft.narrative.sections.length,
        visuals: draft.narrative.sections.reduce((sum, section) => sum + ("blocks" in section ? section.blocks.filter(block => block.kind !== "paragraph").length : section.visual.kind === "none" ? 0 : 1), 0),
        visualReview: "not performed; inspect the rendered artifact separately" };
    },
    onAccepted: (report, context) => {
      options.log?.(format === "json" ? "Exporting portable JSON" : "Rendering portable report");
      return publishReport(report, options.output, format, context);
    },
  });
}
