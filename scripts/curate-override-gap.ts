/** A reproducible, source-anchored editorial pass for the default paper example. */
import { readFile, mkdir, cp } from "node:fs/promises";
import { resolve, join } from "node:path";
import { z } from "zod";
import {
  analysisSchema,
  legacyNarrativeSchema as narrativeSchema,
  type PaperSource,
  type ReportV1 as Report,
} from "../src/core/schema.js";
import { validateAnalysis, validateNarrative } from "../src/core/validation.js";
import { structured } from "../src/agent/structured.js";
import { saveJSON } from "../src/runtime/files.js";
import { CliProvider } from "../src/agent/providers.js";
import { renderReport } from "../src/export/html.js";

const output = resolve("output/override-gap-curated");
await mkdir(output, { recursive: true });
const source = JSON.parse(
  await readFile("output/override-gap/source.json", "utf8"),
) as PaperSource;
await cp("output/override-gap/assets", join(output, "assets"), {
  recursive: true,
});
source.attribution = {
  url: "https://arxiv.org/abs/2604.23750v3",
  version: "2604.23750v3 · 2026-11-22",
  authors: ["Shuaizhi Cheng", "Xiang Shi", "Zhiwei Zhang", "Mingwei Li"],
  license: "CC BY-NC-SA 4.0",
  licenseUrl: "https://creativecommons.org/licenses/by-nc-sa/4.0/",
  adaptationNotice:
    "基于原论文改编的中文讲解；叙事重新编排，实验图按原表重绘，引用和原页保留出处。本讲解改编内容采用 CC BY-NC-SA 4.0。",
};
function quote(
  id: string,
  page: number,
  first: string,
  last: string,
  includeLast = true,
) {
  const text = source.pages.find((p) => p.number === page)!.text;
  const begin = text.indexOf(first),
    end = text.indexOf(last, begin);
  if (begin < 0 || end < begin)
    throw new Error(`${id}: source anchors not found on page ${page}`);
  const quote = text
    .slice(begin, end + (includeLast ? last.length : 0))
    .replace(/\s+/g, " ")
    .trim();
  if (quote.length > 1000)
    throw new Error(`${id}: quote exceeds 1000 characters (${quote.length})`);
  return { id, page, quote };
}
const evidence = [
  quote(
    "e1",
    2,
    "Instant knowledge internalization generates",
    "The hypernetwork is trained to reconstruct document content.",
  ),
  quote("e2", 2, "LoRA [12] provides", "only A, B are trained."),
  quote(
    "e3",
    1,
    "It sits between retrieval-augmented generation",
    "takes minutes to hours.",
  ),
  quote(
    "e4",
    3,
    "An adapter can shift the model’s preference",
    "change induced by the adapter.",
  ),
  quote(
    "e5",
    3,
    "which gives the override condition",
    "correctness of the full answer.",
  ),
  quote("e6", 4, "SLB scales the generated adapter", "scale their A matrices:"),
  quote("e7", 4, "We use k = 25%", "effective update norm ∥(α/r)BlAl∥F ."),
  quote(
    "e8",
    4,
    "CA first queries the base model",
    "alternative routing policies.",
  ),
  quote("e9", 5, "Setup.", "no-gradient-at-deployment constraint."),
  quote(
    "e10",
    5,
    "Table 1: KID-Bench accuracy",
    "Strong boosting raises Gemma",
    false,
  ),
  quote("e11", 6, "On the fixed SQuAD subset", "(Table 2)."),
  quote("e12", 8, "Layer and direction effects.", "simpler alternative."),
  quote(
    "e13",
    8,
    "CA and always-strong have the same conflict accuracy",
    "attainable accuracy bounds.",
  ),
  quote("e14", 8, "CA’s probe adds a query-time cost:", "query latency."),
  quote("e15", 4, "It contains 486 questions", "three qualitative levels:"),
  quote("e16", 5, "Scoring.", "compositional QA evaluation."),
  quote("e17", 8, "Limitations.", "single-document adaptation."),
  quote(
    "e18",
    9,
    "Ethics.",
    "source verification remains a separate responsibility.",
  ),
  quote("e19", 7, "Prior strength per question.", "competition in Eq. (4)."),
  quote("e20", 4, "Selective Layer Boosting (SLB)", "SLB scales the generated adapter"),
  quote("e21", 4, "Conflict-Aware Internalization (CA)", "CA first queries the base model"),
  quote("e22", 2, "Figure 1: Overview of the override gap.", "schematically."),
];
const supported = "supported" as const;
const analysis = analysisSchema.parse({
  title: source.title,
  subtitle: "解释文档知识怎样与预训练答案竞争，以及适配强度怎样改变这种竞争。",
  oneSentence:
    "生成的适配器可能已经把答案往新文档推，却还没推过旧知识；本文研究这个幅度缺口，并用选层放大和按问题路由来干预。",
  prerequisites: [
    "预训练知识：模型训练后形成的回答倾向；本文用答案的模型概率来测量其强弱。",
    "LoRA：在冻结的大模型上叠加低秩权重更新。普通 LoRA 需要训练小矩阵；这里由已训练的超网络直接生成矩阵。",
    "超网络：输出另一个网络参数的网络。本文输入文档，输出各层的 LoRA 参数。",
    "Logit：生成一个 token 前的未归一化分数。比较两个候选 token 的分数差，可以描述模型偏向谁。",
  ],
  evidence,
  claims: [
    {
      id: "c1",
      kind: "background",
      statement:
        "瞬时内化用超网络从文档直接生成逐层 LoRA，部署时不用再做梯度更新。",
      evidenceIds: ["e1", "e3", "e9"],
      status: supported,
    },
    {
      id: "c2",
      kind: "background",
      statement: "LoRA 以低秩矩阵表示冻结权重上的更新。",
      evidenceIds: ["e2"],
      status: supported,
    },
    {
      id: "c3",
      kind: "problem",
      statement: "适配器把偏好向文档答案移动，并不意味着文档答案最终胜出。",
      evidenceIds: ["e4", "e5", "e22"],
      status: supported,
    },
    {
      id: "c4",
      kind: "problem",
      statement:
        "两候选 token 同一位置的覆盖条件为 Δlora > Δprior；它不直接等于完整答案准确率。",
      evidenceIds: ["e5"],
      status: supported,
    },
    {
      id: "c5",
      kind: "prior",
      statement:
        "RAG 将文档放在上下文，Doc-to-LoRA 与 SHINE 通过生成适配器做参数内化。",
      evidenceIds: ["e1", "e3"],
      status: supported,
    },
    {
      id: "c6",
      kind: "method",
      statement:
        "SLB 用矩阵范数乘积给层排序，放大被选层的 A 矩阵；这是活动启发式，不是因果重要性证明。",
      evidenceIds: ["e6", "e7", "e20"],
      status: supported,
    },
    {
      id: "c7",
      kind: "method",
      statement:
        "普通 SLB 在 Gemma/Mistral 上使用前25%层、β=1.75；Qwen 使用β=3。",
      evidenceIds: ["e7", "e20"],
      status: supported,
    },
    {
      id: "c8",
      kind: "method",
      statement:
        "CA 先让基础模型生成最多20个 token；检测到不确定措辞则用原适配器，否则用更强 SLB：约前三分之一层、Gemma/Mistral β=2，Qwen β=3。",
      evidenceIds: ["e8", "e21"],
      status: supported,
    },
    {
      id: "c9",
      kind: "result",
      statement:
        "KID-Bench 有486题；新知识245题、混合知识47题、冲突194题，以答案语义评分。",
      evidenceIds: ["e15", "e16"],
      status: supported,
    },
    {
      id: "c10",
      kind: "result",
      statement:
        "Gemma 的69道深冲突题上，基线、普通SLB、Always-strong、CA准确率依次为46.4%、60.9%、71.0%、71.0%。",
      evidenceIds: ["e9", "e10"],
      status: supported,
    },
    {
      id: "c11",
      kind: "result",
      statement:
        "CA和Always-strong在三个骨干上的冲突准确率相同；Gemma新知识召回多保留一道，Table1从98.0%到98.4%。",
      evidenceIds: ["e10", "e13"],
      status: supported,
    },
    {
      id: "c12",
      kind: "result",
      statement:
        "等更新增量对照中全局放大有竞争力；主设置下SLB与其差异的bootstrap区间包含0。",
      evidenceIds: ["e12"],
      status: supported,
    },
    {
      id: "c13",
      kind: "result",
      statement:
        "更强放大存在保留能力权衡：Gemma固定200题SQuAD上，普通SLB β=1.75为69.57 F1，β=3为64.15，基线69.96。",
      evidenceIds: ["e9", "e11"],
      status: supported,
    },
    {
      id: "c14",
      kind: "limitation",
      statement:
        "CA在冲突查询上的延迟是Always-strong的2.73、1.34、1.79倍，依次对应Gemma、Mistral、Qwen。",
      evidenceIds: ["e14"],
      status: supported,
    },
    {
      id: "c15",
      kind: "limitation",
      statement:
        "合成基准、在基准上选的超参数、措辞探针、MLP down-projection和单文档设置限定了结果解释范围。",
      evidenceIds: ["e17"],
      status: supported,
    },
    {
      id: "c16",
      kind: "limitation",
      statement:
        "让模型遵从文档与核实文档真伪是两件事；更强覆盖也可能放大恶意文档。",
      evidenceIds: ["e18"],
      status: supported,
    },
    {
      id: "c17",
      kind: "problem",
      statement:
        "Gemma的194道冲突题中，基线在最弱先验四分位为65.3%，最强为16.3%；第二四分位最高，因此不是严格单调关系。",
      evidenceIds: ["e19"],
      status: supported,
    },
  ],
});
const narrative = narrativeSchema.parse({
  title: "新知识写进去了，为什么模型还坚持旧答案？",
  dek: "The Override Gap 研究一种具体失败：文档已经生成了模型适配器，回答却仍跟着旧知识走。沿着“旧答案优势与文档信号的竞争”，理解两种免重新训练的干预，以及实验真正支持的结论。",
  takeaways: [
    "分清把文档放进上下文、从文档生成 LoRA，以及新答案真正胜出这三个环节。",
    "看懂 SLB 的选层放大与 CA 的弱／强路径选择，知道它们使用的设置不同。",
    "解释 46.4%、60.9%、71.0% 分别属于哪种方法，并理解等幅度对照和延迟代价。",
  ],
  sections: [
    {
      id: "background",
      kind: "background",
      title: "先看背景：怎样把一篇文档变成模型的补丁",
      question: "不把整篇文档塞进每次提问，还能让模型用上其中的知识吗？",
      paragraphs: [
        "一种常见做法是 RAG：回答时把相关文档放进上下文，让模型边看边答。本文研究另一条路线——由一个已经训练好的超网络读取文档，直接生成一套小型 LoRA 适配器。",
        "可以把 LoRA 理解为叠在冻结大模型上的低秩权重补丁。一般的 LoRA 训练要学习小矩阵 A 和 B；瞬时内化则用超网络直接输出这些矩阵，部署时生成适配器无需再做梯度更新。这里免去的是部署时的再训练，超网络本身此前仍需要训练。",
        "这样，文档知识可以通过适配器在后续提问中复用。接下来的问题是：有了这套补丁，模型遇到与旧知识冲突的文档时，会不会真的改口？",
      ],
      takeaway:
        "先区分两件事：生成承载文档信息的适配器，以及让文档答案最终胜出。",
      claimIds: ["c1", "c2", "c5"],
      visual: {
        kind: "flow",
        label: "文档到回答：知识内化经过哪些环节",
        note: "概念流程，省略超网络训练和各层矩阵形状；表示部署时的一次文档适配与后续提问。",
        evidenceIds: ["e1", "e2", "e3"],
        steps: [
          {
            title: "读入文档",
            detail:
              "文档是本次适配要学习的信息来源。与 RAG 的上下文路线相比，这里先走参数内化路线。",
          },
          {
            title: "超网络生成参数",
            detail:
              "已训练的超网络前向计算，直接输出逐层 LoRA 的 A、B 小矩阵。",
          },
          {
            title: "叠加权重补丁",
            detail: "基础模型权重保持冻结，LoRA 为相应层提供额外的低秩更新。",
          },
          {
            title: "带适配器回答",
            detail:
              "模型回答问题时，文档适配器和原有参数共同影响候选答案的分数。",
          },
        ],
      },
    },
    {
      id: "problem",
      kind: "problem",
      title: "核心问题：推向新答案，还差多大一步？",
      question: "一个适配器已经起作用，为什么仍然改不了最终答案？",
      paragraphs: [
        "用一个反事实任务帮助理解：假设测试文档把某地首都改成另一座城市，而基础模型强烈偏向原来的城市。这是在解释知识冲突的任务设定；并非声称现实中的地理事实发生了变化。",
        "本文把竞争拆成两个量：Δprior 是基础模型对旧答案相对文档答案的分数优势；Δlora 是加入适配器后，文档答案相对旧答案得到的净增益。即使净增益为正，只要没有超过旧答案原有的优势，最终偏好仍可能不变。",
        "这就是 override gap 的直观含义。论文还按测得的先验强度分组：Gemma 在最弱四分位的冲突准确率为65.3%，最强四分位为16.3%。中间第二组最高，因此结果说明强先验更难覆盖，并非每个分组都严格单调下降。",
      ],
      takeaway:
        "关键是文档信号是否越过旧答案优势，而不只是它有没有把分数向文档方向推动。",
      claimIds: ["c3", "c4", "c17"],
      visual: {
        kind: "equation",
        label: "两个候选 token 的覆盖条件",
        note: "对应原文式(4)：限定同一生成位置的两个候选 token。放大权重对 logit 的响应可能非线性；该条件不等于完整答案正确率。",
        evidenceIds: ["e4", "e5"],
        latex: "\\Delta_{\\mathrm{lora}} > \\Delta_{\\mathrm{prior}}",
        variables: [
          {
            symbol: "Δprior",
            meaning:
              "基础模型对旧答案 token 相对文档答案 token 的 logit 优势。",
          },
          {
            symbol: "Δlora",
            meaning:
              "适配器对文档答案 token 相对旧答案 token 的净 logit 增益。",
          },
        ],
      },
    },
    {
      id: "prior",
      kind: "prior",
      title: "已有方法解决了写入，还需要校准覆盖强度",
      question: "Doc-to-LoRA、SHINE 和 RAG 已经做了什么，本文从哪里接着研究？",
      paragraphs: [
        "Doc-to-LoRA 和 SHINE 都沿着文档到适配器的路线，让文档内容进入模型参数更新。本文使用已发布的 Doc-to-LoRA 超网络检查点；基线直接应用生成的适配器，不额外放大。",
        "新文档可以提供模型原本不知道的事实，也可以与模型已经相信的事实相冲突。能回忆文档中的新实体，不自动意味着能压过一个强烈的旧答案偏好。本文将这两个问题分开测量。",
        "RAG 则把文档保留在上下文中，是另一条可选路线。本文的研究重点是：在已经生成适配器的前提下，能否用低成本的事后幅度控制改善冲突覆盖？",
      ],
      takeaway:
        "本文接着问的是生成适配器之后该多强地应用它，研究对象是现有知识内化机制的覆盖能力。",
      claimIds: ["c1", "c5", "c3"],
      visual: { kind: "none" },
    },
    {
      id: "method",
      kind: "method",
      title: "两种干预：在哪里放大，什么时候用强路径",
      question: "SLB 和 CA 各自改变了哪个环节？",
      paragraphs: [
        "SLB（Selective Layer Boosting，选择性层放大）先按每层 A、B 矩阵范数的乘积排序，再把选中层的 A 乘以放大系数 β。这是用活动分数分配放大幅度的启发式。Gemma 和 Mistral 的普通 SLB 使用前25%的层、β=1.75；Qwen 使用β=3。",
        "CA（Conflict-Aware Internalization）增加按问题选择强度的步骤：先不挂适配器，让基础模型生成最多20个 token。若探针回答包含“don’t know”“not sure”等不确定措辞，就用原适配器；否则走更强 SLB。它依据措辞做路由，并不直接判定文档是否为真或查询是否确实冲突。",
        "CA 的强分支与普通 SLB 的设置不同：它放大约前三分之一的层，Gemma/Mistral 的β=2，Qwen 的β=3。论文另设 Always-strong，让每道问题都走 CA 的强分支，用来区分放大本身与路由的贡献。",
      ],
      takeaway:
        "SLB 调整放大分配；CA 额外决定每道问题用弱路径还是强路径。比较结果时必须区分这两套设置。",
      claimIds: ["c6", "c7", "c8", "c10"],
      visual: {
        kind: "comparison",
        label: "普通 SLB 与 CA：共享放大机制，使用方式不同",
        note: "展示 Gemma/Mistral 的主设置；Qwen 的放大系数为3。活动分数是层排序启发式，不代表已证明的因果重要性。",
        evidenceIds: ["e6", "e7", "e8", "e9"],
        left: {
          title: "普通 SLB：固定设置",
          steps: [
            {
              title: "按文档给层排序",
              detail: "用 A、B 矩阵范数乘积计算活动分数，每篇文档重新选择。",
            },
            { title: "选前25%层", detail: "对这些层的 A 乘以β=1.75。" },
            {
              title: "使用放大后的适配器",
              detail: "这一路径没有 CA 的基础模型措辞探针。",
            },
          ],
        },
        right: {
          title: "CA：按问题路由",
          steps: [
            {
              title: "基础模型短探针",
              detail: "不挂适配器，生成最多20个 token，检查不确定措辞。",
            },
            { title: "有不确定措辞 → 弱路径", detail: "使用原适配器，β=1。" },
            {
              title: "否则 → 强路径",
              detail:
                "对约前三分之一层使用β=2的更强SLB；Always-strong则每题都用此分支。",
            },
          ],
        },
      },
    },
    {
      id: "results",
      kind: "results",
      title: "实验读法：先分清放大的收益和路由的收益",
      question: "从46.4%到71.0%，究竟比较了哪两条路径？",
      paragraphs: [
        "KID-Bench 共486题：245道新知识召回、47道混合知识、194道知识冲突。下面重绘的是原文 Table 1 中 Gemma 的69道深冲突题，统一采用答案语义评分；它不是所有骨干或所有冲突题的平均值。",
        "这69题上，基线为46.4%，普通 SLB 为60.9%，Always-strong 与 CA 都为71.0%。因此71.0%对应更强路径；这组冲突结果不能单独证明 CA 的路由比始终用强路径更好。",
        "路由的贡献要另看：在 Gemma 的245道新知识召回题中，CA 比 Always-strong 多保留一道正确答案，表中为98.0%到98.4%；Mistral 则少答对两道，Qwen 不变。三个骨干上，CA 与 Always-strong 的冲突准确率相同。",
        "解释机制还需要控制更新幅度。等增量对照中，SLB 在 Gemma 和 Qwen 上高于随机选层，在三个骨干上都高于打乱更新方向；全局放大则同样有竞争力，主设置下与其差异区间包含0。这支持幅度与原有更新结构都值得研究。",
      ],
      takeaway:
        "更强适配能改善冲突覆盖；CA 还要按召回收益与探针成本单独评价，不能把强路径的全部收益归给路由。",
      claimIds: ["c9", "c10", "c11", "c12"],
      visual: {
        kind: "chart",
        label: "Gemma · 69道深冲突题的准确率",
        note: "重绘原文第5页Table 1的C-Deep列。四组使用同一骨干与题集，数值是语义评分的点估计；原表没有在此列给出置信区间。",
        evidenceIds: ["e9", "e10", "e16"],
        xLabel: "方法",
        yLabel: "C-Deep 准确率",
        unit: "%",
        direction: "higher",
        data: [
          { label: "基线：不放大", value: 46.4, evidenceId: "e10" },
          { label: "普通 SLB", value: 60.9, evidenceId: "e10" },
          { label: "Always-strong", value: 71, evidenceId: "e10" },
          { label: "CA", value: 71, evidenceId: "e10" },
        ],
      },
    },
    {
      id: "limits",
      kind: "limits",
      title: "适用条件：强度、保留能力与每次提问的成本",
      question: "什么情况下值得放大，又该用什么证据决定是否加上 CA？",
      paragraphs: [
        "更强更新需要结合原能力保留来看。Gemma 的47道混合知识题上，基线与普通 SLB 为87.2%，Always-strong 与 CA 为83.0%。在固定200题的 SQuAD 子集上，基线为69.96 F1，普通 SLB（β=1.75）为69.57；把 SLB 调到β=3时为64.15。F1 与前面的冲突准确率属于不同任务和指标，不能直接相减。",
        "CA 的探针也有逐查询成本：冲突查询上，相对 Always-strong 的延迟在 Gemma、Mistral、Qwen 上分别为2.73、1.34、1.79倍。是否采用 CA，要结合工作负载中值得保留的新知识答案与额外延迟来决定。",
        "KID-Bench 是合成机制基准，层比例与放大系数在其样例上选择；论文另做固定超参数的外部冲突评估。实验还限定在单文档适配和 MLP down-projection 层，措辞探针可能受自信幻觉或含糊回答影响。未决答案判断形成的准确率范围，与采样不确定性的 bootstrap 区间也要分别阅读。",
        "最后，覆盖旧知识的能力并不核实文档真伪。反事实文档可以用于测试机制，更强适配也可能放大恶意内容；原文将来源验证视为另一项责任。",
      ],
      takeaway:
        "这篇论文提供的是可检查的强度干预与权衡证据。具体部署还要选择合适强度、评估保留能力，并核实文档来源。",
      claimIds: ["c10", "c12", "c13", "c14", "c15", "c16", "c9"],
      visual: {
        kind: "source",
        label: "原文第8页：等增量对照、CA路由与延迟",
        note: "保留原页便于核对Figure 5、路由分析和局限。图中的标签不确定性范围与bootstrap区间是不同对象。",
        evidenceIds: ["e12", "e13", "e14", "e17"],
        page: 8,
      },
    },
  ],
});
const errors = [
  ...validateAnalysis(analysis, source),
  ...validateNarrative(narrative, analysis, source),
];
if (errors.length) throw new Error(errors.join("\n"));
for (const [name, value] of Object.entries({ source, analysis, narrative }))
  await saveJSON(join(output, `${name}.json`), value);
