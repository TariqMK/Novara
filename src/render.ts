// Builds SVG markup for shapes and connectors. The canvas and SVG export both use it,
// so an exported diagram looks the same as it does on screen.

import { boundsOf, edgeGeometry, intersects, lineCrossesBox, linesCross, resolveSides, shapePath, sideTowards, textCenter, textWidth, f, type Box, type EdgeGeometry } from "./geometry";
import type { ColorKey, Diagram, DiagramEdge, EdgeColor, DiagramNode, FillStyle, LineStyle, Side } from "./model";
import { paintOrder, type Item } from "./order";
import type { Theme } from "./palette";
import { esc, FONT_FAMILY, FONT_SIZE, FONT_WEIGHT, LABEL_SIZE, LINE_HEIGHT, textWidthOf, wrapText } from "./text";

export interface RenderOptions {
  /** Node or edge whose text is being edited; its SVG text is hidden under the text box. */
  editingId?: string | null;
  selected?: Set<string>;
  accent?: string;
}

/** Pattern tiles for the non-solid fills, drawn in world units so patterns line up across shapes. */
const PATTERN_TILES: Partial<Record<FillStyle, { size: number; rotate: number; body: (c: string) => string }>> = {
  hatch: { size: 8, rotate: 45, body: (c) => `<path d="M4 0 V8" stroke="${c}" stroke-width="1.25"/>` },
  cross: { size: 10, rotate: 45, body: (c) => `<path d="M5 0 V10 M0 5 H10" stroke="${c}" stroke-width="1.1"/>` },
  lines: { size: 8, rotate: 0, body: (c) => `<path d="M0 4 H8" stroke="${c}" stroke-width="1.1"/>` },
  dots: { size: 8, rotate: 0, body: (c) => `<circle cx="4" cy="4" r="1.3" fill="${c}"/>` },
};

function patternId(fill: FillStyle, color: ColorKey): string {
  return `nv-fill-${fill}-${color}`;
}

/**
 * SVG dash pattern for a line style at a given stroke width, or "" for solid.
 * Dotted lines need round line caps, which the caller sets.
 */
export function dashAttrs(line: LineStyle, width: number): string {
  if (line === "dashed") return ` stroke-dasharray="${f(width * 4)} ${f(width * 3.5)}"`;
  if (line === "dotted") return ` stroke-dasharray="0 ${f(width * 2.6)}"`;
  return "";
}

/** The colour a connector is drawn in. */
export function edgeColor(theme: Theme, color?: EdgeColor): string {
  return color ? theme.shapes[color].stroke : theme.edge;
}

const arrowId = (color?: EdgeColor) => (color ? `nv-arrow-${color}` : "nv-arrow");

/** Shared <defs>: the soft shadow under shapes, and the arrowheads and fill patterns the given diagram uses. */
export function defs(theme: Theme, d: Diagram, accent = "#E8603C"): string {
  const arrow = (id: string, color: string) =>
    `<marker id="${id}" viewBox="0 0 12 12" refX="10.5" refY="6" markerWidth="12" markerHeight="12" markerUnits="userSpaceOnUse" orient="auto-start-reverse">` +
    `<path d="M1.5 1.5 L10.5 6 L1.5 10.5 Q3.2 6 1.5 1.5 Z" fill="${color}" stroke="${color}" stroke-width="1" stroke-linejoin="round"/></marker>`;
  const shadowOpacity = theme.name === "dark" ? 0.35 : 0.07;
  const patterns = new Map<string, string>();
  for (const n of d.nodes) {
    const tile = PATTERN_TILES[n.fill];
    if (!tile || n.kind === "text") continue;
    const id = patternId(n.fill, n.color);
    if (patterns.has(id)) continue;
    const s = tile.size;
    const rot = tile.rotate ? ` patternTransform="rotate(${tile.rotate})"` : "";
    patterns.set(
      id,
      `<pattern id="${id}" width="${s}" height="${s}" patternUnits="userSpaceOnUse"${rot}>` +
        `<rect width="${s}" height="${s}" fill="${theme.canvas}"/><g opacity="0.6">${tile.body(theme.shapes[n.color].stroke)}</g></pattern>`,
    );
  }
  // An arrowhead can't take its line's colour in every web view, so each colour has its own.
  const arrows = [...new Set([undefined, ...d.edges.map((e) => e.color)])].map((c) => arrow(arrowId(c), edgeColor(theme, c)));
  return (
    `<defs>${arrows.join("")}${arrow("nv-arrow-sel", accent)}${[...patterns.values()].join("")}` +
    `<filter id="nv-shadow" x="-20%" y="-20%" width="140%" height="160%">` +
    `<feDropShadow dx="0" dy="1.5" stdDeviation="2" flood-color="#141821" flood-opacity="${shadowOpacity}"/></filter></defs>`
  );
}

