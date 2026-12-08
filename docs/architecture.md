# 实现边界与后续扩展

## 模块分层

项目使用 TypeScript；网页与共享阅读器使用 React，Vite 构建网页。Node.js 运行 CLI、本机 HTTP 服务和 Agent Loop，PDF 提取保留 Python / PyMuPDF。

| 目录 | 职责 | 主要入口 |
| --- | --- | --- |
| `src/core/` | Report schema、证据与数值校验、共享协议和用量数据 | `index.ts` |
| `src/ingest/` | 输入下载、PDF 提取、背景来源与图片打包 | `input.ts`、`source.ts` |
| `src/agent/` | Provider、Pi 循环、结构化生成、审查与修正 | `generate.ts`、`index.ts` |
| `src/application/` | 组合生成、预览与正式导出 | `explain.ts` |
| `src/local/` | 本机桥接、工作区发现、书架、任务队列与服务 | `index.ts` |
| `src/cli/` | 参数、配置上下文、命令分发与终端进度 | `main.ts`、`commands/` |
| `src/reader/` | 共享 React 阅读器、公式、图表和交互适配 | `index.ts`、`components/` |
| `src/web/` | 网页应用入口、导入、书架、连接与队列界面 | `main.ts`、`components/` |
| `src/export/` | Node 端预渲染、独立 HTML 和已验证产物发布 | `index.ts` |
| `src/runtime/` | 进程、原子 JSON 写入和安装包资源定位 | `process.ts`、`files.ts`、`paths.ts` |
| `src/fixtures/` | 固定教学材料、组件示例和论文示例 | `demo.ts`、`components-demo.ts` |
| `src/evaluation/` | 固定语料、独立质量审查、浏览器检查、运行指标与基线比较 | `runner.ts`、`corpus.ts` |

`core` 只依赖自身与 Zod，供浏览器和 Node 共用；`reader` 与 `web` 不导入 Node 模块。`agent` 依赖 `core`、`ingest`、`runtime`，通过 `generateReport()` 产出已验证的 Report，不加载 React、KaTeX、Vega 或 HTML 导出器。各层内部直接导入具体模块，`index.ts` 为调用方提供较小的公共入口。

`application/explain.ts` 注入预览和发布适配器，保留 CLI 与网页原有的完整流程。未注入适配器时，`generateReport()` 只保存 `report.json` 与中间文件；不会生成便携 JSON 或 HTML，也不会向模型提供 `render_preview`。注入 `onAccepted(report, context)` 后，适配器负责保存所需产物；适配器失败会令本次运行失败，取消和运行预算仍然生效。

`export/publish.ts` 在临时目录准备产物，检查运行状态后逐个替换正式文件；这不是跨多个文件的文件系统事务，消费者仍需结合 `run.json` 判断本次运行状态。

`src/cli.ts`、`src/client.ts`、`src/viewer.ts` 保留稳定构建入口。构建先清理 `dist/`，再生成分层模块及 `scripts/compat-entries.json` 中的旧 JavaScript 入口，因此现有 `dist/pipeline.js`、`dist/render.js` 和 `dist/bridge.js` 调用可继续使用。新代码使用分层入口。

`tests/architecture.test.ts` 检查运行时依赖方向、浏览器边界及生成引擎的依赖图；`tests/generation.test.ts` 覆盖独立生成、缓存、预览注入、导出失败与发布前取消。新增模块时同步维护边界检查。

`evaluation` 从应用层运行真实生成，或复查固定快照与已有产物；它不进入生成引擎的依赖图。评测清单、输入文件和报告分别保存哈希，结构检查、独立语义判断、浏览器自动检查及人工阅读判断独立记录。运行指标只读取指定 runId，judge 用量与原生成用量分开；没有记录的指标保持未知。具体命令和解释边界见 [质量评测](evaluation.md)。

## 连接配置与阶段绑定

