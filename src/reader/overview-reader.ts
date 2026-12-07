import type { Report } from "../core/schema.js";
import { domainMembers, layoutLineage } from "./lineage-layout.js";

export function mountOverview(container: HTMLElement, report: Report): () => void {
  const overview = report.analysis.overview, root = container.querySelector<HTMLElement>("[data-lineage]");
  if (!overview?.nodes.length || !root) return () => {};
  const controller = new AbortController(), scroll = root.querySelector<HTMLElement>(".lineage-scroll")!;
  const board = root.querySelector<HTMLElement>(".lineage-board")!, svg = root.querySelector<SVGSVGElement>(".lineage-links")!;
  const focus = overview.nodes.find(node => node.role === "focus")!.id;
  let expanded = false, selection: { kind: "node" | "edge" | "domain"; id: string } = { kind: "node", id: focus };
  const updateSelection = (): void => {
    for (const element of root.querySelectorAll<HTMLElement | SVGElement>("[data-lineage-node],[data-lineage-edge],[data-lineage-domain]")) {
      const active = (selection.kind === "node" ? element.dataset.lineageNode : selection.kind === "edge" ? element.dataset.lineageEdge : element.dataset.lineageDomain) === selection.id;
      element.classList.toggle("active", active); element.setAttribute("aria-pressed", String(active));
    }
    for (const element of root.querySelectorAll<HTMLElement>("[data-lineage-node-detail],[data-lineage-edge-detail],[data-lineage-domain-detail]"))
      element.hidden = (selection.kind === "node" ? element.dataset.lineageNodeDetail : selection.kind === "edge" ? element.dataset.lineageEdgeDetail : element.dataset.lineageDomainDetail) !== selection.id;
    const members = selection.kind === "domain" ? new Set(domainMembers(overview, selection.id)) : undefined;
    board.classList.toggle("lineage-domain-selected", !!members);
    board.querySelectorAll<HTMLElement>(".lineage-node").forEach(node => node.classList.toggle("domain-match", !!members?.has(node.dataset.lineageNode!)));
    board.querySelectorAll<SVGElement>("[data-lineage-region]").forEach(region => region.classList.toggle("active", selection.kind === "domain" && region.dataset.lineageRegion === selection.id));
  };
  const layout = (): void => {
    const positions = layoutLineage(overview, scroll.clientWidth, expanded);
    board.style.width = `${positions.width}px`; board.style.height = `${positions.height}px`;
    svg.setAttribute("width", String(positions.width)); svg.setAttribute("height", String(positions.height));
    svg.setAttribute("viewBox", `0 0 ${positions.width} ${positions.height}`);
    svg.querySelector(".lineage-geometry")!.setAttribute("transform", `translate(${positions.shiftX},${positions.shiftY})`);
    for (const node of overview.nodes) {
      const button = board.querySelector<HTMLElement>(`[data-lineage-node="${node.id}"]`)!, item = positions.nodes.find(item => item.node.id === node.id);
      button.hidden = !item;
      if (item) Object.assign(button.style, { left: `${item.x + positions.shiftX}px`, top: `${item.y + positions.shiftY}px`, width: `${positions.nodeWidth}px`, height: `${positions.nodeHeight}px` });
    }
    for (const edge of overview.edges) {
      const index = positions.relations.indexOf(edge), path = svg.querySelector<SVGElement>(`[data-lineage-edge="${edge.id}"]`)!, label = svg.querySelector<SVGElement>(`[data-lineage-label="${edge.id}"]`)!;
      path.toggleAttribute("hidden", index < 0); label.toggleAttribute("hidden", index < 0);
      root.querySelector<HTMLElement>(`.lineage-relation-list [data-lineage-edge="${edge.id}"]`)!.hidden = index < 0;
      if (index < 0) continue;
      path.setAttribute("d", positions.edges[index]!.path);
      const from = positions.nodes.find(item => item.node.id === edge.from)!, to = positions.nodes.find(item => item.node.id === edge.to)!;
      label.setAttribute("x", String((from.x + to.x + positions.nodeWidth) / 2));
      label.setAttribute("y", String((from.y + to.y + positions.nodeHeight) / 2 - 12));
    }
    const regions = svg.querySelector(".lineage-regions")!;
    regions.replaceChildren(...positions.regions.map(position => {
      const region = document.createElementNS("http://www.w3.org/2000/svg", "ellipse");
      region.setAttribute("class", `lineage-domain-region domain-${position.index}`); region.dataset.lineageRegion = position.id; region.setAttribute("aria-hidden", "true");
      for (const key of ["cx", "cy", "rx", "ry"] as const) region.setAttribute(key, String(position[key]));
      return region;
    }));
    for (const button of root.querySelectorAll<HTMLElement>("[data-lineage-depth]")) button.setAttribute("aria-pressed", String((button.dataset.lineageDepth === "2") === expanded));
    if (!expanded && (selection.kind === "node" && !positions.visible.has(selection.id) || selection.kind === "edge" && !positions.relations.some(edge => edge.id === selection.id))) selection = { kind: "node", id: focus };
    updateSelection();
    const anchor = positions.nodes.find(node => node.node.id === (selection.kind === "node" ? selection.id : focus));
    if (anchor) scroll.scrollLeft = Math.max(0, anchor.x + positions.shiftX + positions.nodeWidth / 2 - scroll.clientWidth / 2);
  };
  const activate = (event: Event): void => {
    const target = (event.target instanceof Element ? event.target : null)?.closest<HTMLElement | SVGElement>("[data-lineage-node],[data-lineage-edge],[data-lineage-domain],[data-lineage-depth]");
    if (!target) return;
    if (target.dataset.lineageDepth) { expanded = target.dataset.lineageDepth === "2"; layout(); return; }
    const id = target.dataset.lineageNode ?? target.dataset.lineageEdge ?? target.dataset.lineageDomain!;
    const kind = target.dataset.lineageNode ? "node" : target.dataset.lineageEdge ? "edge" : "domain";
    selection = { kind, id };
    if (kind === "node" && board.querySelector<HTMLElement>(`[data-lineage-node="${id}"]`)?.hidden) { expanded = true; layout(); }
    else updateSelection();
  };
  root.addEventListener("click", activate, { signal: controller.signal });
  root.addEventListener("keydown", event => {
    if ((event.key === "Enter" || event.key === " ") && event.target instanceof SVGElement && event.target.hasAttribute("data-lineage-edge")) { event.preventDefault(); activate(event); }
  }, { signal: controller.signal });
  layout();
  let width = scroll.clientWidth, frame = 0;
  const observer = new ResizeObserver(() => { if (scroll.clientWidth !== width) { width = scroll.clientWidth; cancelAnimationFrame(frame); frame = requestAnimationFrame(layout); } });
  observer.observe(scroll);
  return () => { controller.abort(); observer.disconnect(); cancelAnimationFrame(frame); };
}
