import { readFile } from "node:fs/promises";
import { z } from "zod";
import { join } from "node:path";
import { homedir } from "node:os";
import { providerNames, type ProviderName } from "./providers.js";
import { defaultAgentLimits, type AgentLimits } from "./agent-run.js";

const profileName = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9_-]*$/)
  .refine((name) => name !== "none", '"none" is reserved for disabling review');
const timeout = z.number().int().min(1000).max(3600000);
const providerOptions = z
  .object({
    runtime: z.enum(["cli", "pi"]).optional(),
    backend: z.enum(providerNames).optional(),
    command: z.string().min(1).optional(),
    model: z.string().min(1).optional(),
    timeoutMs: timeout.optional(),
    provider: z.string().min(1).optional(),
    apiKeyEnv: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/).optional(),
    apiKeyFile: z.string().min(1).optional(),
    baseUrl: z.url({ protocol: /^https?$/ }).refine(value => {
      const url = new URL(value); return !url.username && !url.password && !url.search && !url.hash;
    }, "baseUrl cannot contain credentials, query or fragment").optional(),
    api: z.enum(["openai-completions", "openai-responses", "anthropic-messages"]).optional(),
    maxOutputTokens: z.number().int().min(128).max(65536).optional(),
  })
  .strict();
const readerOptions = z
  .object({
    audience: z.string().min(1).optional(),
    minutes: z.number().int().min(3).max(60).optional(),
    language: z.enum(["zh", "en"]).optional(),
  })
  .strict();
const bindings = z
  .object({
    excerpts: profileName.optional(),
    analysis: profileName.optional(),
    narrative: profileName.optional(),
    review: profileName.nullable().optional(),
  })
  .strict();
