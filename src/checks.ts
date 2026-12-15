// Checks that run inside the real window of a built app: --self-test proves the build
// works, --e2e drives the main features on copies of sample files in a work folder.

import type { Editor } from "./editor";
import { exportImage } from "./image";
import { emptyDiagram, FormatError, makeEdge, makeNode, parse, serialize, SHAPE_KINDS, type Diagram } from "./model";
import { DARK, LIGHT } from "./palette";
import { appInfo, finishCheck, readTextFile, thirdPartyLicenses, writeBinaryFile, writeTextFile, type AppInfo } from "./platform";
import { exportSvg } from "./render";
import { wrapText } from "./text";

class Report {
  lines: string[] = [];
  failed = 0;

  check(name: string, ok: boolean, detail = ""): void {
    this.lines.push(`${ok ? "PASS" : "FAIL"} ${name}${!ok && detail ? ` -- ${detail}` : ""}`);
    if (!ok) this.failed++;
  }

  async step(name: string, fn: () => Promise<boolean | string> | boolean | string): Promise<void> {
    try {
      const r = await fn();
      this.check(name, r === true, typeof r === "string" ? r : "");
    } catch (e) {
      this.check(name, false, e instanceof Error ? e.message : String(e));
    }
  }
}

/** Runs the checks for the mode the app was started in, then reports to the shell, which exits. */
export async function runChecks(info: AppInfo, editor: Editor): Promise<void> {
  const report = new Report();
  try {
    if (info.mode === "selfTest") await selfTest(report, info, editor);
    else if (info.mode === "e2e") await endToEnd(report, info, editor);
  } catch (e) {
    report.check("Checks finished", false, e instanceof Error ? e.stack ?? e.message : String(e));
  }
  await finishCheck(report.failed === 0, report.lines);
}

function sample(): Diagram {
  const a = makeNode("pill", 0, 0, "mint");
  a.text = "Start";
  const b = makeNode("diamond", 0, 180, "amber");
  b.text = "Ready?";
  const c = makeNode("rect", 260, 180, "sky");
  c.text = "Ship it";
  return { nodes: [a, b, c], edges: [makeEdge(a.id, b.id), makeEdge(b.id, c.id)] };
}

async function selfTest(r: Report, info: AppInfo, editor: Editor): Promise<void> {
  await r.step("The window reaches the app shell", async () => (await appInfo()).version === info.version || "version differs");
  r.check("Data folder can be written", info.dataProblem === null && info.logOk, info.dataProblem ?? "log file not open");
  r.check("Text can be measured", wrapText("Measure this text please", 60).length > 1);
  await r.step("Licence notices are in the build", async () => {
    const text = await thirdPartyLicenses();
    if (info.version.startsWith("0.0.0")) return text.length > 0 || "empty";
    return (text.length > 1000 && !text.includes("npm run licenses")) || "notices missing";
  });
  await r.step("Diagram is drawn on the canvas", () => {
    editor.load(sample());
    editor.renderNow();
    const svg = editor.canvasMarkup;
    const shapes = (svg.match(/class="node"/g) ?? []).length;
    const lines = (svg.match(/class="edge"/g) ?? []).length;
    return (shapes === 3 && lines === 2 && svg.includes("Ship it")) || `found ${shapes} shapes and ${lines} connectors`;
  });
  r.check("File format reads back what it saves", JSON.stringify(parse(serialize(editor.doc))) === JSON.stringify(editor.doc));
  r.check("SVG export works", exportSvg(editor.doc, LIGHT).includes("<svg") && exportSvg(editor.doc, LIGHT).includes("Ready?"));
  editor.load(emptyDiagram());
}

