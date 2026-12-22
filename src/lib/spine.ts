import type { Entry, Kind, Weight } from "./schema";
import { toMinutes } from "./runtime";
import { widthOf } from "./lettering";
import { canonicalUrl } from "./links";

/**
 * The shelf, as arithmetic.
 *
 * A canon is drawn to scale: a piece is as thick as it is long, and the ruler
 * under it says so. Everything about where a spine stands, how thick it is
 * and what it is bound in is decided here, once, so the wall, the list, the
 * front page and the link preview cannot disagree about it.
 *
 * Lengths are in shelf units. A full shelf is MEASURE units long whatever the
 * window, so the same drawing serves every width: the css says how many
 * pixels a unit is.
 */
export const MEASURE = 1328;
/** How tall a piece of the ordinary height stands. */
export const TALL = 360;
/** A piece nobody has timed is drawn this thick, and marked as not measured. */
export const NOMINAL = 30;
/** How far a piece comes up when it is taken off the shelf; one too thin to letter, half as far. The css does the same. */
export const LIFT = 34;
const liftOf = (thick: number) => (thick < SLIVER ? LIFT / 2 : LIFT);
/** The least a title can be lettered at, on a shelf that may be drawn at six tenths of its size. */
export const LEAST = 15;

/** What a spine is bound in. The css turns each into a cloth and an ink. */
export type Cloth = "red" | "film" | "record" | "essay" | "plain" | "wrap";

export type Drawn<E extends Entry = Entry> = {
  readonly entry: E;
  readonly id: string;
  /** as long as it is said to be; null when nobody has said */
  readonly minutes: number | null;
  readonly weight: Weight;
  readonly cloth: Cloth;
  /** one of three close shades, so two reds side by side are two books */
  readonly shade: 0 | 1 | 2;
  /** films are lettered in gilt serif between rules, in either cloth */
  readonly film: boolean;
  /** of TALL */
  readonly height: number;
  /** a stable number for anything else about it that ought to vary */
  readonly seed: number;
};

/** The same number for the same piece, for ever: fnv-1a. */
export function seedOf(id: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 0x01000193) >>> 0;
  return hash;
}

const CLOTH: Record<Kind, Cloth> = {
  film: "film",
  music: "record",
  article: "essay",
  youtube: "plain",
  tv: "plain",
  other: "plain",
};

/** How tall each kind of thing stands, before it varies. A record is a square sleeve, so it is short. */
const STANDS: Record<Kind, number> = { film: 0.98, tv: 1, youtube: 0.95, article: 0.9, other: 0.93, music: 0.8 };
const VARIES = 0.06;

/** Where a piece is, however its link was shared: what it is told apart by, on this shelf or anybody else's. */
function addressOf({ id, url }: Entry["work"]): string {
  try {
    return canonicalUrl(url);
  } catch {
    return id;
  }
}

export function draw<E extends Entry>(entry: E): Drawn<E> {
  const { id, kind, runtime } = entry.work;
  const seed = seedOf(addressOf(entry.work));
  const minutes = toMinutes(runtime) || null;
  return {
    entry,
    id,
    minutes,
    weight: entry.weight,
    // red is only ever "changed me", and that comes before what it is bound in
    cloth: minutes === null ? "wrap" : entry.weight === 3 ? "red" : CLOTH[kind],
    shade: (seed % 3) as 0 | 1 | 2,
    film: kind === "film" && minutes !== null,
    height: STANDS[kind] * (1 - VARIES + ((seed >>> 8) % 1000) / 1000 * 2 * VARIES),
    seed,
  };
}

/** The minutes a piece takes up on the shelf, timed or not. */
export const spanOf = (piece: Pick<Drawn, "minutes">): number => piece.minutes ?? NOMINAL;

/* ---------- scale ---------- */

/** Units to the minute. A few honest scales, so two canons of a size are drawn alike. */
const SCALES = [12, 8, 5, 3.4, 2.4, 1.7, 1.2, 0.8, 0.5, 0.35, 0.25] as const;
/** the same for a shelf lying on its side on a phone, where the pile may be as long as it likes but not longer */
const PILES = [6, 4, 2.6, 1.8, 1.2, 0.9, 0.6, 0.4, 0.25] as const;
const PILE = 1000;

/** The rows a shelf of so many pieces may run to before it is drawn smaller instead. */
const rowsFor = (pieces: number) => Math.max(1, Math.ceil(pieces / 9));

/** Break a shelf into rows in the order it is kept in, never through a piece. */
function wrap<P extends Pick<Drawn, "minutes">>(pieces: readonly P[], scale: number, measure: number): P[][] {
  const rows: P[][] = [];
  let used = Infinity;
  for (const piece of pieces) {
    const thick = spanOf(piece) * scale;
    if (used + thick > measure + 0.01) {
      rows.push([]);
      used = 0;
    }
    rows.at(-1)?.push(piece);
    used += thick;
  }
  return rows;
}

