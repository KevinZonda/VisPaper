# 实现边界与后续扩展

## 连接配置与阶段绑定

`config.ts` 把默认值、用户配置和项目配置合并为 version 1。`providers` 是命名连接表，每个连接指定 backend、command、可选 model 和 timeoutMs；`pipeline` 将 excerpts、analysis、narrative 和可选 review 绑定到连接名称。一个 backend 可以有多个命名连接，缓存身份包含名称、backend 和有效参数。

旧的 `defaultProvider` 与 `stages.writer/reviewer` 在读取时转换成阶段绑定；同一文件的 `pipeline` 字段随后覆盖旧字段。`review: null` 显式关闭审查。CLI 的通用 provider 先覆盖三个生成阶段，单阶段参数再覆盖对应绑定。生成阶段的 model 覆盖不改变 reviewer 的模型；timeout 覆盖适用于所有调用。

连接名称与 backend 分开：`CliProvider` 用 backend 选择参数和输出协议，用连接名称记录日志与缓存身份。摘录可以单独配置 provider；未传入时，程序调用仍沿用主分析 provider。

## 数据流

```text
本地 PDF / Markdown / TXT
    ↓ 本地提取，保留页码和原页图像
PaperSource
    ↓ 超过单次预算时，逐块抽取并核查连续原文
Analysis：Evidence[] + Claim[]
    ↓ 依据读者水平编排六段讲解
Narrative：Section[] + Visual
    ↓ 引文、引用、数字校验；可选独立模型审查
Report
    ↓ 完整结构与引用校验 + 原页图片内嵌
便携 JSON → 静态 Viewer（选择文件 / 拖入）
    ↓ 共享页面渲染器 + 可信前端交互
可离线 HTML
```

`src/report-html.ts` 是可在浏览器和 Node 中使用的固定页面渲染器；`src/reader.ts` 装载流程、图表、证据弹窗和阅读进度，并返回清理函数。切换报告时会移除事件监听、观察器和 Vega View，避免旧报告影响新报告。`src/render.ts` 保留 Node 文件读取、打包和离线 HTML 写出。

`src/report.ts` 在导入和导出边界校验完整的 v1/v2 Report，再复用生成阶段的证据与叙事检查。Viewer 只接受图片已内嵌的便携报告，图片类型限 JPEG、PNG 和 WebP；CLI 从报告目录读取图片，并检查真实路径，拒绝越界文件和符号链接。模型输出与导入 JSON 均不能提供执行代码。

`npm run build:viewer` 生成 `dist/viewer/`，只需要 Node 与开发依赖。阅读器、样式和可视化库打包到静态文件中，不依赖模型 CLI、Python、后端或 CDN。内置教学示例由本地固定数据生成；用户选择的报告通过 File API 读取，不会上传，也不会写入持久化浏览器存储。发布时只需上传该目录，`.github/workflows/viewer-pages.yml` 提供 GitHub Pages 工作流。

CLI 默认导出离线 HTML 和 `report.portable.json`。`--format json` 跳过 HTML 生成，`export` 将已有报告及其图片打包为便携 JSON；两者不改变模型与证据校验流程。可编辑的 `report.json` 继续使用相对图片路径。

`AIProvider` 只接收 prompt、JSON schema、取消信号，返回最终文本和耗时。流程只依赖这个接口。现有三个适配器是 subprocess 连接，不依赖 GUI、编辑器会话或另一个长期服务。

## 强制 SKILL 装载

`skills/required.json` 定义必须装载的本地文件与语言条件，`skills/POLICY.md` 规定它们在论文讲解中的适用范围。`src/skills.ts` 负责读取和校验清单、选择语言、读取完整内容；缺失或无效文件直接报错。`AGENTS.md` 同时要求项目开发助手读取相同清单。

`explainPaper()` 在提取论文前预检适用 SKILL；`structured()` 在读取缓存前再次装载，将全文与适用规则加入 prompt。因此分块摘录、分析、writer、reviewer 和一次修复请求均携带规则，三个 CLI 的行为一致。SKILL 内容随完整 prompt 参与缓存键计算，旧规则下生成的缓存不会误用。

