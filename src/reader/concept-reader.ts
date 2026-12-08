import type { AssistanceSelection, AssistanceResult } from "../core/reading-assistance.js";
import type { Report } from "../core/schema.js";
import type { Concept } from "../core/background-schema.js";
import { mergePrerequisite, prerequisiteConcept } from "../core/prerequisites.js";
import { compactBackground } from "../core/background.js";
import { parseReport } from "../core/report.js";
import { toBlockNarrative } from "../core/content.js";
import type { PiUsageSummary } from "../core/usage.js";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { ConceptDrawer, notifyConceptChange, type ConceptDrawerSnapshot, type ConceptSelection, type ConceptRunState } from "./components/concepts.js";

export interface ConceptActions {
  canGenerate?: () => boolean;
  canAssist?: () => boolean;
  assist?: (report: Report, selection: Omit<AssistanceSelection, "libraryId">, progress: (text: string) => void, signal: AbortSignal, onUsage?: (usage: PiUsageSummary) => void) => Promise<AssistanceResult>;
  explain?: (report: Report, concept: Concept, progress: (text: string) => void, signal: AbortSignal, onUsage?: (usage: PiUsageSummary) => void) => Promise<string>;
  openRelated?: (text: string, label: string) => Promise<boolean>;
  enrich?: (report: Report, index: number, progress: (text: string) => void, signal: AbortSignal, onUsage?: (usage: PiUsageSummary) => void) => Promise<string>;
  updated?: (report: Report) => void;
}

function annotateTerms(container: HTMLElement, concepts: Concept[]): void {
  const aliases = concepts.flatMap(concept => [concept.term, ...concept.aliases].map(term => ({ term, concept }))).sort((a, b) => b.term.length - a.term.length);
  const pattern = aliases.map(({ term }) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  if (!pattern) return;
  const regex = new RegExp(pattern, "giu");
  const used = new Map<Element, Set<string>>();
  for (const paragraph of container.querySelectorAll(".paper-section .prose p,.paper-section .question,.paper-section .takeaway p,.prerequisites [data-prerequisite-text]")) {
    const section = paragraph.closest(".paper-section") ?? paragraph;
    const seen = used.get(section) ?? new Set<string>(); used.set(section, seen);
    const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      if (!node.parentElement?.closest("button,a,math,.katex,code,script,style")) nodes.push(node);
    }
    for (const node of nodes) {
      const value = node.data, fragment = document.createDocumentFragment();
      let offset = 0;
      for (const match of value.matchAll(regex)) {
        const entry = aliases.find(item => item.term.toLowerCase() === match[0].toLowerCase())!;
        const start = match.index, end = start + match[0].length;
        if (seen.has(entry.concept.id)) continue;
        if (/^[\x00-\x7F]+$/.test(match[0]) && (/[A-Za-z0-9_]/.test(value[start - 1] ?? "") || /[A-Za-z0-9_]/.test(value[end] ?? ""))) continue;
        fragment.append(document.createTextNode(value.slice(offset, start)));
        const button = document.createElement("button");
        button.className = "concept-term"; button.dataset.concept = entry.concept.id;
        button.textContent = match[0]; button.title = entry.concept.summary;
        button.setAttribute("aria-controls", "concept-dialog");
        fragment.append(button); offset = end; seen.add(entry.concept.id);
      }
      if (offset) { fragment.append(document.createTextNode(value.slice(offset))); node.replaceWith(fragment); }
    }
  }
}

