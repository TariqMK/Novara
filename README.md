![Novara. Flowcharts and diagrams. Offline.](assets/banner.png)

Draw clear, good-looking flowcharts on your own computer, for free. Works offline. Sends no data.

**Contents:** [What it does](#what-it-does) · [Privacy](#privacy) · [Download](#download) · [How to use](#how-to-use) · [Report a problem](#report-a-problem) · [For developers](#for-developers) · [Licence](#licence)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/flowchart-dark.png">
  <img src="assets/screenshots/flowchart-light.png" alt="Novara with a customer returns flowchart open: a start pill, a step, a decision diamond with Yes and No connectors to two outcomes, and an end pill" width="840">
</picture>

## What it does

Novara is a flowchart app for your computer. You add shapes, connect them and save the diagram as a file you own.

### One click adds the next step

Point at a shape and select one of the **+** buttons around it. Novara adds the next shape on that side, already connected, and you start typing its text.

### Connectors stay where you put them

Each end of a connector stays at its place on the shape. Move a shape and its connectors follow, with neat right angles. Drag an end to move it around the shape or to another shape. You can also use straight or curved connectors, make them dashed or dotted, and give them one of 8 colours.

### Bend and label any connector

Drag a connector to bend it where you want. Elbow connectors keep their right angles, and curved ones flow through every bend. Add text such as "Yes" or "No", and drag it to any place along the line.

### Neat without effort

Guide lines appear when a shape lines up with another one, and the shape snaps into line. Your diagram stays tidy without measuring.

### Shapes and colours

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/editing-dark.png">
  <img src="assets/screenshots/editing-light.png" alt="A selected shape in Novara with the bar above it: 8 colour swatches, Shape, Fill, Border, Order and Delete. The More shapes menu is open beside the toolbar" width="840">
</picture>

Use 13 kinds of shape, in 8 soft colours: rectangles, pills, decision diamonds, ellipses, circles, triangles, pentagons, hexagons, parallelograms, trapezoids, cylinders, documents and plain text. Fill a shape with solid colour, hatching, cross-hatching, lines or dots, or leave it empty. Give its border a solid, dashed or dotted line. Novara follows your system's light or dark mode.

### Groups

Group shapes to move and restyle them as one. Select any shape in a group to select the whole group.

### Front and back

Shapes and connectors can overlap. Bring an item to the front, send it to the back, or move it one step at a time.

### Files that stay yours

Each diagram is one plain text file (JSON) that you save where you like. Any text editor can open it, and it works with backups and version control.

### Export as an image

**Export…** saves the diagram as a PNG, JPG or SVG image. Choose light or dark colours for the image, whichever mode the app is in. PNG and JPG suit documents, slides and chat, at 1 to 4 times the diagram's size. SVG stays sharp at any size and opens in browsers and design apps.

## Privacy

- Novara works fully offline. Your diagrams never leave your computer.
- No accounts, no tracking, no adverts.
- Your diagrams are saved only where you choose.
- Novara keeps a log file, `Novara.log`, in the `Novara-data` folder beside the app. It records what the app does and any errors, including file names, to help fix problems. It never records the text in your diagrams. It never leaves your computer unless you send it. To find it, select **View Logs** in **Settings**.
- On Windows and Linux, the window's web view keeps its own files in the same `Novara-data` folder.
- Novara connects to the internet only when you ask it to:
  - When you select the version number, the app asks GitHub (api.github.com) for the latest release. It sends nothing else and nothing is downloaded.
  - **Report a Problem** opens a page on GitHub in your browser. Nothing is sent until you submit it there.

## Download

1. Open the [Releases page](https://github.com/TariqMK/Novara/releases).
2. Download the file for your computer:
   - **Windows 10 or 11:** `Novara-vX.Y.Z-windows-x64.exe`
   - **Mac with Apple silicon (M1 or later):** `Novara-vX.Y.Z-macos-arm64.zip`
   - **Linux (64-bit Intel or AMD):** `Novara-vX.Y.Z-linux-x64.tar.gz`
3. Put the app in a folder you can write to, for example **Applications** on a Mac or **Documents** on Windows. Novara keeps its `Novara-data` folder beside it.
4. Open the app:
   - **Windows:** open `Novara.exe`. If Windows shows "Windows protected your PC", select **More info**, then **Run anyway**.
   - **Mac:** open the zip file, move **Novara** to **Applications** and open it. See "Opening on macOS" below.
   - **Linux:** unpack the file, then open `Novara.AppImage`. If it does not open, allow it to run as a program in the file's properties, or run `chmod +x Novara.AppImage`. On Ubuntu 24.04 and later, AppImage files also need the `libfuse2t64` package.

### Opening on macOS

Novara isn't notarised by Apple, so macOS shows a warning the first time you open it. This is expected and doesn't mean the app is harmful.

1. Open Novara and click **Done** on the warning.
2. Open **System Settings → Privacy & Security**, scroll down to the message saying "Novara" was blocked, and click **Open Anyway**.
3. Enter your password, then click **Open** on the next prompt. You only need to do this once.

<details>
<summary>If you use Terminal</summary>

You can run this instead:

    xattr -dr com.apple.quarantine "/Applications/Novara.app"

</details>

### Removing it

1. Delete the app.
2. Delete the `Novara-data` folder beside it.

Nothing else is left on your computer. Your saved diagrams stay where you saved them.

## How to use

### Make a flowchart

1. Double-click anywhere on the canvas. Novara adds a rectangle.
2. Type the text for the shape. Press **Enter** to finish, or **Shift+Enter** for a new line.
3. Point at the shape and select a **+** button to add the next shape on that side.
   To start with a different shape, select it in the toolbar, then select a place on the canvas. Circles, triangles, cylinders and others are under **More shapes**.
4. To connect two shapes that are already there, drag from a **+** button onto the other shape.
5. To change a shape, select it and use the bar above it: pick a colour, a different **Shape**, a **Fill**, a **Border** line style or **Delete**.
6. To change a connector, select it. Pick **Elbow**, **Straight** or **Curved**, a **Line style** (solid, dashed or dotted), a **Colour**, the arrow ends, or **Reverse direction**.

> [!TIP]
> Start typing while a shape is selected to replace its text. Double-click a shape to edit the text it has.

### Move around the canvas

- **Pan:** scroll, or drag the canvas while you hold **Space**.
- **Zoom:** pinch on a trackpad, or hold **Ctrl** (**Cmd** on a Mac) and scroll. The buttons in the bottom-right corner also zoom and fit the whole diagram in the window.
- **Select several shapes:** drag a box around them, or hold **Shift** and select each one.
- **Turn off snapping for a moment:** hold **Alt** (**Option** on a Mac) while you drag.

### Resize shapes

1. Select a shape.
2. Drag one of its corner handles.

- **Keep the proportions:** hold **Shift** while you drag. The **Circle** shape always stays round.
- **Make an ellipse round, or a rectangle square:** drag until the width and height are almost equal. The shape snaps to equal sides, and a dashed diagonal line shows it.
- **Turn off the square snap:** hold **Alt** (**Option** on a Mac) while you drag.

### Add text to a connector

1. Select the connector.
2. Select **Add text** in the bar above it, or double-click the connector.
3. Type the text. Press **Enter** to finish.
4. To move the text, drag it along the line. It snaps to the middle.

### Move the end of a connector

1. Select the connector. A white ring appears at each end.
2. Drag a ring to a new place on the outline of the shape. To connect a different shape, drag the ring onto that shape.

An end snaps to the middle of a side, or level with the other end. To turn off snapping for a moment, hold **Alt** (**Option** on a Mac) while you drag.

> [!NOTE]
> Novara 1.3.0 and earlier open these files, but put each end in the middle of its side.

### Bend a connector

1. Select the connector. Handles appear on the line.
2. Drag the line or a handle:
   - **Elbow:** drag a straight part to move it sideways. Drag a corner to move it in any direction.
   - **Straight** and **Curved:** drag any part of the line to add a bend. Drag a dot to move that bend.

- **Remove one bend:** double-click its dot on a straight or curved connector.
- **Remove all bends:** select **Reset bends** in the bar.
- **Turn off snapping for a moment:** hold **Alt** (**Option** on a Mac) while you drag.

> [!NOTE]
> A change from **Elbow** to **Straight** or **Curved**, or back, removes the bends. **Undo** restores them.

### Copy and paste

1. Select one or more shapes or connectors.
2. Use a shortcut:

| Command | Windows and Linux | Mac |
|---|---|---|
| **Copy** | Ctrl+C | Cmd+C |
| **Cut** | Ctrl+X | Cmd+X |
| **Paste** | Ctrl+V | Cmd+V |
| **Duplicate** | Ctrl+D | Cmd+D |

- **Shapes:** a copy includes the connectors between the selected shapes.
- **Connectors without shapes:** the copy connects the same two shapes. Both shapes must still be in the diagram.

> [!NOTE]
> On a Mac, **Ctrl+C**, **Ctrl+X** and **Ctrl+V** also work on the canvas. **Ctrl+V** pastes only what you copied in the same window.

### Change what is in front

1. Select one or more shapes or connectors.
2. Select **Order** in the bar above them, then pick a command.

| Command | Windows and Linux | Mac |
|---|---|---|
| **Bring to front** | Ctrl+Shift+] | Shift+Cmd+] |
| **Bring forward** | Ctrl+] | Cmd+] |
| **Send backward** | Ctrl+[ | Cmd+[ |
| **Send to back** | Ctrl+Shift+[ | Shift+Cmd+[ |

**Bring forward** and **Send backward** move past the next item that overlaps the selection. If no item overlaps it, nothing changes.

### Group shapes

1. Select two or more shapes.
2. Select **Group** in the bar above them, or press **Ctrl+G** (**Cmd+G** on a Mac).

- **Select one shape in a group:** hold **Ctrl** (**Cmd** on a Mac) and select it.
- **Ungroup:** select the group, then select **Ungroup** in the bar, or press **Ctrl+Shift+G** (**Shift+Cmd+G** on a Mac).
- **Edit the text of a grouped shape:** double-click it.

### Save, open and export

1. Select **Save** to save the diagram as a `.json` file.
2. Select **Open…** to open a saved diagram.
3. Select **Export…** to save an image of the diagram:
   1. Select a **Format**: **PNG**, **JPG** or **SVG**.
   2. Select an **Appearance**: **Light** or **Dark**.
   3. For PNG or JPG, select a **Size** from **1x** to **4x**. The dialog shows the size in pixels.
   4. Select **Export…**, then choose where to save the image.

> [!NOTE]
> A PNG or JPG can be at most 16,000 pixels on a side and 64 megapixels in total. Novara makes a larger image smaller to fit, and the dialog shows the final size.

A dot next to the file name shows unsaved changes. Novara asks before it closes or opens another diagram over unsaved changes.

### Check for updates

1. Select the version number next to the **Novara** name, at the top of the window.
2. Read the result. If a newer version is available, select **Open release page** to download it.

## Report a problem

Found a bug or have an idea? Tell us on GitHub. You need a free GitHub account.

- In the app, select **Settings**, then **Report a Problem…**. On a Mac, you can also use **Help > Report a Problem…**. The form opens with your Novara version and system filled in.
- [Report a bug](https://github.com/TariqMK/Novara/issues/new?template=bug.yml)
- [Suggest an idea](https://github.com/TariqMK/Novara/issues/new?template=idea.yml)

It helps to attach the log file. Select **Settings**, then **View Logs** to find it.

## For developers

Building the app yourself or changing it? Everything you need is below.

<details>
<summary><strong>Run from source</strong></summary>

You need [Node.js](https://nodejs.org) 22 or later and [Rust](https://rustup.rs). On Linux, also install the [Tauri system packages](https://v2.tauri.app/start/prerequisites/#linux).

1. Install the packages:

       npm ci

2. Start the app:

       npm run tauri dev

Run from source, the app keeps its `Novara-data` folder in the project folder. Git ignores it.

To build the app for this computer, run `npm run tauri build`. To include the licence notices in a local build, first install `cargo install cargo-about --locked --features cli` and run `npm run licenses`.

</details>

<details>
<summary><strong>Run the tests</strong></summary>

1. Window code (file format, connectors, update check):

       npm test

2. Desktop shell (log file):

       cargo test --manifest-path src-tauri/Cargo.toml

3. Check a built app. `--self-test` checks the build carries everything it needs and prints `Novara vX.Y.Z` last. `scripts/check_e2e.py` drives the main features on made-up sample files in a new folder:

       src-tauri/target/release/bundle/macos/Novara.app/Contents/MacOS/novara --self-test
       python3 scripts/check_e2e.py --app src-tauri/target/release/bundle/macos/Novara.app/Contents/MacOS/novara

</details>

<details>
<summary><strong>How it works</strong></summary>

Novara is a [Tauri](https://tauri.app) app. The window is a TypeScript web page that draws the diagram in SVG. A small Rust shell reads and writes the files the user picks, keeps the log and builds the macOS menus.

| Part | Files |
|---|---|
| Diagram model and file format | `src/model.ts` |
| Shapes, connector routing, snapping | `src/geometry.ts` |
| Drawing (canvas and SVG export) | `src/render.ts` |
| PNG and JPG export | `src/image.ts` |
| Export dialog | `src/exportdialog.ts` |
| Editing | `src/editor.ts` |
| Window start-up, menus, Settings | `src/main.ts` |
| Update check | `src/updates.ts` |
| Build checks (`--self-test`, `--e2e`) | `src/checks.ts` |
| Desktop shell, log file | `src-tauri/src/main.rs`, `src-tauri/src/applog.rs` |

A diagram file looks like this:

```json
{
  "format": "novara",
  "version": 1,
  "nodes": [
    { "id": "n1", "kind": "rect", "x": 0, "y": 0, "w": 168, "h": 72, "text": "Start", "color": "mint",
      "fill": "solid", "line": "solid", "group": "g1" }
  ],
  "edges": [
    { "id": "e1", "from": { "node": "n1", "side": null }, "to": { "node": "n2", "side": null },
      "label": "", "style": "elbow", "arrow": "end", "line": "dashed" }
  ]
}
```

- `kind`: `rect`, `pill`, `diamond`, `ellipse`, `text`, `circle`, `triangle`, `pentagon`, `hexagon`, `parallelogram`, `trapezoid`, `cylinder` or `document`. A `circle` uses the larger of `w` and `h` for both.
- `color`: `paper`, `coral`, `amber`, `mint`, `sky`, `lilac`, `rose` or `ink`. On a connector it is optional and cannot be `paper`. A connector without `color` is grey.
- `side`: `top`, `right`, `bottom`, `left`, or `null`. For `null`, Novara picks a side when it opens the file, and the end then stays there.
- `at`: optional, next to `side`. The place of the end along that side, from `0` (left or top) to `1` (right or bottom). Without it, the end is in the middle.
- `fill`: `solid`, `none`, `hatch`, `cross`, `lines` or `dots`.
- `line`: `solid`, `dashed` or `dotted`, for shape borders and connectors.
- `group`: optional. Shapes with the same value are one group. A group needs at least two shapes.
- `style`: `elbow`, `straight` or `curve`. `arrow`: `end`, `both` or `none`.
- A file without `fill`, `line` or `group` (from Novara 1.0) opens with solid fills and lines, and no groups.

Novara refuses a file from a newer format version. Bad single values fall back to defaults, so a hand-edited file still opens.

</details>

<details>
<summary><strong>Update the screenshots and brand images</strong></summary>

The icon, banner, social card and screenshots are made by scripts. They need Python 3.10 or later with PySide6 in a `.venv` folder.

1. Create the environment once:
   ```bash
   python3 -m venv .venv && .venv/bin/python -m pip install PySide6
   ```
2. Rebuild the icon files, banner and social card from `assets/icon/novara.svg`:
   ```bash
   .venv/bin/python assets/make_assets.py
   ```
3. Retake the screenshots in `assets/screenshots/`. The script builds the front end and opens a window for a few seconds:
   ```bash
   .venv/bin/python assets/make_screenshots.py
   ```

> [!NOTE]
> The screenshots use a made-up diagram and the version set in `assets/make_screenshots.py`. Update `VERSION` there after each release.

</details>

<details>
<summary><strong>Creating a Release</strong></summary>

Releases are built by GitHub Actions. Nothing is committed to any branch; the workflow only creates the tag and the release.

1. Open the **Actions** tab and select **Release**.
2. Select **Run workflow**.
3. In **Use workflow from**, pick the branch. **main** makes a normal release.
4. Pick the **Release type**:
   - **draft:** a draft release that only you can see. Publish it on the Releases page when it is ready.
   - **public:** a published release.
   - **test:** builds and checks all three systems and attaches the files to the run only. It makes no version, tag or release. Use it for the first run after a change to the workflow.
5. Pick the **Version increment**: **patch** (1.2.3 → 1.2.4), **minor** (1.2.3 → 1.3.0) or **major** (1.2.3 → 2.0.0).

The workflow runs the tests first. It works out the next version from the existing tags and releases, drafts included. It builds Windows, macOS and Linux, runs each build with `--self-test`, then tags the built commit and creates the release.

**Branch builds:** pick any branch other than main to build a test version, for example `v1.5.0-new-sync.1`. A draft stays private. A public branch build is a pre-release and is never offered as the latest release.

No secrets are needed. The macOS app is not signed or notarised.

</details>

## Licence

Novara is free software under the [GNU General Public License v3](LICENSE) or later. The licences of the libraries it includes are in the app under **Settings > Licences**.