/**
 * One scale for a whole canon: the largest that keeps its longest shelf in a
 * sensible number of rows. A first six-minute video is a book, not a hair;
 * and somebody's sixty-hour series still goes on a shelf in one piece, with
 * everything beside it as thin as it honestly is.
 */
export function scaleFor(shelves: readonly (readonly Entry[])[], measure = MEASURE): number {
  const drawn = shelves.map((shelf) => shelf.map((e) => ({ minutes: toMinutes(e.work.runtime) || null })));
  const longest = Math.max(1, ...drawn.flat().map(spanOf));
  const fits = SCALES.find(
    (scale) =>
      longest * scale <= measure && drawn.every((shelf) => wrap(shelf, scale, measure).length <= rowsFor(shelf.length)),
  );
  return fits ?? Math.min(SCALES[SCALES.length - 1] ?? 0.25, measure / longest);
}

/** The scales under one, down to where something that had room for its title would lose it. */
export function smallerThan(scale: number, entries: readonly Entry[]): readonly number[] {
  const shortest = Math.min(...entries.map((e) => toMinutes(e.work.runtime) || NOMINAL).filter((minutes) => minutes * scale >= SLIVER));
  return SCALES.filter((next) => next < scale && next * shortest >= SLIVER);
}

/** And one for the same canon as a pile. */
export function pileScaleFor(shelves: readonly (readonly Entry[])[]): number {
  const longest = Math.max(1, ...shelves.map((shelf) => shelf.reduce((sum, e) => sum + (toMinutes(e.work.runtime) || NOMINAL), 0)));
  const room = PILE * Math.max(1, Math.max(...shelves.map((shelf) => shelf.length)) / 12);
  return PILES.find((scale) => longest * scale <= room) ?? room / longest;
}

/** And for the list, where every piece lies in a row of its own: the thickest may be a brick, not a wall. */
const BRICK = 330;
export function listScaleFor(entries: readonly Entry[]): number {
  const longest = Math.max(1, ...entries.map((e) => toMinutes(e.work.runtime) || NOMINAL));
  return PILES.find((scale) => longest * scale <= BRICK) ?? BRICK / longest;
}

/* ---------- the ruler ---------- */

export type Tick = {
  /** units from the start of its row */
  readonly x: number;
  readonly label: string;
};

const STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1200, 3000, 6000] as const;
/** ticks closer than this run into each other's labels */
const APART = 76;

