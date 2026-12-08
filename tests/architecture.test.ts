import { test } from "node:test";
import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { build } from "esbuild";

const dependencies: Record<string, string[]> = {
  core: ["core"],
  runtime: ["runtime"],
  ingest: ["ingest", "core", "runtime"],
  agent: ["agent", "ingest", "core", "runtime"],
  reader: ["reader", "core"],
  web: ["web", "reader", "core"],
  export: ["export", "reader", "ingest", "core", "runtime"],
  application: ["application", "agent", "export", "ingest", "core", "runtime"],
  local: ["local", "application", "agent", "ingest", "core", "runtime"],
  fixtures: ["fixtures", "export", "ingest", "core", "runtime"],
  evaluation: ["evaluation", "reader", "application", "agent", "export", "fixtures", "ingest", "core", "runtime"],
  cli: ["cli", "evaluation", "local", "application", "agent", "export", "fixtures", "ingest", "core", "runtime"],
};

test("source layers enforce one-way runtime dependencies and browser boundaries", async () => {
  const entries: string[] = [];
  for (const layer of Object.keys(dependencies)) {
    for (const path of await readdir(join("src", layer), { recursive: true })) {
      if (/\.tsx?$/.test(path)) entries.push(join("src", layer, path));
    }
  }
  const result = await build({ entryPoints: entries, outdir: "architecture-check", write: false,
    bundle: true, metafile: true, packages: "external", platform: "node", jsx: "automatic", logLevel: "silent" });
  for (const [path, input] of Object.entries(result.metafile!.inputs)) {
    const layer = path.split("/")[1]!;
    assert.ok(dependencies[layer], `Unclassified module: ${path}`);
    for (const dependency of input.imports) {
      if (!dependency.external) {
        const target = dependency.path.split("/")[1]!;
        assert.ok(dependencies[layer]!.includes(target), `${path} → ${dependency.path}`);
      } else if (["core", "reader", "web"].includes(layer)) {
        assert.ok(!dependency.path.startsWith("node:"), `${path} → ${dependency.path}`);
        if (layer === "core") assert.equal(dependency.path, "zod", path);
      }
    }
  }
});

test("headless generation bundles without the reader, React or visualization libraries", async () => {
  const result = await build({ entryPoints: ["src/agent/generate.ts"], write: false, bundle: true,
    metafile: true, platform: "node", format: "esm", logLevel: "silent" });
  for (const path of Object.keys(result.metafile!.inputs)) {
    assert.ok(!/src\/(?:reader|export|web|cli|local|application)\//.test(path), path);
    assert.ok(!/node_modules\/(?:react|react-dom|katex|vega[^/]*)\//.test(path), path);
  }
});