export function nodeMarkup(n: DiagramNode, theme: Theme, opts: RenderOptions = {}): string {
  const c = theme.shapes[n.color];
  const isText = n.kind === "text";
  const solid = n.fill === "solid";
  const fill = solid ? c.fill : n.fill === "none" ? "transparent" : `url(#${patternId(n.fill, n.color)})`;
  const sw = n.line === "dotted" ? 2 : 1.5;
  const shadow = n.fill === "none" ? "" : ` filter="url(#nv-shadow)"`;
  const outline = isText
    ? `<path d="${shapePath({ ...n, kind: "rect" })}" fill="transparent" stroke="none"/>`
    : `<path d="${shapePath(n)}" fill="${fill}" stroke="${c.stroke}" stroke-width="${sw}" stroke-linejoin="round"${dashAttrs(n.line, sw)}${n.line === "dotted" ? ` stroke-linecap="round"` : ""}${shadow}/>`;
  // Text on an unfilled or patterned shape sits on the canvas colour, so it uses the canvas text colour.
  const textColor = isText || !solid ? theme.edgeText : c.text;
  // On a pattern, a halo in the canvas colour keeps the text readable over the lines.
  const halo = PATTERN_TILES[n.fill] && !isText ? theme.canvas : undefined;
  const at = textCenter(n);
  const text = opts.editingId === n.id ? "" : textMarkup(n.text, at.x, at.y, textWidth(n), textColor, FONT_SIZE, halo);
  return `<g class="node" data-id="${esc(n.id)}">${outline}${text}</g>`;
}

function textMarkup(text: string, cx: number, cy: number, maxW: number, color: string, size: number, halo?: string): string {
  if (!text) return "";
  const lines = wrapText(text, maxW, size);
  const lh = size === FONT_SIZE ? LINE_HEIGHT : Math.round(size * 1.35);
  const top = cy - ((lines.length - 1) * lh) / 2;
  // WebKit does not pass dominant-baseline down from <text>, so each line sets its own.
  const spans = lines
    .map((l, i) => `<tspan x="${f(cx)}" y="${f(top + i * lh)}" dominant-baseline="central">${esc(l) || " "}</tspan>`)
    .join("");
  return (
    `<text text-anchor="middle" font-family='${FONT_FAMILY}' font-size="${size}" ` +
    `font-weight="${FONT_WEIGHT}" fill="${color}"` +
    (halo ? ` stroke="${halo}" stroke-width="5" stroke-linejoin="round" paint-order="stroke"` : "") +
    `>${spans}</text>`
  );
}

/** The sides a connector is attached to. An end without a fixed side gets the one that suits the shapes and bends. */
function edgeSides(e: DiagramEdge, a: DiagramNode, b: DiagramNode): [Side, Side] {
  let [sa, sb] = resolveSides(a, e.from.side, b, e.to.side);
  const p = e.points ?? [];
  if (p.length) {
    if (!e.from.side) sa = sideTowards(a, sa, e.style, p[0], p[1]);
    if (!e.to.side) sb = sideTowards(b, sb, e.style, p[p.length - 1], p[p.length - 2]);
  }
  return [sa, sb];
}

/** Fixes every connector end that has no side to where it is drawn now, so it only moves when the user moves it. */
export function pinEnds(edges: DiagramEdge[], nodes: DiagramNode[]): void {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const e of edges) {
    const a = byId.get(e.from.node);
    const b = byId.get(e.to.node);
    if (a && b) [e.from.side, e.to.side] = edgeSides(e, a, b);
  }
}

export function edgeGeom(e: DiagramEdge, byId: Map<string, DiagramNode>): EdgeGeometry | null {
  const a = byId.get(e.from.node);
  const b = byId.get(e.to.node);
  if (!a || !b) return null;
  const [sa, sb] = edgeSides(e, a, b);
  return edgeGeometry(a, sa, b, sb, e.style, e.points, e.labelAt, e.from.at, e.to.at, e.arrow);
}

const LABEL_WIDTH = 180;
const LABEL_LINE = Math.round(LABEL_SIZE * 1.35);

/** The box behind a connector's label, which leaves a gap in the line, or null without a label. */
export function labelBox(e: DiagramEdge, g: EdgeGeometry): Box | null {
  if (!e.label) return null;
  const lines = wrapText(e.label, LABEL_WIDTH, LABEL_SIZE);
  const w = Math.max(...lines.map((l) => textWidthOf(l, LABEL_SIZE))) + 14;
  const h = lines.length * LABEL_LINE + 6;
  return { x: g.mid.x - w / 2, y: g.mid.y - h / 2, w, h };
}