`src/agent/config.ts` 把默认值、用户配置和项目配置合并为 version 1。`providers` 是命名连接表，每个连接指定 backend、command、可选 model 和 timeoutMs；`pipeline` 将 excerpts、analysis、narrative 和可选 review 绑定到连接名称。一个 backend 可以有多个命名连接，缓存身份包含名称、backend 和有效参数。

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

前端采用 Vite + React + TypeScript。`src/web/components/app-shell.tsx` 管理应用入口、导入状态及阅读器挂载边界；书架、队列、连接面板、知识抽屉、原文证据和方法讲解分别为独立 React 组件。桥接协议、Report 数据和引文校验与 UI 层分开，连接状态通过 SSR 安全的外部 store 驱动组件；token 数独立于进度和日志显示。

`src/reader/components/report.tsx` 是网页与离线 HTML 共用的报告组件，`src/reader/components/visual.tsx` 渲染图表容器、表格、公式、流程和示意图。`src/export/report-html.ts` 只供 Node 侧预渲染及安全 JSON 输出，浏览器直接挂载组件，不引入服务端渲染器。`src/reader/components/reader-root.tsx` 同步提交报告后，才在 React 生命周期之外挂载独立抽屉和图表适配器，清理时先销毁适配器再卸载父根。

`src/reader/runtime.ts` 保留 Vega、自建 SVG、旧流程和阅读进度的隔离适配。Vega 在独立容器绘制，仅提交最新完成的结果；切换报告会移除监听、观察器和待完成的 View。知识卡与证据弹窗各自拥有空 dialog 内部的 React 根，方法步骤由 React 状态处理，旧 HTML 的方法适配器仍可使用。论文原文只按文本显示，叙述中的数学继续经过受信任的转义与 KaTeX 格式化。

`src/export/html.ts` 在 `#offline-reader-root` 中预渲染报告，再内嵌独立 IIFE、便携数据、样式与页面图片。`src/client.ts` 验证报告后挂载相同 React 组件，无需 Vite 开发服务器或线上资源；旧文件没有专属挂载容器时仍使用兼容适配。Vite 只负责网页开发与生产构建，输出继续为 CLI 预期的 `index.html`、`viewer.js`、`styles.css` 和 `demo.json`。开发服务器按需缓存虚构教学示例，不读取用户论文或调用模型。

`src/core/report.ts` 在导入和导出边界校验完整的 v1/v2 Report，再复用生成阶段的证据与叙事检查。Viewer 只接受图片已内嵌的便携报告，图片类型限 JPEG、PNG 和 WebP；CLI 从报告目录读取图片，并检查真实路径，拒绝越界文件和符号链接。模型输出与导入 JSON 均不能提供执行代码。

`npm run build:viewer` 生成 `dist/viewer/`，只需要 Node 与开发依赖。阅读器、样式和可视化库打包到静态文件中，不依赖模型 CLI、Python、后端或 CDN。内置教学示例由本地固定数据生成；用户选择的报告通过 File API 读取，未连接 Agent 时只保留在内存，连接后保存到本地书架，不写入持久化浏览器存储。发布时只需上传该目录，`.github/workflows/viewer-pages.yml` 提供 GitHub Pages 工作流。

CLI 默认导出离线 HTML 和 `report.portable.json`。`--format json` 跳过 HTML 生成，`export` 将已有报告及其图片打包为便携 JSON；两者不改变模型与证据校验流程。可编辑的 `report.json` 继续使用相对图片路径。

`AIProvider` 接收 prompt、JSON schema、取消信号，以及可选论文工具和共享预算。三个 CLI 适配器仍为 subprocess 连接；`PiProvider` 使用固定版本的 `pi-agent-core` 与 `pi-ai`，在当前进程运行模型与工具循环。CLI 和网页桥接通过 `provider-factory.ts` 创建命名连接。

Codex 的 [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs) 要求每层对象的全部属性都在 `required` 中。`structured-output.ts` 在传输时递归转换：对象关闭额外属性，`oneOf` 转为 `anyOf`，可选字段使用必填的可空字段表示；原始 schema 保持不变。返回值按原始 schema 恢复可选字段，真正允许的 `null` 和不合法的必填值保留，交给本地 Zod 与证据校验处理。Pi 在发送的工具声明中应用同样转换，在 SDK 校验工具参数前恢复字段；普通 JSON 完成也走相同恢复逻辑。传输适配版本计入连接缓存键。

