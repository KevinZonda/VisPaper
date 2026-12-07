import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import type { Report } from "../core/schema.js";
import { EvidenceContent, selectEvidence, type EvidenceSelection } from "./components/evidence.js";

/** This adapter owns only the empty evidence-dialog host's children. */
export function mountEvidence(container: HTMLElement, report: Report): () => void {
  const dialog = container.querySelector<HTMLDialogElement>("#evidence-dialog");
  if (!dialog) return () => {};
  const root = createRoot(dialog), controller = new AbortController();
  let selection: EvidenceSelection | undefined, opener: HTMLElement | undefined, disposed = false;
  const render = (): void => {
    if (!disposed) flushSync(() => root.render(createElement(EvidenceContent, { language: report.reader.language, selection, onClose: close })));
  };
  const restoreFocus = (): void => {
    if (opener?.isConnected && !disposed) opener.focus({ preventScroll: true });
    opener = undefined;
  };
  function close(): void {
    dialog!.close(); restoreFocus(); selection = undefined; render();
  }
  render();
  container.addEventListener("click", event => {
    const target = (event.target instanceof Element ? event.target : null)?.closest<HTMLElement>("[data-evidence],[data-page]");
    if (!target || !container.contains(target)) return;
    const evidence = target.dataset.evidence ? report.analysis.evidence.find(item => item.id === target.dataset.evidence) : undefined;
    if (target.dataset.evidence && !evidence) return;
    const next = selectEvidence(report, evidence?.page ?? Number(target.dataset.page), evidence?.id);
    if (!next) return;
    selection = next; opener = target; render();
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
  }, { signal: controller.signal });
  dialog.addEventListener("click", event => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) close();
  }, { signal: controller.signal });
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    restoreFocus(); selection = undefined; render();
  }, { signal: controller.signal });
  return () => {
    if (disposed) return;
    disposed = true; controller.abort(); opener = undefined;
    if (dialog.open) dialog.close();
    flushSync(() => root.unmount());
  };
}