上游文件和许可证按提交版本保存在项目中。运行时不联网更新，也不依赖各 CLI 是否发现用户全局 SKILL。反防御性写作的优势叙事服从证据、比较条件、局限说明和审查职责；模型仍须返回受约束的 JSON，原文引语保持不变。

## 为什么先用 CLI

当前任务是阶段式生成，并不需要实时控制 agent 的工具执行。三者现有非交互 CLI 均可复用本机登录；其中两者有最终回答文件，避免把日志误认作结果。

ACP 可以统一 agent 会话，但仍需处理具体 agent 的能力差异、认证和权限回调。Codex 原生 app-server 与 ACP 也不是同一种协议。本版先保留连接层接口、超时、进程取消、诊断和结构校验，待有明确的会话需求再增加传输适配器。

未来 ACP provider 应负责初始化、会话创建、内容事件合并、权限拒绝/转交、取消和关闭。它应复用当前的校验与缓存规则；不要把 ACP 的会话对象传播进讲解或渲染层。

## 当前可视化约束

新生成的 Report 为 version 2，`source.version` 和连接配置版本仍为1。叙事继续固定为六节；每节通过 `blocks` 交错组织带 claimIds 的 `paragraph` 和多个可视化块，最多12块，至少包含一个文字块。v1 的 `paragraphs + visual` 通过 `src/content.ts` 适配到共享渲染器，导入与导出保留原版本和原字段。模型生成使用 v2 narrative schema，旧快照和人工整理脚本显式使用 legacy schema。

组件包括原有 flow、comparison、柱状 chart、equation、source，以及 table、plot 和 diagram。table 声明行标题、列ID、单位与全表比较条件，每行必须恰好覆盖各列；每个单元格带出处，数值和文本中的数字均需出现在所引原文中。plot 采用 line 或 scatter，提供逐点的 x、y、series、evidenceId、轴单位和比较条件；两坐标必须同时出现在该条引文中，每条折线至少有两个不同 x 值。表格、图表均不计算缺失数据、聚合运行或拟合曲线。

`src/charts.ts` 从受约束数据创建固定 Vega-Lite 规格。折线按系列内 x 值排序，使用直线连接观测，散点直接展示给定坐标；两者均提供逐点数据表和出处。坐标同处一条引文只证明数值出现，不能证明它们在语义上属于同一观测；可选 reviewer 会检查配对与条件，真实论文仍需核对。示意图与报告数据有独立的页面标识。

`src/diagram.ts` 负责节点连线图的确定性分层布局；宽度不足时转为纵向排列，较宽分支仍可在图内滚动。反馈环不会丢弃节点。图的节点与边均需提供列入组件证据集合的出处，节点可选择查看解释和引文，边关系有可展开的文本列表。模型不提供坐标、SVG 或执行代码。每个图形按节与内容块生成独立实例标识，切换报告时清理 Vega View、事件与观察器。

复杂误差区间、自由布局和数值模拟仍需专门的 schema、源数据约束与渲染组件。内置组件示例 `demo --components` 的额外坐标来自 `tests/fixtures/blocks-paper.md` 中明确标注的虚构材料，不用于扩大真实论文的结论。

保留原页图像是一个明确的降级路径：如果坐标、数字、公式或表格布局提取不清楚，直接展示原页并解释，而不是生成近似实验数据。

## 质量判断

结构通过意味着数据形状、引文位置和引用关系通过检查。语义是否成立、读者是否理解，需要额外判断。现有独立模型审查不会把含严重问题的报告标为完成；真实论文验收还应检查读者能否复述问题、方法变化、实验条件和限制。

缓存保存通过校验的中间结果。单次失败不会导出新 HTML；运行状态写入 `run.json`。输出目录可能保留上一次成功的 HTML，是否完成当前运行以 `run.json` 为准。
