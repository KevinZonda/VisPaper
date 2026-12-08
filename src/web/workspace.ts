import type { ReportVersion, ReportComparison } from "../core/report-diff.js";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import type { BridgeSession, LibraryEntry } from "../core/bridge-protocol.js";
import { replaceViewerLocation } from "./location.js";
import { WorkspaceView, type WorkspaceState, type WorkspaceTab } from "./components/workspace.js";

export type WorkspaceAPI = (path: string, init?: RequestInit) => Promise<Response>;

/** Owns the workspace host; report rendering stays in its own subtree. */
export function mountWorkspace(api: WorkspaceAPI, open: (id: string, label: string) => Promise<void>) {
  const panel = document.querySelector<HTMLElement>("#workspace-panel");
  if (!panel) throw new Error("Missing workspace-panel host");
  const root = createRoot(panel), controller = new AbortController();
  let state: WorkspaceState = { entries: [], tab: "library", opened: false, query: "", message: "", connected: false, busy: new Set() };
  let request = 0, epoch = 0, disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const patch = (value: Partial<WorkspaceState>): void => {
    if (disposed) return;
    state = { ...state, ...value };
    flushSync(() => root.render(createElement(WorkspaceView, { state, actions })));
  };
  async function refresh(): Promise<void> {
    if (!state.session || disposed) return;
    const current = ++request;
    try {
      const response = await api(`library?${new URLSearchParams({ q: state.query, recent: state.tab === "recent" ? "1" : "0" })}`);
      const result = await response.json() as { entries: LibraryEntry[] };
      if (current !== request || disposed) return;
      patch({ entries: result.entries, message: state.session?.queue.error ?? "" });
    } catch (error) { if (current === request) patch({ message: String(error) }); }
  }
  function show(next: WorkspaceTab = state.tab): void {
    document.dispatchEvent(new CustomEvent("vispaper-workspace", { detail: { open: true } }));
    clearTimeout(timer);
    patch({ tab: next, opened: true, query: "", selectedJob: undefined });
    replaceViewerLocation({ tab: next }, "");
    void refresh(); panel!.scrollIntoView({ behavior: "instant", block: "start" });
  }
  function showJob(id?: string): void {
    show("queue"); patch({ selectedJob: id }); replaceViewerLocation({ tab: "queue", ...(id ? { job: id } : {}) }, "");
  }
  function hide(restore = false): void {
    patch({ opened: false });
    document.dispatchEvent(new CustomEvent("vispaper-workspace", { detail: { open: false, restore } }));
  }
  async function operate(key: string, operation: () => Promise<Response>): Promise<void> {
    if (state.busy.has(key) || !state.connected) return;
    const current = epoch;
    patch({ busy: new Set([...state.busy, key]) });
    try {
      await operation();
      if (current !== epoch || disposed) return;
      const session = await (await api("session")).json() as BridgeSession;
      if (current !== epoch || disposed) return;
      patch({ session }); await refresh();
    } catch (error) { if (current === epoch) patch({ message: String(error) }); }
    finally {
      if (current === epoch) {
        const busy = new Set(state.busy); busy.delete(key);
        patch({ busy, ...(key === "queue:concurrency" ? { pendingConcurrency: undefined } : {}) });
      }
    }
  }
  const actions = {
    selectJob: showJob,
    versions: {
      async list(id: string) { return (await (await api(`library/${id}/versions`)).json() as { versions: ReportVersion[] }).versions; },
      async compare(id: string, version: ReportVersion) { return await (await api(`library/${id}/diff?${new URLSearchParams({ book: version.bookId, ...(version.revision ? { revision: version.revision } : {}) })}`)).json() as ReportComparison; },
    },
    show, close: () => hide(true),
    search(query: string): void {
      request++; patch({ query }); clearTimeout(timer); timer = setTimeout(() => void refresh(), 180);
    },
    openBook(id: string): void {
      const label = state.entries.find(entry => entry.id === id)?.title ?? "本地解读", current = epoch;
      patch({ opened: false });
      void open(id, label).then(() => { if (current === epoch && !disposed) hide(); })
        .catch(error => { if (current === epoch) patch({ opened: true, message: String(error) }); });
    },
    complete(id: string, completed: boolean): void {
      void operate(`book:${id}`, () => api(`library/${id}/reading`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ completed }) }));
    },
    task(id: string, action: "cancel" | "retry" | "prioritize", from?: "auto" | "review"): void {
      void operate(`task:${id}`, () => api(action === "cancel" ? `jobs/${id}` : `jobs/${id}/${action}`, { method: action === "cancel" ? "DELETE" : "POST", ...(from ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ from }) } : {}) }));
    },
    pause(): void {
      if (!state.session) return;
      void operate("queue:pause", () => api("queue", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ paused: !state.session!.queue.paused }) }));
    },
    concurrency(value: number): void {
      patch({ pendingConcurrency: value });
      void operate("queue:concurrency", () => api("queue", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ concurrency: value }) }));
    },
  };
  patch({});
  document.addEventListener("click", event => {
    if ((event.target instanceof Element ? event.target : null)?.closest("[data-open-library]")) show("library");
  }, { signal: controller.signal });
  return {
    show, showJob, refresh, hide: () => hide(),
    async update(session: BridgeSession): Promise<void> {
      if (!state.connected) epoch++;
      panel.hidden = false; patch({ session, connected: true });
      if (state.opened) await refresh();
    },
    disconnected(): void {
      request++; epoch++;
      patch({ connected: false, busy: new Set(), pendingConcurrency: undefined,
        message: "本机服务已断开。当前解读仍可阅读，重新连接后可查询书架和队列。" });
    },
    dispose(): void {
      disposed = true; request++; epoch++; clearTimeout(timer); controller.abort(); root.unmount();
    },
  };
}
