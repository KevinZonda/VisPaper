import { packagePath } from "../runtime/paths.js";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDemo } from "./demo.js";
import { extractSource } from "../ingest/source.js";
import { toBlockNarrative } from "../core/content.js";
import { parseReport } from "../core/report.js";
import { saveJSON } from "../runtime/files.js";
import { renderReport, type OutputFormat } from "../export/html.js";
import type { ReportV2 } from "../core/schema.js";

/** Fictional component showcase; all extra coordinates are literal source observations. */
export async function createComponentsDemo(output: string, format: OutputFormat = "both"): Promise<ReportV2> {
  await mkdir(output, { recursive: true });
  const temp = await mkdtemp(join(tmpdir(), "vispaper-component-source-"));
  let base;
  try { base = await createDemo(temp, "json"); }
  finally { await rm(temp, { recursive: true, force: true }); }
  const source = await extractSource(packagePath("tests/fixtures/blocks-paper.md"), output);
  const analysis = structuredClone(base.analysis);
  const extra = [
    { id: "e12", page: 5, quote: "With window radius 0, windowed retrieval returned complete evidence for 72 of the same 100 teaching questions." },
    { id: "e13", page: 5, quote: "With window radius 1, windowed retrieval returned complete evidence for 84 of the same 100 teaching questions." },
    { id: "e14", page: 5, quote: "With window radius 2, windowed retrieval returned complete evidence for 86 of the same 100 teaching questions." },
    { id: "e15", page: 5, quote: "At window radius 0, the mean retrieved context length was 180 tokens and 72 questions succeeded." },
    { id: "e16", page: 5, quote: "At window radius 1, the mean retrieved context length was 420 tokens and 84 questions succeeded." },
    { id: "e17", page: 5, quote: "At window radius 2, the mean retrieved context length was 650 tokens and 86 questions succeeded." },
    { id: "e18", page: 3, quote: "Baseline independent passages: mean retrieved context length 180 tokens." },
    { id: "e19", page: 3, quote: "Windowed retrieval: mean retrieved context length 420 tokens." },
  ];
  analysis.evidence.push(...extra);
  analysis.claims.push({
    id: "c7", kind: "result", status: "supported", evidenceIds: ["e12", "e13", "e14", "e15", "e16", "e17"],
    statement: "单独补充的虚构组件实验给出三个窗口半径的逐点结果和上下文长度，用于展示折线与散点的出处对应，不构成真实系统性能结论。",
  });
  const narrative = toBlockNarrative(base.narrative);
  narrative.dek += " 本示例还展示多内容块、独立表格、折线、散点和可点击的结构图；所有测量值均为虚构教学数据。";
  const method = narrative.sections.find(section => section.kind === "method")!;
  method.walkthrough = {
    overview: "沿同一个检索问题，先保留种子，再补邻居，最后合并窗口。下面逐步看输入和输出；原来的图表与说明保留在技术细节里。",
    example: { title: "让答案与它的条件一起出现", kind: "illustrative", setup: "设想问题命中的一句答案，需要前一句的条件才能正确理解。这个例子只解释处理过程，不提供额外测量。", claimIds: ["c4"] },
    terms: [{ term: "种子片段", meaning: "检索排序已经选中的片段。窗口方法沿用同样的种子。", claimIds: ["c4"] }],
    steps: [
      { id: "seed", title: "保留相同种子", input: "问题和原来的检索结果。", action: "沿用相同的种子片段。", output: "选定的种子集合。", why: "保持初始检索结果不变，观察补充上下文带来的作用。", example: "先保留命中答案句的片段，还不向它添加内容。", claimIds: ["c4"], lineageNodeIds: ["independent"] },
      { id: "neighbors", title: "补入邻近上下文", input: "种子及它在文档中的位置。", action: "补入同一文档内，种子前后相邻的片段。", output: "围绕每个种子的上下文窗口。", why: "答案句依赖的条件可能在相邻文本里。", example: "如果条件所在的前一句落在前邻居中，它现在会随这个邻居进入窗口；这里不保证所有条件都在相邻片段里。", claimIds: ["c4"], lineageNodeIds: ["windowed"] },
      { id: "merge", title: "合并重叠窗口", input: "扩展后的多个上下文窗口。", action: "合并彼此重叠的窗口。", output: "整理后的上下文。", why: "多个种子的邻近范围可能重叠，合并后统一组织这些内容。", example: "如果另一颗种子也覆盖了这一段上下文，重叠部分在这里合并。", claimIds: ["c4"], lineageNodeIds: ["windowed"] },
    ],
  };
  method.blocks.push({ kind: "paragraph", text: "同一处理过程也可以用分支结构展示：种子向前、向后扩展，随后合并窗口。点击节点查看含义与出处。", claimIds: ["c4"] }, {
    kind: "diagram", label: "从相同种子分支扩展，再合并窗口",
    note: "概念示意；两条支路分别表示取同一文档的前邻居和后邻居，不表示并行执行或额外模型。",
    evidenceIds: ["e3", "e4"],
    nodes: [
      { id: "seeds", label: "相同的三个种子片段", detail: "沿用基线的排序结果，选择相同的三个种子。", evidenceIds: ["e3", "e4"] },
      { id: "previous", label: "补入前一个邻居", detail: "从种子所在的同一文档，补入前一个相邻片段。", evidenceIds: ["e4"] },
      { id: "next", label: "补入后一个邻居", detail: "从同一文档补入后一个相邻片段，不跨文档扩展。", evidenceIds: ["e4"] },
      { id: "merge", label: "合并重叠窗口", detail: "合并扩展后重叠的上下文窗口。", evidenceIds: ["e4"] },
    ],
    edges: [
      { from: "seeds", to: "previous", label: "向前扩展", evidenceIds: ["e4"] },
      { from: "seeds", to: "next", label: "向后扩展", evidenceIds: ["e4"] },
      { from: "previous", to: "merge", label: "扩展窗口参与合并", evidenceIds: ["e4"] },
      { from: "next", to: "merge", label: "扩展窗口参与合并", evidenceIds: ["e4"] },
    ],
  });
  const results = narrative.sections.find(section => section.kind === "results")!;
  results.blocks.push({
    kind: "table", label: "同时核对成功问题数与上下文成本", rowLabel: "方法",
    conditions: "相同文档、100道教学问题、相同排序函数及三个种子；窗口方法固定取前后各一个邻居。",
    note: "虚构教学数据。较长上下文是需要同时阅读的成本；原材料未报告延迟、生成准确率或置信区间。",
    evidenceIds: ["e6", "e7", "e8", "e18", "e19"],
    columns: [{ id: "success", label: "成功问题数", unit: "道 / 100道" }, { id: "context", label: "平均上下文长度", unit: "tokens" }],
    rows: [
      { label: "独立片段基线", cells: [{ columnId: "success", value: 72, evidenceIds: ["e6"] }, { columnId: "context", value: 180, evidenceIds: ["e18"] }] },
      { label: "窗口检索", cells: [{ columnId: "success", value: 84, evidenceIds: ["e7"] }, { columnId: "context", value: 420, evidenceIds: ["e19"] }] },
    ],
  }, {
    kind: "paragraph", claimIds: ["c7"],
    text: "下面两张图来自第5页单独补充的虚构组件实验。折线展示三个已给出的窗口半径；散点将每个观测的上下文长度与成功问题数配对。连线不代表中间位置也有测量结果。",
  });
  const common = { conditions: "单独补充的虚构组件实验；相同文档、100道问题和排序函数。", yLabel: "成功问题数", yUnit: "道 / 100道" };
  results.blocks.push({
    kind: "plot", chartType: "line", ...common,
    label: "窗口半径的三个已报告观测", xLabel: "窗口半径", xUnit: "片段",
    note: "所有数值为虚构教学数据。直线只连接三个已给出的观测点，没有插值测量或拟合。",
    evidenceIds: ["e12", "e13", "e14"],
    data: [
      { x: 0, y: 72, series: "窗口检索", evidenceId: "e12" },
      { x: 1, y: 84, series: "窗口检索", evidenceId: "e13" },
      { x: 2, y: 86, series: "窗口检索", evidenceId: "e14" },
    ],
  }, {
    kind: "plot", chartType: "scatter", ...common,
    label: "上下文长度与成功问题数的配对观测", xLabel: "平均上下文长度", xUnit: "tokens",
    note: "虚构教学数据。每个点的两个坐标来自同一条原文观测；不据此推断因果或真实系统性能。",
    evidenceIds: ["e15", "e16", "e17"],
    data: [
      { x: 180, y: 72, series: "窗口检索", evidenceId: "e15" },
      { x: 420, y: 84, series: "窗口检索", evidenceId: "e16" },
      { x: 650, y: 86, series: "窗口检索", evidenceId: "e17" },
    ],
  });
  const report = parseReport({ ...base, version: 2, source, analysis, narrative }) as ReportV2;
  report.background = { sources: [], concepts: [{
    id: "passage-retrieval", term: "片段检索", aliases: ["独立片段"],
    summary: "把文档切成片段，按问题相关性排序后取出需要的片段。",
    explanation: "本教学材料中的基线把各片段独立排序，返回排名最高的三个片段及其标识，不附带相邻片段。",
    relation: "窗口方法沿用这一步的排序与三个种子，因此需要先理解它如何决定检索入口。",
    evidenceIds: ["e3", "e4"], support: [{ sourceId: "paper", page: 2,
      quote: "The baseline divides each document into independent passages, scores each passage against the\nquestion, and returns the three highest-ranked passages." }],
  }, {
    id: "windowed-retrieval", term: "窗口检索", aliases: ["窗口方法"],
    summary: "在检索出的种子片段周围补入同一文档的邻居，保留邻近的限定条件。",
    explanation: "本教学材料固定补入种子前后各一个片段，再合并重叠窗口，并保留所有片段标识；它没有训练新的模型权重。",
    relation: "这是本文的核心处理步骤，也解释了为何成功问题数和上下文长度需要一起比较。",
    evidenceIds: ["e4", "e7", "e8"], support: [{ sourceId: "paper", page: 2,
      quote: "It\nretrieves the same three seed passages, attaches one neighboring passage on each side of each\nseed within the same document, and merges overlapping windows." }],
  }] };
  report.analysis.concepts = report.background!.concepts.map(({ id, term, aliases, evidenceIds }) => ({ id, term, aliases, evidenceIds }));
  const prior = report.analysis.overview?.nodes.find(node => node.role === "prior");
  const focus = report.analysis.overview?.nodes.find(node => node.role === "focus");
  if (prior) { prior.term = "片段检索"; prior.conceptId = "passage-retrieval"; }
  if (focus) focus.conceptId = "windowed-retrieval";
  parseReport(report);
  for (const [name, value] of Object.entries({ source, analysis, narrative, report }))
    await saveJSON(join(output, `${name}.json`), value);
  await renderReport(report, output, format);
  return report;
}
