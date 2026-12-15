"""End-to-end check of a built Novara: opens a sample diagram, edits it (duplicate, undo, redo, colour),
saves it under a new name, exports SVG, PNG and JPG images, refuses a broken file and a save to a missing folder,
and keeps a log file, all on copies of made-up sample files.

It starts the app with --e2e, which drives the real window and the real file commands the buttons use,
then checks each step's effect on disk, not only the app's reply.
It only touches the files it makes in the work folder. Standard library only, so it runs on any test machine.

Usage:
  python scripts/check_e2e.py --app <path to the Novara executable> [--work <new empty folder>]
    macOS:   --app Novara.app/Contents/MacOS/novara
    Windows: --app Novara.exe
    Linux:   --app Novara.AppImage  (under xvfb-run if there is no display)
  Leave out --work to use a new temporary folder.
"""
# Based on the template from the tariq-project-standards skill (assets/check_e2e.py).
import argparse, hashlib, json, os, re, struct, subprocess, sys, tempfile
from pathlib import Path

# --- Novara details ----------------------------------------------------------------------------------
APP_NAME = 'Novara'
TIMEOUT = 120  # seconds the app may take for all its steps
# Made-up sample diagram: three shapes, two connectors. Never real or personal data.
SAMPLE = {
    'format': 'novara', 'version': 1,
    'nodes': [
        {'id': 'n1', 'kind': 'pill', 'x': 0, 'y': 0, 'w': 168, 'h': 56, 'text': 'Order received', 'color': 'mint'},
        {'id': 'n2', 'kind': 'diamond', 'x': 10, 'y': 140, 'w': 148, 'h': 104, 'text': 'In stock?', 'color': 'amber'},
        {'id': 'n3', 'kind': 'rect', 'x': 260, 'y': 156, 'w': 168, 'h': 72, 'text': 'Pack and ship', 'color': 'sky'},
    ],
    'edges': [
        {'id': 'e1', 'from': {'node': 'n1', 'side': None}, 'to': {'node': 'n2', 'side': None}, 'label': '', 'style': 'elbow', 'arrow': 'end'},
        {'id': 'e2', 'from': {'node': 'n2', 'side': None}, 'to': {'node': 'n3', 'side': None}, 'label': 'Yes', 'style': 'elbow', 'arrow': 'end'},
    ],
}
BROKEN = '{"format": "novara", "version": 1, "nodes": [ this is not JSON'
# -----------------------------------------------------------------------------------------------------

failures = []


def check(name, ok, detail=''):
    """Print PASS or FAIL for one step and remember failures."""
    print(('PASS ' if ok else 'FAIL ') + name + (f' -- {detail}' if detail and not ok else ''))
    if not ok:
        failures.append(name)


def sha(p):
    return hashlib.sha256(Path(p).read_bytes()).hexdigest()


def make_work_folder(path):
    """Use a new temporary folder, or the given one only if it's new or empty, so real files are never touched."""
    if path is None:
        return Path(tempfile.mkdtemp(prefix='check_e2e_'))
    work = Path(path)
    if work.exists() and any(work.iterdir()):
        sys.exit(f'Work folder must be new or empty: {work}')
    work.mkdir(parents=True, exist_ok=True)
    return work


parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
parser.add_argument('--app', required=True, help='Path to the Novara executable')
parser.add_argument('--work', help='New or empty work folder; default is a new temporary folder')
args = parser.parse_args()

work = make_work_folder(args.work).resolve()
sample = work / 'sample.json'
broken = work / 'broken.json'
sample.write_text(json.dumps(SAMPLE, indent=2), encoding='utf-8')
broken.write_text(BROKEN, encoding='utf-8')
sample_hash, broken_hash = sha(sample), sha(broken)
print(f'Work folder: {work}')

# --- App checks ----------------------------------------------------------------------------------------
try:
    run = subprocess.run([args.app, '--e2e', str(work)], capture_output=True, text=True, timeout=TIMEOUT)
    code = run.returncode