## 嵌入式循环

配置保留 version 1：旧连接默认 `runtime: "cli"`，Pi 连接声明 `runtime: "pi"`、provider、model 和可选 apiKeyEnv / apiKeyFile。凭证源二选一，文件只读取单个 key，不进入 prompt、缓存身份或报告。更换 runtime 会清除旧执行器和模型参数。自定义 baseUrl 需声明 api；远程地址需显式凭证源，不把其他服务的凭证隐式转发给自定义地址。

`AgentRun` 为整个 paper run 共享模型步数、已报告 token、工具调用和总时限。Pi 在每次模型请求前申请步骤，消息完成后累计用量；CLI 的一次完成计一个步骤，未报告 token 记为 unmetered。输出额度取模型上限、maxOutputTokens 和剩余预算中的最小值。输入用量在返回后才能计入，达到阈值会拒绝接受结果，不能保证最后一次请求绝不超支。

桥接把 Pipeline 与背景补充的 onUsage 回调传入 TaskQueue，累计快照通过 BridgeJob.piUsage 独立于日志持久化并返回前端。一次执行内以最新快照覆盖，重试以此前用量为基线相加；缓存比例按已报告缓存字段的输入加权。usage-html.ts 为任务列表、提交状态及概念面板渲染同一格式，轮询同时更新状态与用量，结束后保留最终值。旧队列允许缺少字段，缺失指标显示未知，不从截断日志或估算 token 推导精确值。

`paper-tools.ts` 暴露论文搜索、分页读取、证据查询、候选验证和受控预览。参数经过 JSON schema 和 Zod 校验；文件图片仅可读取输出目录中的已提取 JPEG，并核对真实路径；复审也支持报告中已内嵌的 JPEG/PNG/WebP，图片工具限制 4 MiB。搜索复用原文索引，忽略空白、排版引号和行末断词，返回原文偏移与连续文本。摘录阶段仅提供候选验证，初始叙事仅提供验证和预览，避免跨阶段引入未入账的测量；分析、审查、修正可检索原文。没有 shell、任意文件访问、浏览器或委派工具。

Pi 根据模型 contextWindow 计算原文字节预算，预留提示、工具和输出空间；在项目 400 KiB 上限内，能容纳的论文直接进入分析，超出才逐块摘录。submit_result 先执行应用的 schema、grounding 和语义约束检查，失败作为工具结果反馈到原会话；普通 JSON 结果也必须通过相同检查，不能用自然结束绕过验证。外层 structured() 仍独立复验。到最后一轮时，在 prepareNextTurnWithContext 中收敛工具，并让 Pi 的声明变更进入模型上下文。每次 complete() 创建新 Pi Agent，review 不继承 writer 的会话。

`review.ts` 要求审查模型明确分类问题，以 `factual-gate-v1` 派生发布决定。事实、依据、数值、比较条件（factual/evidence/numeric/comparison）的 error 阻断；清晰度和展示建议（clarity/presentation）进入 warning，并记录 modelSeverity。原始 review 不改写，不根据消息关键词推断类别；旧的无分类 error 保持阻断。错误的科学含义、数值或比较条件不得用建议类别绕过。能容纳时，审查提示同时提供原文与候选；Pi 也可查阅原页。

`agent.mode=auto` 在选用 Pi 连接时启用有限修正，纯 CLI 默认保持阶段模式。阻断问题触发 `revision.ts` 的补丁协议：追加 evidence、替换已有 claim、替换已有 section，以及可选的 replaceSummary（title/dek/takeaways 整组替换）；已有证据不可覆盖。证据账本上限 100 条，每个补丁最多追加 12 条。新增引文先定位回原文，再对完整 analysis/narrative 校验。未涉及的内容保持原数据，章节顺序不变。新的独立 review 接受候选后才能发布；warning 保留在报告中。超出修正次数仍有阻断问题会失败。