const tickLabel = (minutes: number) => {
  if (minutes === 0) return "0h";
  if (minutes < 60) return `${minutes}m`;
  return minutes % 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}` : `${minutes / 60}h`;
};

/* ---------- laying it out ---------- */

export type Placed<E extends Entry = Entry> = Drawn<E> & {
  /** units from the start of its row, and how thick it is */
  readonly x: number;
  readonly thick: number;
  /** units from the board to its top: its own height, or a little more to hold its title clear of what is beside it */
  readonly tall: number;
  readonly row: number;
  /** what it adds to the hit area each side, for a piece too thin to hit */
  readonly reach: readonly [left: number, right: number];
  /** too thin to letter: its title stands on the wall above it. null when there is no room for one */
  readonly label: Label | null;
  /** and so its spine carries nothing */
  readonly sliver: boolean;
  /** minutes gone by when it starts, for the ruler; a piece nobody timed adds none */
  readonly from: number;
};

export type Label = {
  /** units up from the board, to the foot of the lettering */
  readonly at: number;
  /** units it stands to the right of the middle of its piece, so as not to hang off the end of the shelf */
  readonly aside: number;
  /** units it may run to before it is cut */
  readonly long: number;
};

export type Row = {
  /** units it takes up, along the board */
  readonly long: number;
  /** units from the board to the top of the tallest thing on it */
  readonly high: number;
  /** units from the top of the shelf to this row's board, not counting the boards above it */
  readonly down: number;
  /** how much of that is only there for titles to stand in: where they are too small to read, it closes up */
  readonly titles: number;
  readonly ticks: readonly Tick[];
};

export type Shelving<E extends Entry = Entry> = {
  readonly scale: number;
  readonly measure: number;
  readonly pieces: readonly Placed<E>[];
  readonly rows: readonly Row[];
  /** minutes, of the pieces that have been timed */
  readonly total: number;
  /** how many have not */
  readonly untimed: number;
};

/** A spine thinner than this has no room for a line of type: LEAST, and a margin either side. */
export const SLIVER = 20.5;
/**
 * A title standing above one. They are all of a size and a width, so that they
 * read as one thing said about several pieces: `size` and `wdth` are what the
 * css sets. `half` is the room one needs either side of its middle, `ink` how
 * far its letters go, `gap` how far over the piece it stands.
 */
export const LABEL = { size: 14, wdth: 66, half: 8, ink: 6, gap: 8, most: 204 } as const;
/** a finger */
const HIT = 26;

export function layOut<E extends Entry>(
  entries: readonly E[],
  {
    scale,
    measure = MEASURE,
    high: atLeast = 0,
    bare: atLeastBare = 0,
  }: {
    scale: number;
    measure?: number;
    /** units over the first row at least, so that it lines up with a shelf beside it */
    high?: number;
    /** and with no titles standing over anything */
    bare?: number;
  },
): Shelving<E> {
  const pieces: Placed<E>[] = [];
  const rows: Row[] = [];
  let from = 0;
  let down = 0;
  let titles = 0;

  const step = STEPS.find((s) => s * scale >= APART) ?? STEPS[STEPS.length - 1] ?? 60;
  let tick = 0;

  for (const [row, stood] of wrap(entries.map(draw), scale, measure).entries()) {
    let x = 0;
    /** where the last label ends, so the next cannot start on top of it */
    let clear = -Infinity;
    const ticks: Tick[] = [];
    const placed = stood.map((piece, i): Placed<E> => {
      const thick = spanOf(piece) * scale;
      const before = stood[i - 1];
      const after = stood[i + 1];
      // half of a neighbour is the most that may be borrowed from it, less a little so its middle stays its own
      const borrow = (from: typeof before) =>
        Math.max(0, Math.min((HIT - thick) / 2, from ? (spanOf(from) * scale) / 2 - 2 : HIT / 2));

      const sliver = thick < SLIVER;
      let tall = piece.height * TALL;
      let label: Label | null = null;
      const aside = Math.max(0, LABEL.ink - x - thick / 2);
      const middle = x + thick / 2 + aside;
      if (sliver && middle - LABEL.half >= clear) {
        // where the title is wider than what it stands on, the piece is a tall one: taller than its neighbours, out or not
        if (thick / 2 < LABEL.ink + aside) for (const n of [before, after]) if (n) tall = Math.max(tall, n.height * TALL + liftOf(spanOf(n) * scale));
        const long = Math.min(LABEL.most, widthOf(piece.entry.work.title, LABEL.wdth) * LABEL.size * 1.04 + 4);
        label = { at: tall + LABEL.gap, aside, long };
        clear = middle + LABEL.half;
      }

      const at = { ...piece, x, thick, tall, row, reach: [borrow(before), borrow(after)] as const, sliver, label, from };
      // time only passes on the ruler under pieces that have been timed
      if (piece.minutes !== null) {
        for (; tick < from + piece.minutes; tick += step) ticks.push({ x: x + (tick - from) * scale, label: tickLabel(tick) });
        from += piece.minutes;
      }
      x += thick;
      return at;
    });
    const high = Math.max(
      row === 0 ? atLeast : 0,
      ...placed.map((p) => (p.label ? p.label.at + p.label.long : p.tall) + liftOf(p.thick)),
    );
    const bare = Math.max(row === 0 ? atLeastBare : 0, ...placed.map((p) => p.tall + liftOf(p.thick)));
    down += high;
    titles += high - bare;
    pieces.push(...placed);
    rows.push({ long: x, high, down, titles, ticks });
  }

  return {
    scale,
    measure,
    pieces,
    rows,
    total: from,
    untimed: pieces.filter((p) => p.minutes === null).length,
  };
}

export type Hour = {
  /** minutes into the piece */
  readonly at: number;
  readonly label: string;
  /** which side of its line there is room to write it on, without leaving the piece. null when neither */
  readonly side: "under" | "over" | null;
};

/** The hours that fall inside one piece, for a ruler that runs beside a pile. */
export function hoursIn(piece: Pick<Placed, "minutes" | "from">, scale: number): readonly Hour[] {
  if (piece.minutes === null) return [];
  // on a pile so long that the widest step is still too close, as many of those as it takes: never one an hour
  const most = STEPS[STEPS.length - 1] ?? 60;
  const step = STEPS.find((s) => s * scale >= 46) ?? Math.ceil(46 / (most * scale)) * most;
  const out: Hour[] = [];
  for (let t = Math.ceil(piece.from / step) * step; t < piece.from + piece.minutes; t += step) {
    const at = t - piece.from;
    const side = (piece.minutes - at) * scale >= 16 ? "under" : at * scale >= 16 ? "over" : null;
    out.push({ at, label: tickLabel(t), side });
  }
  return out;
}

const LENGTHS = [
  [10, "ten minutes"],
  [30, "half an hour"],
  [60, "an hour"],
  [120, "two hours"],
  [300, "five hours"],
  [600, "ten hours"],
  [1440, "a whole day"],
] as const;

/** One length to judge the rest by, like the bar in the corner of a map: for pieces with too much between them to share a ruler. */
export function yardstick(scale: number): { minutes: number; said: string } {
  const [minutes, said] = LENGTHS.find(([minutes]) => minutes * scale >= 40) ?? LENGTHS[LENGTHS.length - 1] ?? [60, "an hour"];
  return { minutes, said };
}

/* ---------- which one is out, and what it all comes to ---------- */

/** The piece that is off the shelf when nobody has asked for another: the one its owner marked, or the first. */
export const atRest = <E extends Entry>(entries: readonly E[]): E | undefined =>
  entries.find((e) => e.highlighted) ?? entries[0];
