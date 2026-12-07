import { useSyncExternalStore } from "react";
import type { Report } from "../../core/schema.js";
import type { Concept } from "../../core/background-schema.js";
import type { PiUsageSummary } from "../../core/usage.js";
import { prerequisiteConcept } from "../../core/prerequisites.js";
import { InlineMath } from "./inline.js";
import { TokenUsage } from "./token-usage.js";

export interface ConceptRunState {
  running?: boolean;
  text?: string;
  message?: string;
  usage?: PiUsageSummary;
}
export type ConceptSelection = { kind: "concept"; id: string } | { kind: "prerequisite"; index: number };
export interface ConceptDrawerSnapshot {
  selected?: ConceptSelection;
  states: ReadonlyMap<string, ConceptRunState>;
  connected: boolean;
  canExplain?: boolean;
  canEnrich?: boolean;
}
export interface ConceptDrawerActions {
  close?: () => void;
  enrich?: (index: number) => void;
  explain?: (id: string) => void;
  cancel?: (key: string) => void;
}
export interface ConceptDrawerStore {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => ConceptDrawerSnapshot;
}

const conceptsFor = (report: Report) => report.version === 2 ? report.background?.concepts ?? [] : [];
const hasConcepts = (report: Report) => !!conceptsFor(report).length || !!report.analysis.prerequisites.length;
const reportStores = new WeakMap<Report, { version: number; listeners: Set<() => void> }>();
function reportStore(report: Report) {
  let store = reportStores.get(report);
  if (!store) { store = { version: 0, listeners: new Set() }; reportStores.set(report, store); }
  return store;
}
export function notifyConceptChange(report: Report): void {
  const store = reportStore(report); store.version++;
  for (const listener of store.listeners) listener();
}
function useConceptReport(report: Report): void {
  const store = reportStore(report);
  useSyncExternalStore(listener => { store.listeners.add(listener); return () => store.listeners.delete(listener); }, () => store.version, () => 0);
}

export function Prerequisites({ report }: { report: Report }) {
  useConceptReport(report);
  const zh = report.reader.language === "zh";
  return <details className="prerequisites">
    <summary>{zh ? "阅读前你需要知道" : "Before you begin"}</summary>
    <p className="prerequisite-hint">{zh ? "点击术语查看已有解释；也可以按需补充整项背景。" : "Select a term to read its card, or request an explanation for an entire item."}</p>
    <ul>{report.analysis.prerequisites.map((item, index) => <li key={index}>
      <InlineMath text={item} data-prerequisite-text="" />{" "}
      <button className="prerequisite-link" data-prerequisite={index} aria-controls="concept-dialog">
        {prerequisiteConcept(report, index) ? (zh ? "查看解释" : "Read explanation") : (zh ? "补充解释" : "Explain this")} ↗
      </button>
    </li>)}</ul>
  </details>;
}

export function ConceptList({ report }: { report: Report }) {
  useConceptReport(report);
  const concepts = conceptsFor(report), zh = report.reader.language === "zh";
  if (!concepts.length) return null;
  return <section className="background-knowledge" aria-labelledby="concepts-title">
    <h3 id="concepts-title">{zh ? "补上这些背景，再接着读" : "Background for this paper"}</h3>
    <p>{zh ? "点击概念查看原理、它与本文的关系和出处。" : "Select a concept for its mechanism, role in this paper, and sources."}</p>
    <div className="concept-list">{concepts.map(concept => <button key={concept.id} className="concept-preview" data-concept={concept.id} aria-controls="concept-dialog">
      <strong>{concept.term}</strong><InlineMath text={concept.summary} />
    </button>)}</div>
  </section>;
}

export function PrerequisiteCard({ report, index, hidden = true, state, connected = false, actions = {} }: {
  report: Report; index: number; hidden?: boolean; state?: ConceptRunState; connected?: boolean; actions?: ConceptDrawerActions;
}) {
  const zh = report.reader.language === "zh";
  return <section data-prerequisite-card={index} hidden={hidden}>
    <p className="eyebrow">{zh ? "帮助理解本文" : "FOR THIS PAPER"}</p>
    <h3>{zh ? "补充这项背景" : "Explain this prerequisite"}</h3>
    <InlineMath as="p" text={report.analysis.prerequisites[index]!} />
    <p>{zh ? "结合本文解释定义、原理和用途，并附上出处。若能核对到引用的原论文，会一并检索。结果会保存在本机书架，也会包含在下载数据中。" : "Get a definition, mechanism and role in this paper, with sources. A verifiable original reference will also be retrieved. The result is saved locally and included in downloads."}</p>
    <div className="concept-deep">
      <button data-enrich-prerequisite={index} disabled={!!state?.running || !connected} onClick={() => actions.enrich?.(index)}>{state?.running ? (zh ? "正在补充…" : "Preparing…") : (zh ? "补充解释" : "Explain this")}</button>
      <button data-cancel-prerequisite={index} hidden={!state?.running} onClick={() => actions.cancel?.(`p:${index}`)}>{zh ? "取消任务" : "Cancel task"}</button>
      <p data-prerequisite-connection="" hidden={connected}>{zh ? "在 Viewer 中连接本机 CLI 后即可补充。" : "Connect the Viewer to your local CLI to request an explanation."}</p>
      <TokenUsage usage={state?.usage} pending={!!state?.running} />
      <p data-prerequisite-status="" role="status" aria-live="polite">{state?.message ?? ""}</p>
    </div>
  </section>;
}

