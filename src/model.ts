// Diagram data model and the plain JSON file format: types, defaults, parsing and saving.

export const FORMAT_NAME = "novara";
export const FORMAT_VERSION = 1;

export const SHAPE_KINDS = [
  "rect", "pill", "diamond", "ellipse", "text",
  "circle", "triangle", "pentagon", "hexagon", "parallelogram", "trapezoid", "cylinder", "document",
] as const;
export type ShapeKind = (typeof SHAPE_KINDS)[number];

export type ColorKey = "paper" | "coral" | "amber" | "mint" | "sky" | "lilac" | "rose" | "ink";
export const COLOR_KEYS: ColorKey[] = ["paper", "coral", "amber", "mint", "sky", "lilac", "rose", "ink"];

/** Connector colours. White is left out, because it would not show on the canvas. */
export type EdgeColor = Exclude<ColorKey, "paper">;
export const EDGE_COLORS = COLOR_KEYS.filter((c): c is EdgeColor => c !== "paper");

/** How a shape is filled: solid colour, no fill, or a pattern drawn in the shape's border colour. */
export type FillStyle = "solid" | "none" | "hatch" | "cross" | "lines" | "dots";
export const FILL_STYLES: FillStyle[] = ["solid", "none", "hatch", "cross", "lines", "dots"];

/** Stroke pattern for shape borders and connectors. */
export type LineStyle = "solid" | "dashed" | "dotted";
export const LINE_STYLES: LineStyle[] = ["solid", "dashed", "dotted"];

export type Side = "top" | "right" | "bottom" | "left";
export const SIDES: Side[] = ["top", "right", "bottom", "left"];

export type EdgeStyle = "elbow" | "straight" | "curve";
export const EDGE_STYLES: EdgeStyle[] = ["elbow", "straight", "curve"];

export type ArrowMode = "end" | "both" | "none";
export const ARROW_MODES: ArrowMode[] = ["end", "both", "none"];

