import type { Report } from "./schema.js";
import { overviewDiagram } from "./overview.js";
import { layoutDiagram } from "./diagram.js";

export function mountOverview(container: HTMLElement, report: Report): () => void {
  const overview = report.analysis.overview;
  const root = container.querySelector<HTMLElement>("[data-lineage]");
  if (!overview?.nodes.length || !root) return () => {};
  const controller = new AbortController();
  const diagram = overviewDiagram(overview);
  const scroll = root.querySelector<HTMLElement>(".lineage-scroll")!;
  const board = root.querySelector<HTMLElement>(".lineage-board")!;
  const svg = root.querySelector<SVGSVGElement>(".lineage-links")!;
  const layout = (): void => {
    const positions = layoutDiagram(diagram, scroll.clientWidth, "compact");
    board.style.width = `${positions.width}px`; board.style.height = `${positions.height}px`;
    svg.setAttribute("width", String(positions.width)); svg.setAttribute("height", String(positions.height));
    svg.setAttribute("viewBox", `0 0 ${positions.width} ${positions.height}`);
    for (const item of positions.nodes) {
      const button = root.querySelector<HTMLElement>(`[data-lineage-node="${item.node.id}"]`)!;
      Object.assign(button.style, { left: `${item.x}px`, top: `${item.y}px`, width: `${positions.nodeWidth}px`, height: `${positions.nodeHeight}px` });
    }
    positions.edges.forEach(({ edge, path }, index) => {
      const id = overview.edges[index]!.id;
      root.querySelector(`[data-lineage-edge="${id}"]`)!.setAttribute("d", path);
      const from = positions.nodes.find(item => item.node.id === edge.from)!, to = positions.nodes.find(item => item.node.id === edge.to)!;
      const label = root.querySelector(`[data-lineage-label="${id}"]`)!;
      label.setAttribute("x", String((from.x + to.x + positions.nodeWidth) / 2));
      label.setAttribute("y", String((from.y + to.y + positions.nodeHeight) / 2 - 12));
    });
  };
  const select = (kind: "node" | "edge", id: string): void => {
    for (const element of root.querySelectorAll<HTMLElement | SVGElement>("[data-lineage-node],[data-lineage-edge]")) {
      const active = (kind === "node" ? element.dataset.lineageNode : element.dataset.lineageEdge) === id;
      element.classList.toggle("active", active); element.setAttribute("aria-pressed", String(active));
    }
    for (const element of root.querySelectorAll<HTMLElement>("[data-lineage-node-detail],[data-lineage-edge-detail]"))
      element.hidden = (kind === "node" ? element.dataset.lineageNodeDetail : element.dataset.lineageEdgeDetail) !== id;
  };
  const activate = (event: Event): void => {
    const target = (event.target instanceof Element ? event.target : null)?.closest<HTMLElement | SVGElement>("[data-lineage-node],[data-lineage-edge]");
    if (target?.dataset.lineageNode) select("node", target.dataset.lineageNode);
    else if (target?.dataset.lineageEdge) select("edge", target.dataset.lineageEdge);
  };
  root.addEventListener("click", activate, { signal: controller.signal });
  root.addEventListener("keydown", event => {
    if ((event.key === "Enter" || event.key === " ") && event.target instanceof SVGElement && event.target.hasAttribute("data-lineage-edge")) {
      event.preventDefault(); activate(event);
    }
  }, { signal: controller.signal });
  layout();
  let width = scroll.clientWidth;
  let frame = 0;
  const observer = new ResizeObserver(() => {
    if (scroll.clientWidth === width) return;
    width = scroll.clientWidth;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(layout);
  });
  observer.observe(scroll);
  return () => { controller.abort(); observer.disconnect(); cancelAnimationFrame(frame); };
}