except subprocess.TimeoutExpired:
    code = None
check('App finished its steps in time', code is not None, f'no exit within {TIMEOUT} s')

# The app writes its own step results here (a windowed Windows build has no console output).
result_file = work / 'e2e-result.txt'
app_lines = result_file.read_text(encoding='utf-8').splitlines() if result_file.exists() else []
for line in app_lines:
    if line.startswith(('PASS ', 'FAIL ')):
        print('  app: ' + line)
check('App reports all its steps passed', code == 0 and 'RESULT: PASS' in app_lines, f'exit code {code}')
check('App reports its version', any(l.startswith(f'{APP_NAME} v') for l in app_lines))

# Effects on disk.
check('Sample file is unchanged after opening and editing', sha(sample) == sample_hash)
check('Broken file is unchanged after the refused open', sha(broken) == broken_hash)

saved = work / 'saved.json'
try:
    data = json.loads(saved.read_text(encoding='utf-8'))
    check('Saved file is a Novara diagram', data.get('format') == 'novara' and data.get('version') == 1)
    check('Saved file has the 3 shapes and 2 connectors', len(data['nodes']) == 3 and len(data['edges']) == 2)
    check('Saved file has the new colour', all(n['color'] == 'lilac' for n in data['nodes']))
    check('Saved file has the connector colour', {e['id']: e.get('color') for e in data['edges']} == {'e1': 'coral', 'e2': None})
    check('Saved file keeps the shape text', [n['text'] for n in data['nodes']] == [n['text'] for n in SAMPLE['nodes']])
except (OSError, ValueError, KeyError) as e:
    check('Saved file can be read', False, str(e))

svg = work / 'export.svg'
svg_text = svg.read_text(encoding='utf-8') if svg.exists() else ''
check('SVG export is an SVG image with the shape text', svg_text.lstrip().startswith('<?xml') and '<svg' in svg_text and 'Pack and ship' in svg_text)

svg_size = re.search(r'<svg [^>]*width="([\d.]+)" height="([\d.]+)"', svg_text)
for name, scale in (('export.png', 2), ('export-dark.png', 4)):
    want = tuple(int(float(n) * scale) for n in svg_size.groups()) if svg_size else None
    png = (work / name).read_bytes() if (work / name).exists() else b''
    png_size = struct.unpack('>II', png[16:24]) if png.startswith(b'\x89PNG\r\n\x1a\n') else None
    # Within a pixel, because the SVG's written size is rounded.
    check(f'{name} is a PNG image at {scale}x the diagram size',
          bool(png_size and want) and all(abs(a - b) <= 1 for a, b in zip(png_size, want)), f'{png_size}, expected {want}')
jpg = (work / 'export.jpg').read_bytes() if (work / 'export.jpg').exists() else b''
check('JPG export is a complete JPG image', jpg.startswith(b'\xff\xd8\xff') and jpg.endswith(b'\xff\xd9') and len(jpg) > 5000, f'{len(jpg)} bytes')

leftovers = [p.name for p in work.rglob('*.novara-tmp')]
check('No half-written temporary files are left', not leftovers, ', '.join(leftovers))
check('Nothing was written into the missing folder', not (work / 'missing-folder').exists())

log = work / f'{APP_NAME}-data' / f'{APP_NAME}.log'
log_text = log.read_text(encoding='utf-8', errors='replace') if log.exists() else ''
check('Log file is kept in the data folder', bool(log_text))
check('Log has the session header and end', 'Novara session started' in log_text and 'Session ended' in log_text)
check('Log records the saved file', 'saved.json' in log_text)
home = os.path.expanduser('~')
check('Log never shows the home folder', home not in log_text and home.replace('\\', '/') not in log_text)
check('Log holds no shape text', 'Order received' not in log_text and 'Pack and ship' not in log_text)
# -----------------------------------------------------------------------------------------------------

print(f'RESULT: {"FAIL" if failures else "PASS"} ({len(failures)} failed)')
sys.exit(1 if failures else 0)
