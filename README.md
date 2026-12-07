# VisPaper

把本地论文转成带原文出处的交互式 HTML。先讲背景和问题，再解释已有方法、本文方法、实验与适用边界。

项目使用 TypeScript。AI 通过本机的 `kimi`、`mcode`、`codex` CLI 调用，复用已有登录；PDF 文本与原页图像由本地 Python / PyMuPDF 提取。

## 快速开始

需要 Node.js 22+、Python 3，以及至少一个已登录的 CLI。

```bash
npm install
python3 -m pip install pymupdf
npm run install:cli

# 检查安装；加 --smoke 会真实调用模型，可能消耗现有账号额度
vispaper doctor
vispaper doctor --smoke

# 无需模型，生成真实论文 The Override Gap 的已核对示例
vispaper demo
vispaper serve output/demo
```

访问终端显示的 `http://127.0.0.1:4173`，也可以直接打开 `output/demo/index.html`。HTML 内嵌可视化脚本、数据和 PDF 原页图像，不依赖 CDN。

安装后可以在任意目录运行 `vispaper`。输入、输出与 `.vispaper.json` 配置文件相对于调用时的目录；内置示例、写作 SKILL 和 PDF 工具则从安装目录加载。`vispaper --help` 查看参数，`vispaper --version` 查看版本。`doctor` 检查 Node、Python / PyMuPDF 和模型 CLI，普通检查不调用模型。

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

