import { readFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { ReaderOptions } from "./schema.js";

const manifestSchema = z
  .object({
    version: z.literal(1),
    policy: z.string().min(1),
    skills: z
      .array(
        z
          .object({
            name: z.string().min(1),
            languages: z.array(z.enum(["zh", "en"])).min(1),
            path: z.string().min(1),
            source: z.url(),
            revision: z.string().regex(/^[a-f0-9]{40}$/),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();

const defaultDirectory = fileURLToPath(new URL("../skills/", import.meta.url));

export async function loadRequiredSkills(
  language: ReaderOptions["language"],
  directory = defaultDirectory,
): Promise<{ names: string[]; prompt: string }> {
  const root = resolve(directory);
  const read = async (path: string): Promise<string> => {
    const file = resolve(root, path);
    if (!file.startsWith(root + sep))
      throw new Error(`Required skill path must be inside ${root}: ${path}`);
    const content = await readFile(file, "utf8");
    if (!content.trim()) throw new Error(`Required skill file is empty: ${path}`);
    return content;
  };
  try {
    const manifest = manifestSchema.parse(
      JSON.parse(await read("required.json")),
    );
    const names = manifest.skills.map((skill) => skill.name);
    if (new Set(names).size !== names.length)
      throw new Error("Required skill names must be unique");
    const selected = manifest.skills.filter((skill) =>
      skill.languages.includes(language),
    );
    if (!selected.length)
      throw new Error(`No required skills configured for ${language}`);
    const policy = await read(manifest.policy);
    const content: string[] = [];
    for (const skill of selected) {
      const markdown = await read(skill.path);
      content.push(
        `BEGIN REQUIRED SKILL: ${skill.name}\n${markdown}\nEND REQUIRED SKILL: ${skill.name}`,
      );
    }
    return {
      names: selected.map((skill) => skill.name),
      prompt: `MANDATORY WRITING SKILLS (${language})\n${content.join("\n\n")}\n\nINTEGRATION POLICY (takes precedence over conflicting skill guidance):\n${policy}`,
    };
  } catch (error) {
    throw new Error(
      `Cannot load required skills for ${language}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}