export function ConceptCard({ report, concept, hidden = true, state, connected = false, actions = {} }: {
  report: Report; concept: Concept; hidden?: boolean; state?: ConceptRunState; connected?: boolean; actions?: ConceptDrawerActions;
}) {
  const background = report.version === 2 ? report.background : undefined;
  const zh = report.reader.language === "zh", original = background?.sources.find(source => source.id === concept.paperSourceId);
  return <section id={`concept-${concept.id}`} data-concept-card={concept.id} hidden={hidden}>
    <p className="eyebrow">{zh ? "帮助理解本文" : "FOR THIS PAPER"}</p>
    <h3 tabIndex={-1}>{concept.term}</h3>
    <InlineMath as="p" className="concept-summary" text={concept.summary} />
    <h4>{zh ? "它怎样工作" : "How it works"}</h4><InlineMath as="p" text={concept.explanation} />
    <h4>{zh ? "为什么本文会用到它" : "Its role in this paper"}</h4><InlineMath as="p" text={concept.relation} />
    <div className="citations">{concept.evidenceIds.map((id, index) => <button key={`${id}-${index}`} className="citation" data-evidence={id}>{zh ? "本文证据" : "Paper evidence"} {id} ↗</button>)}</div>
    <details className="concept-sources"><summary>{zh ? "概念解释的出处" : "Sources for this explanation"}</summary>
      {concept.support.map((support, index) => {
        const source = background?.sources.find(source => source.id === support.sourceId);
        return <div className="concept-source" key={`${support.sourceId}-${support.page}-${index}`}>
          <p>{support.sourceId === "paper" ? (zh ? "当前论文" : "Current paper") : (zh ? "补充原论文" : "Background paper")} · {source?.title ?? report.source.title} · {zh ? "第" : "p."} {support.page} {zh ? "页" : ""}</p>
          <blockquote>{support.quote}</blockquote>
          {source && <a href={source.url} target="_blank" rel="noopener noreferrer">{zh ? "查看原论文" : "View original paper"} ↗</a>}
        </div>;
      })}
    </details>
    {!!concept.reviewNotes?.length && <details className="concept-sources"><summary>{zh ? "阅读提示与限制" : "Reading notes and limitations"}</summary><ul>{concept.reviewNotes.map((note, index) => <li key={index}>{note}</li>)}</ul></details>}
    <TokenUsage usage={state?.usage} pending={!!state?.running} />
    {original ? <div className="concept-deep">
      <p>{original.title}</p>
      {(!!original.authors?.length || !!original.year) && <p className="concept-paper-authors">{original.authors?.join(" · ") ?? ""}{original.year ? ` · ${original.year}` : ""}</p>}
      <a href={original.url} target="_blank" rel="noopener noreferrer">{zh ? "打开原论文" : "Open original paper"} ↗</a>
      <button data-explain-concept={concept.id} disabled={!!state?.running || (!state?.text && !connected)} onClick={() => actions.explain?.(concept.id)}>{state?.text ? (zh ? "打开原论文解读" : "Read original-paper explanation") : state?.running ? (zh ? "正在生成…" : "Generating…") : (zh ? "解读原论文" : "Explain original paper")}</button>
      <button data-cancel-concept={concept.id} hidden={!state?.running} onClick={() => actions.cancel?.(concept.id)}>{zh ? "取消任务" : "Cancel task"}</button>
      <p data-concept-connection="" hidden={connected || !!state?.text}>{zh ? "在 Viewer 中连接本机 CLI，即可生成完整解读。" : "Connect the Viewer to your local CLI to generate a full explanation."}</p>
      <p data-concept-status="" role="status" aria-live="polite">{state?.message ?? ""}</p>
    </div> : <p className="concept-source-note">{zh ? "本卡片依据当前论文中的说明。尚未取得可核对的原论文，暂不提供自动解读入口。" : "This card uses the current paper. An original-paper task becomes available once its source has been resolved and inspected."}</p>}
  </section>;
}

export function ConceptDialogContent({ report, snapshot, actions = {} }: { report: Report; snapshot: ConceptDrawerSnapshot; actions?: ConceptDrawerActions }) {
  const zh = report.reader.language === "zh";
  return <>
    <div className="dialog-head"><h2 id="concept-title">{zh ? "背景知识" : "Background"}</h2><button id="close-concept" aria-label={zh ? "关闭" : "Close"} onClick={actions.close}>×</button></div>
    {conceptsFor(report).map(concept => <ConceptCard key={concept.id} report={report} concept={concept} state={snapshot.states.get(concept.id)} connected={snapshot.connected && snapshot.canExplain !== false}
      hidden={snapshot.selected?.kind !== "concept" || snapshot.selected.id !== concept.id} actions={actions} />)}
    {report.analysis.prerequisites.map((_, index) => <PrerequisiteCard key={`p:${index}`} report={report} index={index} state={snapshot.states.get(`p:${index}`)} connected={snapshot.connected && snapshot.canEnrich !== false}
      hidden={snapshot.selected?.kind !== "prerequisite" || snapshot.selected.index !== index} actions={actions} />)}
  </>;
}

export function ConceptDrawer({ report, store, actions }: { report: Report; store: ConceptDrawerStore; actions: ConceptDrawerActions }) {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  return <ConceptDialogContent report={report} snapshot={snapshot} actions={actions} />;
}

export function ConceptDialogHost({ report }: { report: Report }) {
  return hasConcepts(report) ? <dialog id="concept-dialog" className="concept-dialog" aria-labelledby="concept-title" /> : null;
}

export function ConceptDialogMarkup({ report }: { report: Report }) {
  return hasConcepts(report) ? <dialog id="concept-dialog" className="concept-dialog" aria-labelledby="concept-title"><ConceptDialogContent report={report} snapshot={{ states: new Map(), connected: false }} /></dialog> : null;
}
