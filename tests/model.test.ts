// Tests for the Novara JSON file format: saving, reading back and handling bad files.
import { describe, expect, it } from "vitest";
import { FormatError, makeEdge, makeNode, parse, serialize, type Diagram } from "../src/model";

function sample(): Diagram {
  const a = makeNode("rect", 0, 0);
  a.text = "Start";
  const b = makeNode("diamond", 300, 0, "amber");
  b.text = "Ready?\nCheck";
  return { nodes: [a, b], edges: [makeEdge(a.id, b.id, "right", null)] };
}

describe("file format", () => {
  it("reads back exactly what it saved", () => {
    const d = sample();
    expect(parse(serialize(d))).toEqual(d);
  });

  it("writes a readable header", () => {
    const json = JSON.parse(serialize(sample()));
    expect(json.format).toBe("novara");
    expect(json.version).toBe(1);
  });

  it("opens a file that starts with a UTF-8 BOM", () => {
    expect(parse("﻿" + serialize(sample())).nodes).toHaveLength(2);
  });

  it("rejects text that is not JSON", () => {
    expect(() => parse("not json")).toThrow(FormatError);
  });

  it("rejects JSON that is not a Novara diagram", () => {
    expect(() => parse('{"nodes":[]}')).toThrow(/not a Novara diagram/);
  });

  it("rejects files from a newer format version", () => {
    expect(() => parse('{"format":"novara","version":99}')).toThrow(/newer version/);
  });

  it("falls back to defaults for bad fields in a hand-edited file", () => {
    const d = parse('{"format":"novara","version":1,"nodes":[{"id":"a","kind":"star","color":"neon","w":"big"}]}');
    expect(d.nodes[0]).toMatchObject({ kind: "rect", color: "paper", w: 168, text: "" });
  });

  it("drops connectors to missing shapes and duplicate ids", () => {
    const d = parse(
      JSON.stringify({
        format: "novara",
        version: 1,
        nodes: [{ id: "a" }, { id: "a" }, { id: "b" }],
        edges: [
          { id: "e1", from: { node: "a" }, to: { node: "b" } },
          { id: "e2", from: { node: "a" }, to: { node: "gone" } },
          { id: "e3", from: { node: "a" }, to: { node: "a" } },
        ],
      }),
    );
    expect(d.nodes.map((n) => n.id)).toEqual(["a", "b"]);
    expect(d.edges.map((e) => e.id)).toEqual(["e1"]);
    expect(d.edges[0].from.side).toBeNull();
  });
});
