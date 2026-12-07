import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runProcess, redact } from "./process.js";
import type { AgentRun } from "./agent-run.js";

export interface DomainTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  execute(args: unknown, signal?: AbortSignal): Promise<{ data: unknown; image?: { data: string; mimeType: "image/jpeg" | "image/png" | "image/webp" } }>;
}

export const providerNames = ["kimi", "mcode", "codex"] as const;
export type ProviderName = (typeof providerNames)[number];
export interface CompletionRequest {
  prompt: string;
  schema?: Record<string, unknown>;
  signal?: AbortSignal;
  tools?: DomainTool[];
  run?: AgentRun;
  stage?: string;
  log?: (message: string) => void;
  acceptCandidate?: (value: unknown) => { value: unknown; errors: string[] };
}
export interface CompletionResult {
  text: string;
  provider: string;
  durationMs: number;
}
export interface AIProvider {
  name: string;
  runtime?: "cli" | "pi";
  sourceBudgetBytes?: number;
  cacheKey?: string;
  complete(request: CompletionRequest): Promise<CompletionResult>;
}
export interface ProviderOptions {
  command?: string;
  model?: string;
  timeoutMs?: number;
}

// Zod's discriminated unions emit oneOf. Codex's strict structured output
// accepts anyOf; these branches remain exclusive because each has a distinct
// literal kind. Local Zod validation still enforces the original schema.
export function codexSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(codexSchema);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => key !== "$schema")
        .map(([key, child]) => [
          key === "oneOf" ? "anyOf" : key,
          codexSchema(child),
        ]),
    );
  return value;
}

export function mcodeSchema(
  value: Record<string, unknown>,
): Record<string, unknown> {
  // MCode 0.8 uses Ajv's draft-7 validator. Our schemas use compatible
  // keywords, but Zod's draft-2020-12 meta-schema URL is not registered there.
  const { $schema: _meta, ...schema } = value;
  return schema;
}

export function invocation(
  name: ProviderName,
  prompt: string,
  cwd: string,
  options: ProviderOptions,
  hasSchema: boolean,
  inlineSchema?: string,
): { command: string; args: string[]; input?: string; answerFile?: string } {
  const model = options.model ? ["--model", options.model] : [];
  const answerFile = join(cwd, "answer.txt");
  const schemaFile = join(cwd, "schema.json");
  if (name === "kimi") {
    // This installed Kimi CLI accepts prompt mode as an argument, not stdin.
    if (Buffer.byteLength(prompt) > 100 * 1024)
      throw new Error(
        "Kimi prompt exceeds 100 KiB. Use a shorter source or a stdin-capable provider (mcode/codex).",
      );
    return {
      command: options.command ?? "kimi",
      args: [...model, "--prompt", prompt, "--output-format", "text"],
    };
  }
  if (name === "mcode")
    return {
      command: options.command ?? "mcode",
      args: [
        "exec",
        "--input",
        "-",
        "--cwd",
        cwd,
        "--permission",
        "smart",
        "--max-steps",
        "1",
        "--advisor",
        "off",
        "--output-format",
        "stream-json",
        "--output-last-message",
        answerFile,
        ...model,
        ...(hasSchema ? ["--output-schema", inlineSchema ?? schemaFile] : []),
      ],
      input: prompt,
      answerFile,
    };
  return {
    command: options.command ?? "codex",
    args: [
      "--ask-for-approval",
      "never",
      "exec",
      "--sandbox",
      "read-only",
      "--ephemeral",
      "--skip-git-repo-check",
      "--json",
      "--color",
      "never",
      "--output-last-message",
      answerFile,
      ...model,
      ...(hasSchema ? ["--output-schema", schemaFile] : []),
      "-",
    ],
    input: prompt,
    answerFile,
  };
}

