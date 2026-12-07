import { readFile } from "node:fs/promises";
import { z } from "zod";
import { join } from "node:path";
import { homedir } from "node:os";
import { providerNames, type ProviderName } from "./providers.js";

const profileName = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9_-]*$/)
  .refine((name) => name !== "none", '"none" is reserved for disabling review');
const timeout = z.number().int().min(1000).max(3600000);
const providerOptions = z
  .object({
    backend: z.enum(providerNames).optional(),
    command: z.string().min(1).optional(),
    model: z.string().min(1).optional(),
    timeoutMs: timeout.optional(),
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
export interface ProviderProfile {
  backend: ProviderName;
  command: string;
  model?: string;
  timeoutMs: number;
}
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
    for (const [name, options] of Object.entries(layer.providers ?? {})) {
      const previous = Object.hasOwn(raw, name) ? raw[name] : undefined;
      // A backend change must not reuse the previous executable or model.
      const inherited =
        previous &&
        options.backend &&
        previous.backend &&
        options.backend !== previous.backend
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
