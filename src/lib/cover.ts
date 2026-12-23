import { motifFor, type Motif } from "./figure";
import { depthOf, isCovered, letter, linesIn, typeset, type Lettering } from "./lettering";
import type { Drawn } from "./spine";

/*
 * How the front of a piece is laid out, wherever it is printed: as markup on
 * the page (Cover.tsx) and as ink on a case in the room (room/textures.ts).
 *
 * Everything is measured in hundredths of its width, down from the top: the
 * title, the picture, the band, and how long it is at the foot.
 */
const SLEEVE = { side: 7, title: 11, foot: 10.5 };
/** A film has a gilt frame to stay inside of. */
const FRAMED = { side: 10, title: 15, foot: 15 };
/** clear of the why, over it and under it */
export const ROUND = 8.6;
/** and how far apart its lines are */
export const WHY_LEADING = 1.04;

/** The sizes a why is set in, and how much of one the largest that may be used on it will take. */
const WHYS = [12.4, 11.2, 10.2, 9.4, 8.8, 8.2, 7.6, 7, 6.6] as const;
const loudest = (why: string) =>
  why.length <= 40 ? 12.4 : why.length <= 66 ? 10.2 : why.length <= 100 ? 8.8 : why.length <= 145 ? 7.6 : 6.6;

/** A title of more than this many letters is read, not looked at, and leaves the loudest voice to the why. */
const SHORT = 24;

export type Dress = {
  /** the line everything on the front hangs on, and what is left between two of them */
  readonly side: number;
  readonly inside: number;
  readonly foot: number;
  readonly title: {
    readonly said: string;
    /** null when it will not fit as lettering: it is set as text then, and wraps */
    readonly set: Lettering | null;
    readonly size: number;
    /** what each line takes, one with another: they are not all of a size, and the picture starts where so many of these end */
    readonly leading: number;
    readonly rise: number;
  };
  /** the size of the why */
  readonly why: number;
  /** what the picture may not be less than, and about how much it gets */
  readonly least: number;
  readonly field: number;
  readonly motif: Motif;
};

export function dress(piece: Drawn, { high, photo }: { high: number; photo: boolean }): Dress {
  const { entry, minutes, film, seed } = piece;
  const { work, why } = entry;
  const said = typeset(work.title);
  const square = high < 112;
  const { side, title: over, foot } = film ? FRAMED : SLEEVE;
  const inside = 100 - 2 * side;

  // a square sleeve has a fifth less of everything, the why included
  const top = loudest(why) * (square ? 0.84 : 1);
  const deep = (size: number) => linesIn(why, inside / size, "serif") * size * WHY_LEADING + ROUND;
  // most of a frame of film, when there is one
  const least = photo ? (square ? 36 : 44) : film ? 24 : 18;

  // a cover never cuts its own title: if it will not fit as lettering it is set as text, and wraps
  const set = isCovered(said)
    ? letter(said, {
        face: film ? "serif" : "spine",
        length: inside,
        // with no photograph the title is the picture, and has what the band and a small figure leave
        depth: photo ? (square ? 17 : 22) : high - foot - deep(top) - over - least,
        lines: photo ? 3 : 4,
        max: photo ? (said.length > SHORT ? 9.6 : 12) : said.length > SHORT ? (film ? 13 : top * 0.98) : film ? 44 : 34,
        min: 4.4,
      })
    : null;
  const whole = set && !set.cut && set.lines.map((l) => l.text).join(" ") === said.replace(/\s+/g, " ").trim() ? set : null;
  const smaller = said.length <= 60 ? 6.4 : said.length <= 120 ? 5.2 : 4.4;
  const title = over + (whole ? depthOf(whole) * whole.size : linesIn(said, inside / smaller, "spine") * smaller * 1.02);

  // the picture is not cut down for a long why: the why comes down a size
  const room = high - foot - title - least;
  const size = WHYS.map((s) => (square ? s * 0.84 : s)).find((s) => s <= top + 0.01 && deep(s) <= room) ?? Math.min(top, 6.6);

  return {
    side,
    inside,
    foot,
    title: { said, set: whole, size: whole?.size ?? smaller, leading: whole ? (depthOf(whole) + whole.rise) / whole.lines.length : 1.02, rise: whole?.rise ?? 0.08 },
    why: size,
    least,
    field: Math.max(least, Math.round(high - foot - title - deep(size))),
    motif: motifFor({ kind: work.kind, seed, minutes }),
  };
}

/** A why, broken into as few lines as it takes and those as even as they go: what text-wrap: balance does. */
export function balanced(text: string, length: (line: string) => number, width: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const broken = (most: number) => {
    const lines: string[] = [];
    for (const word of words) {
      const last = lines.at(-1);
      if (last !== undefined && length(`${last} ${word}`) <= most) lines[lines.length - 1] = `${last} ${word}`;
      else lines.push(word);
    }
    return lines;
  };
  const fewest = broken(width);
  let [low, high] = [width / 2, width];
  for (let i = 0; i < 9; i++) {
    const mid = (low + high) / 2;
    if (broken(mid).length > fewest.length) low = mid;
    else high = mid;
  }
  const even = broken(high);
  return even.length === fewest.length ? even : fewest;
}
