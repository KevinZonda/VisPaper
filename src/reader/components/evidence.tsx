import { dictionary } from "../report-labels.js";
import type { Report } from "../../core/schema.js";

export interface EvidenceSelection {
  pageNumber: number;
  pageText: string;
  pageImage?: string;
  evidenceId?: string;
  quote?: string;
}

/** Evidence stays verbatim; it never enters the prose/LaTeX renderer. */
export function selectEvidence(report: Report, pageNumber: number, evidenceId?: string): EvidenceSelection | undefined {
  const page = report.source.pages.find(item => item.number === pageNumber);
  if (!page) return;
  const evidence = evidenceId ? report.analysis.evidence.find(item => item.id === evidenceId && item.page === pageNumber) : undefined;
  if (evidenceId && !evidence) return;
  return { pageNumber, pageText: page.text, ...(page.image ? { pageImage: page.image } : {}),
    ...(evidence ? { evidenceId: evidence.id, quote: evidence.quote } : {}) };
}

export interface EvidenceContentProps {
  language?: "zh" | "en";
  selection?: EvidenceSelection;
  onClose?: () => void;
}

export function EvidenceContent({ language = "zh", selection, onClose }: EvidenceContentProps) {
  const labels = dictionary[language];
  const meta = selection ? `${selection.evidenceId ? `${selection.evidenceId} · ` : ""}${language === "zh" ? "原文第" : "Source page"} ${selection.pageNumber} ${language === "zh" ? "页" : ""}` : "";
  return <>
    <div className="dialog-head"><h2 id="evidence-title">{labels.evidence}</h2><button id="close-evidence" type="button" aria-label={labels.close} onClick={onClose}>×</button></div>
    <p id="evidence-meta" className="eyebrow">{meta}</p>
    <blockquote id="evidence-quote" hidden={!selection?.evidenceId}>{selection?.quote ?? ""}</blockquote>
    <img id="evidence-image" alt={labels.original} src={selection?.pageImage || undefined} hidden={!selection?.pageImage} />
    <details><summary>{labels.text}</summary><pre id="evidence-page-text">{selection?.pageText ?? ""}</pre></details>
  </>;
}

export function EvidenceDialogHost({ language: _language }: { language?: "zh" | "en" }) {
  return <dialog id="evidence-dialog" aria-labelledby="evidence-title" />;
}

export function EvidenceDialogMarkup(props: EvidenceContentProps) {
  return <dialog id="evidence-dialog" aria-labelledby="evidence-title"><EvidenceContent {...props} /></dialog>;
}
