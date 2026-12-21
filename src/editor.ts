// The diagram editor: draws the canvas and handles selecting, moving, connecting,
// resizing, text editing, zoom and pan, copy and paste, and undo.

import {
  anchor,
  edgeGeometry,
  autoSides,
  center,
  boundsOf,
  CURVE_STEPS,
  DIR,
  dist,
  heightForLines,
  intersects,
  isHorizontal,
  lineLength,
  moveRun,
  nearestOnLine,
  placeOn,
  pointAlong,
  resizeBox,
  simplify,
  snapBox,
  textCenter,
  textWidth,
  f,
  type Box,
  type Corner,
  type Guide,
  type Pt,
} from "./geometry";
import { History } from "./history";
import {
  EDGE_COLORS,
  type EdgeEnd,
  type EdgeColor,
  cloneDiagram,
  dropLoneGroups,
  emptyDiagram,
  FILL_STYLES,
  LINE_STYLES,
  makeEdge,
  makeNode,
  MIN_SIZE,
  newId,
  parse,
  SIDES,
  type ArrowMode,
  type ColorKey,
  type Diagram,
  type DiagramEdge,
  type DiagramNode,
  type EdgeStyle,
  type FillStyle,
  type LineStyle,
  SHAPE_KINDS,
  type ShapeKind,
  type Side,
} from "./model";
import { applyOrder, ORDER_MOVES, paintOrder, reordered, type OrderMove } from "./order";
import { COLOR_NAMES, DARK, LIGHT, type Theme } from "./palette";
import { defs, diagramBounds, edgeColor, edgeGeom, itemsMarkup, itemsOverlap, labelBox, pinEnds } from "./render";
import { FONT_SIZE, LABEL_SIZE, LINE_HEIGHT, wrapText } from "./text";

export type Tool = "select" | ShapeKind;

export const ACCENT = "#E8603C";
const HANDLE_GAP = 18;
/** How close, in screen pixels, a connector end snaps to the middle of a side or level with the other end. */
const SNAP_END = 7;
const OPPOSITE: Record<Side, Side> = { top: "bottom", right: "left", bottom: "top", left: "right" };
const HOVER_MARGIN = 34;
const NEW_NODE_GAP = 72;
const ZOOM_MIN = 0.2;
const ZOOM_MAX = 4;
const isMac = navigator.platform.toUpperCase().includes("MAC");
type CtxMenu = "fill" | "line" | "order" | "edge-color" | "kind";

/** What a drag on a connector moves: a straight run or corner of an elbow, or a bend of a straight or curved line. */
interface Grip {
  kind: "run" | "corner" | "bend";
  index: number;
}

type Drag =
  | { type: "move"; start: Pt; orig: Map<string, Pt>; bends: Map<string, Pt[]>; recorded: boolean; moved: boolean }
  | { type: "pan"; start: Pt; origX: number; origY: number }
  | { type: "marquee"; start: Pt; cur: Pt; base: Set<string> }
  | { type: "connect"; from: string; side: Side; startScreen: Pt; cur: Pt; target: string | null; snap: boolean }
  | { type: "end"; id: string; end: "from" | "to"; node: string; start: Pt; recorded: boolean }
  | { type: "bend"; id: string; grip: Grip; base: Pt[]; start: Pt; recorded: boolean }
  | { type: "label"; id: string; start: Pt; orig: Pt; recorded: boolean }
  | { type: "resize"; id: string; corner: Corner; orig: Box; start: Pt; recorded: boolean };

interface Editing {
  id: string;
  isEdge: boolean;
  box: HTMLTextAreaElement;
}

export class Editor {
  doc: Diagram = emptyDiagram();
  sel = new Set<string>();
  view = { x: 0, y: 0, z: 1 };
  tool: Tool = "select";
  theme: Theme = LIGHT;
  readonly history = new History();
  /** Increases with every change to the diagram; compared with the saved value to show unsaved changes. */
  revision = 0;
  onChange: () => void = () => {};

  private svg: SVGSVGElement;
  private world: SVGGElement;
  private defsHost: SVGGElement;
  private itemLayer: SVGGElement;
  private overlay: SVGGElement;
  private ctxBar: HTMLDivElement;
  private emptyHint: HTMLDivElement;
  private drag: Drag | null = null;
  private hover: string | null = null;
  private guides: Guide[] = [];
  private editing: Editing | null = null;
  private spaceDown = false;
  private clipboard: Clip | null = null;
  private pasteCount = 0;
  private frame = 0;
  private ctxKey = "";
  /** Open drop-down in the context toolbar, if any. */
  private ctxMenu: CtxMenu | null = null;
  /** Shape box shown with a square guide while a resize has equal width and height. */
  private squareGuide: Box | null = null;
  /**
   * A hidden text box that holds the keyboard focus while no text is being edited.
   * The system Copy, Cut and Paste commands only work when something text-like has focus,
   * so this lets them copy and paste shapes too, on every platform.
   */
  private catcher: HTMLTextAreaElement;

  constructor(private host: HTMLElement) {
    host.innerHTML = `
      <svg class="canvas" xmlns="http://www.w3.org/2000/svg">
        <g class="defs-host"></g>
        <g class="world"><g class="items"></g><g class="overlay"></g></g>
      </svg>
      <div class="ctx-bar" hidden></div>
      <div class="empty-hint" hidden><strong>Start your diagram</strong><span>Double-click anywhere to add a shape, or pick one from the toolbar.</span></div>`;
    this.svg = host.querySelector("svg")!;
    this.defsHost = host.querySelector(".defs-host")!;
    this.world = host.querySelector(".world")!;
    this.itemLayer = host.querySelector(".items")!;
    this.overlay = host.querySelector(".overlay")!;
    this.ctxBar = host.querySelector(".ctx-bar")!;
    this.emptyHint = host.querySelector(".empty-hint")!;
    this.catcher = document.createElement("textarea");
    this.catcher.className = "clip-catcher";
    this.catcher.setAttribute("aria-hidden", "true");
    this.catcher.tabIndex = -1;
    this.catcher.addEventListener("input", () => this.resetCatcher());
    host.appendChild(this.catcher);
    document.addEventListener("copy", (e) => this.clipboardEvent(e, false));
    document.addEventListener("cut", (e) => this.clipboardEvent(e, true));
    document.addEventListener("paste", (e) => this.pasteEvent(e));

    const media = matchMedia("(prefers-color-scheme: dark)");
    const applyTheme = () => {
      this.theme = media.matches ? DARK : LIGHT;
      document.documentElement.dataset.theme = this.theme.name;
      this.ctxKey = "";
      this.render();
    };
    media.addEventListener("change", applyTheme);
    applyTheme();

    this.svg.addEventListener("pointerdown", (e) => this.pointerDown(e));
    // Without this, the click itself would then take the keyboard away from the canvas, and Copy and Paste would stop working.
    this.svg.addEventListener("mousedown", (e) => e.preventDefault());
    this.svg.addEventListener("pointermove", (e) => this.pointerMove(e));
    this.svg.addEventListener("pointerup", (e) => this.pointerUp(e));
    this.svg.addEventListener("pointercancel", (e) => this.pointerUp(e));
    this.svg.addEventListener("pointerleave", () => {
      if (!this.drag && this.hover) {
        this.hover = null;
        this.render();
      }
    });
    this.svg.addEventListener("dblclick", (e) => this.doubleClick(e));
    this.svg.addEventListener("wheel", (e) => this.wheel(e), { passive: false });
    this.ctxBar.addEventListener("pointerdown", (e) => e.stopPropagation());
    this.ctxBar.addEventListener("click", (e) => {
      this.ctxClick(e);
      this.focusCanvas();
    });
    window.addEventListener("keydown", (e) => this.keyDown(e));
    window.addEventListener("keyup", (e) => {
      if (e.code === "Space") {
        this.spaceDown = false;
        this.svg.classList.remove("panning");
      }
    });
    new ResizeObserver(() => this.render()).observe(host);
  }

  // ---------- Document ----------

  /** Replaces the whole diagram, for New and Open. Clears undo history. */
  load(d: Diagram): void {
    this.finishEditing();
    this.doc = d;
    pinEnds(d.edges, d.nodes);
    this.sel.clear();
    this.history.clear();
    this.hover = null;
    this.revision++;
    this.fit();
  }

  private byId(): Map<string, DiagramNode> {
    return new Map(this.doc.nodes.map((n) => [n.id, n]));
  }

  private node(id: string): DiagramNode | undefined {
    return this.doc.nodes.find((n) => n.id === id);
  }

  private edge(id: string): DiagramEdge | undefined {
    return this.doc.edges.find((e) => e.id === id);
  }

  /** Records an undo step, then applies a change and redraws. */
  private change(fn: () => void): void {
    this.history.record(this.doc);
    fn();
    this.changed();
  }

  private changed(): void {
    this.revision++;
    this.render();
    this.onChange();
  }

  undo(): void {
    this.finishEditing();
    const d = this.history.undo(this.doc);
    if (!d) return;
    this.doc = d;
    this.pruneSelection();
    this.changed();
  }

  redo(): void {
    this.finishEditing();
    const d = this.history.redo(this.doc);
    if (!d) return;
    this.doc = d;
    this.pruneSelection();
    this.changed();
  }

  private pruneSelection(): void {
    const ids = new Set([...this.doc.nodes.map((n) => n.id), ...this.doc.edges.map((e) => e.id)]);
    for (const id of [...this.sel]) if (!ids.has(id)) this.sel.delete(id);
  }

  setTool(t: Tool): void {
    this.tool = t;
    this.svg.classList.toggle("placing", t !== "select");
    this.onChange();
  }

  // ---------- Coordinates and view ----------

  private toWorld(clientX: number, clientY: number): Pt {
    const r = this.svg.getBoundingClientRect();
    return { x: (clientX - r.left - this.view.x) / this.view.z, y: (clientY - r.top - this.view.y) / this.view.z };
  }

