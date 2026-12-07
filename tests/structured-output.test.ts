import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, chmod, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { codexSchema, CliProvider } from "../src/agent/providers.js";
import { decodeStructuredOutput } from "../src/agent/structured-output.js";
import { analysisGenerationSchema, narrativeSchema, jsonSchema } from "../src/core/schema.js";
import { conceptDraftSchema, conceptPlanSchema } from "../src/core/background-schema.js";
import { revisionSchema } from "../src/core/revision.js";
import { reviewSchema } from "../src/agent/review.js";
import { createDemo } from "../src/fixtures/demo.js";
import { toBlockNarrative } from "../src/core/content.js";
import { validateAnalysis, validateNarrative } from "../src/core/validation.js";

function assertStrict(value: any): void {
  if (!value || typeof value !== "object") return;
  if (value.properties) {
    assert.deepEqual(value.required, Object.keys(value.properties));
    assert.equal(value.additionalProperties, false);
  }
  assert.equal(value.oneOf, undefined);
  assert.equal(value.$schema, undefined);
  for (const child of Object.values(value)) assertStrict(child);
}

test("every generation schema meets Codex required-property rules including nested optional fields", () => {
  for (const schema of [analysisGenerationSchema, narrativeSchema, conceptPlanSchema, conceptDraftSchema, revisionSchema, reviewSchema]) {
    const original = jsonSchema(schema), saved = structuredClone(original);
    const wire = codexSchema(original) as any;
    assertStrict(wire);
    assert.deepEqual(original, saved, "transport conversion must not mutate the local contract");
  }
  const analysis = codexSchema(jsonSchema(analysisGenerationSchema)) as any;
  assert.ok(analysis.required.includes("concepts"));
  const plan = analysis.properties.concepts.anyOf[0].items;
  assert.ok(plan.required.includes("reference"));
  assert.deepEqual(plan.properties.reference.anyOf[1], { type: "null" });
  const prerequisitePlan = codexSchema(jsonSchema(conceptPlanSchema)) as any;
  assert.ok(prerequisitePlan.required.includes("reference"));
  assert.deepEqual(prerequisitePlan.properties.reference.anyOf[1], { type: "null" });
});

test("nullable placeholders round-trip through arrays, tagged unions and references without weakening local validation", () => {
  const branch = z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("flow"), detail: z.string().optional() }).strict(),
    z.object({ kind: z.literal("equation"), latex: z.string(), note: z.string().optional() }).strict(),
  ]);
  const local = z.object({
    concepts: z.array(z.object({ term: z.string(), reference: z.object({ title: z.string() }).strict().optional() }).strict()).optional(),
    blocks: z.array(branch),
    requiredNullable: z.string().nullable(),
    optionalNullable: z.string().nullable().optional(),
    optionalEnum: z.enum(["a", "b"]).optional(),
  }).strict();
  const input = { concepts: [{ term: "PPO", reference: null }], blocks: [{ kind: "equation", latex: "x", note: null }, { kind: "flow", detail: null }], requiredNullable: null, optionalNullable: null, optionalEnum: null };
  const decoded = decodeStructuredOutput(input, jsonSchema(local));
  assert.deepEqual(local.parse(decoded), { concepts: [{ term: "PPO" }], blocks: [{ kind: "equation", latex: "x" }, { kind: "flow" }], requiredNullable: null, optionalNullable: null });
  assert.equal((input.concepts[0] as any).reference, null, "normalization does not mutate provider data");
  assert.throws(() => local.parse(decodeStructuredOutput({ ...input, blocks: [{ kind: "equation", latex: null, note: null }] }, jsonSchema(local))));
  assert.throws(() => local.parse(decodeStructuredOutput({ ...input, unknownField: null }, jsonSchema(local))));
  const ref = { type: "object", properties: { nested: { $ref: "#/$defs/alias" } }, required: ["nested"], $defs: {
    alias: { $ref: "#/$defs/child" }, child: { type: "object", properties: { label: { type: "string" } }, additionalProperties: false },
  } };
  assertStrict(codexSchema(ref));
  assert.deepEqual(decodeStructuredOutput({ nested: { label: null } }, ref), { nested: {} });
});

