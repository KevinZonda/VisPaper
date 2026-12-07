import { compile } from "vega-lite";
import { parse, View } from "vega";
import type { Report } from "./schema.js";
import { visualEntries } from "./content.js";
import { chartSpec } from "./charts.js";
import { layoutDiagram } from "./diagram.js";
import { renderInlineMath } from "./format.js";
import { mountConcepts, type ConceptActions } from "./concept-reader.js";
import { mountOverview } from "./overview-reader.js";
import { mountMethod } from "./method-reader.js";

export function mountReader(container: HTMLElement, report: Report, actions: ConceptActions = {}): () => void {
  const controller = new AbortController();
  const { signal } = controller;
  const cleanups: (() => void)[] = [];
  cleanups.push(mountConcepts(container, report, actions));
  cleanups.push(mountOverview(container, report));
  cleanups.push(mountMethod(container, report.reader.language));
  let disposed = false;
  const dialog = container.querySelector<HTMLDialogElement>("#evidence-dialog")!;
  function openEvidence(pageNumber: number, evidenceId?: string): void {
    const page = report.source.pages.find((p) => p.number === pageNumber);
    const evidence = report.analysis.evidence.find((e) => e.id === evidenceId);
    container.querySelector("#evidence-meta")!.textContent =
      `${evidenceId ? `${evidenceId} · ` : ""}${report.reader.language === "zh" ? "原文第" : "Source page"} ${pageNumber} ${report.reader.language === "zh" ? "页" : ""}`;
    const quote = container.querySelector<HTMLElement>("#evidence-quote")!;
    quote.textContent = evidence?.quote ?? "";
    quote.hidden = !evidence;
    const image = container.querySelector<HTMLImageElement>("#evidence-image")!;
    image.hidden = !page?.image;
    if (page?.image) image.src = page.image;
    else image.removeAttribute("src");
    container.querySelector("#evidence-page-text")!.textContent = page?.text ?? "";
    if (!dialog.open) dialog.showModal();
  }
  container.addEventListener("click", (event) => {
    const target = (event.target instanceof Element ? event.target : null)?.closest<HTMLElement>(
      "[data-evidence],[data-page]",
    );
    if (target?.dataset.evidence) {
      const evidence = report.analysis.evidence.find(
        (e) => e.id === target.dataset.evidence,
      );
      if (evidence) openEvidence(evidence.page, evidence.id);
    } else if (target?.dataset.page) openEvidence(Number(target.dataset.page));
  }, { signal });
  container
    .querySelector("#close-evidence")!
    .addEventListener("click", () => dialog.close(), { signal });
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
  }, { signal });
  container.querySelector("#download-report")!.addEventListener("click", () => {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "vispaper-report.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, { signal });
  for (const image of container.querySelectorAll<HTMLImageElement>(
    "[data-source-page]",
  )) {
    const page = report.source.pages.find(
      (p) => p.number === Number(image.dataset.sourcePage),
    );
    if (page?.image) image.src = page.image;
  }
  for (const { id, visual } of visualEntries(report.narrative)) {
    if (visual.kind === "flow") {
      const root = container.querySelector<HTMLElement>(
        `[data-visual="${id}"]`,
      )!;
      let current = 0;
      const update = (): void => {
        root.querySelector(".step-detail")!.innerHTML =
          renderInlineMath(visual.steps[current]!.detail);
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
      }, { signal });
    }
    if (visual.kind === "diagram") {
      const root = container.querySelector<HTMLElement>(`[data-visual="${id}"]`)!;
      const scroll = root.querySelector<HTMLElement>(".diagram-scroll")!;
      const board = root.querySelector<HTMLElement>(".diagram-board")!;
      const svg = root.querySelector<SVGSVGElement>(".diagram-links")!;
      const updateLayout = (): void => {
        if (disposed) return;
        const layout = layoutDiagram(visual, scroll.clientWidth);
        board.style.width = `${layout.width}px`;
        board.style.height = `${layout.height}px`;
        svg.setAttribute("width", String(layout.width));
        svg.setAttribute("height", String(layout.height));
        svg.setAttribute("viewBox", `0 0 ${layout.width} ${layout.height}`);
        for (const item of layout.nodes) {
          const index = visual.nodes.findIndex(node => node.id === item.node.id);
          const button = root.querySelector<HTMLElement>(`[data-node="${index}"]`)!;
          Object.assign(button.style, { left: `${item.x}px`, top: `${item.y}px`, width: `${layout.nodeWidth}px`, height: `${layout.nodeHeight}px` });
        }
        root.querySelectorAll<SVGPathElement>(".diagram-edge").forEach((path, index) => path.setAttribute("d", layout.edges[index]!.path));
        scroll.scrollLeft = 0;
      };
      updateLayout();
      let width = scroll.clientWidth;
      const observer = new ResizeObserver(() => {
        if (scroll.clientWidth === width) return;
        width = scroll.clientWidth;
        updateLayout();
      });
      observer.observe(scroll);
      cleanups.push(() => observer.disconnect());
      root.addEventListener("click", (event) => {
        const button = (event.target instanceof Element ? event.target : null)?.closest<HTMLButtonElement>("[data-node]");
        if (!button) return;
        const index = Number(button.dataset.node);
        for (const node of root.querySelectorAll<HTMLButtonElement>("[data-node]")) {
          const active = Number(node.dataset.node) === index;
          node.classList.toggle("active", active);
          node.setAttribute("aria-pressed", String(active));
        }
        for (const detail of root.querySelectorAll<HTMLElement>("[data-node-detail]"))
          detail.hidden = Number(detail.dataset.nodeDetail) !== index;
      }, { signal });
    }
    if (visual.kind === "chart" || visual.kind === "plot") {
      const root = container.querySelector<HTMLElement>(`#chart-${id}`)!;
      let view: View | undefined;
      const draw = async (): Promise<void> => {
        if (disposed) return;
        view?.finalize();
        root.replaceChildren();
        const spec = compile(chartSpec(visual, root.clientWidth)).spec;
        view = new View(parse(spec), {
          renderer: "svg",
          container: root,
          hover: true,
        });
        await view.runAsync();
      };
      const showError = (error: unknown): void => {
        if (disposed) return;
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
      cleanups.push(() => {
        observer.disconnect();
        clearTimeout(timer);
        view?.finalize();
      });
    }
  }
  const navigation = [
    ...container.querySelectorAll<HTMLAnchorElement>(".sidebar nav a"),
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
  container
    .querySelectorAll(".paper-section,.overview-section")
    .forEach((section) => observer.observe(section));
  const progress = container.querySelector<HTMLElement>(".reading-progress")!;
  function scrollProgress(): void {
    const max = document.documentElement.scrollHeight - innerHeight;
    progress.style.width = `${max > 0 ? (scrollY / max) * 100 : 0}%`;
  }
  addEventListener("scroll", scrollProgress, { passive: true, signal });
  addEventListener("resize", scrollProgress, { signal });
  scrollProgress();

  return () => {
    disposed = true;
    controller.abort();
    observer.disconnect();
    for (const cleanup of cleanups) cleanup();
    if (dialog.open) dialog.close();
  };
}
