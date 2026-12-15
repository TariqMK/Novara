// Novara app start-up: wires the top bar, toolbar, menus and keyboard to the editor; opens,
// saves and exports diagram files; and holds Settings, the update check and Report a Problem.

import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ask, message, open, save } from "@tauri-apps/plugin-dialog";
import { runChecks } from "./checks";
import { showDialog } from "./dialog";
import { Editor, SHAPE_LABELS, shapeIcon, type Tool } from "./editor";
import { askExport } from "./exportdialog";
import { exportImage } from "./image";
import { emptyDiagram, FormatError, parse, serialize, SHAPE_KINDS, type ShapeKind } from "./model";
import { DARK, LIGHT } from "./palette";
import {
  appInfo,
  fileManagerName,
  hookErrors,
  logError,
  logInfo,
  logWarn,
  openGithub,
  readTextFile,
  thirdPartyLicenses,
  viewLogs,
  writeBinaryFile,
  writeTextFile,
  windowReady,
  type AppInfo,
} from "./platform";
import { diagramSize, exportSvg } from "./render";
import { checkForUpdates, RELEASES_PAGE, reportProblemUrl, summary, UpdateError } from "./updates";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const isMac = navigator.platform.toUpperCase().includes("MAC");

hookErrors();
const editor = new Editor($("editor"));
let filePath: string | null = null;
let savedRevision = editor.revision;
let info: AppInfo | null = null;
const versionText = () => `v${info?.version ?? "0.0.0-dev"}`;

// ---------- Toolbar ----------

const SELECT_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M6 4 L18 12.5 L12.5 13.5 L9.5 19 Z"/></svg>`;
const MORE_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M7.5 3.5 L12 11 H3 Z"/><circle cx="17" cy="7.2" r="3.8"/><rect x="3.5" y="14" width="7.5" height="7" rx="1.5"/><path d="M17 14 V21 M13.5 17.5 H20.5"/></svg>`;
/** Shapes with their own toolbar button. The others are in the More shapes menu. */
const MAIN_SHAPES: ShapeKind[] = ["rect", "pill", "diamond", "ellipse", "text"];
const MORE_SHAPES = SHAPE_KINDS.filter((k) => !MAIN_SHAPES.includes(k));
const toolbar = $("toolbar");
const toolButton = (t: Tool, label: string, icon: string) => `<button class="icon" data-tool="${t}" title="${label}" aria-label="${label}">${icon}</button>`;
const shapeButton = (k: ShapeKind) => toolButton(k, SHAPE_LABELS[k], shapeIcon(k));
toolbar.innerHTML =
  `${toolButton("select", "Select", SELECT_ICON)}<span class="sep"></span>${MAIN_SHAPES.map(shapeButton).join("")}` +
  `<div class="drop"><button class="icon" id="btn-more" title="More shapes" aria-label="More shapes" aria-expanded="false">${MORE_ICON}</button>` +
  `<div class="drop-menu more-shapes" id="more-shapes" hidden>${MORE_SHAPES.map(shapeButton).join("")}</div></div>`;
const moreBtn = $("btn-more");
const moreMenu = $("more-shapes");
function showMore(open: boolean): void {
  moreMenu.hidden = !open;
  moreBtn.setAttribute("aria-expanded", String(open));
  moreBtn.classList.toggle("open", open);
}
moreBtn.addEventListener("click", () => showMore(!!moreMenu.hidden));
toolbar.addEventListener("click", (e) => {
  const b = (e.target as Element).closest<HTMLElement>("[data-tool]");
  if (!b) return;
  showMore(false);
  editor.setTool(b.dataset.tool as Tool);
});
window.addEventListener("pointerdown", (e) => !moreBtn.parentElement!.contains(e.target as Node) && showMore(false), true);
window.addEventListener("keydown", (e) => e.key === "Escape" && showMore(false), true);

// ---------- State shown in the window ----------

function fileName(): string {
  if (!filePath) return "Untitled";
  return filePath.split(/[\\/]/).pop()!.replace(/\.json$/i, "");
}

function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

function isDirty(): boolean {
  return editor.revision !== savedRevision;
}