`recheck.ts` 为 `vispaper review` 读取完整报告或失败运行的三份中间数据，经完整解析与证据验证、v1→v2 归一化、受限图片内嵌后传入 pipeline.resumeCandidate。该路径跳过提取、摘录、分析和初次叙事，要求 reviewer，复用审查、修正与发布流程。`review.json` 保留原模型结果，`review.gate.json` 记录应用判断；每轮另存 `.reviews/<runId>/`。原地复审前备份旧运行、审查、报告和 `.loop/`，不会覆盖原始判断而不留记录。

阶段缓存包含 prompt、连接参数和工具声明；schema 随 prompt 进入缓存键，命中后仍验证内容。`.loop/` 保存候选、review 和补丁，`agent-events.jsonl` 按 runId 追加事件，`run.json` 保存最终状态与预算。最终文件先在 `.pending-<runId>/` 渲染，确认运行仍有效后移入输出目录；旧报告仍需按 run.json 判断是否属于本次成功运行。

草稿预览通过私有调用显式允许 `verification.passed: false`，HTML 有醒目标识；普通导入、导出和 Viewer 仍拒绝未通过检查的报告。可渲染性不等于语义或视觉质量通过，预览工具不做截图审查。

## 强制 SKILL 装载

`skills/required.json` 定义必须装载的本地文件与语言条件，`skills/POLICY.md` 规定它们在论文讲解中的适用范围。`src/agent/skills.ts` 负责读取和校验清单、选择语言、读取完整内容；缺失或无效文件直接报错。`AGENTS.md` 同时要求项目开发助手读取相同清单。

`generateReport()` 在提取论文前预检适用 SKILL；`structured()` 在读取缓存前再次装载，将全文与适用规则加入 prompt。因此分块摘录、分析、writer、reviewer 和一次修复请求均携带规则，三个 CLI 的行为一致。SKILL 内容随完整 prompt 参与缓存键计算，旧规则下生成的缓存不会误用。

上游文件和许可证按提交版本保存在项目中。运行时不联网更新，也不依赖各 CLI 是否发现用户全局 SKILL。反防御性写作的优势叙事服从证据、比较条件、局限说明和审查职责；模型仍须返回受约束的 JSON，原文引语保持不变。

## 为什么先用 CLI

当前任务是阶段式生成，并不需要实时控制 agent 的工具执行。三者现有非交互 CLI 均可复用本机登录；其中两者有最终回答文件，避免把日志误认作结果。

ACP 可以统一外部 agent 会话，但仍需处理能力差异、认证和权限回调；Codex app-server 也不是 ACP。现有 CLI 连接保留超时、取消、诊断和结构校验，嵌入式 Pi 在程序内提供工具循环。需要外部会话互操作时，再增加 ACP 传输适配器。

未来 ACP provider 应负责初始化、会话创建、内容事件合并、权限拒绝/转交、取消和关闭。它应复用当前的校验与缓存规则；不要把 ACP 的会话对象传播进讲解或渲染层。

## 当前可视化约束

新生成的 Report 为 version 2，`source.version` 和连接配置版本仍为1。叙事继续固定为六节；每节通过 `blocks` 交错组织带 claimIds 的 `paragraph` 和多个可视化块，最多12块，至少包含一个文字块。v1 的 `paragraphs + visual` 通过 `src/core/content.ts` 适配到共享渲染器，导入与导出保留原版本和原字段。模型生成使用 v2 narrative schema，旧快照和人工整理脚本显式使用 legacy schema。

组件包括原有 flow、comparison、柱状 chart、equation、source，以及 table、plot 和 diagram。table 声明行标题、列ID、单位与全表比较条件，每行必须恰好覆盖各列；每个单元格带出处，数值和文本中的数字均需出现在所引原文中。plot 采用 line 或 scatter，提供逐点的 x、y、series、evidenceId、轴单位和比较条件；两坐标必须同时出现在该条引文中，每条折线至少有两个不同 x 值。表格、图表均不计算缺失数据、聚合运行或拟合曲线。