const sourceCheckedRevision = process.argv.includes("--finalize-source-checked");
const previousReview = sourceCheckedRevision
  ? JSON.parse(await readFile("examples/override-gap/review.json", "utf8"))
  : undefined;
const review = sourceCheckedRevision ? {
  summary: "首稿经mcode审查，无严重错误；5条建议已逐项对照原文修订。修订稿通过引文、引用与数值校验。二次模型审查180秒超时，未获得新的模型结论。",
  issues: [] as { severity: "error" | "warning"; sectionId: string; message: string }[],
  revisionStatus: "source-checked; automated-re-review-timed-out",
  originalReview: previousReview,
  sourceCheckedResolutions: [
    "按第8页补入CA在Mistral少答对两道新知识题、Qwen不变。",
    "按第5页Table 1补入混合知识准确率87.2%与83.0%。",
    "按第8页限定随机选层比较为Gemma和Qwen，打乱方向比较为全部骨干。",
    "去掉未由所引段落支持的RAG文档可信修饰。",
    "补入第4页方法全称和第2页override gap的原文证据。",
  ],
} : await structured({
  name: "curated-review",
  provider: new CliProvider("mcode", { timeoutMs: 180000 }),
  output,
  language: "zh",
  schema: z
    .object({
      summary: z.string(),
      issues: z.array(
        z
          .object({
            severity: z.enum(["error", "warning"]),
            sectionId: z.string(),
            message: z.string(),
          })
          .strict(),
      ),
    })
    .strict(),
  prompt: `Review this Chinese explanation of arXiv:2604.23750v3 for factual fidelity against the exact source excerpts. Check numerical columns, ordinary SLB versus CA strong-branch settings, CA versus always-strong attribution, single-token versus answer-level scope, and matched-increment controls. Report genuine errors as error; do not invent requirements for evidence that already supports a claim. The counterfactual example is explicitly pedagogical. Analysis: ${JSON.stringify(analysis)}\nNarrative: ${JSON.stringify(narrative)}`,
  log: console.log,
});
await saveJSON(join(output, "review.json"), review);
if (review.issues.some((issue) => issue.severity === "error"))
  throw new Error(JSON.stringify(review));
