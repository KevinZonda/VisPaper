import { readFile } from "node:fs/promises";
import { z } from "zod";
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
export async function loadConfig(
  file: string,
  explicit = false,
): Promise<Config> {
  try {
    return configSchema.parse(JSON.parse(await readFile(file, "utf8")));
  } catch (error) {
    if (!explicit && (error as NodeJS.ErrnoException).code === "ENOENT")
      return configSchema.parse({});
    throw error;
  }
}
