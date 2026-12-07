import { parseReport } from "./report.js";
import { renderReportBody } from "./report-html.js";
import { mountReader } from "./reader.js";
import { mountBridge } from "./viewer-bridge.js";

const input = document.querySelector<HTMLInputElement>("#report-file")!;
const home = document.querySelector<HTMLElement>("#viewer-home")!;
const root = document.querySelector<HTMLElement>("#reader-root")!;
const errorBox = document.querySelector<HTMLElement>("#import-error")!;
const status = document.querySelector<HTMLElement>("#import-status")!;
const demo = document.querySelector<HTMLButtonElement>("#load-demo")!;
const maxBytes = 100 * 1024 * 1024;
let dispose: (() => void) | undefined;
let request = 0;

async function openReport(read: () => Promise<string>, label: string): Promise<boolean> {
  const current = ++request;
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
    dispose?.();
    root.innerHTML = html;
    root.hidden = false;
    home.hidden = true;
    dispose = mountReader(root, report);
    document.documentElement.lang = report.reader.language === "zh" ? "zh-CN" : "en";
    document.title = `${report.narrative.title} · VisPaper`;
    // A previous paper's anchor must not select an unrelated section in this one.
    history.replaceState(null, "", location.pathname + location.search);
    window.scrollTo({ top: 0, behavior: "instant" });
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

mountBridge(openReport);