let lastTitle = "";
function refresh(): void {
  for (const b of toolbar.querySelectorAll<HTMLElement>("[data-tool]")) b.classList.toggle("on", b.dataset.tool === editor.tool);
  moreBtn.classList.toggle("on", MORE_SHAPES.some((k) => k === editor.tool));
  $("btn-zoom-reset").textContent = `${Math.round(editor.view.z * 100)}%`;
  $<HTMLButtonElement>("btn-undo").disabled = !editor.history.canUndo;
  $<HTMLButtonElement>("btn-redo").disabled = !editor.history.canRedo;
  $("file-name").textContent = fileName();
  $("dirty").hidden = !isDirty();
  const title = `${isDirty() ? "• " : ""}${fileName()} — Novara`;
  if (title !== lastTitle) {
    lastTitle = title;
    getCurrentWindow().setTitle(title).catch(() => {});
  }
}
editor.onChange = refresh;

let toastTimer = 0;
function toast(text: string): void {
  const t = $("toast");
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (t.hidden = true), 2600);
}

// ---------- Files ----------

const DIAGRAM_FILTER = [{ name: "Novara diagram", extensions: ["json"] }];

/** Asks before throwing away unsaved changes. Returns true if it is fine to go on. */
async function confirmDiscard(): Promise<boolean> {
  if (!isDirty()) return true;
  return ask(`"${fileName()}" has unsaved changes. Discard them?`, {
    title: "Unsaved changes",
    kind: "warning",
    okLabel: "Discard Changes",
    cancelLabel: "Cancel",
  });
}

async function newDiagram(): Promise<void> {
  if (!(await confirmDiscard())) return;
  filePath = null;
  editor.load(emptyDiagram());
  savedRevision = editor.revision;
  logInfo("file", "New diagram");
  refresh();
}

async function openDiagram(): Promise<void> {
  if (!(await confirmDiscard())) return;
  const picked = await open({ multiple: false, directory: false, filters: [...DIAGRAM_FILTER, { name: "All files", extensions: ["*"] }] });
  if (typeof picked !== "string") return;
  logInfo("file", `Open ${picked}`);
  try {
    const d = parse(await readTextFile(picked));
    editor.load(d);
    filePath = picked;
    savedRevision = editor.revision;
    logInfo("file", `Opened ${baseName(picked)}: ${d.nodes.length} shapes, ${d.edges.length} connectors`);
    refresh();
  } catch (err) {
    const why = err instanceof FormatError ? err.message : String(err);
    logWarn("file", `Could not open ${picked}: ${why}`);
    await message(`${why}\n\nThe diagram that was open is unchanged.`, { title: "Could not open the diagram", kind: "error" });
  }
}

async function saveDiagram(saveAs = false): Promise<boolean> {
  editor.finishEditing();
  let path = filePath;
  if (!path || saveAs) {
    const picked = await save({ defaultPath: `${fileName()}.json`, filters: DIAGRAM_FILTER });
    if (!picked) return false;
    path = picked;
  }
  try {
    await writeTextFile(path, serialize(editor.doc));
    filePath = path;
    savedRevision = editor.revision;
    logInfo("file", `Saved ${baseName(path)}: ${editor.doc.nodes.length} shapes, ${editor.doc.edges.length} connectors`);
    refresh();
    toast(`Saved "${fileName()}"`);
    return true;
  } catch (err) {
    await message(String(err), { title: "Could not save the diagram", kind: "error" });
    return false;
  }
}

const EXPORT_FORMATS = {
  png: { name: "PNG image", extensions: ["png"] },
  jpg: { name: "JPG image", extensions: ["jpg", "jpeg"] },
  svg: { name: "SVG image", extensions: ["svg"] },
};

async function exportDiagram(): Promise<void> {
  editor.finishEditing();
  if (!editor.doc.nodes.length) {
    toast("Add a shape before you export.");
    return;
  }
  const choice = await askExport(diagramSize(editor.doc));
  editor.focusCanvas();
  if (!choice) return;
  const { format, scale } = choice;
  const theme = choice.theme === "dark" ? DARK : LIGHT;
  const picked = await save({ defaultPath: `${fileName()}.${format}`, filters: [EXPORT_FORMATS[format]] });
  if (!picked) return;
  try {
    toast("Exporting…");
    if (format === "svg") await writeTextFile(picked, exportSvg(editor.doc, theme));
    else await writeBinaryFile(picked, await exportImage(editor.doc, theme, format, scale));
    logInfo("export", `Exported ${format.toUpperCase()} (${choice.theme}${format === "svg" ? "" : `, ${scale}x`}) ${baseName(picked)}: ${editor.doc.nodes.length} shapes`);
    toast(`Exported "${baseName(picked)}"`);
  } catch (err) {
    await message(String(err), { title: "Could not export the diagram", kind: "error" });
  }
}

