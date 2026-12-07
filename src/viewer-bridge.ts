import { parseConnection, type BridgeConnection, type BridgeJob, type BridgeSession } from "./bridge-protocol.js";
import type { Report } from "./schema.js";
import type { Concept } from "./background-schema.js";

export function mountBridge(openReport: (read: () => Promise<string>, label: string) => Promise<boolean>) {
  const panel = document.querySelector<HTMLDetailsElement>("#bridge-panel")!;
  const summary = panel.querySelector("summary")!;
  const message = document.querySelector<HTMLElement>("#bridge-status")!;
  const connectForm = document.querySelector<HTMLFormElement>("#bridge-connect")!;
  const connectInput = document.querySelector<HTMLInputElement>("#bridge-link")!;
  const form = document.querySelector<HTMLFormElement>("#generate-form")!;
  const submit = document.querySelector<HTMLButtonElement>("#generate-submit")!;
  const cancel = document.querySelector<HTMLButtonElement>("#generate-cancel")!;
  const logs = document.querySelector<HTMLElement>("#bridge-logs")!;
  const route = document.querySelector<HTMLElement>("#bridge-route")!;
  const file = document.querySelector<HTMLInputElement>("#paper-file")!;
  let connection: BridgeConnection | undefined;
  let generate = false;
  let job: string | undefined;
  let epoch = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function api(path: string, init: RequestInit = {}, selected = connection): Promise<Response> {
    if (!selected) throw new Error("请先连接本机 CLI。");
    let response: Response;
    try {
      response = await fetch(`${selected.endpoint}/v1/${path}`, { ...init,
        headers: { ...init.headers, Authorization: `Bearer ${selected.token}` },
        credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(init.method === "POST" ? 120000 : 15000) });
    } catch {
      throw new Error("无法连接本机 CLI。请确认终端中的桥接服务仍在运行；如浏览器询问，请允许此网站访问本地网络。也可打开终端中的“本机 Viewer”链接。");
    }
    if (!response.ok) {
      const body = await response.json().catch(() => ({})) as { error?: string };
      throw new Error(body.error ?? `桥接请求失败 (${response.status})`);
    }
    return response;
  }
  function busy(value: boolean): void {
    for (const input of form.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select")) input.disabled = value;
    submit.disabled = value;
    cancel.hidden = !value;
    cancel.disabled = false;
  }
  async function poll(id: string, current: number): Promise<void> {
    try {
      const result = await (await api(`jobs/${id}`)).json() as BridgeJob;
      if (current !== epoch) return;
      logs.textContent = result.logs.filter(line => !line.startsWith("Required skills:")).map(line => line
        .replace("Extracting source text and preserving page images", "正在提取原文与页面图片")
        .replace(/^analysis:/, "分析：").replace(/^narrative:/, "讲解：").replace(/^review:/, "审查：")
        .replace("Exporting portable JSON", "正在打包讲解")).join("\n");
      logs.scrollTop = logs.scrollHeight;
      if (result.status === "running") {
        message.textContent = "正在本机生成讲解…";
        timer = setTimeout(() => void poll(id, current), 1500);
        return;
      }
      busy(false); job = undefined;
      if (result.status === "complete") {
        message.textContent = "生成完成，正在导入讲解。";
        const opened = await openReport(async () => (await api(`reports/${id}`)).text(), "本机生成的讲解");
        message.textContent = opened ? "已连接本机 CLI · 讲解已导入" : "讲解已生成，导入失败；请查看页面中的错误信息。";
        if (opened) panel.open = false;
      } else message.textContent = result.status === "cancelled" ? "任务已取消。" : `生成失败：${result.error ?? "请查看终端"}`;
    } catch (error) {
      if (current !== epoch) return;
      busy(false);
      message.textContent = error instanceof Error ? error.message : String(error);
      connectForm.hidden = false;
    }
  }
  async function connect(next: BridgeConnection): Promise<void> {
    epoch++; clearTimeout(timer); job = undefined;
    connection = next;
    generate = false;
    const current = epoch;
    panel.open = true; message.textContent = "正在连接本机 CLI…";
    try {
      const session = await (await api("session")).json() as BridgeSession;
      if (current !== epoch) return;
      if (session.protocol !== 1) throw new Error("桥接版本不兼容，请更新 VisPaper CLI。");
      generate = session.generate;
      connectForm.hidden = true;
      form.hidden = !session.generate;
      route.textContent = `摘录 ${session.pipeline.excerpts} · 分析 ${session.pipeline.analysis} · 讲解 ${session.pipeline.narrative} · 审查 ${session.pipeline.review ?? "关闭"}`;
      for (const key of ["audience", "minutes", "language"] as const) {
        (form.elements.namedItem(key) as HTMLInputElement).value = String(session.reader[key]);
      }
      message.textContent = session.generate ? "已连接本机 CLI · 使用本机配置生成讲解" : "已连接本机 CLI · 阅读模式";
      summary.textContent = session.generate ? "本机 CLI 已连接 · 生成新讲解" : "本机讲解 · 连接信息";
      const running = session.jobs.find(item => item.status === "running");
      busy(!!running);
      if (running) { job = running.id; void poll(job, current); }
      if (next.report && await openReport(async () => (await api(`reports/${next.report}`)).text(), "本机讲解")) panel.open = false;
    } catch (error) {
      if (current !== epoch) return;
      form.hidden = true; connectForm.hidden = false;
      message.textContent = error instanceof Error ? error.message : String(error);
    }
  }
  connectForm.addEventListener("submit", event => {
    event.preventDefault();
    try {
      const parsed = parseConnection(new URL(connectInput.value).hash);
      if (!parsed) throw new Error("请粘贴 vispaper bridge 输出的完整 Viewer 链接。");
      connectInput.value = "";
      void connect(parsed);
    } catch (error) { message.textContent = error instanceof Error ? error.message : String(error); }
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    const data = new FormData(form);
    const selected = file.files?.[0];
    if (selected && selected.size > 60 * 1024 * 1024) { message.textContent = "PDF 超过 60 MiB，请选择较小的文件。"; return; }
    const reader = { audience: String(data.get("audience")), minutes: Number(data.get("minutes")), language: String(data.get("language")) };
    busy(true); message.textContent = "正在提交到本机 CLI…"; logs.textContent = "";
    cancel.disabled = true;
    const current = epoch;
    void (async () => {
      try {
        const response = selected
          ? await api(`jobs?${new URLSearchParams(Object.entries(reader).map(([key, value]) => [key, String(value)]))}`, { method: "POST", headers: { "Content-Type": "application/pdf" }, body: selected })
          : await api("jobs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...reader, url: String(data.get("url")) }) });
        const result = await response.json() as BridgeJob;
        if (current !== epoch) return;
        job = result.id; cancel.disabled = false; void poll(job, current);
      } catch (error) {
        if (current !== epoch) return;
        busy(false); message.textContent = error instanceof Error ? error.message : String(error);
      }
    })();
  });
  cancel.addEventListener("click", () => {
    if (!job) return;
    cancel.disabled = true;
    void api(`jobs/${job}`, { method: "DELETE" }).catch(error => {
      cancel.disabled = false; message.textContent = String(error);
    });
  });
  function connectFromHash(): void {
    try {
      const initial = parseConnection(location.hash);
      if (initial) {
        // Keep the capability out of browser history and subsequent referrers.
        history.replaceState(null, "", location.pathname + location.search);
        void connect(initial);
      }
    } catch (error) {
      history.replaceState(null, "", location.pathname + location.search);
      panel.open = true; message.textContent = String(error);
    }
  }
  window.addEventListener("hashchange", connectFromHash);
  connectFromHash();
  return {
    canGenerate: () => !!connection && generate,
    async explain(report: Report, concept: Concept, progress: (text: string) => void, signal: AbortSignal): Promise<string> {
      if (!connection || !generate) throw new Error("请先运行 vispaper bridge 并连接本机 CLI。");
      if (job) throw new Error("已有任务运行中，请完成或取消后重试。");
      const source = report.version === 2 ? report.background?.sources.find(source => source.id === concept.paperSourceId) : undefined;
      if (!source) throw new Error("尚未取得可核对的原论文。");
      const selected = connection, current = epoch;
      let id: string | undefined;
      const cancelTask = (): void => { if (id) void api(`jobs/${id}`, { method: "DELETE" }, selected).catch(() => {}); };
      signal.addEventListener("abort", cancelTask, { once: true });
      busy(true);
      try {
        signal.throwIfAborted();
        const created = await (await api("jobs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
          url: source.url, ...report.reader,
          readingContext: { parentTitle: report.narrative.title, parentSha256: report.source.sha256, conceptId: concept.id, conceptTerm: concept.term },
        }) }, selected)).json() as BridgeJob;
        id = created.id; job = id;
        if (signal.aborted || current !== epoch) { cancelTask(); throw new Error("任务连接已取消或更换。"); }
        let result = created;
        while (result.status === "running") {
          signal.throwIfAborted();
          if (current !== epoch) { cancelTask(); throw new Error("本机连接已更换。"); }
          progress(result.logs.at(-1) ?? "正在生成原论文解读…");
          logs.textContent = result.logs.join("\n");
          await new Promise(resolve => setTimeout(resolve, 1200));
          signal.throwIfAborted();
          result = await (await api(`jobs/${id}`, {}, selected)).json() as BridgeJob;
        }
        if (result.status !== "complete") throw new Error(result.status === "cancelled" ? "任务已取消。" : result.error ?? "原论文解读失败。");
        const text = await (await api(`reports/${id}`, {}, selected)).text();
        signal.throwIfAborted();
        return text;
      } finally {
        signal.removeEventListener("abort", cancelTask);
        if (current === epoch && (job === id || !id)) { job = undefined; busy(false); }
      }
    },
  };
}
