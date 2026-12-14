// Builds SVG markup for shapes and connectors. The canvas and SVG export both use it,
// so an exported diagram looks the same as it does on screen.

import { boundsOf, edgeGeometry, resolveSides, shapePath, textWidth, f, type EdgeGeometry } from "./geometry";
import type { ColorKey, Diagram, DiagramEdge, DiagramNode, FillStyle, LineStyle } from "./model";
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

/** Shared <defs>: arrowheads, the soft shadow under shapes and the fill patterns the given shapes use. */
export function defs(theme: Theme, accent = "#E8603C", nodes: DiagramNode[] = []): string {
  const arrow = (id: string, color: string) =>
    `<marker id="${id}" viewBox="0 0 12 12" refX="10.5" refY="6" markerWidth="12" markerHeight="12" markerUnits="userSpaceOnUse" orient="auto-start-reverse">` +
    `<path d="M1.5 1.5 L10.5 6 L1.5 10.5 Q3.2 6 1.5 1.5 Z" fill="${color}" stroke="${color}" stroke-width="1" stroke-linejoin="round"/></marker>`;
  const shadowOpacity = theme.name === "dark" ? 0.35 : 0.07;
  const patterns = new Map<string, string>();
  for (const n of nodes) {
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
  return (
    `<defs>${arrow("nv-arrow", theme.edge)}${arrow("nv-arrow-sel", accent)}${[...patterns.values()].join("")}` +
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
    : `<path d="${shapePath(n)}" fill="${fill}" stroke="${c.stroke}" stroke-width="${sw}"${dashAttrs(n.line, sw)}${n.line === "dotted" ? ` stroke-linecap="round"` : ""}${shadow}/>`;
  // Text on an unfilled or patterned shape sits on the canvas colour, so it uses the canvas text colour.
  const textColor = isText || !solid ? theme.edgeText : c.text;
  // On a pattern, a halo in the canvas colour keeps the text readable over the lines.
  const halo = PATTERN_TILES[n.fill] && !isText ? theme.canvas : undefined;
  const text = opts.editingId === n.id ? "" : textMarkup(n.text, n.x + n.w / 2, n.y + n.h / 2, textWidth(n), textColor, FONT_SIZE, halo);
  return `<g class="node" data-id="${esc(n.id)}">${outline}${text}</g>`;
}

function textMarkup(text: string, cx: number, cy: number, maxW: number, color: string, size: number, halo?: string): string {
  if (!text) return "";
  const lines = wrapText(text, maxW, size);
  const lh = size === FONT_SIZE ? LINE_HEIGHT : Math.round(size * 1.35);
  const top = cy - ((lines.length - 1) * lh) / 2;
  const spans = lines
    .map((l, i) => `<tspan x="${f(cx)}" y="${f(top + i * lh)}">${esc(l) || " "}</tspan>`)
    .join("");
  return (
    `<text text-anchor="middle" dominant-baseline="central" font-family='${FONT_FAMILY}' font-size="${size}" ` +
    `font-weight="${FONT_WEIGHT}" fill="${color}"` +
    (halo ? ` stroke="${halo}" stroke-width="5" stroke-linejoin="round" paint-order="stroke"` : "") +
    `>${spans}</text>`
  );
}

export function edgeGeom(e: DiagramEdge, byId: Map<string, DiagramNode>): EdgeGeometry | null {
  const a = byId.get(e.from.node);
  const b = byId.get(e.to.node);
  if (!a || !b) return null;
  const [sa, sb] = resolveSides(a, e.from.side, b, e.to.side);
  return edgeGeometry(a, sa, b, sb, e.style);
}

export function edgeMarkup(e: DiagramEdge, byId: Map<string, DiagramNode>, theme: Theme, opts: RenderOptions = {}): string {
  const g = edgeGeom(e, byId);
  if (!g) return "";
  const sel = opts.selected?.has(e.id) ?? false;
  const color = sel ? opts.accent ?? theme.edge : theme.edge;
  const width = sel ? 2.25 : 1.75;
  const marker = sel ? "url(#nv-arrow-sel)" : "url(#nv-arrow)";
  const ends =
    (e.arrow !== "none" ? ` marker-end="${marker}"` : "") + (e.arrow === "both" ? ` marker-start="${marker}"` : "");
  let label = "";
  if (e.label && opts.editingId !== e.id) {
    const lines = wrapText(e.label, 180, LABEL_SIZE);
    const lh = Math.round(LABEL_SIZE * 1.35);
    const w = Math.max(...lines.map((l) => textWidthOf(l, LABEL_SIZE))) + 14;
    const h = lines.length * lh + 6;
    label =
      `<rect x="${f(g.mid.x - w / 2)}" y="${f(g.mid.y - h / 2)}" width="${f(w)}" height="${f(h)}" rx="6" fill="${theme.labelBg}"/>` +
      textMarkup(e.label, g.mid.x, g.mid.y, 180, theme.edgeText, LABEL_SIZE);
  }
  return (
    `<g class="edge" data-id="${esc(e.id)}">` +
    `<path class="edge-hit" d="${g.d}" fill="none" stroke="transparent" stroke-width="16"/>` +
    `<path d="${g.d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"${dashAttrs(e.line, 1.75)}${ends}/>` +
    `${label}</g>`
  );
}

/** A complete standalone SVG file of the diagram, cropped to its content with a margin. */
export function exportSvg(d: Diagram, theme: Theme): string {
  const byId = new Map(d.nodes.map((n) => [n.id, n]));
  const b = boundsOf(d.nodes) ?? { x: 0, y: 0, w: 200, h: 120 };
  const pad = 40;
  const x = b.x - pad;
  const y = b.y - pad;
  const w = b.w + pad * 2;
  const h = b.h + pad * 2;
  const edges = d.edges.map((e) => edgeMarkup(e, byId, theme)).join("");
  const nodes = d.nodes.map((n) => nodeMarkup(n, theme)).join("");
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f(x)} ${f(y)} ${f(w)} ${f(h)}" width="${f(w)}" height="${f(h)}">` +
    `${defs(theme, undefined, d.nodes)}<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" fill="${theme.canvas}"/>` +
    `<g>${edges}</g><g>${nodes}</g></svg>\n`
  );
}