// ---------- Update check, logs, feedback and Settings ----------

const versionBtn = $<HTMLButtonElement>("btn-version");

async function checkUpdates(): Promise<void> {
  if (versionBtn.disabled) return; // A check is already running.
  versionBtn.disabled = true;
  versionBtn.textContent = "checking…";
  const started = performance.now();
  logInfo("updates", "Check for updates started (api.github.com)");
  try {
    const result = await checkForUpdates(versionText());
    logInfo("updates", `Check finished in ${Math.round(performance.now() - started)} ms: ${result.kind}, latest ${result.latest}`);
    if (result.kind === "newer") {
      versionBtn.classList.add("newer");
      versionBtn.title = `${result.latest} is available. Click for details.`;
    }
    const s = summary(result);
    const choice = await showDialog({
      title: "Check for updates",
      headline: s.headline,
      detail: s.detail,
      more: s.offerPage && result.notes ? { label: "Release notes", text: result.notes } : undefined,
      buttons: s.offerPage
        ? [
            { label: "Close", value: "close" },
            { label: "Open release page", value: "open", primary: true },
          ]
        : [{ label: "Close", value: "close", primary: true }],
    });
    if (choice === "open") await openGithub(result.url.startsWith(RELEASES_PAGE) ? result.url : RELEASES_PAGE).catch(() => {});
  } catch (err) {
    const text = err instanceof UpdateError ? err.message : `The check failed: ${err instanceof Error ? err.message : String(err)}`;
    logWarn("updates", `Check failed after ${Math.round(performance.now() - started)} ms: ${text}`);
    await showDialog({ title: "Check for updates", detail: text });
  } finally {
    versionBtn.textContent = versionText();
    versionBtn.disabled = false;
  }
}

async function showLogs(): Promise<void> {
  try {
    await viewLogs();
  } catch (err) {
    const path = typeof err === "string" && err ? err : info?.logPath ?? "";
    await showDialog({
      title: "View Logs",
      detail: path ? "Novara could not open the folder. The log file is here:" : "Novara has no log file this session.",
      copyText: path || undefined,
    });
  }
}

async function reportProblem(): Promise<void> {
  await openGithub(reportProblemUrl(versionText(), info?.os ?? "")).catch(async (e) => {
    await showDialog({ title: "Report a Problem", detail: `Novara could not open your browser: ${String(e)}` });
  });
}

async function showLicences(): Promise<void> {
  const text = await thirdPartyLicenses();
  await showDialog({
    title: "Licences",
    detail: "Novara is free software under the GNU General Public License v3 or later. It includes these libraries:",
    more: { label: "Third-party licences", text, open: true },
    wide: true,
  });
}

async function showSettings(): Promise<void> {
  const fm = info ? fileManagerName(info) : "the file manager";
  const body = document.createElement("div");
  const section = (title: string, detail: string, button: string, id: string, tip = "") =>
    `<div class="settings-section"><div><p>${title}</p><p class="muted">${detail}</p></div>` +
    `<button class="btn" data-act="${id}" title="${tip}">${button}</button></div>`;
  body.innerHTML =
    section("Novara " + versionText(), "Free, offline flowcharts.", "Check for Updates", "updates", "Check GitHub for a newer release.") +
    section("Log file", "Novara.log, in the Novara-data folder beside the app.", "View Logs", "logs", `Show the log file in ${fm}`) +
    section("Found a bug?", "Opens a report form on GitHub. You need a free GitHub account.", "Report a Problem…", "report") +
    section("Licences", "GPL v3, and the libraries Novara includes.", "Licences", "licences");
  let action = "";
  body.addEventListener("click", (e) => {
    const b = (e.target as Element).closest<HTMLElement>("[data-act]");
    if (!b) return;
    action = b.dataset.act!;
    document.querySelector<HTMLButtonElement>(".modal-buttons .btn")?.click();
  });
  await showDialog({ title: "Settings", body, buttons: [{ label: "Done", value: "close", primary: true }] });
  if (action === "updates") await checkUpdates();
  else if (action === "logs") await showLogs();
  else if (action === "report") await reportProblem();
  else if (action === "licences") await showLicences();
}

// ---------- Buttons, menus and keys ----------

