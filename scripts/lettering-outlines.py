"""Writes src/lib/outline.data.ts: the letters of the lettering faces, as outlines.

    pip install fonttools brotli
    python3 scripts/lettering-outlines.py

The link previews are pictures, and are drawn where there is no browser and
nowhere to load a font from. So the letters come with the code. Run this again
only if a face or its weight changes, after lettering-metrics.mjs, from which
it takes the list of letters.

The faces are under the Open Font License, which allows it and asks that every
copy says so, with whose they are. That is at the top of the file. It is also
the first row of each table, under a name no letter has: the outlines are sent
to browsers too, and the build throws away every comment, this kind included.
"""

import io
import json
import pathlib
import re
import urllib.request

from fontTools.pens.basePen import decomposeQuadraticSegment
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.ttLib import TTFont

ROOT = pathlib.Path(__file__).resolve().parent.parent
METRICS = (ROOT / "src/lib/lettering.metrics.ts").read_text()
CHARS = json.loads(re.search(r"CHARS = (\".*\");", METRICS).group(1))
SERIF_WEIGHT, SERIF_OPSZ = (int(re.search(rf"{name} = (\d+);", METRICS).group(1)) for name in ("SERIF_WEIGHT", "SERIF_OPSZ"))
STOPS = [{"wdth": float(w), "wght": int(g)} for w, g in re.findall(r"wdth: ([\d.]+),\s+wght: (\d+),", METRICS)]

CSS = "https://fonts.googleapis.com/css2?family="


# google sends the variable file only to a browser it knows, and in one piece for each alphabet
BROWSER = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36"}


def fetch(url: str) -> bytes:
    return urllib.request.urlopen(urllib.request.Request(url, headers=BROWSER)).read()


def face(query: str) -> list[TTFont]:
    css = fetch(CSS + query).decode()
    return [TTFont(io.BytesIO(fetch(url))) for alphabet, url in re.findall(r"/\* (\S+) \*/.*?url\((.*?)\)", css, re.S) if alphabet.startswith("latin")]


def outline(pieces: list[TTFont], char: str, at: dict | None) -> tuple[str, list[int]]:
    """One letter as path commands and the numbers that go with them, in thousandths of an em."""
    font = next(piece for piece in pieces if ord(char) in piece.getBestCmap())
    glyphs = font.getGlyphSet(location=at)
    pen = DecomposingRecordingPen(glyphs)
    glyphs[font.getBestCmap()[ord(char)]].draw(pen)
    scale = 1000 / font["head"].unitsPerEm
    ops, numbers = "", []

    def add(op, *points):
        nonlocal ops
        ops += op
        for x, y in points:
            numbers.extend((round(x * scale), round(-y * scale)))

    for op, points in pen.value:
        if op == "moveTo":
            add("M", *points)
        elif op == "lineTo":
            add("L", *points)
        elif op == "qCurveTo":
            if points[-1] is None:
                # a loop with no point on it to begin from: begin halfway between two that are off it
                off = points[:-1]
                start = tuple((a + b) / 2 for a, b in zip(off[-1], off[0]))
                add("M", start)
                points = (*off, start)
            for control, end in decomposeQuadraticSegment(points):
                add("Q", control, end)
        elif op == "closePath":
            add("Z")
        else:
            raise ValueError(f"{char!r}: {op}")
    return ops, numbers


LICENCE = "SIL Open Font License 1.1, https://openfontlicense.org"


def notice(pieces: list[TTFont]) -> list[str]:
    """Whose a face is, in its own words, and what it is under."""
    names = pieces[0]["name"]
    # 0 is the copyright line and 14 where the licence is. one that has moved to another licence is for a person to read
    under = names.getDebugName(14) or "nothing"
    if "sil.org/OFL" not in under and "openfontlicense.org" not in under:
        raise ValueError(f"{names.getDebugName(1)} says it is under {under}")
    return [names.getDebugName(0), LICENCE]


def table(name: str, doc: str, chars: str, masters: list[tuple[list[TTFont], dict | None]]) -> str:
    rows = [f"  licence: {json.dumps(notice(masters[0][0]), ensure_ascii=False)},"]
    for char in chars:
        drawn = [outline(pieces, char, at) for pieces, at in masters]
        if len({ops for ops, _ in drawn}) != 1:
            raise ValueError(f"{char!r} is not the same shape at every width")
        rows.append(f"  {json.dumps(char, ensure_ascii=False)}: {json.dumps([drawn[0][0], *(' '.join(map(str, n)) for _, n in drawn)])},")
    return f"/** {doc} */\nexport const {name}: Readonly<Record<string, readonly string[]>> = {{\n" + "\n".join(rows) + "\n};\n"


anybody = face("Anybody:wdth,wght@50..150,100..900")
newsreader = face("Newsreader:opsz,wght@6..72,200..800")
mono = face("IBM+Plex+Mono:wght@500")

(ROOT / "src/lib/outline.data.ts").write_text(
    "/*!\n * The letters of three typefaces, as outlines:\n"
    + "".join(f" *   {called}: {notice(pieces)[0]}\n" for called, pieces in (("Anybody", anybody), ("Newsreader", newsreader), ("IBM Plex Mono", mono)))
    + f" * Each of them is under the {LICENCE}\n */\n"
    + "/* Generated by scripts/lettering-outlines.py. Path commands, then their numbers, in thousandths of an em. */\n\n"
    + table(
        "SPINE_OUTLINES",
        "Anybody, at the three stops lettering.metrics.ts has widths for.",
        CHARS,
        [(anybody, stop) for stop in STOPS],
    )
    + "\n"
    + table(
        "SERIF_OUTLINES",
        "Newsreader, at the weight and optical size films are lettered in.",
        CHARS,
        [(newsreader, {"wght": SERIF_WEIGHT, "opsz": SERIF_OPSZ})],
    )
    + "\n"
    + table("MONO_OUTLINES", "Plex Mono: only what a ruler and a slip say. Every letter of it is 0.6em wide.", "0123456789hm?/ ", [(mono, None)])
)