async function endToEnd(r: Report, info: AppInfo, editor: Editor): Promise<void> {
  const sep = info.workDir!.includes("\\") ? "\\" : "/";
  const at = (name: string) => `${info.workDir}${sep}${name}`;

  // 1. Open the sample diagram the check script made.
  const opened = parse(await readTextFile(at("sample.json")));
  editor.load(opened);
  editor.renderNow();
  r.check("Open sample.json", editor.doc.nodes.length === 3 && editor.doc.edges.length === 2, `${editor.doc.nodes.length} shapes`);
  r.check("Sample shapes are drawn", (editor.canvasMarkup.match(/class="node"/g) ?? []).length === 3);

  // Web views differ in how they centre SVG text, so measure where each shape's text really lands.
  const off = editor.doc.nodes.map((n) => {
    const b = document.querySelector<SVGTextElement>(`svg.canvas [data-id="${n.id}"] text`)!.getBBox();
    return Math.abs(b.y + b.height / 2 - (n.y + n.h / 2));
  });
  r.check("Text sits in the middle of its shape", Math.max(...off) < 2.5, `off by ${off.map((o) => o.toFixed(1)).join(", ")} px`);

  // 2. Edit: duplicate everything, undo, redo, undo again, then recolour.
  editor.selectAll();
  editor.duplicate();
  r.check("Duplicate adds copies of shapes and connectors", editor.doc.nodes.length === 6 && editor.doc.edges.length === 4);
  editor.undo();
  r.check("Undo removes the copies", editor.doc.nodes.length === 3 && editor.doc.edges.length === 2);
  editor.redo();
  r.check("Redo puts them back", editor.doc.nodes.length === 6);
  editor.undo();
  editor.selectAll();
  editor.setColor("lilac");
  r.check("Colour change applies to the selection", editor.doc.nodes.every((n) => n.color === "lilac"));
  editor.setFill("hatch");
  editor.setLine("dashed");
  editor.renderNow();
  r.check(
    "Fill and line style apply and are drawn",
    editor.doc.nodes.every((n) => n.fill === "hatch" && n.line === "dashed") &&
      editor.doc.edges.every((e) => e.line === "dashed") &&
      editor.canvasMarkup.includes("<pattern") &&
      editor.canvasMarkup.includes("stroke-dasharray"),
  );
  editor.groupSelection();
  const g = editor.doc.nodes[0].group;
  r.check("Group puts the selected shapes in one group", !!g && editor.doc.nodes.every((n) => n.group === g));
  editor.duplicate();
  const copyGroup = editor.doc.nodes[editor.doc.nodes.length - 1].group;
  r.check("A duplicated group is a new group", !!copyGroup && copyGroup !== g);
  editor.undo();

  // Connector bends, a label along the line, and the stacking order. All are saved with the diagram below.
  const line = editor.doc.edges[0];
  line.points = [{ x: 220, y: 90 }, { x: 220, y: 120 }];
  line.style = "curve";
  line.label = "Next";
  line.labelAt = 0.25;
  editor.sel = new Set([line.id]);
  editor.setEdgeColor("coral");
  editor.renderNow();
  r.check("A connector can be coloured, with its arrowhead", editor.canvasMarkup.includes('id="nv-arrow-coral"') && editor.canvasMarkup.includes("url(#nv-arrow-coral)"));
  const bottom = editor.doc.nodes[0].id;
  editor.sel = new Set([line.id]);
  editor.reorder("front");
  editor.renderNow();
  const drawn = editor.canvasMarkup;
  r.check("An arrow can be brought to the front", drawn.indexOf(`data-id="${line.id}"`) > drawn.lastIndexOf('class="node"'));
  editor.sel = new Set([bottom]);
  editor.reorder("front");
  editor.reorder("back");
  editor.renderNow();
  r.check("A shape can be sent to the back", editor.canvasMarkup.indexOf('data-id="') === editor.canvasMarkup.indexOf(`data-id="${bottom}"`));
  const before = JSON.stringify(editor.doc);

  // 3. Save under a new name, the same way the Save button does, and read it back.
  await writeTextFile(at("saved.json"), serialize(editor.doc));
  const back = parse(await readTextFile(at("saved.json")));
  r.check("Saved file reads back the same", serialize(back) === serialize(editor.doc) && back.edges.some((e) => e.points?.length === 2 && e.labelAt === 0.25));

  // 4. Export SVG, PNG and JPG images. The check script looks inside the PNG and JPG files.
  await writeTextFile(at("export.svg"), exportSvg(editor.doc, LIGHT));
  const svgText = await readTextFile(at("export.svg"));
  r.check("SVG export is written", svgText.includes("<svg") && svgText.includes("<pattern"));

  for (const format of ["png", "jpg"] as const) {
    await r.step(`${format.toUpperCase()} export is written`, async () => {
      await writeBinaryFile(at(`export.${format}`), await exportImage(editor.doc, LIGHT, format, 2));
      return true;
    });
  }
  await r.step("Dark PNG export at 4x is written", async () => {
    await writeBinaryFile(at("export-dark.png"), await exportImage(editor.doc, DARK, "png", 4));
    return true;
  });

  // 5. A broken file is refused and the open diagram stays as it was.
  let refused = false;
  try {
    parse(await readTextFile(at("broken.json")));
  } catch (e) {
    refused = e instanceof FormatError;
  }
  r.check("Broken file is refused with a message", refused);
  r.check("Open diagram is unchanged after the refused file", JSON.stringify(editor.doc) === before);

  // 6. Saving into a folder that does not exist fails cleanly.
  let failed = false;
  try {
    await writeTextFile(at(`missing-folder${sep}x.json`), "{}");
  } catch {
    failed = true;
  }
  r.check("Save to a missing folder fails with an error", failed);

  // Every kind of shape is drawn, and a shape turned into a circle becomes round.
  editor.load(sample());
  const shape = () => editor.doc.nodes[2];
  editor.sel = new Set([shape().id]);
  const outlines = new Set<string>();
  for (const kind of SHAPE_KINDS) {
    if (kind === "text") continue;
    editor.setKind(kind);
    editor.renderNow();
    outlines.add(document.querySelector(`svg.canvas [data-id="${shape().id}"] path`)!.getAttribute("d")!);
    if (kind === "circle") r.check("A circle is round", shape().w === shape().h, `${shape().w} x ${shape().h}`);
  }
  r.check("Every kind of shape is drawn", outlines.size === SHAPE_KINDS.length - 1, `${outlines.size} outlines`);

  // 7. Bend connectors and slide a label with the pointer, so each system's own web view is checked.
  editor.load(sample());
  const arrow = () => editor.doc.edges[1];
  drag(editor, arrow().id, ".edge-hit", 0, 40);
  const bends = arrow().points ?? [];
  r.check("Dragging an elbow connector bends it at right angles", bends.length === 4 && bends[1].y === bends[2].y && bends[1].y > bends[0].y, JSON.stringify(bends));
  editor.undo();
  r.check("Undo takes the bend away", !arrow().points);
  editor.sel = new Set([arrow().id]);
  editor.setEdgeStyle("curve");
  drag(editor, arrow().id, ".edge-hit", 10, -50);
  r.check("Dragging a curved connector adds a bend", arrow().points?.length === 1, JSON.stringify(arrow().points));
  editor.resetBends();
  arrow().label = "Yes";
  drag(editor, arrow().id, ".edge-label", -25, 0);
  const slid = arrow().labelAt ?? 0.5;
  r.check("Dragging a label slides it along the line", slid < 0.45 && !arrow().points, String(slid));

  // 8. Connector ends stay put when shapes move, and move only when the user drags them.
  editor.load(sample());
  const [start, ready, ship] = editor.doc.nodes;
  const startOf = () => JSON.stringify(arrow().from);
  const fixed = startOf();
  drag(editor, ship.id, "path", -420, -260);
  r.check("Moving the destination leaves the start of an arrow alone", startOf() === fixed && arrow().from.side === "right" && arrow().to.side === "left", startOf());
  editor.undo();
  const selectArrow = () => (editor.sel = new Set([arrow().id]));
  selectArrow();
  dragPart(editor, '[data-end="from"]', -90, -38);
  r.check("The start of an arrow can be dragged around its shape", arrow().from.node === ready.id && startOf() !== fixed && !!arrow().from.at, startOf());
  selectArrow();
  const box = document.querySelector(`svg.canvas [data-id="${start.id}"] path`)!.getBoundingClientRect();
  const end = endHandle("from");
  dragPart(editor, '[data-end="from"]', box.right - 4 - end.x, box.y + box.height / 2 - end.y);
  r.check("The start of an arrow can be moved to another shape", arrow().from.node === start.id && arrow().from.side === "right", startOf());
  editor.undo();
  editor.undo();
  r.check("Undo puts the start back", startOf() === fixed, startOf());

  // 9. Copy and paste after a click, for a shape and for a connector on its own.
  editor.load(sample());
  const clip = (type: "copy" | "cut" | "paste", data: DataTransfer) =>
    (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent(type, { clipboardData: data, bubbles: true, cancelable: true }));
  const count = () => `${editor.doc.nodes.length},${editor.doc.edges.length}`;
  const [nodes, edges] = [editor.doc.nodes.length, editor.doc.edges.length];
  const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
  document.querySelector("svg.canvas")!.dispatchEvent(press);
  r.check("A click on the canvas keeps the keyboard there", press.defaultPrevented);
  for (const [what, id, added, left] of [
    ["shape", editor.doc.nodes[0].id, `${nodes + 1},${edges}`, ""],
    ["connector", arrow().id, `${nodes},${edges + 1}`, `${nodes},${edges - 1}`],
  ]) {
    editor.renderNow();
    (document.activeElement as HTMLElement | null)?.blur();
    dragPart(editor, what === "shape" ? `[data-id="${id}"] path` : `[data-id="${id}"] .edge-hit`, 0, 0);
    const data = new DataTransfer();
    clip("copy", data);
    clip("paste", data);
    r.check(`Copy and paste a ${what} after a click`, count() === added && !editor.sel.has(id), count());
    editor.undo();
    if (!left) continue;
    editor.sel = new Set([id]);
    clip("cut", data);
    r.check(`Cut a ${what}`, count() === left, count());
    clip("paste", data);
    r.check(`Paste a ${what} that was cut`, count() === `${nodes},${edges}`, count());
  }

  /** The middle of an end handle of the selected connector, on screen. */
  function endHandle(which: "from" | "to"): { x: number; y: number } {
    editor.renderNow();
    const b = document.querySelector(`svg.canvas [data-end="${which}"]`)!.getBoundingClientRect();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  }
}

