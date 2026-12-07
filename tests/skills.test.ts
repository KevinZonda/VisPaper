import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { z } from "zod";
import { loadRequiredSkills } from "../src/agent/skills.js";
import { structured } from "../src/agent/structured.js";
import type { AIProvider } from "../src/agent/providers.js";

test("required skills include complete local content and select the output language", async () => {
  for (const language of ["zh", "en"] as const) {
    const skills = await loadRequiredSkills(language);
    const anti = language === "zh"
      ? "anti-defensive-writing"
      : "anti-defensive-writing-en";
    assert.deepEqual(skills.names, ["shuorenhua", anti]);
    for (const name of skills.names) {
      const markdown = await readFile(resolve("skills", name, "SKILL.md"), "utf8");
      assert.ok(skills.prompt.includes(markdown));
    }
    const other = language === "zh"
      ? "anti-defensive-writing-en"
      : "anti-defensive-writing";
    assert.ok(!skills.prompt.includes(`BEGIN REQUIRED SKILL: ${other}\n`));
    const policy = await readFile(resolve("skills/POLICY.md"), "utf8");
    assert.ok(skills.prompt.endsWith(policy));
  }
});

test("missing, empty and invalid required skill files fail explicitly", async () => {
  const directory = await mkdtemp(join(tmpdir(), "vispaper-skills-"));
  try {
    await assert.rejects(loadRequiredSkills("zh", directory), /Cannot load required skills/);
    const manifest = {
      version: 1,
      policy: "POLICY.md",
      skills: [{
        name: "required-fixture",
        languages: ["zh"],
        path: "SKILL.md",
        source: "https://example.com/skill",
        revision: "a".repeat(40),
      }],
    };
    await writeFile(join(directory, "required.json"), JSON.stringify(manifest));
    await writeFile(join(directory, "POLICY.md"), "Preserve source evidence.");
    await assert.rejects(loadRequiredSkills("zh", directory), /SKILL.md/);
    await writeFile(join(directory, "SKILL.md"), " \n");
    await assert.rejects(loadRequiredSkills("zh", directory), /empty/);
    await writeFile(join(directory, "SKILL.md"), "Write clearly.");
    const first = await loadRequiredSkills("zh", directory);
    await writeFile(join(directory, "SKILL.md"), "Write clearly and precisely.");
    const updated = await loadRequiredSkills("zh", directory);
    assert.notEqual(updated.prompt, first.prompt);
    await assert.rejects(loadRequiredSkills("en", directory), /No required skills/);
    await writeFile(join(directory, "required.json"), "{invalid");
    await assert.rejects(loadRequiredSkills("zh", directory), /Cannot load required skills/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("model requests and repair requests contain required skills, with separate language caches", async () => {
  const output = await mkdtemp(join(tmpdir(), "vispaper-skill-prompts-"));
  const prompts: string[] = [];
  const provider: AIProvider = {
    name: "required-skills-fixture",
    async complete(request) {
      prompts.push(request.prompt);
      return {
        text: prompts.length === 1 ? '{"ok":"invalid"}' : '{"ok":true}',
        provider: "fixture",
        durationMs: 1,
      };
    },
  };
  const options = {
    name: "skills-test",
    provider,
    prompt: "Return the requested object.",
    schema: z.object({ ok: z.boolean() }),
    output,
  };
  try {
    const zh = await loadRequiredSkills("zh");
    const en = await loadRequiredSkills("en");
    await structured({ ...options, language: "zh" });
    assert.equal(prompts.length, 2);
    assert.ok(prompts.every((prompt) => prompt.includes(zh.prompt)));
    await structured({ ...options, language: "zh" });
    assert.equal(prompts.length, 2);
    await structured({ ...options, language: "en" });
    assert.equal(prompts.length, 3);
    assert.ok(prompts[2]!.includes(en.prompt));
    await structured({ ...options, language: "en" });
    assert.equal(prompts.length, 3);
  } finally {
    await rm(output, { recursive: true, force: true });
  }
});
