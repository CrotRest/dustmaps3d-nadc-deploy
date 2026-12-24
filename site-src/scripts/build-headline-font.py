# /// script
# dependencies = ["fonttools", "brotli", "skia-pathops"]
# ///
"""Build the site's own typefaces: Dust Headline, Dust Label, Dust Masthead, Dust Text.

The look follows the lettering on the Nature cover of 10 December 2026: heavy, narrow, tight
grotesque capitals. No free Chinese typeface has that width and weight, so these are made
from free ones (SIL Open Font License 1.1, none with a reserved name in use here):

* Chinese: Noto Sans SC, narrowed. Plain narrowing also thins the vertical strokes, so each
  outline is pushed out sideways again until they carry the weight.
* Latin, digits: Anton for headlines; for labels Oswald, the same design in a lighter weight,
  scaled so the capitals stand as tall as the characters. Greek: Noto Sans.

"Dust Headline" is for titles. "Dust Label" is its lighter, wider and looser companion for
10-18 px: the nav, tags and the read-outs on the star map. Its digits all have one width.

"Dust Masthead" holds six letters, n a t u r e, for the journal's name: heavy flared strokes
without foot serifs, in the manner of the journal's masthead. n, u and r are drawn here, the
rest is DM Serif Text, reworked. It is not the journal's logo, which is not free to use.

"Dust Text" is the Chinese reading face, in two weights that stand up to the headlines. It
treats Noto Serif SC the way the masthead treats a serif: heavy verticals that widen towards
their ends, horizontals thick enough to hold on a dark page, a slightly narrow set.

Only the characters in use are kept. Run it again after changing any Chinese text
(tests/headline-font.test.js says when):

    uv run scripts/build-headline-font.py
"""
import glob
import json
import math
import re
import subprocess
from pathlib import Path

from fontTools.feaLib.builder import addOpenTypeFeaturesFromString
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.svgLib.path import parse_path
from fontTools.ttLib import TTFont
from fontTools.ttLib.removeOverlaps import removeOverlaps
from fontTools.ttLib.tables import ttProgram
from fontTools.ttLib.tables._g_l_y_f import Glyph, GlyphCoordinates

ROOT = Path(__file__).resolve().parent.parent
FONTS = ROOT / "node_modules/@fontsource"
OUT = ROOT / "src/assets/fonts"

CAP = 775  # height of the Latin capitals, 1000/em
# weight: OS/2 class · cjk, latin, greek: source weights · x_scale: narrowing · stem: pushed out
# on each side of a stroke · gap: side room added to every character · track: to every Latin one
FACES = [
    dict(family="Dust Headline", file="dust-headline", strings="headlineStrings", weight=900,
         cjk=900, latin="anton/files/anton-latin-400", greek=700, x_scale=0.66, stem=9, gap=14, track=0),
    dict(family="Dust Label", file="dust-label", strings="labelStrings", weight=600,
         cjk=700, latin="oswald/files/oswald-latin-500", greek=600, x_scale=0.8, stem=4, gap=46, track=22),
]
PUNCT = "–—&()/,.:-+%′“”‘’、，。：（）《》？！"


# stems widen towards both ends instead of standing on serifs
STEM_L = "M44 0 C61 62 70 140 70 250 C70 336 64 392 20 418 L20 436 L184 495 L196 485"
MASTHEAD = {
    "n": STEM_L + "L203 416 C240 468 294 496 354 496 C450 496 508 440 508 340 C508 206 514 92 536 0 L340 0"
         "C362 92 371 184 371 304 C371 388 354 434 306 434 C264 434 232 414 206 386 C206 220 213 92 234 0 Z",
    "u": "M16 438 L16 456 L190 491 L202 480 C198 380 197 262 197 166 C197 90 222 54 274 54 C308 54 340 70 364 98"
         "L364 306 C364 372 358 416 318 436 L318 455 L491 491 L502 480 C499 384 499 270 499 198 C499 116 510 54 534 0"
         "L367 0 C365 22 364 42 364 66 C330 14 282 -14 212 -14 C116 -14 62 40 62 142 L64 330 C64 396 56 422 16 438 Z",
    "r": STEM_L + "L205 396 C232 458 280 496 344 496 C398 496 428 466 428 422 C428 382 400 353 358 353 C322 353 306 372 288 392"
         "C266 414 240 396 206 338 C206 206 214 92 237 0 Z",
}
# DM Serif Text points moved: a heavier crossbar on the t, a shorter tail on the a
MOVED = {"t": {7: (77, 424), 8: (4, 436), 9: (4, 462), 17: (322, 482), 18: (316, 424), 19: (211, 424)}}
# narrowing of the reworked letters, and the space after each letter in "nature"
MAST_X = {"a": 0.93, "t": 0.95, "e": 0.92}
MAST_GAP = {"n": 22, "a": -20, "t": 8, "u": 24, "r": -20, "e": 20}