/** The area a diagram covers, with its connectors and labels. */
export function diagramBounds(d: Diagram): Box | null {
  const byId = new Map(d.nodes.map((n) => [n.id, n]));
  const boxes: Box[] = d.nodes.slice();
  for (const e of d.edges) {
    const g = edgeGeom(e, byId);
    if (!g) continue;
    boxes.push(...g.line.map((p) => ({ ...p, w: 0, h: 0 })));
    const label = labelBox(e, g);
    if (label) boxes.push(label);
  }
  return boundsOf(boxes);
}

/** Draws every shape and connector, from the bottom of the stacking order to the top. */
export function itemsMarkup(d: Diagram, theme: Theme, opts: RenderOptions = {}): string {
  const byId = new Map(d.nodes.map((n) => [n.id, n]));
  return paintOrder(d)
    .map((i) => (i.node ? nodeMarkup(i.node, theme, opts) : edgeMarkup(i.edge, byId, theme, opts)))
    .join("");
}

/** Whether two items cover each other on the canvas, so their order matters. */
export function itemsOverlap(a: Item, b: Item, byId: Map<string, DiagramNode>): boolean {
  if (a.node && b.node) return intersects(a.node, b.node);
  if (a.node) return itemsOverlap(b, a, byId);
  const g = edgeGeom(a.edge, byId);
  if (!g) return false;
  const label = labelBox(a.edge, g);
  if (b.node) return lineCrossesBox(g.line, b.node) || (!!label && intersects(label, b.node));
  const h = edgeGeom(b.edge, byId);
  if (!h) return false;
  const other = labelBox(b.edge, h);
  return linesCross(g.line, h.line) || (!!label && lineCrossesBox(h.line, label)) || (!!other && lineCrossesBox(g.line, other));
}

export function edgeMarkup(e: DiagramEdge, byId: Map<string, DiagramNode>, theme: Theme, opts: RenderOptions = {}): string {
  const g = edgeGeom(e, byId);
  if (!g) return "";
  const sel = opts.selected?.has(e.id) ?? false;
  const color = edgeColor(theme, e.color);
  const marker = `url(#${arrowId(e.color)})`;
  // A selected connector keeps its own colour, with a glow around it.
  const glow = sel
    ? `<path class="edge-glow" d="${g.d}" fill="none" stroke="${opts.accent ?? theme.edge}" stroke-opacity="0.35" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>`
    : "";
  const ends =
    (e.arrow !== "none" ? ` marker-end="${marker}"` : "") + (e.arrow === "both" ? ` marker-start="${marker}"` : "");
  let label = "";
  const box = opts.editingId === e.id ? null : labelBox(e, g);
  if (box) {
    label =
      `<g class="edge-label"><rect x="${f(box.x)}" y="${f(box.y)}" width="${f(box.w)}" height="${f(box.h)}" rx="6" fill="${theme.labelBg}"/>` +
      `${textMarkup(e.label, g.mid.x, g.mid.y, LABEL_WIDTH, theme.edgeText, LABEL_SIZE)}</g>`;
  }
  return (
    `<g class="edge" data-id="${esc(e.id)}">` +
    `<path class="edge-hit" d="${g.d}" fill="none" stroke="transparent" stroke-width="16"/>${glow}` +
    `<path d="${g.d}" fill="none" stroke="${color}" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"${dashAttrs(e.line, 1.75)}${ends}/>` +
    `${label}</g>`
  );
}

/** The area an exported image covers: the diagram's content with a margin. */
function exportArea(d: Diagram): Box {
  const b = diagramBounds(d) ?? { x: 0, y: 0, w: 200, h: 120 };
  const pad = 40;
  return { x: b.x - pad, y: b.y - pad, w: b.w + pad * 2, h: b.h + pad * 2 };
}

/** The size of an exported diagram, before any scaling. */
export function diagramSize(d: Diagram): { w: number; h: number } {
  const { w, h } = exportArea(d);
  return { w, h };
}

/** A complete standalone SVG file of the diagram, cropped to its content with a margin. Its size can be set. */
export function exportSvg(d: Diagram, theme: Theme, size?: { w: number; h: number }): string {
  const { x, y, w, h } = exportArea(d);
  const out = size ?? { w, h };
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f(x)} ${f(y)} ${f(w)} ${f(h)}" width="${f(out.w)}" height="${f(out.h)}">` +
    `${defs(theme, d)}<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" fill="${theme.canvas}"/>` +
    `<g>${itemsMarkup(d, theme)}</g></svg>\n`
  );
}