`src/reader/charts.ts` 从受约束数据创建固定 Vega-Lite 规格。折线按系列内 x 值排序，使用直线连接观测，散点直接展示给定坐标；两者均提供逐点数据表和出处。坐标同处一条引文只证明数值出现，不能证明它们在语义上属于同一观测；可选 reviewer 会检查配对与条件，真实论文仍需核对。示意图与报告数据有独立的页面标识。

`src/reader/diagram.ts` 负责节点连线图的确定性分层布局；宽度不足时转为纵向排列，较宽分支仍可在图内滚动。反馈环不会丢弃节点。图的节点与边均需提供列入组件证据集合的出处，节点可选择查看解释和引文，边关系有可展开的文本列表。模型不提供坐标、SVG 或执行代码。每个图形按节与内容块生成独立实例标识，切换报告时清理 Vega View、事件与观察器。

复杂误差区间、自由布局和数值模拟仍需专门的 schema、源数据约束与渲染组件。内置组件示例 `demo --components` 的额外坐标来自 `tests/fixtures/blocks-paper.md` 中明确标注的虚构材料，不用于扩大真实论文的结论。

保留原页图像是一个明确的降级路径：如果坐标、数字、公式或表格布局提取不清楚，直接展示原页并解释，而不是生成近似实验数据。

## 背景知识与延伸阅读

`analysis.concepts` 是可选的概念计划，每项记录术语、别名、本文 evidenceIds，以及可选的参考文献完整标题、页码与连续引文。引用必须能定位回当前论文，标题必须出现在所引片段中；同名缩写不能按模型记忆直接展开。计划上限 6 项，原论文补读上限 4 篇。

`background-source.ts` 通过受控的 arXiv 元数据请求按完整标题核对唯一条目，保存明确版本 URL，再复用 PDF 下载与提取流程。请求串行并至少间隔三秒，元数据有大小和时限约束；补读失败显式进入警告。来源缓存以参考文献内容为键，保留下载文件的 SHA-256；未匹配的出版商论文暂不自动定位。模型本身仍没有联网搜索、任意下载或委派工具。

在主叙事审查后，独立的 `background` 阶段读取计划、当前论文证据与已取得的原论文，生成简述、机制解释、与本文的关系以及逐项出处。Pi 可用 `read_background_page` 分页读取这些已取得的论文。确定性校验检查概念身份、别名歧义、引用关系和连续原文匹配；生成时恢复原文排版。外部来源使用 b1 等独立标识，本文仍使用原 evidence 账本。`background-review` 使用独立会话审查科学含义和关系；不合格卡片被排除，判断与原因保存在报告警告、原始审查和 `.reviews/<runId>/` 中。

Report v2 的可选 `background` 包含概念卡片和实际引用过的原论文页面文本，不嵌入外部页面图片。原六段结构与 v1 导入保持兼容。`background-html.ts` 和 `concept-reader.ts` 提供概念列表、正文术语标记、键盘可操作的侧栏/移动端底部对话框，以及出处展开。匹配不改写数据，也不进入公式、代码、引文或已有交互控件。

前置知识列表也使用术语标记，未收录条目打开补充面板。`POST /v1/prerequisites` 只接受已入库的 `libraryId` 与 0–7 的 `index`；读取书架快照中的原始条目，不接受浏览器指定提示词、路径或下载地址。任务负载持久化选中的书与条目，去重键包含操作版本及连接配置；沿用任务队列、鉴权、取消与 provider 并发限制。

`enrich.ts` 为一条背景依次规划、核对参考文献、生成和独立审查。所有模型阶段使用必需 skills、同一个 AgentRun 与 Pi 统计。引用必须来自当前论文的连续原文，外部定位沿用严格标题匹配的 arXiv 解析。卡片引文和本文关系单独校验；阻断项在 maxRevisions 和共享预算内修正，逐次原始判断保存在 `.reviews/<runId>/`，未阻断建议写入卡片 reviewNotes。通过后，`prerequisites.ts` 合并唯一 prerequisiteIndex，重排外部 source ID，并校验合并结果。总量上限为初始 6 张加按需 8 张卡片、6 篇外部论文。

