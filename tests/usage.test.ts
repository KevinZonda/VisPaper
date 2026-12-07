import { test } from "node:test";
import assert from "node:assert/strict";
import { PiUsageMeter, hasReportedCacheRead, formatPiUsage, type PiTokenUsage } from "../src/usage.js";
import { TerminalProgress } from "../src/progress.js";

const usage = (overrides: Partial<PiTokenUsage> = {}): PiTokenUsage => ({
  input: 20, output: 10, cacheRead: 80, cacheWrite: 0, totalTokens: 110, cacheReadReported: true, ...overrides,
});
test("Pi totals include cache input once and use a weighted cache percentage", () => {
  const meter = new PiUsageMeter();
  meter.add(usage({ input: 10, cacheWrite: 10 }));
  meter.add(usage({ input: 210, output: 20, cacheRead: 90, totalTokens: 320 }));
  const result = meter.snapshot();
  assert.equal(result.inputTokens, 400); assert.equal(result.outputTokens, 30);
  assert.equal(result.uncachedInputTokens, 220); assert.equal(result.cacheWriteTokens, 10);
  assert.equal(result.cacheReadTokens, 170); assert.equal(result.cacheReadPercentage, 42.5);
  assert.equal(result.requests, 2);
  result.inputTokens = 999;
  assert.equal(meter.snapshot().inputTokens, 400, "Snapshots cannot mutate the meter");
});

test("missing cache metrics differ from explicit zero; partial coverage is visible", () => {
  const unknown = new PiUsageMeter();
  unknown.add(usage({ input: 100, cacheRead: 0, cacheReadReported: false }));
  assert.equal(unknown.snapshot().cacheReadPercentage, null);
  assert.match(formatPiUsage(unknown.snapshot()), /cache read --/);
  const zero = new PiUsageMeter();
  zero.add(usage({ input: 100, cacheRead: 0 }));
  assert.equal(zero.snapshot().cacheReadPercentage, 0);
  assert.match(formatPiUsage(zero.snapshot()), /cache read 0\.0%/);
  unknown.add(usage());
  assert.equal(unknown.snapshot().cacheReadPercentage, 80);
  assert.match(formatPiUsage(unknown.snapshot()), /80\.0% \(1\/2\)/);
  unknown.add(usage({ input: 0, output: 0, cacheRead: 0, totalTokens: 0, cacheReadReported: false }));
  assert.equal(unknown.snapshot().unmeteredRequests, 1);
  assert.match(formatPiUsage(unknown.snapshot()), /in >=200 \| out >=20/);
  assert.throws(() => unknown.add(usage({ input: NaN })), /Invalid Pi/);
  assert.equal(unknown.snapshot().requests, 3);
});

test("cache observers recognize explicit OpenAI, DeepSeek, Kimi, Responses and Anthropic fields", () => {
  for (const event of [
    { usage: { prompt_tokens_details: { cached_tokens: 0 } } },
    { usage: { prompt_cache_hit_tokens: 123 } }, { usage: { cached_tokens: 123 } },
    { response: { usage: { input_tokens_details: { cached_tokens: 123 } } } },
    { message: { usage: { cache_read_input_tokens: 0 } } },
  ]) assert.equal(hasReportedCacheRead(event), true);
  for (const event of [null, {}, { usage: { prompt_tokens: 20 } },
    { usage: { cached_tokens: -1 } }, { usage: { cached_tokens: "123" } }])
    assert.equal(hasReportedCacheRead(event), false);
});

test("terminal progress keeps one repaintable line and preserves the final totals", () => {
  const chunks: string[] = [], meter = new PiUsageMeter(); meter.add(usage());
  const terminal = new TerminalProgress({ isTTY: true, columns: 80, write: text => chunks.push(text) });
  terminal.usage(meter.snapshot());
  assert.equal(chunks.join("").includes("\n"), false);
  terminal.log("analysis: tool read_page");
  assert.match(chunks.join(""), /\r\x1b\[2Kanalysis: tool read_page\nPi \|/);
  meter.add(usage()); terminal.usage(meter.snapshot()); terminal.finish();
  assert.ok(chunks.join("").endsWith(formatPiUsage(meter.snapshot()) + "\n"));
  const finished = chunks.join(""); terminal.finish(); assert.equal(chunks.join(""), finished);
  const narrow: string[] = [];
  new TerminalProgress({ isTTY: true, columns: 20, write: text => narrow.push(text) }).usage(meter.snapshot());
  assert.ok(narrow[0]!.length < 20, "Running status must not wrap into extra terminal lines");
});

test("nonterminal progress emits plain lines without control codes or invented counts", () => {
  const chunks: string[] = [], meter = new PiUsageMeter();
  meter.add(usage({ input: 0, output: 0, cacheRead: 0, totalTokens: 0, cacheReadReported: false }));
  const terminal = new TerminalProgress({ write: text => chunks.push(text) });
  terminal.log("review: working"); terminal.usage(meter.snapshot()); terminal.finish();
  const text = chunks.join("");
  assert.match(text, /in -- \| out -- \| cache read -- \| calls 1/);
  assert.equal(/[\r\x1b]/.test(text), false);
  assert.equal(chunks.length, 2);
});
