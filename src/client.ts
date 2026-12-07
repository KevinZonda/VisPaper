import { mountReader } from "./reader.js";
import type { Report } from "./schema.js";

const report = JSON.parse(
  document.getElementById("report-data")!.textContent!,
) as Report;
mountReader(document.body, report);
