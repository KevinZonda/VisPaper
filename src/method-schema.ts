import { z } from "zod";

const text = z.string().trim().min(1).max(1200);
const claims = z.array(z.string().regex(/^c[0-9]+$/)).min(1).max(12);
export const methodWalkthroughSchema = z.object({
  overview: text,
  example: z.object({ title: text, kind: z.enum(["source", "illustrative"]), setup: text, claimIds: claims }).strict(),
  steps: z.array(z.object({
    id: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/), title: z.string().min(1).max(160),
    input: text, action: text, output: text, why: text, example: text,
    claimIds: claims, lineageNodeIds: z.array(z.string()).max(5).optional(),
  }).strict()).min(3).max(7),
  terms: z.array(z.object({ term: z.string().min(1).max(100), meaning: text, claimIds: claims }).strict()).max(8),
}).strict();
export type MethodWalkthrough = z.infer<typeof methodWalkthroughSchema>;

export const methodInstructions = `METHOD TEACHING: The method section must include walkthrough, a separate reading path before its technical blocks.
walkthrough = {overview, example:{title,kind:source|illustrative,setup,claimIds}, steps:[{id,title,input,action,output,why,example,claimIds,lineageNodeIds?}], terms:[{term,meaning,claimIds}]}.
Use 3–7 ordered steps. Trace ONE concrete running example through all steps; prefer an actual example in the source. Illustrative examples must be labeled, qualitative, and faithful to cited claims; never invent an experimental observation, numeric result or missing algorithm rule. Every step explains its input, one operation, resulting output, and why the next step needs it. The example field shows what changes in the running example at that step. Explain unfamiliar notation in terms before formulas. Separate alternative training/inference branches into clearly named steps; do not mix online and offline procedures into one paragraph. lineageNodeIds may bind only existing overview node IDs, indicating where that prior method is used. Existing method blocks retain the full equations, assumptions, algorithms and theory as expandable technical detail. Keep the takeaway short and explain what the paper adds to existing methods. All claims, including overview/example/terms, must use existing claim IDs. Other sections omit walkthrough.\n`;