const layerSchema = z
  .object({
    version: z.literal(1).optional(),
    python: z.string().min(1).optional(),
    reader: readerOptions.optional(),
    providers: z.record(profileName, providerOptions).optional(),
    pipeline: bindings.optional(),
    queue: z.object({
      concurrency: z.number().int().min(1).max(8).optional(),
      providerConcurrency: z.record(profileName, z.number().int().min(1).max(8)).optional(),
    }).strict().optional(),
    agent: z.object({
      mode: z.enum(["auto", "staged", "loop"]).optional(),
      maxSteps: z.number().int().min(1).max(1000).optional(),
      maxTokens: z.number().int().min(1000).max(2000000).optional(),
      maxDurationMs: timeout.optional(),
      maxRevisions: z.number().int().min(0).max(4).optional(),
    }).strict().optional(),
    defaultProvider: profileName.optional(),
    stages: z
      .object({
        writer: profileName.optional(),
        reviewer: profileName.nullable().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
type Layer = z.infer<typeof layerSchema>;
export interface CliProfile {
  runtime: "cli";
  backend: ProviderName;
  command: string;
  model?: string;
  timeoutMs: number;
  provider?: never; apiKeyEnv?: never; apiKeyFile?: never; baseUrl?: never; api?: never; maxOutputTokens?: never;
}
export interface PiProfile {
  runtime: "pi";
  provider: string;
  model: string;
  apiKeyEnv?: string;
  apiKeyFile?: string;
  baseUrl?: string;
  api?: "openai-completions" | "openai-responses" | "anthropic-messages";
  maxOutputTokens: number;
  timeoutMs: number;
  backend?: never; command?: never;
}
export type ProviderProfile = CliProfile | PiProfile;
export interface PipelineBindings {
  excerpts: string;
  analysis: string;
  narrative: string;
  review: string | null;
}
export interface Config {
  version: 1;
  python?: string;
  reader: { audience: string; minutes: number; language: "zh" | "en" };
  providers: Record<string, ProviderProfile>;
  pipeline: PipelineBindings;
  agent: AgentLimits;
  queue: { concurrency: number; providerConcurrency: Record<string, number> };
}
export interface PipelineOverrides {
  provider?: string;
  excerpts?: string;
  analysis?: string;
  writer?: string;
  reviewer?: string;
}
export const userConfigPath = join(
  process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"),
  "vispaper",
  "config.json",
);

export function getProfile(config: Config, name: string): ProviderProfile {
  if (!Object.hasOwn(config.providers, name))
    throw new Error(
      'Unknown provider "' +
        name +
        '". Defined providers: ' +
        Object.keys(config.providers).join(", "),
    );
  return config.providers[name]!;
}

export function resolvePipeline(
  config: Config,
  overrides: PipelineOverrides = {},
): PipelineBindings {
  const result = { ...config.pipeline };
  if (overrides.provider !== undefined)
    result.excerpts = result.analysis = result.narrative = overrides.provider;
  if (overrides.excerpts !== undefined) result.excerpts = overrides.excerpts;
  if (overrides.analysis !== undefined) result.analysis = overrides.analysis;
  if (overrides.writer !== undefined) result.narrative = overrides.writer;
  if (overrides.reviewer !== undefined)
    result.review = overrides.reviewer === "none" ? null : overrides.reviewer;
  for (const [stage, name] of Object.entries(result))
    if (name !== null) {
      try {
        getProfile(config, name);
      } catch (error) {
        throw new Error("pipeline." + stage + ": " + (error as Error).message);
      }
    }
  return result;
}

export function normalizeConfig(layers: Layer[]): Config {
  const raw: Record<
    string,
    z.infer<typeof providerOptions>
  > = Object.fromEntries(
    providerNames.map((backend) => [backend, { backend }]),
  );
  const config: Config = {
    version: 1,
    reader: {
      audience: "有基础编程经验，希望理解论文方法的读者",
      minutes: 12,
      language: "zh",
    },
    providers: {},
    agent: { ...defaultAgentLimits },
    queue: { concurrency: 2, providerConcurrency: {} },
    pipeline: {
      excerpts: "kimi",
      analysis: "kimi",
      narrative: "kimi",
      review: null,
    },
  };
  for (const layer of layers.map((layer) => layerSchema.parse(layer))) {
    if (layer.python !== undefined) config.python = layer.python;
    Object.assign(config.reader, layer.reader);
    Object.assign(config.agent, layer.agent);
    if (layer.queue?.concurrency !== undefined) config.queue.concurrency = layer.queue.concurrency;
    Object.assign(config.queue.providerConcurrency, layer.queue?.providerConcurrency);
    for (const [name, options] of Object.entries(layer.providers ?? {})) {
      const previous = Object.hasOwn(raw, name) ? raw[name] : undefined;
      // A backend change must not reuse the previous executable or model.
      const inherited =
        previous && ((options.runtime && options.runtime !== (previous.runtime ?? "cli")) ||
        (options.backend && previous.backend && options.backend !== previous.backend) ||
        (options.provider && previous.provider && options.provider !== previous.provider))
          ? { timeoutMs: previous.timeoutMs }
          : previous;
      Object.defineProperty(raw, name, {
        value: { ...inherited, ...options },
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    if (layer.defaultProvider !== undefined)
      config.pipeline.excerpts =
        config.pipeline.analysis =
        config.pipeline.narrative =
          layer.defaultProvider;
    if (layer.stages?.writer !== undefined)
      config.pipeline.narrative = layer.stages.writer;
    if (layer.stages?.reviewer !== undefined)
      config.pipeline.review = layer.stages.reviewer;
    Object.assign(config.pipeline, layer.pipeline);
  }
  config.providers = Object.fromEntries(
    Object.entries(raw).map(([name, options]) => {
      if (options.runtime === "pi") {
        if (!options.provider || !options.model) throw new Error(`Pi provider "${name}" must define provider and model`);
        if (options.backend || options.command) throw new Error(`Pi provider "${name}" cannot define a CLI backend or command`);
        if (options.apiKeyEnv && options.apiKeyFile) throw new Error(`Pi provider "${name}": choose apiKeyEnv or apiKeyFile`);
        if (options.baseUrl && !options.api) throw new Error(`Pi provider "${name}": baseUrl requires an explicit api`);
        if (options.api && !options.baseUrl) throw new Error(`Pi provider "${name}": api requires baseUrl`);
        if (options.baseUrl && !["localhost", "127.0.0.1", "[::1]"].includes(new URL(options.baseUrl).hostname) && !options.apiKeyEnv && !options.apiKeyFile)
          throw new Error(`Pi provider "${name}": a remote custom baseUrl requires apiKeyEnv or apiKeyFile`);
        const { backend: _backend, command: _command, ...pi } = options;
        return [name, { ...pi, runtime: "pi", provider: options.provider, model: options.model,
          timeoutMs: options.timeoutMs ?? 180000, maxOutputTokens: options.maxOutputTokens ?? 12000 } satisfies PiProfile];
      }
      if (options.provider || options.apiKeyEnv || options.apiKeyFile || options.baseUrl || options.api || options.maxOutputTokens)
        throw new Error(`Provider "${name}": model API options require runtime: pi`);
      const backend = options.backend;
      if (!backend)
        throw new Error(
          'Provider "' + name + '" must define backend (kimi, mcode, or codex)',
        );
      // Named profiles inherit the backend executable path, not its model.
      const base =
        Object.hasOwn(raw, backend) && raw[backend]?.backend === backend
          ? raw[backend]
          : undefined;
      return [
        name,
        {
          runtime: "cli",
          backend,
          command: options.command ?? base?.command ?? backend,
          ...(options.model ? { model: options.model } : {}),
          timeoutMs: options.timeoutMs ?? 600000,
        },
      ];
    }),
  );
  config.pipeline = resolvePipeline(config);
  return config;
}

export async function loadConfig(
  file: string,
  explicit = false,
  userFile = userConfigPath,
): Promise<Config> {
  const read = async (path: string, optional: boolean): Promise<Layer> => {
    try {
      const raw: unknown = JSON.parse(await readFile(path, "utf8"));
      if (!raw || typeof raw !== "object" || Array.isArray(raw))
        throw new Error("Config must be an object: " + path);
      return layerSchema.parse(raw);
    } catch (error) {
      if (optional && (error as NodeJS.ErrnoException).code === "ENOENT")
        return {};
      throw error;
    }
  };
  return normalizeConfig([
    await read(userFile, true),
    await read(file, !explicit),
  ]);
}