export interface DiagramNode {
  id: string;
  kind: ShapeKind;
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  color: ColorKey;
  fill: FillStyle;
  line: LineStyle;
  /** Id shared by the shapes of one group. Absent when the shape is not in a group. */
  group?: string;
  /** Place in the stacking order, shared with connectors. Absent until the order is changed (see order.ts). */
  z?: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface EdgeEnd {
  node: string;
  /** The side it is fixed to. Null only in files without one: the editor then picks a side and fixes it (see pinEnds). */
  side: Side | null;
  /** How far along the side, from 0 (left or top) to 1 (right or bottom). Absent means the middle. */
  at?: number;
}

export interface DiagramEdge {
  id: string;
  from: EdgeEnd;
  to: EdgeEnd;
  label: string;
  style: EdgeStyle;
  arrow: ArrowMode;
  line: LineStyle;
  /** Absent means the standard grey. */
  color?: EdgeColor;
  /** Bends placed by the user, in order from start to end. Absent when the route is automatic. */
  points?: Point[];
  /** Where the label sits along the line, from 0 (start) to 1 (end). Absent means halfway. */
  labelAt?: number;
  z?: number;
}

export interface Diagram {
  nodes: DiagramNode[];
  edges: DiagramEdge[];
}

export const DEFAULT_SIZE: Record<ShapeKind, { w: number; h: number }> = {
  rect: { w: 168, h: 72 },
  pill: { w: 168, h: 56 },
  diamond: { w: 148, h: 104 },
  ellipse: { w: 136, h: 88 },
  text: { w: 168, h: 40 },
  circle: { w: 104, h: 104 },
  triangle: { w: 148, h: 120 },
  pentagon: { w: 124, h: 118 },
  hexagon: { w: 168, h: 88 },
  parallelogram: { w: 176, h: 72 },
  trapezoid: { w: 176, h: 72 },
  cylinder: { w: 120, h: 104 },
  document: { w: 168, h: 88 },
};

export const MIN_SIZE = { w: 40, h: 32 };

let idCounter = 0;
/** Short unique id: time-based prefix plus a counter, readable in the JSON file. */
export function newId(prefix: string): string {
  idCounter = (idCounter + 1) % 1_000_000;
  return `${prefix}${Date.now().toString(36)}${idCounter.toString(36)}${Math.floor(Math.random() * 1296)
    .toString(36)
    .padStart(2, "0")}`;
}

export function emptyDiagram(): Diagram {
  return { nodes: [], edges: [] };
}

export function makeNode(kind: ShapeKind, cx: number, cy: number, color: ColorKey = "paper"): DiagramNode {
  const { w, h } = DEFAULT_SIZE[kind];
  return { id: newId("n"), kind, x: Math.round(cx - w / 2), y: Math.round(cy - h / 2), w, h, text: "", color, fill: "solid", line: "solid" };
}

export function makeEdge(from: string, to: string, fromSide: Side | null = null, toSide: Side | null = null): DiagramEdge {
  return {
    id: newId("e"),
    from: { node: from, side: fromSide },
    to: { node: to, side: toSide },
    label: "",
    style: "elbow",
    arrow: "end",
    line: "solid",
  };
}

export function cloneDiagram(d: Diagram): Diagram {
  return JSON.parse(JSON.stringify(d)) as Diagram;
}

/** Converts a diagram to the text saved on disk. Numbers are rounded to keep files tidy. */
export function serialize(d: Diagram): string {
  const file = {
    format: FORMAT_NAME,
    version: FORMAT_VERSION,
    nodes: d.nodes.map((n) => ({
      id: n.id,
      kind: n.kind,
      x: round(n.x),
      y: round(n.y),
      w: round(n.w),
      h: round(n.h),
      text: n.text,
      color: n.color,
      fill: n.fill,
      line: n.line,
      ...(n.group ? { group: n.group } : {}),
      ...(n.z !== undefined ? { z: n.z } : {}),
    })),
    edges: d.edges.map((e) => ({
      id: e.id,
      from: { ...e.from },
      to: { ...e.to },
      label: e.label,
      style: e.style,
      arrow: e.arrow,
      line: e.line,
      ...(e.color ? { color: e.color } : {}),
      ...(e.points?.length ? { points: e.points.map((p) => ({ x: round(p.x), y: round(p.y) })) } : {}),
      ...(e.labelAt !== undefined ? { labelAt: e.labelAt } : {}),
      ...(e.z !== undefined ? { z: e.z } : {}),
    })),
  };
  return JSON.stringify(file, null, 2) + "\n";
}

export class FormatError extends Error {}

/**
 * Reads a Novara JSON file. Throws FormatError with a plain message if the file
 * is not a Novara diagram or is from a newer version. Unknown or bad values in
 * single fields fall back to defaults, so a hand-edited file still opens.
 */
export function parse(text: string): Diagram {
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^﻿/, ""));
  } catch {
    throw new FormatError("This file is not valid JSON.");
  }
  if (!isObj(raw) || raw.format !== FORMAT_NAME) {
    throw new FormatError("This file is not a Novara diagram.");
  }
  const version = typeof raw.version === "number" ? raw.version : 0;
  if (version > FORMAT_VERSION) {
    throw new FormatError(`This diagram was made by a newer version of Novara (format ${version}). Update Novara to open it.`);
  }

  const nodes: DiagramNode[] = [];
  const ids = new Set<string>();
  for (const r of Array.isArray(raw.nodes) ? raw.nodes : []) {
    if (!isObj(r) || typeof r.id !== "string" || ids.has(r.id)) continue;
    const kind = pick(r.kind, SHAPE_KINDS, "rect");
    const def = DEFAULT_SIZE[kind];
    let w = Math.max(MIN_SIZE.w, num(r.w, def.w));
    let h = Math.max(MIN_SIZE.h, num(r.h, def.h));
    if (kind === "circle") w = h = Math.max(w, h);
    ids.add(r.id);
    nodes.push({
      id: r.id,
      kind,
      x: num(r.x, 0),
      y: num(r.y, 0),
      w,
      h,
      text: typeof r.text === "string" ? r.text : "",
      color: pick(r.color, COLOR_KEYS, "paper"),
      fill: pick(r.fill, FILL_STYLES, "solid"),
      line: pick(r.line, LINE_STYLES, "solid"),
      ...(typeof r.group === "string" && r.group ? { group: r.group } : {}),
      ...optionalZ(r.z),
    });
  }
  dropLoneGroups(nodes);

  const edges: DiagramEdge[] = [];
  const edgeIds = new Set<string>();
  for (const r of Array.isArray(raw.edges) ? raw.edges : []) {
    if (!isObj(r) || typeof r.id !== "string" || edgeIds.has(r.id)) continue;
    const from = end(r.from);
    const to = end(r.to);
    // Drop edges that point at missing nodes or at their own start node.
    if (!from || !to || !ids.has(from.node) || !ids.has(to.node) || from.node === to.node) continue;
    edgeIds.add(r.id);
    const points = (Array.isArray(r.points) ? r.points : []).flatMap((p) =>
      isObj(p) && Number.isFinite(p.x) && Number.isFinite(p.y) ? [{ x: p.x as number, y: p.y as number }] : [],
    );
    edges.push({
      id: r.id,
      from,
      to,
      label: typeof r.label === "string" ? r.label : "",
      style: pick(r.style, EDGE_STYLES, "elbow"),
      arrow: pick(r.arrow, ARROW_MODES, "end"),
      line: pick(r.line, LINE_STYLES, "solid"),
      ...(EDGE_COLORS.includes(r.color as EdgeColor) ? { color: r.color as EdgeColor } : {}),
      ...(points.length ? { points } : {}),
      ...(typeof r.labelAt === "number" && r.labelAt >= 0 && r.labelAt <= 1 ? { labelAt: r.labelAt } : {}),
      ...optionalZ(r.z),
    });
  }
  return { nodes, edges };
}

/** Removes the group from shapes that are the only member left in it: a group needs at least two shapes. */
export function dropLoneGroups(nodes: DiagramNode[]): void {
  const count = new Map<string, number>();
  for (const n of nodes) if (n.group) count.set(n.group, (count.get(n.group) ?? 0) + 1);
  for (const n of nodes) if (n.group && count.get(n.group)! < 2) delete n.group;
}

function end(v: unknown): EdgeEnd | null {
  if (!isObj(v) || typeof v.node !== "string") return null;
  const side = v.side == null ? null : pick(v.side, SIDES, null as Side | null);
  return { node: v.node, side, ...(side && typeof v.at === "number" && v.at >= 0 && v.at <= 1 ? { at: v.at } : {}) };
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function num(v: unknown, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function optionalZ(v: unknown): { z?: number } {
  return typeof v === "number" && Number.isFinite(v) ? { z: v } : {};
}

function pick<T>(v: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(v as T) ? (v as T) : fallback;
}

function round(v: number): number {
  return Math.round(v * 10) / 10;
}