  private toScreen(p: Pt): Pt {
    return { x: p.x * this.view.z + this.view.x, y: p.y * this.view.z + this.view.y };
  }

  zoomAt(factor: number, sx?: number, sy?: number): void {
    const r = this.svg.getBoundingClientRect();
    const px = sx ?? r.width / 2;
    const py = sy ?? r.height / 2;
    const z = clamp(this.view.z * factor, ZOOM_MIN, ZOOM_MAX);
    this.view.x = px - ((px - this.view.x) * z) / this.view.z;
    this.view.y = py - ((py - this.view.y) * z) / this.view.z;
    this.view.z = z;
    this.finishEditing();
    this.render();
    this.onChange();
  }

  setZoom(z: number): void {
    this.zoomAt(z / this.view.z);
  }

  /** Zooms and centres so the whole diagram is in view, at most 100%. */
  fit(): void {
    const r = this.svg.getBoundingClientRect();
    const b = diagramBounds(this.doc);
    if (!b || !r.width) {
      this.view = { x: r.width / 2, y: r.height / 2, z: 1 };
    } else {
      const pad = 80;
      const z = clamp(Math.min((r.width - pad * 2) / b.w, (r.height - pad * 2) / b.h, 1), ZOOM_MIN, 1);
      this.view = { z, x: r.width / 2 - (b.x + b.w / 2) * z, y: r.height / 2 - (b.y + b.h / 2) * z };
    }
    this.render();
    this.onChange();
  }

  private viewCenter(): Pt {
    const r = this.svg.getBoundingClientRect();
    return this.toWorld(r.left + r.width / 2, r.top + r.height / 2);
  }

  // ---------- Hit testing ----------

  /** Topmost node under a world point, optionally grown by a margin. */
  private nodeAt(p: Pt, margin = 0, skip?: string): DiagramNode | null {
    for (let i = this.doc.nodes.length - 1; i >= 0; i--) {
      const n = this.doc.nodes[i];
      if (n.id === skip) continue;
      if (p.x >= n.x - margin && p.x <= n.x + n.w + margin && p.y >= n.y - margin && p.y <= n.y + n.h + margin) return n;
    }
    return null;
  }

  // ---------- Pointer input ----------

  private pointerDown(e: PointerEvent): void {
    if (e.button === 2) return;
    this.finishEditing();
    this.ctxMenu = null;
    this.focusCanvas();
    const p = this.toWorld(e.clientX, e.clientY);
    const t = e.target as Element;
    this.svg.setPointerCapture(e.pointerId);

    if (e.button === 1 || this.spaceDown) {
      this.drag = { type: "pan", start: { x: e.clientX, y: e.clientY }, origX: this.view.x, origY: this.view.y };
      this.svg.classList.add("panning");
      return;
    }

    if (this.tool !== "select") {
      this.addShape(this.tool, p);
      this.setTool("select");
      return;
    }

    const handle = t.closest("[data-handle]");
    if (handle) {
      const id = handle.getAttribute("data-for")!;
      const side = handle.getAttribute("data-handle") as Side;
      this.drag = { type: "connect", from: id, side, startScreen: { x: e.clientX, y: e.clientY }, cur: p, target: null, snap: true };
      return;
    }

    const resize = t.closest("[data-resize]");
    if (resize) {
      const n = this.node(resize.getAttribute("data-for")!);
      if (n) {
        this.drag = { type: "resize", id: n.id, corner: resize.getAttribute("data-resize") as Corner, orig: { ...n }, start: p, recorded: false };
      }
      return;
    }

    const end = t.closest("[data-end]");
    const held = end && this.edge(end.getAttribute("data-edge")!);
    if (end && held) {
      const which = end.getAttribute("data-end") as "from" | "to";
      this.drag = { type: "end", id: held.id, end: which, node: held[which].node, start: p, recorded: false };
      return;
    }

    const grip = t.closest("[data-bend]");
    const bent = grip && this.edge(grip.getAttribute("data-edge")!);
    if (grip && bent) {
      this.startBend(bent, p, { kind: grip.getAttribute("data-bend") as Grip["kind"], index: Number(grip.getAttribute("data-index")) });
      return;
    }

    const hit = t.closest("[data-id]");
    const id = hit?.getAttribute("data-id") ?? null;
    if (id) {
      // A click selects the whole group; Cmd-click (Ctrl-click on Windows and Linux) picks one shape in it.
      const direct = isMac ? e.metaKey : e.ctrlKey;
      const ids = direct ? [id] : this.withGroup(id);
      if (e.shiftKey) {
        if (ids.every((i) => this.sel.has(i))) ids.forEach((i) => this.sel.delete(i));
        else ids.forEach((i) => this.sel.add(i));
      } else if (direct || !this.sel.has(id)) {
        this.sel = new Set(ids);
      }
      if (this.node(id) && this.sel.has(id)) {
        const orig = new Map<string, Pt>();
        for (const n of this.doc.nodes) if (this.sel.has(n.id)) orig.set(n.id, { x: n.x, y: n.y });
        this.drag = { type: "move", start: p, orig, bends: this.bendsBetween(orig), recorded: false, moved: false };
      }
      // Dragging a connector bends it where it was grabbed; dragging its label slides the label along it.
      const ed = this.edge(id);
      if (ed && this.sel.has(id) && this.sel.size === 1) {
        const g = edgeGeom(ed, this.byId());
        if (g && t.closest(".edge-label")) this.drag = { type: "label", id, start: p, orig: g.mid, recorded: false };
        else this.startBend(ed, p);
      }
      this.render();
      this.onChange();
      return;
    }

    // Empty canvas: start a selection box.
    const base = e.shiftKey ? new Set(this.sel) : new Set<string>();
    this.sel = new Set(base);
    this.drag = { type: "marquee", start: p, cur: p, base };
    this.render();
    this.onChange();
  }

  private pointerMove(e: PointerEvent): void {
    const p = this.toWorld(e.clientX, e.clientY);
    const d = this.drag;
    if (!d) {
      this.updateHover(p, e.target as Element);
      return;
    }
    switch (d.type) {
      case "pan":
        this.view.x = d.origX + e.clientX - d.start.x;
        this.view.y = d.origY + e.clientY - d.start.y;
        break;
      case "move": {
        let dx = p.x - d.start.x;
        let dy = p.y - d.start.y;
        if (!d.moved && Math.hypot(dx, dy) * this.view.z < 3) return;
        if (!d.recorded) {
          this.history.record(this.doc);
          d.recorded = true;
        }
        d.moved = true;
        const moving = this.doc.nodes.filter((n) => d.orig.has(n.id));
        const box = boundsOf(moving.map((n) => ({ ...n, x: d.orig.get(n.id)!.x + dx, y: d.orig.get(n.id)!.y + dy })));
        this.guides = [];
        if (box && !e.altKey) {
          const others = this.doc.nodes.filter((n) => !d.orig.has(n.id));
          const s = snapBox(box, others, 6 / this.view.z);
          dx += s.dx;
          dy += s.dy;
          this.guides = s.guides;
        }
        for (const n of moving) {
          n.x = d.orig.get(n.id)!.x + dx;
          n.y = d.orig.get(n.id)!.y + dy;
        }
        for (const [id, pts] of d.bends) this.edge(id)!.points = shift(pts, dx, dy);
        break;
      }
      case "bend":
      case "label": {
        const ed = this.edge(d.id);
        if (!ed) break;
        if (!d.recorded) {
          // A click with a little movement still only selects the connector.
          if (dist(d.start, p) * this.view.z < 4) return;
          this.history.record(this.doc);
          d.recorded = true;
        }
        if (d.type === "bend") this.moveBend(ed, d.grip, d.base, p.x - d.start.x, p.y - d.start.y, !e.altKey);
        else this.moveLabel(ed, { x: d.orig.x + p.x - d.start.x, y: d.orig.y + p.y - d.start.y }, !e.altKey);
        break;
      }
      case "marquee": {
        d.cur = p;
        const r = rectFrom(d.start, d.cur);
        this.sel = new Set(d.base);
        for (const n of this.doc.nodes) if (intersects(r, n)) this.withGroup(n.id).forEach((i) => this.sel.add(i));
        const byId = this.byId();
        for (const ed of this.doc.edges) {
          const g = edgeGeom(ed, byId);
          if (g && inside(r, g.mid)) this.sel.add(ed.id);
        }
        break;
      }
      case "connect": {
        d.cur = p;
        d.snap = !e.altKey;
        d.target = this.nodeAt(p, 0, d.from)?.id ?? null;
        break;
      }
      case "end": {
        const ed = this.edge(d.id);
        if (!ed) break;
        if (!d.recorded) {
          if (dist(d.start, p) * this.view.z < 4) return;
          this.history.record(this.doc);
          d.recorded = true;
        }
        // It follows the outline of its own shape, or moves to another shape under the pointer.
        const other = this.node(ed[d.end === "from" ? "to" : "from"].node)!;
        const n = this.nodeAt(p, 0, other.id) ?? this.node(d.node)!;
        ed[d.end] = this.endAt(n, p, other, d.end === "from" ? "to" : "from", ed, !e.altKey);
        break;
      }
      case "resize": {
        const n = this.node(d.id);
        if (!n) break;
        if (!d.recorded) {
          this.history.record(this.doc);
          d.recorded = true;
        }
        // Shift keeps the proportions. Otherwise the size snaps to a square near equal sides; Alt turns that off.
        // A circle always stays round.
        const keepRatio = e.shiftKey || n.kind === "circle";
        const snap = e.altKey || keepRatio || n.kind === "text" ? 0 : 8 / this.view.z;
        const r = resizeBox(d.orig, d.corner, p.x - d.start.x, p.y - d.start.y, MIN_SIZE, { keepRatio, squareSnap: snap });
        Object.assign(n, r.box);
        this.squareGuide = r.square && n.kind !== "text" && n.kind !== "circle" ? r.box : null;
        break;
      }
    }
    this.render();
  }

