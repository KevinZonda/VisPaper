import { readFile } from "node:fs/promises";
import { z } from "zod";
import { join } from "node:path";
import { homedir } from "node:os";
import { providerNames } from "./providers.js";

const provider = z.enum(providerNames);
const providerOptions = z
  .object({
    command: z.string().min(1).optional(),
    model: z.string().min(1).optional(),
    timeoutMs: z.number().int().min(1000).max(3600000).optional(),
  })
  .strict();
const configSchema = z
  .object({
    python: z.string().min(1).optional(),
    defaultProvider: provider.default("kimi"),
    reader: z
      .object({
        audience: z
          .string()
          .min(1)
          .default("有基础编程经验，希望理解论文方法的读者"),
        minutes: z.number().int().min(3).max(60).default(12),
        language: z.enum(["zh", "en"]).default("zh"),
      })
      .default({
        audience: "有基础编程经验，希望理解论文方法的读者",
        minutes: 12,
        language: "zh",
      }),
    providers: z
      .object({
        kimi: providerOptions.optional(),
        mcode: providerOptions.optional(),
        codex: providerOptions.optional(),
      })
      .default({}),
    stages: z
      .object({ writer: provider.optional(), reviewer: provider.optional() })
      .default({}),
  })
  .strict();
export type Config = z.infer<typeof configSchema>;
export const userConfigPath = join(
  process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"),
  "vispaper",
  "config.json",
);
export async function loadConfig(
  file: string,
  explicit = false,
  userFile = userConfigPath,
): Promise<Config> {
  const read = async (
    path: string,
    optional: boolean,
  ): Promise<Record<string, any>> => {
    try {
      const raw: unknown = JSON.parse(await readFile(path, "utf8"));
      if (!raw || typeof raw !== "object" || Array.isArray(raw))
        throw new Error(`Config must be an object: ${path}`);
      configSchema.parse(raw);
      return raw as Record<string, any>;
    } catch (error) {
      if (optional && (error as NodeJS.ErrnoException).code === "ENOENT")
        return {};
      throw error;
    }
  };
  const user = await read(userFile, true),
    project = await read(file, !explicit);
  const providers = { ...user.providers, ...project.providers };
  for (const name of providerNames)
    if (user.providers?.[name] || project.providers?.[name])
      providers[name] = {
        ...user.providers?.[name],
        ...project.providers?.[name],
      };
  return configSchema.parse({
    ...user,
    ...project,
    reader: { ...user.reader, ...project.reader },
    providers,
    stages: { ...user.stages, ...project.stages },
  });
}
