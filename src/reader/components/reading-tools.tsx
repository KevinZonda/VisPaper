import { useEffect, useRef, useState } from "react";
import type { Report } from "../../core/schema.js";
import { assistanceContext, type AssistanceResult, type AssistanceSelection } from "../../core/reading-assistance.js";
import { sectionBlocks } from "../../core/content.js";
import type { ConceptActions } from "../concept-reader.js";
import type { PiUsageSummary } from "../../core/usage.js";
import { dictionary } from "../report-labels.js";
import { InlineMath, EvidenceButtons } from "./inline.js";
import { TokenUsage } from "./token-usage.js";

export function ReadingTools({ report, sectionId, actions = {} }: { report: Report; sectionId: string; actions?: ConceptActions }) {
  const zh = report.reader.language === "zh", section = report.narrative.sections.find(section => section.id === sectionId)!;
  const blocks = sectionBlocks(section);
  const [blockIndex, setBlockIndex] = useState(-1), [instruction, setInstruction] = useState("");
  const [available, setAvailable] = useState(false), [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const [result, setResult] = useState<AssistanceResult>(), [usage, setUsage] = useState<PiUsageSummary>();
  const controller = useRef<AbortController | undefined>(undefined), host = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const refresh = () => setAvailable(!!actions.assist && !!(actions.canAssist ?? actions.canGenerate)?.());
    refresh(); document.addEventListener("vispaper-connection", refresh);
    return () => { document.removeEventListener("vispaper-connection", refresh); controller.current?.abort(); };
  }, [actions]);
  const selected = assistanceContext(report, { sectionId, ...(blockIndex >= 0 ? { blockIndex } : {}) });
  async function run(action: AssistanceSelection["action"]) {
    if (!actions.assist || !available || busy) return;
    const current = new AbortController(); controller.current = current;
    setBusy(true); setResult(undefined); setUsage(undefined); setMessage(zh ? "正在提交阅读辅助任务…" : "Submitting a reading request…");
    try {
      const value = await actions.assist(report, { sectionId, action, ...(blockIndex >= 0 && action !== "rewrite" ? { blockIndex } : {}), ...(instruction.trim() ? { instruction: instruction.trim() } : {}) }, setMessage, current.signal, setUsage);
      if (!current.signal.aborted) { setResult(value); setMessage(zh ? "已通过事实审查。" : "Fact review passed."); }
    } catch (error) { if (!current.signal.aborted) setMessage(error instanceof Error ? error.message : String(error)); }
    finally { if (controller.current === current) { setBusy(false); controller.current = undefined; } }
  }
  function closeResult() {
    const top = host.current?.getBoundingClientRect().top;
    setResult(undefined); setMessage("");
    requestAnimationFrame(() => { if (top !== undefined && host.current) scrollBy(0, host.current.getBoundingClientRect().top - top); });
  }
  return <details className="reading-tools" ref={host} data-reading-tools={sectionId}><summary>{zh ? "阅读辅助 · 解释、公式与原文" : "Reading help · explanations, equations & sources"}</summary>
    <label>{zh ? "选择内容 " : "Content "}<select value={blockIndex} disabled={busy} onChange={event => { setBlockIndex(Number(event.target.value)); setResult(undefined); setMessage(""); }}>
      <option value={-1}>{zh ? "本节全部内容" : "Whole section"}</option>
      {blocks.map((block, index) => <option key={index} value={index}>{index + 1}. {(block.kind === "paragraph" ? block.text : block.label).slice(0, 55)}</option>)}
    </select></label>
    <div className="reading-tool-actions"><button disabled={!available || busy} onClick={() => void run("explain")}>{zh ? "解释这段" : "Explain this"}</button>
      <button disabled={!available || busy} onClick={() => void run("equation")}>{zh ? "展开公式" : "Explain equations"}</button>
      <span>{zh ? "对照原文：" : "Sources: "}<EvidenceButtons ids={selected.evidenceIds} report={report} labels={dictionary[report.reader.language]} /></span>
    </div>
    {!available && <p className="reading-tool-hint">{zh ? "原文证据可直接查看；生成解释需连接支持阅读辅助、已配置审查的本机 Agent。" : "Sources are available offline. Generated explanations require a local Agent with reading assistance and review enabled."}</p>}
    <details className="reading-rewrite"><summary>{zh ? "调整本节讲解并保存新版本" : "Revise this section as a new version"}</summary>
      <label>{zh ? "希望怎样解释，或哪里需要修正？" : "What should be clearer or corrected?"}<textarea maxLength={2000} value={instruction} disabled={busy} onChange={event => setInstruction(event.target.value)} /></label>
      <button disabled={!available || busy || !instruction.trim()} onClick={() => void run("rewrite")}>{zh ? "生成并审查新版本" : "Generate and review revision"}</button>
    </details>
    {message && <p role="status">{message}</p>}{usage && <TokenUsage usage={usage} />}
    {busy && <button onClick={() => { controller.current?.abort(); setMessage(zh ? "任务已取消。" : "Request cancelled."); }}>{zh ? "取消补充任务" : "Cancel request"}</button>}
    {result && <div className="reading-answer">{result.answer && <><InlineMath as="h3" text={result.answer.title} />
      {result.answer.pedagogical && <p className="teaching-badge">{zh ? "教学性解释 · 以本文证据为依据" : "Teaching interpretation, grounded in this paper"}</p>}
      {result.answer.paragraphs.map((text, index) => <InlineMath as="p" text={text} key={index} />)}
      <EvidenceButtons ids={result.answer.evidenceIds} report={report} labels={dictionary[report.reader.language]} />
      {result.answer.reviewNotes?.map((text, index) => <InlineMath as="p" className="reading-tool-hint" text={text} key={`review-${index}`} />)}
      {result.answer.limitations.map((text, index) => <InlineMath as="p" className="reading-tool-hint" text={text} key={index} />)}</>}
      {result.report && <><p>{zh ? "新版本已保存到书架，当前阅读位置保留。" : "Revision saved to the library. Your current position is preserved."}</p>
        <button onClick={() => { if (result.report) void actions.openRelated?.(JSON.stringify(result.report), result.report.narrative.title); }}>{zh ? "打开新版本" : "Open revision"}</button></>}
      <button onClick={closeResult}>{zh ? "收起补充内容" : "Hide answer"}</button>
    </div>}
  </details>;
}
