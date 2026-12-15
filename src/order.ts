// Stacking order of shapes and connectors: what is drawn over what, and moving items
// to the front or back. Until the user changes it, connectors are drawn under all shapes.

import type { Diagram, DiagramEdge, DiagramNode } from "./model";

export type Item = { edge: DiagramEdge; node?: undefined } | { node: DiagramNode; edge?: undefined };
export type OrderMove = "front" | "forward" | "backward" | "back";
export const ORDER_MOVES: OrderMove[] = ["front", "forward", "backward", "back"];

const idOf = (i: Item) => (i.node ?? i.edge).id;

/**
 * Every item from bottom to top. Items without a z were added since the order was last changed:
 * shapes go on top, and connectors go just above the lower of the two shapes they join.
 */
export function paintOrder(d: Diagram): Item[] {
  const nodeZ = new Map(d.nodes.map((n) => [n.id, n.z ?? Infinity]));
  const edgeZ = (e: DiagramEdge) => e.z ?? Math.min(nodeZ.get(e.from.node) ?? Infinity, nodeZ.get(e.to.node) ?? Infinity) + 0.5;
  const all = [
    ...d.edges.map((edge) => ({ item: { edge } as Item, z: edgeZ(edge) })),
    ...d.nodes.map((node) => ({ item: { node } as Item, z: node.z ?? Infinity })),
  ];
  // Equal values keep their place: connectors before shapes, then the order in the diagram.
  return all.sort((a, b) => (a.z === b.z ? 0 : a.z - b.z)).map((x) => x.item);
}

/** Stores an order in the diagram. z is only kept when connectors and shapes are mixed, so plain files stay tidy. */
export function applyOrder(d: Diagram, items: Item[]): void {
  d.edges = items.flatMap((i) => (i.edge ? [i.edge] : []));
  d.nodes = items.flatMap((i) => (i.node ? [i.node] : []));
  const plain = items.slice(0, d.edges.length).every((i) => i.edge);
  items.forEach((i, z) => {
    const it = i.node ?? i.edge;
    if (plain) delete it.z;
    else it.z = z;
  });
}

/**
 * The order after moving the selected items, or null when nothing would change. Forward and backward
 * step past the next item that overlaps the selection, so each step has a visible effect.
 */
export function reordered(items: Item[], sel: Set<string>, move: OrderMove, overlaps: (a: Item, b: Item) => boolean): Item[] | null {
  const picked = (i: Item) => sel.has(idOf(i));
  let out: Item[];
  if (move === "front") out = [...items.filter((i) => !picked(i)), ...items.filter(picked)];
  else if (move === "back") out = [...items.filter(picked), ...items.filter((i) => !picked(i))];
  else if (move === "forward") {
    const at = items.findIndex((o, j) => !picked(o) && items.some((s, i) => i < j && picked(s) && overlaps(s, o)));
    if (at < 0) return null;
    const below = items.slice(0, at + 1);
    out = [...below.filter((i) => !picked(i)), ...below.filter(picked), ...items.slice(at + 1)];
  } else {
    const at = items.map((o, j) => !picked(o) && items.some((s, i) => i > j && picked(s) && overlaps(s, o))).lastIndexOf(true);
    if (at < 0) return null;
    const above = items.slice(at);
    out = [...items.slice(0, at), ...above.filter(picked), ...above.filter((i) => !picked(i))];
  }
  return out.every((i, n) => i === items[n]) ? null : out;
}
