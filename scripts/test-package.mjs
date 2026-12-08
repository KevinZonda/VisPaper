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
import { tmpdir, homedir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(".");
const temp = await mkdtemp(join(tmpdir(), "vispaper installed test "));
const work = join(temp, "working directory"),
  prefix = join(temp, "installation");
await mkdir(work, { recursive: true });
const childEnvironment = { ...process.env, XDG_CONFIG_HOME: join(temp, 'isolated-config'), VISPAPER_STATE_DIR: join(temp, 'isolated-state') };
// Keep only the host Python selection; do not inherit real model routes.
try {
  const host = JSON.parse(await readFile(join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'vispaper/config.json'), 'utf8'));
  if (!childEnvironment.VISPAPER_PYTHON && typeof host.python === 'string') childEnvironment.VISPAPER_PYTHON = host.python;
} catch (error) { if (error.code !== 'ENOENT') throw error; }
function run(command, args, cwd = work) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      shell: false,
      env: childEnvironment,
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
let piServer;
async function withBridge(cli, args, check) {
  const child = spawn(cli, [...args, ...(args[0] === "web" ? [] : ["--local"]), "--no-open", "--json"], {
    cwd: work, env: childEnvironment, stdio: ["ignore", "pipe", "pipe"],
  });
  const closed = new Promise(resolve => child.once("close", resolve));
  let stderr = "";
  child.stderr.setEncoding("utf8"); child.stderr.on("data", text => { stderr += text; });
  try {
    const listening = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Bridge did not start: ${stderr}`)), 15000);
      let buffer = "";
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", chunk => {
        buffer += chunk;
        const lines = buffer.split("\n"); buffer = lines.pop();
        for (const line of lines) {
          try { const value = JSON.parse(line); if (value.endpoint) { clearTimeout(timer); resolve(value); } }
          catch (error) { clearTimeout(timer); reject(error); }
        }
      });
      child.on("error", error => { clearTimeout(timer); reject(error); });
      child.on("close", code => { clearTimeout(timer); reject(new Error(`Bridge exited ${code}: ${stderr}`)); });
    });
    const token = new URLSearchParams(new URL(listening.url).hash.slice(1)).get("token");
    const api = (path, init = {}) => fetch(`${listening.endpoint}/v1/${path}`, {
      ...init, headers: { Origin: listening.endpoint, Authorization: `Bearer ${token}`, ...init.headers },
    });
    await check(listening, api);
  } finally { child.kill("SIGTERM"); await closed; }
}
try {
  console.log("Packing the executable and runtime assets…");
  const [packed] = JSON.parse(
    await run("npm", ["pack", "--json", "--pack-destination", temp], root),
  );
  const paths = new Set(packed.files.map((file) => file.path));
  const compatibilityEntries = JSON.parse(await readFile(join(root, "scripts/compat-entries.json"), "utf8"));
  for (const path of Object.keys(compatibilityEntries))
    assert.ok(paths.has(`dist/${path}`), `Package preserves dist/${path}`);
  for (const path of [
    "dist/cli.js",
    "dist/client.bundle.js",
    "dist/styles.css",
    "dist/viewer/index.html",
    "dist/viewer/viewer.js",
    "dist/viewer/demo.json",
    "dist/pi-provider.js",
    "dist/agent/index.js",
    "dist/application/index.js",
    "dist/core/index.js",
    "dist/export/index.js",
    "dist/local/index.js",
    "dist/reader/index.js",
    "vispaper.pi.example.json",
    "vispaper.deepseek.example.json",
    "tests/fixtures/blocks-paper.md",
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
  const exported = JSON.parse(
    await run(cli, [
      "export",
      join(demo.output, "report.json"),
      "-o",
      join(work, "portable"),
      "--json",
    ]),
  );
  assert.equal(exported.html, undefined);
  const portable = JSON.parse(await readFile(exported.portable, "utf8"));
  assert.ok(
    portable.source.pages.every((page) =>
      page.image.startsWith("data:image/jpeg;base64,"),
    ),
  );
  const moved = JSON.parse(
    await run(cli, [
      "render",
      exported.portable,
      "-o",
      join(work, "moved report"),
      "--json",
    ]),
  );
  assert.ok((await readFile(moved.html, "utf8")).includes("新知识写进去了"));
  const preview = spawn(cli, ["serve", demo.output, "--port", "0", "--json"], {
    cwd: work,
    env: childEnvironment,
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

  const components = JSON.parse(await run(cli, ["demo", "--components", "--out", join(work, "components"), "--json"]));
  const componentReport = JSON.parse(await readFile(components.portable, "utf8"));
  assert.equal(componentReport.version, 2);
  const componentBlocks = componentReport.narrative.sections.flatMap(section => section.blocks);
  assert.ok(componentBlocks.some(block => block.kind === "table"));
  assert.ok(componentBlocks.some(block => block.kind === "diagram"));
  assert.deepEqual(componentBlocks.filter(block => block.kind === "plot").map(block => block.chartType).sort(), ["line", "scatter"]);

  const fake = join(temp, "model-fixture.mjs");
  const trace = join(temp, "model-calls.jsonl");
  await writeFile(
    fake,
    [
      "#!/usr/bin/env node",
      "import{readFileSync,writeFileSync,appendFileSync}from'node:fs';",
      "const args=process.argv;if(args.includes('--version')){console.log('fixture-cli 1.0');process.exit(0);}",
      "let input='';for await(const chunk of process.stdin)input+=chunk;",
      "const arg=args[args.indexOf('--output-schema')+1];const schema=JSON.parse(arg.startsWith('{')?arg:readFileSync(arg,'utf8'));",
      "const name=schema.properties.sections?'narrative':schema.properties.issues?'review':schema.properties.excerpts?'excerpts':'analysis';",
      "const fixture=" + JSON.stringify(teaching.output) + ";",
      "appendFileSync(" +
        JSON.stringify(trace) +
        ",JSON.stringify({name,model:args.includes('--model')?args[args.indexOf('--model')+1]:null})+'\\n');",
      "const e=JSON.parse(readFileSync(fixture+'/analysis.json')).evidence[0];let text=name==='review'?JSON.stringify({summary:'Fixture review',issues:[]}):name==='excerpts'?JSON.stringify({excerpts:[{page:e.page,quote:e.quote,topic:'background'}]}):readFileSync(fixture+'/'+name+'.json','utf8');",
      "if(name==='narrative'){const n=JSON.parse(text);n.sections=n.sections.map(({paragraphs,visual,...s})=>({...s,blocks:paragraphs.map(text=>({kind:'paragraph',text,claimIds:s.claimIds})).concat(visual.kind==='none'?[]:[visual])}));text=JSON.stringify(n);}",
      "writeFileSync(args[args.indexOf('--output-last-message')+1],text);",
    ].join("\n"),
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
  const corpus = JSON.parse(await run(cli, ["eval", "list", "--json"]));
  assert.equal(corpus.cases.length, 8);
  const evaluation = JSON.parse(await run(cli, ["eval", "--case", "teaching-text", "--case", "image-only",
    "--out", join(work, "evaluation"), "--json"]));
  assert.equal(evaluation.summary.passed, 2);
  assert.equal(evaluation.summary.expectedRejections.passed, 1);
  assert.equal(evaluation.summary.qualityIncomplete, 1);
  assert.equal(evaluation.summary.usage.inputTokens, null);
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
  const jsonOnly = JSON.parse(
    await run(cli, [
      "explain",
      join(installed, "tests/fixtures/teaching-paper.md"),
      "--config",
      config,
      "--format",
      "json",
      "-o",
      join(work, "json only"),
      "--json",
    ]),
  );
  assert.equal(jsonOnly.html, undefined);
  assert.ok(
    (await readFile(jsonOnly.portable, "utf8")).includes("找到答案之后"),
  );
  await assert.rejects(readFile(join(jsonOnly.output, "index.html")), /ENOENT/);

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
  const named = join(work, "named.json");
  const namedConfig = {
    version: 1,
    providers: {
      extractor: {
        backend: "codex",
        command: fake,
        model: "extract-model",
        timeoutMs: 30000,
      },
      reader: {
        backend: "codex",
        command: fake,
        model: "read-model",
        timeoutMs: 30000,
      },
      writer: {
        backend: "codex",
        command: fake,
        model: "write-model",
        timeoutMs: 30000,
      },
      judge: {
        backend: "mcode",
        command: fake,
        model: "review-model",
        timeoutMs: 30000,
      },
    },
    pipeline: {
      excerpts: "extractor",
      analysis: "reader",
      narrative: "writer",
      review: "judge",
    },
  };
  await writeFile(named, JSON.stringify(namedConfig));
  const resolved = JSON.parse(
    await run(cli, ["config", "--config", named, "--json"]),
  );
  assert.deepEqual(resolved.pipeline, namedConfig.pipeline);
  assert.equal(resolved.providers.writer.model, "write-model");
  const pages = (
    await readFile(join(installed, "tests/fixtures/teaching-paper.md"), "utf8")
  ).split("\n<!-- page -->\n");
  const longPaper = join(work, "long-paper.md");
  await writeFile(
    longPaper,
    pages.map((page) => page.repeat(24)).join("\n<!-- page -->\n"),
  );
  await writeFile(trace, "");
  await run(cli, [
    "explain",
    longPaper,
    "--config",
    named,
    "-o",
    join(work, "named report"),
    "--format",
    "json",
    "--json",
  ]);
  const calls = (await readFile(trace, "utf8"))
    .trim()
    .split("\n")
    .map(JSON.parse);
  assert.ok(calls.filter((call) => call.name === "excerpts").length >= 2);
  for (const call of calls)
    assert.equal(
      call.model,
      {
        excerpts: "extract-model",
        analysis: "read-model",
        narrative: "write-model",
        review: "review-model",
      }[call.name],
    );
  for (const stage of ["analysis", "narrative", "review"])
    assert.equal(calls.filter((call) => call.name === stage).length, 1);
  await writeFile(trace, "");
  const disabled = JSON.parse(
    await run(cli, [
      "explain",
      join(installed, "tests/fixtures/teaching-paper.md"),
      "--config",
      named,
      "--reviewer",
      "none",
      "-o",
      join(work, "no review"),
      "--format",
      "json",
      "--json",
    ]),
  );
  await assert.rejects(
    readFile(join(disabled.output, "review.json")),
    /ENOENT/,
  );
  assert.ok(!(await readFile(trace, "utf8")).includes("review-model"));
  await writeFile(trace, "");
  await run(cli, [
    "explain",
    join(installed, "tests/fixtures/teaching-paper.md"),
    "--config",
    named,
    "--model",
    "override-model",
    "-o",
    join(work, "model override"),
    "--format",
    "json",
    "--json",
  ]);
  const overrides = (await readFile(trace, "utf8"))
    .trim()
    .split("\n")
    .map(JSON.parse);
  assert.deepEqual(
    overrides.map((call) => call.model),
    ["override-model", "override-model", "review-model"],
  );
  const badConfig = join(work, "bad.json");
  await writeFile(
    badConfig,
    JSON.stringify({ ...namedConfig, pipeline: { analysis: "typo" } }),
  );
  await assert.rejects(
    run(cli, ["explain", "does-not-exist.pdf", "--config", badConfig]),
    /pipeline.analysis: Unknown provider/,
  );
  await withBridge(cli, ["view", join(demo.output, "report.json")], async (bridge, api) => {
    assert.equal((await (await api("session")).json()).generate, false);
    assert.equal((await (await api("reports/initial")).json()).narrative.title, portable.narrative.title);
    const html = await (await fetch(bridge.localUrl)).text();
    assert.ok(html.includes('id="generate-form"'));
    assert.ok((await fetch(new URL("viewer.js", bridge.localUrl))).ok);
    assert.equal((await api("jobs", { method: "POST" })).status, 403);
  });
  await withBridge(cli, ["demo", "--teaching", "--open", "--out", join(work, "open teaching")], async (_, api) => {
    assert.ok((await api("reports/initial")).ok);
  });
  await withBridge(cli, ["web", "--config", named, "--out", join(work, "bridge jobs")], async (bridge, api) => {
    const reused = JSON.parse(await run(cli, ["web", "--config", named, "--out", join(work, "bridge jobs"), "--no-open", "--json"]));
    assert.equal(reused.reused, true);
    assert.equal(reused.endpoint, bridge.endpoint);
    assert.equal(bridge.url, bridge.localUrl);
    assert.equal(new URL(bridge.url).origin, bridge.endpoint);
    assert.ok((await (await fetch(bridge.url)).text()).includes('id="workspace-panel"'));
    assert.equal((await (await api("session")).json()).generate, true);
    const submitted = await api("jobs?minutes=9&language=zh", { method: "POST", headers: { "Content-Type": "application/pdf" },
      body: await readFile(join(installed, "tests/fixtures/teaching-paper.pdf")) });
    assert.equal(submitted.status, 202);
    const { id } = await submitted.json();
    let job;
    for (let attempt = 0; attempt < 100; attempt++) {
      job = await (await api(`jobs/${id}`)).json();
      if (!["queued", "running"].includes(job.status)) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(job.status, "complete", job.error);
    assert.ok(job.logs.some(line => /analysis/.test(line)));
    const report = await (await api(`reports/${id}`)).json();
    assert.equal(report.reader.minutes, 9);
    assert.ok(report.source.pages.every(page => page.image.startsWith("data:image/jpeg;base64,")));
  });
  const nativeFixture = JSON.parse(await readFile(join(teaching.output, "report.json"), "utf8"));
  const nativeNarrative = nativeFixture.version === 2 ? nativeFixture.narrative : {
    ...nativeFixture.narrative, sections: nativeFixture.narrative.sections.map(({ paragraphs, visual, ...section }) => ({
      ...section, blocks: paragraphs.map(text => ({ kind: "paragraph", text, claimIds: section.claimIds }))
        .concat(visual.kind === "none" ? [] : [visual]),
    })),
  };
  const nativeDraft = structuredClone(nativeNarrative);
  nativeDraft.sections[0].takeaway = "这个方法保证每次都找对证据。";
  let nativeCalls = 0, nativeReviews = 0;
  piServer = createServer(async (request, response) => {
    let text = ""; for await (const chunk of request) text += chunk;
    const body = JSON.parse(text); nativeCalls++;
    assert.equal(request.url, "/v1/chat/completions");
    const properties = body.tools.find(tool => tool.function.name === "submit_result").function.parameters.properties;
    const data = properties.appendEvidence ? { appendEvidence: [], replaceClaims: [], replaceSections: [nativeNarrative.sections[0]] }
      : properties.issues ? (++nativeReviews === 1 ? { summary: "Fix guarantee", issues: [{ severity: "error", category: "factual", sectionId: nativeNarrative.sections[0].id, message: "Unsupported guarantee" }] } : { summary: "Corrected", issues: [] })
      : properties.sections ? nativeDraft : nativeFixture.analysis;
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    const frame = { id: `native-${nativeCalls}`, object: "chat.completion.chunk", created: 1, model: "native-fixture" };
    response.write(`data: ${JSON.stringify({ ...frame, choices: [{ index: 0, delta: { role: "assistant", tool_calls: [{ index: 0, id: `tool-${nativeCalls}`, type: "function", function: { name: "submit_result", arguments: JSON.stringify(data) } }] }, finish_reason: null }] })}\n\n`);
    response.write(`data: ${JSON.stringify({ ...frame, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }], usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 } })}\n\n`);
    response.end("data: [DONE]\n\n");
  });
  await new Promise(resolve => piServer.listen(0, "127.0.0.1", resolve));
  const nativeConfig = join(work, "native.json");
  await writeFile(nativeConfig, JSON.stringify({
    providers: { native: { runtime: "pi", provider: "package-fixture", model: "native-fixture", api: "openai-completions",
      baseUrl: `http://127.0.0.1:${piServer.address().port}/v1`, timeoutMs: 10000, maxOutputTokens: 8000 } },
    pipeline: { excerpts: "native", analysis: "native", narrative: "native", review: "native" }, agent: { maxRevisions: 1 },
  }));
  const diagnosed = JSON.parse(await run(cli, ["doctor", "--config", nativeConfig, "--json"]));
  assert.equal(diagnosed.providers[0].runtime, "pi"); assert.equal(nativeCalls, 0);
  const externalCalls = await readFile(trace, "utf8");
  await withBridge(cli, ["bridge", "--config", nativeConfig, "--out", join(work, "native bridge")], async (_, api) => {
    const submission = await api("jobs", { method: "POST", headers: { "Content-Type": "application/pdf" },
      body: await readFile(join(installed, "tests/fixtures/teaching-paper.pdf")) });
    assert.equal(submission.status, 202);
    const { id } = await submission.json(); let job;
    for (let attempt = 0; attempt < 100; attempt++) {
      job = await (await api(`jobs/${id}`)).json(); if (job.status !== "running") break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(job.status, "complete", job.error);
    const report = await (await api(`reports/${id}`)).json();
    assert.deepEqual(report.narrative, nativeNarrative);
    const state = JSON.parse(await readFile(join(work, "native bridge", id, "run.json"), "utf8"));
    assert.equal(state.agent.loop, true); assert.equal(state.agent.revisions, 1); assert.equal(state.agent.tokens, 150);
  });
  assert.equal(nativeCalls, 5); assert.equal(await readFile(trace, "utf8"), externalCalls);
  const rechecked = JSON.parse(await run(cli, ["review", join(demo.output, "report.json"),
    "--config", nativeConfig, "--out", join(work, "rechecked report"), "--format", "json", "--json"]));
  assert.equal(nativeCalls, 6, "Re-review calls only the reviewer, without regenerating analysis or narrative");
  const recheckedReport = JSON.parse(await readFile(rechecked.portable, "utf8"));
  assert.equal(recheckedReport.verification.passed, true);
  const recheckedState = JSON.parse(await readFile(join(rechecked.output, "run.json"), "utf8"));
  assert.equal(recheckedState.operation, "review"); assert.equal(recheckedState.agent.steps, 1);
  await assert.rejects(run(cli, ["review", join(demo.output, "report.json"), "--reviewer", "none"]), /requires a reviewer/);
  console.log(
    "PASS: installed CLI, exports, stage routing, handoff, local web workspace, bridge PDF generation, embedded Pi review/repair loop, and re-review without regeneration.",
  );
  console.log(
    "Model calls used deterministic fixtures; no live AI request was made.",
  );
} finally {
  if (piServer) { piServer.closeAllConnections(); await new Promise(resolve => piServer.close(resolve)); }
  if (server) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  await rm(temp, { recursive: true, force: true });
}
