import type { Report } from "./schema.js";
import type { Concept } from "./background-schema.js";

export interface ConceptActions {
  canGenerate?: () => boolean;
  explain?: (report: Report, concept: Concept, progress: (text: string) => void, signal: AbortSignal) => Promise<string>;
  openRelated?: (text: string, label: string) => Promise<boolean>;
}

function annotateTerms(container: HTMLElement, concepts: Concept[]): void {
  const aliases = concepts.flatMap(concept => [concept.term, ...concept.aliases].map(term => ({ term, concept }))).sort((a, b) => b.term.length - a.term.length);
  const pattern = aliases.map(({ term }) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  if (!pattern) return;
  const regex = new RegExp(pattern, "giu");
  const used = new Map<Element, Set<string>>();
  for (const paragraph of container.querySelectorAll(".paper-section .prose p,.paper-section .question,.paper-section .takeaway p")) {
    const section = paragraph.closest(".paper-section")!;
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
  const concepts = report.version === 2 ? report.background?.concepts : undefined;
  const dialog = container.querySelector<HTMLDialogElement>("#concept-dialog");
  if (!concepts?.length || !dialog) return () => {};
  annotateTerms(container, concepts);
  const zh = report.reader.language === "zh", controller = new AbortController();
  const states = new Map<string, { running?: boolean; text?: string; message?: string; cancel?: AbortController }>();
  let disposed = false;
  const update = (id: string): void => {
    if (disposed) return;
    const card = container.querySelector<HTMLElement>(`[data-concept-card="${id}"]`)!;
    const button = card.querySelector<HTMLButtonElement>("[data-explain-concept]");
    if (!button) return;
    const state = states.get(id);
    const connected = !!actions.explain && !!actions.canGenerate?.();
    button.disabled = !!state?.running || (!state?.text && !connected);
    button.textContent = state?.text ? (zh ? "打开原论文解读" : "Read original-paper explanation") : state?.running ? (zh ? "正在生成…" : "Generating…") : (zh ? "解读原论文" : "Explain original paper");
    card.querySelector<HTMLElement>("[data-cancel-concept]")!.hidden = !state?.running;
    card.querySelector<HTMLElement>("[data-concept-connection]")!.hidden = connected || !!state?.text;
    card.querySelector<HTMLElement>("[data-concept-status]")!.textContent = state?.message ?? "";
  };
  container.addEventListener("click", event => {
    const target = (event.target instanceof Element ? event.target : null)?.closest<HTMLElement>("[data-concept],[data-explain-concept],[data-cancel-concept]");
    if (!target) return;
    if (target.dataset.concept) {
      const concept = concepts.find(concept => concept.id === target.dataset.concept);
      if (!concept) return;
      for (const card of dialog.querySelectorAll<HTMLElement>("[data-concept-card]")) card.hidden = card.dataset.conceptCard !== concept.id;
      container.querySelector("#concept-title")!.textContent = zh ? "背景知识" : "Background";
      update(concept.id);
      if (!dialog.open) dialog.showModal();
      dialog.scrollTop = 0;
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
      const cancel = new AbortController(), state = { running: true, message: zh ? "正在提交原论文解读任务…" : "Submitting original-paper task…", cancel, text: undefined as string | undefined };
      states.set(id, state); update(id);
      void actions.explain(report, concept, text => { state.message = text; update(id); }, cancel.signal).then(text => {
        state.text = text; state.message = zh ? "解读已准备好，可随时打开。" : "The explanation is ready to open.";
      }).catch(error => { state.message = cancel.signal.aborted ? (zh ? "任务已取消。" : "Task cancelled.") : error instanceof Error ? error.message : String(error); })
        .finally(() => { state.running = false; update(id); });
    }
  }, { signal: controller.signal });
  container.querySelector("#close-concept")!.addEventListener("click", () => dialog.close(), { signal: controller.signal });
  dialog.addEventListener("click", event => { if (event.target === dialog) { const box = dialog.getBoundingClientRect(); if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close(); } }, { signal: controller.signal });
  return () => { disposed = true; controller.abort(); for (const state of states.values()) state.cancel?.abort(); if (dialog.open) dialog.close(); };
}
