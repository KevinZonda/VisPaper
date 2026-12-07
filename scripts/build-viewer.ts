import { build, createLogger } from "vite";
import { Console } from "node:console";
import { mkdir, mkdtemp, copyFile, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createComponentsDemo } from "../src/fixtures/components-demo.js";

const output = resolve("dist/viewer");
await mkdir(output, { recursive: true });
// Keep npm pack --json machine-readable while retaining build diagnostics.
await build({ logLevel: "warn", customLogger: createLogger("warn", { allowClearScreen: false,
  console: new Console({ stdout: process.stderr, stderr: process.stderr }) }) });
// Keep the packaged localhost routes and hosted paths identical.
const nested = join(output, "viewer", "index.html");
let html = (await readFile(nested, "utf8")).replace(/(\b(?:src|href)=["'])\.\.\//g, "$1./");
if (/<div\s+id=["']app-root["']\s*>\s*<\/div>/.test(html)) {
  const [{ createElement }, { renderToString }, { AppShell }] = await Promise.all([
    import("react"), import("react-dom/server"), import("../src/web/components/app-shell.js"),
  ]);
  html = html.replace(/(<div\s+id=["']app-root["']\s*>)\s*(<\/div>)/, () => `<div id="app-root">${renderToString(createElement(AppShell))}</div>`);
}
await writeFile(join(output, "index.html"), html);
await rm(join(output, "viewer"), { recursive: true, force: true });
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