$("btn-new").addEventListener("click", newDiagram);
$("btn-open").addEventListener("click", openDiagram);
$("btn-save").addEventListener("click", () => saveDiagram());
$("btn-export").addEventListener("click", exportDiagram);
$("btn-settings").addEventListener("click", showSettings);
versionBtn.addEventListener("click", checkUpdates);
$("btn-undo").addEventListener("click", () => editor.undo());
$("btn-redo").addEventListener("click", () => editor.redo());
$("btn-zoom-in").addEventListener("click", () => editor.zoomAt(1.2));
$("btn-zoom-out").addEventListener("click", () => editor.zoomAt(1 / 1.2));
$("btn-zoom-reset").addEventListener("click", () => editor.setZoom(1));
$("btn-fit").addEventListener("click", () => editor.fit());
// After a click on a top bar button, give the keyboard back to the canvas, unless the button opened a dialog.
document.querySelectorAll(".topbar .btn, .toolbar, .zoom-ctl, .history-ctl").forEach((el) =>
  el.addEventListener("click", () => {
    if (!document.querySelector(".modal-backdrop")) editor.focusCanvas();
  }),
);

/** True when a text box (shape text, a dialog field) has the keyboard. */
function typingInText(): boolean {
  const el = document.activeElement;
  return !!el && el.matches("textarea:not(.clip-catcher), input");
}

/** Runs a menu or shortcut command. */
async function command(id: string): Promise<void> {
  if (document.querySelector(".modal-backdrop") && id !== "quit") return;
  switch (id) {
    case "new":
      return newDiagram();
    case "open":
      return openDiagram();
    case "save":
      return void (await saveDiagram());
    case "save-as":
      return void (await saveDiagram(true));
    case "export":
      return exportDiagram();
    case "undo":
      if (typingInText()) document.execCommand("undo");
      else editor.undo();
      return;
    case "redo":
      if (typingInText()) document.execCommand("redo");
      else editor.redo();
      return;
    case "select-all":
      if (typingInText()) (document.activeElement as HTMLTextAreaElement).select();
      else editor.selectAll();
      return;
    case "duplicate":
      if (!typingInText()) editor.duplicate();
      return;
    case "group":
      if (!typingInText()) editor.groupSelection();
      return;
    case "ungroup":
      if (!typingInText()) editor.ungroupSelection();
      return;
    case "front":
    case "forward":
    case "backward":
    case "back":
      if (!typingInText()) editor.reorder(id);
      return;
    case "zoom-in":
      return editor.zoomAt(1.2);
    case "zoom-out":
      return editor.zoomAt(1 / 1.2);
    case "zoom-reset":
      return editor.setZoom(1);
    case "zoom-fit":
      return editor.fit();
    case "settings":
      return showSettings();
    case "view-logs":
      return showLogs();
    case "report":
      return reportProblem();
    case "quit":
      // Closing the window runs the unsaved-changes check; closing the last window quits.
      return getCurrentWindow().close();
  }
}

// On macOS the menu bar owns these shortcuts and sends menu events; on Windows and Linux the keys come here.
listen<string>("menu", (e) => void command(e.payload)).catch(() => {});
window.addEventListener("keydown", (e) => {
  const mod = isMac ? e.metaKey : e.ctrlKey;
  if (!mod || document.querySelector(".modal-backdrop")) return;
  const k = e.key.toLowerCase();
  const map: Record<string, string> = { s: e.shiftKey ? "save-as" : "save", o: "open", n: "new", ",": "settings" };
  if (k === "e" && e.shiftKey) map.e = "export";
  if (map[k]) {
    e.preventDefault();
    void command(map[k]);
  }
});

// Block the browser's own menu, which does nothing useful here.
window.addEventListener("contextmenu", (e) => e.preventDefault());

getCurrentWindow()
  .onCloseRequested(async (e) => {
    if (!(await confirmDiscard())) {
      e.preventDefault();
      return;
    }
    logInfo("app", "Window closed");
  })
  .catch(() => {});

// ---------- Start ----------

editor.load(emptyDiagram());
savedRevision = editor.revision;
refresh();
editor.focusCanvas();
windowReady().catch(() => {});

appInfo()
  .then(async (i) => {
    info = i;
    versionBtn.textContent = versionText();
    versionBtn.setAttribute("aria-label", `Version ${versionText()}`);
    logInfo(
      "window",
      `Page loaded. Language ${navigator.language}, screen ${screen.width}x${screen.height} at scale ${devicePixelRatio}, window ${innerWidth}x${innerHeight}`,
    );
    if (i.mode !== "normal") {
      await runChecks(i, editor);
      return;
    }
    if (i.dataProblem) await showDialog({ title: "Data folder", detail: i.dataProblem });
  })
  .catch((e) => logError("window", `Start-up failed: ${String(e)}`));
