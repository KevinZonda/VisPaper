import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, relative, resolve, sep } from "node:path";

// Keep installed JavaScript entry points compatible while source imports use layers.
const entries = JSON.parse(await readFile(new URL("./compat-entries.json", import.meta.url), "utf8"));
for (const [entry, destinations] of Object.entries(entries)) {
  const output = resolve("dist", entry);
  await mkdir(dirname(output), { recursive: true });
  const content = (Array.isArray(destinations) ? destinations : [destinations]).map(destination => {
    let path = relative(dirname(output), resolve("dist", destination)).split(sep).join("/");
    if (!path.startsWith(".")) path = "./" + path;
    return `export * from ${JSON.stringify(path)};`;
  }).join("\n");
  await writeFile(output, "// Compatibility entry. Import the layer module for new integrations.\n" + content + "\n");
}
