import type { Diagram } from "../core/schema.js";

export const diagramNodeWidth = 210;
export const diagramNodeHeight = 128;

/** Deterministic layered layout; feedback edges and cycles keep all nodes visible. */
export function layoutDiagram(diagram: Diagram, availableWidth = Infinity, density: "standard" | "compact" = "standard") {
  const compact = density === "compact";
  const baseWidth = compact ? 160 : diagramNodeWidth;
  const levels = new Map(diagram.nodes.map(node => [node.id, 0]));
  const pending = new Map(diagram.nodes.map(node => [node.id, 0]));
  for (const edge of diagram.edges) pending.set(edge.to, (pending.get(edge.to) ?? 0) + 1);
  const queue = diagram.nodes.filter(node => pending.get(node.id) === 0).map(node => node.id);
  const visited = new Set<string>();
  for (let index = 0; index < queue.length; index++) {
    const id = queue[index]!;
    visited.add(id);
    for (const edge of diagram.edges.filter(edge => edge.from === id)) {
      levels.set(edge.to, Math.max(levels.get(edge.to) ?? 0, levels.get(id)! + 1));
      pending.set(edge.to, pending.get(edge.to)! - 1);
      if (pending.get(edge.to) === 0) queue.push(edge.to);
    }
  }
  const remainder = diagram.nodes.filter(node => !visited.has(node.id));
  const start = visited.size ? Math.max(...[...visited].map(id => levels.get(id)!)) + 1 : 0;
  remainder.forEach((node, index) => levels.set(node.id, start + index % 3));
  const groups = new Map<number, Diagram["nodes"]>();
  for (const node of diagram.nodes) {
    const level = levels.get(node.id)!;
    groups.set(level, [...(groups.get(level) ?? []), node]);
  }
  const rows = Math.max(...[...groups.values()].map(group => group.length));
  const lastLevel = Math.max(...groups.keys());
  const hasSideLoop = diagram.edges.some(edge => levels.get(edge.from) === levels.get(edge.to));
  const majorPadding = compact && !hasSideLoop ? 18 : 60, minorPadding = compact ? 14 : 16;
  const horizontalGap = compact ? 56 : 92;
  const vertical = majorPadding * 2 + (lastLevel + 1) * baseWidth + lastLevel * horizontalGap > availableWidth;
  const levelGap = vertical ? (compact ? 40 : 64) : horizontalGap, siblingGap = compact ? 16 : vertical ? 20 : 64;
  const nodeWidth = vertical ? Math.max(104, Math.min(baseWidth, Math.floor((availableWidth - minorPadding * 2 - siblingGap * (rows - 1)) / rows))) : baseWidth;
  const maxLabelUnits = Math.max(...diagram.nodes.map(node => [...node.label].reduce((sum, char) => sum + (char.codePointAt(0)! > 255 ? 1 : 0.6), 0)));
  const labelWidth = (nodeWidth - (compact ? 24 : 28)) / (compact ? 14 : 13);
  const nodeHeight = Math.max(compact ? 72 : vertical ? 96 : diagramNodeHeight,
    Math.ceil(maxLabelUnits / labelWidth) * (compact ? 20 : 23) + (compact ? 44 : 28));
  const nodes = [...groups.entries()].flatMap(([level, group]) => group.map((node, index) => {
    const sibling = index + (rows - group.length) / 2;
    return {
      node,
      x: vertical ? minorPadding + sibling * (nodeWidth + siblingGap) : majorPadding + level * (nodeWidth + levelGap),
      y: vertical ? majorPadding + level * (nodeHeight + levelGap) : minorPadding + sibling * (nodeHeight + siblingGap),
    };
  }));
  const positions = new Map(nodes.map(node => [node.node.id, node]));
  const edges = diagram.edges.map(edge => {
    const from = positions.get(edge.from)!, to = positions.get(edge.to)!;
    const primaryFrom = vertical ? from.y : from.x, primaryTo = vertical ? to.y : to.x;
    const secondaryFrom = vertical ? from.x : from.y, secondaryTo = vertical ? to.x : to.y;
    const primarySize = vertical ? nodeHeight : nodeWidth, secondarySize = vertical ? nodeWidth : nodeHeight;
    const forward = primaryTo > primaryFrom, sameLevel = primaryTo === primaryFrom;
    const p1 = primaryFrom + (forward || sameLevel ? primarySize : 0);
    const p2 = primaryTo + (forward ? 0 : primarySize);
    const s1 = secondaryFrom + secondarySize / 2 - (edge.from === edge.to ? 30 : 0);
    const s2 = secondaryTo + secondarySize / 2 + (edge.from === edge.to ? 30 : 0);
    const bend = forward ? (p2 - p1) / 2 : sameLevel ? 48 : -48;
    const point = (primary: number, secondary: number) => vertical ? `${secondary} ${primary}` : `${primary} ${secondary}`;
    return { edge, path: `M ${point(p1, s1)} C ${point(p1 + bend, s1)}, ${point(sameLevel ? p2 + 48 : p2 - bend, s2)}, ${point(p2, s2)}` };
  });
  return {
    nodes, edges, nodeWidth, nodeHeight,
    width: vertical ? minorPadding * 2 + rows * nodeWidth + (rows - 1) * siblingGap
      : majorPadding * 2 + (lastLevel + 1) * nodeWidth + lastLevel * levelGap,
    height: vertical ? majorPadding * 2 + (lastLevel + 1) * nodeHeight + lastLevel * levelGap
      : minorPadding * 2 + rows * nodeHeight + (rows - 1) * siblingGap,
  };
}
