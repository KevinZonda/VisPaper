import { createHash } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { atomicJSON, readJSON } from "./local-state.js";
import { validateEndpoint } from "../core/bridge-protocol.js";
import type { Config } from "../agent/config.js";

const discoverySchema = z.object({
  version: z.literal(1), owner: z.string().regex(/^[1-9][0-9]*:[a-f0-9-]{36}$/),
  endpoint: z.string().transform(validateEndpoint), token: z.string().regex(/^[a-f0-9]{64}$/),
  configHash: z.string().regex(/^[a-f0-9]{64}$/), output: z.string(), viewerOrigin: z.string(),
}).strict();
type Discovery = z.infer<typeof discoverySchema>;
const file = (directory: string) => join(directory, "bridge.json");

function ordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(ordered);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => [key, ordered(value)]));
  return value;
}
export function bridgeConfigHash(config: Config): string {
  return createHash("sha256").update(JSON.stringify(ordered(config))).digest("hex");
}

/** Pairing data stays local, mode 0600, and is bound to the current queue lock. */
export async function publishBridge(directory: string, data: Omit<Discovery, "version" | "owner">): Promise<string> {
  const owner = await readFile(join(directory, "queue.lock"), "utf8");
  await atomicJSON(file(directory), discoverySchema.parse({ ...data, version: 1, owner }));
  return owner;
}
export async function forgetBridge(directory: string, owner: string): Promise<void> {
  try { if ((await readJSON(file(directory)) as Discovery | undefined)?.owner === owner) await rm(file(directory), { force: true }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
}
export async function discoverBridge(directory: string): Promise<Discovery | undefined> {
  try {
    const parsed = discoverySchema.safeParse(await readJSON(file(directory)));
    if (!parsed.success) return;
    const value = parsed.data;
    if (await readFile(join(directory, "queue.lock"), "utf8") !== value.owner) return;
    const response = await fetch(`${value.endpoint}/v1/session`, { headers: { Origin: value.endpoint, Authorization: `Bearer ${value.token}` },
      signal: AbortSignal.timeout(1500), redirect: "error" });
    if (!response.ok) return;
    const session = await response.json() as { protocol?: number; generate?: boolean };
    if (session.protocol === 2 && session.generate) return value;
  } catch { /* Missing, stale or unresponsive discovery data cannot authorize reuse. */ }
  return;
}
