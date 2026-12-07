import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { loadConfig } from "../src/config.js";

test("global runtime paths survive partial project configuration and explicit options win", async () => {
  const directory = await mkdtemp(join(tmpdir(), "vispaper-config-"));
  try {
    const user = join(directory, "user.json"),
      project = join(directory, "project.json");
    await writeFile(
      user,
      JSON.stringify({
        python: "/python/with-pymupdf",
        providers: {
          codex: { command: "/agent/codex", model: "default-model" },
        },
        reader: { audience: "Configured reader" },
      }),
    );
    await writeFile(
      project,
      JSON.stringify({
        providers: { codex: { model: "project-model" } },
        reader: { minutes: 8 },
      }),
    );
    const result = await loadConfig(project, true, user);
    assert.equal(result.python, "/python/with-pymupdf");
    assert.equal(result.providers.codex?.command, "/agent/codex");
    assert.equal(result.providers.codex?.model, "project-model");
    assert.equal(result.reader.audience, "Configured reader");
    assert.equal(result.reader.minutes, 8);
    await assert.rejects(
      loadConfig(join(directory, "missing"), true, user),
      /ENOENT/,
    );
    await writeFile(project, "[]");
    await assert.rejects(loadConfig(project, true, user), /must be an object/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
