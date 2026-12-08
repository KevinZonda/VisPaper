export interface LayoutFinding { code: "overflow" | "math" | "chart" | "large_graph" | "duplicate_id"; severity: "error" | "warning"; message: string }
export interface LayoutAudit { width: number; height: number; checkedAt: string; findings: LayoutFinding[] }
/** Checks the current rendered viewport; it makes no claim about scientific correctness. */
export function auditReaderLayout(root: HTMLElement): LayoutAudit {
  const document = root.ownerDocument, view = document.defaultView!;
  const findings: LayoutFinding[] = [];
  const visible = (element: Element) => { const rect = element.getBoundingClientRect(); return rect.width > 0 && rect.height > 0; };
  if (document.documentElement.scrollWidth > view.innerWidth + 2) findings.push({ code: "overflow", severity: "error", message: "页面存在横向溢出。" });
  if ([...root.querySelectorAll(".katex-error")].some(visible)) findings.push({ code: "math", severity: "error", message: "有公式未能正确排版。" });
  const ids = [...root.querySelectorAll("[id]")].map(element => element.id);
  if (new Set(ids).size !== ids.length) findings.push({ code: "duplicate_id", severity: "error", message: "页面存在重复锚点，可能影响跳转。" });
  for (const graph of root.querySelectorAll(".lineage")) if (visible(graph) && graph.getBoundingClientRect().height > Math.max(550, view.innerHeight * .8)) findings.push({ code: "large_graph", severity: "warning", message: "知识图占用较多垂直空间，可考虑收起背景节点。" });
  if ([...root.querySelectorAll(".chart")].some(chart => visible(chart) && !chart.querySelector("svg,canvas"))) findings.push({ code: "chart", severity: "error", message: "有图表尚未完成渲染或渲染失败。" });
  let rawMath = false;
  for (const element of root.querySelectorAll(".prose p,.question,.takeaway p,h1,h2,.dek")) {
    if (!visible(element)) continue;
    const walker = document.createTreeWalker(element, 4);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!node.parentElement?.closest(".katex,math,code,pre,blockquote,button,.source-metadata") && /(?:\\(?:frac|pi|theta|alpha|beta|sum)\b|\b[a-zA-Z]_[{a-zA-Z0-9])/.test(node.textContent ?? "")) rawMath = true;
    }
  }
  if (rawMath) findings.push({ code: "math", severity: "warning", message: "部分文本可能包含未排版的 LaTeX，请对照原文检查。" });
  return { width: view.innerWidth, height: view.innerHeight, checkedAt: new Date().toISOString(), findings };
}
