import { useState } from "react";
import type { ReportVersion, ReportComparison } from "../../core/report-diff.js";
export interface VersionActions {
  list(id: string): Promise<ReportVersion[]>;
  compare(id: string, version: ReportVersion): Promise<ReportComparison>;
}
export function VersionHistory({ id, actions }: { id: string; actions?: VersionActions }) {
  const [versions, setVersions] = useState<ReportVersion[]>(), [diff, setDiff] = useState<ReportComparison>(), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const perform = async (work: () => Promise<void>) => { setBusy(true); setError(""); try { await work(); } catch (error) { setError(String(error)); } finally { setBusy(false); } };
  if (!actions) return null;
  return <details className="version-history"><summary onClick={() => { if (!versions && !busy) void perform(async () => setVersions(await actions.list(id))); }}>版本记录与比较</summary>
    {busy && <p role="status">正在读取版本…</p>}{error && <p role="alert">{error}</p>}
    {versions && <ul>{versions.map(version => <li key={`${version.bookId}:${version.revision ?? "current"}`}>
      <span>{version.language} · {version.audience} · {new Date(version.generatedAt).toLocaleString()}{version.revision ? " · 修改前快照" : ""}</span>
      {(version.bookId !== id || version.revision) && <button disabled={busy} onClick={() => void perform(async () => setDiff(await actions.compare(id, version)))}>与当前版本比较</button>}
    </li>)}</ul>}
    {diff && <div className="version-diff"><p>{diff.readerChanged ? "读者设置已变化。" : "读者设置相同。"}{diff.summaryChanged ? "摘要已变化。" : ""}{diff.backgroundChanged ? "背景知识已变化。" : ""}</p>
      <p>新增或修改证据：{diff.addedEvidence.join("、") || "无"}；移除或修改证据：{diff.removedEvidence.join("、") || "无"}</p>
      {diff.sections.filter(section => section.changed).map(section => <details key={section.id}><summary>{section.title} · 内容已变化</summary>
        <h5>之前</h5><pre>{section.before}</pre><h5>当前</h5><pre>{section.after}</pre>
      </details>)}{diff.sections.every(section => !section.changed) && <p>六个正文章节内容相同。</p>}
    </div>}
  </details>;
}
