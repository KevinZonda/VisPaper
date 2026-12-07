import { open, readFile, writeFile, rename, rm, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";

export class WorkspaceInUseError extends Error {
  constructor(readonly file: string) { super(`Local workspace is already in use: ${file}`); }
}

export async function atomicJSON(file: string, value: unknown): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  try { await writeFile(temp, JSON.stringify(value), { mode: 0o600 }); await rename(temp, file); }
  finally { await rm(temp, { force: true }); }
}

export async function readJSON(file: string): Promise<unknown | undefined> {
  try { return JSON.parse(await readFile(file, "utf8")); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw error; }
}

/** Process locks recover after an exited owner; live owners are never displaced. */
export async function fileLock(file: string, waitMs = 5000): Promise<() => Promise<void>> {
  await mkdir(dirname(file), { recursive: true });
  const owner = `${process.pid}:${randomUUID()}`, deadline = Date.now() + waitMs;
  while (true) {
    try {
      const handle = await open(file, "wx", 0o600);
      try { await handle.writeFile(owner); } finally { await handle.close(); }
      let released = false;
      return async () => {
        if (released) return; released = true;
        try { if (await readFile(file, "utf8") === owner) await rm(file); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      try {
        const previous = await readFile(file, "utf8"), pid = Number(previous.split(":")[0]);
        if (Number.isInteger(pid) && pid > 0) {
          try { process.kill(pid, 0); }
          catch (failure) {
            if ((failure as NodeJS.ErrnoException).code === "ESRCH") {
              if (await readFile(file, "utf8") === previous) await rm(file, { force: true });
              continue;
            }
          }
        }
      } catch (failure) { if ((failure as NodeJS.ErrnoException).code === "ENOENT") continue; throw failure; }
      if (Date.now() >= deadline) throw new WorkspaceInUseError(file);
      await setTimeout(20);
    }
  }
}