def masthead():
    base = TTFont(FONTS / "dm-serif-text/files/dm-serif-text-latin-400-normal.woff2")
    names, glyphs, adv = base.getBestCmap(), {".notdef": TTGlyphPen(None).glyph()}, {".notdef": 500}
    for c in "nature":
        if c in MASTHEAD:
            pen = TTGlyphPen(None)
            parse_path(MASTHEAD[c], Cu2QuPen(pen, 0.6, reverse_direction=False))
            g = pen.glyph()
        else:
            src = base["glyf"][names[ord(c)]]
            for i, xy in MOVED.get(c, {}).items():
                src.coordinates[i] = xy
            g = outline(base, names[ord(c)], MAST_X[c], 1, 4)
        g.recalcBounds(None)
        g.coordinates.translate((-g.xMin, 0))
        g.recalcBounds(None)
        glyphs[c], adv[c] = g, g.xMax + MAST_GAP[c]
    save("Dust Masthead", "dust-masthead", 900, glyphs, adv, {ord(c): c for c in "nature"}, {})


def strings(fn):
    js = f"import('./src/i18n/headlines.js').then(m=>console.log(JSON.stringify(m.{fn}())))"
    out = subprocess.run(["node", "--input-type=module", "-e", js], cwd=ROOT, capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


def push_out(points, ends, dx):
    """Move every contour point outwards by dx, horizontally only."""
    out, start = list(points), 0
    for end in ends:
        n, P = end - start + 1, points[start:end + 1]
        for i in range(n):
            p, j, k = P[i], (i - 1) % n, (i + 1) % n
            while P[j] == p and j != i:
                j = (j - 1) % n
            while P[k] == p and k != i:
                k = (k + 1) % n
            a, b = (p[0] - P[j][0], p[1] - P[j][1]), (P[k][0] - p[0], P[k][1] - p[1])
            na, nb = -a[1] / (math.hypot(*a) or 1), -b[1] / (math.hypot(*b) or 1)
            m = na + nb if na * nb < 0 else (na if abs(na) > abs(nb) else nb)
            out[start + i] = (p[0] + dx * m, p[1])
        start = end + 1
    return out


def outline(font, name, sx, sy, dx=0, shift=0):
    coords, ends, flags = font["glyf"][name].getCoordinates(font["glyf"])
    pts = [(x * sx, y * sy) for x, y in coords]
    if dx:
        pts = push_out(pts, ends, dx)
    g = Glyph()
    g.numberOfContours = len(ends)
    if not len(ends):
        return g
    g.endPtsOfContours, g.flags = list(ends), flags
    g.coordinates = GlyphCoordinates([(round(x + shift), round(y)) for x, y in pts])
    g.program = ttProgram.Program()
    g.program.fromBytecode(b"")
    return g


def latin_kerning(font, names, scale):
    """Pair kerning between the kept Latin glyphs, read out of the source font's GPOS."""
    pairs = {}
    if "GPOS" not in font:
        return pairs
    for lookup in font["GPOS"].table.LookupList.Lookup:
        for sub in lookup.SubTable:
            if sub.LookupType == 9:
                sub = sub.ExtSubTable
            if sub.LookupType != 2:
                continue
            for i, first in enumerate(sub.Coverage.glyphs):
                if first not in names:
                    continue
                if sub.Format == 1:
                    found = [(r.SecondGlyph, r.Value1) for r in sub.PairSet[i].PairValueRecord]
                else:
                    row = sub.Class1Record[sub.ClassDef1.classDefs.get(first, 0)].Class2Record
                    found = [(g, row[sub.ClassDef2.classDefs.get(g, 0)].Value1) for g in names]
                for second, value in found:
                    adv = round((getattr(value, "XAdvance", 0) or 0) * scale) if value else 0
                    if adv and second in names:
                        pairs.setdefault((names[first], names[second]), adv)
    return pairs


def build(face):
    text = "".join(strings(face["strings"]))
    chars = {c for c in text + text.upper() + PUNCT if c.isprintable()} | {chr(c) for c in range(0x20, 0x7F)} | {"\u00a0"}

    latin = TTFont(FONTS / f"{face['latin']}-normal.woff2")
    lcmap = latin.getBestCmap()
    s = CAP / latin["glyf"][lcmap[ord("H")]].yMax
    slices = []
    for f in [FONTS / f"noto-sans/files/noto-sans-greek-{face['greek']}-normal.woff2",
              *sorted(glob.glob(str(FONTS / f"noto-sans-sc/files/noto-sans-sc-*-{face['cjk']}-normal.woff2")))]:
        t = TTFont(f)
        slices.append((t, t.getBestCmap()))

    glyphs, adv, cmap, kept, missing = {".notdef": TTGlyphPen(None).glyph()}, {".notdef": 500}, {}, {}, []
    digit = max(latin["hmtx"][lcmap[ord(c)]][0] for c in "0123456789") * s
    for c in sorted(chars):
        u, name = ord(c), f"u{ord(c):04X}"
        if u in lcmap and u < 0x2300:
            g = lcmap[u]
            width = latin["hmtx"][g][0] * s
            room = face["track"]
            if face["track"] and c in "0123456789+−":  # labels: one width, for columns of numbers
                room += digit - width
            glyphs[name] = outline(latin, g, s, s, shift=room / 2)
            if c == "−":  # as wide as the plus, or it reads as a hyphen
                plus, minus = latin["glyf"][lcmap[ord("+")]], glyphs[name]
                minus.recalcBounds(None)
                k = (plus.xMax - plus.xMin) * s / (minus.xMax - minus.xMin)
                mid = (width + room) / 2
                minus.coordinates = GlyphCoordinates([(round(mid + (x - (minus.xMin + minus.xMax) / 2) * k), y) for x, y in minus.coordinates])
            adv[name] = round(width + room)
            kept[g] = name
        else:
            hit = next(((t, m[u]) for t, m in slices if u in m), None)
            if not hit:
                missing.append(c)
                continue
            t, g = hit
            k = 1000 / t["head"].unitsPerEm
            glyphs[name] = outline(t, g, face["x_scale"] * k, k, face["stem"], face["gap"] / 2)
            adv[name] = round(t["hmtx"][g][0] * face["x_scale"] * k) + face["gap"]
        cmap[u] = name
    if missing:
        raise SystemExit(f"no outline for {missing}")
    pairs = {k: v for k, v in latin_kerning(latin, kept, s).items() if not any(chr(int(g[1:], 16)).isdigit() for g in k)}
    save(face["family"], face["file"], face["weight"], glyphs, adv, cmap, pairs)


# weight: OS/2 class · wx: source weight of the vertical strokes (the horizontals always come
# from 900) · sx: narrowing · gap: side room · dy: added above and below each horizontal
# stem: rough width of a vertical · k: how far its ends open, in stems
TEXT = [
    dict(file="dust-text", weight=400, wx=620, sx=0.93, gap=6, dy=7, stem=80, k=0.16),
    dict(file="dust-text-bold", weight=700, wx=900, sx=0.90, gap=10, dy=12, stem=120, k=0.18),
]


def text_characters():
    """Every character above Latin-1 in the site's sources, comments aside."""
    out = {"·"}
    for f in [ROOT / "index.html", *(ROOT / "src").rglob("*.js"), *(ROOT / "src").rglob("*.jsx")]:
        code = re.sub(r"/\*.*?\*/", "", f.read_text(encoding="utf8"), flags=re.S)
        out |= {c for c in re.sub(r"(^|\s)//.*", "", code) if ord(c) > 0xFF}
    return out


def push_apart(contour, dy):
    """push_out() for [(x, y, on)], vertically."""
    turned = push_out([(-y, x) for x, y, _ in contour], [len(contour) - 1], dy)
    return [(y, -x, on) for (x, y), (_, _, on) in zip(turned, contour)]


def winding(p, contour):
    n = 0
    for (x1, y1, _), (x2, y2, _) in zip(contour, contour[1:] + contour[:1]):
        if (y1 <= p[1] < y2 or y2 <= p[1] < y1) and x1 + (p[1] - y1) * (x2 - x1) / (y2 - y1) > p[0]:
            n += 1 if y2 > y1 else -1
    return n


def open_ends(contours, stem, k):
    """Widen the free ends of upright strokes, in curves that start well inside the stroke."""
    out = []
    for c in contours:
        c = [p for i, p in enumerate(c) if p[:2] != c[i - 1][:2]]
        n, moves = len(c), {}
        for i in range(n):
            before, a, b, after = c[i - 1], c[i], c[(i + 1) % n], c[(i + 2) % n]
            if not (before[2] and a[2] and b[2] and after[2]):
                continue
            t, la, lb = (math.dist(p[:2], q[:2]) for p, q in ((a, b), (before, a), (b, after)))
            if not 0.5 * stem < t < 1.7 * stem or max(la, lb) < 1.2 * t:
                continue
            up = (a[1] - before[1]) / la
            # both sides upright, running opposite ways, ink on their right
            if abs(up) < 0.97 or (after[1] - b[1]) / lb * up > -0.94 or (b[0] - a[0]) * up < 0.7 * t:
                continue
            end = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + up * 6)
            if any(winding(end, other) for other in contours):  # it runs into another stroke
                continue
            head = up > 0  # the head opens to the left, as in the masthead's n; the foot both ways
            moves[i] = (-1 if head else 1, t * k * (1.3 if head else 1), la, before)
            moves[(i + 1) % n] = (1 if head else -1, t * k * (0.4 if head else 1), lb, after)
        pts = []
        for i, p in enumerate(c):
            if i not in moves:
                pts.append(p)
                continue
            side, out_by, length, far = moves[i]
            corner = (p[0] + side * out_by, p[1], 1)
            bend = min(length * 0.5, 2.6 * stem) / length
            curve = [tuple(p[j] + (far[j] - p[j]) * bend * f for j in (0, 1)) + (on,) for f, on in ((1, 1), (0.3, 0))]
            if length < 0.9 * stem:
                curve = []
            pts += [*curve, corner] if far is c[i - 1] else [corner, *curve[::-1]]
        out.append(pts)
    return out


