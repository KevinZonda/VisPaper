import { TaskDetails } from "./task-details.js";
import { VersionHistory, type VersionActions } from "./versions.js";
import type { BridgeJob, BridgeSession, LibraryEntry } from "../../core/bridge-protocol.js";
import { formatTokenUsage } from "../../core/usage.js";
import { usageHint } from "../../reader/usage-html.js";

export type WorkspaceTab = "library" | "recent" | "queue";
export interface WorkspaceState {
  selectedJob?: string;
  session?: BridgeSession; entries: LibraryEntry[]; tab: WorkspaceTab; opened: boolean;
  query: string; message: string; connected: boolean; busy: Set<string>; pendingConcurrency?: number;
}
export interface WorkspaceActions {
  show(tab: WorkspaceTab): void; close(): void; search(value: string): void;
  openBook(id: string): void; complete(id: string, completed: boolean): void;
  task(id: string, action: "cancel" | "retry" | "prioritize", from?: "auto" | "review"): void;
  versions?: VersionActions;
  selectJob?: (id?: string) => void;
  pause(): void; concurrency(value: number): void;
}
const statusNames: Record<BridgeJob["status"], string> = {
  queued: "等待中", running: "运行中", complete: "已完成", failed: "失败", cancelled: "已取消", interrupted: "已中断",
};
const date = (value?: string): string => value ? new Date(value).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
export function sortWorkspaceJobs(jobs: BridgeJob[]): BridgeJob[] {
  const rank = (status: BridgeJob["status"]) => status === "running" ? 0 : status === "queued" ? 1 : 2;
  return [...jobs].sort((a, b) => rank(a.status) - rank(b.status) ||
    (a.status === "queued" && b.status === "queued" ? (a.position ?? 0) - (b.position ?? 0) : (b.createdAt ?? "").localeCompare(a.createdAt ?? "")));
}

export function TaskCard({ job, book, editable, busy, actions, detailed = false }: {
  job: BridgeJob; detailed?: boolean; book?: LibraryEntry; editable: boolean; busy: boolean; actions: WorkspaceActions;
}) {
  const active = job.status === "running" || job.status === "queued";
  const seconds = job.startedAt ? Math.max(0, Math.round((Date.parse(job.endedAt ?? new Date().toISOString()) - Date.parse(job.startedAt)) / 1000)) : undefined;
  return <article className="workspace-item" data-job-id={job.id}>
    <div className="workspace-item-head"><h3>{book?.title ?? job.label ?? job.id}</h3><span className={`task-badge task-${job.status}`}>{statusNames[job.status]}{job.position ? ` #${job.position}` : ""}</span></div>
    <p className="workspace-meta">{date(job.createdAt)}{seconds === undefined ? "" : ` · ${seconds} 秒`}{job.attempts ? ` · 第 ${job.attempts} 次执行` : ""}{job.reused ? " · 复用已有结果" : ""}{" "}<span className="task-token-usage" data-token-usage title={usageHint} hidden={!job.piUsage && !active}>{formatTokenUsage(job.piUsage)}</span></p>
    <p className="task-stage">{job.error ?? job.logs.at(-1) ?? ""}</p>
    <div className="workspace-actions">
      {!detailed && actions.selectJob && <button onClick={() => actions.selectJob?.(job.id)}>任务详情</button>}
      {job.libraryId && <button data-book-id={job.libraryId} onClick={() => actions.openBook(job.libraryId!)}>阅读解读 ↗</button>}
      {editable && active && <button data-task-action="cancel" data-task-id={job.id} disabled={busy} onClick={() => actions.task(job.id, "cancel")}>取消</button>}
      {editable && job.status === "queued" && <button data-task-action="prioritize" data-task-id={job.id} disabled={busy} onClick={() => actions.task(job.id, "prioritize")}>移到队首</button>}
      {editable && ["failed", "cancelled", "interrupted"].includes(job.status) && <button data-task-action="retry" data-task-id={job.id} disabled={busy} onClick={() => actions.task(job.id, "retry")}>重试</button>}
      {editable && job.failure?.code === "review" && job.status === "failed" && <button disabled={busy} onClick={() => actions.task(job.id, "retry", "review")}>从审查继续</button>}
    </div>
    <TaskDetails job={job} expanded={detailed} />
    <details data-job-log={job.id}><summary>查看日志</summary><pre>{job.logs.join("\n")}</pre></details>
  </article>;
}

