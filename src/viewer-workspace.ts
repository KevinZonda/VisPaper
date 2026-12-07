import type { BridgeSession, LibraryEntry } from "./bridge-protocol.js";
import { escapeHTML as e } from "./format.js";
import { replaceViewerLocation, type ViewerLocation } from "./viewer-location.js";
import { renderTokenUsage } from "./usage-html.js";

export type WorkspaceAPI = (path: string, init?: RequestInit) => Promise<Response>;
export function mountWorkspace(api: WorkspaceAPI, open: (id: string, label: string) => Promise<void>) {
  const panel = document.querySelector<HTMLElement>("#workspace-panel")!;
  const content = document.querySelector<HTMLElement>("#workspace-content")!;
  const list = document.querySelector<HTMLElement>("#workspace-list")!;
  const summary = document.querySelector<HTMLElement>("#workspace-summary")!;
  const message = document.querySelector<HTMLElement>("#workspace-status")!;
  const search = document.querySelector<HTMLInputElement>("#library-search")!;
  const controls = document.querySelector<HTMLElement>("#queue-controls")!;
  const pause = document.querySelector<HTMLButtonElement>("#queue-pause")!;
  const concurrency = document.querySelector<HTMLSelectElement>("#queue-concurrency")!;
  let session: BridgeSession | undefined, entries: LibraryEntry[] = [], tab: NonNullable<ViewerLocation["tab"]> = "library", request = 0, last = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const statusNames = { queued: "等待中", running: "运行中", complete: "已完成", failed: "失败", cancelled: "已取消", interrupted: "已中断" };
  const date = (value?: string) => value ? new Date(value).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
  function render(): void {
    if (!session) return;
    controls.hidden = tab !== "queue" || !session.generate;
    search.hidden = tab === "queue";
    pause.textContent = session.queue.paused ? "继续队列" : "暂停启动新任务";
    if (document.activeElement !== concurrency) concurrency.value = String(session.queue.concurrency);
    summary.textContent = tab === "queue" ? `运行中 ${session.queue.running} · 等待 ${session.queue.waiting}${session.queue.paused ? " · 已暂停启动" : ""}` : `${entries.length} 份${tab === "recent" ? "阅读记录" : "本地解读"}`;
    document.querySelector("#queue-tab-count")!.textContent = String(session.queue.running + session.queue.waiting);
    let html = "";
    if (tab === "queue") {
      const jobs = [...session.jobs].sort((a, b) => {
        const rank = (status: string) => status === "running" ? 0 : status === "queued" ? 1 : 2;
        return rank(a.status) - rank(b.status) || (a.status === "queued" && b.status === "queued" ? (a.position ?? 0) - (b.position ?? 0) : (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
      });
      html = jobs.map(job => {
        const book = entries.find(entry => entry.id === job.libraryId);
        return `<article class="workspace-item" data-job-id="${e(job.id)}"><div class="workspace-item-head"><h3>${e(book?.title ?? job.label ?? job.id)}</h3><span class="task-badge task-${job.status}">${statusNames[job.status]}${job.position ? ` #${job.position}` : ""}</span></div><p class="workspace-meta">${date(job.createdAt)}${job.startedAt ? ` · ${Math.max(0, Math.round((Date.parse(job.endedAt ?? new Date().toISOString()) - Date.parse(job.startedAt)) / 1000))} 秒` : ""}${job.attempts ? ` · 第 ${job.attempts} 次执行` : ""}${job.reused ? " · 复用已有结果" : ""}</p>${renderTokenUsage(job.piUsage, ["running", "queued"].includes(job.status))}<p class="task-stage">${e(job.error ?? job.logs.at(-1) ?? "")}</p><div class="workspace-actions">${job.libraryId ? `<button data-book-id="${e(job.libraryId)}">阅读解读 ↗</button>` : ""}${session!.generate && (job.status === "queued" || job.status === "running") ? `<button data-task-action="cancel" data-task-id="${e(job.id)}">取消</button>` : ""}${session!.generate && job.status === "queued" ? `<button data-task-action="prioritize" data-task-id="${e(job.id)}">移到队首</button>` : ""}${session!.generate && ["failed", "cancelled", "interrupted"].includes(job.status) ? `<button data-task-action="retry" data-task-id="${e(job.id)}">重试</button>` : ""}</div><details data-job-log="${e(job.id)}"><summary>查看日志</summary><pre>${e(job.logs.join("\n"))}</pre></details></article>`;
      }).join("") || '<p class="workspace-empty">还没有创建任务。可在上方一次添加多个论文链接或 PDF。</p>';
    } else {
      html = entries.map(book => `<article class="workspace-item" data-library-id="${e(book.id)}"><div class="workspace-item-head"><h3>${e(book.title)}</h3><span class="task-badge">${book.completed ? "已读" : book.lastReadAt ? "阅读中" : "未读"}</span></div><p class="workspace-paper-title">${e(book.paperTitle)}</p><p class="workspace-meta">${e(book.authors.join(" · "))}${book.authors.length ? " · " : ""}${book.language === "zh" ? "中文" : "English"} · ${book.minutes} 分钟${book.lastReadAt ? ` · 最近阅读 ${date(book.lastReadAt)}` : ` · 加入 ${date(book.addedAt)}`}</p>${book.concepts.length ? `<p class="workspace-concepts">${book.concepts.map(e).join(" · ")}</p>` : ""}${book.position ? `<p class="reading-location">上次读到 ${e(book.position.label ?? book.position.anchor)} · ${Math.round(book.position.progress * 100)}%</p>` : ""}<div class="workspace-actions"><button data-book-id="${e(book.id)}">${book.position && !book.completed ? "继续阅读" : "打开解读"} ↗</button><button data-reading-complete="${e(book.id)}" data-completed="${!book.completed}">${book.completed ? "标记未读" : "标记已读"}</button></div></article>`).join("") || `<p class="workspace-empty">${search.value ? "没有匹配的论文。" : tab === "recent" ? "开始阅读后，会在这里保存阅读位置。" : "书架还是空的。生成或打开解读后会加入书架；也可用 vispaper library 加入已有输出目录。"}</p>`;
    }
    if (html !== last) {
      const expanded = [...list.querySelectorAll<HTMLDetailsElement>("details[open]")].map(element => element.dataset.jobLog);
      list.innerHTML = html; last = html;
      for (const element of list.querySelectorAll<HTMLDetailsElement>("details[data-job-log]")) element.open = expanded.includes(element.dataset.jobLog);
    }
    if (session.queue.error) message.textContent = session.queue.error;
  }
  async function refresh(): Promise<void> {
    if (!session) return;
    const current = ++request;
    try {
      const response = await api(`library?${new URLSearchParams({ q: search.value, recent: tab === "recent" ? "1" : "0" })}`);
      const result = await response.json() as { entries: LibraryEntry[] };
      if (current !== request) return;
      entries = result.entries; message.textContent = session.queue.error ?? ""; render();
    } catch (error) { if (current === request) message.textContent = String(error); }
  }
  function show(next = tab): void {
    document.dispatchEvent(new CustomEvent("vispaper-workspace", { detail: { open: true } }));
    tab = next; content.hidden = false; search.value = ""; last = "";
    replaceViewerLocation({ tab }, "");
    panel.querySelectorAll<HTMLButtonElement>("[data-workspace-tab]").forEach(button => button.setAttribute("aria-selected", String(button.dataset.workspaceTab === tab)));
    void refresh(); panel.scrollIntoView({ behavior: "instant", block: "start" });
  }
  panel.addEventListener("click", event => {
    const target = (event.target instanceof Element ? event.target : null)?.closest<HTMLButtonElement>("button");
    if (!target) return;
    if (target.dataset.workspaceTab === "library" || target.dataset.workspaceTab === "recent" || target.dataset.workspaceTab === "queue") { show(target.dataset.workspaceTab); return; }
    if (target.id === "workspace-close") {
      content.hidden = true;
      document.dispatchEvent(new CustomEvent("vispaper-workspace", { detail: { open: false, restore: true } })); return;
    }
    if (target.dataset.bookId) {
      const id = target.dataset.bookId, label = entries.find(entry => entry.id === id)?.title ?? "本地解读";
      content.hidden = true;
      void open(id, label).then(() => {
        document.dispatchEvent(new CustomEvent("vispaper-workspace", { detail: { open: false, restore: false } }));
      }).catch(error => { content.hidden = false; message.textContent = String(error); }); return;
    }
    const task = target.dataset.taskId, action = target.dataset.taskAction;
    const operation = task && action ? api(action === "cancel" ? `jobs/${task}` : `jobs/${task}/${action}`, { method: action === "cancel" ? "DELETE" : "POST" })
      : target.dataset.readingComplete ? api(`library/${target.dataset.readingComplete}/reading`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ completed: target.dataset.completed === "true" }) }) : undefined;
    if (operation) {
      target.disabled = true;
      void operation.then(async () => { session = await (await api("session")).json() as BridgeSession; await refresh(); })
        .catch(error => { message.textContent = String(error); target.disabled = false; });
    }
  });
  search.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => void refresh(), 180); });
  pause.addEventListener("click", () => {
    if (!session) return;
    void api("queue", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ paused: !session.queue.paused }) })
      .then(async () => { session = await (await api("session")).json() as BridgeSession; render(); }).catch(error => { message.textContent = String(error); });
  });
  concurrency.addEventListener("change", () => {
    void api("queue", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ concurrency: Number(concurrency.value) }) })
      .then(async () => { session = await (await api("session")).json() as BridgeSession; render(); }).catch(error => { message.textContent = String(error); });
  });
  document.addEventListener("click", event => { if ((event.target instanceof Element ? event.target : null)?.closest("[data-open-library]")) show("library"); });
  return {
    show, refresh, hide: () => { content.hidden = true; document.dispatchEvent(new CustomEvent("vispaper-workspace", { detail: { open: false, restore: false } })); },
    async update(next: BridgeSession): Promise<void> { session = next; panel.hidden = false; render(); if (!content.hidden) await refresh(); },
    disconnected: () => { request++; message.textContent = "本机服务已断开。当前解读仍可阅读，重新连接后可查询书架和队列。"; },
  };
}