`LocalLibrary.enrich` 持锁读取最新快照再合并，避免并发任务覆盖各自卡片；同一书籍 ID、阅读记录与完成状态保留，重新导入原报告也不会覆盖已补充的内容。Viewer 只增加卡片和术语标记，关闭面板时恢复锚点与焦点；下载数据、父报告快照同步更新，原论文往返使用原书籍 ID。离线文件能查看已有卡片，只有连接可生成的 Agent 才可补充。

只有明确点击原论文解读按钮，Viewer 才经现有桥接提交任务。`readingContext` 记录父论文标题、SHA-256 和进入的概念。桥接通过持久化队列复用相同论文版本、读者与连接配置的已完成结果，同时兼容旧输出目录中的 `.library/` 缓存。完成任务不会切走当前论文，再次点击才打开结果。Viewer 内存中保存最近三层父报告与阅读位置，切换报告仍清理图表、观察器与事件。静态和离线阅读不依赖桥接；生成任务需要本机服务。

## 本地书架与持久化调度

`library.ts` 在状态目录保存 `library.json` 元数据与 `reports/<id>.json` 便携快照。身份由原文、生成时间、连接、读者、分析与叙事等数据决定；同一论文的不同读者版本保留为不同条目。进入某篇前作的父阅读上下文不参与快照身份。搜索只读标题、作者和概念等本地元数据；目录导入必须通过 CLI 明确指定，不遍历目录符号链接。原输出目录移动后，书架仍可读取完整快照。

`reading-position.ts` 用稳定章节 ID、内容块序号及视口偏移记录阅读位置，结构缺失时用整体进度降级。`viewer.ts` 在滚动停顿、切换报告和页面退出时保存；展开书架期间暂停记录，避免书架滚动覆盖论文位置。手动已读状态与滚动进度分开。静态文件独立阅读不记录本地历史。

`task-queue.ts` 保存任务输入、有效连接配置、读者设置、输出路径、状态、有限日志和书架 ID。默认 2 个任务并行，上限可配置为 1–8；最多 100 个排队或运行中的任务。状态包括 queued、running、complete、failed、cancelled、interrupted。每个任务有独立 AbortController，取消不会影响其他任务。暂停只阻止新任务启动。停止或异常退出后，原 running 任务标记为 interrupted，待用户重试；queued 任务保留。重试复用原输出目录中的阶段缓存，不自动重试模型失败。

`local-state.ts` 提供原子 JSON 替换与进程锁。生成 Agent 独占队列调度锁，已退出的锁持有者可恢复；只读连接重新读取队列文件。书架修改使用短锁，支持 CLI 与 Agent 同时加入报告。持久化失败暂停启动新任务，并向网页显示错误。任务先保存到磁盘再启动，完成后先注册通过验证的便携报告，才标记完成。快照与队列文件使用 0600 权限。

`provider-limiter.ts` 在多个论文任务间按连接名称共享模型调用额度；`queue.providerConcurrency` 单独限制指定连接，否则随总并行数调整。入队时固定配置，后续编辑配置文件不会改变已有任务；凭证在实际调用时从指定环境变量或文件读取。公共任务响应不包含内部路径、执行命令或完整配置。

`bridge.ts` 通过协议 2 暴露 library、reading、queue 与 jobs API，延续逐次启动令牌、loopback Host 和 Viewer Origin 检查。`viewer-workspace.ts` 显示书架、最近阅读、队列和逐项操作；`viewer-bridge.ts` 支持多链接或多 PDF 入队并轮询状态。完成任务只更新书架，不自动导航。线上 Viewer 的兼容标记不匹配时，CLI 使用包内页面。状态目录默认为 XDG_DATA_HOME/vispaper 或 ~/.local/share/vispaper，可用 VISPAPER_STATE_DIR / --state-dir 替换。