export function LibraryCard({ book, busy, actions }: { book: LibraryEntry; busy: boolean; actions: WorkspaceActions }) {
  return <article className="workspace-item" data-library-id={book.id}>
    <div className="workspace-item-head"><h3>{book.title}</h3><span className="task-badge">{book.completed ? "已读" : book.lastReadAt ? "阅读中" : "未读"}</span></div>
    <p className="workspace-paper-title">{book.paperTitle}</p>
    <p className="workspace-meta">{book.authors.join(" · ")}{book.authors.length ? " · " : ""}{book.language === "zh" ? "中文" : "English"} · {book.minutes} 分钟{book.lastReadAt ? ` · 最近阅读 ${date(book.lastReadAt)}` : ` · 加入 ${date(book.addedAt)}`}</p>
    {book.concepts.length > 0 && <p className="workspace-concepts">{book.concepts.join(" · ")}</p>}
    {book.position && <p className="reading-location">上次读到 {book.position.label ?? book.position.anchor} · {Math.round(book.position.progress * 100)}%</p>}
    <div className="workspace-actions">
      <button data-book-id={book.id} onClick={() => actions.openBook(book.id)}>{book.position && !book.completed ? "继续阅读" : "打开解读"} ↗</button>
      <button data-reading-complete={book.id} data-completed={!book.completed} disabled={busy} onClick={() => actions.complete(book.id, !book.completed)}>{book.completed ? "标记未读" : "标记已读"}</button>
    </div>
    <VersionHistory id={book.id} actions={actions.versions} />
  </article>;
}

export function WorkspaceView({ state, actions }: { state: WorkspaceState; actions: WorkspaceActions }) {
  const { session, entries, tab } = state;
  const queue = session?.queue ?? { running: 0, waiting: 0, concurrency: 2, paused: false };
  const editable = !!session?.generate && state.connected;
  const summary = tab === "queue" ? `运行中 ${queue.running} · 等待 ${queue.waiting}${queue.paused ? " · 已暂停启动" : ""}` : `${entries.length} 份${tab === "recent" ? "阅读记录" : "本地解读"}`;
  const empty = state.query ? "没有匹配的论文。" : tab === "recent" ? "开始阅读后，会在这里保存阅读位置。" : "书架还是空的。生成或打开解读后会加入书架；也可用 vispaper library 加入已有输出目录。";
  return <>
    {session?.service && <p className="service-meta">本机 Agent · v{session.service.version} · {session.pipeline.analysis} / {session.pipeline.narrative} / {session.pipeline.review ?? "未启用审查"}</p>}
    <div className="workspace-nav" role="tablist" aria-label="本地工作区">
      {([ ["library", "我的论文"], ["recent", "最近阅读"], ["queue", "任务队列"] ] as const).map(([value, label]) =>
        <button key={value} role="tab" data-workspace-tab={value} aria-selected={tab === value} aria-controls="workspace-content" onClick={() => actions.show(value)}>{label}{value === "queue" && <> <span id="queue-tab-count">{queue.running + queue.waiting}</span></>}</button>)}
    </div>
    <div id="workspace-content" hidden={!state.opened}>
      <div className="workspace-toolbar"><p id="workspace-summary" aria-live="polite">{summary}</p><button id="workspace-close" aria-label="收起本地工作区" onClick={actions.close}>收起 ↑</button></div>
      <input id="library-search" type="search" placeholder="搜索标题、作者、核心概念…" aria-label="搜索本地论文" hidden={tab === "queue"} value={state.query} onChange={event => actions.search(event.currentTarget.value)} />
      <div id="queue-controls" hidden={tab !== "queue" || !session?.generate}>
        <label>同时执行 <select id="queue-concurrency" aria-label="论文任务并发数" disabled={!editable || state.busy.has("queue:concurrency")} value={state.pendingConcurrency ?? queue.concurrency} onChange={event => actions.concurrency(Number(event.currentTarget.value))}>{[1, 2, 3, 4, 5, 6, 7, 8].map(value => <option key={value}>{value}</option>)}</select> 篇</label>
        <button id="queue-pause" disabled={!editable || state.busy.has("queue:pause")} onClick={actions.pause}>{queue.paused ? "继续队列" : "暂停启动新任务"}</button>
      </div>
      <p id="workspace-status" role="status" aria-live="polite">{session?.queue.error ?? state.message}</p>
      {tab === "queue" && state.selectedJob && <button className="task-back" onClick={() => actions.selectJob?.()}>← 返回任务队列</button>}
      <div id="workspace-list">{tab === "queue" ? (session?.jobs.length ? sortWorkspaceJobs(session.jobs).filter(job => !state.selectedJob || job.id === state.selectedJob).map(job => <TaskCard detailed={!!state.selectedJob} key={job.id} job={job} book={entries.find(book => book.id === job.libraryId)} editable={editable} busy={state.busy.has(`task:${job.id}`)} actions={actions} />) : <p className="workspace-empty">还没有创建任务。可在上方一次添加多个论文链接或 PDF。</p>) : (entries.length ? entries.map(book => <LibraryCard key={book.id} book={book} busy={!state.connected || state.busy.has(`book:${book.id}`)} actions={actions} />) : <p className="workspace-empty">{empty}</p>)}</div>
    </div>
  </>;
}
