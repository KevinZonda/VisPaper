import { parseReport } from "./report.js";
import { renderReportBody } from "./report-html.js";
import { mountReader } from "./reader.js";
import { mountBridge } from "./viewer-bridge.js";
import type { Report } from "./schema.js";
import type { LibraryEntry, ReadingPosition } from "./bridge-protocol.js";
import { captureReadingPosition, restoreReadingPosition } from "./reading-position.js";
import { replaceViewerLocation } from "./viewer-location.js";

const input = document.querySelector<HTMLInputElement>("#report-file")!;
const home = document.querySelector<HTMLElement>("#viewer-home")!;
const root = document.querySelector<HTMLElement>("#reader-root")!;
const errorBox = document.querySelector<HTMLElement>("#import-error")!;
const status = document.querySelector<HTMLElement>("#import-status")!;
const demo = document.querySelector<HTMLButtonElement>("#load-demo")!;
const maxBytes = 100 * 1024 * 1024;
let dispose: (() => void) | undefined;
let request = 0;
let currentText: string | undefined;
let currentReport: Report | undefined;
let reading: LibraryEntry | undefined;
let restoring = false;
let workspaceOpen = false, workspacePosition: ReadingPosition | undefined;
let readingTimer: ReturnType<typeof setTimeout> | undefined;
const parents: { text: string; label: string; scroll: number; hash: string; libraryId?: string; anchor?: { selector: string; top: number } }[] = [];

async function saveReading(keepalive = false): Promise<void> {
  clearTimeout(readingTimer);
  if (!reading || restoring || workspaceOpen || root.hidden) return;
  const entry = reading, position = captureReadingPosition(root);
  try {
    const saved = await bridge.saveReading(entry.id, position, undefined, keepalive);
    if (reading?.id === entry.id && saved) { reading = saved; readingControls(); }
  }
  catch { /* Reading remains usable when the local service disconnects. */ }
}
function readingControls(): void {
  const library = root.querySelector<HTMLButtonElement>("[data-open-library]");
  if (library) library.hidden = !bridge.connected();
  const complete = root.querySelector<HTMLButtonElement>("[data-toggle-read]");
  if (!complete) return;
  complete.hidden = !reading;
  complete.textContent = reading?.completed ? "标记未读" : "标记已读";
  complete.onclick = () => {
    if (!reading) return;
    const id = reading.id; complete.disabled = true;
    void bridge.saveReading(id, captureReadingPosition(root), !reading.completed).then(value => {
      if (reading?.id === id && value) reading = value;
      readingControls();
    }).catch(error => { status.textContent = `阅读状态未保存：${String(error)}`; }).finally(() => { complete.disabled = false; });
  };
}
async function openReport(read: () => Promise<string>, label: string, navigation: "new" | "child" | "back" = "new", libraryId?: string): Promise<boolean> {
  const current = ++request;
  await saveReading();
  errorBox.hidden = true;
  status.textContent = `正在打开 ${label}…`;
  try {
    const text = await read();
    if (current !== request) return false;
    if (new Blob([text]).size > maxBytes) throw new Error("文件超过 100 MiB，请导入较小的讲解。");
    let value: unknown;
    try { value = JSON.parse(text); }
    catch { throw new Error("文件不是有效的 JSON。请选择 VisPaper 生成的讲解文件。"); }
    const report = parseReport(value, true);
    const html = renderReportBody(report, true);
    const tracked = await bridge.trackReport(report, libraryId);
    if (current !== request) return false;
    if (navigation === "child" && currentText) {
      const sections = [...root.querySelectorAll<HTMLElement>(".overview-section,.orientation,.paper-section,#verification")];
      const section = sections.filter(section => section.getBoundingClientRect().top <= 0).at(-1) ?? sections[0];
      parents.push({ text: currentText, label: document.title, scroll: scrollY, hash: location.hash, libraryId: reading?.id,
        anchor: section ? { selector: section.id ? `#${section.id}` : ".orientation", top: section.getBoundingClientRect().top } : undefined });
      if (parents.length > 3) parents.shift();
    } else if (navigation === "new") parents.length = 0;
    currentText = text;
    currentReport = report; reading = tracked; restoring = true;
    dispose?.();
    root.innerHTML = html;
    root.hidden = false;
    home.hidden = true;
    dispose = mountReader(root, report, { canGenerate: bridge.canGenerate, explain: bridge.explain, enrich: bridge.enrich,
      updated: value => { if (currentReport === value) currentText = JSON.stringify(value); },
      openRelated: (text, label) => openReport(async () => text, label, "child") });
    const back = root.querySelector<HTMLButtonElement>("#return-parent")!;
    back.hidden = !parents.length;
    back.onclick = () => {
      const parent = parents.at(-1);
      if (!parent) return;
      void openReport(async () => parent.text, parent.label, "back", parent.libraryId).then(opened => {
        if (!opened) return;
        parents.pop();
        root.querySelector<HTMLElement>("#return-parent")!.hidden = !parents.length;
        history.replaceState(null, "", location.pathname + location.search + parent.hash);
        const anchor = parent.anchor && root.querySelector<HTMLElement>(parent.anchor.selector);
        window.scrollTo({ top: anchor ? scrollY + anchor.getBoundingClientRect().top - parent.anchor!.top : parent.scroll, behavior: "instant" });
      });
    };
    document.documentElement.lang = report.reader.language === "zh" ? "zh-CN" : "en";
    document.title = `${report.narrative.title} · VisPaper`;
    bridge.hideWorkspace();
    // A previous paper's anchor must not select an unrelated section in this one.
    replaceViewerLocation({ book: tracked?.id }, "");
    window.scrollTo({ top: 0, behavior: "instant" });
    readingControls();
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (current !== request) return;
      if (navigation !== "back" && tracked?.position) restoreReadingPosition(root, tracked.position);
      restoring = false;
      clearTimeout(readingTimer); readingTimer = setTimeout(() => void saveReading(), 900);
    }));
    status.textContent = "";
    return true;
  } catch (error) {
    if (current !== request) return false;
    status.textContent = "";
    errorBox.textContent = `无法打开这份讲解。\n${error instanceof Error ? error.message : String(error)}`;
    errorBox.hidden = false;
    errorBox.scrollIntoView({ behavior: "instant", block: "start" });
    return false;
  }
}

