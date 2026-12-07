import type { Overview } from "./overview-schema.js";
import { overviewDiagram } from "./overview.js";
import { layoutDiagram } from "./diagram.js";

/** Distance is the shortest displayed relationship path, independent of citation location. */
export function lineageDistances(overview: Overview): Map<string, number> {
  const focus = overview.nodes.find(node => node.role === "focus"), distances = new Map<string, number>();
  if (!focus) return distances;
  distances.set(focus.id, 0);
  const queue = [focus.id];
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i]!;
    for (const edge of overview.edges) {
      const next = edge.from === id ? edge.to : edge.to === id ? edge.from : undefined;
      if (next && !distances.has(next)) { distances.set(next, distances.get(id)! + 1); queue.push(next); }
    }
  }
  return distances;
}
export function domainMembers(overview: Overview, id: string): string[] {
  return overview.nodes.filter(node => (node.domainIds ?? []).some(member => {
    const seen = new Set<string>();
    while (!seen.has(member)) {
      if (member === id) return true;
      seen.add(member);
      const parent = overview.domains?.find(domain => domain.id === member)?.parentId;
      if (!parent) return false;
      member = parent;
    }
    return false;
  })).map(node => node.id);
}
export function layoutLineage(overview: Overview, availableWidth = Infinity, expanded = false) {
  const distances = lineageDistances(overview), nodes = overview.nodes.filter(node => expanded || (distances.get(node.id) ?? Infinity) <= 1);
  const visible = new Set(nodes.map(node => node.id));
  const edges = overview.edges.filter(edge => visible.has(edge.from) && visible.has(edge.to));
  const layout = layoutDiagram(overviewDiagram({ ...overview, nodes, edges }), availableWidth, "compact");
  const regions = (overview.domains ?? []).flatMap((domain, index) => {
    const members = new Set(domainMembers(overview, domain.id)), positions = layout.nodes.filter(node => members.has(node.node.id));
    if (!positions.length) return [];
    const left = Math.min(...positions.map(node => node.x)), right = Math.max(...positions.map(node => node.x + layout.nodeWidth));
    const top = Math.min(...positions.map(node => node.y)), bottom = Math.max(...positions.map(node => node.y + layout.nodeHeight));
    const hasChildren = overview.domains!.some(item => item.parentId === domain.id), padding = hasChildren ? 28 : 16;
    return [{ id: domain.id, index, cx: (left + right) / 2, cy: (top + bottom) / 2,
      rx: (right - left) / Math.SQRT2 + padding, ry: (bottom - top) / Math.SQRT2 + padding }];
  });
  const minX = Math.min(0, ...regions.map(region => region.cx - region.rx)), minY = Math.min(0, ...regions.map(region => region.cy - region.ry));
  const shiftX = regions.length ? 12 - minX : 0, shiftY = regions.length ? 12 - minY : 0;
  return { ...layout, visible, relations: edges, distances, regions, shiftX, shiftY,
    width: Math.max(layout.width, ...regions.map(region => region.cx + region.rx)) + shiftX + (regions.length ? 12 : 0),
    height: Math.max(layout.height, ...regions.map(region => region.cy + region.ry)) + shiftY + (regions.length ? 12 : 0) };
}
