// The diagram editor: draws the canvas and handles selecting, moving, connecting,
// resizing, text editing, zoom and pan, copy and paste, and undo.

import {
  anchor,
  boundsOf,
  center,
  DIR,
  heightForLines,
  intersects,
  nearestSide,
  snapBox,
  textWidth,
  f,
  type Box,
  type Guide,
  type Pt,
} from "./geometry";
import { History } from "./history";
import {
  cloneDiagram,
  emptyDiagram,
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
  type ShapeKind,
  type Side,
} from "./model";
import { DARK, LIGHT, type Theme } from "./palette";
import { defs, edgeGeom, edgeMarkup, nodeMarkup } from "./render";
import { FONT_SIZE, LABEL_SIZE, LINE_HEIGHT, wrapText } from "./text";

export type Tool = "select" | ShapeKind;

export const ACCENT = "#E8603C";
const HANDLE_GAP = 18;
const HOVER_MARGIN = 34;
const NEW_NODE_GAP = 72;
const ZOOM_MIN = 0.2;
const ZOOM_MAX = 4;
const isMac = navigator.platform.toUpperCase().includes("MAC");
type Corner = "nw" | "ne" | "se" | "sw";

type Drag =
  | { type: "move"; start: Pt; orig: Map<string, Pt>; recorded: boolean; moved: boolean }
  | { type: "pan"; start: Pt; origX: number; origY: number }
  | { type: "marquee"; start: Pt; cur: Pt; base: Set<string> }
  | { type: "connect"; from: string; side: Side; startScreen: Pt; cur: Pt; target: string | null }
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
  private edgeLayer: SVGGElement;
  private nodeLayer: SVGGElement;
  private overlay: SVGGElement;
  private ctxBar: HTMLDivElement;
  private emptyHint: HTMLDivElement;
  private drag: Drag | null = null;
  private hover: string | null = null;
  private guides: Guide[] = [];
  private editing: Editing | null = null;
  private spaceDown = false;
  private clipboard: Diagram | null = null;
  private pasteCount = 0;
  private frame = 0;
  private ctxKey = "";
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
        <g class="world"><g class="edges"></g><g class="nodes"></g><g class="overlay"></g></g>
      </svg>
      <div class="ctx-bar" hidden></div>
      <div class="empty-hint" hidden><strong>Start your diagram</strong><span>Double-click anywhere to add a shape, or pick one from the toolbar.</span></div>`;
    this.svg = host.querySelector("svg")!;
    this.defsHost = host.querySelector(".defs-host")!;
    this.world = host.querySelector(".world")!;
    this.edgeLayer = host.querySelector(".edges")!;
    this.nodeLayer = host.querySelector(".nodes")!;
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
    this.ctxBar.addEventListener("click", (e) => this.ctxClick(e));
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
    const b = boundsOf(this.doc.nodes);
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
      this.drag = { type: "connect", from: id, side, startScreen: { x: e.clientX, y: e.clientY }, cur: p, target: null };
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

    const hit = t.closest("[data-id]");
    const id = hit?.getAttribute("data-id") ?? null;
    if (id) {
      if (e.shiftKey) {
        if (this.sel.has(id)) this.sel.delete(id);
        else this.sel.add(id);
      } else if (!this.sel.has(id)) {
        this.sel = new Set([id]);
      }
      if (this.node(id) && this.sel.has(id)) {
        const orig = new Map<string, Pt>();
        for (const n of this.doc.nodes) if (this.sel.has(n.id)) orig.set(n.id, { x: n.x, y: n.y });
        this.drag = { type: "move", start: p, orig, recorded: false, moved: false };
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
        break;
      }
      case "marquee": {
        d.cur = p;
        const r = rectFrom(d.start, d.cur);
        this.sel = new Set(d.base);
        for (const n of this.doc.nodes) if (intersects(r, n)) this.sel.add(n.id);
        const byId = this.byId();
        for (const ed of this.doc.edges) {
          const g = edgeGeom(ed, byId);
          if (g && inside(r, g.mid)) this.sel.add(ed.id);
        }
        break;
      }
      case "connect": {
        d.cur = p;
        d.target = this.nodeAt(p, 0, d.from)?.id ?? null;
        break;
      }
      case "resize": {
        const n = this.node(d.id);
        if (!n) break;
        if (!d.recorded) {
          this.history.record(this.doc);
          d.recorded = true;
        }
        const dx = p.x - d.start.x;
        const dy = p.y - d.start.y;
        const o = d.orig;
        let x1 = o.x;
        let y1 = o.y;
        let x2 = o.x + o.w;
        let y2 = o.y + o.h;
        if (d.corner.includes("w")) x1 = Math.min(x2 - MIN_SIZE.w, o.x + dx);
        if (d.corner.includes("e")) x2 = Math.max(x1 + MIN_SIZE.w, o.x + o.w + dx);
        if (d.corner.includes("n")) y1 = Math.min(y2 - MIN_SIZE.h, o.y + dy);
        if (d.corner.includes("s")) y2 = Math.max(y1 + MIN_SIZE.h, o.y + o.h + dy);
        Object.assign(n, { x: Math.round(x1), y: Math.round(y1), w: Math.round(x2 - x1), h: Math.round(y2 - y1) });
        break;
      }
    }
    this.render();
  }

  private pointerUp(e: PointerEvent): void {
    const d = this.drag;
    this.drag = null;
    this.guides = [];
    this.svg.classList.remove("panning");
    if (this.svg.hasPointerCapture(e.pointerId)) this.svg.releasePointerCapture(e.pointerId);
    if (!d) return;

    if (d.type === "move" || d.type === "resize") {
      if (d.recorded) {
        this.history.dropLast(this.doc);
        this.changed();
        return;
      }
    } else if (d.type === "connect") {
      const moved = Math.hypot(e.clientX - d.startScreen.x, e.clientY - d.startScreen.y);
      if (moved < 6) this.addConnected(d.from, d.side);
      else if (d.target) this.connect(d.from, d.target);
      else if (moved > 30) this.addConnectedAt(d.from, d.cur);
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
    if (t.closest("[data-handle],[data-resize]")) return;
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
    if (mod && k === "z") {
      e.preventDefault();
      if (e.shiftKey) this.redo();
      else this.undo();
      return;
    }
    if (mod && k === "y") return void (e.preventDefault(), this.redo());
    if (mod && k === "a") return void (e.preventDefault(), this.selectAll());
    if (mod && k === "d") return void (e.preventDefault(), this.duplicate());
    // Copy, Cut and Paste arrive as the system's clipboard events (see clipboardEvent).
    if (mod && (k === "c" || k === "x" || k === "v")) return;
    if (mod && (k === "=" || k === "+")) return void (e.preventDefault(), this.zoomAt(1.2));
    if (mod && k === "-") return void (e.preventDefault(), this.zoomAt(1 / 1.2));
    if (mod && k === "0") return void (e.preventDefault(), this.setZoom(1));
    if (mod && k === "1") return void (e.preventDefault(), this.fit());
    if (mod || e.altKey) return;

    if (e.key === "Delete" || e.key === "Backspace") return void (e.preventDefault(), this.deleteSelection());
    if (e.key === "Escape") {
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
      this.doc.edges.push(makeEdge(src.id, n.id));
    });
    this.sel = new Set([n.id]);
    this.startEditing(n.id);
  }

  /** Adds a shape where a connector was dropped on empty canvas, and connects it. */
  private addConnectedAt(fromId: string, p: Pt): void {
    const src = this.node(fromId);
    if (!src) return;
    const kind = src.kind === "text" ? "rect" : src.kind;
    const n: DiagramNode = { ...src, id: newId("n"), kind, text: "", x: Math.round(p.x - src.w / 2), y: Math.round(p.y - src.h / 2) };
    this.change(() => {
      this.doc.nodes.push(n);
      this.doc.edges.push(makeEdge(src.id, n.id));
    });
    this.sel = new Set([n.id]);
    this.startEditing(n.id);
  }

  private connect(a: string, b: string): void {
    if (this.doc.edges.some((e) => e.from.node === a && e.to.node === b)) return;
    const e = makeEdge(a, b);
    this.change(() => this.doc.edges.push(e));
    this.sel = new Set([e.id]);
  }

  deleteSelection(): void {
    if (!this.sel.size) return;
    this.change(() => {
      this.doc.nodes = this.doc.nodes.filter((n) => !this.sel.has(n.id));
      const left = new Set(this.doc.nodes.map((n) => n.id));
      this.doc.edges = this.doc.edges.filter((e) => !this.sel.has(e.id) && left.has(e.from.node) && left.has(e.to.node));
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
    this.change(() => nodes.forEach((n) => ((n.x += dx), (n.y += dy))));
  }

  private selectedPart(): Diagram {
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
    let part: Diagram | null = null;
    try {
      const data = JSON.parse(text) as { format?: string };
      if (data.format === CLIPBOARD_FORMAT) part = parse(JSON.stringify({ ...data, format: "novara", version: 1 }));
    } catch {
      part = null;
    }
    if (!part && this.clipboard) part = this.clipboard;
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
  private insertCopy(part: Diagram, offset: number): void {
    const map = new Map<string, string>();
    const nodes = part.nodes.map((n) => {
      const id = newId("n");
      map.set(n.id, id);
      return { ...n, id, x: n.x + offset, y: n.y + offset };
    });
    const edges = part.edges.map((e) => ({
      ...e,
      id: newId("e"),
      from: { ...e.from, node: map.get(e.from.node)! },
      to: { ...e.to, node: map.get(e.to.node)! },
    }));
    this.change(() => {
      this.doc.nodes.push(...nodes);
      this.doc.edges.push(...edges);
    });
    this.sel = new Set(nodes.map((n) => n.id));
    this.render();
    this.onChange();
  }

  setColor(c: ColorKey): void {
    this.change(() => this.doc.nodes.forEach((n) => this.sel.has(n.id) && (n.color = c)));
  }

  setKind(k: ShapeKind): void {
    this.change(() =>
      this.doc.nodes.forEach((n) => {
        if (this.sel.has(n.id)) n.kind = k;
      }),
    );
  }

  setEdgeStyle(s: EdgeStyle): void {
    this.change(() => this.doc.edges.forEach((e) => this.sel.has(e.id) && (e.style = s)));
  }

  setArrow(a: ArrowMode): void {
    this.change(() => this.doc.edges.forEach((e) => this.sel.has(e.id) && (e.arrow = a)));
  }

  /** Swaps the direction of the selected connectors. */
  reverseEdges(): void {
    this.change(() =>
      this.doc.edges.forEach((e) => {
        if (this.sel.has(e.id)) [e.from, e.to] = [e.to, e.from];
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
      c = center(n);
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
          // Grow the shape so the text fits; never shrink it.
          const lines = wrapText(text, textWidth(n)).length;
          const need = Math.ceil(heightForLines(n.kind, lines, LINE_HEIGHT));
          if (need > n.h) {
            n.y -= (need - n.h) / 2;
            n.h = need;
          }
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
    this.defsHost.innerHTML = defs(theme, ACCENT);
    const gridSize = 24 * z;
    this.host.style.setProperty("--grid-size", `${gridSize}px`);
    this.host.style.setProperty("--grid-x", `${x}px`);
    this.host.style.setProperty("--grid-y", `${y}px`);
    this.host.classList.toggle("grid-hidden", gridSize < 8);

    const byId = this.byId();
    const editingId = this.editing?.id ?? null;
    const opts = { editingId, selected: this.sel, accent: ACCENT };
    this.edgeLayer.innerHTML = this.doc.edges.map((e) => edgeMarkup(e, byId, theme, opts)).join("");
    this.nodeLayer.innerHTML = this.doc.nodes.map((n) => nodeMarkup(n, theme, opts)).join("");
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
        let end = d.cur;
        if (tgt) {
          end = anchor(tgt, nearestSide(tgt, d.cur));
          const pad = 5 / z;
          out += `<rect x="${f(tgt.x - pad)}" y="${f(tgt.y - pad)}" width="${f(tgt.w + pad * 2)}" height="${f(tgt.h + pad * 2)}" rx="${f(14 / z)}" fill="none" stroke="${ACCENT}" stroke-width="${f(sw * 1.4)}"/>`;
        }
        out += `<path d="M${f(start.x)} ${f(start.y)} L${f(end.x)} ${f(end.y)}" stroke="${ACCENT}" stroke-width="${f(2 / z)}" stroke-dasharray="${f(6 / z)} ${f(5 / z)}" fill="none" marker-end="url(#nv-arrow-sel)"/>`;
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

  // ---------- Context toolbar ----------

  private drawContextBar(): void {
    const bar = this.ctxBar;
    const nodes = this.doc.nodes.filter((n) => this.sel.has(n.id));
    const edges = this.doc.edges.filter((e) => this.sel.has(e.id));
    if ((!nodes.length && !edges.length) || (this.drag && this.drag.type !== "pan") || this.editing) {
      bar.hidden = true;
      return;
    }
    const key = `${this.theme.name}|${nodes.map((n) => n.color + n.kind).join()}|${edges.map((e) => e.style + e.arrow).join()}`;
    if (key !== this.ctxKey) {
      this.ctxKey = key;
      bar.innerHTML = nodes.length ? nodeBar(nodes, this.theme) : edgeBar(edges);
    }
    bar.hidden = false;

    const byId = this.byId();
    const boxes: Box[] = nodes.slice();
    for (const e of edges) {
      const g = edgeGeom(e, byId);
      if (g) boxes.push(rectFrom(g.start, g.end));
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
    switch (btn.dataset.act) {
      case "color":
        this.setColor(v as ColorKey);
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
  diamond: `<path d="M12 3 L21 12 L12 21 L3 12 Z" stroke-linejoin="round"/>`,
  ellipse: `<ellipse cx="12" cy="12" rx="9" ry="7"/>`,
  text: `<path d="M6 7 V5 H18 V7 M12 5 V19 M9 19 H15" stroke-linecap="round" stroke-linejoin="round"/>`,
};

export const SHAPE_LABELS: Record<ShapeKind, string> = {
  rect: "Rectangle",
  pill: "Pill",
  diamond: "Decision",
  ellipse: "Ellipse",
  text: "Text",
};

export function shapeIcon(k: ShapeKind): string {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7">${SHAPE_ICONS[k]}</svg>`;
}

