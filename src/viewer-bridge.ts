import { parseConnection, type BridgeConnection, type BridgeJob, type BridgeSession, type LibraryEntry, type ReadingPosition } from "./bridge-protocol.js";
import type { Report } from "./schema.js";
import type { Concept } from "./background-schema.js";
import { mountWorkspace } from "./viewer-workspace.js";
import { readViewerLocation } from "./viewer-location.js";
import type { PiUsageSummary } from "./usage.js";
import { updateTokenUsage } from "./usage-html.js";

type OpenReport = (read: () => Promise<string>, label: string, libraryId?: string) => Promise<boolean>;
export function mountBridge(openReport: OpenReport) {
  const panel = document.querySelector<HTMLDetailsElement>("#bridge-panel")!;
  const summary = panel.querySelector("summary")!;
  const message = document.querySelector<HTMLElement>("#bridge-status")!;
  const connectForm = document.querySelector<HTMLFormElement>("#bridge-connect")!;
  const connectInput = document.querySelector<HTMLInputElement>("#bridge-link")!;
  const form = document.querySelector<HTMLFormElement>("#generate-form")!;
  const submit = document.querySelector<HTMLButtonElement>("#generate-submit")!;
  const cancel = document.querySelector<HTMLButtonElement>("#generate-cancel")!;
  const logs = document.querySelector<HTMLElement>("#bridge-logs")!;
  const usageLine = document.querySelector<HTMLElement>("#bridge-usage");
  const route = document.querySelector<HTMLElement>("#bridge-route")!;
  const file = document.querySelector<HTMLInputElement>("#paper-file")!;
  let connection: BridgeConnection | undefined, generate = false, epoch = 0, job: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined, pollRequest = 0;
  const trackedBooks = new WeakMap<Report, { connection: BridgeConnection; id: string }>();
  async function api(path: string, init: RequestInit = {}, selected = connection): Promise<Response> {
    if (!selected) throw new Error("请先连接本机 CLI。");
    let response: Response;
    try {
      response = await fetch(`${selected.endpoint}/v1/${path}`, { ...init,
        headers: { ...init.headers, Authorization: `Bearer ${selected.token}` }, credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(init.method === "POST" ? 120000 : 15000) });
    } catch { throw new Error("无法连接本机 CLI。请确认桥接服务仍在运行；如浏览器询问，请允许此网站访问本地网络。也可打开终端中的本机 Viewer 链接。"); }
    if (!response.ok) { const body = await response.json().catch(() => ({})) as { error?: string }; throw new Error(body.error ?? `桥接请求失败 (${response.status})`); }
    return response;
  }
  const workspace = mountWorkspace(api, async (id, label) => {
    if (!await openReport(async () => (await api(`library/${id}/report`)).text(), label, id)) throw new Error("解读无法打开，请查看导入错误。");
  });
  function busy(value: boolean): void { submit.disabled = value; }
  async function poll(current: number): Promise<void> {
    const sequence = ++pollRequest;
    try {
      const session = await (await api("session")).json() as BridgeSession;
      if (current !== epoch || sequence !== pollRequest) return;
      await workspace.update(session);
      if (current !== epoch || sequence !== pollRequest) return;
      const selected = session.jobs.find(item => item.id === job);
      if (selected) {
        updateTokenUsage(usageLine, selected.piUsage, ["running", "queued"].includes(selected.status));
        logs.textContent = selected.logs.filter(line => !line.startsWith("Required skills:")).join("\n"); logs.scrollTop = logs.scrollHeight;
        cancel.hidden = !generate || !["queued", "running"].includes(selected.status); cancel.disabled = false;
      }
      timer = setTimeout(() => void poll(current), session.queue.running + session.queue.waiting ? 1500 : 5000);
    } catch (error) {
      if (current !== epoch) return;
      generate = false; form.hidden = true; connectForm.hidden = false;
      message.textContent = error instanceof Error ? error.message : String(error); workspace.disconnected();
      document.dispatchEvent(new CustomEvent("vispaper-connection", { detail: false }));
    }
  }
  async function connect(next: BridgeConnection): Promise<void> {
    const destination = readViewerLocation(location.search);
    epoch++; clearTimeout(timer); job = undefined; connection = next; generate = false;
    updateTokenUsage(usageLine); logs.textContent = "";
    connectForm.hidden = false; form.hidden = true;
    document.dispatchEvent(new CustomEvent("vispaper-connection", { detail: false }));
    const current = epoch; panel.open = true; message.textContent = "正在连接本机 CLI…";
    try {
      const session = await (await api("session")).json() as BridgeSession;
      if (current !== epoch) return;
      if (session.protocol !== 2) throw new Error("此功能需要新版本机桥接，请更新 VisPaper CLI 后重新连接。");
      generate = session.generate; connectForm.hidden = true; form.hidden = !generate;
      route.textContent = `摘录 ${session.pipeline.excerpts} · 分析 ${session.pipeline.analysis} · 讲解 ${session.pipeline.narrative} · 审查 ${session.pipeline.review ?? "关闭"}`;
      for (const key of ["audience", "minutes", "language"] as const) (form.elements.namedItem(key) as HTMLInputElement).value = String(session.reader[key]);
      message.textContent = generate ? "本机 Agent 已连接 · 任务可排队执行，完成后加入书架" : "本机书架已连接 · 阅读模式";
      summary.textContent = generate ? "本机 Agent 已连接 · 创建任务" : "本机书架 · 连接信息";
      cancel.hidden = true; busy(false);
      await workspace.update(session);
      if (current !== epoch) return;
      document.dispatchEvent(new CustomEvent("vispaper-connection", { detail: true }));
      if (next.report) {
        if (await openReport(async () => (await api(`reports/${next.report}`)).text(), "本机解读", session.initialLibraryId)) { panel.open = false; workspace.hide(); }
      } else if (destination.book) {
        panel.open = false;
        if (!await openReport(async () => (await api(`library/${destination.book}/report`)).text(), "上次阅读的解读", destination.book)) workspace.show("library");
      } else { panel.open = false; workspace.show(destination.tab ?? "library"); }
      timer = setTimeout(() => void poll(current), 1000);
    } catch (error) {
      if (current !== epoch) return;
      generate = false; form.hidden = true; connectForm.hidden = false; message.textContent = error instanceof Error ? error.message : String(error);
      document.dispatchEvent(new CustomEvent("vispaper-connection", { detail: false }));
    }
  }
  connectForm.addEventListener("submit", event => {
    event.preventDefault();
    try { const parsed = parseConnection(new URL(connectInput.value).hash); if (!parsed) throw new Error("请粘贴 vispaper web 或 vispaper bridge 输出的完整 Viewer 链接。"); connectInput.value = ""; void connect(parsed); }
    catch (error) { message.textContent = String(error); }
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    const data = new FormData(form), files = [...(file.files ?? [])];
    const urls = String(data.get("url")).split(/\r?\n/).map(value => value.trim()).filter(Boolean);
    if (!files.length && !urls.length) { message.textContent = "请填写论文链接或选择 PDF。"; return; }
    const reader = { audience: String(data.get("audience")), minutes: Number(data.get("minutes")), language: String(data.get("language")) };
    busy(true); const current = epoch;
    void (async () => {
      let accepted = 0; const errors: string[] = [];
      const submissions: (() => Promise<Response>)[] = files.length ? files.map(selected => async () => {
        if (selected.size > 60 * 1024 * 1024) throw new Error(`${selected.name} 超过 60 MiB`);
        return api(`jobs?${new URLSearchParams(Object.entries(reader).map(([key, value]) => [key, String(value)]))}`, { method: "POST", headers: { "Content-Type": "application/pdf" }, body: selected });
      }) : urls.map(url => () => api("jobs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...reader, url }) }));
      for (const send of submissions) {
        if (current !== epoch) break;
        try { const result = await (await send()).json() as BridgeJob; job = result.id; accepted++; }
        catch (error) { errors.push(error instanceof Error ? error.message : String(error)); }
      }
      if (current !== epoch) return;
      busy(false); message.textContent = `${accepted ? `已提交 ${accepted} 个任务。` : ""}${errors.join("；")}`;
      if (accepted) { workspace.show("queue"); clearTimeout(timer); void poll(current); }
    })();
  });
  cancel.addEventListener("click", () => { if (job) void api(`jobs/${job}`, { method: "DELETE" }).catch(error => { message.textContent = String(error); }); });
  function connectFromHash(): boolean {
    try {
      const initial = parseConnection(location.hash);
      if (initial) { history.replaceState(null, "", location.pathname + location.search); void connect(initial); return true; }
    } catch (error) { history.replaceState(null, "", location.pathname + location.search); panel.open = true; message.textContent = String(error); return true; }
    return false;
  }
  async function connectLocal(): Promise<void> {
    if (location.protocol !== "http:" || location.hostname !== "127.0.0.1" || location.pathname !== "/viewer/") return;
    const current = epoch;
    try {
      const response = await fetch(new URL("connection.json", location.href), { credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(5000) });
      if (!response.ok) return;
      const value = await response.json() as BridgeConnection;
      const initial = parseConnection(new URLSearchParams({ bridge: value.endpoint, token: value.token, ...(value.report ? { report: value.report } : {}) }).toString());
      if (!initial || initial.endpoint !== location.origin || current !== epoch) return;
      const destination = readViewerLocation(location.search);
      if (destination.book || destination.tab) delete initial.report;
      await connect(initial);
    } catch { /* A standalone static Viewer has no local connection endpoint. */ }
  }
  window.addEventListener("hashchange", connectFromHash);
  if (!connectFromHash()) void connectLocal();
  return {
    hideWorkspace: workspace.hide,
    canGenerate: () => !!connection && generate,
    connected: () => !!connection && connectForm.hidden,
    async trackReport(report: Report, libraryId?: string): Promise<LibraryEntry | undefined> {
      if (!connection || !connectForm.hidden) return;
      const selected = connection;
      try {
        const entry: LibraryEntry = libraryId ? { id: libraryId } as LibraryEntry
          : await (await api("library", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(report) }, selected)).json() as LibraryEntry;
        const opened = await (await api(`library/${entry.id}/reading`, { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"opened":true}' }, selected)).json() as LibraryEntry;
        if (connection !== selected) return;
        trackedBooks.set(report, { connection: selected, id: entry.id });
        void workspace.refresh(); return opened;
      } catch (error) { message.textContent = `解读可继续阅读；书架记录暂未保存：${String(error)}`; }
    },
    async saveReading(id: string, position: ReadingPosition, completed?: boolean, keepalive = false): Promise<LibraryEntry | undefined> {
      if (!connection || !connectForm.hidden) return;
      const entry = await (await api(`library/${id}/reading`, { method: "POST", keepalive, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ position, ...(completed !== undefined ? { completed } : {}) }) })).json() as LibraryEntry;
      return entry;
    },
    async enrich(report: Report, index: number, progress: (text: string) => void, signal: AbortSignal, onUsage?: (usage: PiUsageSummary) => void): Promise<string> {
      if (!connection || !generate) throw new Error("请先连接本机 Agent。");
      const selected = connection, current = epoch;
      let id: string | undefined;
      const cancelTask = (): void => { if (id) void api(`jobs/${id}`, { method: "DELETE" }, selected).catch(() => {}); };
      const check = (): void => {
        if (signal.aborted || current !== epoch) { cancelTask(); signal.throwIfAborted(); throw new Error("本机连接已更换。"); }
      };
      signal.addEventListener("abort", cancelTask, { once: true });
      try {
        check();
        let entry = trackedBooks.get(report);
        if (!entry || entry.connection !== selected) {
          const saved = await (await api("library", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(report) }, selected)).json() as LibraryEntry;
          check(); entry = { connection: selected, id: saved.id }; trackedBooks.set(report, entry);
        }
        let result = await (await api("prerequisites", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ libraryId: entry.id, index }) }, selected)).json() as BridgeJob;
        id = result.id; check();
        if (result.piUsage) onUsage?.(result.piUsage);
        while (result.status === "running" || result.status === "queued") {
          progress(result.status === "queued" ? `正在排队${result.position ? `，位置 ${result.position}` : ""}…` : result.logs.at(-1) ?? "正在补充解释…");
          await new Promise(resolve => setTimeout(resolve, 1200)); check();
          result = await (await api(`jobs/${id}`, {}, selected)).json() as BridgeJob;
          check(); if (result.piUsage) onUsage?.(result.piUsage);
        }
        check();
        if (result.status !== "complete") throw new Error(result.status === "cancelled" ? "任务已取消。" : result.error ?? "补充解释失败。");
        const text = await (await api(`reports/${id}`, {}, selected)).text(); check();
        void workspace.refresh(); return text;
      } finally { signal.removeEventListener("abort", cancelTask); }
    },
    async explain(report: Report, concept: Concept, progress: (text: string) => void, signal: AbortSignal, onUsage?: (usage: PiUsageSummary) => void): Promise<string> {
      if (!connection || !generate) throw new Error("请先连接本机 Agent。");
      const source = report.version === 2 ? report.background?.sources.find(source => source.id === concept.paperSourceId) : undefined;
      if (!source) throw new Error("尚未取得可核对的原论文。");
      const selected = connection, current = epoch;
      let id: string | undefined;
      const cancelTask = (): void => { if (id) void api(`jobs/${id}`, { method: "DELETE" }, selected).catch(() => {}); };
      signal.addEventListener("abort", cancelTask, { once: true });
      try {
        signal.throwIfAborted();
        const readingContext = { parentTitle: report.narrative.title, parentSha256: report.source.sha256, conceptId: concept.id, conceptTerm: concept.term };
        const created = await (await api("jobs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: source.url, ...report.reader, readingContext }) }, selected)).json() as BridgeJob;
        id = created.id;
        if (signal.aborted || current !== epoch) { cancelTask(); throw new Error("任务连接已取消或更换。"); }
        if (created.piUsage) onUsage?.(created.piUsage);
        let result = created;
        while (result.status === "running" || result.status === "queued") {
          signal.throwIfAborted();
          if (current !== epoch) { cancelTask(); throw new Error("本机连接已更换。"); }
          progress(result.status === "queued" ? `正在排队${result.position ? `，位置 ${result.position}` : ""}…` : result.logs.at(-1) ?? "正在生成原论文解读…");
          await new Promise(resolve => setTimeout(resolve, 1200)); signal.throwIfAborted();
          result = await (await api(`jobs/${id}`, {}, selected)).json() as BridgeJob;
          if (current !== epoch) { cancelTask(); throw new Error("本机连接已更换。"); }
          signal.throwIfAborted(); if (result.piUsage) onUsage?.(result.piUsage);
        }
        if (result.status !== "complete") throw new Error(result.status === "cancelled" ? "任务已取消。" : result.error ?? "原论文解读失败。");
        const value = await (await api(`reports/${id}`, {}, selected)).json() as Report;
        if (value.version === 2) value.readingContext = readingContext;
        signal.throwIfAborted(); return JSON.stringify(value);
      } finally { signal.removeEventListener("abort", cancelTask); }
    },
  };
}
