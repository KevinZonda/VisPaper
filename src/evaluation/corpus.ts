import { createHash } from "node:crypto";
import { readFile, mkdir, copyFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { corpusSchema, type CorpusCase } from "./schema.js";
import { packagePath } from "../runtime/paths.js";
import { prepareInput } from "../ingest/input.js";

export const digest = (bytes: string | Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
export async function loadCorpus(file = packagePath("evals/corpus.json")) {
  const bytes = await readFile(file);
  return { corpus: corpusSchema.parse(JSON.parse(bytes.toString("utf8"))), sha256: digest(bytes) };
}
export function selectCases(cases: CorpusCase[], ids: string[] | undefined, live = false): CorpusCase[] {
  if (!ids?.length) return live ? cases : cases.filter(item => item.snapshot || item.expected !== "report");
  const missing = ids.filter(id => !cases.some(item => item.id === id));
  if (missing.length) throw new Error(`Unknown evaluation cases: ${missing.join(", ")}`);
  return cases.filter(item => ids.includes(item.id));
}
export function caseInput(item: CorpusCase, cache: string): string {
  return item.source.path ? packagePath(item.source.path) : resolve(cache, item.id, "paper.pdf");
}
export async function verifyInput(item: CorpusCase, cache: string): Promise<string> {
  const file = caseInput(item, cache);
  const actual = digest(await readFile(file));
  if (actual !== item.source.sha256) throw new Error(`Corpus SHA-256 mismatch for ${item.id}: expected ${item.source.sha256}, got ${actual}`);
  return file;
}
export async function prepareCorpusCase(item: CorpusCase, cache: string, signal?: AbortSignal): Promise<string> {
  if (item.source.path) return verifyInput(item, cache);
  try { return await verifyInput(item, cache); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  const directory = resolve(cache, item.id);
  await mkdir(directory, { recursive: true });
  const prepared = await prepareInput(item.source.url!, directory, signal);
  if (digest(await readFile(prepared.file)) !== item.source.sha256) throw new Error(`Downloaded corpus SHA-256 mismatch for ${item.id}; the pinned version has not been replaced`);
  await copyFile(prepared.file, join(directory, "paper.pdf"));
  return verifyInput(item, cache);
}