def text_face(face, chars, fonts):
    glyphs, adv, cmap = {".notdef": TTGlyphPen(None).glyph()}, {".notdef": 500}, {}
    for c in sorted(chars):
        font, name = next(((f, m[ord(c)]) for f, m in fonts if ord(c) in m), (None, None))
        if not font:
            continue  # the browser finds it elsewhere
        # the weights share their points: x from one, y from another
        wide, tall = (font.getGlyphSet(location={"wght": w})[name] for w in (face["wx"], 900))
        (xs, ends, flags), (ys, _, _) = (g._getGlyphInstance().getCoordinates(font["glyf"]) for g in (wide, tall))
        pts = [(x * face["sx"] + face["gap"] / 2, y, f & 1) for (x, _), (_, y), f in zip(xs, ys, flags)]
        contours = [push_apart(pts[a:b + 1], face["dy"]) for a, b in zip([0, *(e + 1 for e in ends)], ends)]
        if "\u4e00" <= c <= "\u9fff":
            contours = open_ends(contours, face["stem"], face["k"])
        g = Glyph()
        g.numberOfContours = len(contours)
        if contours:
            flat = [p for contour in contours for p in contour]
            g.coordinates = GlyphCoordinates([(round(x), round(y)) for x, y, _ in flat])
            g.flags = bytearray(on for _, _, on in flat)
            g.endPtsOfContours = [sum(map(len, contours[:i + 1])) - 1 for i in range(len(contours))]
            g.program = ttProgram.Program()
            g.program.fromBytecode(b"")
        u = f"u{ord(c):04X}"
        glyphs[u], adv[u], cmap[ord(c)] = g, round(wide.width * face["sx"]) + face["gap"], u
    save("Dust Text", face["file"], face["weight"], glyphs, adv, cmap, {}, merge=True)


