import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  loadConfig,
  normalizeConfig,
  resolvePipeline,
  getProfile,
} from "../src/agent/config.js";
import { CliProvider } from "../src/agent/providers.js";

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

test("named profiles share a backend while keeping their own model, deadline and cache identity", () => {
  const config = normalizeConfig([
    {
      providers: { codex: { command: "/machine/codex" } },
    },
    {
      version: 1,
      providers: {
        reader: { backend: "codex", model: "reading-model", timeoutMs: 180000 },
        writer: { backend: "codex", model: "writing-model", timeoutMs: 90000 },
      },
      pipeline: {
        excerpts: "reader",
        analysis: "reader",
        narrative: "writer",
        review: null,
      },
    },
  ]);
  assert.equal(config.providers.reader!.command, "/machine/codex");
  assert.equal(config.providers.writer!.command, "/machine/codex");
  assert.equal(config.providers.reader!.model, "reading-model");
  assert.equal(config.providers.writer!.timeoutMs, 90000);
  const reader = new CliProvider("codex", config.providers.reader, "reader");
  const writer = new CliProvider("codex", config.providers.writer, "writer");
  assert.notEqual(reader.cacheKey, writer.cacheKey);
  assert.equal(JSON.parse(reader.cacheKey).backend, "codex");
  assert.equal(JSON.parse(reader.cacheKey).name, "reader");
});

test("project profile fields merge over user settings and null explicitly disables review", () => {
  const config = normalizeConfig([
    {
      providers: {
        reader: {
          backend: "codex",
          command: "/machine/reader",
          model: "base-model",
        },
        judge: { backend: "mcode" },
      },
      pipeline: { analysis: "reader", review: "judge" },
    },
    {
      providers: { reader: { model: "project-model" } },
      pipeline: { review: null },
    },
  ]);
  assert.equal(config.providers.reader!.command, "/machine/reader");
  assert.equal(config.providers.reader!.model, "project-model");
  assert.equal(config.pipeline.analysis, "reader");
  assert.equal(config.pipeline.review, null);
});

test("CLI stage selections override file routes without modifying the saved config", () => {
  const config = normalizeConfig([
    {
      providers: {
        reader: { backend: "codex" },
        writer: { backend: "codex" },
        judge: { backend: "mcode" },
      },
      pipeline: {
        excerpts: "reader",
        analysis: "reader",
        narrative: "writer",
        review: "judge",
      },
    },
  ]);
  assert.deepEqual(
    resolvePipeline(config, {
      provider: "kimi",
      analysis: "reader",
      writer: "writer",
      reviewer: "none",
    }),
    {
      excerpts: "kimi",
      analysis: "reader",
      narrative: "writer",
      review: null,
    },
  );
  assert.equal(config.pipeline.review, "judge");
  assert.throws(
    () => resolvePipeline(config, { writer: "missing" }),
    /pipeline.narrative: Unknown provider/,
  );
});

test("legacy defaults and stages normalize into v1 and explicit pipeline bindings win", () => {
  const config = normalizeConfig([
    { defaultProvider: "codex", stages: { writer: "kimi", reviewer: "mcode" } },
  ]);
  assert.deepEqual(config.pipeline, {
    excerpts: "codex",
    analysis: "codex",
    narrative: "kimi",
    review: "mcode",
  });
  const newer = normalizeConfig([
    {
      defaultProvider: "codex",
      stages: { reviewer: "mcode" },
      pipeline: { narrative: "mcode", review: null },
    },
  ]);
  assert.equal(newer.pipeline.narrative, "mcode");
  assert.equal(newer.pipeline.review, null);
});

test("invalid names, unsupported backends, unknown bindings and invalid timeouts fail at startup", () => {
  assert.throws(
    () => normalizeConfig([{ providers: { custom: {} } }]),
    /must define backend/,
  );
  assert.throws(
    () => normalizeConfig([{ pipeline: { analysis: "missing" } }]),
    /pipeline.analysis/,
  );
  assert.throws(
    () =>
      normalizeConfig([
        { providers: { custom: { backend: "unknown" as any } } },
      ]),
    /Invalid option/,
  );
  assert.throws(
    () =>
      normalizeConfig([
        { providers: { custom: { backend: "codex", timeoutMs: 0 } } },
      ]),
    /Too small/,
  );
  assert.throws(
    () => normalizeConfig([{ providers: { none: { backend: "codex" } } }]),
    /reserved/,
  );
  assert.throws(
    () => getProfile(normalizeConfig([]), "toString"),
    /Unknown provider/,
  );
});

test("changing a profile backend resets the previous backend executable and model", () => {
  const config = normalizeConfig([
    {
      providers: {
        custom: {
          backend: "codex",
          command: "/codex-only",
          model: "codex-model",
        },
      },
    },
    { providers: { custom: { backend: "kimi" } } },
  ]);
  assert.equal(config.providers.custom!.backend, "kimi");
  assert.equal(config.providers.custom!.command, "kimi");
  assert.equal(config.providers.custom!.model, undefined);
});
