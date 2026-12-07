import assert from "node:assert/strict";
import { readFile, mkdir, cp, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { parseReport } from "../dist/core/report.js";
import { renderReport } from "../dist/export/html.js";

const input = resolve(process.argv[2] ?? "output/gpo-overview"), output = resolve(process.argv[3] ?? "output/gpo-guide");
const report = JSON.parse(await readFile(join(input, "report.json"), "utf8"));
assert.equal(report.source.title, "GPO: Learning from Critical Steps to Improve LLM Reasoning");
const excerpt = (id, page, start, end) => {
  const text = report.source.pages.find(item => item.number === page).text.replace(/\s+/g, " ");
  const a = text.indexOf(start), b = text.indexOf(end, a);
  assert.ok(a >= 0 && b >= a, `Find source passage ${id}`);
  const quote = text.slice(a, b + end.length).replace(/\s+/g, " ");
  assert.ok(quote.length <= 1000, `${id}: ${quote.length} characters`);
  report.analysis.evidence.push({ id, page, quote });
};
excerpt("e36", 4, "Q:It was Sept.", "What is the date 24 hours later?");
excerpt("e37", 4, "Figure 1:", "dataset or online buffer.");
excerpt("e38", 4, "For standard MDPs", "direct interactions with environments.");
excerpt("e39", 3, "Critical Step Identification.", "the critical steps [42, 43, 44].");
excerpt("e40", 3, "Our method aligns", "multi-step reasoning in LLMs.");
report.analysis.claims.push(
  { id: "c20", kind: "method", status: "supported", statement: "图1用日期推理题说明：把初始轨迹切成步骤、用蒙特卡洛模拟识别关键步，从选中位置生成新轨迹，再加入数据集或在线缓冲。", evidenceIds: ["e36", "e37"] },
  { id: "c21", kind: "method", status: "supported", statement: "在线分支在当前策略下从关键步采样新轨迹，把新轨迹及最终奖励放入缓冲，再用PPO等策略梯度损失更新策略。", evidenceIds: ["e32", "e33", "e38"] },
);
const overview = report.analysis.overview;
overview.domains = [
  { id: "rl", label: "强化学习", description: "提供策略梯度、价值估计与关键状态识别的工具。PPO负责策略更新；关键步识别的思想也来自这条研究线。", evidenceIds: ["e38", "e39", "e40"] },
  { id: "reasoning", label: "LLM 推理与后训练", description: "研究对象是模型生成的多步推理轨迹。Satori与GPO都探索重置后的替代续写，GPO进一步选择关键步。", evidenceIds: ["e3", "e7", "e35"] },
  { id: "preference", label: "偏好优化", description: "用成对续写组织训练数据。GPO的离线分支先生成偏好数据，再采用DPO等偏好目标。", evidenceIds: ["e28", "e29", "e30"] },
];
for (const node of overview.nodes) node.domainIds = node.id === "ppo" ? ["rl"] : node.id === "dpo" ? ["preference", "reasoning"] : ["rl", "reasoning", "preference"];
for (const edge of overview.edges) edge.context = "method";
overview.nodes.push(
  { id: "satori", term: "Satori", summary: "从推理中随机选择位置重置，探索其他续写。GPO在Related Work中把它作为最接近的前作来比较。", role: "prior", domainIds: ["reasoning"], evidenceIds: ["e7"] },
  { id: "xrl", term: "RL 中的关键步骤识别", summary: "可解释强化学习研究哪些状态或决策对轨迹重要。本文说明，它把其中无模型、依赖价值估计的思路适配到LLM多步推理。", role: "foundation", domainIds: ["rl"], evidenceIds: ["e39", "e40"] },
  { id: "policy-gradient", term: "策略梯度", summary: "PPO属于在线策略梯度方法；这里沿PPO这条关系再追溯一层。", role: "foundation", domainIds: ["rl"], evidenceIds: ["e38"] },
  { id: "value-functions", term: "价值函数识别关键状态", summary: "Related Work介绍的一类无模型XRL方法依赖价值函数定位关键步骤。它是概念背景，不代表GPO直接复现其中某个具体算法。", role: "foundation", domainIds: ["rl"], evidenceIds: ["e39"] },
);
overview.edges.push(
  { id: "satori-comparison", from: "satori", to: "gpo", kind: "compared_with", label: "随机重置与关键步重置", explanation: "两者都探索重置后的续写。本文直接比较了Satori式随机选点与GPO的优势选点；这是一跳相关工作。", evidenceIds: ["e7", "e16"], context: "related_work" },
  { id: "xrl-adaptation", from: "xrl", to: "gpo", kind: "basis_for", label: "把关键步识别适配到推理轨迹", explanation: "本文明确说明其方法与无模型XRL一致，并把关键步识别思想适配到LLM多步推理。这里标记思想来源，不声称继承了某篇XRL论文的完整算法。", evidenceIds: ["e39", "e40"], context: "related_work" },
  { id: "pg-ppo", from: "policy-gradient", to: "ppo", kind: "basis_for", label: "PPO所属的方法家族", explanation: "预备知识把PPO列为在线策略梯度算法。从本文沿PPO再看到这一层，图中的关系距离是两跳。", evidenceIds: ["e38"], context: "preliminaries" },
  { id: "value-xrl", from: "value-functions", to: "xrl", kind: "basis_for", label: "无模型关键步识别的一类依据", explanation: "Related Work区分模型式与无模型方法，并说明后一类依赖价值函数识别关键步骤。这一边描述方法思想，不推断文献之间未写明的继承关系。", evidenceIds: ["e39"], context: "related_work" },
);
const method = report.narrative.sections.find(section => section.kind === "method");
report.narrative.title = "GPO：逐步看懂关键步采样与训练";
report.narrative.dek = "沿一条日期推理轨迹，理解怎样选关键步、重新续写，再分别接入PPO在线更新或DPO离线偏好训练。导读展示相关领域、直接关联与两跳研究背景。";
method.title = "跟着一条推理，看 GPO 怎样选点、续写与训练";
method.question = "从一条完整推理到一次模型更新，每一步到底产生了什么？";
method.takeaway = "GPO改变的是从哪里重新采样、用哪些轨迹学习；新数据之后仍可交给PPO或DPO等优化器。";
method.claimIds.push("c20", "c21");
method.walkthrough = {
  overview: "先把一条推理拆成有意义的步骤，再找出对后续结果最关键的位置，从那里生成新的续写。前四张卡解释这条共同思路；最后两张卡分别介绍在线与离线训练，它们是两种设置。",
  example: { title: "沿用图 1 的日期推理题", kind: "source", setup: "题目说：一周前是2021年9月1日，问24小时后的日期。图中先推得今天是9月8日，随后出现两条续写方向：一条回到9月1日这个参照，另一条重新考虑今天这个参照。下面沿着这条轨迹解释算法操作；图1展示了续写分叉，但没有给出每一步的优势分数。", claimIds: ["c20"] },
  terms: [
    { term: "轨迹 / rollout", meaning: "模型针对一个问题生成的一串推理步骤；从某个位置继续生成后面一段，也称一次rollout。", claimIds: ["c3", "c5"] },
    { term: "前缀 / 状态", meaning: "问题和已经写出的推理。它决定模型下一步续写时能看到什么。", claimIds: ["c3"] },
    { term: "$Q$ 值", meaning: "在当前位置采取某一步、再由指定策略继续写完时，对最终回报的预期。论文用多次续写估计它。", claimIds: ["c4"] },
    { term: "优势", meaning: "本文用它表示一步带来的价值增量，并据此选关键步。相邻$Q$值差的公式依赖论文的转移和奖励假设，具体条件放在下方技术细节中。", claimIds: ["c4", "c8"] },
  ],
  steps: [
    { id: "trajectory", title: "生成并切分推理", input: "一个训练问题，以及负责生成轨迹的模型策略。", action: "先生成完整推理，再按步骤切分；把已有前缀视作状态、下一段推理视作动作。", output: "一串可以逐步检查的前缀与候选动作。", why: "算法需要比较推理中的不同位置，而不仅是读取最后的对错。", example: "图1里的“今天是9月8日”和后面关于“24小时后”的判断属于轨迹中的推理内容。我们现在先标出这些位置，还没有选定哪个最关键。", claimIds: ["c3", "c20"] },
    { id: "estimate", title: "估计后续能得到什么回报", input: "候选位置上的前缀与动作，以及负责继续生成的策略。", action: "从候选位置做多次完整续写，依据最终回报估计这个动作的$Q$值；这就是这里的蒙特卡洛估计。", output: "不同候选步骤的未来回报估计。", why: "只看一句话的表面形式，很难知道它会把后面的整条推理带向哪里；续写让算法观察后果。", example: "对于日期题，关注的是从当前推理方向继续生成后，最终答案得到怎样的回报。这里不虚构图1未给出的采样结果或成功比例。", claimIds: ["c4", "c20"], lineageNodeIds: ["xrl", "value-functions"] },
    { id: "critical", title: "按价值增量选关键步", input: "逐步得到的价值估计。", action: "计算每一步的优势，并选取优势最大的步骤。论文设定下的具体差分公式见技术细节。", output: "一个选定的关键位置，而不是任意随机位置。", why: "GPO要把重新采样集中到关键位置；这也形成了它与Satori式随机重置的主要区别。", example: "算法会给日期轨迹中的候选步骤比较优势，然后决定从哪里重新探索。关键位置由这个比较决定，不能直接把“第一个看起来写错的句子”当作定义。", claimIds: ["c4", "c7", "c20"], lineageNodeIds: ["gpo", "satori", "xrl"] },
    { id: "reset", title: "保留上下文，重新续写", input: "已选中的关键位置和对应前缀。", action: "在该位置重置轨迹，条件于对应上下文采样新的后续推理。", output: "从选定位置探索得到的新轨迹。", why: "新的续写成为后续训练材料；算法把学习机会集中到关键位置附近的路径。", example: "图1的另一条续写重新考虑“24小时后”应参照今天，并沿这个方向完成回答。图示用于说明探索替代路径，不保证每次重新续写都正确。", claimIds: ["c5", "c20"] },
    { id: "online", title: "分支 A：在线交给 PPO", input: "当前策略产生的新轨迹，以及这些轨迹的最终奖励。", action: "把轨迹与奖励放入在线缓冲，在缓冲上按PPO等策略梯度目标更新模型；下一轮由更新后的策略继续产生数据。", output: "更新后的策略，进入下一轮训练。", why: "GPO提供针对关键位置的新样本，PPO负责根据这些样本与奖励更新策略参数。", example: "日期题从关键位置生成的续写，与它的最终奖励一起成为在线训练材料。这里的新增环节是关键步重采样，随后仍使用PPO目标。", claimIds: ["c21"], lineageNodeIds: ["ppo", "policy-gradient"] },
    { id: "offline", title: "分支 B：离线交给 DPO", input: "固定参考策略产生的关键步续写，以及组织好的偏好对。", action: "离线流程从关键步生成两条续写，按原文记法组成$(x,y^+,y^-)$并加入数据集，再用DPO等偏好目标训练。", output: "偏好数据集上的优化结果。", why: "这条流程用成对偏好来训练，和前一张卡里不断由当前策略产生在线数据的方式分开。", example: "日期题可以帮助理解“两条不同续写”是什么。Algorithm 1没有写明把哪条续写指派为正例的具体规则；这里保留这个缺口，不自行补成一个判定算法。", claimIds: ["c6"], lineageNodeIds: ["dpo"] },
  ],
};
report.generatedAt = new Date().toISOString();
report.verification.checks = report.verification.checks.filter(check => !/model review|模型审查/i.test(check));
report.verification.checks.push("领域关系与逐步方法已对应保存的原文；结构、引文和引用ID经过本地校验。");
report.verification.warnings.push("本次导读与逐步方法为依据已保存原文整理的编辑版，未重新运行独立模型审查。");
const checked = parseReport(report);
await mkdir(output, { recursive: true });
if (output !== input) await cp(join(input, "assets"), join(output, "assets"), { recursive: true });
await writeFile(join(output, "report.json"), JSON.stringify(checked, null, 2));
await renderReport(checked, output, "both", output);
console.log(JSON.stringify({ output, nodes: overview.nodes.length, domains: overview.domains.length, methodSteps: method.walkthrough.steps.length }));