const TRASH = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M5 7 H19 M10 7 V5 H14 V7 M7 7 L8 19 H16 L17 7"/></svg>`;

function nodeBar(nodes: DiagramNode[], theme: Theme): string {
  const colors = Object.entries(theme.shapes)
    .map(([key, c]) => {
      const on = nodes.every((n) => n.color === key);
      return `<button class="swatch${on ? " on" : ""}" data-act="color" data-val="${key}" title="${key[0].toUpperCase() + key.slice(1)}" style="--fill:${c.fill};--stroke:${c.stroke}"></button>`;
    })
    .join("");
  const kinds = (Object.keys(SHAPE_ICONS) as ShapeKind[])
    .map((k) => {
      const on = nodes.every((n) => n.kind === k);
      return `<button class="icon${on ? " on" : ""}" data-act="kind" data-val="${k}" title="${SHAPE_LABELS[k]}">${shapeIcon(k)}</button>`;
    })
    .join("");
  return `<div class="group">${colors}</div><span class="sep"></span><div class="group">${kinds}</div><span class="sep"></span><button class="icon" data-act="delete" title="Delete">${TRASH}</button>`;
}

function edgeBar(edges: DiagramEdge[]): string {
  const styleIcon: Record<EdgeStyle, string> = {
    elbow: `<path d="M4 18 H11 Q12 18 12 17 V7 Q12 6 13 6 H20"/>`,
    straight: `<path d="M4 19 L20 5"/>`,
    curve: `<path d="M4 18 C12 18 12 6 20 6"/>`,
  };
  const arrowIcon: Record<ArrowMode, string> = {
    end: `<path d="M4 12 H19 M14 7 L19 12 L14 17"/>`,
    both: `<path d="M5 12 H19 M10 7 L5 12 L10 17 M14 7 L19 12 L14 17"/>`,
    none: `<path d="M4 12 H20"/>`,
  };
  const names = { elbow: "Elbow", straight: "Straight", curve: "Curved", end: "Arrow at end", both: "Arrows at both ends", none: "No arrows" };
  const btn = (act: string, val: string, icon: string, on: boolean) =>
    `<button class="icon${on ? " on" : ""}" data-act="${act}" data-val="${val}" title="${names[val as keyof typeof names]}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${icon}</svg></button>`;
  const styles = (Object.keys(styleIcon) as EdgeStyle[]).map((s) => btn("style", s, styleIcon[s], edges.every((e) => e.style === s))).join("");
  const arrows = (Object.keys(arrowIcon) as ArrowMode[]).map((a) => btn("arrow", a, arrowIcon[a], edges.every((e) => e.arrow === a))).join("");
  const reverse = `<button class="icon" data-act="reverse" title="Reverse direction"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M5 9 H18 M14 5 L18 9 L14 13 M19 15 H6 M10 11 L6 15 L10 19"/></svg></button>`;
  return `<div class="group">${styles}</div><span class="sep"></span><div class="group">${arrows}${reverse}</div><span class="sep"></span><button class="icon" data-act="delete" title="Delete">${TRASH}</button>`;
}

// ---------- Helpers ----------

const CLIPBOARD_FORMAT = "novara-clipboard";

function sameShapes(a: Diagram, b: Diagram): boolean {
  return a.nodes.length === b.nodes.length && a.nodes.every((n, i) => n.id === b.nodes[i].id);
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