def text_faces():
    fonts = []
    for f in sorted(glob.glob(str(ROOT / "node_modules/@fontsource-variable/noto-serif-sc/files/*-wght-normal.woff2"))):
        font = TTFont(f)
        fonts.append((font, font.getBestCmap()))
    for face in TEXT:
        text_face(face, text_characters(), fonts)


def save(family, file, weight, glyphs, adv, cmap, pairs, merge=False):
    fb = FontBuilder(1000, isTTF=True)
    fb.setupGlyphOrder(list(glyphs))
    fb.setupCharacterMap(cmap)
    fb.setupGlyf(glyphs)
    fb.setupHorizontalMetrics({g: (adv[g], glyphs[g].xMin if getattr(glyphs[g], "numberOfContours", 0) else 0) for g in glyphs})
    # the text face keeps Noto Serif SC's line height
    up, down = (1151, 286) if merge else (880, 120)
    fb.setupHorizontalHeader(ascent=up, descent=-down)
    fb.setupNameTable({
        "copyright": "Derived from Noto Sans SC and Noto Serif SC (Copyright 2014-2021 Adobe (http://www.adobe.com/), with Reserved Font Name 'Source'.), "
        "Noto Sans (Copyright 2022 The Noto Project Authors (https://github.com/notofonts/latin-greek-cyrillic)), "
        "DM Serif Text (Copyright 2014-2017 Adobe Systems Incorporated (http://www.adobe.com/), with Reserved Font Name 'Source'. Copyright 2019 Google LLC.), "
        "Anton (Copyright 2020 The Anton Project Authors (https://github.com/googlefonts/AntonFont.git)) "
        "and Oswald (Copyright 2016 The Oswald Project Authors (https://github.com/googlefonts/OswaldFont))",
        "familyName": family,
        "styleName": {900: "Black", 700: "Bold", 600: "SemiBold", 400: "Regular"}[weight],
        "licenseDescription": "This Font Software is licensed under the SIL Open Font License, Version 1.1.",
        "licenseInfoURL": "https://openfontlicense.org",
    })
    fb.setupOS2(sTypoAscender=880, sTypoDescender=-120, sTypoLineGap=0, usWinAscent=max(up, 1000), usWinDescent=max(down, 200), usWeightClass=weight, fsType=0)
    fb.setupPost()
    if pairs:
        body = "\n".join(f"pos {a} {b} {v};" for (a, b), v in sorted(pairs.items()))
        addOpenTypeFeaturesFromString(fb.font, "feature kern {\n" + body + "\n} kern;")
    if merge:
        removeOverlaps(fb.font, ignoreErrors=True)
    fb.font.flavor = "woff2"
    OUT.mkdir(parents=True, exist_ok=True)
    out = OUT / f"{file}.woff2"
    fb.save(out)
    (OUT / f"{file}.chars.json").write_text(json.dumps("".join(sorted(map(chr, cmap))), ensure_ascii=False) + "\n")
    print(f"{family}: {len(cmap)} characters, {len(pairs)} kerning pairs, {out.stat().st_size / 1024:.1f} KB")


for face in FACES:
    build(face)
masthead()
text_faces()