  private pointerUp(e: PointerEvent): void {
    const d = this.drag;
    this.drag = null;
    this.guides = [];
    this.squareGuide = null;
    this.svg.classList.remove("panning");
    if (this.svg.hasPointerCapture(e.pointerId)) this.svg.releasePointerCapture(e.pointerId);
    if (!d) return;

    if (d.type === "move" || d.type === "resize" || d.type === "bend" || d.type === "label" || d.type === "end") {
      if (d.recorded) {
        if (d.type === "bend") this.settleBends(d.id);
        this.history.dropLast(this.doc);
        this.changed();
        return;
      }
    } else if (d.type === "connect") {
      const moved = Math.hypot(e.clientX - d.startScreen.x, e.clientY - d.startScreen.y);
      if (moved < 6) this.addConnected(d.from, d.side);
      else if (d.target) this.connect(d.from, d.side, d.target, d.cur, d.snap);
      else if (moved > 30) this.addConnectedAt(d.from, d.side, d.cur);
    } else if (d.type === "pan") {
      this.onChange();
    }
    this.render();
    this.onChange();
  }

  private updateHover(p: Pt, target: Element): void {
    let next: string | null = null;
    const handle = target.closest("[data-for]");
    if (handle) next = handle.getAttribute("data-for");
    else {
      const cur = this.hover ? this.node(this.hover) : null;
      // Keep the current node while the pointer is near it, so its + handles stay reachable.
      if (cur && this.nodeAt(p, HOVER_MARGIN)?.id === cur.id) next = cur.id;
      else next = this.nodeAt(p)?.id ?? null;
    }
    if (next !== this.hover) {
      this.hover = next;
      this.render();
    }
  }

  private doubleClick(e: MouseEvent): void {
    // The canvas is redrawn between the two clicks, so look up what is under the pointer now.
    const t = document.elementFromPoint(e.clientX, e.clientY) ?? (e.target as Element);
    if (t.closest("[data-handle],[data-resize],[data-end]")) return;
    const grip = t.closest("[data-bend]");
    if (grip) {
      const edgeId = grip.getAttribute("data-edge")!;
      if (grip.hasAttribute("data-placed")) this.removeBend(edgeId, Number(grip.getAttribute("data-index")));
      else this.startEditing(edgeId);
      return;
    }
    const id = t.closest("[data-id]")?.getAttribute("data-id");
    if (id) {
      this.startEditing(id);
      return;
    }
    this.addShape("rect", this.toWorld(e.clientX, e.clientY));
  }