`vispaper web` 是本地工作区入口，复用同一生成 Agent 与浏览器配对流程，默认直接打开包内 Viewer 并进入书架，跳过线上可用性检查。`--no-open` 保留服务、只打印链接，`--viewer` 可显式选择其他部署。`bridge` 保留默认连接线上 Viewer 的行为；`view` 保留只读模式。

持有队列锁的生成服务在状态目录写入 mode 0600 的 bridge.json，保存与该锁 owner 绑定的本机配对信息及配置摘要。web.ts 在重复启动遇到 WorkspaceInUseError 时，通过 bridge-discovery.ts 检查锁 owner、loopback 地址及带令牌的会话探测，再打开现有实例；并发首次启动可等待配对信息发布。复用不会关闭原服务，也不再持有第二份队列锁；不同配置、显式端口、输出目录或 Viewer 来源不静默替换。报告导入、目录导入和显式并发调整仍可应用于现有服务。服务退出时先在持锁期间清理自己的配对信息，再释放队列锁，避免删除后续实例的信息；旧锁或旧配对文件不能用于连接其他进程。

本地 `/viewer/connection.json` 仅接受 Host 匹配、Sec-Fetch-Site 为 same-origin、Sec-Fetch-Dest 为 empty 且 Origin 不冲突的 GET fetch，返回当前进程的连接信息，响应禁止缓存并限制为同源资源。跨站、同站不同源、页面导航和缺少 Fetch Metadata 的请求均被拒绝；业务 API 的鉴权保持不变。Viewer 在没有配对 fragment 时从该接口恢复本机连接，不保存浏览器凭证。`viewer-location.ts` 在 URL 查询参数中记录当前书架 ID 或工作区标签；刷新后重新读取便携快照并恢复阅读位置，不重新创建任务。章节 hash 变化只作阅读导航，不触发重新连接。

## 00 作者与知识脉络

`overview-schema.ts` 定义独立于六段叙事的作者与概念关系数据，保存在 `analysis.overview`。持久化 analysis schema 保持该字段可选，以兼容旧报告；新生成使用 `analysisGenerationSchema` 强制要求它。长论文分析除摘录外，额外获得有页码和字节上限的首页与参考文献开头，避免摘录流程丢掉作者和概念出处。作者与机构必须附当前论文的连续引文，发表年份和版本年份分开标记；不明确的元数据省略。

图的节点最多 12 个，有且仅有一个 focus；边最多 20 条，方向为前作／基础概念到采用或讨论它的工作。used_by、extended_by、compared_with、unified_by、basis_for 区分采用、扩展、比较、统一与思想／理论基础。每个节点和边引用当前论文 evidence，conceptId 只能绑定当前概念计划中的术语或别名。`overview.ts` 校验作者与年份出处、唯一 ID、端点、连通性和证据引用，语义关系由主 reviewer 检查。主审查允许 sectionId overview，修正协议的 replaceOverview 只替换导读数据，仍需完整校验与独立复审。

可选 domains 保存领域 ID、描述、归类依据与 parentId；节点的 domainIds 支持多重归属。父领域需存在且不能循环，归属与领域证据逐项验证。`lineage-layout.ts` 计算最短关系距离，独立于边的 context（method / related_work / preliminaries）；默认一跳，按需展开背景。领域布局把共享工作放在交汇处，领域包围区分段扩展，避免把无关节点中心圈入该领域。没有领域信息的旧报告继续用原分层布局。生成只允许已经在当前原文中核实的路径，不自动递归搜索被引论文。

`method-schema.ts` 为 v2 方法节定义可选 walkthrough，包含一个贯穿示例、术语和 3–7 个有 claimIds 的步骤。每步独立记录 input / action / output / why / example；lineageNodeIds 绑定已有研究图节点。`sectionClaimIds` 汇总这些新引用，校验拒绝重复步骤 ID、未知 claim、未知节点和非方法节的 walkthrough。主生成提示要求提供逐步路径，主 reviewer 同时核对过程、示例及其与技术内容的一致性；clarity 建议与事实错误仍分别处理。

