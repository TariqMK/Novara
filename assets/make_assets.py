"""Builds every Novara brand image from the icon masters in assets/icon/.

Writes:
  assets/icon/novara.png, novara.ico, novara.icns   icon in every desktop format
  src-tauri/icons/                                   the icons the Tauri build uses
  assets/banner.png                                  README banner, 1280 x 320 px at 2x
  assets/social-card.png                             GitHub social preview, 1280 x 640 px
  assets/brand-board.png                             brand board, 1600 x 1250 px at 2x (layout in brand_board.py)
  docs/icon.svg, apple-touch-icon.png, social-card.png   copies for the GitHub Pages site

Name, tagline and colours come from assets/brand.json, which copies the tokens in src/styles.css.
Regenerate after changing either. Sizes of 32 px and under use novara-small.svg, so the icon stays clear in a taskbar.
Text uses the system UI font, the same font the app uses (San Francisco on macOS, Segoe UI on Windows).

Run from the repo root, with a Python that has PySide6:
  .venv/bin/python assets/make_assets.py
Add --guides <file.png> to also write a social card copy with its safe area drawn on.
"""

import json
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import brand_board  # noqa: E402

from PySide6.QtCore import QBuffer, QByteArray, QIODevice, QPointF, QRectF, Qt
from PySide6.QtGui import QColor, QFont, QFontDatabase, QFontMetricsF, QGuiApplication, QImage, QPainter, QPen
from PySide6.QtSvg import QSvgRenderer

ROOT = Path(__file__).resolve().parent.parent
BRAND_FILE = ROOT / "assets" / "brand.json"
BRAND = json.loads(BRAND_FILE.read_text(encoding="utf-8"))
DARK = BRAND["themes"]["dark"]
NAME = BRAND["name"]
TAGLINE = BRAND["tagline"]
BG = DARK["bg"]  # Darkest background
BORDER = DARK["border"]
TEXT = DARK["text"]
TEXT_SECONDARY = DARK["text_secondary"]

ICON_DIR = ROOT / "assets" / "icon"
TAURI_DIR = ROOT / "src-tauri" / "icons"
SMALL_MAX = 32

MASTER = QSvgRenderer(QByteArray((ICON_DIR / "novara.svg").read_bytes()))
SMALL = QSvgRenderer(QByteArray((ICON_DIR / "novara-small.svg").read_bytes()))


def ui_font(pixel_size: float, weight: QFont.Weight) -> QFont:
    font = QFontDatabase.systemFont(QFontDatabase.SystemFont.GeneralFont)
    font.setPixelSize(round(pixel_size))
    font.setWeight(weight)
    return font


def draw_icon(painter: QPainter, rect: QRectF) -> None:
    (SMALL if rect.width() <= SMALL_MAX else MASTER).render(painter, rect)


def icon_image(size: int) -> QImage:
    image = QImage(size, size, QImage.Format.Format_ARGB32_Premultiplied)
    image.fill(Qt.GlobalColor.transparent)
    painter = QPainter(image)
    painter.setRenderHint(QPainter.RenderHint.Antialiasing)
    draw_icon(painter, QRectF(0, 0, size, size))
    painter.end()
    return image


def png_bytes(image: QImage) -> bytes:
    data = QByteArray()
    buffer = QBuffer(data)
    buffer.open(QIODevice.OpenModeFlag.WriteOnly)
    image.save(buffer, "PNG")
    return bytes(data)


def make_ico(sizes: list[int]) -> bytes:
    """Windows .ico with PNG-encoded images."""
    pngs = [png_bytes(icon_image(s)) for s in sizes]
    header = struct.pack("<HHH", 0, 1, len(sizes))
    offset = 6 + 16 * len(sizes)
    entries = b""
    for size, png in zip(sizes, pngs):
        side = 0 if size >= 256 else size
        entries += struct.pack("<BBBBHHII", side, side, 0, 0, 1, 32, len(png), offset)
        offset += len(png)
    return header + entries + b"".join(pngs)


def straight_rgba(size: int) -> bytes:
    image = icon_image(size).convertToFormat(QImage.Format.Format_RGBA8888)  # Keep it alive while reading.
    data = bytes(image.constBits())
    if len(data) != size * size * 4:
        sys.exit(f"Unexpected pixel data for the {size} px icon")
    return data


def pack_rgb(rgba: bytes) -> bytes:
    """is32/il32 colour data: each channel as literal runs of up to 128 bytes."""
    out = bytearray()
    for channel in range(3):
        values = rgba[channel::4]
        for i in range(0, len(values), 128):
            run = values[i : i + 128]
            out.append(len(run) - 1)
            out += run
    return bytes(out)


def icns_chunk(kind: str, data: bytes) -> bytes:
    return kind.encode("ascii") + struct.pack(">I", len(data) + 8) + data


