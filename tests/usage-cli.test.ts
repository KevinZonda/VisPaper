import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createDemo } from "../src/fixtures/demo.js";
import { runProcess } from "../src/runtime/process.js";

test("CLI Pi statistics stay on stderr and persist in run.json without contaminating JSON output", async () => {
  const root = await mkdtemp(join(tmpdir(), "vispaper-usage-cli-"));
  let calls = 0;
  const server = createServer(async (request, response) => {
    for await (const _ of request) { /* Consume the fixture request. */ }
    calls++;
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    const frame = { id: "usage-cli", object: "chat.completion.chunk", created: 1, model: "fixture" };
    response.write(`data: ${JSON.stringify({ ...frame, choices: [{ index: 0, delta: { role: "assistant", tool_calls: [{
      index: 0, id: "review", type: "function", function: { name: "submit_result", arguments: JSON.stringify({ summary: "Checked", issues: [] }) },
    }] }, finish_reason: null }] })}\n\n`);
    response.write(`data: ${JSON.stringify({ ...frame, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
      usage: { prompt_tokens: 100, completion_tokens: 10, prompt_tokens_details: { cached_tokens: 80 } } })}\n\n`);
    response.end("data: [DONE]\n\n");
  });
  try {
    await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
    const original = join(root, "original"); await createDemo(original, "json");
    const config = join(root, "config.json"), output = join(root, "reviewed");
    await writeFile(config, JSON.stringify({
      providers: { "usage-fixture": { runtime: "pi", provider: "usage-fixture", model: "fixture", api: "openai-completions",
        baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`, timeoutMs: 10000, maxOutputTokens: 4000 } },
      pipeline: { excerpts: "usage-fixture", analysis: "usage-fixture", narrative: "usage-fixture", review: "usage-fixture" },
      agent: { mode: "staged", maxRevisions: 0 },
    }));
    const result = await runProcess(process.execPath, [resolve("node_modules/tsx/dist/cli.mjs"), resolve("src/cli.ts"),
      "review", join(original, "report.json"), "--config", config, "--out", output, "--state-dir", join(root, "state"), "--format", "json", "--json"],
      { cwd: root, timeoutMs: 15000 });
    assert.equal(result.exitCode, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).output, output);
    assert.equal(result.stdout.includes("Pi |"), false);
    assert.match(result.stderr, /Pi \| in 100 \| out 10 \| cache read 80\.0% \| calls 1/);
    assert.equal(/[\x1b\r]/.test(result.stderr), false);
    const state = JSON.parse(await readFile(join(output, "run.json"), "utf8"));
    assert.equal(state.agent.piUsage.inputTokens, 100);
    assert.equal(state.agent.piUsage.outputTokens, 10);
    assert.equal(state.agent.piUsage.cacheReadPercentage, 80);
    assert.equal(calls, 1);
  } finally {
    server.closeAllConnections(); await new Promise<void>(done => server.close(() => done()));
    await rm(root, { recursive: true, force: true });
  }
});
