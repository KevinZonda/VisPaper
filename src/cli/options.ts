import { parseArgs } from "node:util";

export function parseCLI() {
  const { values: flags, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      provider: { type: "string" },
      excerpts: { type: "string" },
      analysis: { type: "string" },
      writer: { type: "string" },
      reviewer: { type: "string" },
      model: { type: "string" },
      out: { type: "string", short: "o" },
      audience: { type: "string" },
      minutes: { type: "string" },
      language: { type: "string" },
      timeout: { type: "string" },
      config: { type: "string" },
      format: { type: "string" },
      python: { type: "string" },
      port: { type: "string" },
      open: { type: "boolean" },
      viewer: { type: "string" },
      local: { type: "boolean" },
      "no-open": { type: "boolean" },
      "state-dir": { type: "string" },
      library: { type: "string", multiple: true },
      concurrency: { type: "string" },
      force: { type: "boolean" },
      smoke: { type: "boolean" },
      teaching: { type: "boolean" },
      components: { type: "boolean" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "V" },
      json: { type: "boolean" },
    },
  });
  return { flags, positionals };
}

export type Flags = ReturnType<typeof parseCLI>["flags"];

export function integer(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = value === undefined ? fallback : Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max)
    throw new Error(`Expected integer ${min}–${max}, got ${value}`);
  return parsed;
}
