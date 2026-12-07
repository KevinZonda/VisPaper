import type { Overview } from "../core/overview-schema.js";
import { overviewDiagram } from "../core/overview.js";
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
  if (overview.domains?.length) {
    // Put different areas around the shared work, so one area's enclosure does not
    // simply cover every unrelated node in a topological column.
    const width = 148, height = Math.max(88, layout.nodeHeight), focus = nodes.find(node => node.role === "focus")!;
    const others = nodes.filter(node => node !== focus), angles = new Map<string, number>();
    const direct = others.filter(node => distances.get(node.id) === 1);
    const groups = overview.domains.map(domain => direct.filter(node => node.domainIds?.[0] === domain.id));
    const unassigned = direct.filter(node => !node.domainIds?.length);
    const sectors = [...groups.filter(group => group.length), ...(unassigned.length ? [unassigned] : [])];
    sectors.forEach((group, index) => group.forEach((node, item) => {
      const sector = 360 / sectors.length, spread = group.length > 1 ? Math.min(sector - 12, 70) : 0;
      angles.set(node.id, (-150 + index * sector + (item / Math.max(1, group.length - 1) - .5) * spread) * Math.PI / 180);
    }));
    for (const node of others.filter(node => (distances.get(node.id) ?? 0) > 1).sort((a, b) => distances.get(a.id)! - distances.get(b.id)!)) {
      const edge = overview.edges.find(edge => (edge.from === node.id && distances.get(edge.to) === distances.get(node.id)! - 1) || (edge.to === node.id && distances.get(edge.from) === distances.get(node.id)! - 1));
      const parent = edge?.from === node.id ? edge.to : edge?.from;
      angles.set(node.id, angles.get(parent ?? "") ?? 0);
    }
    let radius = 190;
    const place = () => nodes.map(node => {
      const distance = distances.get(node.id) ?? 0, angle = angles.get(node.id) ?? 0;
      const r = distance ? radius + (distance - 1) * (Math.max(width, height) + 35) : 0;
      return { node: { id: node.id, label: node.term, detail: node.summary, evidenceIds: node.evidenceIds }, x: Math.cos(angle) * r, y: Math.sin(angle) * r };
    });
    let positions = place();
    for (let attempt = 0; attempt < 30 && positions.some((a, i) => positions.slice(i + 1).some(b => Math.abs(a.x - b.x) < width + 12 && Math.abs(a.y - b.y) < height + 12)); attempt++) { radius += 24; positions = place(); }
    const left = Math.min(...positions.map(node => node.x)) - 20, top = Math.min(...positions.map(node => node.y)) - 20;
    positions = positions.map(node => ({ ...node, x: node.x - left, y: node.y - top }));
    layout.nodes = positions; layout.nodeWidth = width; layout.nodeHeight = height;
    layout.width = Math.max(...positions.map(node => node.x + width)) + 20;
    layout.height = Math.max(...positions.map(node => node.y + height)) + 20;
    layout.edges = overviewDiagram({ ...overview, nodes, edges }).edges.map(edge => {
      const from = positions.find(node => node.node.id === edge.from)!, to = positions.find(node => node.node.id === edge.to)!;
      const dx = to.x - from.x, dy = to.y - from.y, scale = Math.min(width / 2 / Math.max(Math.abs(dx), 1), height / 2 / Math.max(Math.abs(dy), 1));
      const x1 = from.x + width / 2 + dx * scale, y1 = from.y + height / 2 + dy * scale;
      const x2 = to.x + width / 2 - dx * scale, y2 = to.y + height / 2 - dy * scale;
      return { edge, path: Math.abs(dx) >= Math.abs(dy) ? `M ${x1} ${y1} C ${(x1 + x2) / 2} ${y1}, ${(x1 + x2) / 2} ${y2}, ${x2} ${y2}` : `M ${x1} ${y1} C ${x1} ${(y1 + y2) / 2}, ${x2} ${(y1 + y2) / 2}, ${x2} ${y2}` };
    });
  }
  const regions = (overview.domains ?? []).flatMap((domain, index) => {
    const members = new Set(domainMembers(overview, domain.id)), positions = layout.nodes.filter(node => members.has(node.node.id));
    if (!positions.length) return [];
    const hasChildren = overview.domains!.some(item => item.parentId === domain.id), padding = hasChildren ? 28 : 16;
    const enclosure = (items: typeof positions) => {
      const left = Math.min(...items.map(node => node.x)), right = Math.max(...items.map(node => node.x + layout.nodeWidth));
      const top = Math.min(...items.map(node => node.y)), bottom = Math.max(...items.map(node => node.y + layout.nodeHeight));
      return { id: domain.id, index, cx: (left + right) / 2, cy: (top + bottom) / 2,
        rx: (right - left) / Math.SQRT2 + padding, ry: (bottom - top) / Math.SQRT2 + padding };
    };
    const excludesOthers = (region: ReturnType<typeof enclosure>) => layout.nodes.every(node => members.has(node.node.id) ||
      ((node.x + layout.nodeWidth / 2 - region.cx) / region.rx) ** 2 + ((node.y + layout.nodeHeight / 2 - region.cy) / region.ry) ** 2 >= 1);
    const direct = positions.filter(node => (distances.get(node.node.id) ?? 0) <= 1);
    const base = direct.length ? direct : [positions[0]!], main = enclosure(base), anchor = base.find(node => distances.get(node.node.id) === 0) ?? base[0]!;
    const bubbles = excludesOthers(main) ? [main] : base.map(node => {
      const pair = enclosure([anchor, node]); return excludesOthers(pair) ? pair : enclosure([node]);
    });
    const covered = [...base];
    for (const node of positions.filter(node => !base.includes(node))) {
      const nearest = [...covered].sort((a, b) => Math.hypot(a.x - node.x, a.y - node.y) - Math.hypot(b.x - node.x, b.y - node.y))[0]!;
      const pair = enclosure([nearest, node]); bubbles.push(excludesOthers(pair) ? pair : enclosure([node])); covered.push(node);
    }
    return bubbles;
  });
  const minX = Math.min(0, ...regions.map(region => region.cx - region.rx)), minY = Math.min(0, ...regions.map(region => region.cy - region.ry));
  const shiftX = regions.length ? 12 - minX : 0, shiftY = regions.length ? 12 - minY : 0;
  return { ...layout, visible, relations: edges, distances, regions, shiftX, shiftY,
    width: Math.max(layout.width, ...regions.map(region => region.cx + region.rx)) + shiftX + (regions.length ? 12 : 0),
    height: Math.max(layout.height, ...regions.map(region => region.cy + region.ry)) + shiftY + (regions.length ? 12 : 0) };
}
