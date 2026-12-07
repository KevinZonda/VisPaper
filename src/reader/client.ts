import { mountReader } from "./runtime.js";
import { mountReportView } from "./components/reader-root.js";
import { parseReport } from "../core/report.js";

const root = document.getElementById("offline-reader-root");
const report = parseReport(JSON.parse(document.getElementById("report-data")!.textContent!), true, root?.dataset.draft === "true");
// Older exported documents have no dedicated React mounting boundary.
const cleanup = root ? mountReportView(root, report) : mountReader(document.body, report);
addEventListener("pagehide", event => { if (!event.persisted) cleanup(); });