默认示例采用 [The Override Gap, arXiv:2604.23750v3](https://arxiv.org/abs/2604.23750v3)。仓库保存原始 PDF 和讲解快照；`npm run demo` 从快照生成 HTML，不调用模型。页面包含作者、版本、原文链接与许可信息。

重新调用本地 AI 生成这篇论文的讲解：

```bash
npm run example:generate
```

原有的虚构检索材料保留为测试样本，可用 `npm run demo:teaching` 查看。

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

`--reviewer` 为可选的额外模型审查；审查指出严重错误时停止 HTML 导出，并将问题保存到 `review.json`。程序不会静默换模型或忽略审查失败。

默认沿用每个 CLI 的模型配置。`--model NAME` 只覆盖主 provider；其余模型可以在配置文件中分别指定。`Ctrl+C` 会取消当前模型调用并终止其进程组。默认每次调用超时 600 秒，可通过 `--timeout 180` 调整。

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

每次运行保存：

```text
output/my-paper/
  index.html       可离线阅读的最终讲解
  source.json      原文、页码和文件摘要
  analysis.json    证据与原子主张
  narrative.json   六段讲解与可视化规格
  report.json      汇总产物，可重新渲染
  review.json      可选模型审查
  run.json         本次运行状态，失败时包含原因
  assets/          PDF 和原页图像
  .cache/          通过校验的阶段缓存及原始回答
```

重跑相同命令可复用已通过校验的阶段。缓存键包含 prompt、schema、provider、显式模型配置和命令路径；CLI 内部的默认模型或配置改变后，使用 `--force` 刷新缓存。无效输出最多修复一次，仍失败则停止并保留原始回答。中间文件和缓存包含论文内容，均保存在指定输出目录中，默认被 Git 忽略。

修改 `report.json` 中的讲解或图表后，重新渲染，不再调用模型：

```bash
npm run vispaper -- render output/my-paper/report.json
```

`analysis.json` 和 `narrative.json` 是阶段快照；`render` 读取的是汇总的 `report.json`。如需改阶段快照，需同时更新汇总文件。导出结构定义：

```bash
npm run vispaper -- schemas --out schemas
```

## 模型连接层

本版选择直接调用 CLI，并通过 `AIProvider.complete()` 隔离业务流程。适配器使用参数数组启动子进程，不经 shell 拼接 prompt，在临时工作目录运行，不复制或读取账号密钥。

| Provider | 调用方式                                 | 输入                     | 最终回答                     |
| -------- | ---------------------------------------- | ------------------------ | ---------------------------- |
| Kimi     | `kimi --prompt ... --output-format text` | 命令行参数，限制 100 KiB | stdout，随后解析和校验 JSON  |
| mcode    | `mcode exec --input - ...`               | stdin                    | `--output-last-message` 文件 |
| Codex    | `codex ... exec ... -`                   | stdin                    | `--output-last-message` 文件 |

Codex 使用只读 sandbox；mcode 使用其默认的 `smart` 权限策略，并限制一步；Kimi 使用 prompt 模式，不启用自动批准。每个 prompt 都明确要求只处理提供的材料、不使用工具、不执行命令。临时目录隔离了工作位置，但不是操作系统安全沙箱；调用仍继承 CLI 本身的账号、配置和访问能力。注意 mcode 的 `off` 表示关闭权限判定，并非禁用工具，本项目不使用它。

Kimi 和 mcode 在本机提供 `acp` 子命令；当前 Codex 提供原生 `exec` 与 app-server。这个项目需要一次性结构化生成、缓存和可重跑阶段，因此 CLI 是当前共同可用的接入方式。ACP 适合后续需要长期会话、客户端权限交互和实时工具事件时接入。届时实现新的 `AIProvider`，无需改证据结构、讲解结构或渲染器。当前没有宣称已实现 ACP。

可选配置：将 `vispaper.config.example.json` 复制为 `.vispaper.json`，或显式 `--config FILE`。配置可设置三个 CLI 的路径、模型、超时，以及 writer / reviewer。无需填写 API key。`VISPAPER_PYTHON` 可以指定安装了 PyMuPDF 的 Python 路径。

参考：[ACP](https://agentclientprotocol.com/get-started/introduction)、[Kimi Code](https://moonshotai.github.io/kimi-code/)。实际参数以已安装 CLI 的 `--help` 为准。

## 可视化和检查范围

模型输出受约束的可视化规格，渲染器负责生成图形和交互。模型不能直接输出任意 HTML 或 JavaScript。

- `flow`：带逐步解释的概念流程。
- `comparison`：左右对照的定性方法比较。
- `chart`：同一指标的报告数值比较，使用 Vega-Lite / Vega 绘制，零起点，附数据表和逐项出处。
- `equation`：用 KaTeX 生成 MathML，附变量解释。
- `source`：直接显示 PDF 原页，避免在提取不清楚时猜测重画。
- `none`：文字已经足够解释时不强加图形。

自动检查包含：引文是否是指定页的连续原文、ID 是否唯一、引用是否存在、图表数值是否出现在对应引文中，以及六段内容的顺序。长论文先逐块抽取并核查引文，再汇总；这一处理会在报告中说明。

对于 PDF 中的弯引号和行末断词，程序会先定位对应页的连续原文，再恢复原始字词和标点。它不会用这种处理接受跨页拼接、遗漏中间文字或改写过的句子。

这些检查不证明语义正确。例如，某个数出现在引文中，不代表它属于图中标注的方法或指标。模型审查可以帮助发现这类问题，但真实论文仍需核对比较条件、公式与结论。第一版不做 OCR、文献综述检索或任意数值模拟；后续可以在现有工具接口上扩展。

工具参考：[Vega-Lite](https://vega.github.io/vega-lite/docs/index.html)、[KaTeX](https://katex.org/docs/api)、[PyMuPDF](https://pymupdf.readthedocs.io/en/latest/)。

## 开发验证

```bash
npm run typecheck
npm test
npm run build
npm run test:package
node dist/cli.js demo --out output/built-demo
```

测试覆盖引文与数值校验、CLI 参数传递、最终回答提取、超时与取消、无效输出修复、缓存、PDF 提取，以及强制 SKILL 的语言选择、缺失报错和提示词注入。

`scripts/browser-qa.mjs` 使用已连接的本地 Kimi Browser Extension 检查真实页面：

```bash
npm run vispaper -- serve output/demo
node scripts/browser-qa.mjs http://127.0.0.1:4173 output/qa
```

它检查桌面 / 手机溢出、图表是否渲染、流程按钮和证据弹窗，并保存截图。此脚本需要浏览器扩展及 daemon；不影响普通生成和离线阅读。

真实论文示例的出处、改编说明和许可见 [examples/override-gap/README.md](examples/override-gap/README.md)。`teaching-paper.md` 与对应 PDF 是本项目编写的虚构测试材料，其中测量值不代表真实研究结果。
