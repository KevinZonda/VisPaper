import type { Report } from "./schema.js";
import type { Concept } from "./background-schema.js";
import { renderConceptCard } from "./background-html.js";
import { mergePrerequisite, prerequisiteConcept } from "./prerequisites.js";
import { compactBackground } from "./background.js";
import { parseReport } from "./report.js";
import { toBlockNarrative } from "./content.js";
import type { PiUsageSummary } from "./usage.js";
import { updateTokenUsage } from "./usage-html.js";

export interface ConceptActions {
  canGenerate?: () => boolean;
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
  let concepts = report.version === 2 ? report.background?.concepts ?? [] : [];
  const dialog = container.querySelector<HTMLDialogElement>("#concept-dialog");
  if (!dialog) return () => {};
  annotateTerms(container, concepts);
  const zh = report.reader.language === "zh", controller = new AbortController();
  type State = { running?: boolean; text?: string; message?: string; cancel?: AbortController; usage?: PiUsageSummary };
  const states = new Map<string, State>();
  let disposed = false;
  let opener: HTMLElement | undefined, readingAnchor: { element: HTMLElement; top: number } | undefined;
  const restorePosition = (): void => {
    opener?.focus({ preventScroll: true });
    if (readingAnchor?.element.isConnected) window.scrollBy({ top: readingAnchor.element.getBoundingClientRect().top - readingAnchor.top, behavior: "instant" });
    opener = undefined; readingAnchor = undefined;
  };
  const close = (): void => { dialog.close(); restorePosition(); };
  const show = (id: string, prerequisite = false): void => {
    for (const card of dialog.querySelectorAll<HTMLElement>("[data-concept-card],[data-prerequisite-card]"))
      card.hidden = prerequisite ? card.dataset.prerequisiteCard !== id : card.dataset.conceptCard !== id;
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
  };
  const updatePrerequisite = (index: number): void => {
    if (disposed) return;
    const card = dialog.querySelector<HTMLElement>(`[data-prerequisite-card="${index}"]`)!;
    const state = states.get(`p:${index}`), connected = !!actions.enrich && !!actions.canGenerate?.();
    const button = card.querySelector<HTMLButtonElement>("[data-enrich-prerequisite]")!;
    button.disabled = !!state?.running || !connected;
    button.textContent = state?.running ? (zh ? "正在补充…" : "Preparing…") : (zh ? "补充解释" : "Explain this");
    card.querySelector<HTMLElement>("[data-cancel-prerequisite]")!.hidden = !state?.running;
    card.querySelector<HTMLElement>("[data-prerequisite-connection]")!.hidden = connected;
    card.querySelector<HTMLElement>("[data-prerequisite-status]")!.textContent = state?.message ?? "";
    updateTokenUsage(card.querySelector("[data-token-usage]"), state?.usage, !!state?.running);
  };
  const update = (id: string): void => {
    if (disposed) return;
    const card = container.querySelector<HTMLElement>(`[data-concept-card="${id}"]`);
    if (!card) return;
    const state = states.get(id);
    updateTokenUsage(card.querySelector("[data-token-usage]"), state?.usage, !!state?.running);
    const button = card.querySelector<HTMLButtonElement>("[data-explain-concept]");
    if (!button) return;
    const connected = !!actions.explain && !!actions.canGenerate?.();
    button.disabled = !!state?.running || (!state?.text && !connected);
    button.textContent = state?.text ? (zh ? "打开原论文解读" : "Read original-paper explanation") : state?.running ? (zh ? "正在生成…" : "Generating…") : (zh ? "解读原论文" : "Explain original paper");
    card.querySelector<HTMLElement>("[data-cancel-concept]")!.hidden = !state?.running;
    card.querySelector<HTMLElement>("[data-concept-connection]")!.hidden = connected || !!state?.text;
    card.querySelector<HTMLElement>("[data-concept-status]")!.textContent = state?.message ?? "";
  };
  container.addEventListener("click", event => {
    const target = (event.target instanceof Element ? event.target : null)?.closest<HTMLElement>("[data-concept],[data-explain-concept],[data-cancel-concept],[data-prerequisite],[data-enrich-prerequisite],[data-cancel-prerequisite]");
    if (!target) return;
    if (!dialog.open && (target.dataset.prerequisite !== undefined || target.dataset.concept)) {
      opener = target;
      const element = target.closest<HTMLElement>(".prerequisites,.prose,.paper-section,.overview-section") ?? target;
      readingAnchor = { element, top: element.getBoundingClientRect().top };
    }
    if (target.dataset.prerequisite !== undefined) {
      const index = Number(target.dataset.prerequisite), concept = prerequisiteConcept(report, index);
      if (concept) { show(concept.id); update(concept.id); }
      else { show(String(index), true); updatePrerequisite(index); }
    } else if (target.dataset.cancelPrerequisite !== undefined) {
      states.get(`p:${target.dataset.cancelPrerequisite}`)?.cancel?.abort();
    } else if (target.dataset.enrichPrerequisite !== undefined) {
      const index = Number(target.dataset.enrichPrerequisite), key = `p:${index}`;
      if (!actions.enrich || !actions.canGenerate?.() || states.get(key)?.running) return;
      const cancel = new AbortController(), state: State = { running: true, message: zh ? "正在提交补充任务…" : "Submitting background task…", cancel };
      states.set(key, state); updatePrerequisite(index);
      void actions.enrich(report, index, text => { state.message = text; updatePrerequisite(index); }, cancel.signal,
        usage => { state.usage = usage; updatePrerequisite(index); }).then(text => {
        if (disposed || cancel.signal.aborted) return;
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
        dialog.insertAdjacentHTML("beforeend", renderConceptCard(report, saved));
        update(saved.id);
        const link = container.querySelector<HTMLElement>(`[data-prerequisite="${index}"]`)!;
        link.textContent = zh ? "查看解释 ↗" : "Read explanation ↗";
        annotateTerms(container, concepts);
        actions.updated?.(report);
        const placeholder = dialog.querySelector<HTMLElement>(`[data-prerequisite-card="${index}"]`)!;
        if (dialog.open && !placeholder.hidden) {
          show(saved.id); update(saved.id);
          const heading = dialog.querySelector<HTMLElement>(`[data-concept-card="${saved.id}"] h3`)!;
          heading.tabIndex = -1; heading.focus({ preventScroll: true });
        }
      }).catch(error => { state.message = cancel.signal.aborted ? (zh ? "任务已取消。" : "Task cancelled.") : error instanceof Error ? error.message : String(error); })
        .finally(() => { state.running = false; updatePrerequisite(index); const card = prerequisiteConcept(report, index); if (card) update(card.id); });
    } else if (target.dataset.concept) {
      const concept = concepts.find(concept => concept.id === target.dataset.concept);
      if (!concept) return;
      show(concept.id);
      container.querySelector("#concept-title")!.textContent = zh ? "背景知识" : "Background";
      update(concept.id);
    } else if (target.dataset.cancelConcept) states.get(target.dataset.cancelConcept)?.cancel?.abort();
    else if (target.dataset.explainConcept) {
      const id = target.dataset.explainConcept, concept = concepts.find(concept => concept.id === id)!;
      const previous = states.get(id);
      if (previous?.text) {
        // Navigation captures the reading position before disposing this dialog.
        void actions.openRelated?.(previous.text, concept.term).then(opened => {
          if (!opened) { previous.message = zh ? "打开失败，请重试。" : "Could not open the explanation. Please retry."; update(id); }
        }).catch(error => { previous.message = String(error); update(id); });
        return;
      }
      if (previous?.running || !actions.explain || !actions.canGenerate?.()) return;
      const cancel = new AbortController(), state: State = { running: true, message: zh ? "正在提交原论文解读任务…" : "Submitting original-paper task…", cancel };
      states.set(id, state); update(id);
      void actions.explain(report, concept, text => { state.message = text; update(id); }, cancel.signal,
        usage => { state.usage = usage; update(id); }).then(text => {
        state.text = text; state.message = zh ? "解读已准备好，可随时打开。" : "The explanation is ready to open.";
      }).catch(error => { state.message = cancel.signal.aborted ? (zh ? "任务已取消。" : "Task cancelled.") : error instanceof Error ? error.message : String(error); })
        .finally(() => { state.running = false; update(id); });
    }
  }, { signal: controller.signal });
  dialog.addEventListener("close", () => {
    if (!dialog.open) restorePosition();
  }, { signal: controller.signal });
  document.addEventListener("vispaper-connection", () => {
    for (const concept of concepts) update(concept.id);
    report.analysis.prerequisites.forEach((_, index) => updatePrerequisite(index));
  }, { signal: controller.signal });
  container.querySelector("#close-concept")!.addEventListener("click", close, { signal: controller.signal });
  dialog.addEventListener("click", event => { if (event.target === dialog) { const box = dialog.getBoundingClientRect(); if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) close(); } }, { signal: controller.signal });
  return () => { disposed = true; controller.abort(); for (const state of states.values()) state.cancel?.abort(); if (dialog.open) dialog.close(); };
}