test("schema keyword names used as data properties keep their original names", () => {
  const schema = { type: "object", properties: { oneOf: { type: "string" }, $schema: { type: "string" } }, required: ["oneOf", "$schema"], additionalProperties: false };
  const wire = codexSchema(schema) as any;
  assert.deepEqual(Object.keys(wire.properties), ["oneOf", "$schema"]);
  assert.deepEqual(decodeStructuredOutput({ oneOf: "data", $schema: "data" }, schema), { oneOf: "data", $schema: "data" });
});

test("CLI reader sends strict schemas and decodes nulls for analysis, narrative and prerequisite planning", async () => {
  const root = await mkdtemp(join(tmpdir(), "vispaper-strict-cli-"));
  try {
    const report = await createDemo(join(root, "paper"), "json");
    const analysis = { ...structuredClone(report.analysis), concepts: [{ id: "retrieval", term: "片段检索", aliases: [], evidenceIds: ["e3"] }] };
    const narrative = toBlockNarrative(report.narrative);
    const wireAnalysis = { ...analysis, concepts: analysis.concepts.map(concept => ({ ...concept, reference: null })) };
    const wireNarrative = { ...narrative, sections: narrative.sections.map(section => ({ ...section, walkthrough: section.walkthrough ?? null })) };
    const prerequisitePlan = { ...analysis.concepts[0]!, id: "prerequisite-0" };
    await writeFile(join(root, "answers.json"), JSON.stringify({ analysis: wireAnalysis, narrative: wireNarrative, plan: { ...prerequisitePlan, reference: null } }));
    const command = join(root, "strict-cli.mjs");
    await writeFile(command, `#!/usr/bin/env node
import {readFileSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const args=process.argv.slice(2), schema=JSON.parse(readFileSync(args[args.indexOf('--output-schema')+1],'utf8'));
function strict(value){if(!value||typeof value!=='object')return;if(value.properties){if(JSON.stringify(value.required)!==JSON.stringify(Object.keys(value.properties))||value.additionalProperties!==false)throw Error('Invalid schema: every property must be required');}for(const child of Object.values(value))strict(child);}
strict(schema);
const answers=JSON.parse(readFileSync(fileURLToPath(new URL('./answers.json',import.meta.url)),'utf8'));
writeFileSync(args[args.indexOf('--output-last-message')+1],JSON.stringify(schema.properties.reference?answers.plan:schema.properties.sections?answers.narrative:answers.analysis));
`);
    await chmod(command, 0o755);
    const reader = new CliProvider("codex", { command }, "reader");
    const result = await reader.complete({ prompt: "Fixture analysis", schema: jsonSchema(analysisGenerationSchema) });
    const parsed = analysisGenerationSchema.parse(JSON.parse(result.text));
    assert.deepEqual(parsed, analysis);
    assert.deepEqual(validateAnalysis(parsed, report.source), []);
    const written = await reader.complete({ prompt: "Fixture narrative", schema: jsonSchema(narrativeSchema) });
    const parsedNarrative = narrativeSchema.parse(JSON.parse(written.text));
    assert.deepEqual(parsedNarrative, narrative);
    assert.deepEqual(validateNarrative(parsedNarrative, parsed, report.source), []);
    const planned = await reader.complete({ prompt: "Fixture prerequisite plan", schema: jsonSchema(conceptPlanSchema) });
    const parsedPlan = conceptPlanSchema.parse(JSON.parse(planned.text));
    assert.deepEqual(parsedPlan, prerequisitePlan);
    assert.equal(Object.hasOwn(parsedPlan, "reference"), false);
  } finally { await rm(root, { recursive: true, force: true }); }
});