export class CliProvider implements AIProvider {
  readonly runtime = "cli" as const;
  constructor(
    public readonly backend: ProviderName,
    private readonly options: ProviderOptions = {},
    public readonly name: string = backend,
  ) {}
  get cacheKey(): string {
    return JSON.stringify({
      name: this.name,
      backend: this.backend,
      command: this.options.command,
      model: this.options.model,
      timeoutMs: this.options.timeoutMs,
    });
  }
  async complete(request: CompletionRequest): Promise<CompletionResult> {
    const cwd = await mkdtemp(join(tmpdir(), "vispaper-agent-"));
    const start = Date.now();
    try {
      const transportSchema = request.schema
        ? this.backend === "codex"
          ? codexSchema(request.schema)
          : this.backend === "mcode"
            ? mcodeSchema(request.schema)
            : request.schema
        : undefined;
      if (request.schema)
        await writeFile(
          join(cwd, "schema.json"),
          JSON.stringify(transportSchema),
        );
      const command = invocation(
        this.backend,
        request.prompt,
        cwd,
        this.options,
        !!request.schema,
        this.backend === "mcode" && request.schema
          ? JSON.stringify(transportSchema)
          : undefined,
      );
      const result = await runProcess(command.command, command.args, {
        cwd,
        input: command.input,
        timeoutMs: this.options.timeoutMs,
        signal: request.signal,
      });
      if (result.exitCode !== 0) {
        const events = result.stdout.split("\n").flatMap((line) => {
          try {
            const event = JSON.parse(line);
            return /error|fail/i.test(String(event.type))
              ? [JSON.stringify(event)]
              : [];
          } catch {
            return [];
          }
        });
        throw new Error(
          `${this.name} exited with code ${result.exitCode}: ${redact((events.join("\n") || result.stdout || result.stderr).slice(-3000))}`,
        );
      }
      let text = result.stdout;
      if (command.answerFile) {
        try {
          text = await readFile(command.answerFile, "utf8");
        } catch {
          throw new Error(
            `${this.name} did not write a final answer. Check login and run "npm run doctor -- --smoke --provider ${this.name}". ${redact(result.stderr.slice(-700))}`,
          );
        }
      }
      if (!text.trim())
        throw new Error(`${this.name} returned an empty answer`);
      return {
        text: text.trim(),
        provider: this.name,
        durationMs: Date.now() - start,
      };
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  }
}

export function parseJSON(text: string): unknown {
  const clean = text.replace(/\u001b\[[0-9;]*m/g, "").trim();
  try {
    return JSON.parse(clean);
  } catch {
    /* tolerate explanatory fences, never evaluate code */
  }
  const fence = clean.match(/```(?:json)?\s*\n([\s\S]*?)\n```/i);
  if (fence?.[1]) {
    try {
      return JSON.parse(fence[1]);
    } catch {
      /* report below */
    }
  }
  // Find a complete object while respecting braces in JSON strings.
  for (let start = 0; start < clean.length; start++) {
    if (clean[start] !== "{") continue;
    let depth = 0,
      quoted = false,
      escaped = false;
    for (let end = start; end < clean.length; end++) {
      const c = clean[end];
      if (quoted) {
        if (escaped) escaped = false;
        else if (c === "\\") escaped = true;
        else if (c === '"') quoted = false;
      } else if (c === '"') quoted = true;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) {
        try {
          return JSON.parse(clean.slice(start, end + 1));
        } catch {
          break;
        }
      }
    }
  }
  throw new Error("Agent did not return valid JSON");
}

export async function doctor(
  name: ProviderName,
  smoke: boolean,
  options: ProviderOptions = {},
): Promise<{
  provider: string;
  installed: boolean;
  version?: string;
  smoke?: string;
  error?: string;
}> {
  let installed = false;
  try {
    const result = await runProcess(options.command ?? name, ["--version"], {
      timeoutMs: 10000,
    });
    if (result.exitCode !== 0)
      return {
        provider: name,
        installed: false,
        error: redact(result.stderr.slice(-500)),
      };
    installed = true;
    const status = { provider: name, installed, version: result.stdout.trim() };
    if (!smoke) return status;
    const provider = new CliProvider(name, {
      ...options,
      timeoutMs: Math.min(options.timeoutMs ?? 90000, 90000),
    });
    const response = await provider.complete({
      prompt:
        'Connection test. Do not use tools, read files, execute commands, or delegate. Return exactly this JSON object and nothing else: {"ok":true}',
      schema: {
        type: "object",
        properties: { ok: { type: "boolean" } },
        required: ["ok"],
        additionalProperties: false,
      },
    });
    if ((parseJSON(response.text) as { ok?: boolean }).ok !== true)
      throw new Error("Unexpected smoke response");
    return {
      ...status,
      smoke: `ok (${(response.durationMs / 1000).toFixed(1)}s)`,
    };
  } catch (error) {
    return {
      provider: name,
      installed,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