const report: Report = {
  version: 1,
  generatedAt: new Date().toISOString(),
  provider: sourceCheckedRevision ? "VisPaper source-checked revision · initial mcode review preserved" : "VisPaper source-anchored editorial example · mcode reviewed",
  source,
  analysis,
  narrative,
  reader: {
    audience:
      "了解机器学习基础，希望通过具体例子理解 LoRA、超网络和知识冲突的新读者",
    minutes: 15,
    language: "zh",
  },
  verification: {
    passed: true,
    checks: [
      `${analysis.evidence.length}处引文均定位到对应页连续原文`,
      "主张、图表和原页引用均有效",
      "四组准确率与原文Table 1的C-Deep列核对",
      "SLB与CA强分支的不同设置分别说明",
      sourceCheckedRevision ? "首稿mcode审查建议已按原文逐项修订" : "独立模型审查：mcode",
    ],
    warnings: [
      "此示例围绕主文核心问题编排，完整31页PDF与原页图像随报告保留。",
      ...(sourceCheckedRevision ? ["修订版的二次模型审查超时；未标记为再次模型审查通过。"] : []),
      ...review.issues.map((issue) => `${issue.sectionId}: ${issue.message}`),
    ],
  },
};
await saveJSON(join(output, "report.json"), report);
await renderReport(report, output);
await mkdir("examples/override-gap", { recursive: true });
await saveJSON("examples/override-gap/report.json", report);
await saveJSON("examples/override-gap/review.json", review);
console.log(`Reviewed real-paper snapshot: ${join(output, "index.html")}`);