  private wheel(e: WheelEvent): void {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      // Pinch on a trackpad, or Ctrl/Cmd + wheel.
      const r = this.svg.getBoundingClientRect();
      this.zoomAt(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.01)), e.clientX - r.left, e.clientY - r.top);
      return;
    }
    const scale = e.deltaMode === 1 ? 16 : 1;
    this.view.x -= (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * scale;
    this.view.y -= (e.shiftKey && !e.deltaX ? 0 : e.deltaY) * scale;
    this.finishEditing();
    this.render();
  }

  // ---------- Keyboard ----------

  private keyDown(e: KeyboardEvent): void {
    if (this.editing) return; // The text box handles its own keys.
    const target = e.target as HTMLElement;
    if (target !== this.catcher && target.closest("input, textarea, [contenteditable], .modal")) return;
    const mod = isMac ? e.metaKey : e.ctrlKey;
    const k = e.key.toLowerCase();

    if (e.code === "Space" && !mod) {
      this.spaceDown = true;
      this.svg.classList.add("panning");
      e.preventDefault();
      return;
    }
    // On a Mac the system's shortcuts use Cmd. Ctrl works on the canvas too, as on Windows and Linux.
    if (isMac && e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && "cxv".includes(k)) {
      e.preventDefault();
      this.focusCanvas();
      if (k === "v") return this.paste(this.clipboard);
      const part = this.selectedPart();
      if (!part.nodes.length) return;
      this.clipboard = part;
      this.pasteCount = 0;
      // Also puts it on the system clipboard, through clipboardEvent.
      document.execCommand("copy");
      if (k === "x") this.deleteSelection();
      return;
    }
    if (mod && k === "z") {
      e.preventDefault();
      if (e.shiftKey) this.redo();
      else this.undo();
      return;
    }
    if (mod && k === "y") return void (e.preventDefault(), this.redo());
    if (mod && k === "a") return void (e.preventDefault(), this.selectAll());
    if (mod && k === "d") return void (e.preventDefault(), this.duplicate());
    if (mod && k === "g") return void (e.preventDefault(), e.shiftKey ? this.ungroupSelection() : this.groupSelection());
    if (mod && (k === "]" || k === "}")) return void (e.preventDefault(), this.reorder(e.shiftKey ? "front" : "forward"));
    if (mod && (k === "[" || k === "{")) return void (e.preventDefault(), this.reorder(e.shiftKey ? "back" : "backward"));
    // Copy, Cut and Paste arrive as the system's clipboard events (see clipboardEvent).
    if (mod && (k === "c" || k === "x" || k === "v")) return;
    if (mod && (k === "=" || k === "+")) return void (e.preventDefault(), this.zoomAt(1.2));
    if (mod && k === "-") return void (e.preventDefault(), this.zoomAt(1 / 1.2));
    if (mod && k === "0") return void (e.preventDefault(), this.setZoom(1));
    if (mod && k === "1") return void (e.preventDefault(), this.fit());
    if (mod || e.altKey) return;

    if (e.key === "Delete" || e.key === "Backspace") return void (e.preventDefault(), this.deleteSelection());
    if (e.key === "Escape") {
      this.ctxMenu = null;
      this.setTool("select");
      this.sel.clear();
      this.render();
      this.onChange();
      return;
    }
    if (e.key === "Enter" && this.sel.size === 1) return void (e.preventDefault(), this.startEditing([...this.sel][0]));
    const arrows: Record<string, Pt> = { ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 }, ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 } };
    if (arrows[e.key] && this.sel.size) {
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      this.nudge(arrows[e.key].x * step, arrows[e.key].y * step);
      return;
    }
    // Typing with one shape selected starts editing its text, replacing it.
    if (e.key.length === 1 && this.sel.size === 1) {
      e.preventDefault();
      this.startEditing([...this.sel][0], e.key);
    }
  }

  // ---------- Commands ----------

  addShape(kind: ShapeKind, at?: Pt): void {
    const p = at ?? this.viewCenter();
    const n = makeNode(kind, p.x, p.y);
    this.change(() => this.doc.nodes.push(n));
    this.sel = new Set([n.id]);
    this.startEditing(n.id);
  }

  /** Adds a shape next to another one, on the side of the + handle, and connects them. */
  private addConnected(fromId: string, side: Side): void {
    const src = this.node(fromId);
    if (!src) return;
    const kind = src.kind === "text" ? "rect" : src.kind;
    const n: DiagramNode = { ...src, id: newId("n"), kind, text: "" };
    delete n.group;
    delete n.z;
    const dir = DIR[side];
    n.x = src.x + dir.x * (src.w + NEW_NODE_GAP);
    n.y = src.y + dir.y * (src.h + NEW_NODE_GAP);
    // Step sideways until the new shape has free space.
    const step = dir.x !== 0 ? { x: 0, y: src.h + 32 } : { x: src.w + 32, y: 0 };
    const baseX = n.x;
    const baseY = n.y;
    for (let i = 1; i < 12 && this.doc.nodes.some((o) => intersects(grow(n, 12), o)); i++) {
      const k = Math.ceil(i / 2) * (i % 2 ? 1 : -1);
      n.x = baseX + step.x * k;
      n.y = baseY + step.y * k;
    }
    this.change(() => {
      this.doc.nodes.push(n);
      this.doc.edges.push(makeEdge(src.id, n.id, side, OPPOSITE[side]));
    });
    this.sel = new Set([n.id]);
    this.startEditing(n.id);
  }

  /** Adds a shape where a connector was dropped on empty canvas, and connects it. */
  private addConnectedAt(fromId: string, side: Side, p: Pt): void {
    const src = this.node(fromId);
    if (!src) return;
    const kind = src.kind === "text" ? "rect" : src.kind;
    const n: DiagramNode = { ...src, id: newId("n"), kind, text: "", x: Math.round(p.x - src.w / 2), y: Math.round(p.y - src.h / 2) };
    delete n.group;
    delete n.z;
    this.change(() => {
      this.doc.nodes.push(n);
      this.doc.edges.push(makeEdge(src.id, n.id, side, autoSides(src, n)[1]));
    });
    this.sel = new Set([n.id]);
    this.startEditing(n.id);
  }

  /** Connects two shapes, from the middle of a side to the place where the connector was dropped. */
  private connect(a: string, side: Side, b: string, p: Pt, snap: boolean): void {
    if (this.doc.edges.some((e) => e.from.node === a && e.to.node === b)) return;
    const e = makeEdge(a, b, side);
    e.to = this.dropEnd(this.node(a)!, side, this.node(b)!, p, snap);
    this.change(() => this.doc.edges.push(e));
    this.sel = new Set([e.id]);
  }

  /** Where a new connector lands: at the edge it is dropped near, or on the side facing its start when dropped on the middle. */
  private dropEnd(src: DiagramNode, side: Side, n: DiagramNode, p: Pt, snap: boolean): EdgeEnd {
    const c = center(n);
    const middle = Math.abs(p.x - c.x) < n.w * 0.3 && Math.abs(p.y - c.y) < n.h * 0.3;
    if (middle) return { node: n.id, side: autoSides(src, n)[1] };
    return { node: n.id, ...placeOn(n, p, snap ? [anchor(src, side)] : [], snap ? SNAP_END / this.view.z : 0) };
  }

  /** The end of a connector at the place on a shape nearest to the pointer. It snaps to the middle of a side, and level with the other end. */
  private endAt(n: DiagramNode, p: Pt, other: DiagramNode, otherEnd: "from" | "to", e: DiagramEdge, snap: boolean): EdgeEnd {
    const o = e[otherEnd];
    return { node: n.id, ...placeOn(n, p, snap && o.side ? [anchor(other, o.side, o.at)] : [], snap ? SNAP_END / this.view.z : 0) };
  }

  deleteSelection(): void {
    if (!this.sel.size) return;
    this.change(() => {
      this.doc.nodes = this.doc.nodes.filter((n) => !this.sel.has(n.id));
      const left = new Set(this.doc.nodes.map((n) => n.id));
      this.doc.edges = this.doc.edges.filter((e) => !this.sel.has(e.id) && left.has(e.from.node) && left.has(e.to.node));
      dropLoneGroups(this.doc.nodes);
    });
    this.sel.clear();
    this.hover = null;
    this.render();
    this.onChange();
  }

  selectAll(): void {
    this.sel = new Set([...this.doc.nodes.map((n) => n.id), ...this.doc.edges.map((e) => e.id)]);
    this.render();
    this.onChange();
  }

  private nudge(dx: number, dy: number): void {
    const nodes = this.doc.nodes.filter((n) => this.sel.has(n.id));
    if (!nodes.length) return;
    const bends = this.bendsBetween(new Set(nodes.map((n) => n.id)));
    this.change(() => {
      nodes.forEach((n) => ((n.x += dx), (n.y += dy)));
      for (const [id, pts] of bends) this.edge(id)!.points = shift(pts, dx, dy);
    });
  }

  // ---------- Connector bends and labels ----------

  /** The user's bends of the connectors whose shapes are both in a set, so they can move with them. */
  private bendsBetween(ids: { has(id: string): boolean }): Map<string, Pt[]> {
    return new Map(this.doc.edges.flatMap((e) => (e.points && ids.has(e.from.node) && ids.has(e.to.node) ? [[e.id, e.points] as const] : [])));
  }

  /** Starts a drag that bends a connector, at one of its handles or wherever the line was grabbed. */
  private startBend(e: DiagramEdge, p: Pt, grip?: Grip): void {
    const g = edgeGeom(e, this.byId());
    if (!g) return;
    let base = g.route;
    // A bar on a straight or curved line adds a bend where it was grabbed, the same as the line itself.
    if (!grip || (grip.kind === "run" && e.style !== "elbow")) {
      const at = nearestOnLine(g.line, p);
      if (e.style === "elbow") grip = { kind: "run", index: at.run };
      else {
        // Grab a bend that is already there, or add one at this point of the line.
        const near = g.route.findIndex((q, i) => i > 0 && i < g.route.length - 1 && dist(q, p) * this.view.z < 12);
        const span = e.style === "curve" ? Math.floor(at.run / CURVE_STEPS) : at.run;
        grip = { kind: "bend", index: near > 0 ? near : span + 1 };
        if (near < 0) base = [...g.route.slice(0, span + 1), at.point, ...g.route.slice(span + 1)];
      }
    }
    this.drag = { type: "bend", id: e.id, grip, base, start: p, recorded: false };
  }

  /** Moves what was grabbed by (dx, dy) from where it was in `base`, the route when the drag started. */
  private moveBend(e: DiagramEdge, grip: Grip, base: Pt[], dx: number, dy: number, snap: boolean): void {
    const i = grip.index;
    const reach = snap ? 6 / this.view.z : 0;
    const near = (v: number, others: number[]) => Math.round(others.find((o) => Math.abs(o - v) <= reach) ?? v);
    let route: Pt[];
    if (grip.kind === "bend") {
      // Line up with the points on either side.
      const beside = [base[i - 1], base[i + 1]];
      const to = { x: near(base[i].x + dx, beside.map((q) => q.x)), y: near(base[i].y + dy, beside.map((q) => q.y)) };
      route = base.map((q, j) => (j === i ? to : q));
    } else {
      const move = (r: Pt[], run: number, horizontal: boolean): Pt[] => {
        const axis = horizontal ? "y" : "x";
        return moveRun(r, run, horizontal, near(base[i][axis] + (horizontal ? dy : dx), base.map((q) => q[axis])));
      };
      const horizontal = isHorizontal(base[i], base[i + 1]);
      route = move(base, i, horizontal);
      // A corner belongs to two runs. The later one moves first, so the index of the other stays right.
      if (grip.kind === "corner") route = move(route, i - 1, !horizontal);
      route = simplify(route);
    }
    setPoints(e, route.slice(1, -1));
  }

  /** After a drag, keeps the bends as they are drawn and drops any that leave the line straight. */
  private settleBends(id: string): void {
    const e = this.edge(id);
    const g = e && edgeGeom(e, this.byId());
    if (!e?.points || !g) return;
    let route = g.route;
    if (e.style === "straight") {
      route = route.filter((p, i) => i === 0 || i === route.length - 1 || nearestOnLine([route[i - 1], route[i + 1]], p).distance * this.view.z > 4);
    }
    setPoints(e, route.slice(1, -1).map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) })));
  }

  private removeBend(id: string, index: number): void {
    const e = this.edge(id);
    if (e?.points) this.change(() => setPoints(e, e.points!.filter((_, i) => i !== index - 1)));
  }

  /** Puts the selected connectors back on their automatic route. */
  resetBends(): void {
    this.change(() => this.doc.edges.forEach((e) => this.sel.has(e.id) && delete e.points));
  }

  /** Slides a label to the point of its connector nearest to p. It snaps to the middle. */
  private moveLabel(e: DiagramEdge, p: Pt, snap: boolean): void {
    const g = edgeGeom(e, this.byId());
    if (!g) return;
    const t = clamp(nearestOnLine(g.line, p).t, 0.05, 0.95);
    if (snap && Math.abs(t - 0.5) * lineLength(g.line) * this.view.z < 8) delete e.labelAt;
    else e.labelAt = Math.round(t * 1000) / 1000;
  }

  // ---------- Stacking order ----------

  /** Moves the selected shapes and connectors in front of or behind the others. */
  reorder(move: OrderMove): void {
    if (!this.sel.size) return;
    const byId = this.byId();
    const items = reordered(paintOrder(this.doc), this.sel, move, (a, b) => itemsOverlap(a, b, byId));
    if (items) this.change(() => applyOrder(this.doc, items));
  }

  /** What Copy and Duplicate take: the selected shapes and the connectors between them, or connectors selected on their own. */
  private selectedPart(): Clip {
    const alone = this.doc.edges.filter((e) => this.sel.has(e.id));
    if (alone.length && !this.doc.nodes.some((n) => this.sel.has(n.id))) {
      const ends = new Set(alone.flatMap((e) => [e.from.node, e.to.node]));
      return { ...cloneDiagram({ nodes: this.doc.nodes.filter((n) => ends.has(n.id)), edges: alone }), connectorsOnly: true };
    }
    const nodes = this.doc.nodes.filter((n) => this.sel.has(n.id));
    const ids = new Set(nodes.map((n) => n.id));
    const edges = this.doc.edges.filter((e) => ids.has(e.from.node) && ids.has(e.to.node));
    return cloneDiagram({ nodes, edges });
  }

  /** Puts the keyboard focus on the canvas, so shortcuts and the system clipboard commands reach it. */
  focusCanvas(): void {
    if (this.editing || document.activeElement === this.catcher) return;
    this.resetCatcher();
    this.catcher.focus({ preventScroll: true });
  }

  private resetCatcher(): void {
    // A selected character keeps the system Copy and Cut commands enabled.
    this.catcher.value = " ";
    this.catcher.select();
  }

  private clipboardEvent(e: ClipboardEvent, cut: boolean): void {
    if (this.editing || e.target !== this.catcher || !e.clipboardData) return;
    const part = this.selectedPart();
    if (!part.nodes.length) return;
    e.preventDefault();
    this.clipboard = part;
    this.pasteCount = 0;
    e.clipboardData.setData("text/plain", JSON.stringify({ format: CLIPBOARD_FORMAT, ...part }, null, 2));
    if (cut) this.deleteSelection();
  }

  private pasteEvent(e: ClipboardEvent): void {
    if (this.editing || e.target !== this.catcher) return;
    e.preventDefault();
    const text = e.clipboardData?.getData("text/plain") ?? "";
    let part: Clip | null = null;
    try {
      const data = JSON.parse(text) as { format?: string; connectorsOnly?: unknown };
      if (data.format === CLIPBOARD_FORMAT) {
        part = parse(JSON.stringify({ ...data, format: "novara", version: 1 }));
        if (data.connectorsOnly === true) part.connectorsOnly = true;
      }
    } catch {
      part = null;
    }
    this.paste(part ?? this.clipboard);
  }

  private paste(part: Clip | null): void {
    if (!part || !part.nodes.length) return;
    // Pasting the same shapes again places each copy a little further along.
    this.pasteCount = this.clipboard && sameShapes(part, this.clipboard) ? this.pasteCount + 1 : 1;
    this.clipboard = part;
    this.insertCopy(part, 24 * this.pasteCount);
  }

  /** Draws straight away instead of on the next frame. Used by the build checks, where frames may not run. */
  renderNow(): void {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.draw();
  }

  /** The canvas markup, for the build checks. */
  get canvasMarkup(): string {
    return this.svg.outerHTML;
  }

  duplicate(): void {
    const part = this.selectedPart();
    if (part.nodes.length) this.insertCopy(part, 24);
  }

  /** Inserts a copy of some shapes and the connectors between them, with new ids, shifted by an offset. */
  private insertCopy(part: Clip, offset: number): void {
    if (part.connectorsOnly) return this.insertConnectors(part.edges, offset);
    const map = new Map<string, string>();
    const groups = new Map<string, string>();
    const nodes = part.nodes.map((n) => {
      const id = newId("n");
      map.set(n.id, id);
      const copy: DiagramNode = { ...n, id, x: n.x + offset, y: n.y + offset };
      // Copies of grouped shapes form a new group of their own.
      if (n.group) {
        if (!groups.has(n.group)) groups.set(n.group, newId("g"));
        copy.group = groups.get(n.group)!;
      }
      return copy;
    });
    dropLoneGroups(nodes);
    const edges = part.edges.map((e) => ({
      ...e,
      id: newId("e"),
      from: { ...e.from, node: map.get(e.from.node)! },
      to: { ...e.to, node: map.get(e.to.node)! },
      ...(e.points ? { points: shift(e.points, offset, offset) } : {}),
    }));
    pinEnds(edges, nodes);
    this.change(() => {
      // Copies go on top. If their own order was changed, they keep it among themselves.
      const order = [...nodes, ...edges].some((i) => i.z !== undefined) ? [...paintOrder(this.doc), ...paintOrder({ nodes, edges })] : null;
      this.doc.nodes.push(...nodes);
      this.doc.edges.push(...edges);
      if (order) applyOrder(this.doc, order);
    });
    this.sel = new Set(nodes.map((n) => n.id));
    this.render();
    this.onChange();
  }

  /** Inserts copies of connectors between the same shapes, moved along the sides so they do not cover the originals. */
  private insertConnectors(edges: DiagramEdge[], offset: number): void {
    const byId = this.byId();
    const along = (end: EdgeEnd): EdgeEnd => {
      const n = byId.get(end.node)!;
      const length = end.side === "left" || end.side === "right" ? n.h : n.w;
      // Past the end of the side, it starts again from the beginning.
      const at = 0.04 + (((end.at ?? 0.5) - 0.04 + offset / length) % 0.92);
      return { ...end, at: Math.round(at * 1000) / 1000 };
    };
    const copies = edges
      .filter((e) => byId.has(e.from.node) && byId.has(e.to.node))
      .map((e) => ({ ...e, id: newId("e"), from: along(e.from), to: along(e.to), ...(e.points ? { points: shift(e.points, offset, offset) } : {}) }));
    if (!copies.length) return;
    pinEnds(copies, this.doc.nodes);
    this.change(() => {
      const order = copies.some((e) => e.z !== undefined) ? [...paintOrder(this.doc), ...paintOrder({ nodes: [], edges: copies })] : null;
      this.doc.edges.push(...copies);
      if (order) applyOrder(this.doc, order);
    });
    this.sel = new Set(copies.map((e) => e.id));
    this.render();
    this.onChange();
  }

  setColor(c: ColorKey): void {
    this.change(() => this.doc.nodes.forEach((n) => this.sel.has(n.id) && (n.color = c)));
  }

  setKind(k: ShapeKind): void {
    this.change(() =>
      this.doc.nodes.forEach((n) => {
        if (!this.sel.has(n.id) || n.kind === k) return;
        n.kind = k;
        if (k === "circle") resizeAround(n, Math.round((n.w + n.h) / 2), Math.round((n.w + n.h) / 2));
        if (n.text) fitText(n);
      }),
    );
  }

  setFill(fill: FillStyle): void {
    this.change(() => this.doc.nodes.forEach((n) => this.sel.has(n.id) && (n.fill = fill)));
  }

  /** Sets the line style of the selected shapes' borders and the selected connectors. */
  setLine(line: LineStyle): void {
    this.change(() => {
      this.doc.nodes.forEach((n) => this.sel.has(n.id) && (n.line = line));
      this.doc.edges.forEach((e) => this.sel.has(e.id) && (e.line = line));
    });
  }

  /** Ids of the shapes in the same group as a shape, or just the shape when it is not grouped. */
  private withGroup(id: string): string[] {
    const g = this.node(id)?.group;
    return g ? this.doc.nodes.filter((n) => n.group === g).map((n) => n.id) : [id];
  }

  private selectedNodes(): DiagramNode[] {
    return this.doc.nodes.filter((n) => this.sel.has(n.id));
  }

  /** True when the selected shapes are not already exactly one group. */
  get canGroup(): boolean {
    const nodes = this.selectedNodes();
    if (nodes.length < 2) return false;
    const g = nodes[0].group;
    return !g || nodes.some((n) => n.group !== g) || this.doc.nodes.some((n) => n.group === g && !this.sel.has(n.id));
  }

  get canUngroup(): boolean {
    return this.selectedNodes().some((n) => n.group);
  }

  /** Puts the selected shapes in one new group. Shapes already in other groups move into it. */
  groupSelection(): void {
    if (!this.canGroup) return;
    const g = newId("g");
    this.change(() => {
      this.selectedNodes().forEach((n) => (n.group = g));
      dropLoneGroups(this.doc.nodes);
    });
  }

  ungroupSelection(): void {
    if (!this.canUngroup) return;
    this.change(() => {
      const groups = new Set(this.selectedNodes().map((n) => n.group));
      this.doc.nodes.forEach((n) => n.group && groups.has(n.group) && delete n.group);
    });
  }

  setEdgeStyle(s: EdgeStyle): void {
    this.change(() =>
      this.doc.edges.forEach((e) => {
        if (!this.sel.has(e.id)) return;
        // Elbow corners only make sense on an elbow; straight and curved lines share their bends.
        if ((e.style === "elbow") !== (s === "elbow")) delete e.points;
        e.style = s;
      }),
    );
  }

  setArrow(a: ArrowMode): void {
    this.change(() => this.doc.edges.forEach((e) => this.sel.has(e.id) && (e.arrow = a)));
  }

  /** Colours the selected connectors. Without a colour, they go back to the standard grey. */
  setEdgeColor(c?: EdgeColor): void {
    this.change(() =>
      this.doc.edges.forEach((e) => {
        if (!this.sel.has(e.id)) return;
        if (c) e.color = c;
        else delete e.color;
      }),
    );
  }

  /** Swaps the direction of the selected connectors. */
  reverseEdges(): void {
    this.change(() =>
      this.doc.edges.forEach((e) => {
        if (!this.sel.has(e.id)) return;
        [e.from, e.to] = [e.to, e.from];
        e.points?.reverse();
        if (e.labelAt !== undefined) e.labelAt = Math.round((1 - e.labelAt) * 1000) / 1000;
      }),
    );
  }

  // ---------- Text editing ----------

  startEditing(id: string, initial?: string): void {
    this.finishEditing();
    const n = this.node(id);
    const ed = n ? null : this.edge(id);
    if (!n && !ed) return;
    const box = document.createElement("textarea");
    box.className = "text-edit";
    box.value = initial ?? (n ? n.text : ed!.label);
    box.spellcheck = false;
    this.host.appendChild(box);
    this.editing = { id, isEdge: !n, box };
    this.sel = new Set([id]);
    this.placeEditor();
    box.addEventListener("input", () => this.placeEditor());
    box.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if ((e.key === "Enter" && !e.shiftKey) || e.key === "Escape") {
        e.preventDefault();
        this.finishEditing();
      }
    });
    box.addEventListener("blur", () => this.finishEditing());
    this.render();
    box.focus();
    if (initial === undefined) box.select();
    else box.setSelectionRange(box.value.length, box.value.length);
  }

  /** Positions and sizes the text box over the shape or connector label being edited. */
  private placeEditor(): void {
    const ed = this.editing;
    if (!ed) return;
    const z = this.view.z;
    const box = ed.box;
    let c: Pt;
    let width: number;
    let size: number;
    let lh: number;
    if (ed.isEdge) {
      const e = this.edge(ed.id);
      const g = e && edgeGeom(e, this.byId());
      if (!g) return;
      c = g.mid;
      width = 180;
      size = LABEL_SIZE;
      lh = Math.round(LABEL_SIZE * 1.35);
      box.classList.add("label");
    } else {
      const n = this.node(ed.id);
      if (!n) return;
      c = textCenter(n);
      width = textWidth(n);
      size = FONT_SIZE;
      lh = LINE_HEIGHT;
      box.style.color = n.kind === "text" ? this.theme.edgeText : this.theme.shapes[n.color].text;
    }
    const lines = Math.max(1, wrapText(box.value || " ", width, size).length);
    const s = this.toScreen(c);
    const w = (width + 4) * z;
    const h = lines * lh * z;
    Object.assign(box.style, {
      left: `${s.x - w / 2}px`,
      top: `${s.y - h / 2}px`,
      width: `${w}px`,
      height: `${h}px`,
      fontSize: `${size * z}px`,
      lineHeight: `${lh * z}px`,
    });
  }

  finishEditing(): void {
    const ed = this.editing;
    if (!ed) return;
    this.editing = null;
    const text = ed.box.value.replace(/\s+$/, "");
    const hadFocus = document.activeElement === ed.box;
    ed.box.remove();
    if (hadFocus) this.focusCanvas();
    if (ed.isEdge) {
      const e = this.edge(ed.id);
      if (e && e.label !== text) this.change(() => (e.label = text));
    } else {
      const n = this.node(ed.id);
      if (n && n.text !== text) {
        this.change(() => {
          n.text = text;
          fitText(n);
        });
      }
    }
    this.render();
  }

  // ---------- Drawing ----------

  render(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.draw();
    });
  }

  private draw(): void {
    const { x, y, z } = this.view;
    const theme = this.theme;
    this.world.setAttribute("transform", `translate(${x} ${y}) scale(${z})`);
    this.defsHost.innerHTML = defs(theme, this.doc, ACCENT);
    const gridSize = 24 * z;
    this.host.style.setProperty("--grid-size", `${gridSize}px`);
    this.host.style.setProperty("--grid-x", `${x}px`);
    this.host.style.setProperty("--grid-y", `${y}px`);
    this.host.classList.toggle("grid-hidden", gridSize < 8);

    const byId = this.byId();
    const editingId = this.editing?.id ?? null;
    const opts = { editingId, selected: this.sel, accent: ACCENT };
    this.itemLayer.innerHTML = itemsMarkup(this.doc, theme, opts);
    this.overlay.innerHTML = this.overlayMarkup(byId);
    this.emptyHint.hidden = this.doc.nodes.length > 0;
    this.placeEditor();
    this.drawContextBar();
  }

  private overlayMarkup(byId: Map<string, DiagramNode>): string {
    const z = this.view.z;
    const sw = 1.5 / z;
    let out = "";

    for (const id of this.sel) {
      const n = byId.get(id);
      if (!n) continue;
      const pad = 5 / z;
      out += `<rect class="sel-outline" x="${f(n.x - pad)}" y="${f(n.y - pad)}" width="${f(n.w + pad * 2)}" height="${f(n.h + pad * 2)}" rx="${f(14 / z)}" fill="none" stroke="${ACCENT}" stroke-width="${f(sw)}"/>`;
    }

    // Groups with a selected shape get a dashed outline around the whole group.
    const groups = new Set<string>();
    for (const id of this.sel) {
      const g = byId.get(id)?.group;
      if (g) groups.add(g);
    }
    for (const g of groups) {
      const b = boundsOf(this.doc.nodes.filter((n) => n.group === g))!;
      const pad = 12 / z;
      out += `<rect class="group-outline" x="${f(b.x - pad)}" y="${f(b.y - pad)}" width="${f(b.w + pad * 2)}" height="${f(b.h + pad * 2)}" rx="${f(16 / z)}" fill="none" stroke="${ACCENT}" stroke-opacity="0.7" stroke-width="${f(1 / z)}" stroke-dasharray="${f(5 / z)} ${f(4 / z)}"/>`;
    }

    // While a resize has equal sides, a dashed diagonal shows the shape is square (or a circle).
    if (this.squareGuide) {
      const b = this.squareGuide;
      const ext = 10 / z;
      out += `<path d="M${f(b.x - ext)} ${f(b.y - ext)} L${f(b.x + b.w + ext)} ${f(b.y + b.h + ext)}" stroke="${ACCENT}" stroke-width="${f(1 / z)}" stroke-dasharray="${f(4 / z)} ${f(3 / z)}"/>`;
    }

    // Hovered shape that is not selected gets a light outline (text shapes have no border of their own).
    if (this.hover && !this.sel.has(this.hover) && !this.drag) {
      const n = byId.get(this.hover);
      if (n) {
        const pad = 5 / z;
        out += `<rect x="${f(n.x - pad)}" y="${f(n.y - pad)}" width="${f(n.w + pad * 2)}" height="${f(n.h + pad * 2)}" rx="${f(14 / z)}" fill="none" stroke="${ACCENT}" stroke-opacity="0.35" stroke-width="${f(sw)}"/>`;
      }
    }

    const single = this.sel.size === 1 ? byId.get([...this.sel][0]) : undefined;
    if (single && !this.drag && !this.editing) {
      const r = 4.5 / z;
      const pad = 5 / z;
      const corners: [Corner, number, number][] = [
        ["nw", single.x - pad, single.y - pad],
        ["ne", single.x + single.w + pad, single.y - pad],
        ["se", single.x + single.w + pad, single.y + single.h + pad],
        ["sw", single.x - pad, single.y + single.h + pad],
      ];
      for (const [c, cx, cy] of corners) {
        out += `<rect class="resize ${c}" data-resize="${c}" data-for="${single.id}" x="${f(cx - r)}" y="${f(cy - r)}" width="${f(r * 2)}" height="${f(r * 2)}" rx="${f(1.5 / z)}" fill="#fff" stroke="${ACCENT}" stroke-width="${f(sw)}"/>`;
      }
    }

    const line = this.sel.size === 1 ? this.edge([...this.sel][0]) : undefined;
    if (line && !this.editing && (!this.drag || this.drag.type === "bend" || this.drag.type === "end")) out += this.bendHandles(line, byId);

    // + handles on the hovered shape, for adding a connected shape or dragging out a connector.
    const handleNode = !this.drag && !this.editing && this.hover ? byId.get(this.hover) : undefined;
    if (handleNode) {
      for (const side of SIDES) {
        const a = anchor(handleNode, side);
        const off = (HANDLE_GAP + 2) / z;
        const cx = a.x + DIR[side].x * off;
        const cy = a.y + DIR[side].y * off;
        const r = 9 / z;
        const arm = 4 / z;
        out +=
          `<g class="handle" data-handle="${side}" data-for="${handleNode.id}">` +
          `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r + 6 / z)}" fill="transparent"/>` +
          `<circle class="handle-dot" cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}" fill="${ACCENT}"/>` +
          `<path d="M${f(cx - arm)} ${f(cy)} H${f(cx + arm)} M${f(cx)} ${f(cy - arm)} V${f(cy + arm)}" stroke="#fff" stroke-width="${f(1.75 / z)}" stroke-linecap="round"/></g>`;
      }
    }

    const d = this.drag;
    if (d?.type === "connect") {
      const src = byId.get(d.from);
      const tgt = d.target ? byId.get(d.target) : undefined;
      if (src) {
        const start = anchor(src, d.side);
        let line = `M${f(start.x)} ${f(start.y)} L${f(d.cur.x)} ${f(d.cur.y)}`;
        if (tgt) {
          const to = this.dropEnd(src, d.side, tgt, d.cur, d.snap);
          line = edgeGeometry(src, d.side, tgt, to.side!, "straight", [], 0.5, 0.5, to.at, "end").d;
          const pad = 5 / z;
          out += `<rect x="${f(tgt.x - pad)}" y="${f(tgt.y - pad)}" width="${f(tgt.w + pad * 2)}" height="${f(tgt.h + pad * 2)}" rx="${f(14 / z)}" fill="none" stroke="${ACCENT}" stroke-width="${f(sw * 1.4)}"/>`;
        }
        out += `<path d="${line}" stroke="${ACCENT}" stroke-width="${f(2 / z)}" stroke-dasharray="${f(6 / z)} ${f(5 / z)}" fill="none" marker-end="url(#nv-arrow-sel)"/>`;
      }
    }
    if (d?.type === "marquee") {
      const r = rectFrom(d.start, d.cur);
      out += `<rect x="${f(r.x)}" y="${f(r.y)}" width="${f(r.w)}" height="${f(r.h)}" fill="${ACCENT}" fill-opacity="0.07" stroke="${ACCENT}" stroke-opacity="0.6" stroke-width="${f(1 / z)}"/>`;
    }
    for (const g of this.guides) {
      const ext = 12 / z;
      out +=
        g.axis === "x"
          ? `<path d="M${f(g.at)} ${f(g.from - ext)} V${f(g.to + ext)}" stroke="${ACCENT}" stroke-width="${f(1 / z)}" stroke-dasharray="${f(4 / z)} ${f(3 / z)}"/>`
          : `<path d="M${f(g.from - ext)} ${f(g.at)} H${f(g.to + ext)}" stroke="${ACCENT}" stroke-width="${f(1 / z)}" stroke-dasharray="${f(4 / z)} ${f(3 / z)}"/>`;
    }
    return out;
  }

  /**
   * Handles for the selected connector: rings on its ends, filled dots on the bends, and a small bar on
   * each run or span that can be dragged to move it or add a bend.
   */
  private bendHandles(e: DiagramEdge, byId: Map<string, DiagramNode>): string {
    const g = edgeGeom(e, byId);
    if (!g) return "";
    const z = this.view.z;
    const label = labelBox(e, g);
    const clear = (p: Pt) => !label || !inside(grow(label, 8 / z), p);
    const elbow = e.style === "elbow";
    const attrs = (kind: Grip["kind"], i: number) => `data-bend="${kind}" data-edge="${e.id}" data-index="${i}"`;
    let out = "";

    for (let i = 0; i < g.route.length - 1; i++) {
      const run = elbow ? g.route.slice(i, i + 2) : e.style === "curve" ? g.line.slice(i * CURVE_STEPS, (i + 1) * CURVE_STEPS + 1) : g.line.slice(i, i + 2);
      // Runs that touch a shape need more room, so their bar stays clear of the arrowhead.
      const touches = i === 0 || i === g.route.length - 2;
      if (lineLength(run) * z < (touches ? 56 : 40)) continue;
      // A bar under the label could not be grabbed, so it moves along.
      const t = [0.5, 0.25, 0.75].find((v) => clear(pointAlong(run, v)));
      if (t === undefined) continue;
      const p = pointAlong(run, t);
      const flat = isHorizontal(run[0], run[1]);
      const w = (elbow ? (flat ? 14 : 5) : 8) / z;
      const h = (elbow ? (flat ? 5 : 14) : 8) / z;
      const cls = elbow ? (flat ? "run-h" : "run-v") : "run-any";
      out +=
        `<g class="bend ${cls}" ${attrs("run", i)}><circle cx="${f(p.x)}" cy="${f(p.y)}" r="${f(10 / z)}" fill="transparent"/>` +
        `<rect x="${f(p.x - w / 2)}" y="${f(p.y - h / 2)}" width="${f(w)}" height="${f(h)}" rx="${f(Math.min(w, h) / 2)}" fill="#fff" stroke="${ACCENT}" stroke-width="${f(1.5 / z)}"/></g>`;
    }
    for (const [end, p] of [["from", g.start], ["to", g.end]] as const) {
      out +=
        `<g class="end" data-end="${end}" data-edge="${e.id}"><circle cx="${f(p.x)}" cy="${f(p.y)}" r="${f(11 / z)}" fill="transparent"/>` +
        `<circle cx="${f(p.x)}" cy="${f(p.y)}" r="${f(5.5 / z)}" fill="#fff" stroke="${ACCENT}" stroke-width="${f(2 / z)}"/></g>`;
    }
    for (let i = 1; i < g.route.length - 1; i++) {
      const p = g.route[i];
      out +=
        `<g class="bend" ${attrs(elbow ? "corner" : "bend", i)}${elbow ? "" : " data-placed"}><circle cx="${f(p.x)}" cy="${f(p.y)}" r="${f(10 / z)}" fill="transparent"/>` +
        `<circle cx="${f(p.x)}" cy="${f(p.y)}" r="${f(4.5 / z)}" fill="${ACCENT}" stroke="#fff" stroke-width="${f(1.5 / z)}"/></g>`;
    }
    return out;
  }

  // ---------- Context toolbar ----------

  private drawContextBar(): void {
    const bar = this.ctxBar;
    const nodes = this.doc.nodes.filter((n) => this.sel.has(n.id));
    const edges = this.doc.edges.filter((e) => this.sel.has(e.id));
    if ((!nodes.length && !edges.length) || (this.drag && this.drag.type !== "pan") || this.editing) {
      bar.hidden = true;
      return;
    }
    const group = this.canGroup ? "g" : this.canUngroup ? "u" : "";
    const key = `${this.theme.name}|${this.ctxMenu}|${group}|${nodes.map((n) => n.color + n.kind + n.fill + n.line).join()}|${edges.map((e) => e.style + e.arrow + e.line + (e.color ?? "") + !!e.points + !!e.label).join()}`;
    if (key !== this.ctxKey) {
      this.ctxKey = key;
      bar.innerHTML = nodes.length ? nodeBar(nodes, edges, this.theme, this.ctxMenu, group) : edgeBar(edges, this.theme, this.ctxMenu);
    }
    bar.hidden = false;

    const byId = this.byId();
    const boxes: Box[] = nodes.slice();
    for (const e of edges) {
      const g = edgeGeom(e, byId);
      if (g) boxes.push(boundsOf(g.line.map((p) => ({ ...p, w: 0, h: 0 })))!);
    }
    const b = boundsOf(boxes)!;
    const top = this.toScreen({ x: b.x + b.w / 2, y: b.y });
    const bottom = this.toScreen({ x: b.x + b.w / 2, y: b.y + b.h });
    const hostW = this.host.clientWidth;
    const bw = bar.offsetWidth;
    const bh = bar.offsetHeight;
    const left = clamp(top.x - bw / 2, 8, hostW - bw - 8);
    let y = top.y - bh - 18;
    if (y < 8) y = bottom.y + 18;
    bar.style.left = `${left}px`;
    bar.style.top = `${clamp(y, 8, this.host.clientHeight - bh - 8)}px`;
  }

  private ctxClick(e: MouseEvent): void {
    const btn = (e.target as Element).closest<HTMLElement>("[data-act]");
    if (!btn) return;
    const v = btn.dataset.val ?? "";
    const act = btn.dataset.act;
    if (act === "menu") {
      this.ctxMenu = this.ctxMenu === v ? null : (v as CtxMenu);
      this.render();
      return;
    }
    this.ctxMenu = null;
    switch (act) {
      case "color":
        this.setColor(v as ColorKey);
        break;
      case "edge-color":
        this.setEdgeColor((v || undefined) as EdgeColor | undefined);
        break;
      case "kind":
        this.setKind(v as ShapeKind);
        break;
      case "style":
        this.setEdgeStyle(v as EdgeStyle);
        break;
      case "arrow":
        this.setArrow(v as ArrowMode);
        break;
      case "reverse":
        this.reverseEdges();
        break;
      case "fill":
        this.setFill(v as FillStyle);
        break;
      case "line":
        this.setLine(v as LineStyle);
        break;
      case "order":
        this.reorder(v as OrderMove);
        break;
      case "label":
        this.startEditing([...this.sel][0]);
        break;
      case "reset-bends":
        this.resetBends();
        break;
      case "group":
        this.groupSelection();
        break;
      case "ungroup":
        this.ungroupSelection();
        break;
      case "delete":
        this.deleteSelection();
        break;
    }
  }
}