/** Drags the middle of a part of a connector by (dx, dy) pixels with pointer events, as the mouse would. */
function drag(editor: Editor, id: string, part: string, dx: number, dy: number): void {
  dragPart(editor, `[data-id="${id}"] ${part}`, dx, dy);
}

/** Drags the middle of whatever matches a selector on the canvas by (dx, dy) pixels. */
function dragPart(editor: Editor, selector: string, dx: number, dy: number): void {
  editor.renderNow();
  const canvas = document.querySelector<SVGSVGElement>("svg.canvas")!;
  // Made-up pointer events have no real pointer for the canvas to capture.
  canvas.setPointerCapture = () => {};
  const el = canvas.querySelector(selector)!;
  const b = el.getBoundingClientRect();
  const x = b.x + b.width / 2;
  const y = b.y + b.height / 2;
  const send = (target: Element, type: string, k: number) =>
    target.dispatchEvent(new PointerEvent(type, { clientX: x + dx * k, clientY: y + dy * k, button: 0, buttons: 1, pointerId: 1, isPrimary: true, bubbles: true }));
  send(el, "pointerdown", 0);
  send(canvas, "pointermove", 0.5);
  send(canvas, "pointermove", 1);
  send(canvas, "pointerup", 1);
  editor.renderNow();
}
