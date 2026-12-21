"""Retakes the README screenshots of Novara from the real front end, in light and dark.

Builds the web front end (npm run build), serves dist/ on 127.0.0.1 only, and opens it in Qt's
web engine with a stand-in for the Tauri shell. The stand-in returns made-up data only: a sample
diagram, a made-up file path and the release version below. Nothing is read from this computer's
settings and nothing goes online. Each view is saved at 2x (2240 x 1440 px) to assets/screenshots/,
without any system title bar, so the images look the same on Windows, macOS and Linux.

Run from the repo root, with a Python that has PySide6:
  .venv/bin/python assets/make_screenshots.py
"""

import functools
import http.server
import json
import shutil
import subprocess
import sys
import threading
from pathlib import Path

from PySide6.QtCore import QEventLoop, QSize, Qt, QTimer, QUrl
from PySide6.QtWebEngineCore import QWebEngineScript
from PySide6.QtWebEngineWidgets import QWebEngineView
from PySide6.QtWidgets import QApplication

# ---------- Values to check before a retake ----------
VERSION = "1.4.1"  # The newest release tag, without the "v". Shown only in the screenshots.
WIDTH, HEIGHT, SCALE = 1120, 720, 2
SAMPLE_PATH = "/Users/alex/Documents/Diagrams/Customer returns.json"  # Made up.

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "screenshots"


def node(id, kind, x, y, w, h, text, color, fill="solid", line="solid"):
    return {"id": id, "kind": kind, "x": x, "y": y, "w": w, "h": h, "text": text, "color": color,
            "fill": fill, "line": line}


def edge(id, a, b, label="", a_side=None, b_side=None, line="solid", color=None):
    return {**({"color": color} if color else {}), "id": id, "from": {"node": a, "side": a_side}, "to": {"node": b, "side": b_side},
            "label": label, "style": "elbow", "arrow": "end", "line": line}


# A made-up shop's returns process, laid out left to right so the app fits it at 100%.
SAMPLE = {
    "format": "novara",
    "version": 1,
    "nodes": [
        node("start", "pill", 0, 172, 168, 56, "New return", "sky"),
        node("check", "rect", 224, 164, 168, 72, "Check the order", "paper"),
        node("days", "diamond", 448, 148, 148, 104, "Within 30 days?", "amber"),
        node("refund", "rect", 652, 40, 168, 72, "Issue refund", "mint"),
        node("credit", "rect", 652, 288, 168, 72, "Offer store credit", "lilac", fill="hatch"),
        node("done", "pill", 876, 172, 168, 56, "Return closed", "ink"),
    ],
    "edges": [
        edge("e1", "start", "check"),
        edge("e2", "check", "days"),
        edge("e3", "days", "refund", "Yes", "top", "left", color="mint"),
        edge("e4", "days", "credit", "No", "bottom", "left", line="dashed", color="rose"),
        edge("e5", "refund", "done", "", "right", "top"),
        edge("e6", "credit", "done", "", "right", "bottom"),
    ],
}

# Replaces the Tauri shell. Runs before the page's own scripts.
SHELL_STUB = """
(() => {
  const dark = %(dark)s;
  const realMatch = window.matchMedia.bind(window);
  window.matchMedia = (q) => q.includes("prefers-color-scheme")
    ? { matches: q.includes("dark") ? dark : !dark, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }
    : realMatch(q);
  const replies = {
    app_info: { name: "Novara", version: %(version)s, buildKind: "release", os: "", mode: "normal",
                dataDir: "", logPath: null, logOk: true, dataProblem: null, workDir: null, isMac: false },
    "plugin:dialog|open": %(path)s,
    read_text_file: %(sample)s,
  };
  let next = 1;
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "main" }, currentWebview: { windowLabel: "main", label: "main" } },
    transformCallback: () => next++,
    unregisterCallback: () => {},
    convertFileSrc: (p) => p,
    invoke: (cmd) => Promise.resolve(cmd in replies ? replies[cmd] : null),
  };
})();
"""

