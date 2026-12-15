// Tests for the stacking order of shapes and connectors.
import { describe, expect, it } from "vitest";
import { makeEdge, makeNode, type Diagram } from "../src/model";
import { applyOrder, paintOrder, reordered, type Item, type OrderMove } from "../src/order";

function sample(): Diagram {
  const nodes = ["a", "b", "c"].map((id) => ({ ...makeNode("rect", 0, 0), id }));
  return { nodes, edges: [{ ...makeEdge("a", "b"), id: "e" }] };
}
const ids = (items: Item[]) => items.map((i) => (i.node ?? i.edge).id).join("");
const all = () => true;

function move(d: Diagram, sel: string, how: OrderMove, overlaps: (a: Item, b: Item) => boolean = all): string {
  const r = reordered(paintOrder(d), new Set(sel), how, overlaps);
  if (r) applyOrder(d, r);
  return ids(paintOrder(d));
}

describe("stacking order", () => {
  it("draws connectors under shapes until the order is changed", () => {
    expect(ids(paintOrder(sample()))).toBe("eabc");
  });

  it("moves to the front and back, connectors included", () => {
    const d = sample();
    expect(move(d, "a", "front")).toBe("ebca");
    expect(move(d, "e", "front")).toBe("bcae");
    expect(move(d, "c", "back")).toBe("cbae");
  });

  it("moves one step, keeping several selected items in order", () => {
    expect(move(sample(), "a", "forward")).toBe("ebac");
    expect(move(sample(), "ab", "forward")).toBe("ecab");
    expect(move(sample(), "bc", "backward")).toBe("ebca");
  });

  it("steps past items that do not overlap, and does nothing when none do", () => {
    const onlyC = (a: Item, b: Item) => a.node?.id === "c" || b.node?.id === "c";
    expect(move(sample(), "a", "forward", onlyC)).toBe("ebca");
    expect(reordered(paintOrder(sample()), new Set("a"), "forward", () => false)).toBeNull();
    expect(reordered(paintOrder(sample()), new Set("c"), "front", all)).toBeNull();
  });

  it("only stores z while connectors and shapes are mixed", () => {
    const d = sample();
    move(d, "a", "front");
    expect(d.nodes.every((n) => n.z === undefined)).toBe(true);
    move(d, "a", "back");
    expect(d.nodes[0]).toMatchObject({ id: "a", z: 0 });
    move(d, "e", "back");
    expect(d.edges[0].z).toBeUndefined();
  });

  it("puts new shapes on top and new connectors just above their lower shape", () => {
    const d = sample();
    move(d, "a", "back");
    d.nodes.push({ ...makeNode("rect", 0, 0), id: "n" });
    d.edges.push({ ...makeEdge("b", "n"), id: "f" });
    expect(ids(paintOrder(d))).toBe("aebfcn");
  });
});
