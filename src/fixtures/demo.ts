import { packagePath } from "../runtime/paths.js";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { extractSource } from "../ingest/source.js";
import { analysisSchema, legacyNarrativeSchema as narrativeSchema, type ReportV1 as Report } from "../core/schema.js";
import { validateAnalysis, validateNarrative } from "../core/validation.js";
import { saveJSON } from "../runtime/files.js";
import { renderReport, type OutputFormat } from "../export/html.js";

export async function createDemo(output: string, format: OutputFormat = "both"): Promise<Report> {
  await mkdir(output, { recursive: true });
  const source = await extractSource(
    packagePath("tests/fixtures/teaching-paper.md"),
    output,
  );
  const analysis = analysisSchema.parse({
    title: "Windowed Evidence Retrieval: A Teaching Example",
    subtitle: "用一个虚构检索案例，演示怎样沿着证据理解方法。",
    oneSentence:
      "保持检索排序不变，为命中的片段补上相邻上下文，让答案与它的成立条件一起出现。",
    prerequisites: [
      "检索：根据问题，从文档中找到可能相关的片段。",
      "上下文：帮助解释一句话含义的周围内容。",
      "Token：衡量文本长度的单位，不等同于字数。",
    ],
    overview: {
      authors: [],
      nodes: [
        { id: "independent", term: "独立片段检索", summary: "直接返回排名最高的三个片段。", role: "prior", evidenceIds: ["e3"] },
        { id: "windowed", term: "窗口检索", summary: "为相同种子补上邻近上下文，再合并重叠窗口。", role: "focus", evidenceIds: ["e4"] },
      ],
      edges: [{ id: "add-neighbors", from: "independent", to: "windowed", kind: "extended_by", label: "补入相邻片段", explanation: "窗口方法沿用三个种子，为每个种子补入同文档的相邻片段，再合并重叠窗口。", evidenceIds: ["e3", "e4"] }],
    },
    evidence: [
      {
        id: "e1",
        page: 1,
        quote:
          "In this task an answer is acceptable only if its cited passage includes both the answer and its qualifying condition.",
      },
      {
        id: "e2",
        page: 1,
        quote:
          "A relevant sentence can depend on a condition stated in the preceding sentence. Retrieving the answer sentence alone can remove that condition.",
      },
      {
        id: "e3",
        page: 2,
        quote:
          "The baseline divides each document into independent passages, scores each passage against the question, and returns the three highest-ranked passages.",
      },
      {
        id: "e4",
        page: 2,
        quote:
          "It retrieves the same three seed passages, attaches one neighboring passage on each side of each seed within the same document, and merges overlapping windows.",
      },
      {
        id: "e5",
        page: 2,
        quote: "No trained model weights are changed in this teaching example.",
      },
      {
        id: "e6",
        page: 3,
        quote:
          "Baseline independent passages: 72 successful questions out of 100.",
      },
      {
        id: "e7",
        page: 3,
        quote: "Windowed retrieval: 84 successful questions out of 100.",
      },
      {
        id: "e8",
        page: 3,
        quote:
          "Both methods use the same document collection, question set, ranking function, and three seed passages.",
      },
      {
        id: "e9",
        page: 4,
        quote:
          "The teaching method assumes that a useful qualifying condition occurs within one neighboring passage in the same document.",
      },
      {
        id: "e10",
        page: 4,
        quote:
          "The example does not test latency, answer-generation accuracy, or robustness to contradictory documents.",
      },
      {
        id: "e11",
        page: 3,
        quote: "No confidence interval or repeated-run variance is reported.",
      },
    ],
    claims: [
      {
        id: "c1",
        kind: "background",
        statement: "任务要求返回答案及其成立条件，并保留出处。",
        evidenceIds: ["e1"],
        status: "supported",
      },
      {
        id: "c2",
        kind: "problem",
        statement: "独立检索一个句子，可能丢掉相邻的限定条件。",
        evidenceIds: ["e2"],
        status: "supported",
      },
      {
        id: "c3",
        kind: "prior",
        statement: "基线直接返回排序最高的三个独立片段。",
        evidenceIds: ["e3"],
        status: "supported",
      },
      {
        id: "c4",
        kind: "method",
        statement: "新方法使用相同种子，补入同文档相邻片段，再合并重叠窗口。",
        evidenceIds: ["e4", "e5"],
        status: "supported",
      },
      {
        id: "c5",
        kind: "result",
        statement:
          "虚构的同组100道问题中，基线与窗口方法分别有72和84道同时找回答案及限定条件。",
        evidenceIds: ["e6", "e7", "e8"],
        status: "supported",
      },
      {
        id: "c6",
        kind: "limitation",
        statement:
          "方法依赖条件在邻近位置，且没有验证生成答案准确率、延迟和其他数据上的效果。",
        evidenceIds: ["e9", "e10", "e11"],
        status: "supported",
      },
    ],
  });
  const narrative = narrativeSchema.parse({
    title: "找到答案之后，如何保住它的上下文？",
    dek: "从一条退款规则出发，理解片段检索为什么会丢掉条件，以及“补上邻居”这一小步改变了什么。此页使用虚构教学材料，展示完整的论文讲解流程。",
    takeaways: [
      "解释独立片段为什么可能保留答案、却丢掉条件。",
      "逐步走过“检索种子 → 补入邻居 → 合并窗口”的过程。",
      "读懂实验比较的范围，并说明哪些结论尚无证据。",
    ],
    sections: [
      {
        id: "background",
        kind: "background",
        title: "先把任务说清楚：答案需要带着条件",
        question: "当系统从长文档中找信息时，什么才算“找对了”？",
        paragraphs: [
          "这个教学任务给系统一个问题和一组文档。系统需要找出可用于回答问题的片段，同时保留来源。",
          "如果一句话只有在特定条件下成立，那么返回的上下文也必须包含这个条件。这里衡量的是检索到的内容是否完整。",
        ],
        takeaway: "本任务要求同时找回答案和限定条件。",
        claimIds: ["c1"],
        visual: { kind: "none" },
      },
      {
        id: "problem",
        kind: "problem",
        title: "一句话被切开，意思也可能变了",
        question: "“30天内可退款”为什么还不足以回答月付用户的问题？",
        paragraphs: [
          "教学文档规定：年付会员可在30天内退款，月付方案不可退款。若系统只返回“30天内可退款”，用户就看不到适用范围。",
          "当限定条件落在相邻片段，独立片段即使与问题相关，也可能无法构成完整证据。",
        ],
        takeaway: "相关性只能帮助找到线索，答案是否完整还取决于上下文。",
        claimIds: ["c2"],
        visual: {
          kind: "comparison",
          label: "同一条规则，两种读取范围",
          note: "教学示意：左边展示丢失条件的片段，右边保留完整规则；不表示真实模型的预测结果。",
          evidenceIds: ["e2"],
          left: {
            title: "只看到答案片段",
            steps: [
              {
                title: "“30天内可退款”",
                detail: "条件缺失，无法判断月付会员是否适用。",
              },
            ],
          },
          right: {
            title: "保留相邻条件",
            steps: [
              {
                title: "年付可退，月付不可退",
                detail: "条件和结论同时出现，能判断这条规则的适用范围。",
              },
            ],
          },
        },
      },
      {
        id: "prior",
        kind: "prior",
        title: "基线先排序，再取三个独立片段",
        question: "已有方法具体做了什么？缺口出现在什么位置？",
        paragraphs: [
          "基线把文档拆成片段，为每个片段计算与问题的相关程度，再返回排名最高的三个片段。每段有自己的来源标识。",
          "这使返回内容较紧凑，但系统不会主动补入相邻片段。限定条件如果没有被选中，就会留在返回结果之外。",
        ],
        takeaway: "基线保留片段出处，但返回范围仍由独立片段决定。",
        claimIds: ["c3"],
        visual: { kind: "none" },
      },
      {
        id: "method",
        kind: "method",
        title: "改变返回范围：为命中片段补上邻居",
        question: "排序模型不变，方法还能从哪里改进？",
        paragraphs: [
          "窗口方法沿用相同的分段方式、排序分数和三个种子片段。它改变的是种子选出之后的上下文组织方式。",
          "对每个种子，取同一文档中前后各一个相邻片段；随后合并重叠的窗口，并保留所有片段标识。这个示例没有重新训练模型。",
        ],
        takeaway: "方法变化发生在检索后：扩大局部上下文，再合并重复部分。",
        claimIds: ["c4"],
        visual: {
          kind: "flow",
          label: "沿着一次检索，走过四个步骤",
          note: "概念流程图；相邻窗口固定为前后各一个片段，仅在同一文档内扩展。点击步骤查看处理含义。",
          evidenceIds: ["e3", "e4", "e5"],
          steps: [
            {
              title: "计算相关度",
              detail: "沿用基线的分段方式和排序分数，为问题寻找相关片段。",
            },
            {
              title: "选出三个种子",
              detail: "取与基线完全相同的三个高排名片段，保持比较起点一致。",
            },
            {
              title: "补入前后邻居",
              detail:
                "在每个种子所在文档内，取前后各一个相邻片段，尝试保留附近的限定条件。",
            },
            {
              title: "合并并保留出处",
              detail:
                "合并重叠窗口，保留所有被纳入片段的标识，形成带出处的上下文。",
            },
          ],
        },
      },
      {
        id: "results",
        kind: "results",
        title: "回到同一组问题，比较找回的完整证据",
        question: "数字比较的究竟是什么？它足以证明哪些结论？",
        paragraphs: [
          "虚构实验在同一组100道问题上比较两个方法。成功的定义是：返回内容同时包含标注的答案和限定条件。基线成功72道，窗口方法成功84道。",
          "两者使用相同文档、问题、排序函数和三个种子。这组数字只用于演示图表与出处的对应关系，没有置信区间或重复运行方差，不能作为真实系统的效果结论。",
        ],
        takeaway:
          "比较需要同时看任务、成功定义和控制条件；本例数字是虚构教学数据。",
        claimIds: ["c5", "c6"],
        visual: {
          kind: "chart",
          label: "成功找回答案及条件的问题数",
          note: "虚构教学数据；同一组100道问题，统一成功定义。横轴从0开始，不代表真实研究结果。",
          evidenceIds: ["e6", "e7", "e8"],
          xLabel: "方法",
          yLabel: "成功问题数",
          unit: "道 / 100道",
          direction: "higher",
          data: [
            { label: "独立片段基线", value: 72, evidenceId: "e6" },
            { label: "窗口检索", value: 84, evidenceId: "e7" },
          ],
        },
      },
      {
        id: "limits",
        kind: "limits",
        title: "邻居能补回什么，不能补回什么",
        question: "如果条件在更远处，或者上下文太长，还有效吗？",
        paragraphs: [
          "方法假设有用条件就在同一文档的相邻片段。条件在更远处或另一篇文档时，一个固定窗口无法保证找回。邻居也可能加入无关文字，占用下游上下文预算。",
          "示例没有测试生成答案的准确率、延迟或矛盾文档的影响。因此它演示的是一种证据组织方式，以及如何忠实呈现这个方式。",
        ],
        takeaway:
          "方法的适用范围取决于条件的位置、上下文预算和仍未验证的指标。",
        claimIds: ["c6"],
        visual: { kind: "none" },
      },
    ],
  });
  const errors = [
    ...validateAnalysis(analysis, source),
    ...validateNarrative(narrative, analysis, source),
  ];
  if (errors.length) throw new Error(errors.join("\n"));
  const report: Report = {
    version: 1,
    generatedAt: new Date().toISOString(),
    provider: "offline teaching fixture",
    source,
    analysis,
    narrative,
    reader: {
      audience: "有基础编程经验，希望直观理解论文方法的读者",
      minutes: 8,
      language: "zh",
    },
    verification: {
      passed: true,
      checks: [
        "全部引文与对应页原文匹配",
        "讲解与图表中的证据引用存在",
        "图表数值出现在对应引文中",
        "背景、问题、已有方法、本文方法、实验、边界六节完整",
      ],
      warnings: [
        "这是虚构教学材料，数字不代表真实研究结果。",
        "自动检查覆盖引文、结构和数值出现位置，不证明讲解中的语义推断正确。",
      ],
    },
  };
  await saveJSON(join(output, "source.json"), source);
  await saveJSON(join(output, "analysis.json"), analysis);
  await saveJSON(join(output, "narrative.json"), narrative);
  await saveJSON(join(output, "report.json"), report);
  await renderReport(report, output, format);
  return report;
}
