# VisPaper 项目约定

## 强制装载的 SKILL 列表

开始本项目的工作前，读取 [skills/required.json](skills/required.json)、[适用规则](skills/POLICY.md)，以及下表中适用于当前输出语言的全部 `SKILL.md`。每个会话首次使用时读取全文，不能只看名称或摘要，也不能依赖工具的自动触发。切换输出语言时补读对应版本。

| SKILL | 装载条件 | 文件 |
| --- | --- | --- |
| shuorenhua（说人话） | 中英文均装载 | [SKILL.md](skills/shuorenhua/SKILL.md) |
| anti-defensive-writing | 中文输出 | [SKILL.md](skills/anti-defensive-writing/SKILL.md) |
| anti-defensive-writing-en | 英文输出 | [SKILL.md](skills/anti-defensive-writing-en/SKILL.md) |

强制装载后按当前任务应用：说人话负责表达自然、信息保真；反防御性写作负责把有证据的贡献讲清楚。代码任务仍按代码任务执行，不因写作 skill 扩大修改范围。缺少必需文件时明确报错，不静默跳过。

证据、数字、条件、结论强度和真实完成状态必须保留。反防御性写作中的优势叙事不能用于隐瞒与结论相关的不利结果、成本、局限或审查错误。生成流程仍遵守 JSON schema 和六段结构。详细优先关系以 [skills/POLICY.md](skills/POLICY.md) 为准。

上游内容保存在项目 `skills/` 中，来源和导入版本记录在清单，许可证随文件保留。更新时检查上游差异，同步清单中的版本记录；运行时不联网拉取。
