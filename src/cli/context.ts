import { resolve, join } from "node:path";
import { createAIProvider } from "../agent/provider-factory.js";
import { loadConfig, getProfile, resolvePipeline } from "../agent/config.js";
import type { OutputFormat } from "../export/html.js";
import { LocalLibrary, defaultStateDirectory } from "../local/library.js";
import { integer, type Flags } from "./options.js";

export const jsonOutput = process.argv.includes("--json");
export const print = (text: string, data: unknown): void =>
  console.log(jsonOutput ? JSON.stringify(data) : text);

export async function createContext(flags: Flags) {
  const format = flags.format ?? "both";
  if (!["both", "json", "html"].includes(format))
    throw new Error("format must be both, json or html");
  const outputFormat = format as OutputFormat;
  const number = integer;
  const artifacts = (output: string, selectedFormat = outputFormat) => ({
    output,
    ...(selectedFormat !== "json" ? { html: join(output, "index.html") } : {}),
    ...(selectedFormat !== "html"
      ? { portable: join(output, "report.portable.json") }
      : {}),
  });
  const artifactText = (output: string, selectedFormat = outputFormat) =>
    [
      selectedFormat !== "json" ? `HTML: ${join(output, "index.html")}` : "",
      selectedFormat !== "html"
        ? `Viewer JSON: ${join(output, "report.portable.json")}`
        : "",
    ]
      .filter(Boolean)
      .join("\n");
  const config = await loadConfig(
    resolve(flags.config ?? ".vispaper.json"),
    !!flags.config,
  );
  if (flags.python) process.env.VISPAPER_PYTHON = flags.python;
  else if (config.python && !process.env.VISPAPER_PYTHON)
    process.env.VISPAPER_PYTHON = config.python;
  const pipeline = resolvePipeline(config, {
    provider: flags.provider,
    excerpts: flags.excerpts,
    analysis: flags.analysis,
    writer: flags.writer,
    reviewer: flags.reviewer,
  });
  const options = (name: string, generation = true) => ({
    ...getProfile(config, name),
    ...(flags.timeout
      ? { timeoutMs: integer(flags.timeout, 600, 1, 3600) * 1000 }
      : {}),
    ...(generation && flags.model ? { model: flags.model } : {}),
  });
  const connection = (name: string, generation = true) => createAIProvider(options(name, generation), name);
  const stateDirectory = resolve(flags["state-dir"] ?? process.env.VISPAPER_STATE_DIR ?? defaultStateDirectory);
  const library = new LocalLibrary(stateDirectory);
  const register = async (output: string): Promise<void> => {
    try { await library.addFile(join(output, "report.json")); }
    catch (error) { console.error(`讲解已保存，但未加入书架：${String(error)}`); }
  };
  return { flags, config, pipeline, outputFormat, artifacts, artifactText, number,
    options, connection, stateDirectory, library, register, print, jsonOutput };
}

export type CliContext = Awaited<ReturnType<typeof createContext>>;
