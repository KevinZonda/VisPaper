import { forwardRef, memo, useImperativeHandle, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot, hydrateRoot } from "react-dom/client";

interface ShellActions {
  openFile(file: File): void;
  openDemo(): void;
}
export interface AppShellController {
  pickFile(): void;
  setStatus(text: string): void;
  setError(text?: string): void;
  showReport(): void;
}

/** The bridge adapter owns live form values; this frame is mounted once. */
const BridgePanel = memo(function BridgePanel() {
  return <details id="bridge-panel" className="bridge-panel">
    <summary>连接本机 CLI / 生成论文讲解</summary>
    <div className="bridge-content">
      <p id="bridge-status" role="status" aria-live="polite">运行 <code>vispaper web</code> 自动打开本地工作区，也可在这里粘贴终端中的连接链接。</p>
      <form id="bridge-connect">
        <label htmlFor="bridge-link">或粘贴终端中的 Viewer 连接链接</label>
        <div className="bridge-connect-row">
          <input id="bridge-link" type="url" required autoComplete="off" placeholder="https://papervis.kevinzonda.com/#bridge=…" />
          <button className="secondary-button" type="submit">连接</button>
        </div>
      </form>
      <form id="generate-form" hidden>
        <p id="bridge-route" className="bridge-route" />
        <label>论文链接（每行一个）<textarea name="url" rows={3} placeholder="https://arxiv.org/pdf/2604.23750" autoComplete="off" /></label>
        <label>或者选择本机 PDF（可多选，每份最多 60 MiB；优先使用所选文件）<input id="paper-file" type="file" accept=".pdf,application/pdf" multiple /></label>
        <div className="bridge-fields">
          <label>读者背景<input name="audience" required maxLength={2000} /></label>
          <label>阅读分钟<input name="minutes" type="number" min="3" max="60" required /></label>
          <label>语言<select name="language" defaultValue="zh"><option value="zh">中文</option><option value="en">English</option></select></label>
        </div>
        <div className="import-actions">
          <button id="generate-submit" className="primary-button" type="submit">加入创建队列</button>
          <button id="generate-cancel" className="secondary-button" type="button" hidden>取消最近提交的任务</button>
        </div>
        <p className="bridge-route">PDF 交给本机 CLI 处理；模型调用沿用本机配置和账号。保持桥接终端运行。</p>
      </form>
      <p id="bridge-usage" className="token-usage" hidden />
      <pre id="bridge-logs" aria-live="off" />
    </div>
  </details>;
});

/** Nested React workspace roots own this host's children. */
const WorkspaceHost = memo(function WorkspaceHost() {
  return <section id="workspace-panel" className="workspace-panel" hidden aria-label="本地书架与任务" />;
});

export const AppShell = forwardRef<AppShellController, { actions?: ShellActions }>(function AppShell({ actions }, ref) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string>();
  const [reading, setReading] = useState(false);
  useImperativeHandle(ref, () => ({
    pickFile: () => fileInput.current?.click(),
    setStatus: text => flushSync(() => setStatus(text)),
    setError: text => flushSync(() => setError(text)),
    showReport: () => flushSync(() => setReading(true)),
  }), []);

  return <>
    <input ref={fileInput} id="report-file" type="file" accept=".json,application/json" hidden onChange={event => {
      const file = event.currentTarget.files?.[0];
      event.currentTarget.value = "";
      if (file) actions?.openFile(file);
    }} />
    <div id="import-error" className="viewer-message" role="alert" hidden={!error}>{error}</div>
    <p id="import-status" className="viewer-status" role="status" aria-live="polite">{status}</p>
    <BridgePanel />
    <WorkspaceHost />
    <div id="viewer-home" hidden={reading}>
      <header className="topbar">
        <a className="brand" href="./"><span className="brand-mark">v<span>p</span></span>VisPaper<span className="brand-caption">PAPERS, MADE READABLE</span></a>
        <span className="viewer-caption">论文阅读器</span>
      </header>
      <main className="viewer-main">
        <section className="viewer-intro">
          <p className="eyebrow"><span className="status-dot" />沿着证据读懂论文</p>
          <h1>带上讲解，<br />从这里开始读。</h1>
          <p className="viewer-dek">打开 VisPaper 生成的 JSON，在六段讲解中理解问题、方法和实验。点击出处，回到论文原文。</p>
        </section>
        <section id="drop-zone" className="import-card" aria-labelledby="import-title">
          <span className="import-mark" aria-hidden="true">↳</span>
          <h2 id="import-title">把讲解 JSON 拖到这里</h2>
          <p>也可以从电脑上选择文件。</p>
          <div className="import-actions">
            <button className="primary-button" data-open-report>选择 JSON 文件 <span aria-hidden="true">↗</span></button>
            <button id="load-demo" className="secondary-button" onClick={() => actions?.openDemo()}>先读一份示例 →</button>
          </div>
          <p className="import-privacy">未连接时仅在当前浏览器读取；连接本机 Agent 后，解读与阅读位置会保存到本机书架。</p>
        </section>
        <section className="viewer-guide" aria-labelledby="guide-title">
          <h2 id="guide-title">从论文到阅读器</h2>
          <ol>
            <li><span>01</span><div><h3>在本机生成讲解</h3><p>让 VisPaper CLI 处理论文，保留讲解、图表和原文证据。</p></div></li>
            <li><span>02</span><div><h3>带上便携 JSON</h3><p>选择生成的 <code>report.portable.json</code>，其中已包含原页图片。</p></div></li>
            <li><span>03</span><div><h3>按自己的节奏读</h3><p>逐步查看流程、比较实验数据，随时核对原文。</p></div></li>
          </ol>
          <details className="viewer-cli"><summary>查看 CLI 命令</summary><pre><code>{`vispaper explain paper.pdf --format json

# 将已有讲解打包为便携 JSON
vispaper export output/paper/report.json`}</code></pre></details>
        </section>
      </main>
      <footer><span className="brand">VisPaper</span><p>理解一个问题，沿着证据继续追问。</p><span>本地生成 · 浏览器阅读</span></footer>
    </div>
    {/* The reader mounts into this isolated surface and owns its descendants. */}
    <div id="reader-root" hidden={!reading} />
  </>;
});

export function mountAppShell(actions: ShellActions): AppShellController {
  const container = document.querySelector<HTMLElement>("#app-root");
  if (!container) throw new Error("Viewer application root is missing");
  const controller = { current: null as AppShellController | null };
  const app = <AppShell ref={controller} actions={actions} />;
  flushSync(() => {
    if (container.hasChildNodes()) hydrateRoot(container, app);
    else createRoot(container).render(app);
  });
  if (!controller.current) throw new Error("Viewer application did not initialize");
  return controller.current;
}
