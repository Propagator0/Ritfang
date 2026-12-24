#!/usr/bin/env python3
"""Draws the Ritfang mark and wordmark as clean vector shapes.

The mark is Hesperus's own: three black triangles around a white one. The word runs
across all of it and is always the opposite of what's behind it. Every time it crosses
an edge, it also changes its typeface, right through the middle of a letter if need be:

    left triangle    the scribe     uncial, as in the old manuscripts
    the white one    the printer    roman, as in a book
    right triangle   the typist     typewriter
    outside          the machine    monospace

    pip install fonttools brotli skia-pathops
    python3 branding/logo.py <folder with the @fontsource packages>

This also draws the app's icon in src-tauri/icons. Its .png files are made from that:

    rsvg-convert -w 128 -h 128 icon.svg -o 128x128.png    (and 32, and 512 for icon.png)

To try other faces, change FACES. The results are plain shapes, so nobody needs the
fonts to see them.
"""

import pathlib, sys
import pathops
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

HERE = pathlib.Path(__file__).parent
FONTS = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else HERE / "node_modules/@fontsource"

# The triangle, in the proportions of the original drawing.
W, H = 1294, 1077
TOP, LEFT, RIGHT = (W / 2, 0), (0, H), (W, H)
MID_LEFT, MID_RIGHT, BOTTOM = (W / 4, H / 2), (W * 3 / 4, H / 2), (W / 2, H)

WORD = "RITFANG"
# Where the word stands, also as in the original: its left end, its capitals' top and
# bottom, and the room for each letter.
START, CAPS, BASE = 247, 699, 874
SLOTS = [186, 84, 158, 146, 182, 194, 166]

# name: (package and file, how much wider to draw it)
FACES = [
    ("uncial-antiqua/files/uncial-antiqua-latin-400-normal", 1.0),
    ("playfair-display/files/playfair-display-latin-700-normal", 1.0),
    ("special-elite/files/special-elite-latin-400-normal", 1.0),
    ("jetbrains-mono/files/jetbrains-mono-latin-700-normal", 1.0),
]


def polygon(*points):
    path = pathops.Path()
    pen = path.getPen()
    pen.moveTo(points[0])
    for p in points[1:]:
        pen.lineTo(p)
    pen.closePath()
    return path


def word(face, slots=SLOTS):
    """The whole word in one face, each letter in the middle of its own slot. So the
    same letter in two faces lies on top of itself, and the edge can cut from one to
    the other."""
    file, stretch = face
    font = TTFont(FONTS / f"{file}.woff2")
    glyphs, names = font.getGlyphSet(), font.getBestCmap()
    whole = pathops.Path()
    x = START
    # Every face gets capitals of the same height, measured on a flat letter.
    flat = pathops.Path()
    glyphs[names[ord("T")]].draw(flat.getPen(glyphSet=glyphs))
    _, low, _, high = flat.bounds
    scale = (BASE - CAPS) / (high - low)
    for letter, slot in zip(WORD, slots):
        shape = pathops.Path()
        glyphs[names[ord(letter)]].draw(shape.getPen(glyphSet=glyphs))
        shape.simplify()
        left, _, right, _ = shape.bounds
        # Wide letters are squeezed a little, never more than they can take.
        wide = min(max((slot * 0.93) / ((right - left) * scale), 0.86), 1.12) * stretch
        if letter == "I":
            wide = min(wide, 1.0)
        sx = scale * wide
        dx = x + slot / 2 - (left + right) / 2 * sx
        moved = pathops.Path()
        shape.draw(TransformPen(moved.getPen(), (sx, 0, 0, -scale, dx, BASE + low * scale)))
        whole = pathops.op(whole, moved, pathops.PathOp.UNION)
        x += slot
    return whole


def both(a, b):
    return pathops.op(a, b, pathops.PathOp.INTERSECTION)


def without(a, b):
    return pathops.op(a, b, pathops.PathOp.DIFFERENCE)


def join(*parts):
    all_of_it = pathops.Path()
    for p in parts:
        all_of_it = pathops.op(all_of_it, p, pathops.PathOp.UNION)
    return all_of_it


top = polygon(TOP, MID_RIGHT, MID_LEFT)
left = polygon(MID_LEFT, BOTTOM, LEFT)
right = polygon(MID_RIGHT, RIGHT, BOTTOM)
middle = polygon(MID_LEFT, MID_RIGHT, BOTTOM)
everywhere = polygon((-500, -500), (W + 900, -500), (W + 900, H + 500), (-500, H + 500))
outside = without(everywhere, polygon(TOP, RIGHT, LEFT))


def logo(faces=FACES):
    scribe, printer, typist, machine = (word(f) for f in faces)
    return join(
        top,
        without(left, scribe),
        both(middle, printer),
        without(right, typist),
        both(outside, machine),
    )


def d(path):
    pen = SVGPathPen(None, ntos=lambda n: f"{n:.1f}".rstrip("0").rstrip("."))
    path.draw(pen)
    return pen.getCommands()


def svg(path, box, extra="", fill="#000"):
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{box}">{extra}'
        f'<path fill="{fill}" d="{d(path)}"/></svg>\n'
    )


if __name__ == "__main__":
    mark = join(top, left, right)
    end = START + sum(SLOTS)
    (HERE / "mark.svg").write_text(svg(mark, f"0 0 {W} {H}"))
    (HERE / "logo.svg").write_text(svg(logo(), f"0 0 {end} {H}"))
    # The app's icon. A panel can be dark, so the mark brings its own paper.
    side = 1700
    x, y = (side - W) / 2, (side - H) / 2 - 90
    paper = f'<rect x="{-x}" y="{-y}" width="{side}" height="{side}" rx="330" fill="#fcfdfd"/>'
    (HERE.parent / "src-tauri/icons/icon.svg").write_text(svg(mark, f"{-x} {-y} {side} {side}", paper))