function openFile(file: File): void {
  void openReport(async () => {
    if (file.size > maxBytes) throw new Error("文件超过 100 MiB，请导入较小的讲解。");
    return file.text();
  }, file.name);
}

document.addEventListener("click", (event) => {
  if ((event.target instanceof Element ? event.target : null)?.closest("[data-open-report]")) input.click();
});
input.addEventListener("change", () => {
  const file = input.files?.[0];
  input.value = "";
  if (file) openFile(file);
});
demo.addEventListener("click", () => {
  void openReport(async () => {
    const response = await fetch(new URL("./demo.json", location.href));
    if (!response.ok) throw new Error("示例暂时无法加载，请稍后重试。");
    return response.text();
  }, "教学示例");
});

let depth = 0;
document.addEventListener("dragenter", (event) => {
  if (!event.dataTransfer?.types.includes("Files")) return;
  event.preventDefault();
  depth++;
  document.body.classList.add("dragging");
});
document.addEventListener("dragover", (event) => {
  if (!event.dataTransfer?.types.includes("Files")) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "copy";
});
document.addEventListener("dragleave", () => {
  if (--depth <= 0) {
    depth = 0;
    document.body.classList.remove("dragging");
  }
});
document.addEventListener("drop", (event) => {
  if (!event.dataTransfer?.types.includes("Files")) return;
  event.preventDefault();
  depth = 0;
  document.body.classList.remove("dragging");
  const files = event.dataTransfer.files;
  if (files.length === 1) openFile(files[0]!);
  else void openReport(async () => { throw new Error("请一次导入一份 JSON 讲解。"); }, "文件");
});

const bridge = mountBridge((read, label, libraryId) => openReport(read, label, "new", libraryId));
addEventListener("scroll", () => {
  if (restoring || !reading) return;
  clearTimeout(readingTimer); readingTimer = setTimeout(() => void saveReading(), 900);
}, { passive: true });
addEventListener("pagehide", () => { void saveReading(true); });
document.addEventListener("visibilitychange", () => { if (document.hidden) void saveReading(true); });
document.addEventListener("vispaper-connection", event => {
  if (!(event as CustomEvent<boolean>).detail) { reading = undefined; readingControls(); return; }
  if (!currentReport) return;
  const current = request;
  void bridge.trackReport(currentReport).then(entry => { if (current === request) { reading = entry; readingControls(); } });
});
document.addEventListener("vispaper-workspace", event => {
  const detail = (event as CustomEvent<{ open: boolean; restore?: boolean }>).detail;
  root.dataset.workspaceOpen = String(detail.open);
  if (detail.open) {
    if (!workspaceOpen && !root.hidden) { workspacePosition = captureReadingPosition(root); void saveReading(); }
    workspaceOpen = true;
  } else {
    workspaceOpen = false;
    if (detail.restore && !root.hidden) {
      if (workspacePosition) restoreReadingPosition(root, workspacePosition);
      if (reading) replaceViewerLocation({ book: reading.id });
    }
    workspacePosition = undefined;
  }
});
