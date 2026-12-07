# The Override Gap

VisPaper 的默认真实论文示例。

- 原论文：*The Override Gap: A Magnitude Account of Knowledge Conflict Failure in Hypernetwork-Based Instant LLM Adaptation*。
- 作者：Shuaizhi Cheng、Xiang Shi、Zhiwei Zhang、Mingwei Li。
- 固定版本：[arXiv:2604.23750v3](https://arxiv.org/abs/2604.23750v3)，2026-11-22。
- 原始 PDF：[2604.23750v3.pdf](../2604.23750v3.pdf)。
- 原文许可：[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)。

本示例将原论文改编为中文讲解，重新编排叙事并绘制解释性图表；原页图像、引用与实验数据保留出处。本目录中的讲解改编内容同样按 CC BY-NC-SA 4.0 提供。

`report.json` 是经过引文、结构、数值与模型审查的讲解快照，`review.json` 保存审查结果。`npm run demo` 会核对 PDF 的 SHA-256、重新提取原页图像并渲染快照，不调用模型、不下载新文件。重新生成模型版本请运行 `npm run example:generate`；生成结果保存在 `output/override-gap`，不会覆盖这里的已核对快照。

阅读顺序是：文档怎样生成 LoRA → 为什么新信息可能压不过旧知识 → SLB 如何选层放大 → CA 如何选择弱／强路径 → 实验中改善了什么 → 等更新幅度对照与适用条件。
