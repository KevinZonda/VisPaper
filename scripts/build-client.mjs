import { build } from "esbuild";
import { copyFile, chmod } from "node:fs/promises";
await build({
  entryPoints: ["src/client.ts"],
  outfile: "dist/client.bundle.js",
  bundle: true,
  minify: true,
  platform: "browser",
  format: "iife",
  target: "es2022",
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
});
await copyFile("src/reader/styles.css", "dist/styles.css");
await chmod("dist/cli.js", 0o755);
