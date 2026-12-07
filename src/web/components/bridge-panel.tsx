import { useEffect, useRef, useSyncExternalStore } from "react";
import { bridgeStore, type BridgeStore } from "./bridge-state.js";
import { TokenUsage } from "../../reader/components/token-usage.js";

export function BridgePanel({ store = bridgeStore }: { store?: BridgeStore }) {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getServerSnapshot);
  const log = useRef<HTMLPreElement>(null);
  const selected = state.selectedJob;
  const pending = selected?.status === "queued" || selected?.status === "running";
  useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; }, [selected?.logs]);
  const readerField = (key: "audience" | "minutes" | "language", value: string | number) => {
    store.patch({ reader: { ...store.getSnapshot().reader, [key]: value } });
  };
  return <details id="bridge-panel" className="bridge-panel" open={state.open} onToggle={event => {
    const open = event.currentTarget.open;
    if (open !== store.getSnapshot().open) store.patch({ open });
  }}>
    <summary>{state.summary}</summary>
    <div className="bridge-content">
      <p id="bridge-status" role="status" aria-live="polite">{state.message}</p>
      <form id="bridge-connect" hidden={state.connected} onSubmit={event => {
        event.preventDefault(); store.actions.connect(store.getSnapshot().link);
      }}>
        <label htmlFor="bridge-link">或粘贴终端中的 Viewer 连接链接</label>
        <div className="bridge-connect-row"><input id="bridge-link" type="url" required autoComplete="off" placeholder="https://papervis.kevinzonda.com/#bridge=…" value={state.link} onChange={event => store.patch({ link: event.currentTarget.value })} /><button className="secondary-button" type="submit">连接</button></div>
      </form>
      <form id="generate-form" hidden={!state.connected || !state.generate} onSubmit={event => {
        event.preventDefault(); const { urls, files, reader } = store.getSnapshot(); store.actions.submit({ urls, files, reader });
      }}>
        <p id="bridge-route" className="bridge-route">{state.route}</p>
        <label>论文链接（每行一个）<textarea name="url" rows={3} placeholder="https://arxiv.org/pdf/2604.23750" autoComplete="off" value={state.urls} onChange={event => store.patch({ urls: event.currentTarget.value })} /></label>
        <label>或者选择本机 PDF（可多选，每份最多 60 MiB；优先使用所选文件）<input id="paper-file" type="file" accept=".pdf,application/pdf" multiple onChange={event => store.patch({ files: [...(event.currentTarget.files ?? [])] })} /></label>
        <div className="bridge-fields">
          <label>读者背景<input name="audience" required maxLength={2000} value={state.reader.audience} onChange={event => readerField("audience", event.currentTarget.value)} /></label>
          <label>阅读分钟<input name="minutes" type="number" min="3" max="60" required value={state.reader.minutes || ""} onChange={event => readerField("minutes", Number(event.currentTarget.value))} /></label>
          <label>语言<select name="language" value={state.reader.language} onChange={event => readerField("language", event.currentTarget.value)}><option value="zh">中文</option><option value="en">English</option></select></label>
        </div>
        <div className="import-actions"><button id="generate-submit" className="primary-button" type="submit" disabled={state.busy}>加入创建队列</button><button id="generate-cancel" className="secondary-button" type="button" hidden={!state.generate || !pending} disabled={state.cancelling} onClick={() => store.actions.cancel()}>取消最近提交的任务</button></div>
        <p className="bridge-route">PDF 交给本机 CLI 处理；模型调用沿用本机配置和账号。保持桥接终端运行。</p>
      </form>
      <TokenUsage id="bridge-usage" usage={selected?.piUsage} pending={pending} />
      <pre ref={log} id="bridge-logs" aria-live="off">{selected?.logs.filter(line => !line.startsWith("Required skills:")).join("\n") ?? ""}</pre>
    </div>
  </details>;
}
