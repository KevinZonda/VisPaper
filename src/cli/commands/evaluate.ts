import { resolve, join } from "node:path";
import { randomUUID } from "node:crypto";
import { evaluateSuite } from "../../evaluation/runner.js";
import { loadCorpus, selectCases, prepareCorpusCase } from "../../evaluation/corpus.js";
import type { CliContext } from "../context.js";

export async function evaluate(context: CliContext, action = "run"): Promise<void> {
  const { flags, print } = context;
  if (!["list", "prepare", "run"].includes(action)) throw new Error("Use vispaper eval [list|prepare|run]");
  const { corpus } = await loadCorpus(flags.corpus ? resolve(flags.corpus) : undefined);
  const cache = resolve(flags["cache-dir"] ?? ".vispaper/eval-corpus");
  const controller = new AbortController(), abort = () => controller.abort();
  process.once("SIGINT", abort); process.once("SIGTERM", abort);
  try {
    if (action === "list") {
      print(corpus.cases.map(item => `${item.id} · ${item.kind} · ${item.tags.join(", ")}${item.snapshot ? " · offline snapshot" : ""}`).join("\n"), corpus);
      return;
    }
    if (action === "prepare") {
      const files = [];
      for (const item of selectCases(corpus.cases, flags.case, true)) {
        console.error(`eval prepare: ${item.id}`);
        files.push({ id: item.id, file: await prepareCorpusCase(item, cache, controller.signal), sha256: item.source.sha256 });
      }
      print(files.map(item => `${item.id}: ${item.file}`).join("\n"), { files }); return;
    }
    const output = resolve(flags.out ?? join("output/evaluations", `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`));
    const config = structuredClone(context.config); config.pipeline = { ...context.pipeline };
    for (const name of new Set([config.pipeline.excerpts, config.pipeline.analysis, config.pipeline.narrative])) config.providers[name] = context.options(name);
    if (config.pipeline.review !== null) {
      const name = config.pipeline.review;
      if (flags.model && [config.pipeline.excerpts, config.pipeline.analysis, config.pipeline.narrative].includes(name)) {
        config.pipeline.review = `${name}_eval_review`; config.providers[config.pipeline.review] = context.options(name, false);
      } else config.providers[name] = context.options(name, false);
    }
    const language = flags.language ?? config.reader.language;
    if (language !== "zh" && language !== "en") throw new Error("language must be zh or en");
    config.reader = { language, audience: flags.audience ?? config.reader.audience,
      minutes: context.number(flags.minutes, config.reader.minutes, 3, 60) };
    const result = await evaluateSuite({ output, config, suite: flags.corpus, cases: flags.case, cache,
      live: flags.live, judge: flags.judge, browser: flags.browser, strict: flags.strict, force: flags.force,
      artifacts: flags.artifacts, baseline: flags.baseline, humanReview: flags["human-review"], signal: controller.signal,
      log: message => console.error(message) });
    const summary = result.summary;
    print(`评测完成：所请求检查通过 ${summary.passed}，失败 ${summary.failed}，未执行 ${summary.notRun}。报告完整质量通过 ${summary.qualityPassed}/${summary.qualityTotal}。\n结果：${join(output, "index.html")}\n数据：${join(output, "evaluation.json")}`,
      { output, evaluation: join(output, "evaluation.json"), summary, comparison: result.comparison });
    if (summary.failed || result.comparison?.changes.some(change => change.kind === "regression")) process.exitCode = 1;
    else if (summary.notRun || (flags.strict && summary.qualityPassed !== summary.qualityTotal) || result.comparison?.comparable === false
      || result.comparison?.changes.some(change => change.kind === "coverage_lost")) process.exitCode = 2;
  } finally { process.removeListener("SIGINT", abort); process.removeListener("SIGTERM", abort); }
}
