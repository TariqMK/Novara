// Tests for the Novara JSON file format: saving, reading back and handling bad files.
import { describe, expect, it } from "vitest";
import { dropLoneGroups, FormatError, makeEdge, makeNode, parse, serialize, SHAPE_KINDS, type Diagram } from "../src/model";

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

  it("keeps fill, line style and group", () => {
    const d = sample();
    d.nodes[0].fill = "hatch";
    d.nodes[0].line = "dashed";
    d.nodes[0].group = "g1";
    d.nodes[1].group = "g1";
    d.edges[0].line = "dotted";
    expect(parse(serialize(d))).toEqual(d);
  });

  it("keeps every kind of shape, and keeps circles round", () => {
    const d: Diagram = { nodes: SHAPE_KINDS.map((k, i) => makeNode(k, i * 200, 0)), edges: [] };
    expect(parse(serialize(d))).toEqual(d);
    const oval = parse('{"format":"novara","version":1,"nodes":[{"id":"a","kind":"circle","w":90,"h":60}]}');
    expect(oval.nodes[0]).toMatchObject({ w: 90, h: 90 });
  });

  it("keeps a connector's colour, and falls back to grey for a bad one", () => {
    const d = sample();
    expect(serialize(d).match(/"color"/g)).toHaveLength(2); // Only the shapes: grey is not written.
    d.edges[0].color = "coral";
    expect(parse(serialize(d))).toEqual(d);
    for (const color of ["paper", "neon", 3]) {
      const bad = JSON.parse(serialize(d));
      bad.edges[0].color = color;
      expect(parse(JSON.stringify(bad)).edges[0]).not.toHaveProperty("color");
    }
  });

  it("keeps bends, label position and stacking order, and ignores bad ones", () => {
    const d = sample();
    Object.assign(d.edges[0], { points: [{ x: 10, y: 20.5 }], labelAt: 0.3, z: 1 });
    d.nodes[0].z = 0;
    d.nodes[1].z = 2;
    expect(parse(serialize(d))).toEqual(d);
    const bad = JSON.parse(serialize(d));
    Object.assign(bad.edges[0], { points: [{ x: "a" }, null], labelAt: 7, z: "top" });
    expect(parse(JSON.stringify(bad)).edges[0]).toEqual({ ...sample().edges[0], id: d.edges[0].id, from: d.edges[0].from, to: d.edges[0].to });
  });

  it("opens v1.0 files that have no fill, line or group", () => {
    const d = parse('{"format":"novara","version":1,"nodes":[{"id":"a"},{"id":"b"}],"edges":[{"id":"e","from":{"node":"a"},"to":{"node":"b"}}]}');
    expect(d.nodes[0]).toMatchObject({ fill: "solid", line: "solid" });
    expect(d.nodes[0].group).toBeUndefined();
    expect(d.edges[0].line).toBe("solid");
  });

  it("drops a group that has only one shape left", () => {
    const d = parse('{"format":"novara","version":1,"nodes":[{"id":"a","group":"g"},{"id":"b","group":"h"},{"id":"c","group":"h"}]}');
    expect(d.nodes.map((n) => n.group)).toEqual([undefined, "h", "h"]);
    delete d.nodes[2].group;
    dropLoneGroups(d.nodes);
    expect(d.nodes[1].group).toBeUndefined();
  });
});