`method-html.ts` 与 `method-reader.ts` 提供逐步／全部阅读、术语与技术细节展开，以及研究关系到具体步骤的跳转。完整原 blocks 保留在技术展开区。阅读位置捕获跳过不可见内容，并能记录 method-step ID；恢复时先显示对应步骤或展开祖先 details，再还原视口偏移。新字段可缺省，v1/v2 旧报告不自动迁移或补写，静态阅读仍不调用模型。

`overview-html.ts` 与 `overview-reader.ts` 为离线 HTML 和 Viewer 共用，复用确定性 diagram 布局、证据弹窗和背景概念卡片。节点、SVG 连线和关系列表支持鼠标与键盘选择；移动端溢出限制在图内。阅读路线加入 00，滚动观察器包含前置信息区。没有概念卡片的节点仍可展示本文证据；已解析的原论文显示标题、作者、年份及原有阅读入口。作者和年份由参考文献定位后的 arXiv 元数据返回，旧来源缓存中允许缺失这些字段。图不执行递归文献扩展，静态阅读不调用模型。

## 质量判断

结构通过意味着数据形状、引文位置和引用关系通过检查。语义是否成立、读者是否理解，需要额外判断。现有独立模型审查不会把含严重问题的报告标为完成；真实论文验收还应检查读者能否复述问题、方法变化、实验条件和限制。

缓存保存通过校验的中间结果。单次失败不会导出新 HTML；运行状态写入 `run.json`。输出目录可能保留上一次成功的 HTML，是否完成当前运行以 `run.json` 为准。

## 运行事件、阅读任务和版本

`core/run-events.ts` 定义公开事件、恢复建议和阶段状态；`AgentRun` 仍保存完整私有 journal，同时向调用方传递只包含许可字段的事件。队列保存每个任务最近 400 条公开事件、检查点与错误类别，CLI 与网页共用这些数据。模型参数、原始提示和缓存路径不进入公开事件。任务详情地址使用 `?tab=queue&job=<uuid>`，刷新后重新读取同一任务。

`agent/structured.ts` 在成功验证后保存缓存与 `.checkpoints/<stage>.json`，记录缓存键、连接、完成时间和 runId。缓存命中仍执行 schema 和语义约束验证，并补建旧缓存缺失的检查点记录。`agent/retry.ts` 仅重试限流与网络失败的模型调用，最多两次退避，取消、步数和 token 预算仍然生效；不把验证和事实错误转成网络重试。`--from review` 读取保存的候选，继续使用既有审查与发布流程。

`core/teaching-plan.ts` 根据已验证的分析生成写作前计划。Report v2 的 `teachingPlan` 可缺省，导入时校验顺序、主张和证据引用。writer 接收计划，最终报告根据修正后的分析更新计划。该步骤本身不产生新的事实或实验数据。

阅读辅助只接受书架 ID、章节 ID、可选内容块序号、固定动作和长度受限的读者要求。服务端从书架快照读取实际材料，浏览器不能指定文件、下载地址、schema 或工具。`agent/assist.ts` 分别执行回答或单节替换、整体验证、独立事实审查及有限修正，复用 AgentRun、用量统计、阶段缓存和受控论文工具。成功后保存 `assistance.json`；答案只通过已完成任务的专用接口返回，章节改写另存完整已验证报告。

书架按同篇 source SHA-256 列出生成版本，背景补充在原子替换前保存旧快照到 `versions/<bookId>/`。`core/report-diff.ts` 将 v1/v2 正文归一化后比较，涵盖章节、逐步示例、摘要、读者设置、背景和证据变化，避免仅因 schema 版本不同就把每节标成修改。比较不修改任何报告。

`reader/layout-audit.ts` 提供浏览器内显示检查；同一逻辑用于阅读器和桌面/手机验收。疑似原始 LaTeX 和过大的知识图作为提示保留，实际渲染错误单独标记。`inspect` 和可选生成后验收保存截图，退出码反映自动检查结果；正式报告的科学验证与这些显示检查分别记录。