# Each view: file name, and JavaScript that sets it up after the diagram has opened.
VIEWS = {
    "flowchart": "",
    "editing": """
      (() => {
        const shape = document.querySelector('.items [data-id="refund"]');
        const r = shape.getBoundingClientRect();
        const at = { clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, button: 0, buttons: 1, pointerId: 1, isPrimary: true, bubbles: true };
        shape.dispatchEvent(new PointerEvent('pointerdown', at));
        shape.dispatchEvent(new PointerEvent('pointerup', { ...at, buttons: 0 }));
        document.getElementById('btn-more').click();
      })();
    """,
}


def build_front_end() -> Path:
    npm = shutil.which("npm")
    if not npm:
        sys.exit("npm was not found. Install Node.js, then run this again.")
    subprocess.run([npm, "run", "build"], cwd=ROOT, check=True)
    return ROOT / "dist"


def serve(folder: Path) -> str:
    handler = functools.partial(QuietHandler, directory=str(folder))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{server.server_address[1]}/index.html"


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args) -> None:
        pass


def wait(ms: int) -> None:
    loop = QEventLoop()
    QTimer.singleShot(ms, loop.quit)
    loop.exec()


def run_js(view: QWebEngineView, code: str) -> object:
    result: list[object] = []
    loop = QEventLoop()
    view.page().runJavaScript(code, 0, lambda r: (result.append(r), loop.quit()))
    loop.exec()
    return result[0] if result else None


def capture(app: QApplication, url: str, theme: str, name: str, setup: str) -> Path:
    view = QWebEngineView()
    # The window must be shown for the web engine to paint; grab() reads the page itself, not the screen.
    view.setAttribute(Qt.WidgetAttribute.WA_ShowWithoutActivating)
    # Fixed 2x output whatever the display's own scaling is.
    ratio = view.devicePixelRatioF() or 1.0
    view.resize(QSize(round(WIDTH * SCALE / ratio), round(HEIGHT * SCALE / ratio)))
    view.setZoomFactor(SCALE / ratio)

    script = QWebEngineScript()
    script.setInjectionPoint(QWebEngineScript.InjectionPoint.DocumentCreation)
    script.setWorldId(QWebEngineScript.ScriptWorldId.MainWorld)
    script.setSourceCode(SHELL_STUB % {
        "dark": "true" if theme == "dark" else "false",
        "version": json.dumps(VERSION),
        "path": json.dumps(SAMPLE_PATH),
        "sample": json.dumps(json.dumps(SAMPLE, indent=2)),
    })
    view.page().scripts().insert(script)

    loaded = QEventLoop()
    view.loadFinished.connect(lambda ok: loaded.quit())
    view.load(QUrl(url))
    view.show()
    loaded.exec()
    wait(600)

    # Open the sample through the app's own Open button, as a user would.
    run_js(view, "document.getElementById('btn-open').click()")
    wait(600)
    if setup:
        run_js(view, setup)
        wait(400)
    if run_js(view, "document.getElementById('file-name').textContent") != "Customer returns":
        sys.exit(f"The sample diagram did not open for the {name} view. No images were saved.")

    image = view.grab().toImage()
    if image.width() != WIDTH * SCALE or image.height() != HEIGHT * SCALE:
        image = image.scaled(WIDTH * SCALE, HEIGHT * SCALE, Qt.AspectRatioMode.IgnoreAspectRatio,
                             Qt.TransformationMode.SmoothTransformation)
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / f"{name}-{theme}.png"
    image.save(str(path))
    view.close()
    view.deleteLater()
    print(f"Wrote {path.relative_to(ROOT)} ({image.width()} x {image.height()} px)")
    return path


def main() -> int:
    app = QApplication(sys.argv[:1])
    url = serve(build_front_end())
    for name, setup in VIEWS.items():
        for theme in ("light", "dark"):
            capture(app, url, theme, name, setup)
    return 0


if __name__ == "__main__":
    sys.exit(main())
