export const help = `VisPaper — 本地论文 → 有出处的交互式 HTML

  vispaper explain <paper.pdf | PDF_URL> [options]
  vispaper review <report.json | output-directory> [options]
  vispaper inspect <report.json> [--out directory]
  vispaper diff <old-report.json> <new-report.json> [--json]
  vispaper jobs list|show|logs|retry|cancel|prioritize [id]
  vispaper jobs logs <id> --follow [--json]
  vispaper jobs retry <id> [--from auto|review]
  vispaper agent status|stop [--force]
  vispaper providers test <name>    实际调用一次模型
  vispaper config validate
  vispaper doctor [--smoke] [--provider NAME]
  vispaper config [--config FILE] [--json]
  vispaper demo [--out directory]
  vispaper demo --teaching
  vispaper demo --components
  vispaper render output/paper/report.json [--out directory]
  vispaper export output/paper/report.json [--out directory]
  vispaper view output/paper/report.json [--local]
  vispaper web [--port 0] [--no-open]
  vispaper bridge [--local] [--port 0] [--no-open]
  vispaper library [report.json | output-directory] [--json]
  vispaper serve output/demo [--port 4173]
  vispaper schemas [--out schemas]
  vispaper eval [list|prepare|run] [--case ID] [--live] [--judge] [--browser]

explain options:
  --provider NAME              覆盖摘录、分析、讲解三阶段的连接
  --excerpts NAME              单独指定摘录阶段连接
  --analysis NAME              单独指定分析阶段连接
  --writer NAME                单独指定讲解阶段连接
  --reviewer NAME|none         指定审查连接；none 关闭审查
  --model NAME                 覆盖生成阶段模型；审查沿用其连接配置
  --out, -o DIRECTORY          默认 output/<文件名>
  --audience TEXT              读者的背景
  --minutes NUMBER             3–60 分钟，默认 12
  --language zh|en             默认 zh
  --timeout SECONDS            每次模型调用的超时，默认 600 秒
  --visual-check               生成后保存桌面/手机截图与显示检查（需浏览器扩展）
  --force                      忽略已验证的缓存，重新调用模型
  --config FILE                默认读取 .vispaper.json（可选）
  --format both|json|html       默认 both；json 生成便携 JSON，跳过 HTML
  --python PATH                指定安装了 PyMuPDF 的 Python
  --open                       完成后打开 Viewer 并自动导入结果
  --viewer URL                 Viewer 地址，默认 https://papervis.kevinzonda.com/
  --local                      使用 CLI 自带的新版 Viewer
  --no-open                    web/bridge/view 只打印连接链接，不启动浏览器
  --state-dir DIRECTORY        本地书架、阅读历史和队列的保存目录
  --library DIRECTORY          桥接启动时加入此目录中的报告，可重复指定
  --concurrency NUMBER         同时运行的论文任务数，1–8，默认 2
  --json                       输出机器可读的结果；进度写到 stderr
  --version, -V                显示版本
  --help, -h                   显示帮助

eval options:
  --case ID                    选择固定样本，可重复；离线默认运行内置快照与预期拒绝样本
  --corpus FILE                使用自定义 version 1 评测清单
  --cache-dir DIRECTORY        固定 PDF 的本地缓存，默认 .vispaper/eval-corpus
  --live                       真实生成所选论文；会下载缺失 PDF 并调用配置的模型
  --judge                      用独立会话按证据、比较、方法和局限评估讲解
  --browser                    用 Kimi Browser Extension 检查桌面/移动端并保存截图
  --artifacts DIRECTORY        检查 DIRECTORY/<case-id>/report.json 及同目录运行记录
  --baseline FILE              与先前 evaluation.json 比较，标记回退与评测覆盖变化
  --human-review FILE          导入绑定报告 SHA-256 的人工阅读评审表
  --strict                     缺少语义、浏览器或人工判断时返回退出码 2

eval 默认不联网或调用模型。退出码：0 所请求检查通过，1 检查失败，2 缺失评测或覆盖。
完整质量通过需另含语义、浏览器及人工阅读判断；截图不能替代人工视觉判断。

输入支持本地 PDF、Markdown、TXT，以及 PDF URL / arXiv 摘要链接。
doctor --smoke 会实际调用 AI；普通 doctor 只检查本机安装。
Pi 嵌入式循环：--config vispaper.pi.example.json；模型凭证通过 apiKeyEnv 或 apiKeyFile 指定。
Pi 用量在 stderr 显示输入、输出与缓存读取比例，按每次模型请求结束刷新。
agent.mode=auto 时，选用 Pi 连接会启用审查修正循环；CLI 连接保留阶段模式。
扫描 PDF 需先做 OCR。
HTML 内嵌脚本和页面图像，可离线打开。Ctrl+C 取消当前模型进程。
export 将已有讲解导出为 report.portable.json，可直接拖入静态 Viewer。
web 启动本地工作区并自动打开浏览器，可查询书架、阅读记录和创建任务。
review 只复审已有候选；要求启用 reviewer，通过后导出，原始审查与门槛判断分别保留。
`;