def make_icns() -> bytes:
    """macOS .icns: 16 and 32 px as RGB plus mask (macOS misreads PNG at those sizes), the rest as PNG."""
    chunks = []
    for rgb, mask, size in (("is32", "s8mk", 16), ("il32", "l8mk", 32)):
        rgba = straight_rgba(size)
        chunks += [icns_chunk(rgb, pack_rgb(rgba)), icns_chunk(mask, rgba[3::4])]
    for kind, size in (
        ("ic07", 128), ("ic08", 256), ("ic09", 512), ("ic10", 1024),
        ("ic11", 32), ("ic12", 64), ("ic13", 256), ("ic14", 512),
    ):
        chunks.append(icns_chunk(kind, png_bytes(icon_image(size))))
    body = b"".join(chunks)
    return b"icns" + struct.pack(">I", len(body) + 8) + body


def make_banner() -> QImage:
    """1280 x 320 px at 2x: rounded dark panel, icon on the left, name and tagline to its right."""
    width, height, scale = 1280, 320, 2
    image = QImage(width * scale, height * scale, QImage.Format.Format_ARGB32_Premultiplied)
    image.fill(Qt.GlobalColor.transparent)
    painter = QPainter(image)
    painter.setRenderHint(QPainter.RenderHint.Antialiasing)
    painter.setRenderHint(QPainter.RenderHint.TextAntialiasing)
    painter.scale(scale, scale)

    painter.setPen(QPen(QColor(BORDER), 1))
    painter.setBrush(QColor(BG))
    painter.drawRoundedRect(QRectF(0.5, 0.5, width - 1, height - 1), 24, 24)

    icon_size, gap = 176, 40
    name_font = ui_font(96, QFont.Weight.DemiBold)
    tag_font = ui_font(24, QFont.Weight.Normal)
    name_m, tag_m = QFontMetricsF(name_font), QFontMetricsF(tag_font)
    text_width = max(name_m.horizontalAdvance(NAME), tag_m.horizontalAdvance(TAGLINE))
    left = (width - (icon_size + gap + text_width)) / 2

    draw_icon(painter, QRectF(left, (height - icon_size) / 2, icon_size, icon_size))

    # Centre the text block (name cap height, gap, tagline cap height) on the icon.
    line_gap = 30
    block = name_m.capHeight() + line_gap + tag_m.capHeight()
    name_base = (height - block) / 2 + name_m.capHeight()
    tag_base = name_base + line_gap + tag_m.capHeight()
    text_left = left + icon_size + gap
    painter.setFont(name_font)
    painter.setPen(QColor(TEXT))
    painter.drawText(QPointF(text_left - name_m.leftBearing(NAME[0]), name_base), NAME)
    painter.setFont(tag_font)
    painter.setPen(QColor(TEXT_SECONDARY))
    painter.drawText(QPointF(text_left, tag_base), TAGLINE)
    painter.end()
    return image


# GitHub social card: fixed repo-card layout, everything at least 80 px inside each edge.
CARD_W, CARD_H, CARD_SAFE = 1280, 640, 80
CARD_ICON, CARD_ICON_TOP, CARD_ICON_GAP = 168, 150, 40
CARD_NAME_PX, CARD_NAME_SPACING = 112, 98
CARD_TAG_PX, CARD_TAG_BASE = 34, 420
CARD_SUB_PX, CARD_SUB_BASE = 24, 476
SUBLINE = "Windows · macOS · Linux"


def fit(base: QFont, text: str, max_width: float) -> QFont:
    """Shrinks the font 2 px at a time until the text fits max_width."""
    result = QFont(base)
    while QFontMetricsF(result).horizontalAdvance(text) > max_width - 8 and result.pixelSize() > 12:
        result.setPixelSize(result.pixelSize() - 2)
    if result.pixelSize() < base.pixelSize():
        print(f'Warning: "{text}" shrank to {result.pixelSize()} px to fit. A shorter text looks better.')
    return result


def make_social_card() -> QImage:
    image = QImage(CARD_W, CARD_H, QImage.Format.Format_ARGB32)
    image.fill(QColor(BG))  # Full bleed: GitHub crops and rounds the card itself.
    painter = QPainter(image)
    painter.setRenderHint(QPainter.RenderHint.Antialiasing)
    painter.setRenderHint(QPainter.RenderHint.TextAntialiasing)
    safe_width = CARD_W - 2 * CARD_SAFE

    name_font = ui_font(CARD_NAME_PX, QFont.Weight.DemiBold)
    name_font.setLetterSpacing(QFont.SpacingType.PercentageSpacing, CARD_NAME_SPACING)
    icon_part = CARD_ICON + CARD_ICON_GAP
    name_font = fit(name_font, NAME, safe_width - icon_part)
    name_m = QFontMetricsF(name_font)
    left = (CARD_W - (icon_part + name_m.horizontalAdvance(NAME))) / 2
    draw_icon(painter, QRectF(left, CARD_ICON_TOP, CARD_ICON, CARD_ICON))
    baseline = CARD_ICON_TOP + CARD_ICON / 2 + name_m.capHeight() / 2
    painter.setFont(name_font)
    painter.setPen(QColor(TEXT))
    painter.drawText(QPointF(left + icon_part - name_font.pixelSize() * 0.035, baseline), NAME)

    for text, px, colour, y in ((TAGLINE, CARD_TAG_PX, TEXT_SECONDARY, CARD_TAG_BASE), (SUBLINE, CARD_SUB_PX, TEXT_SECONDARY, CARD_SUB_BASE)):
        font = fit(ui_font(px, QFont.Weight.Normal), text, safe_width)
        painter.setFont(font)
        painter.setPen(QColor(colour))
        painter.drawText(QPointF((CARD_W - QFontMetricsF(font).horizontalAdvance(text)) / 2, y), text)
    painter.end()
    return image


