import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import {
  mkdtemp,
  mkdir,
  readFile,
  writeFile,
  chmod,
  rm,
  realpath,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(".");
const temp = await mkdtemp(join(tmpdir(), "vispaper installed test "));
const work = join(temp, "working directory"),
  prefix = join(temp, "installation");
await mkdir(work, { recursive: true });
function run(command, args, cwd = work) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "",
      stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (text) => (stdout += text));
    child.stderr.on("data", (text) => (stderr += text));
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0
        ? resolve(stdout.trim())
        : reject(
            new Error(
              `${command} ${args[0]} failed (${code}): ${stderr.slice(-2500)}`,
            ),
          ),
    );
  });
}
let server;
try {
  console.log("Packing the executable and runtime assets…");
  const [packed] = JSON.parse(
    await run("npm", ["pack", "--json", "--pack-destination", temp], root),
  );
  const paths = new Set(packed.files.map((file) => file.path));
  for (const path of [
    "dist/cli.js",
    "dist/client.bundle.js",
    "dist/styles.css",
    "scripts/extract_pdf.py",
    "skills/required.json",
    "examples/override-gap/report.json",
    "examples/2604.23750v3.pdf",
  ])
    assert.ok(paths.has(path), `Package includes ${path}`);
  assert.ok(
    ![...paths].some(
      (path) => path.startsWith("output/") || path.startsWith("src/"),
    ),
    "No generated reports or development source in the package",
  );
  await run("npm", [
    "install",
    "--prefix",
    prefix,
    "--omit=dev",
    "--ignore-scripts",
    "--no-audit",
    "--no-fund",
    join(temp, packed.filename),
  ]);
  const cli = join(prefix, "node_modules", ".bin", "vispaper");
  const installed = join(prefix, "node_modules", "vispaper");
  assert.ok((await realpath(cli)).endsWith("dist/cli.js"));
  assert.match(await run(cli, ["--version"]), /^vispaper \d+\.\d+\.\d+$/);
  assert.ok((await run(cli, ["--help"])).includes("vispaper explain"));
  console.log(
    "Installed command works from a directory outside the repository.",
  );

  const demo = JSON.parse(
    await run(cli, ["demo", "-o", join(work, "real example"), "--json"]),
  );
  assert.ok((await readFile(demo.html, "utf8")).includes("新知识写进去了"));
  const rendered = JSON.parse(
    await run(cli, [
      "render",
      join(demo.output, "report.json"),
      "-o",
      join(work, "rendered"),
      "--json",
    ]),
  );
  assert.ok(
    (await readFile(rendered.html, "utf8")).includes("data:image/jpeg;base64,"),
  );
  const preview = spawn(cli, ["serve", demo.output, "--port", "0", "--json"], {
    cwd: work,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const closed = new Promise((resolve) => preview.once("close", resolve));
  try {
    const listening = await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("Preview did not start")),
        8000,
      );
      let buffer = "";
      preview.stdout.setEncoding("utf8");
      preview.stdout.on("data", (chunk) => {
        buffer += chunk;
        if (buffer.includes("\n")) {
          clearTimeout(timer);
          try {
            resolve(JSON.parse(buffer.trim()));
          } catch (error) {
            reject(error);
          }
        }
      });
      preview.on("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
      preview.on("exit", (code) => {
        clearTimeout(timer);
        if (code !== 0) reject(new Error(`Preview exited ${code}`));
      });
    });
    const response = await fetch(listening.url);
    assert.ok(response.ok);
    assert.ok((await response.text()).includes("新知识写进去了"));
  } finally {
    preview.kill("SIGTERM");
    await closed;
  }
  const teaching = JSON.parse(
    await run(cli, [
      "demo",
      "--teaching",
      "-o",
      join(work, "teaching"),
      "--json",
    ]),
  );

  const fake = join(temp, "model-fixture.mjs");
  await writeFile(
    fake,
    `#!/usr/bin/env node\nimport{readFileSync,writeFileSync}from'node:fs';const args=process.argv;if(args.includes('--version')){console.log('fixture-cli 1.0');process.exit(0);}let input='';for await(const chunk of process.stdin)input+=chunk;const schema=JSON.parse(readFileSync(args[args.indexOf('--output-schema')+1],'utf8'));const name=schema.properties.sections?'narrative':'analysis';writeFileSync(args[args.indexOf('--output-last-message')+1],readFileSync(${JSON.stringify(teaching.output)}+'/'+name+'.json'));\n`,
  );
  await chmod(fake, 0o755);
  const config = join(work, "config.json");
  await writeFile(
    config,
    JSON.stringify({
      defaultProvider: "codex",
      providers: { codex: { command: fake } },
    }),
  );
  const health = JSON.parse(
    await run(cli, [
      "doctor",
      "--provider",
      "codex",
      "--config",
      config,
      "--json",
    ]),
  );
  assert.equal(health.pdf.available, true);
  assert.equal(health.providers[0].installed, true);
  const local = JSON.parse(
    await run(cli, [
      "explain",
      join(installed, "tests/fixtures/teaching-paper.md"),
      "--config",
      config,
      "-o",
      join(work, "local"),
      "--json",
    ]),
  );
  assert.ok((await readFile(local.html, "utf8")).includes("找到答案之后"));

  const pdf = await readFile(
    join(installed, "tests/fixtures/teaching-paper.pdf"),
  );
  server = createServer((request, response) => {
    response.writeHead(200, { "Content-Type": "application/pdf" });
    response.end(pdf);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}/paper.pdf`;
  const remote = JSON.parse(
    await run(cli, [
      "explain",
      url,
      "--config",
      config,
      "-o",
      join(work, "remote"),
      "--json",
    ]),
  );
  const source = JSON.parse(
    await readFile(join(remote.output, "source.json"), "utf8"),
  );
  assert.equal(source.originUrl, url);
  assert.equal(source.pages.length, 4);
  assert.ok(
    (await readFile(remote.html, "utf8")).includes("data:image/jpeg;base64,"),
  );
  console.log(
    "PASS: version, help, real demo, render, serve, doctor, local explain, URL explain, and JSON output.",
  );
  console.log(
    "Model calls used deterministic fixtures; no live AI request was made.",
  );
} finally {
  if (server) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  await rm(temp, { recursive: true, force: true });
}