export function mountConcepts(container: HTMLElement, report: Report, actions: ConceptActions): () => void {
  const dialog = container.querySelector<HTMLDialogElement>("#concept-dialog")!;
  if (!dialog) return () => {};
  let concepts = report.version === 2 ? report.background?.concepts ?? [] : [];
  annotateTerms(container, concepts);
  const controller = new AbortController(), zh = report.reader.language === "zh";
  type Task = ConceptRunState & { cancel?: AbortController };
  const states = new Map<string, Task>(), listeners = new Set<() => void>();
  let selected: ConceptSelection | undefined, disposed = false;
  let opener: HTMLElement | undefined, anchor: { element: HTMLElement; top: number } | undefined;
  let snapshot: ConceptDrawerSnapshot = { states: new Map(), connected: !!actions.canGenerate?.(), canExplain: !!actions.explain, canEnrich: !!actions.enrich };
  const emit = (): void => {
    if (disposed) return;
    snapshot = { selected, states: new Map([...states].map(([id, state]) => [id, { ...state }])), connected: !!actions.canGenerate?.(), canExplain: !!actions.explain, canEnrich: !!actions.enrich };
    for (const listener of listeners) listener();
  };
  const store = { subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, getSnapshot: () => snapshot };
  const restorePosition = (): void => {
    opener?.focus({ preventScroll: true });
    if (anchor?.element.isConnected) window.scrollBy({ top: anchor.element.getBoundingClientRect().top - anchor.top, behavior: "instant" });
    opener = undefined; anchor = undefined;
  };
  const close = (): void => { dialog.close(); restorePosition(); };
  const show = (next: ConceptSelection): void => {
    selected = next; flushSync(emit);
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
  };
  const errorMessage = (error: unknown, cancel: AbortController): string => cancel.signal.aborted
    ? zh ? "任务已取消。" : "Task cancelled."
    : error instanceof Error ? error.message : String(error);

  async function enrich(index: number): Promise<void> {
    const key = `p:${index}`;
    if (!actions.enrich || !actions.canGenerate?.() || states.get(key)?.running) return;
    const cancel = new AbortController(), state: Task = { running: true, cancel, message: zh ? "正在提交补充任务…" : "Submitting background task…" };
    states.set(key, state); emit();
    try {
      const text = await actions.enrich(report, index, message => { state.message = message; emit(); }, cancel.signal,
        usage => { state.usage = usage; emit(); });
      if (disposed) return;
      cancel.signal.throwIfAborted();
      const next = parseReport(JSON.parse(text), true);
      const core = (value: Report) => JSON.stringify([value.source, value.reader, value.analysis, value.version === 2 ? value.narrative : toBlockNarrative(value.narrative), value.generatedAt, value.provider]);
      if (core(next) !== core(report)) throw new Error("补充结果与当前论文不匹配。");
      const card = prerequisiteConcept(next, index);
      if (!card || next.version !== 2 || !next.background) throw new Error("补充结果没有包含所选知识点。");
      const merged = parseReport(mergePrerequisite(report, compactBackground({ sources: next.background.sources, concepts: [card] }), index), true);
      Object.assign(report, merged);
      concepts = report.version === 2 ? report.background!.concepts : [];
      const saved = prerequisiteConcept(report, index)!;
      state.message = zh ? "补充解释已保存。" : "Background explanation saved.";
      states.set(saved.id, state);
      notifyConceptChange(report);
      annotateTerms(container, concepts);
      actions.updated?.(report);
      const showing = dialog.open && selected?.kind === "prerequisite" && selected.index === index;
      if (showing) {
        show({ kind: "concept", id: saved.id });
        dialog.querySelector<HTMLElement>(`[data-concept-card="${saved.id}"] h3`)?.focus({ preventScroll: true });
      }
    } catch (error) { state.message = errorMessage(error, cancel); }
    finally { state.running = false; emit(); }
  }

  async function explain(id: string): Promise<void> {
    const concept = concepts.find(item => item.id === id);
    if (!concept) return;
    const previous = states.get(id);
    if (previous?.text) {
      try {
        if (!await actions.openRelated?.(previous.text, concept.term)) previous.message = zh ? "打开失败，请重试。" : "Could not open the explanation. Please retry.";
      } catch (error) { previous.message = String(error); }
      emit(); return;
    }
    if (previous?.running || !actions.explain || !actions.canGenerate?.()) return;
    const cancel = new AbortController(), state: Task = { running: true, cancel, message: zh ? "正在提交原论文解读任务…" : "Submitting original-paper task…" };
    states.set(id, state); emit();
    try {
      const text = await actions.explain(report, concept, message => { state.message = message; emit(); }, cancel.signal,
        usage => { state.usage = usage; emit(); });
      if (disposed) return;
      cancel.signal.throwIfAborted();
      state.text = text; state.message = zh ? "解读已准备好，可随时打开。" : "The explanation is ready to open.";
    } catch (error) { state.message = errorMessage(error, cancel); }
    finally { state.running = false; emit(); }
  }

  const root = createRoot(dialog);
  root.render(createElement(ConceptDrawer, { report, store, actions: { close, enrich: index => { void enrich(index); }, explain: id => { void explain(id); }, cancel: key => states.get(key)?.cancel?.abort() } }));
  container.addEventListener("click", event => {
    const target = (event.target instanceof Element ? event.target : null)?.closest<HTMLElement>("[data-concept],[data-prerequisite]");
    if (!target) return;
    if (!dialog.open) {
      opener = target;
      const element = target.closest<HTMLElement>(".prerequisites,.prose,.paper-section,.overview-section") ?? target;
      anchor = { element, top: element.getBoundingClientRect().top };
    }
    if (target.dataset.prerequisite !== undefined) {
      const index = Number(target.dataset.prerequisite);
      if (!Number.isInteger(index) || !report.analysis.prerequisites[index]) return;
      const concept = prerequisiteConcept(report, index);
      show(concept ? { kind: "concept", id: concept.id } : { kind: "prerequisite", index });
    } else if (target.dataset.concept && concepts.some(item => item.id === target.dataset.concept)) show({ kind: "concept", id: target.dataset.concept });
  }, { signal: controller.signal });
  dialog.addEventListener("close", () => { if (!dialog.open) restorePosition(); }, { signal: controller.signal });
  dialog.addEventListener("click", event => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) close();
  }, { signal: controller.signal });
  document.addEventListener("vispaper-connection", emit, { signal: controller.signal });
  return () => {
    disposed = true; controller.abort();
    for (const state of states.values()) state.cancel?.abort();
    if (dialog.open) dialog.close();
    listeners.clear();
    // Nested roots may be disposed while the outer reader is committing.
    queueMicrotask(() => root.unmount());
  };
}