def check_safe_area(image: QImage) -> bool:
    """True when everything drawn sits inside the 80 px safe area."""
    bg = QColor(BG).rgb()
    xs, ys = [], []
    for y in range(image.height()):
        for x in range(image.width()):
            if image.pixel(x, y) != bg:
                xs.append(x)
                ys.append(y)
    if not xs:
        print("Social card is empty")
        return False
    x0, y0, x1, y1 = min(xs), min(ys), max(xs), max(ys)
    ok = x0 >= CARD_SAFE and y0 >= CARD_SAFE and x1 <= CARD_W - CARD_SAFE and y1 <= CARD_H - CARD_SAFE
    print(f"Social card content: x {x0}-{x1}, y {y0}-{y1}. Safe area check {'passed' if ok else 'FAILED'}")
    return ok


def touch_icon() -> QImage:
    """180 x 180 px on the light background: iOS shows transparent corners as black."""
    image = QImage(180, 180, QImage.Format.Format_ARGB32)
    image.fill(QColor(BRAND["themes"]["light"]["bg"]))
    painter = QPainter(image)
    painter.setRenderHint(QPainter.RenderHint.Antialiasing)
    draw_icon(painter, QRectF(0, 0, 180, 180))
    painter.end()
    return image


def write(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    print(f"Wrote {path.relative_to(ROOT)} ({len(data) // 1024} KB)")


def main() -> int:
    app = QGuiApplication(sys.argv[:1])  # noqa: F841 - Qt needs an application object for fonts.
    if not (MASTER.isValid() and SMALL.isValid()):
        sys.exit("Cannot read the icon masters in assets/icon/")
    print(f"UI font: {QFontDatabase.systemFont(QFontDatabase.SystemFont.GeneralFont).family()}")

    ico = make_ico([16, 20, 24, 32, 40, 48, 64, 128, 256])
    icns = make_icns()
    write(ICON_DIR / "novara.png", png_bytes(icon_image(1024)))
    write(ICON_DIR / "novara.ico", ico)
    write(ICON_DIR / "novara.icns", icns)
    write(TAURI_DIR / "32x32.png", png_bytes(icon_image(32)))
    write(TAURI_DIR / "128x128.png", png_bytes(icon_image(128)))
    write(TAURI_DIR / "128x128@2x.png", png_bytes(icon_image(256)))
    write(TAURI_DIR / "icon.png", png_bytes(icon_image(512)))
    write(TAURI_DIR / "icon.ico", ico)
    write(TAURI_DIR / "icon.icns", icns)
    write(ROOT / "assets" / "banner.png", png_bytes(make_banner()))
    card = make_social_card()
    write(ROOT / "assets" / "social-card.png", png_bytes(card))
    if len(sys.argv) > 2 and sys.argv[1] == "--guides":
        guides = card.copy()
        painter = QPainter(guides)
        painter.setPen(QPen(QColor("#d1242f"), 2))
        painter.drawRect(CARD_SAFE, CARD_SAFE, CARD_W - 2 * CARD_SAFE, CARD_H - 2 * CARD_SAFE)
        painter.end()
        guides.save(sys.argv[2])
        print(f"Wrote {sys.argv[2]} (safe area drawn in red)")
    ok = check_safe_area(card)
    board = brand_board.Board(BRAND, BRAND_FILE.parent).render()
    write(ROOT / "assets" / "brand-board.png", png_bytes(board))
    # GitHub Pages serves only docs/, so the site gets its own copies.
    docs = ROOT / "docs"
    write(docs / "icon.svg", (ICON_DIR / "novara.svg").read_bytes())
    write(docs / "social-card.png", png_bytes(card))
    write(docs / "apple-touch-icon.png", png_bytes(touch_icon()))
    for key, theme in BRAND["themes"].items():
        for token in ("text", "text_secondary"):
            ratio = brand_board.contrast(QColor(theme[token]), QColor(theme["bg"]))
            if ratio < 4.5:
                print(f"Warning: {key} {token} {theme[token]} is {ratio:.1f}:1 on {theme['bg']}, below 4.5:1")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
