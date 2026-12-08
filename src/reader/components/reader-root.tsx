import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { Report } from "../../core/schema.js";
import { mountReader } from "../runtime.js";
import type { ConceptActions } from "../concept-reader.js";
import { ReportView } from "./report.js";

export interface ReaderRootOptions { allowImport?: boolean }

/** The report owns this root; widget adapters mount after React has committed. */
export function mountReportView(container: HTMLElement, report: Report, actions: ConceptActions = {}, options: ReaderRootOptions = {}): () => void {
  const root = createRoot(container);
  let cleanup: (() => void) | undefined, disposed = false;
  try {
    // Replacing pre-rendered markup keeps this synchronous for navigation and
    // reading-position restoration. The pre-rendered content remains readable
    // while the self-contained browser bundle loads.
    flushSync(() => root.render(<ReportView report={report} actions={actions} allowImport={options.allowImport} conceptHostOnly />));
    cleanup = mountReader(container, report, actions);
  } catch (error) {
    flushSync(() => root.unmount());
    throw error;
  }
  return () => {
    if (disposed) return;
    disposed = true;
    try { cleanup?.(); }
    finally { flushSync(() => root.unmount()); }
  };
}
