# 论文讲解质量评测

评测分别记录输入身份、结构与引文校验、独立模型语义判断、浏览器自动检查、人工阅读判断。`not_run` 表示没有执行或证据不足。结构通过、模型接受或保存截图，都不能单独表示讲解质量完整通过。

## 固定集与离线复查

```bash
npm run build
vispaper eval list
vispaper eval --out output/evaluations/offline
```

默认使用五个本地样本：教学文本、教学 PDF、组件教学材料、已有真实论文快照、无文字层 PDF。不会下载论文或调用模型。已有快照会重新经过当前版本的结构、引文、数值和渲染校验；语义与人工判断仍标为未评估。

选择样本可以重复使用 `--case`，例如：

```bash
vispaper eval --case components --case image-only --out output/evaluations/components
```

## 准备和生成真实论文

```bash
# 下载缺失的固定版本 PDF 并核对 SHA-256，不调用模型
vispaper eval prepare

# 只生成指定论文，同时运行独立的质量评测会话；会消耗模型额度
vispaper eval --live --judge --case ppo-v2 \
  --config .vispaper/deepseek.json --out output/evaluations/ppo-live
```

默认缓存为当前目录的 `.vispaper/eval-corpus`，可用 `--cache-dir` 调整。文件与清单哈希不匹配时停止该样本，已有错误文件不会被悄悄替换。模型评测要求配置 reviewer；生成时的事实审查与生成完成后的质量评测使用不同会话。

评测 judge 按证据、比较条件、方法解释和局限四项给出 `pass`、`fail` 或 `not_run`。每项必须附当前论文的连续原文及页码；通过项还需指出报告中的实际表述。应用重新核对这些引文是否存在，模型的语义结论仍需人工核查。比较模型时应固定相同的 judge 配置；使用同一个模型生成和审查，可能共享判断盲点。

## 已有产物与浏览器

```bash
# 读取 artifacts/<case-id>/report.json 及同目录 run.json / agent-events.jsonl
vispaper eval --artifacts output/evaluations/ppo-live/cases --case ppo-v2 \
  --judge --browser --config .vispaper/deepseek.json \
  --out output/evaluations/ppo-inspected
```

`--browser` 使用已连接的 Kimi Browser Extension，可通过 `VISPAPER_WEBBRIDGE` 指定本机 daemon 地址。浏览器页面集中在「VisPaper 质量评测」标签组；需要时由用户关闭。评测只打开临时本机页面，不接入个人书架或创建真实论文任务。

每篇报告检查 1280×1000 和 390×844 两种视口：六段结构、重复 ID、页面横向溢出、公式报错、图表实际绘制、证据弹窗的精确引文与原页文本；有方法步骤时逐步遍历并检查全部展开。保存方法、结果和证据截图。脚本会恢复设备尺寸设置，不自动关闭用户的标签页。

截图和 DOM 检查只提供可复核材料。文字是否易读、步骤是否讲清、图形是否合适，以及是否存在重叠或截断，仍需人工查看报告和截图。

## 运行记录与结果

输出目录包含：

- `index.html`：可浏览的结果表及每个检查的说明。
- `evaluation.json`：清单哈希、代码提交与实现文件哈希、阅读器 bundle 哈希、PDF 提取器版本、所请求连接、逐篇结果和汇总指标。
- `cases/<id>/report.json` 与 `reader/index.html`：被评测的确切便携数据和离线阅读页。
- `cases/<id>/judge/`：独立语义评测、原始输出、用量和事件记录。
- `cases/<id>/screenshots/`：桌面和移动端的方法、实验与证据截图。
- `human-review.template.json`：人工阅读评审表，预填报告 SHA-256。

原生成运行的耗时、用量、缓存命中、模型请求次数、阶段耗时、修正次数和每轮阻断数，来自该产物的 `run.json` 与事件文件。只统计其中指定的 runId，避免把多次重试混算。缺少记录时显示未知，快照复查时间不充当生成时间。质量 judge 的用量单独记录，不混入原生成消耗。CLI 无精确 token 时保留未计量调用数。

汇总的生成完成率只计算真实生成模式下的正向样本；预期 OCR 拒绝单独计算。语义通过率只计算完成了语义判断的报告，并保留未评估项目的数量。没有评分的样本不会被当成通过或零成本。

评测结果不保存密钥、私有密钥文件路径或完整 provider 配置。结果中的连接信息描述本次请求的连接；复查旧产物时不能据此推断当年实际使用的模型。

## 人工判断与比较基线

复制并填写 `human-review.template.json`，保留报告与渲染 HTML 的哈希，填写 reviewer，以及 evidence、method、desktop、mobile 四项判断。`not_run` 可以保留；失败项需在 notes 写出具体问题。随后用 `--artifacts` 复查同一组数据，并通过 `--human-review` 导入填写后的表格。报告变化或阅读器渲染变化时，拒绝套用相应的旧判断。

```bash
vispaper eval --artifacts output/evaluations/offline/cases --case components \
  --human-review ./reviewed.json --browser \
  --baseline output/evaluations/offline/evaluation.json \
  --out output/evaluations/compared
```

相同清单的比较会指出通过项回退、评测覆盖增加或丢失；清单变化时标为不可比。只有两次都是 live 模式且都有运行记录时，才生成耗时差值。调用缓存较多的运行与全新生成应分别解释，不从快照耗时推断模型性能。

退出码：`0` 表示所请求检查通过，`1` 表示失败或出现回退，`2` 表示所请求检查缺失、比较不可比或覆盖减少。`--strict` 进一步要求正向报告的结构、语义、浏览器和人工检查全部通过。普通退出码 `0` 不能代替完整质量判断。

CI 运行无需模型凭证的离线评测，并保存结果表和数据。真实模型与人工阅读结果单独保留，避免把没有运行过的项目显示为绿灯。
