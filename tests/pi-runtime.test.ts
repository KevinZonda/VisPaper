import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { createServer, type ServerResponse } from "node:http";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PiProvider } from "../src/agent/pi-provider.js";
import { normalizeConfig, type PiProfile } from "../src/agent/config.js";
import { AgentRun } from "../src/agent/run.js";
import { paperTools } from "../src/agent/paper-tools.js";
import { createDemo } from "../src/fixtures/demo.js";
import { explainPaper } from "../src/application/explain.js";
import { toBlockNarrative } from "../src/core/content.js";
import { applyRevision } from "../src/core/revision.js";
import { parseReport } from "../src/core/report.js";
import type { ReportV1 } from "../src/core/schema.js";
import type { PiUsageSummary } from "../src/core/usage.js";
import { jsonSchema } from "../src/core/schema.js";

type Reply = ({ tool: string; args: unknown } | { text: string; finish?: string }) & { usage?: Record<string, unknown> | null };
async function fixture(run: (context: { root: string; report: ReportV1; mock: (reply: (body: any, index: number) => Reply | Promise<Reply>) => Promise<{ provider: PiProvider; calls: any[]; profile: PiProfile }> }) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "vispaper-pi-"));
  const servers: ReturnType<typeof createServer>[] = [];
  try {
    const report = await createDemo(join(root, "fixture"), "json");
    await run({ root, report, mock: async reply => {
      const calls: any[] = [];
      const server = createServer(async (request, response) => {
        try {
          let text = ""; for await (const chunk of request) text += chunk;
          const body = JSON.parse(text); calls.push(body);
          assert.equal(request.url, "/v1/chat/completions");
          send(response, await reply(body, calls.length - 1));
        } catch (error) { response.writeHead(500, { "Content-Type": "application/json" }); response.end(JSON.stringify({ error: { message: String(error) } })); }
      });
      servers.push(server);
      await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
      const profile: PiProfile = { runtime: "pi", provider: "test-model", model: "fixture", api: "openai-completions",
        baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`, timeoutMs: 10000, maxOutputTokens: 8000 };
      return { provider: new PiProvider(profile, "embedded-test"), calls, profile };
    } });
  } finally {
    await Promise.all(servers.map(server => { server.closeAllConnections(); return new Promise<void>(resolve => server.close(() => resolve())); }));
    await rm(root, { recursive: true, force: true });
  }
}
function send(response: ServerResponse, reply: Reply) {
  response.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
  const chunk = (delta: unknown, finish_reason: string | null, usage?: unknown) => response.write(`data: ${JSON.stringify({
    id: "fixture-completion", object: "chat.completion.chunk", created: 1, model: "fixture",
    choices: [{ index: 0, delta, finish_reason }], ...(usage ? { usage } : {}),
  })}\n\n`);
  if ("tool" in reply) chunk({ role: "assistant", tool_calls: [{ index: 0, id: `call-${Math.random().toString(16).slice(2)}`, type: "function", function: { name: reply.tool, arguments: JSON.stringify(reply.args) } }] }, null);
  else chunk({ role: "assistant", content: reply.text }, null);
  chunk({}, "tool" in reply ? "tool_calls" : reply.finish ?? "stop", reply.usage === null ? undefined : reply.usage ?? { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 });
  response.end("data: [DONE]\n\n");
}
const smallSchema = { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"], additionalProperties: false };

test("Pi sends strict tool declarations and decodes optional nulls before SDK tool validation", async () => fixture(async ({ mock }) => {
  const toolSchema = z.object({ query: z.string(), filter: z.string().optional(), nested: z.object({ label: z.string().optional() }).strict() }).strict();
  const resultSchema = z.object({ ok: z.boolean(), concepts: z.array(z.string()).optional(), requiredNullable: z.string().nullable() }).strict();
  const { provider, calls } = await mock((body, index) => {
    for (const { function: tool } of body.tools) {
      assert.deepEqual(tool.parameters.required, Object.keys(tool.parameters.properties));
      assert.equal(tool.parameters.additionalProperties, false);
    }
    if (!index) return { tool: "inspect_concept", args: { query: "PPO", filter: null, nested: { label: null } } };
    const data = body.messages.findLast((message: any) => message.role === "tool");
    assert.ok(JSON.stringify(data).includes("inspected"), JSON.stringify(data));
    return { tool: "submit_result", args: { ok: true, concepts: null, requiredNullable: null } };
  });
  let inspected = false;
  const result = await provider.complete({ prompt: "Inspect and submit", schema: jsonSchema(resultSchema), tools: [{
    name: "inspect_concept", description: "Fixture inspection", parameters: jsonSchema(toolSchema),
    async execute(args) {
      assert.deepEqual(toolSchema.parse(args), { query: "PPO", nested: {} });
      inspected = true; return { data: { inspected: true } };
    },
  }], acceptCandidate: value => ({ value: resultSchema.parse(value), errors: [] }) });
  assert.equal(inspected, true); assert.equal(calls.length, 2);
  assert.deepEqual(JSON.parse(result.text), { ok: true, requiredNullable: null });
}));

test("Pi plain JSON completion uses the same optional-null decoding as submit_result", async () => fixture(async ({ mock }) => {
  const schema = z.object({ ok: z.boolean(), concepts: z.array(z.string()).optional() }).strict();
  const { provider, calls } = await mock(() => ({ text: JSON.stringify({ ok: true, concepts: null }) }));
  const result = await provider.complete({ prompt: "Return the fixture result", schema: jsonSchema(schema),
    acceptCandidate: value => ({ value: schema.parse(value), errors: [] }) });
  assert.deepEqual(JSON.parse(result.text), { ok: true }); assert.equal(calls.length, 1);
}));

test("Pi records actual input/output and cache usage across tool turns without counting reasoning twice", async () => fixture(async ({ root, mock }) => {
  const records = [
    { prompt_tokens: 100, completion_tokens: 10, prompt_tokens_details: { cached_tokens: 80, cache_write_tokens: 10 } },
    { prompt_tokens: 300, completion_tokens: 20, prompt_cache_hit_tokens: 90, completion_tokens_details: { reasoning_tokens: 6 } },
    { prompt_tokens: 100, completion_tokens: 5 },
  ];
  const { provider } = await mock((_body, index) => ({ tool: "submit_result", args: { ok: index === 2 }, usage: records[index] }));
  const output = join(root, "usage"); await mkdir(output);
  const updates: PiUsageSummary[] = [];
  const run = new AgentRun(output, { maxTokens: 1000 }, undefined, value => updates.push(value)); await run.init();
  await provider.complete({ prompt: "Submit true", schema: smallSchema, run, stage: "usage-test",
    acceptCandidate: value => ({ value, errors: (value as { ok: boolean }).ok ? [] : ["Must be true"] }) });
  assert.equal(updates.length, 3);
  const summary = run.snapshot().piUsage!;
  assert.equal(summary.inputTokens, 500); assert.equal(summary.outputTokens, 35);
  assert.equal(summary.cacheReadTokens, 170); assert.equal(summary.cacheWriteTokens, 10);
  assert.equal(summary.cacheReadPercentage, 42.5); assert.equal(summary.cacheReportedRequests, 2);
  assert.equal(run.snapshot().tokens, 535);
  const events = (await readFile(join(output, "agent-events.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
  assert.deepEqual(events.filter(event => event.type === "model_usage").map(event => event.usage.cacheReadReported), [true, true, false]);
  assert.equal(events.filter(event => event.type === "model_usage").at(-1).piUsage.inputTokens, 500);
}));

test("Pi does not invent usage when the provider omits its counters", async () => fixture(async ({ root, mock }) => {
  const { provider } = await mock(() => ({ tool: "submit_result", args: { ok: true }, usage: null }));
  const output = join(root, "missing-usage"); await mkdir(output);
  const run = new AgentRun(output); await run.init();
  await provider.complete({ prompt: "Submit true", schema: smallSchema, run });
  assert.equal(run.snapshot().piUsage!.reportedRequests, 0);
  assert.equal(run.snapshot().piUsage!.cacheReadPercentage, null);
  assert.equal(run.snapshot().unmeteredCalls, 1);
}));

test("Pi profiles merge independently from CLI profiles and keep secrets out of config", () => {
  const config = normalizeConfig([
    { providers: { reader: { backend: "codex", command: "/cli", model: "old" } } },
    { providers: { reader: { runtime: "pi", provider: "openai", model: "gpt-4.1", apiKeyEnv: "MY_PAPER_KEY" } }, pipeline: { analysis: "reader" }, agent: { maxRevisions: 1 } },
  ]);
  assert.equal(config.providers.reader!.runtime, "pi");
  assert.equal(config.providers.reader!.command, undefined);
  assert.equal(config.providers.reader!.model, "gpt-4.1");
  assert.equal(config.providers.codex!.runtime, "cli");
  assert.equal(config.agent.maxRevisions, 1);
  assert.equal(JSON.stringify(config).includes('"apiKey":'), false);
  assert.throws(() => normalizeConfig([{ providers: { bad: { runtime: "pi", provider: "openai" } } }]), /provider and model/);
  assert.throws(() => normalizeConfig([{ providers: { bad: { runtime: "pi", provider: "openai", model: "gpt-4.1", command: "codex" } } }]), /cannot define a CLI/);
  assert.throws(() => normalizeConfig([{ providers: { bad: { runtime: "pi", provider: "local", model: "test", baseUrl: "http://127.0.0.1:1234/v1" } } }]), /explicit api/);
  assert.throws(() => normalizeConfig([{ providers: { bad: { runtime: "pi", provider: "custom", model: "test", baseUrl: "https://example.com/v1", api: "openai-completions" } } }]), /requires apiKeyEnv/);
  assert.throws(() => normalizeConfig([{ agent: { maxRevisions: 50 } }]), /Too big/);
});

test("embedded Pi performs a real SDK tool round trip over HTTP without an outer agent", async () => fixture(async ({ root, report, mock }) => {
  const { provider, calls } = await mock((body, index) => {
    const names = body.tools.map((tool: any) => tool.function.name);
    assert.ok(names.includes("read_page") && names.includes("search_paper") && names.includes("submit_result"));
    assert.ok(!names.includes("bash") && !names.includes("read_file"));
    if (!index) return { tool: "read_page", args: { page: 1, offset: 0, length: 300, includeImage: false } };
    const result = body.messages.findLast((message: any) => message.role === "tool");
    const data = JSON.parse(typeof result.content === "string" ? result.content : result.content[0].text);
    assert.equal(data.text, report.source.pages[0]!.text.slice(0, 300));
    return { tool: "submit_result", args: { ok: true } };
  });
  const output = join(root, "run"); await mkdir(output);
  const run = new AgentRun(output, { maxSteps: 4, maxTokens: 1000 }); await run.init();
  const result = await provider.complete({ prompt: "Inspect the first page, then submit ok=true.", schema: smallSchema,
    tools: paperTools({ source: report.source, output: join(root, "fixture") }), run, signal: run.signal, stage: "test" });
  assert.deepEqual(JSON.parse(result.text), { ok: true }); assert.equal(calls.length, 2);
  assert.equal(run.snapshot().steps, 2); assert.equal(run.snapshot().tokens, 60);
  const trace = await readFile(join(output, "agent-events.jsonl"), "utf8");
  assert.ok(trace.includes('"name":"read_page"') && trace.includes('"name":"submit_result"'));
}));

test("submit_result returns semantic errors inside the same Pi conversation", async () => fixture(async ({ mock }) => {
  const { provider, calls } = await mock((body, index) => {
    if (index) assert.ok(body.messages.some((message: any) => message.role === "tool" && JSON.stringify(message).includes("Must be true")));
    return { tool: "submit_result", args: { ok: index > 0 } };
  });
  const result = await provider.complete({ prompt: "Submit ok=true", schema: smallSchema,
    acceptCandidate: value => ({ value, errors: (value as { ok: boolean }).ok ? [] : ["Must be true"] }) });
  assert.deepEqual(JSON.parse(result.text), { ok: true }); assert.equal(calls.length, 2);
}));

test("invalid plain JSON continues inside Pi until independently validated", async () => fixture(async ({ mock }) => {
  const { provider, calls } = await mock((body, index) => {
    if (index) assert.ok(JSON.stringify(body.messages).includes("Must be true"));
    return { text: JSON.stringify({ ok: index > 0 }) };
  });
  const result = await provider.complete({ prompt: "Submit ok=true", schema: smallSchema,
    acceptCandidate: value => ({ value, errors: (value as { ok: boolean }).ok ? [] : ["Must be true"] }) });
  assert.deepEqual(JSON.parse(result.text), { ok: true }); assert.equal(calls.length, 2);
}));

test("the final Pi stage request exposes only submission so it can finish within its bound", async () => fixture(async ({ root, report, mock }) => {
  const { provider, calls } = await mock((body, index) => {
    if (index < 11) return { tool: "read_page", args: { page: 1, length: 100 } };
    assert.deepEqual(body.tools.map((tool: any) => tool.function.name), ["submit_result"]);
    return { tool: "submit_result", args: { ok: true } };
  });
  const output = join(root, "final-request"); await mkdir(output);
  const run = new AgentRun(output, { maxSteps: 20 }); await run.init();
  const result = await provider.complete({ prompt: "Read and submit", schema: smallSchema, run,
    tools: paperTools({ source: report.source, output: root }) });
  assert.deepEqual(JSON.parse(result.text), { ok: true }); assert.equal(calls.length, 12);
}));

test("Pi uses full paper context when it fits the model budget rather than extracting CLI-sized chunks", async () => fixture(async ({ root, report, mock }) => {
  const input = join(root, "larger-paper.md");
  const text = await readFile(resolve("tests/fixtures/teaching-paper.md"), "utf8");
  await writeFile(input, text + "\n" + "Unrelated appendix text. ".repeat(3000) + "\nEND_OF_FULL_CONTEXT_TEST");
  const { provider, calls } = await mock(body => {
    const properties = body.tools.find((tool: any) => tool.function.name === "submit_result").function.parameters.properties;
    assert.equal(properties.excerpts, undefined);
    if (!properties.sections) assert.ok(JSON.stringify(body.messages).includes("END_OF_FULL_CONTEXT_TEST"));
    return { tool: "submit_result", args: properties.sections ? toBlockNarrative(report.narrative) : report.analysis };
  });
  assert.ok(Buffer.byteLength(await readFile(input, "utf8")) > 65000);
  const result = await explainPaper({ input, output: join(root, "full-context"), provider, reader: report.reader, format: "json" });
  assert.equal(calls.length, 2); assert.equal(result.verification.passed, true);
}));

test("paper tool arguments cannot read arbitrary files or rewrite immutable evidence", async () => fixture(async ({ root, report }) => {
  const tools = paperTools({ source: report.source, output: join(root, "fixture"), analysis: report.analysis });
  const read = tools.find(tool => tool.name === "read_page")!;
  await assert.rejects(read.execute({ page: "../../secret" }), /expected number/);
  await assert.rejects(read.execute({ page: 999 }), /does not exist/);
  assert.throws(() => applyRevision(report.analysis, toBlockNarrative(report.narrative), {
    appendEvidence: [report.analysis.evidence[0]!], replaceClaims: [], replaceSections: [],
  }, report.source), /immutable/);
  assert.throws(() => applyRevision(report.analysis, toBlockNarrative(report.narrative), {
    appendEvidence: [], replaceClaims: [], replaceSections: [{ ...toBlockNarrative(report.narrative).sections[0]!, id: "new-section" }],
  }, report.source), /existing section/);
}));

test("paper search matches wrapped PDF text while returning original source spans", async () => fixture(async ({ root, report }) => {
  const text = "Prefix. DeepSeek uses knowl-\nedge editing with ‘quoted’\nphrases. Suffix.";
  const source = { ...report.source, pages: [{ number: 1, text }] };
  const tools = paperTools({ source, output: root });
  const search = tools.find(tool => tool.name === "search_paper")!;
  const found = await search.execute({ query: "deepseek uses knowledge editing", limit: 2 });
  const data = found.data as { results: { page: number; offset: number; text: string }[] };
  assert.equal(data.results.length, 1); assert.equal(data.results[0]!.page, 1);
  assert.equal(data.results[0]!.text, text);
  const quotes = await search.execute({ query: "'quoted' phrases" });
  assert.equal((quotes.data as typeof data).results.length, 1);
  const absent = await search.execute({ query: "a nonexistent sentence" });
  assert.ok((absent.data as { hint: string }).hint.includes("distinctive source words"));
  const bounded = paperTools({ source, output: root, inspect: false });
  assert.deepEqual(bounded.map(tool => tool.name), []);
}));

test("Pi rejects undeclared tools and still allows a valid final submission", async () => fixture(async ({ root, mock }) => {
  const { provider, calls } = await mock((body, index) => {
    if (!index) return { tool: "bash", args: { command: `touch ${join(root, "should-not-exist")}` } };
    assert.ok(body.messages.some((message: any) => message.role === "tool" && JSON.stringify(message).includes("not found")));
    return { tool: "submit_result", args: { ok: true } };
  });
  const output = join(root, "denied"); await mkdir(output);
  const run = new AgentRun(output); await run.init();
  assert.deepEqual(JSON.parse((await provider.complete({ prompt: "Return ok", schema: smallSchema, run })).text), { ok: true });
  assert.equal(calls.length, 2); assert.equal(run.snapshot().toolCalls, 2);
  await assert.rejects(readFile(join(root, "should-not-exist")), /ENOENT/);
}));

test("native loop validates, previews, repairs only affected content and independently re-reviews; cache resumes without model calls", async () => fixture(async ({ root, report, mock }) => {
  const narrative = toBlockNarrative(report.narrative);
  const draft = structuredClone(narrative);
  const paragraph = draft.sections[0]!.blocks.find(block => block.kind === "paragraph")!;
  if (paragraph.kind === "paragraph") paragraph.text = "这个方法保证每次都找对证据。";
  const patch = { appendEvidence: [], replaceClaims: [], replaceSections: [narrative.sections[0]!] };
  const counts: Record<string, number> = {};
  let reviews = 0;
  const { provider, calls } = await mock(body => {
    const schema = body.tools.find((tool: any) => tool.function.name === "submit_result").function.parameters;
    const properties = schema.properties;
    const phase = properties.appendEvidence ? "revision" : properties.issues ? "review" : properties.sections ? "narrative" : "analysis";
    const index = counts[phase] ?? 0; counts[phase] = index + 1;
    assert.ok(JSON.stringify(body.messages).includes("BEGIN REQUIRED SKILL: shuorenhua"));
    if (phase === "analysis" && index === 0) return { tool: "read_page", args: { page: 1 } };
    if (phase === "narrative") {
      if (index === 0) return { tool: "validate_candidate", args: { candidate: draft } };
      if (index === 1) {
        const tool = body.messages.findLast((message: any) => message.role === "tool");
        assert.ok(JSON.stringify(tool).includes('"valid":true') || JSON.stringify(tool).includes('\\"valid\\":true'), JSON.stringify(tool));
        return { tool: "render_preview", args: {} };
      }
      if (index === 2) {
        const tool = body.messages.findLast((message: any) => message.role === "tool");
        assert.ok(JSON.stringify(tool).includes("index.html"), JSON.stringify(tool));
      }
    }
    if (phase === "revision") {
      assert.equal(JSON.stringify(body.messages).includes("NONBLOCKING_MARKER"), false);
      if (index === 0) return { tool: "validate_candidate", args: { candidate: patch } };
    }
    if (phase === "review") {
      reviews++;
      const warning = { severity: "error", category: "clarity", sectionId: narrative.sections[0]!.id, message: "NONBLOCKING_MARKER: reader assumptions remain explicit." };
      return { tool: "submit_result", args: reviews === 1 ? { summary: "Overstated guarantee", issues: [{ severity: "error", category: "factual", sectionId: narrative.sections[0]!.id, message: "Remove the unsupported guarantee." }, warning] } : { summary: "The guarantee was corrected", issues: [warning] } };
    }
    return { tool: "submit_result", args: phase === "analysis" ? report.analysis : phase === "narrative" ? draft : patch };
  });
  const output = join(root, "loop");
  const options = { input: resolve("tests/fixtures/teaching-paper.md"), output, provider, writer: provider, reviewer: provider,
    reader: report.reader, format: "json" as const, agent: { maxSteps: 20, maxTokens: 10000, maxRevisions: 2 } };
  const result = await explainPaper(options);
  assert.deepEqual(result.analysis.evidence, report.analysis.evidence);
  assert.deepEqual(result.narrative.sections, narrative.sections);
  assert.equal(result.verification.passed, true); assert.equal(reviews, 2);
  const state = JSON.parse(await readFile(join(output, "run.json"), "utf8"));
  assert.equal(state.agent.revisions, 1); assert.equal(state.agent.loop, true);
  assert.ok(state.agent.tokens > 0); assert.equal(state.agent.unmeteredCalls, 0);
  const preview = await readFile(join(output, ".previews/revision-0/index.html"), "utf8");
  assert.ok(preview.includes("Draft preview"));
  const previewReport = JSON.parse(preview.match(/id="report-data" type="application\/json">([\s\S]*?)<\/script>/)![1]!);
  assert.equal(previewReport.verification.passed, false);
  assert.throws(() => parseReport(previewReport), /has not passed/);
  assert.equal(JSON.parse(await readFile(join(output, ".loop/review-0.json"), "utf8")).issues.length, 2);
  assert.equal(JSON.parse(await readFile(join(output, "review.json"), "utf8")).issues.length, 1);
  assert.ok(result.verification.warnings.some(warning => warning.includes("NONBLOCKING_MARKER")));
  const count = calls.length;
  const resumed = await explainPaper(options);
  assert.equal(calls.length, count); assert.deepEqual(resumed.narrative, result.narrative);
  const trace = await readFile(join(output, "agent-events.jsonl"), "utf8");
  assert.ok(trace.includes('"type":"cache_hit"'));
}));

test("native review loop stops at its revision limit and never exports a rejected report", async () => fixture(async ({ root, report, mock }) => {
  const narrative = toBlockNarrative(report.narrative);
  const section = { ...narrative.sections[0]!, takeaway: "这里的结论需要按证据解释。" };
  const { provider } = await mock(body => {
    const properties = body.tools.find((tool: any) => tool.function.name === "submit_result").function.parameters.properties;
    return { tool: "submit_result", args: properties.appendEvidence ? { appendEvidence: [], replaceClaims: [], replaceSections: [section] }
      : properties.issues ? { summary: "Still unsupported", issues: [{ severity: "error", category: "comparison", sectionId: section.id, message: "Unsupported comparison" }] }
      : properties.sections ? narrative : report.analysis };
  });
  const output = join(root, "rejected");
  await assert.rejects(explainPaper({ input: resolve("tests/fixtures/teaching-paper.md"), output, provider, reviewer: provider,
    reader: report.reader, format: "json", agent: { maxRevisions: 1 } }), /revision limit 1 reached/);
  const state = JSON.parse(await readFile(join(output, "run.json"), "utf8"));
  assert.equal(state.status, "failed"); assert.equal(state.agent.revisions, 1);
  await assert.rejects(readFile(join(output, "report.json")), /ENOENT/);
  await assert.rejects(readFile(join(output, "report.portable.json")), /ENOENT/);
}));

test("Pi enforces shared step/token budgets, truncation and cancellation", async () => fixture(async ({ root, report, mock }) => {
  const { provider, calls } = await mock(() => ({ tool: "read_page", args: { page: 1 } }));
  const tools = paperTools({ source: report.source, output: join(root, "fixture") });
  for (const [name, limits, expected, count] of [
    ["steps", { maxSteps: 2, maxTokens: 1000 }, /step budget/, 2],
    ["tokens", { maxSteps: 5, maxTokens: 20 }, /token budget/, 1],
  ] as const) {
    const output = join(root, name); await mkdir(output);
    const run = new AgentRun(output, limits); await run.init();
    const before = calls.length;
    await assert.rejects(provider.complete({ prompt: "Keep reading.", schema: smallSchema, tools, run, signal: run.signal }), expected);
    assert.equal(calls.length - before, count);
  }
  const truncated = await mock(() => ({ text: '{"ok":true}', finish: "length" }));
  await assert.rejects(truncated.provider.complete({ prompt: "Return JSON.", schema: smallSchema }), /length/);
  let entered!: () => void;
  const received = new Promise<void>(resolve => { entered = resolve; });
  const slow = await mock(async () => { entered(); await new Promise(resolve => setTimeout(resolve, 150)); return { tool: "submit_result", args: { ok: true } }; });
  const controller = new AbortController();
  const completion = slow.provider.complete({ prompt: "Return JSON.", schema: smallSchema, signal: controller.signal });
  await received; controller.abort(); await assert.rejects(completion, /abort/i);
  const timed = new PiProvider({ ...slow.profile, timeoutMs: 25 }, "timed");
  await assert.rejects(timed.complete({ prompt: "Return JSON.", schema: smallSchema }), /timeout|time.*out/i);
}));

test("explicit missing Pi credentials fail without a network call", async () => fixture(async ({ mock }) => {
  const { profile, calls } = await mock(() => ({ tool: "submit_result", args: { ok: true } }));
  const provider = new PiProvider({ ...profile, apiKeyEnv: "VISPAPER_TEST_DELIBERATELY_MISSING_KEY" }, "no-key");
  await assert.rejects(provider.complete({ prompt: "test", schema: smallSchema }), /Missing environment variable/);
  assert.equal(calls.length, 0); assert.ok((await provider.diagnose()).error?.includes("Missing environment variable"));
}));

test("Pi can read an explicit private key file without exposing its value", async () => fixture(async ({ root, mock }) => {
  const key = "fixture-file-credential-for-wire-test";
  const file = join(root, "private.key"); await writeFile(file, key + "\n", { mode: 0o600 });
  const { profile, calls } = await mock(() => ({ tool: "submit_result", args: { ok: true } }));
  const provider = new PiProvider({ ...profile, apiKeyFile: file }, "file-auth");
  assert.equal((await provider.diagnose()).auth, "private key file"); assert.equal(calls.length, 0);
  assert.deepEqual(JSON.parse((await provider.complete({ prompt: "test", schema: smallSchema })).text), { ok: true });
  assert.equal(provider.cacheKey.includes(key), false);
  const config = normalizeConfig([{ providers: { file: { runtime: "pi", provider: "deepseek", model: "deepseek-flash", apiKeyFile: file } } }]);
  assert.equal(config.providers.file!.apiKeyFile, file);
  assert.throws(() => normalizeConfig([{ providers: { bad: { runtime: "pi", provider: "deepseek", model: "deepseek-flash", apiKeyFile: file, apiKeyEnv: "TEST_KEY" } } }]), /choose apiKeyEnv or apiKeyFile/);
  await writeFile(file, "first\nsecond\n");
  await assert.rejects(provider.complete({ prompt: "test" }), /one nonempty key/);
  assert.equal(calls.length, 1);
}));

test("Pi never exposes an explicitly configured API key in errors or cache identity", async () => fixture(async ({ mock }) => {
  const key = "private-fixture-key-that-is-not-an-account";
  const envName = "VISPAPER_TEST_PI_ERROR_KEY";
  const previous = process.env[envName]; process.env[envName] = key;
  try {
    const { profile } = await mock(() => { throw new Error(`Rejected credential ${key}`); });
    const provider = new PiProvider({ ...profile, apiKeyEnv: envName }, "redaction");
    assert.equal(provider.cacheKey.includes(key), false);
    await assert.rejects(provider.complete({ prompt: "test", schema: smallSchema }), error =>
      error instanceof Error && error.message.includes("[redacted]") && !error.message.includes(key));
  } finally { if (previous === undefined) delete process.env[envName]; else process.env[envName] = previous; }
}));
