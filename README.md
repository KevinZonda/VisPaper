# VisPaper

把本地论文转成带原文出处的交互式讲解，可导出离线 HTML，或将便携 JSON 导入独立 Viewer。先讲背景和问题，再解释已有方法、本文方法、实验与适用边界。

项目使用 TypeScript。AI 可通过本机 `kimi`、`mcode`、`codex` CLI 调用，也可通过嵌入式 Pi 直接连接模型。PDF 文本与原页图像由本地 Python / PyMuPDF 提取。

## 快速开始

固定论文的结构、语义、浏览器与人工阅读评测见 [质量评测指南](docs/evaluation.md)。`vispaper eval` 默认离线复查；`--live` / `--judge` 才调用模型，`--browser` 保存桌面和移动端检查结果。

需要 Node.js 22.19+、Python 3，以及已登录的模型 CLI 或 Pi 模型连接。

```bash
npm install
python3 -m pip install pymupdf
npm run install:cli

# 检查安装；加 --smoke 会真实调用模型，可能消耗现有账号额度
vispaper doctor
vispaper doctor --smoke

# 打开本地工作区：书架、阅读历史、论文创建队列
vispaper web

# 无需模型，生成真实论文 The Override Gap 的已核对示例
vispaper demo
vispaper serve output/demo
```

访问终端显示的 `http://127.0.0.1:4173`，也可以直接打开 `output/demo/index.html`。HTML 内嵌可视化脚本、数据和 PDF 原页图像，不依赖 CDN。

安装后可以在任意目录运行 `vispaper`。输入、输出与 `.vispaper.json` 配置文件相对于调用时的目录；内置示例、写作 SKILL 和 PDF 工具则从安装目录加载。`vispaper --help` 查看参数，`vispaper --version` 查看版本。`doctor` 检查 Node、Python / PyMuPDF 和当前编排使用的连接，普通检查不调用模型。

用户配置可放在 `~/.config/vispaper/config.json`（设置了 `XDG_CONFIG_HOME` 时使用其下的 `vispaper/config.json`）。项目配置在其上按字段覆盖，适合保存与工作目录无关的 Python 和模型 CLI 路径，例如：

```json
{
  "python": "/absolute/path/to/python3",
  "providers": { "mcode": { "command": "/absolute/path/to/mcode" } }
}
```

也可单次传入 `--python /path/to/python3`，或设置 `VISPAPER_PYTHON`。优先级为命令参数、环境变量、配置文件、默认 `python3`。

也可以构建可单独安装的本地包：

```bash
mkdir -p output/packages
npm pack --pack-destination output/packages
npm install -g ./output/packages/vispaper-0.1.0.tgz
```

包内包含构建好的程序、前端资源、写作 SKILL、PDF 提取脚本和真实示例；运行时不需要 TypeScript、tsx 或 esbuild。`npm run install:cli` 适合开发时链接当前目录；本地 `.tgz` 安装会复制运行文件。Python / PyMuPDF 和所选模型 CLI 仍需在本机安装。

更新安装或重新构建后，需要重启正在运行的 `vispaper web` / `vispaper bridge` 才会加载新代码。在原服务终端按 Ctrl+C，再用原命令启动；直接再次运行 `vispaper web` 会复用现有后台进程。书架、阅读记录和任务保存在状态目录中，重启后仍可读取，失败任务可重试。