// ---------- Context toolbar markup ----------

const SHAPE_ICONS: Record<ShapeKind, string> = {
  rect: `<rect x="3" y="6" width="18" height="12" rx="3"/>`,
  pill: `<rect x="2" y="7" width="20" height="10" rx="5"/>`,
  diamond: `<path d="M12 3 L21 12 L12 21 L3 12 Z"/>`,
  ellipse: `<ellipse cx="12" cy="12" rx="9.5" ry="6"/>`,
  text: `<path d="M6 7 V5 H18 V7 M12 5 V19 M9 19 H15"/>`,
  circle: `<circle cx="12" cy="12" r="8.5"/>`,
  triangle: `<path d="M12 4 L21 19.5 H3 Z"/>`,
  pentagon: `<path d="M12 3.5 L21 10 L17.5 20.5 H6.5 L3 10 Z"/>`,
  hexagon: `<path d="M7 5 H17 L21.5 12 L17 19 H7 L2.5 12 Z"/>`,
  parallelogram: `<path d="M7.5 6 H22 L16.5 18 H2 Z"/>`,
  trapezoid: `<path d="M7 6 H17 L22 18 H2 Z"/>`,
  cylinder: `<path d="M5 6.5 A7 3 0 0 1 19 6.5 V17.5 A7 3 0 0 1 5 17.5 Z M19 6.5 A7 3 0 0 1 5 6.5"/>`,
  document: `<path d="M4 5 H20 V17.5 Q16 14 12 17.5 Q8 21 4 17.5 Z"/>`,
};

