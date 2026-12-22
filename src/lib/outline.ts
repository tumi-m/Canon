import { CHARS, SERIF_ADVANCES, SPINE } from "./lettering.metrics";
import { along, INK, WORD_GAP, type Lettering } from "./lettering";
import { MONO_OUTLINES, SERIF_OUTLINES, SPINE_OUTLINES } from "./outline.data";

/**
 * Lettering as outlines, for a picture drawn where there is no browser to
 * set it: the same letters at the same widths, as the d of one svg path.
 *
 * Anybody is kept at the three stops it is set between, and everything between
 * two of them is a straight line, as it is in the font itself. So a title
 * comes out here the shape it is on the page.
 */

type Drawn = "spine" | "serif" | "mono";

const INDEX = new Map([...CHARS].map((c, i) => [c, i]));
const bare = (text: string) => [...text.normalize("NFD").replace(/\p{M}/gu, "")];
const numbers = (from: string | undefined) => (from ? from.split(" ").map(Number) : []);

const mix = (a: number, b: number, by: number) => a + (b - a) * by;

/** One letter: its commands, its numbers in thousandths of an em, and how far on the next one starts. */
function letterAt(char: string, face: Drawn, wdth: number): { ops: string; at: readonly number[]; advance: number } {
  if (face === "mono") {
    const [ops = "", at] = MONO_OUTLINES[char] ?? [];
    return { ops, at: numbers(at), advance: 600 };
  }
  const i = INDEX.get(char) ?? -1;
  if (face === "serif") {
    const [ops = "", at] = SERIF_OUTLINES[char] ?? [];
    return { ops, at: numbers(at), advance: SERIF_ADVANCES[i] ?? 0 };
  }
  const [ops = "", ...stops] = SPINE_OUTLINES[char] ?? [];
  const [from, by] = along(wdth);
  const [a, b] = [numbers(stops[from]), numbers(stops[from + 1])];
  const wide = (stop: number) => SPINE[stop]?.advances[i] ?? 0;
  return {
    ops,
    at: a.map((n, j) => mix(n, b[j] ?? n, by)),
    advance: mix(wide(from), wide(from + 1), by) + (char === " " ? WORD_GAP * 1000 : 0),
  };
}

export type Setting = { face: Drawn; size: number; wdth?: number };

/** How long a line comes out, in whatever `size` is in. */
export const lengthOf = (text: string, { face, size, wdth = 100 }: Setting): number =>
  (bare(text).reduce((sum, c) => sum + letterAt(c, face, wdth).advance, 0) * size) / 1000;

const TAKES: Record<string, number> = { M: 2, L: 2, Q: 4, Z: 0 };

/** One line of lettering, starting at x and sitting on y. */
export function outlineOf(text: string, { face, size, wdth = 100, x, y }: Setting & { x: number; y: number }): string {
  const to = size / 1000;
  const round = (n: number) => Math.round(n * 100) / 100;
  let start = x;
  let d = "";
  for (const char of bare(text)) {
    const { ops, at, advance } = letterAt(char, face, wdth);
    let next = 0;
    for (const op of ops) {
      const count = TAKES[op] ?? 0;
      d += op + at.slice(next, next + count).map((n, i) => round((i % 2 ? y : start) + n * to)).join(" ");
      next += count;
    }
    start += advance * to;
  }
  return d;
}

/**
 * What letter() made, drawn: `top` is the top of its first line, or with
 * `middle` the line its block is centred on, the way it is on a spine.
 */
export function outlinesOf(set: Lettering, { x, ...place }: { x: number } & ({ top: number } | { middle: number })): string {
  // writing neither face has is the reader's own machine's to set, and there is no reader here
  if (set.face === "system") return "";
  const { face, size, leading } = set;
  const { seat } = INK[face];
  const top = "top" in place ? place.top : place.middle + (set.nudge - (set.lines.length * leading) / 2) * size;
  return set.lines
    .map((line, i) =>
      outlineOf(line.text, {
        face,
        size,
        wdth: line.wdth ?? 100,
        x: x - line.hang * size,
        y: top + (leading / 2 + seat + i * leading) * size,
      }),
    )
    .join("");
}
