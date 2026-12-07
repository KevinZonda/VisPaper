import { formatTokenUsage, type PiUsageSummary } from "./usage.js";
import { escapeHTML } from "./format.js";

export const usageHint = "In 包含缓存读取与写入；统计在每次模型请求结束后更新。Cache 按输入 token 加权；n/m 表示有缓存统计的请求数，≥ 表示部分请求未返回用量。";
export function renderTokenUsage(usage?: PiUsageSummary, pending = false): string {
  return `<p class="token-usage" data-token-usage title="${escapeHTML(usageHint)}"${usage || pending ? "" : " hidden"}>${escapeHTML(formatTokenUsage(usage))}</p>`;
}
export function updateTokenUsage(element: HTMLElement | null, usage?: PiUsageSummary, pending = false): void {
  if (!element) return;
  element.textContent = formatTokenUsage(usage); element.title = usageHint;
  element.hidden = !usage && !pending;
}