export const SHAPE_LABELS: Record<ShapeKind, string> = {
  rect: "Rectangle",
  pill: "Pill",
  diamond: "Decision",
  ellipse: "Ellipse",
  text: "Text",
  circle: "Circle",
  triangle: "Triangle",
  pentagon: "Pentagon",
  hexagon: "Hexagon",
  parallelogram: "Parallelogram",
  trapezoid: "Trapezoid",
  cylinder: "Cylinder",
  document: "Document",
};

export function shapeIcon(k: ShapeKind): string {
  return svgIcon(SHAPE_ICONS[k]);
}

const TRASH = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M5 7 H19 M10 7 V5 H14 V7 M7 7 L8 19 H16 L17 7"/></svg>`;

const svgIcon = (body: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

const FILL_BOX = `<rect x="4" y="4" width="16" height="16" rx="3.5"/>`;
const FILL_ICONS: Record<FillStyle, string> = {
  solid: `<rect x="4" y="4" width="16" height="16" rx="3.5" fill="currentColor" fill-opacity="0.3"/>`,
  none: FILL_BOX,
  hatch: `${FILL_BOX}<path d="M4.5 11.5 L11.5 4.5 M5 19 L19 5 M12.5 19.5 L19.5 12.5" stroke-width="1.3"/>`,
  cross: `${FILL_BOX}<path d="M4.5 11.5 L11.5 4.5 M5 19 L19 5 M12.5 19.5 L19.5 12.5 M4.5 12.5 L11.5 19.5 M5 5 L19 19 M12.5 4.5 L19.5 11.5" stroke-width="1.1"/>`,
  lines: `${FILL_BOX}<path d="M4 9.5 H20 M4 14.5 H20" stroke-width="1.3"/>`,
  dots: `${FILL_BOX}<g fill="currentColor" stroke="none"><circle cx="9" cy="9" r="1.3"/><circle cx="15" cy="9" r="1.3"/><circle cx="9" cy="15" r="1.3"/><circle cx="15" cy="15" r="1.3"/></g>`,
};
const FILL_NAMES: Record<FillStyle, string> = {
  solid: "Solid",
  none: "No fill",
  hatch: "Hatched",
  cross: "Cross-hatched",
  lines: "Lines",
  dots: "Dots",
};

const LINE_ICONS: Record<LineStyle, string> = {
  solid: `<path d="M4 12 H20"/>`,
  dashed: `<path d="M4 12 H20" stroke-dasharray="4.5 3.5" stroke-linecap="butt"/>`,
  dotted: `<path d="M4.5 12 H20" stroke-dasharray="0 3.8" stroke-width="2.3"/>`,
};
const LINE_NAMES: Record<LineStyle, string> = { solid: "Solid line", dashed: "Dashed line", dotted: "Dotted line" };

const CHEVRON = `<svg class="chev" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 4 L5 6.5 L7.5 4"/></svg>`;

/** A toolbar button that opens a small menu of options, showing the current value's icon. */
function dropDown<T extends string>(
  menu: CtxMenu,
  title: string,
  values: readonly T[],
  icons: Record<T, string>,
  names: Record<T, string>,
  current: T | null,
  open: boolean,
  face = svgIcon(icons[current ?? values[0]]),
): string {
  const items = values
    .map((v) => `<button class="icon${v === current ? " on" : ""}" data-act="${menu}" data-val="${v}" title="${names[v]}" aria-label="${names[v]}">${svgIcon(icons[v])}</button>`)
    .join("");
  return (
    `<div class="drop"><button class="icon drop-btn${open ? " open" : ""}" data-act="menu" data-val="${menu}" title="${title}" aria-label="${title}" aria-expanded="${open}">` +
    `${face}${CHEVRON}</button>` +
    (open ? `<div class="drop-menu menu-${menu}" role="menu">${items}</div>` : "") +
    `</div>`
  );
}

/** The value every item shares, or null when they differ. */
function shared<T, V>(items: T[], get: (t: T) => V): V | null {
  const v = get(items[0]);
  return items.every((i) => get(i) === v) ? v : null;
}

// The selected item is the filled sheet; front and back show it at the end of the stack.
const ORDER_ICONS: Record<OrderMove, string> = {
  front: `<path d="M8 4 H4 V8 M16 20 H20 V16"/><rect x="7.5" y="7.5" width="9" height="9" rx="1.5" fill="currentColor"/>`,
  forward: `<path d="M12 16 V5 M7.5 9.5 L12 5 L16.5 9.5 M5 20 H19"/>`,
  backward: `<path d="M12 8 V19 M7.5 14.5 L12 19 L16.5 14.5 M5 4 H19"/>`,
  back: `<rect x="3.5" y="3.5" width="8" height="8" rx="1.5"/><rect x="12.5" y="12.5" width="8" height="8" rx="1.5"/><path d="M15 9 V7.5 A1.5 1.5 0 0 0 14.5 7 M9 15 V16 A1 1 0 0 0 9.5 17"/>`,
};
const ORDER_KEYS: Record<OrderMove, string> = isMac
  ? { front: "⇧⌘]", forward: "⌘]", backward: "⌘[", back: "⇧⌘[" }
  : { front: "Ctrl+Shift+]", forward: "Ctrl+]", backward: "Ctrl+[", back: "Ctrl+Shift+[" };
const ORDER_NAMES: Record<OrderMove, string> = {
  front: `Bring to front (${ORDER_KEYS.front})`,
  forward: `Bring forward (${ORDER_KEYS.forward})`,
  backward: `Send backward (${ORDER_KEYS.backward})`,
  back: `Send to back (${ORDER_KEYS.back})`,
};
const LAYERS_ICON = svgIcon(`<path d="M12 4 L20 8.5 L12 13 L4 8.5 Z M4 12.5 L12 17 L20 12.5 M4 16 L12 20.5 L20 16"/>`);
const orderMenu = (menu: CtxMenu | null) => dropDown("order", "Order", ORDER_MOVES, ORDER_ICONS, ORDER_NAMES, null, menu === "order", LAYERS_ICON);

const GROUP_ICON = svgIcon(`<rect x="3.5" y="3.5" width="17" height="17" rx="3" stroke-dasharray="2.5 2.5" stroke-width="1.3"/><rect x="7" y="7" width="5.5" height="5.5" rx="1.2"/><rect x="11.5" y="11.5" width="5.5" height="5.5" rx="1.2"/>`);
const UNGROUP_ICON = svgIcon(`<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/><path d="M14 6.5 H18 M6.5 14 V18" stroke-width="1.3"/>`);

function nodeBar(nodes: DiagramNode[], edges: DiagramEdge[], theme: Theme, menu: CtxMenu | null, group: string): string {
  const colors = Object.entries(theme.shapes)
    .map(([key, c]) => {
      const on = nodes.every((n) => n.color === key);
      return `<button class="swatch${on ? " on" : ""}" data-act="color" data-val="${key}" title="${key[0].toUpperCase() + key.slice(1)}" style="--fill:${c.fill};--stroke:${c.stroke}"></button>`;
    })
    .join("");
  const kinds = dropDown("kind", "Shape", SHAPE_KINDS, SHAPE_ICONS, SHAPE_LABELS, shared(nodes, (n) => n.kind), menu === "kind");
  // Fill and border style only apply to shapes with an outline, not to text.
  const outlined = nodes.filter((n) => n.kind !== "text");
  const styles = outlined.length
    ? `<span class="sep"></span><div class="group">` +
      dropDown("fill", "Fill", FILL_STYLES, FILL_ICONS, FILL_NAMES, shared(outlined, (n) => n.fill), menu === "fill") +
      dropDown("line", "Border", LINE_STYLES, LINE_ICONS, LINE_NAMES, shared([...outlined, ...edges], (n) => n.line), menu === "line") +
      `</div>`
    : "";
  const mod = isMac ? "⌘" : "Ctrl+";
  const grouping =
    group === "g"
      ? `<button class="icon" data-act="group" title="Group (${mod}G)" aria-label="Group">${GROUP_ICON}</button>`
      : group === "u"
        ? `<button class="icon" data-act="ungroup" title="Ungroup (${isMac ? "⇧⌘G" : "Ctrl+Shift+G"})" aria-label="Ungroup">${UNGROUP_ICON}</button>`
        : "";
  return `<div class="group">${colors}</div><span class="sep"></span><div class="group">${kinds}</div>${styles}<span class="sep"></span>${orderMenu(menu)}${grouping}<button class="icon" data-act="delete" title="Delete">${TRASH}</button>`;
}

/** A button that shows the connectors' colour and opens a menu of colours. */
function edgeColorMenu(edges: DiagramEdge[], theme: Theme, open: boolean): string {
  const swatch = (c?: EdgeColor) => `style="--fill:${edgeColor(theme, c)};--stroke:${edgeColor(theme, c)}"`;
  const items = [undefined, ...EDGE_COLORS]
    .map((c) => {
      const name = c ? COLOR_NAMES[c] : "Grey (standard)";
      return `<button class="swatch${edges.every((e) => e.color === c) ? " on" : ""}" data-act="edge-color" data-val="${c ?? ""}" title="${name}" aria-label="${name}" ${swatch(c)}></button>`;
    })
    .join("");
  return (
    `<div class="drop"><button class="icon drop-btn${open ? " open" : ""}" data-act="menu" data-val="edge-color" title="Colour" aria-label="Colour" aria-expanded="${open}">` +
    `<span class="swatch" ${swatch(edges[0].color)}></span>${CHEVRON}</button>` +
    (open ? `<div class="drop-menu swatches" role="menu">${items}</div>` : "") +
    `</div>`
  );
}

function edgeBar(edges: DiagramEdge[], theme: Theme, menu: CtxMenu | null): string {
  const styleIcon: Record<EdgeStyle, string> = {
    elbow: `<path d="M4 18 H11 Q12 18 12 17 V7 Q12 6 13 6 H20"/>`,
    straight: `<path d="M4 19 L20 5"/>`,
    curve: `<path d="M4 18 C12 18 12 6 20 6"/>`,
  };
  const arrowIcon: Record<ArrowMode, string> = {
    end: `<path d="M2.5 12 H21.5 M17 7.5 L21.5 12 L17 16.5"/>`,
    both: `<path d="M2.5 12 H21.5 M6.5 8 L2.5 12 L6.5 16 M17.5 8 L21.5 12 L17.5 16"/>`,
    none: `<path d="M2.5 12 H21.5"/>`,
  };
  const names = { elbow: "Elbow", straight: "Straight", curve: "Curved", end: "Arrow at end", both: "Arrows at both ends", none: "No arrows" };
  const btn = (act: string, val: string, icon: string, on: boolean) =>
    `<button class="icon${on ? " on" : ""}" data-act="${act}" data-val="${val}" title="${names[val as keyof typeof names]}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${icon}</svg></button>`;
  const styles = (Object.keys(styleIcon) as EdgeStyle[]).map((s) => btn("style", s, styleIcon[s], edges.every((e) => e.style === s))).join("");
  const arrows = (Object.keys(arrowIcon) as ArrowMode[]).map((a) => btn("arrow", a, arrowIcon[a], edges.every((e) => e.arrow === a))).join("");
  const reverse = `<button class="icon" data-act="reverse" title="Reverse direction"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7 H21 M17.5 3.5 L21 7 L17.5 10.5 M21 17 H3 M6.5 13.5 L3 17 L6.5 20.5"/></svg></button>`;
  const line = dropDown("line", "Line style", LINE_STYLES, LINE_ICONS, LINE_NAMES, shared(edges, (e) => e.line), menu === "line");
  const text =
    edges.length === 1
      ? `<button class="icon" data-act="label" title="${edges[0].label ? "Edit text" : "Add text"}" aria-label="${edges[0].label ? "Edit text" : "Add text"}">${shapeIcon("text")}</button><span class="sep"></span>`
      : "";
  const reset = edges.some((e) => e.points)
    ? `<button class="icon" data-act="reset-bends" title="Reset bends" aria-label="Reset bends">${svgIcon(`<path d="M5 12 A7 7 0 1 0 7.5 6.6 M7.5 3 V7 H11.5"/>`)}</button>`
    : "";
  return `${text}<div class="group">${styles}${line}${edgeColorMenu(edges, theme, menu === "edge-color")}${reset}</div><span class="sep"></span><div class="group">${arrows}${reverse}</div><span class="sep"></span>${orderMenu(menu)}<button class="icon" data-act="delete" title="Delete">${TRASH}</button>`;
}

// ---------- Helpers ----------

const CLIPBOARD_FORMAT = "novara-clipboard";

/** Copied shapes and connectors. With connectorsOnly, the nodes are only the shapes at the ends and are not pasted. */
type Clip = Diagram & { connectorsOnly?: boolean };

function sameShapes(a: Diagram, b: Diagram): boolean {
  const ids = (d: Diagram) => [...d.nodes, ...d.edges].map((i) => i.id).join();
  return ids(a) === ids(b);
}

function shift(pts: Pt[], dx: number, dy: number): Pt[] {
  return pts.map((p) => ({ x: p.x + dx, y: p.y + dy }));
}

/** Sets a connector's bends. Without any, it goes back to its automatic route. */
function setPoints(e: DiagramEdge, points: Pt[]): void {
  if (points.length) e.points = points;
  else delete e.points;
}

/** Resizes a shape without moving its centre. */
function resizeAround(n: DiagramNode, w: number, h: number): void {
  n.x -= (w - n.w) / 2;
  n.y -= (h - n.h) / 2;
  n.w = w;
  n.h = h;
}

/** Grows a shape so its text fits. Never shrinks it. */
function fitText(n: DiagramNode): void {
  const need = Math.ceil(heightForLines(n.kind, wrapText(n.text, textWidth(n)).length, LINE_HEIGHT));
  if (need > n.h) resizeAround(n, n.kind === "circle" ? need : n.w, need);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function rectFrom(a: Pt, b: Pt): Box {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
}

function inside(r: Box, p: Pt): boolean {
  return p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
}

function grow(b: Box, m: number): Box {
  return { x: b.x - m, y: b.y - m, w: b.w + m * 2, h: b.h + m * 2 };
}
