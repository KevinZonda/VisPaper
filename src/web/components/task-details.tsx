import type { BridgeJob } from "../../core/bridge-protocol.js";
import { runStages, stageLabel } from "../../core/run-events.js";

export function TaskDetails({ job, expanded = false }: { job: BridgeJob; expanded?: boolean }) {
  const events = job.events ?? [], stages = runStages(events), latestRun = events.at(-1)?.runId;
  const issues = events.filter(event => event.type === "review_end" && event.runId === latestRun).at(-1)?.issues ?? [];
  return <details className="task-details" data-task-details={job.id} open={expanded || undefined}><summary>任务详情 · 阶段与审查</summary>
    {stages.length ? <ol className="task-stage-list">{stages.map(stage => <li key={stage.name} data-stage-status={stage.status}>
      <strong>{stageLabel(stage.name)}</strong><span>{stage.status === "blocked" ? "需要修正" : stage.status === "cached" ? "复用检查点" : stage.status === "complete" ? "已完成" : job.status === "failed" || job.status === "interrupted" || job.status === "cancelled" ? "未完成" : "进行中"}</span>
      {stage.durationMs !== undefined && <small>{(stage.durationMs / 1000).toFixed(1)} 秒</small>}
    </li>)}</ol> : <p>此任务尚无结构化阶段记录。旧版 Agent 可继续显示日志。</p>}
    {!!job.checkpoints?.length && <p>已保存检查点：{job.checkpoints.map(stageLabel).join("、")}</p>}
    {job.failure && <p className="task-recovery" role="note">{job.failure.advice}<br /><code>vispaper jobs retry {job.id}{job.failure.code === "review" ? " --from review" : ""}</code></p>}
    {issues.length > 0 && <div className="task-review"><h4>最近一次审查</h4><ul>{issues.map((issue, index) => <li key={index}>
      <strong>{issue.blocking ? "需要修正" : "建议"}</strong> · {issue.sectionId}{issue.category ? ` · ${issue.category}` : ""}<p>{issue.message}</p>
    </li>)}</ul></div>}
    <details><summary>运行事件 · {events.length}</summary><ol className="task-events">{events.map(event => <li key={`${event.runId}:${event.sequence}`}>
      <time>{new Date(event.at).toLocaleTimeString()}</time> {event.stage ? stageLabel(event.stage) : ""} · {event.type}{event.name ? ` · ${event.name}` : ""}{event.failed ? " · 工具失败" : ""}{event.message ? ` · ${event.message}` : ""}
    </li>)}</ol></details>
  </details>;
}
