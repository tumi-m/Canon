import type { Entry, Kind, Weight } from "./schema";
import { formatMinutes, toMinutes } from "./runtime";
import { letter, typeset, widthOf, type Lettering } from "./lettering";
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
/** How far a piece comes up when it is taken off the shelf. */
export const LIFT = 28;
/** The least a title can be lettered at, on a shelf that may be drawn at six tenths of its size. */
export const LEAST = 12;
/** The hard edge a spine turns away at, which its lettering is no part of. The css draws it this wide. */
export const JOINT = 2;
/** Cloth kept clear either side of the lettering on a standing spine, whatever else has to give. */
export const clearOf = (thick: number, share = 0.11) => Math.max(4, thick * share);

/** What a spine is bound in. The css turns each into a cloth and an ink. */
export type Cloth = "red" | "film" | "record" | "essay" | "plain" | "wrap";

export type Drawn<E extends Entry = Entry> = {
  readonly entry: E;
  readonly id: string;
  /** as long as it is said to be; null when nobody has said */
  readonly minutes: number | null;
  readonly weight: Weight;
  readonly cloth: Cloth;
  /** one of three weaves or shades of it. red is one red, whichever: it is only woven differently */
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

/* ---------- what is printed on it ---------- */

/** What the slip at its foot says: how long, or that nobody knows. */
export const slipFor = ({ minutes }: Pick<Drawn, "minutes">): string => (minutes === null ? "?" : formatMinutes(minutes));

/** Units the slip takes, and the title keeps clear of. */
const SLIP = 27;
/** What a film has instead: gilt rules at the head and the tail of it, never quite where the next one's are. Each pair is ten units deep. */
export const gildingOf = ({ seed }: Pick<Drawn, "seed">) => ({ head: 18 + ((seed >>> 4) % 3) * 9, foot: 37 + ((seed >>> 6) % 3) * 7 });

export type Printed = {
  /** null when the title has no room on it at a size anybody could read */
  readonly set: Lettering | null;
  /** thick enough to be read across, like a box set, instead of up */
  readonly flat: boolean;
  /** is there room for the slip */
  readonly slip: boolean;
};

/** The title on a standing spine. `keep` is what else has to go on a flat one, under it. */
export function lettered(piece: Drawn, thick: number, tall: number, keep = 0): Printed {
  const { film, entry } = piece;
  const title = typeset(entry.work.title);
  const flat = thick > tall * 0.92;
  const slip = thick >= slipFor(piece).length * 8.4 + 8;
  const face = film ? "serif" : "spine";
  const { head, foot } = gildingOf(piece);
  const set = flat
    ? letter(title, { face, length: thick - 52, depth: tall - 72 - (film ? head + foot : 0) - keep, min: LEAST })
    : letter(title, {
        face,
        length: film ? tall - head - foot - 42 : tall - 28 - (slip ? SLIP : 0),
        depth: thick - JOINT - 2 * clearOf(thick, film ? 0.15 : 0.11),
        centred: true,
        min: LEAST,
      });
  return { set, flat, slip };
}

/* ---------- scale ---------- */

/** Units to the minute. A few honest scales, so two canons of a size are drawn alike. */
const SCALES = [12, 8, 5, 3.4, 2.4, 1.7, 1.2, 0.8, 0.5, 0.35, 0.25] as const;
/** the same for a shelf lying on its side on a phone, where the pile may be as long as it likes but not longer */
const PILES = [6, 4, 2.6, 1.8, 1.2, 1.05, 0.9, 0.6, 0.4, 0.25] as const;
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

/**
 * A scale, opened until the longest row runs exactly from one margin to the
 * other. Nine tenths of the way across looks like a mistake; a good deal less
 * than that is a shelf with room on it, and is left alone.
 */
export function filling(scale: number, shelves: readonly (readonly Entry[])[], measure = MEASURE): number {
  const longest = Math.max(0, ...shelves.flatMap((shelf) => wrap(shelf.map(draw), scale, measure).map((row) => row.reduce((sum, p) => sum + spanOf(p), 0))));
  return longest * scale >= measure * 0.8 ? measure / longest : scale;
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
  /** nothing on the small ones between */
  readonly label: string;
};

const STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1200, 3000, 6000] as const;
/** ticks closer than this run into each other's labels */
const APART = 76;
/** and the small ones between them no closer than this */
const CLOSE = 24;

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
  /** units from the board to its top; and the same where there is no title flying from it */
  readonly tall: number;
  readonly plain: number;
  /** units it comes up when it is taken off: less where there is another title just over it */
  readonly lift: number;
  readonly row: number;
  /** what it adds to the hit area each side, for a piece too thin to hit */
  readonly reach: readonly [left: number, right: number];
  /** too thin to letter, so its title flies from the top of it. null when there is no room for one */
  readonly label: Label | null;
  /** its spine carries no title */
  readonly sliver: boolean;
  /** minutes gone by when it starts, for the ruler; a piece nobody timed adds none */
  readonly from: number;
};

