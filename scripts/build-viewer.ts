import { build } from "esbuild";
import { mkdir, mkdtemp, copyFile, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createComponentsDemo } from "../src/components-demo.js";

const output = resolve("dist/viewer");
await mkdir(output, { recursive: true });
await build({
  entryPoints: ["src/viewer.ts"],
  outfile: join(output, "viewer.js"),
  bundle: true,
  minify: true,
  platform: "browser",
  format: "iife",
  target: "es2022",
});
await copyFile("viewer/index.html", join(output, "index.html"));
await writeFile(join(output, "styles.css"), [
  await readFile("src/styles.css", "utf8"),
  await readFile("viewer/styles.css", "utf8"),
].join("\n"));
await writeFile(join(output, ".nojekyll"), "");
const temp = await mkdtemp(join(tmpdir(), "vispaper-viewer-demo-"));
try {
  // This explicit teaching fixture needs neither Python nor a model login.
  await createComponentsDemo(temp, "json");
  await copyFile(join(temp, "report.portable.json"), join(output, "demo.json"));
} finally {
  await rm(temp, { recursive: true, force: true });
}
console.error(`Static Viewer: ${output}`);