默认示例采用 [The Override Gap, arXiv:2604.23750v3](https://arxiv.org/abs/2604.23750v3)。仓库保存原始 PDF 和讲解快照；`npm run demo` 从快照生成 HTML，不调用模型。页面包含作者、版本、原文链接与许可信息。

重新调用本地 AI 生成这篇论文的讲解：

```bash
npm run example:generate
```

原有的虚构检索材料保留为测试样本，可用 `npm run demo:teaching` 查看。

新增组件示例使用明确标注的虚构教学材料，展示同一节中的文字、表格、折线、散点和可点击结构图，无需调用模型：

```bash
pnpm run vispaper demo --components --out output/components-demo
pnpm run vispaper serve output/components-demo
```

独立 Viewer 的“先读一份示例”也会打开这份组件示例；真实论文默认示例继续使用已有的 v1 快照。

## 00 作者与知识脉络

新生成的报告在阅读路线中增加 `00 作者与知识脉络`，正文继续为 01–06 六节。导读展示作者、能确认的机构与发表／版本年份，以及核心方法和前置概念的关系图。作者信息附原文出处；未提供的信息留空。

点击概念查看简述、出处论文和证据；已有背景卡片的概念可继续查看原理并解读原论文。点击连线或下方的关系按钮，查看具体机制和原文依据。关系分为采用、扩展、比较、统一和理论基础，方向为前置概念到采用或讨论它的方法。例如在线分支使用 PPO，应标为“采用”，不能仅因引用就标成“改进 PPO”。

研究图支持有出处的领域归属，领域圈可以重叠或嵌套，同一个方法可属于多个领域。点击领域高亮其成员；默认展示直接关联的一跳，展开后可沿前作追溯研究背景。跳数按图中的最短关系路径计算，与出处章节分开：本文在 Related Work 直接讨论的工作仍可是一跳。每条边标记方法、Related Work 或预备知识出处；两跳路径的每段都需要原文依据，不从参考文献名单推断继承关系。图最多 12 个节点、20 条边，未有依据的归类和路径省略。

方法节可提供逐步阅读视图：用同一个例子串起 3–7 步，每步分别说明输入、操作、输出和原因，并解释例子在这一步的变化。在线与离线等替代流程分开命名，术语可先展开阅读，公式、完整算法与理论条件保留在技术细节区。研究图中的方法入口能跳到绑定的步骤；连接本地 Agent 时，刷新会恢复已保存的方法步骤与位置。旧报告保持原样，不自动补写。

当前 GPO 的编辑示例可在不调用模型的情况下重建：

```bash
npm run build
node scripts/build-gpo-guide.mjs
vispaper library output/gpo-guide
vispaper web
```

示例以 `output/gpo-overview/report.json` 及其已保存原文为输入，整理三个领域、直接关联与两跳背景，并展开六步方法。新增内容保留逐项出处与编辑说明，未重新运行独立模型审查。

数据保存在 `analysis.overview`，随便携 JSON 和离线 HTML 一起导出。新分析必须返回该结构，原文不能支持关系时允许空图。作者引文、年份、节点、引用和连线端点接受校验；配置 reviewer 时还会审查关系含义与作者机构对应，修正循环可通过 `replaceOverview` 单独更正 00。参考论文的作者与年份来自定位后的 arXiv 元数据。旧文件继续可读，不自动生成缺失的图；有已保存署名的旧报告仍可展示作者。

## 背景知识与原论文解读

新生成的讲解会按读者背景选择最多 6 个前置概念。正文中的术语可以点击；卡片解释概念怎样工作、为什么本文会用到它，并分别展示当前论文的关系依据和补充原论文的引文。组件示例也带有两张依据虚构教学材料编写的卡片。

生成时最多补读 4 篇原论文。程序从当前论文的参考文献提取完整标题和原文引文，通过 [arXiv API](https://info.arxiv.org/help/api/user-manual.html) 核对标题并固定到返回的论文版本，然后下载 PDF。首版自动定位支持 arXiv；标题未唯一匹配、网络失败或无法取得正文时，记录警告，仅使用当前论文已有材料，材料不足的概念不生成卡片。额外读取和模型调用计入本次运行的总时限与模型预算；原论文缓存保存在 `.background/`。

卡片随便携 JSON 和单文件 HTML 打包，点击查看不调用模型，离线可读。已核对的原论文提供“打开原论文”和“解读原论文”入口：通过 `vispaper web` 打开本地工作区，点击后才加入创建队列；支持取消，完成后由读者选择何时打开。相同版本、读者设置和连接配置的已完成任务可跨会话复用，结果进入本地书架。打开子论文后，可返回上篇论文及原来的阅读位置；当前页面保留最近三层返回记录。

正文仍为六段。背景内容使用 v2 报告的可选 `background` 字段，补充来源有独立 ID、页码和引文，不加入当前论文的实验 evidence。配置 reviewer 时，卡片接受单独审查；有阻断问题的卡片不进入最终报告，原始判断保存到 `background.review.json`，排除原因保留在报告警告中。已有 v1/v2 文件继续可读，导入旧文件不会自动补生成背景知识。

“阅读前你需要知道”中的已收录术语可直接打开概念卡，不调用模型。每条背景还提供“补充解释”：连接可生成内容的本机 Agent 后，明确点击才提交任务。补充任务结合本文解释选中的整项背景，并尝试核对、取得本文引用的 arXiv 原论文；未取得原论文时仅依据本文，不使用无出处的搜索摘要补齐定义。

补充任务复用持久化队列、连接并发限制、取消、阶段缓存和 Pi 用量统计，需要配置 review provider。引文校验和独立审查通过后，卡片保存在同一本书中，保留阅读进度，也包含在下载的便携数据中；重新打开或重复点击复用已保存内容。旧 v1 文件在补充成功时升级为 v2。阻断问题按 `agent.maxRevisions` 修正并复审，预算耗尽或仍有事实错误时显示原因，原有论文仍可阅读；原始审查留在任务目录，未阻断的建议随卡片保留。最多补充 8 条前置知识，连同初始卡片总计最多 14 张、6 篇外部来源。继续解读原论文会保留父论文的位置与已补充的卡片。

## 独立 Viewer 与 GitHub Pages

Viewer 是纯静态页面，支持选择或拖入 JSON。未连接 Agent 时，讲解只在浏览器本地读取；连接后，打开的讲解会保存到本机书架。图表、公式、流程与原文证据复用离线 HTML 的渲染代码。页面内置一份明确标注的虚构教学示例，可先体验阅读流程。

前端使用 **Vite + React + TypeScript**。应用入口、书架、任务队列、连接和生成面板、知识抽屉、证据弹窗及逐步方法讲解由 React 组件管理；图表沿用 Vega/Vega-Lite，公式沿用 KaTeX。网页和离线导出共用报告组件，导出仍是内嵌样式、脚本、数据和原页图片的单文件 HTML。

```bash
# 开发服务器；默认打开 http://127.0.0.1:5173/viewer/
npm run dev

# 另一终端：把开发页面连接到本机 Agent，使用独立工作区
vispaper web --viewer http://127.0.0.1:5173/viewer/ --state-dir .vispaper/dev-workspace
```

开发服务器的示例按钮可直接使用虚构教学数据，不需要先构建或调用模型。生产构建保留 CLI 和静态托管所用的固定资源路径。

```bash
# 只构建静态 Viewer，不需要 Python、模型 CLI 或账号
npm ci
npm run build:viewer

# 在项目根目录预览
npm run vispaper -- serve dist/viewer
```

构建产物在 `dist/viewer/`，可以整体放到静态托管服务；路径均相对当前目录，可部署到 GitHub Pages 的 `/VisPaper/` 项目子路径。

本机生成讲解后，选择 `report.portable.json`：

```bash
# 默认同时生成 index.html 和 report.portable.json
vispaper explain paper.pdf --out output/my-paper

# 生成给 Viewer 使用的便携 JSON，跳过 HTML
vispaper explain paper.pdf --format json --out output/my-paper

# 已有 report.json 无需重新调用模型，直接内嵌原页图片
vispaper export output/my-paper/report.json
```

`report.json` 保留相对图片路径，便于编辑；`report.portable.json` 内嵌原页图片，可单独移动和分享。Viewer 也接受没有图片依赖的文本报告，以及旧版 HTML 的“下载讲解数据”文件。带有 `assets/` 图片路径的普通报告会提示先执行 `export`；单文件导入上限为 100 MiB。便携 JSON 包含讲解与原页内容，分享此文件也会分享这些内容。

`--format both|json|html` 控制生成文件，默认 `both`；`--json` 仍只控制终端结果格式。`demo` 和 `render` 同样支持 `--format`。`--format json` 不会删除输出目录里以前生成的 HTML，本次实际产物以终端结果为准；`explain` 也会在 `run.json` 中记录本次格式。

### 自动导入与网页调用本机 CLI

```bash
# 已有结果：打开 Viewer 并自动导入，不调用模型
vispaper view output/demo/report.json

# 新生成的结果：完成后打开并导入
vispaper explain https://arxiv.org/pdf/2604.23750 --open
vispaper demo --open

# 网页批量提交论文链接或 PDF，查询本地书架、阅读记录和创建队列
vispaper web

# 连接线上 Viewer，或自动回退到包内页面
vispaper bridge

# 使用包内 Viewer，适用于离线或线上页面尚未更新时
vispaper bridge --local
vispaper view output/demo/report.json --local
```

`vispaper web` 启动本地 Agent，并自动在浏览器打开包内工作区，直接进入书架；无需添加 `--local`，也不检查线上页面。支持 `--library`、`--state-dir`、`--concurrency` 和 `--port`；`--no-open` 只启动服务并打印链接。本地页面刷新会自动恢复连接，保留当前书架、最近阅读、任务队列或论文页面；论文恢复到已保存的阅读位置。直接打开本机 `/viewer/` 地址也可连接。

重复运行 `vispaper web` 会打开同一工作区正在运行的实例，不再因队列锁报错，也不会新建第二个任务调度器。重复打开的命令会返回，原服务继续运行；`--no-open` 此时只打印现有链接。带报告路径时可在现有服务中打开该报告。若显式指定的配置、端口或输出目录与现有实例冲突，会提示具体原因；更换配置前先在原终端按 Ctrl+C，或用另一个 `--state-dir` 启动独立工作区。升级前的旧实例不提供自动重连信息，需先关闭一次再启动。

`bridge`、`view` 和 `--open` 默认检查 `https://papervis.kevinzonda.com/` 是否已部署兼容的桥接版 Viewer；可用时打开线上页面，否则自动使用包内页面并提示。`--local` 直接使用相同代码构建的包内页面。所有模式均需保持终端运行，Ctrl+C 会断开桥接、停止正在执行的模型进程，并把这些任务记为“已中断”。`--viewer https://your-viewer.example/` 显式指定其他部署，也可用于 `web`；`--port 0` 自动分配端口（默认）。连接断开或刷新页面后，可重新打开终端链接，也可在页面中粘贴完整链接配对。

桥接只监听 `127.0.0.1`，每次启动生成随机令牌，链接中的令牌放在 fragment，连接后从地址栏清除。本地 Viewer 可通过仅允许同源 fetch 的接口恢复本次连接，令牌保留在内存中；当前论文和标签页通过 URL 中的书架 ID 与标签名恢复。业务 API 同时验证令牌、Host 和允许的 Viewer Origin；网页不能指定任意本地路径、可执行文件或配置。`view` 和 `--open` 创建只读连接，`web` 和 `bridge` 开放生成任务。不要转发带令牌的连接链接。

网页沿用启动桥接时的 `providers` / `pipeline` 配置，可填写读者背景、阅读时长和语言。上传 PDF 只发送到本机服务，模型请求仍会按配置发给所选连接的服务商。结果保存在 `output/bridge/<任务ID>/`（可用 `--out` 修改）。浏览器如果询问本地网络访问权限，需要允许后才能由线上页面连接本机；也可直接使用 `--local`。

### 本地书架、阅读记录与创建队列

连接 Agent 后，网页显示“我的论文”“最近阅读”和“任务队列”。书架可按论文标题、作者和核心概念搜索，不调用模型。CLI 生成、渲染或导出的报告，以及连接后在 Viewer 中打开的报告，会保存便携副本；移动原来的输出目录仍可阅读。阅读记录保存到章节和内容块的位置，支持继续阅读及手动标记已读。

```bash
# 加入已有结果，不调用模型；目录导入只遍历明确指定的目录
vispaper library output/my-paper
vispaper library output
vispaper library --json

# 启动时加入指定目录，默认同时运行两篇论文
vispaper web --library output --concurrency 2

# 为项目保存独立的书架与队列
vispaper web --state-dir .vispaper/workspace
```

可以一次粘贴多个链接（每行一个），或选择多个 PDF。默认并行 2 个论文任务，网页可调整为 1–8；队列最多接受 100 个尚未完成的任务。每篇论文有独立输出目录、进度和取消操作。可暂停启动新任务、把等待任务移到队首，以及重试失败、取消或中断的任务。重试沿用该任务的连接与读者设置，并复用通过校验的阶段缓存。相同输入、读者和配置的待处理任务会合并；已完成任务直接复用结果。任务完成后进入书架，当前阅读页面保持原位。

书架和队列默认保存在 `~/.local/share/vispaper/`；设置 `XDG_DATA_HOME` 时使用其下的 `vispaper/`。`--state-dir` 优先于 `VISPAPER_STATE_DIR`。排队任务和暂停状态会保存；重新启动同一状态目录的 `web` 或 `bridge` 后，等待任务继续排队，原先运行中的任务可手动重试。同一状态目录只允许一个生成 Agent；只读 `view` 可同时查询书架和记录阅读。关闭网页后 Agent 继续处理，退出 Agent 后不再运行。

配置中的 `queue.concurrency` 设置默认论文并行数；`queue.providerConcurrency` 可按连接名称限制同时进行的模型调用，未指定的连接跟随论文并行数。例如：

```json
{
  "queue": {
    "concurrency": 2,
    "providerConcurrency": { "writer": 1, "reviewer": 1 }
  }
}
```

本地状态包含完整讲解、阅读位置、任务输入与执行配置；不会上传到静态网站，也不写入持久化浏览器存储。直接打开导出的单文件 HTML 可离线阅读，阅读记录功能需使用连接 Agent 的 Viewer。

仓库提供 [Viewer Pages 工作流](.github/workflows/viewer-pages.yml)。在仓库 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**，推送到 `master` 或手动运行该工作流即可构建并发布 `dist/viewer/`。工作流不处理用户论文、不调用模型；发布目录包含阅读器与教学示例。配置步骤参见 [GitHub 官方文档](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)。

### Vercel 与 pnpm

仓库的 [vercel.json](vercel.json) 已配置静态 Viewer 构建。将仓库导入 Vercel，Root Directory 保持项目根目录，Framework Preset 使用 **Other**。配置使用以下命令与目录：

| 设置 | 值 |
| --- | --- |
| Install Command | `pnpm install --frozen-lockfile` |
| Build Command | `pnpm run build:viewer` |
| Output Directory | `dist/viewer` |

本地可以执行相同命令：

```bash
pnpm install --frozen-lockfile
pnpm run build:viewer

# 同时构建 CLI 和 Viewer
pnpm run build
```

`pnpm-lock.yaml` 从现有 npm 锁文件导入；`package.json` 声明 pnpm 9.9.0。npm 锁文件继续供现有 npm 和 GitHub Pages 流程使用，调整依赖时应同步两份锁文件。Vercel 的包管理器识别与版本选择见 [官方文档](https://vercel.com/docs/package-managers)。若需要 Vercel 严格使用声明的 pnpm 版本，可按 [Corepack 配置说明](https://vercel.com/docs/builds/configure-a-build#corepack) 添加项目环境变量 `ENABLE_EXPERIMENTAL_COREPACK=1`。

Vercel 只发布 `dist/viewer` 中的静态文件，无需模型 CLI、Python、API key 或服务端函数。论文生成仍在本机执行，生成的便携 JSON 在阅读器中本地导入。

## 嵌入式 Pi 循环

选用 `runtime: "pi"` 的连接时，模型调用、论文工具和事件流在 VisPaper 进程内运行，无需启动外部 coding agent。现有 CLI 连接继续可用。

[Pi 配置示例](vispaper.pi.example.json) 使用 `paperpi` 生成、`judgepi` 审查。先在环境中配置 `OPENAI_API_KEY`，也可改为其他 Pi provider、模型与凭证变量，然后运行：

```bash
# 检查模型配置和凭证变量，不调用模型
vispaper doctor --config ./vispaper.pi.example.json

vispaper explain https://arxiv.org/pdf/2604.23750 \
  --config ./vispaper.pi.example.json --open

# 网页生成沿用同一套连接与预算
vispaper web --config ./vispaper.pi.example.json
```

也可把 Pi 连接合并进现有配置，再用 `--provider paperpi --reviewer judgepi` 选择阶段连接。`apiKeyEnv` 保存变量名，不保存密钥；也可用 `apiKeyFile` 指向仓库之外的私有纯文本文件（例如 `~/.config/vispaper/keys/deepseek.key`，权限设为 `0600`）。两项只选一项，文件内容不得提交。未指定时使用 Pi provider 自身的认证，不读取其他 CLI 的登录凭证。API 与订阅连接的认证和计费由各 provider 决定。

各阶段按需提供 `search_paper`、`read_page`、`read_evidence`、`validate_candidate`、`render_preview` 和 `submit_result`。没有 shell、任意文件操作或委派工具。原页工具可返回提取的 JPEG，图像输入还取决于模型能力。预览使用现有渲染器，带草稿标识并保留 `verification.passed: false`；它检查可渲染性，不代表完成了截图或视觉质量审查。

Pi 按模型上下文容量预留工具、提示和输出空间；能容纳的论文直接提供完整原文，超出才分块摘录。摘录阶段只使用给定文本和候选校验，初始叙事只使用已核实的分析与证据；分析、审查和修正阶段可按需补读原页。论文搜索忽略排版换行、行末断词和排版引号，同时返回原始连续文本。`submit_result` 会立即核对候选，将具体错误反馈到同一会话；外层仍独立复验。每次 Pi 调用预留最后三次请求进行提交与纠错，仅保留提交工具，帮助模型在上限内完成。

审查的每条问题包含 category 和 severity。`factual`（事实）、`evidence`（引用与依据）、`numeric`（数值）、`comparison`（比较条件）中的 error 阻断导出；`clarity`（清晰度）、`presentation`（展示建议）作为 warning 保留，即使模型把它们标成 error。数值错误、无依据的结论、混用评分口径仍须按对应事实类别处理。程序不按问题文字中的关键词猜类别；缺少分类的旧 error 仍视为阻断。

有阻断问题时，writer 可替换相关主张或完整章节，也可通过 `replaceSummary` 同步修正标题、导语和要点，避免页首保留已纠正的错误结论。修正还可追加经原文核对的新证据，每次最多 12 条、完整账本最多 100 条；已有证据的 ID、页码和引文不可改写。补丁经过全量结构、引用和数字校验后，必须再次接受独立审查。仍有阻断问题或预算耗尽时，运行失败，不发布本次最终报告。缓存恢复会复用已验证的阶段和补丁。

只复审已有讲解或失败运行的候选，不重新提取论文、分析或生成叙事：

```bash
vispaper review output/my-paper --config ./vispaper.deepseek.example.json
vispaper review output/my-paper/report.json --out output/rechecked --open
```

目录输入读取 `source.json`、`analysis.json`、`narrative.json`，不会误用上次成功运行的旧报告。复审要求启用 reviewer；通过后沿用相同导出流程，真实错误可按配置进入修正循环。文件输入保留原报告的读者信息；目录输入优先使用 `run.json` 的 reader，旧运行缺失时才使用当前配置或读者参数。`--force` 可跳过复审缓存。

```json
{
  "agent": {
    "mode": "auto",
    "maxSteps": 32,
    "maxTokens": 160000,
    "maxDurationMs": 1200000,
    "maxRevisions": 2
  }
}
```

`auto` 在选用 Pi 连接时启用修正循环；纯 CLI 保持阶段模式。`staged` 表示审查有错即停止；`loop` 显式启用循环，也可用于 CLI 连接。`maxSteps` 覆盖整个运行，包含结构修复、工具后的继续请求和审查；每次 Pi complete 调用另限 12 次模型请求、64 次工具调用。

token 按 provider 返回的用量累计，达到阈值后停止接受结果；最后一次请求的输入用量可能让总数越过阈值。每次输出另受连接的 `maxOutputTokens` 限制。CLI 未提供的 token 记入 `unmeteredCalls`，无法用 token 预算精确限制。总时限由 `maxDurationMs` 控制。

Pi 运行会在终端底部更新一行用量，例如 `Pi | in 42.1k | out 3.8k | cache read 76.4% | calls 8`。统计使用现有模型请求返回的用量，每次请求结束后刷新。`in` 包含普通输入、缓存读取和缓存写入；`out` 沿用 SDK 的输出计数，其中已包含 reasoning token，不重复相加。`cache read` 按缓存读取 token / 总输入 token 加权计算，和应用的阶段文件缓存是两套统计。

Viewer 的用量显示为 `↑ 12,345 (c 68.2%) ↓ 789`，任务卡片中紧随时间、耗时和执行次数；最近提交任务和知识补充面板使用相同格式。每次模型请求结束后更新，不依赖日志文本。任务用量会随队列保存，失败、取消及重启后仍可查看；重试累加前次已消耗的用量，不重复计算同一次请求。缓存统计缺失时显示 `--`，部分覆盖标出 `n/m`，缺失请求的总量用 `≥` 标明下界。旧版 CLI 没有结构化用量字段，需更新并重启服务。

缓存字段未返回时显示 `--`，明确返回零时显示 `0.0%`；只有部分请求提供缓存明细时，比例按这些请求计算，并标出覆盖次数，如 `80.0% (2/3)`。用量缺失时只统计已报告部分，用 `>=` 标明下界。TTY 中单行更新，重定向时逐行写 stderr；`--json` 的 stdout 保持为结果 JSON。`run.json` 的 `agent.piUsage` 保存累计明细，`agent-events.jsonl` 的 `model_usage` 保存各次明细，失败或取消时仍保留已返回的用量。

`run.json` 记录操作、读者、预算、状态和修正次数；`agent-events.jsonl` 按 runId 追加模型、工具和修正事件。`review.json` 保留模型原始判断，`review.gate.json` 保存应用门槛和 modelSeverity；建议进入最终报告的 warnings，调整过级别时保留原标记说明。`.loop/` 保存各轮候选、审查与补丁；`.reviews/<runId>/` 保存本轮原始审查与门槛，原地复审前还会备份旧审查、运行状态和循环记录；`.previews/` 保存请求过的草稿 HTML。报告格式与 Viewer 继续沿用。

本地兼容 API 的连接可以写成：

```json
{
  "runtime": "pi",
  "provider": "local-model",
  "model": "your-tool-capable-model",
  "api": "openai-completions",
  "baseUrl": "http://127.0.0.1:1234/v1",
  "timeoutMs": 180000,
  "maxOutputTokens": 12000
}
```

自定义 `baseUrl` 需声明 `api`，支持 `openai-completions`、`openai-responses`、`anthropic-messages`。远程自定义地址还需显式指定 `apiKeyEnv` 或 `apiKeyFile`。本地无密钥服务使用固定非秘密占位值满足 OpenAI 客户端要求，不继承其他服务的密钥。

### DeepSeek Flash

[DeepSeek 配置示例](vispaper.deepseek.example.json) 使用 Pi 内置 `deepseek` provider 和 `deepseek-flash` 模型，通过 `DEEPSEEK_API_KEY` 认证。将凭证配置好后，可运行：

```bash
vispaper doctor --config ./vispaper.deepseek.example.json --smoke
vispaper explain paper.pdf --config ./vispaper.deepseek.example.json --open
vispaper web --config ./vispaper.deepseek.example.json
```

DeepSeek 同时提供服务端 `deepseek_web_search` / `deepseek_read_url` 和供应用调用的独立 Search / Fetch API，详见[平台文档](https://api-docs.deepseek.com/guides/search/)。这些联网能力与当前论文工具分开；报告的 evidence 仍须逐页匹配输入论文，网页搜索结果不会自动作为论文实验的证据。模型和搜索计费以[官方价格页](https://api-docs.deepseek.com/quick_start/pricing/)为准。


## 处理自己的论文

```bash
vispaper explain /path/to/paper.pdf \
  --provider kimi \
  --audience '了解基础机器学习，想理解方法创新的读者' \
  --minutes 12 \
  --out output/my-paper
```

支持 `.pdf`、`.md`、`.txt`。Markdown / 文本默认是一页，可以用换页符或单独一行 `<!-- page -->` 分页。扫描 PDF 需先 OCR；程序不会把无法提取的文字当作已读内容。第一版限制：PDF 最多 250 页、输入文件最多 60 MiB、提取的文本最多 400 KiB；超限会明确报错。

也支持 PDF 链接与 arXiv 摘要链接：

```bash
vispaper explain https://arxiv.org/pdf/2604.23750v3 \
  --provider codex --reviewer mcode -o output/override-gap
```

下载的 PDF 保存到输出目录的 `input/`，来源 URL 保存在 `source.json`。下载限制为60秒、60 MiB，返回 HTML 或请求失败时直接报错。

生成、渲染、示例和预览支持 `--json`，例如 `vispaper demo -o output/demo --json`。生成进度写到 stderr，stdout 保留 JSON 结果。失败返回非零退出码，取消返回130。

按阶段选择不同模型：

```bash
npm run vispaper -- explain examples/2604.23750v3.pdf \
  --provider kimi --writer codex --reviewer mcode \
  --out output/override-gap
```

`--reviewer` 为可选的额外模型审查；审查指出严重错误时停止报告导出，并将问题保存到 `review.json`。程序不会静默换模型或忽略审查失败。

每个连接可分别设置模型；未设置时沿用 CLI 自身的模型配置。`--model NAME` 覆盖摘录、分析、讲解阶段的模型，审查阶段保留其连接配置。`Ctrl+C` 会取消当前模型调用并终止其进程组。默认每次调用超时 600 秒，可通过 `--timeout 180` 调整。

## 强制装载的写作 SKILL

[skills/required.json](skills/required.json) 是项目的强制装载清单。上游文件保存在本地，记录了来源、导入提交版本，并保留 MIT 许可证；生成时不联网下载。

| SKILL                                                                  | 装载语言   | 作用                                           |
| ---------------------------------------------------------------------- | ---------- | ---------------------------------------------- |
| [shuorenhua（说人话）](skills/shuorenhua/SKILL.md)                     | 中文、英文 | 表达直接自然，保留事实、术语、条件与结论强度   |
| [anti-defensive-writing](skills/anti-defensive-writing/SKILL.md)       | 中文       | 围绕有证据的贡献组织叙事，减少无必要的自我削弱 |
| [anti-defensive-writing-en](skills/anti-defensive-writing-en/SKILL.md) | 英文       | 上述规则的英文版本                             |

项目开发助手按 [AGENTS.md](AGENTS.md) 在会话中读取对应文件。论文处理的分块摘录、分析、讲解和审查阶段，会把适用的 `SKILL.md` 全文与 [适用规则](skills/POLICY.md) 注入每次模型请求，包括修复请求。`--language` 决定装载语言；必需文件缺失、为空或清单无效时停止，不静默跳过。SKILL 和适用规则的内容进入阶段缓存键，修改后会重新生成对应阶段。

写作规则用于讲清楚有依据的贡献。证据准确性、实验条件、成本与适用边界、审查错误以及 JSON schema 优先；反防御性写作不能用于隐瞒相关不利结果，也不能改动原文引语。更新上游版本时需要检查差异并更新清单。

## 输出和修改

默认生成保存以下文件；`--format json` 跳过 HTML，`--format html` 跳过便携 JSON：

```text
output/my-paper/
  index.html             可离线阅读的最终讲解
  report.portable.json   含原页图片，可直接导入 Viewer
  source.json            原文、页码和文件摘要
  analysis.json          证据与原子主张
  narrative.json         六段讲解与可视化规格
  report.json            可编辑的汇总产物，图片使用相对路径
  review.json            可选模型审查
  run.json               本次运行状态，失败时包含原因
  assets/                PDF 和原页图像
  .cache/                通过校验的阶段缓存及原始回答
```

重跑相同命令可复用已通过校验的阶段。缓存键包含 prompt、schema、连接名称、backend、显式模型配置、命令路径和连接超时；CLI 内部的默认模型或配置改变后，使用 `--force` 刷新缓存。无效输出最多修复一次，仍失败则停止并保留原始回答。中间文件和缓存包含论文内容，均保存在指定输出目录中，默认被 Git 忽略。

修改 `report.json` 中的讲解或图表后，重新渲染，不再调用模型：

```bash
npm run vispaper -- render output/my-paper/report.json
```

`analysis.json` 和 `narrative.json` 是阶段快照；`render` 读取的是汇总的 `report.json`。如需改阶段快照，需同时更新汇总文件。导出结构定义：

```bash
npm run vispaper -- schemas --out schemas
```

结构定义包含 `analysis.schema.json`、`narrative.schema.json` 和完整的 `report.schema.json`。CLI 与 Viewer 共享完整报告校验，包含版本、页码、引文、引用、数值与六段顺序；这些检查仍不等于语义正确性审查。

## 模型连接层

CLI 方式通过 `AIProvider.complete()` 隔离业务流程。适配器使用参数数组启动子进程，不经 shell 拼接 prompt，在临时工作目录运行，不复制或读取账号密钥。嵌入式 Pi 使用同一完成接口，并额外接收受控论文工具和共享预算。

| Provider | 调用方式                                 | 输入                     | 最终回答                     |
| -------- | ---------------------------------------- | ------------------------ | ---------------------------- |
| Kimi     | `kimi --prompt ... --output-format text` | 命令行参数，限制 100 KiB | stdout，随后解析和校验 JSON  |
| mcode    | `mcode exec --input - ...`               | stdin                    | `--output-last-message` 文件 |
| Codex    | `codex ... exec ... -`                   | stdin                    | `--output-last-message` 文件 |

Codex 使用只读 sandbox；mcode 使用其默认的 `smart` 权限策略，并限制一步；Kimi 使用 prompt 模式，不启用自动批准。每个 prompt 都明确要求只处理提供的材料、不使用工具、不执行命令。临时目录隔离了工作位置，但不是操作系统安全沙箱；调用仍继承 CLI 本身的账号、配置和访问能力。注意 mcode 的 `off` 表示关闭权限判定，并非禁用工具，本项目不使用它。

Kimi 和 mcode 在本机提供 `acp` 子命令；当前 Codex 提供原生 `exec` 与 app-server。这个项目需要一次性结构化生成、缓存和可重跑阶段，因此 CLI 是当前共同可用的接入方式。ACP 适合后续需要长期会话、客户端权限交互和实时工具事件时接入。届时实现新的 `AIProvider`，无需改证据结构、讲解结构或渲染器。当前没有宣称已实现 ACP。

连接配置与阶段绑定分开定义。项目中已提供 [.vispaper.json](.vispaper.json)，也可以复制 [vispaper.config.example.json](vispaper.config.example.json) 后修改，或通过 `--config FILE` 指定文件：

```json
{
  "version": 1,
  "providers": {
    "reader": { "backend": "codex", "timeoutMs": 180000 },
    "writer": { "backend": "codex", "timeoutMs": 180000 },
    "reviewer": { "backend": "mcode", "timeoutMs": 120000 }
  },
  "pipeline": {
    "excerpts": "reader",
    "analysis": "reader",
    "narrative": "writer",
    "review": "reviewer"
  }
}
```

连接名称可自定义；每个连接支持 backend（kimi / mcode / codex）、command、model、timeoutMs。reader 和 writer 即使共用同一个 CLI，也可以设置不同的 model。未显式设置 command 的命名连接会继承用户配置中相应内置 backend 的可执行文件路径；模型和超时仍由该连接单独决定。登录沿用 CLI，无需在这里填写 API key。

配置按“默认值 → 用户配置 → 项目配置”合并；项目中未填写的连接字段保留用户设置。相同文件中新 pipeline 字段优先于旧 defaultProvider / stages 字段。原有配置继续有效，不会删除已设置的命令路径和模型。切换某个连接的 backend 时，会清除它之前继承的 command / model，避免把另一种 CLI 的参数传给旧可执行文件。

单次调用可继续覆盖：

- `--provider NAME`：将摘录、分析、讲解三阶段一起改用该连接。
- `--excerpts NAME`、`--analysis NAME`、`--writer NAME`：分别覆盖对应阶段，优先于通用 `--provider`。
- `--reviewer NAME`：指定审查连接；`--reviewer none` 或配置 `"review": null` 关闭审查。
- `--model NAME` 覆盖三个生成阶段的模型；`--timeout SECONDS` 覆盖所有阶段的单次超时。

`vispaper config --json` 显示合并后的文件配置和阶段绑定，方便检查实际连接路径。单次 model / timeout 参数不会写回配置文件。未知连接、未指定 backend 的新连接、错误参数和非法超时会在读取论文、调用模型之前报错。普通 doctor 仅检查当前 pipeline 使用的连接，也可以 `vispaper doctor --provider writer` 单独检查。

`VISPAPER_PYTHON` 可以指定安装了 PyMuPDF 的 Python 路径。

参考：[ACP](https://agentclientprotocol.com/get-started/introduction)、[Kimi Code](https://moonshotai.github.io/kimi-code/)。实际参数以已安装 CLI 的 `--help` 为准。

## 可视化和检查范围

模型输出受约束的可视化规格，渲染器负责生成图形和交互。模型不能直接输出任意 HTML 或 JavaScript。

新生成的报告使用 **v2**，仍保留背景、问题、已有方法、本文方法、实验与证据、适用边界六节。每节通过有序 `blocks` 数组交错组织文字与多个可视化组件，最多12个内容块，至少包含一个文字块。Viewer 和 CLI 继续支持原有 v1 的 `paragraphs + visual` 格式；导入、导出旧报告不会自动改变其版本或内容。

正文、流程图步骤、对照图、结构图和表格文字支持行内 LaTeX：例如 `状态 $s_h$`、`动作 \(y_h\)`、`新状态 $s_{h+1}$`。步骤切换和完整流程使用相同渲染。独立公式块的 `latex` 与 `variables[].symbol` 字段直接填写 LaTeX，不加分隔符（变量列也兼容已加分隔符的旧数据）；图表坐标轴、类别与系列标签使用纯文本或 Unicode。未加标记的 `s_h` 保持普通文本，程序不会猜测文件名或改写原文引语；无效公式回退为转义文本。

- `flow`：带逐步解释的概念流程。
- `comparison`：左右对照的定性方法比较。
- `chart`：同一指标的报告数值比较，使用 Vega-Lite / Vega 绘制，零起点，附数据表和逐项出处。
- `table`：独立多指标表格，包含行标题、列单位、比较条件和单元格出处；窄屏可在表内横向滚动。
- `plot`：`line` 折线图或 `scatter` 散点图，支持多个系列、轴单位、比较条件、逐点数据表和出处。折线按每个系列的 x 值排序，仅用直线连接已提供的观测，不拟合曲线或生成额外测量值。
- `diagram`：模块、分支与合并的节点连线图。自动布局，宽度不足时改用纵向排列；节点可点击查看说明与出处，连线关系也可展开阅读。支持来源明确的反馈环。
- `equation`：用 KaTeX 生成 MathML，附变量解释。
- `source`：直接显示 PDF 原页，避免在提取不清楚时猜测重画。
- `paragraph`：v2 的文字内容块，绑定既有主张；文字已经足够解释时不附图形。v1 继续支持 `none`。

自动检查包含：引文是否是指定页的连续原文、ID 是否唯一、引用是否存在、柱状图和表格数值是否出现在对应引文中，以及六段内容的顺序。表格每行必须恰好覆盖声明的列；折线和散点的每个 x/y 坐标对必须同时出现在该点引用的同一条引文中，折线的每个系列至少包含两个不同 x 值。结构图会检查节点、边的引用关系和逐项出处。长论文先逐块抽取并核查引文，再汇总；这一处理会在报告中说明。

对于 PDF 中的弯引号和行末断词，程序会先定位对应页的连续原文，再恢复原始字词和标点。它不会用这种处理接受跨页拼接、遗漏中间文字或改写过的句子。

这些检查不证明语义正确。例如，某个数出现在引文中，不代表它属于图中标注的方法或指标；两个坐标都在一条引文里，也不证明它们属于同一个观测。启用模型审查时会检查这些配对、表格条件和结构图含义，真实论文仍需核对比较条件、公式与结论。只有截图而没有明确坐标时，继续展示原页。当前不做 OCR、文献综述检索、误差区间重建或任意数值模拟。

工具参考：[Vega-Lite](https://vega.github.io/vega-lite/docs/index.html)、[KaTeX](https://katex.org/docs/api)、[PyMuPDF](https://pymupdf.readthedocs.io/en/latest/)。

## 任务恢复、阅读辅助与质量检查

任务详情显示实际阶段、可复用检查点、审查问题和用量；点击“任务详情”后可刷新或保留该页面地址。网络超时与限流最多重试两次，遵守同一个运行预算；格式修复与事实审查仍有各自的次数限制。

```bash
vispaper jobs list
vispaper jobs show <id> --json
vispaper jobs logs <id> --follow --json
vispaper jobs retry <id>                 # 复用通过验证的阶段缓存
vispaper jobs retry <id> --from review   # 使用保存的最终候选重新审查
vispaper agent status                   # 查看实例、连接与是否需要重启升级
vispaper agent stop                     # 有运行任务时拒绝停止；--force 显式取消
vispaper config validate
vispaper providers test <name>          # 实际请求一次模型
```

生成会先把已核实的主张组织成 `teaching-plan.json`，保存六节问题、所需背景、主张与证据、可视化用途及教学示例规则，再交给 writer。计划不增加新的科学主张。新报告携带可选 `teachingPlan`，旧报告继续兼容。模型仍须依据原文提供准确数字、坐标与比较条件。

每节的“阅读辅助”可选择具体段落或图形，点击“解释这段”“展开公式”生成独立回答；“对照原文”离线也可用。生成回答和改写需要连接新版本机 Agent 并配置 reviewer，只有明确点击后才调用模型。回答经验证与独立审查，展示出处、教学解释标记和保留条件；阻断错误在预算内修正，失败不会返回正式答案。补充任务可取消，用量进入队列。

“调整本节讲解并保存新版本”只替换所选章节，验证整份报告后独立审查，再将新版本加入书架；其他章节及旧版本保留。书架中的“版本记录与比较”展示同篇论文的不同读者版本和背景补充前快照，可逐节对照变化。CLI 也可比较两个报告：

```bash
vispaper diff old/report.json new/report.json --json
vispaper inspect output/paper/report.json --out output/visual-check
# 或在生成后自动执行相同的浏览器检查：
vispaper explain paper.pdf --visual-check
```

`inspect` 需要已连接的 Kimi Browser Extension，保存桌面与手机截图和 `visual-check.json`，检查页面溢出、公式渲染、图表、证据和方法步骤。生成后的 `--visual-check` 在正式产物导出后运行；显示检查失败会返回非零退出码并保留报告与检查结果。阅读器中的“当前页面的显示检查”检查当前视口，提示疑似未排版 LaTeX 和过大的知识图。这些检查分别记录显示问题与事实问题，不把自动化检查通过等同于读者已经理解。

## 开发验证

项目按职责拆分为 `core`（数据与校验）、`agent`（生成与审查）、`application`（流程组合）、`local`（本机服务）、`cli`（命令）、`reader`（共享 React 阅读器）、`web`（网页）和 `export`（HTML 与便携产物）。详细依赖方向与入口见 [架构文档](docs/architecture.md)。网页用 Vite 构建，CLI 和 Agent Loop 继续运行在 Node.js。

需要在自己的程序中只生成数据时，可以使用独立的生成入口：

```ts
import { generateReport, createAIProvider, loadConfig, getProfile } from "./dist/agent/index.js";

const config = await loadConfig(".vispaper.json", true);
const provider = createAIProvider(getProfile(config, config.pipeline.analysis), config.pipeline.analysis);
const report = await generateReport({
  input: "/path/to/paper.pdf",
  output: "/path/to/output",
  provider,
  reader: config.reader,
});
```

此调用保存已验证的 `report.json` 和中间文件，不加载网页或 HTML 渲染器。要执行配置中的各阶段绑定、审查和完整导出，CLI 仍是现成入口；程序也可在 `dist/application/index.js` 使用 `explainPaper()` 并显式传入各阶段 Provider。

```bash
npm run typecheck
npm test
npm run build
npm run test:package
node dist/cli.js demo --out output/built-demo
```

测试覆盖模块依赖边界、独立生成与发布适配、引文与数值校验、CLI 参数传递、最终回答提取、超时与取消、无效输出修复、缓存、PDF 提取，以及强制 SKILL 的语言选择、缺失报错和提示词注入。

`scripts/browser-qa.mjs` 使用已连接的本地 Kimi Browser Extension 检查真实页面：

```bash
npm run vispaper -- serve output/demo
node scripts/browser-qa.mjs http://127.0.0.1:4173 output/qa
```

它检查桌面 / 手机溢出、图表是否渲染、流程按钮和证据弹窗，并保存截图。此脚本需要浏览器扩展及 daemon；不影响普通生成和离线阅读。

独立 Viewer 的验收脚本为 `scripts/viewer-qa.mjs`，覆盖项目子路径、示例、文件导入、拖入、重复导入、错误恢复、移动端、图表、公式、证据原页与便携下载：

```bash
node scripts/viewer-qa.mjs http://127.0.0.1:4173/ \
  output/my-paper/report.portable.json output/qa-viewer
```

脚本的完整图表、公式和原页检查使用真实示例报告；可先运行 `vispaper demo -o output/my-paper`。若扩展未开启本地文件访问权限，脚本会用已读取的测试数据构造浏览器 `File`，验证同一文件输入处理逻辑，不操作系统文件选择框。

真实论文示例的出处、改编说明和许可见 [examples/override-gap/README.md](examples/override-gap/README.md)。`teaching-paper.md` 与对应 PDF 是本项目编写的虚构测试材料，其中测量值不代表真实研究结果。
