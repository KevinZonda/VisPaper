import { compile } from "vega-lite";
import { parse, View } from "vega";
import type { Report } from "./schema.js";

const report = JSON.parse(
  document.getElementById("report-data")!.textContent!,
) as Report;
const dialog = document.querySelector<HTMLDialogElement>("#evidence-dialog")!;
function openEvidence(pageNumber: number, evidenceId?: string): void {
  const page = report.source.pages.find((p) => p.number === pageNumber);
  const evidence = report.analysis.evidence.find((e) => e.id === evidenceId);
  document.querySelector("#evidence-meta")!.textContent =
    `${evidenceId ? `${evidenceId} · ` : ""}${report.reader.language === "zh" ? "原文第" : "Source page"} ${pageNumber} ${report.reader.language === "zh" ? "页" : ""}`;
  const quote = document.querySelector<HTMLElement>("#evidence-quote")!;
  quote.textContent = evidence?.quote ?? "";
  quote.hidden = !evidence;
  const image = document.querySelector<HTMLImageElement>("#evidence-image")!;
  image.hidden = !page?.image;
  if (page?.image) image.src = page.image;
  else image.removeAttribute("src");
  document.querySelector("#evidence-page-text")!.textContent = page?.text ?? "";
  if (!dialog.open) dialog.showModal();
}
document.addEventListener("click", (event) => {
  const target = (event.target as Element).closest<HTMLElement>(
    "[data-evidence],[data-page]",
  );
  if (target?.dataset.evidence) {
    const evidence = report.analysis.evidence.find(
      (e) => e.id === target.dataset.evidence,
    );
    if (evidence) openEvidence(evidence.page, evidence.id);
  } else if (target?.dataset.page) openEvidence(Number(target.dataset.page));
});
document
  .querySelector("#close-evidence")!
  .addEventListener("click", () => dialog.close());
dialog.addEventListener("click", (event) => {
  if (event.target === dialog) {
    const box = dialog.getBoundingClientRect();
    if (
      event.clientX < box.left ||
      event.clientX > box.right ||
      event.clientY < box.top ||
      event.clientY > box.bottom
    )
      dialog.close();
  }
});
document.querySelector("#download-report")!.addEventListener("click", () => {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "vispaper-report.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
for (const image of document.querySelectorAll<HTMLImageElement>(
  "[data-source-page]",
)) {
  const page = report.source.pages.find(
    (p) => p.number === Number(image.dataset.sourcePage),
  );
  if (page?.image) image.src = page.image;
}
for (const section of report.narrative.sections) {
  const visual = section.visual;
  if (visual.kind === "flow") {
    const root = document.querySelector<HTMLElement>(
      `[data-visual="${section.id}"]`,
    )!;
    let current = 0;
    const update = (): void => {
      root.querySelector(".step-detail")!.textContent =
        visual.steps[current]!.detail;
      root.querySelector(".step-count")!.textContent =
        `${current + 1} / ${visual.steps.length}`;
      for (const button of root.querySelectorAll<HTMLButtonElement>(
        "[data-step]",
      )) {
        const active = Number(button.dataset.step) === current;
        button.classList.toggle("active", active);
        button.setAttribute("aria-pressed", String(active));
      }
      root.querySelector<HTMLButtonElement>('[data-action="prev"]')!.disabled =
        current === 0;
      root.querySelector<HTMLButtonElement>('[data-action="next"]')!.disabled =
        current === visual.steps.length - 1;
    };
    root.addEventListener("click", (event) => {
      const button = (event.target as Element).closest<HTMLButtonElement>(
        "button",
      );
      if (!button) return;
      if (button.dataset.step !== undefined)
        current = Number(button.dataset.step);
      if (button.dataset.action === "next")
        current = Math.min(current + 1, visual.steps.length - 1);
      if (button.dataset.action === "prev") current = Math.max(current - 1, 0);
      if (button.dataset.action === "all") {
        const full = root.querySelector<HTMLOListElement>(".full-flow")!;
        full.hidden = !full.hidden;
        button.setAttribute("aria-expanded", String(!full.hidden));
      }
      update();
    });
  }
  if (visual.kind === "chart") {
    const root = document.getElementById(`chart-${section.id}`)!;
    let view: View | undefined;
    const draw = async (): Promise<void> => {
      view?.finalize();
      root.replaceChildren();
      const spec = compile({
        $schema: "https://vega.github.io/schema/vega-lite/v6.json",
        width: Math.max(160, root.clientWidth - 90),
        height: Math.max(140, visual.data.length * 42),
        data: { values: visual.data },
        mark: { type: "bar", cornerRadiusEnd: 4, color: "#416e68", size: 22 },
        encoding: {
          y: {
            field: "label",
            type: "nominal",
            sort: null,
            title: null,
            axis: { labelLimit: 200 },
          },
          x: {
            field: "value",
            type: "quantitative",
            title: `${visual.yLabel}${visual.unit ? ` (${visual.unit})` : ""}`,
            scale: { zero: true },
          },
          tooltip: [
            { field: "label", title: visual.xLabel },
            { field: "value", title: visual.yLabel },
            { field: "evidenceId", title: "Evidence" },
          ],
        },
        config: {
          background: "transparent",
          view: { stroke: null },
          axis: {
            labelFont: "system-ui",
            titleFont: "system-ui",
            labelFontSize: 12,
            titleFontSize: 12,
            gridColor: "#e2e7e3",
            domain: false,
            tickColor: "#e2e7e3",
            labelColor: "#52625e",
            titleColor: "#52625e",
          },
        },
      }).spec;
      view = new View(parse(spec), {
        renderer: "svg",
        container: root,
        hover: true,
      });
      await view.runAsync();
    };
    const showError = (error: unknown): void => {
      root.textContent = `Chart unavailable; values are in the table. ${String(error)}`;
    };
    // Render immediately: background tabs may defer ResizeObserver callbacks.
    void draw().catch(showError);
    let timer: ReturnType<typeof setTimeout>;
    let width = root.clientWidth;
    const observer = new ResizeObserver(() => {
      if (root.clientWidth === width) return;
      width = root.clientWidth;
      clearTimeout(timer);
      timer = setTimeout(() => {
        void draw().catch(showError);
      }, 100);
    });
    observer.observe(root);
  }
}
const navigation = [
  ...document.querySelectorAll<HTMLAnchorElement>(".sidebar nav a"),
];
const observer = new IntersectionObserver(
  (entries) => {
    for (const entry of entries)
      if (entry.isIntersecting)
        for (const link of navigation)
          link.classList.toggle("active", link.hash === `#${entry.target.id}`);
  },
  { rootMargin: "-10% 0px -65% 0px" },
);
document
  .querySelectorAll(".paper-section")
  .forEach((section) => observer.observe(section));
const progress = document.querySelector<HTMLElement>(".reading-progress")!;
function scrollProgress(): void {
  const max = document.documentElement.scrollHeight - innerHeight;
  progress.style.width = `${max > 0 ? (scrollY / max) * 100 : 0}%`;
}
addEventListener("scroll", scrollProgress, { passive: true });
scrollProgress();
