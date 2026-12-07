import { writeFile, rename, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";

/** Atomic writes use unique names even for concurrent work in the same process. */
export async function saveJSON(file: string, value: unknown): Promise<void> {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try { await writeFile(temporary, JSON.stringify(value, null, 2)); await rename(temporary, file); }
  finally { await rm(temporary, { force: true }); }
}
