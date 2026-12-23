import type { Kind } from "./schema";

/**
 * The picture on a cover that has no picture.
 *
 * Drawn from the one thing always known about a piece, its length: one mark
 * for every ten minutes. Two flat inks and a handful of arrangements, so a
 * shelf of films nobody has a still of looks like a list from one publisher
 * and not like a row of missing images.
 */
export type Motif = "frames" | "rays" | "steps" | "slices" | "dots" | "ripples" | "grooves" | "waves" | "lines" | "windows";

export type Mark = {
  /** svg path data */
  readonly d: string;
  /** which ink it is printed in: the title's, or the second */
  readonly ink: 0 | 1;
};

export type Figure = {
  readonly motif: Motif;
  readonly width: number;
  readonly height: number;
  readonly marks: readonly Mark[];
};

/** Which arrangements suit what a thing is. The first is the most itself. */
const SUITS: Record<Kind, readonly Motif[]> = {
  film: ["frames", "rays", "slices", "steps"],
  tv: ["windows", "frames", "dots", "steps"],
  youtube: ["steps", "rays", "dots", "slices", "ripples", "windows"],
  other: ["dots", "ripples", "slices", "steps"],
  music: ["grooves", "waves", "ripples"],
  article: ["lines", "steps", "ripples"],
};
/** One step, or one window, is only an oblong. These want a few marks before they look like anything. */
const NEEDS_A_FEW: readonly Motif[] = ["steps", "windows", "lines"];
const FEW = 3;

/**
 * The arrangement for a piece, from nothing but the piece: a sleeve looks the
 * same whatever it stands beside, on anybody's shelf. Two on one shelf may
 * turn out alike, and that is better than one that changes when it is moved.
 */
export function motifFor({ kind, seed, minutes }: { kind: Kind; seed: number; minutes: number | null }): Motif {
  const few = minutes !== null && marksIn(minutes) < FEW;
  const suits = SUITS[kind].filter((m) => !few || !NEEDS_A_FEW.includes(m));
  // not the bits the figures themselves are varied by
  return suits[(seed >>> 6) % suits.length] ?? "dots";
}

/** One for every ten minutes. Past sixty-odd hours there are more than anybody can see, so one an hour. */
export const marksIn = (minutes: number): number =>
  Math.max(1, Math.round(minutes / (minutes > 4000 ? 60 : 10)));

const n = (x: number) => Math.round(x * 10) / 10;
const box = (x: number, y: number, w: number, h: number) => `M${n(x)} ${n(y)}h${n(w)}v${n(h)}h${n(-w)}Z`;
const disc = (cx: number, cy: number, r: number) =>
  `M${n(cx - r)} ${n(cy)}a${n(r)} ${n(r)} 0 1 0 ${n(2 * r)} 0a${n(r)} ${n(r)} 0 1 0 ${n(-2 * r)} 0Z`;

/** The grid that fits so many cells of a shape into a field with the least left over. */
function gridFor(count: number, w: number, h: number, shape: number): { cols: number; rows: number; cell: number } {
  let best = { cols: 1, rows: count, cell: 0 };
  for (let cols = 1; cols <= count; cols++) {
    const rows = Math.ceil(count / cols);
    // the height of a cell: as big as both ways allow
    const cell = Math.min(w / cols / shape, h / rows);
    if (cell > best.cell + 0.01) best = { cols, rows, cell };
  }
  return best;
}

type Draw = (count: number, w: number, h: number, seed: number) => Mark[];
const each = (count: number, mark: (i: number) => Mark) => Array.from({ length: count }, (_, i) => mark(i));