export type Label = {
  readonly lines: readonly string[];
  /** units up from the board, to the foot of the lettering */
  readonly at: number;
  /** units along the shelf it runs, from the edge of its piece */
  readonly long: number;
  /** which way it flies. to the right, unless that would take it off the end of the shelf */
  readonly side: "right" | "left";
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

/** Anything this thick has room for a line of type: LEAST, the cloth either side of it, and the joint. */
export const SLIVER = 24;
/**
 * A title flying from the top of one, along the wall over whatever stands
 * beside it: a thin tall book is its own flagpole. It used to stand on end
 * over its piece, which nobody could read and which got in among whatever was
 * written above the shelf. All of a size and a width, so that they read as one
 * thing said about several pieces; `size`, `wdth` and `leading` are what the
 * css sets. `high` is one line of it, `off` how far it stands from its pole,
 * `over` how far above anything it passes over, `most` as long as a line gets,
 * and `up` as far above an ordinary piece as any of them go.
 */
export const LABEL = { size: 15, wdth: 76, leading: 17, high: 12, off: 6, over: 6, most: 330, up: 170 } as const;
/** What a piece under somebody else's title comes up, when it is taken off. */
const LOW = 10;
/** Two pieces side by side are never quite of a height: they would read as one. */
const STEP = 12;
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
  const small = STEPS.find((s) => s * scale >= CLOSE && step % s === 0) ?? step;
  let tick = 0;

  for (const [row, stood] of wrap(entries.map(draw), scale, measure).entries()) {
    let x = 0;
    let before = 0;
    const ticks: Tick[] = [];
    const placed = stood.map((piece, i) => {
      const thick = spanOf(piece) * scale;
      // half of a neighbour is the most that may be borrowed from it, less a little so its middle stays its own
      const borrow = (from: (typeof stood)[number] | undefined) =>
        Math.max(0, Math.min((HIT - thick) / 2, from ? (spanOf(from) * scale) / 2 - 2 : HIT / 2));

      let plain = piece.height * TALL;
      const off = plain - before;
      if (i && Math.abs(off) < STEP) plain = before + (off < 0 || (off === 0 && piece.seed & 1) ? -STEP : STEP);
      before = plain;

      const at = {
        ...piece,
        x,
        thick,
        tall: plain,
        plain,
        lift: LIFT,
        row,
        reach: [borrow(stood[i - 1]), borrow(stood[i + 1])] as const,
        // too thin, or its title too long for it
        sliver: lettered(piece, thick, plain).set === null,
        label: null,
        from,
      };
      // time only passes on the ruler under pieces that have been timed
      if (piece.minutes !== null) {
        for (; tick < from + piece.minutes; tick += small) ticks.push({ x: x + (tick - from) * scale, label: tick % step ? "" : tickLabel(tick) });
        from += piece.minutes;
      }
      x += thick;
      return at;
    });
    fly(placed, measure);
    const high = Math.max(
      row === 0 ? atLeast : 0,
      ...placed.map((p) => p.tall + p.lift),
    );
    const bare = Math.max(row === 0 ? atLeastBare : 0, ...placed.map((p) => p.plain + p.lift));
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

type Standing = { -readonly [K in keyof Placed]: Placed[K] };

/** A title in as few lines as it takes, none of them longer than so many ems. */
export function foldedTo(title: string, long: number, wdth: number): string[] {
  const lines: string[] = [];
  for (const word of title.trim().split(/\s+/)) {
    const last = lines.at(-1);
    if (last !== undefined && widthOf(`${last} ${word}`, wdth) <= long) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}

/**
 * Give each piece too thin to letter its title, flying from the top of it
 * over whatever is beside it. One that passes over other thin pieces passes
 * over their titles as well, so a run of them comes down like a flight of
 * steps. They are taken from the far end, because each only has to clear what
 * is already there; and one that would have to go too high for that, or
 * through another, goes without, and is named under the shelf.
 */
function fly(placed: Standing[], measure: number) {
  const titles: { from: number; to: number; foot: number; top: number }[] = [];
  const place = (p: Standing, side: Label["side"]) => {
    const lines = foldedTo(typeset(p.entry.work.title), LABEL.most / LABEL.size, LABEL.wdth);
    const long = Math.max(...lines.map((line) => widthOf(line, LABEL.wdth))) * LABEL.size + 2;
    const from = side === "right" ? p.x : p.x + p.thick - LABEL.off - long;
    const to = side === "right" ? p.x + p.thick + LABEL.off + long : p.x + p.thick;
    if (from < 0 || to > measure || long > LABEL.most + 2) return false;

    const under = placed.filter((q) => q !== p && q.x < to && q.x + q.thick > from);
    const beside = titles.filter((t) => t.from < to + 8 && t.to > from - 8);
    const foot = LABEL.over + Math.max(p.plain, ...under.map((q) => q.tall + (q.label ? LOW : q.lift)), ...beside.map((t) => t.top + 7));
    const top = foot + LABEL.high + (lines.length - 1) * LABEL.leading;
    // its pole may not go up through a title that is there already
    if (top > TALL + LABEL.up || titles.some((t) => t.from < p.x + p.thick && t.to > p.x && t.foot < top)) return false;

    for (const q of under) if (q.label) q.lift = Math.min(q.lift, LOW);
    p.label = { lines, at: foot, long, side };
    p.tall = top;
    titles.push({ from, to, foot, top });
    return true;
  };
  const thin = placed.filter((p) => p.sliver);
  // the ones at the end of the shelf fly back along it
  const back = new Set(thin.filter((p) => p.x + p.thick + LABEL.off + widthOf(typeset(p.entry.work.title), LABEL.wdth) * LABEL.size + 2 > measure));
  for (const p of thin) if (back.has(p)) place(p, "left");
  for (const p of [...thin].reverse()) if (!back.has(p)) place(p, "right");
}

export type Hour = {
  /** minutes into the piece */
  readonly at: number;
  readonly label: string;
  /** is there room to say it, under its line? The line is there either way */
  readonly said: boolean;
};

/**
 * The hours that fall inside one piece, for a ruler that runs beside a pile.
 * `below` is how many units of the ruler there are after this piece before it
 * is broken, for the title of a thin one or the end of the board.
 */
export function hoursIn(piece: Pick<Placed, "minutes" | "from">, scale: number, below = 0): readonly Hour[] {
  if (piece.minutes === null) return [];
  // on a pile so long that the widest step is still too close, as many of those as it takes: never one an hour
  const most = STEPS[STEPS.length - 1] ?? 60;
  const step = STEPS.find((s) => s * scale >= 46) ?? Math.ceil(46 / (most * scale)) * most;
  const out: Hour[] = [];
  for (let t = Math.ceil(piece.from / step) * step; t < piece.from + piece.minutes; t += step) {
    const at = t - piece.from;
    out.push({ at, label: tickLabel(t), said: (piece.minutes - at) * scale + below >= 17 });
  }
  return out;
}

/**
 * Where the ruler carries on down to the sleeve of a piece that is out: under
 * the middle of it, or `far` along if the sleeve ends before that, and then to
 * whichever side is nearer if that would strike through a figure. A figure
 * keeps its size as the shelf is drawn smaller, so it is given room for that.
 */
export function tieAt({ x, thick }: Pick<Placed, "x" | "thick">, ticks: readonly Tick[], far = Infinity): number {
  const middle = Math.max(x + Math.min(thick / 2, 12), Math.min(x + thick / 2, far));
  const over = ticks.find((t) => t.label && middle > t.x + 1 && middle < t.x + 10 + t.label.length * 9.5);
  if (!over) return middle;
  const after = over.x + 10 + over.label.length * 9.5;
  // along the tick itself, if the piece starts no sooner than that
  const before = Math.max(over.x, x) + 0.5;
  return after < Math.min(x + thick - 2, far) && (after - middle < middle - before || before > over.x + 1) ? after : before > over.x + 1 ? middle : before;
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