const DRAW: Record<Motif, Draw> = {
  // a strip of stills, and something crossing them
  frames(count, w, h) {
    const { cols, rows, cell } = gridFor(count, w, h, 1.36);
    const cw = cell * 1.36;
    const gap = Math.min(cell * 0.12, 5);
    const y0 = h - rows * cell;
    return each(count, (i) => {
      const x = (i % cols) * cw;
      const y = y0 + Math.floor(i / cols) * cell;
      const t = count === 1 ? 0.62 : i / (count - 1);
      const fw = cw - gap;
      const fh = cell - gap;
      const r = fh * 0.2;
      const cx = x + r * 1.5 + t * (fw - r * 3);
      const cy = y + fh * 0.72 - Math.sin(t * Math.PI) * fh * 0.42;
      // the disc is cut out of the frame, so each still is one mark in one ink
      return { d: `${box(x, y, fw, fh)}${disc(cx, cy, r)}`, ink: 0 };
    });
  },
  // a sun coming up, one ray at a time
  rays(count, w, h) {
    const cx = w / 2;
    const r = Math.min(w / 2, h);
    const inner = r * 0.3;
    const step = Math.PI / count;
    return each(count, (i) => {
      const a = Math.PI + step * (i + (count === 1 ? 0 : 0.2));
      const b = Math.PI + step * (i + (count === 1 ? 1 : 0.8));
      const at = (angle: number, radius: number) => `${n(cx + Math.cos(angle) * radius)} ${n(h + Math.sin(angle) * radius)}`;
      return { d: `M${at(a, inner)}L${at(a, r)}A${n(r)} ${n(r)} 0 0 1 ${at(b, r)}L${at(b, inner)}A${n(inner)} ${n(inner)} 0 0 0 ${at(a, inner)}Z`, ink: i % 2 ? 1 : 0 };
    });
  },
  // each ten minutes a step up on the last
  steps(count, w, h, seed) {
    const step = w / count;
    const gap = Math.min(step * 0.24, 6);
    const up = seed & 1;
    return each(count, (i) => {
      const tall = h * (0.12 + (0.88 * ((up ? i : count - 1 - i) + 1)) / count);
      return { d: box(i * step, h - tall, step - gap, tall), ink: (up ? i === count - 1 : i === 0) && count > 1 ? 1 : 0 };
    });
  },
  // one disc, cut across and slid apart
  slices(count, w, h, seed) {
    const r = h / 2;
    const slide = Math.max(0, Math.min((w - h) / 2, r * 0.9));
    const thick = h / count;
    const gap = Math.min(thick * 0.22, 4);
    const turn = 0.6 + (seed % 5) * 0.35;
    return each(count, (i) => {
      const top = i * thick;
      const bottom = top + thick - gap;
      const half = (y: number) => Math.sqrt(Math.max(0, r * r - (r - y) ** 2));
      const cx = w / 2 + (count === 1 ? 0 : Math.sin(turn + (i / count) * Math.PI * 2) * slide);
      const [a, b] = [half(top), half(bottom)];
      const big = `A${n(r)} ${n(r)} 0 0 `;
      return { d: `M${n(cx - a)} ${n(top)}H${n(cx + a)}${big}1 ${n(cx + b)} ${n(bottom)}H${n(cx - b)}${big}1 ${n(cx - a)} ${n(top)}Z`, ink: i % 3 === 1 ? 1 : 0 };
    });
  },
  dots(count, w, h, seed) {
    const { cols, rows, cell } = gridFor(count, w, h, 1);
    const y0 = h - rows * cell;
    const odd = seed % count;
    return each(count, (i) => ({
      d: disc(((i % cols) + 0.5) * cell, y0 + (Math.floor(i / cols) + 0.5) * cell, cell * 0.42),
      ink: i === odd && count > 1 ? 1 : 0,
    }));
  },
  // a stone dropped in one corner
  ripples(count, w, h, seed) {
    const right = seed & 1;
    const reach = Math.min(w, h);
    const step = reach / count;
    const thick = Math.min(step * 0.62, reach * 0.4);
    const x = (v: number) => n(right ? w - v : v);
    return each(count, (i) => {
      const r = step * (i + 1);
      const s = Math.max(0, r - thick);
      const [out, back] = right ? [0, 1] : [1, 0];
      return { d: `M${x(0)} ${n(h - r)}A${n(r)} ${n(r)} 0 0 ${out} ${x(r)} ${n(h)}H${x(s)}A${n(s)} ${n(s)} 0 0 ${back} ${x(0)} ${n(h - s)}Z`, ink: i % 3 === 0 && count > 1 ? 1 : 0 };
    });
  },
  // the record itself, a groove for every ten minutes
  grooves(count, w, h) {
    const r = Math.min(w, h) / 2;
    const [cx, cy] = [w / 2, h / 2];
    const step = (r * 0.68) / count;
    return each(count, (i) => {
      const outer = r - i * step;
      const inner = outer - Math.min(step * 0.7, r * 0.42);
      // the second circle is a hole: the same path, filled even-odd
      return { d: `${disc(cx, cy, outer)}${disc(cx, cy, inner)}`, ink: i % 4 === 3 ? 1 : 0 };
    });
  },
  waves(count, w, h, seed) {
    const step = h / count;
    const thick = Math.min(step * 0.5, 26);
    // a curve goes three quarters of the way to its handles, and there is a quarter of a step to spare
    const swing = Math.min(step * 0.32, 22);
    const bends = 2 + (seed % 3);
    const reach = w / bends;
    return each(count, (i) => {
      const y = i * step + (step - thick) / 2;
      const run = (from: number, by: number, yy: number, sign: number) =>
        Array.from({ length: bends }, (_, b) => {
          const x = from + by * b * reach;
          const dip = (b % 2 ? -1 : 1) * swing * sign;
          return `C${n(x + (by * reach) / 3)} ${n(yy + dip)} ${n(x + (by * reach * 2) / 3)} ${n(yy + dip)} ${n(x + by * reach)} ${n(yy)}`;
        }).join("");
      const back = bends % 2 ? 1 : -1;
      return { d: `M0 ${n(y)}${run(0, 1, y, 1)}V${n(y + thick)}${run(w, -1, y + thick, back)}Z`, ink: i % 3 === 1 ? 1 : 0 };
    });
  },
  // a page of it: every ten minutes a line, and a last line that stops where it stops
  lines(count, w, h, seed) {
    const step = Math.min(h / count, 34);
    const thick = step * 0.52;
    const y0 = h - count * step;
    return each(count, (i) => {
      const wander = ((seed >>> (i % 24)) & 7) / 7;
      const long = w * (i === count - 1 && count > 1 ? 0.42 : 0.82 + 0.18 * wander);
      return { d: box(0, y0 + i * step, long, thick), ink: i === 0 && count > 1 ? 1 : 0 };
    });
  },
  // a building late in the evening. a window for every ten minutes, and one still lit
  windows(count, w, h, seed) {
    const { cols, rows, cell } = gridFor(count, w, h, 0.72);
    const cw = cell * 0.72;
    const y0 = h - rows * cell;
    const lit = seed % count;
    return each(count, (i) => ({
      d: box((i % cols) * cw, y0 + Math.floor(i / cols) * cell, cw * 0.74, cell * 0.78),
      ink: i === lit && count > 1 ? 1 : 0,
    }));
  },
};

/**
 * The figure for a piece, drawn to fill a field. A piece nobody has timed
 * gets no marks at all: there is nothing to count.
 */
export function figure(
  { minutes, seed }: { minutes: number | null; seed: number },
  motif: Motif,
  { width, height }: { width: number; height: number },
): Figure {
  return { motif, width, height, marks: minutes === null ? [] : DRAW[motif](marksIn(minutes), width, height, seed) };
}
