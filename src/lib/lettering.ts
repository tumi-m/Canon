import { CHARS, SERIF_ADVANCES, SPINE } from "./lettering.metrics";

/**
 * Lettering: a title, set to fill the space it has been given.
 *
 * Real spines are lettered by hand to the size of the book, so the short
 * titles are loud and the long ones are squeezed. This does the same thing
 * with a variable face: break the title into a few lines, make the lines as
 * tall as they will go, then open or close each one along the face's width
 * axis until its ink runs the full measure. It closes only so far: past that
 * the letters touch, and a smaller title is better than one nobody can read.
 *
 * All of it is arithmetic on a table of letter widths, so the server can do
 * it, twice the same way, and nothing on the page moves once it is there.
 *
 * Lengths go in and come out in whatever unit the caller draws in; anything
 * said to be in ems is a fraction of the size that comes back.
 */

/** Which face it can be set in. "system" is for writing the two faces do not have. */
export type Face = "spine" | "serif" | "system";

export type Line = {
  readonly text: string;
  /** per cent, along the width axis. null when the face has no such thing */
  readonly wdth: number | null;
  /** ems to pull the line back by so that its ink, not its side bearing, starts on the edge */
  readonly hang: number;
};

export type Lettering = {
  readonly face: Face;
  readonly size: number;
  /** a css line-height */
  readonly leading: number;
  readonly lines: readonly Line[];
  /** ems to move the block by, away from its first line, for it to look centred */
  readonly nudge: number;
  /** ems of empty space above the ink of the first line */
  readonly rise: number;
  /** some of the title was left off, and an ellipsis put in its place */
  readonly cut: boolean;
};

export type Box = {
  /** along the lettering */
  readonly length: number;
  /** across it, from the top of the first line's ink to the bottom of the last's */
  readonly depth: number;
  readonly face?: "spine" | "serif";
  /** at most this many lines */
  readonly lines?: number;
  /** smaller than this is not worth printing */
  readonly min?: number;
  readonly max?: number;
};

/** Extra space between words, in ems: the face's own space all but closes at its narrowest. The css sets the same. */
export const WORD_GAP = 0.08;

/** How far the ink of each face goes from its baseline, and where a browser puts that baseline in a line. */
export const INK = {
  spine: { tall: 0.79, caps: 0.68, low: 0.6, tail: 0.23, seat: 0.2775, tight: 0.86, open: 0.97 },
  serif: { tall: 0.72, caps: 0.69, low: 0.46, tail: 0.26, seat: 0.235, tight: 0.94, open: 1 },
  system: { tall: 0.82, caps: 0.76, low: 0.76, tail: 0.22, seat: 0.3, tight: 1.12, open: 1.12 },
} as const;

/* ---------- widths ---------- */

type Widths = readonly [number, number, number];
const add = (a: Widths, b: Widths, by = 1): Widths => [a[0] + b[0] * by, a[1] + b[1] * by, a[2] + b[2] * by];
const NONE: Widths = [0, 0, 0];

const INDEX = new Map([...CHARS].map((c, i) => [c, i]));

/** é is as wide as e: the marks are taken off before anything is looked up. */
const bare = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "");

/** Can both faces set this, or does some of it need a face from the reader's own machine? */
export const isCovered = (text: string): boolean => [...bare(text)].every((c) => INDEX.has(c));

const lookup = (key: "advances" | "left" | "right", c: string | undefined): Widths => {
  const i = c === undefined ? undefined : INDEX.get(c);
  if (i === undefined) return NONE;
  return [(SPINE[0][key][i] ?? 0) / 1000, (SPINE[1][key][i] ?? 0) / 1000, (SPINE[2][key][i] ?? 0) / 1000];
};

/** A guess, on the generous side, at how wide a system face sets a character. */
function guess(c: string): number {
  if (/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(c)) return 1.36;
  if (/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}　-〿＀-￯]/u.test(c)) return 1.02;
  if (/[\p{sc=Arabic}\p{sc=Hebrew}]/u.test(c)) return 0.62;
  if (/[\p{M}\p{Cf}]/u.test(c)) return 0;
  return /\s/.test(c) ? 0.3 : 0.72;
}

function advance(text: string, face: Face): Widths {
  const chars = face === "system" ? [...text] : [...bare(text)];
  return chars.reduce<Widths>((sum, c) => {
    if (face === "spine") return add(sum, lookup("advances", c));
    const i = INDEX.get(c);
    const w = face === "serif" && i !== undefined ? (SERIF_ADVANCES[i] ?? 0) / 1000 : guess(c);
    return add(sum, [w, w, w]);
  }, NONE);
}

/** The width axis, read off a line's width at each of the three stops. */
function openTo(at: Widths, want: number): number {
  if (want <= at[0]) return SPINE[0].wdth;
  if (want >= at[2]) return SPINE[2].wdth;
  const [from, to, a, b] =
    want < at[1] ? [SPINE[0].wdth, SPINE[1].wdth, at[0], at[1]] : [SPINE[1].wdth, SPINE[2].wdth, at[1], at[2]];
  // down to the half per cent, and never up: a line may be a hair short but not a hair long
  return Math.floor((from + ((to - from) * (want - a)) / (b - a)) * 2) / 2;
}
/** How far a width is from the narrowest stop to the middle one, or past that to the widest. */
export const along = (wdth: number): [from: 0 | 1, by: number] => {
  const from = wdth <= SPINE[1].wdth ? 0 : 1;
  const [a, b] = [SPINE[from].wdth, SPINE[from + 1]?.wdth ?? 0];
  return [from, Math.min(1, Math.max(0, (wdth - a) / (b - a)))];
};
const widthAt = (at: Widths, wdth: number) => {
  const [from, by] = along(wdth);
  return at[from] + ((at[from + 1] ?? 0) - at[from]) * by;
};

/** What goes with a width: its weight, and the ems of space let in after each letter. Lighter and looser as it closes. */
export function cutAt(wdth: number): { wght: number; track: number } {
  const [from, by] = along(wdth);
  const [a, b] = [SPINE[from], SPINE[from + 1] ?? SPINE[2]];
  return { wght: Math.round(a.wght + (b.wght - a.wght) * by), track: Math.round(a.track + (b.track - a.track) * by) / 1000 };
}

/** How wide some text sets, in ems, without the white at either end. */
export function widthOf(text: string, wdth = 100): number {
  const face = isCovered(text) ? "spine" : "system";
  return widthAt(measure(wordsOf(text, face), face).at, wdth);
}

/** One line of a heading, opened or closed until it is `length` long at `size`. */
export function justify(text: string, { size, length }: { size: number; length: number }): Line {
  const face = isCovered(text) ? "spine" : "system";
  return lineOf(wordsOf(text, face), face, length / size);
}

/* ---------- words ---------- */

type Word = {
  readonly text: string;
  /** a space goes before it, unless it starts a line */
  readonly spaced: boolean;
  readonly at: Widths;
};

// one of them: making it costs far more than using it, and it is asked about every line of every way of breaking a title
const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const letters = (text: string): string[] => Array.from(GRAPHEMES.segment(text), (s) => s.segment);

/** A run with nowhere to break: chinese and japanese may turn a line anywhere, anything else only when it is hopeless. */
const LONGEST = 20;
function split(run: string): string[] {
  const each = letters(run);
  if (/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u.test(run) && each.length > 4) {
    // closing punctuation never starts a line
    return each.reduce<string[]>((out, c) => {
      if (out.length && /^[\p{Pe}\p{Pf}、。，．・：；！？ー]$/u.test(c)) out[out.length - 1] += c;
      else out.push(c);
      return out;
    }, []);
  }
  if (each.length <= LONGEST) return [run];
  // a hyphen is where whoever wrote it would have turned the line
  const parts = run.match(/[^-–—/]+[-–—/]*|[-–—/]+/g) ?? [run];
  if (parts.length > 1) return parts.flatMap(split);
  const step = LONGEST / 2;
  return Array.from({ length: Math.ceil(each.length / step) }, (_, i) => each.slice(i * step, (i + 1) * step).join(""));
}

function wordsOf(title: string, face: Face): Word[] {
  const runs: string[] = [];
  for (const run of title.trim().split(/\s+/)) {
    if (!run) continue;
    // a short number, or a mark on its own, never starts a line: it belongs to what it follows
    if (runs.length && /^(\d{1,2}[,.:)]?|[^\p{L}\p{N}]{1,2})$/u.test(run) && !/\p{Extended_Pictographic}/u.test(run)) {
      runs[runs.length - 1] += ` ${run}`;
    } else runs.push(run);
  }
  return runs.flatMap((run) =>
    split(run).map((text, i) => ({ text, spaced: i === 0, at: spacedAdvance(text, face) })),
  );
}
const gapAt = (face: Face): Widths => add(advance(" ", face), face === "spine" ? [WORD_GAP, WORD_GAP, WORD_GAP] : NONE);
function spacedAdvance(text: string, face: Face): Widths {
  const gaps = text.split(" ").length - 1;
  return add(advance(text.replaceAll(" ", ""), face), gapAt(face), gaps);
}

function measure(words: readonly Word[], face: Face): { at: Widths; left: Widths } {
  const gap = gapAt(face);
  const at = words.reduce<Widths>((sum, w, i) => add(i && w.spaced ? add(sum, gap) : sum, w.at), NONE);
  if (face !== "spine") return { at, left: NONE };
  const ink = [...bare(words.map((w) => w.text).join(""))];
  const left = lookup("left", ink[0]);
  return { at: add(add(at, left, -1), lookup("right", ink.at(-1)), -1), left };
}

const say = (words: readonly Word[]) => words.map((w, i) => (i && w.spaced ? " " : "") + w.text).join("");

function lineOf(words: readonly Word[], face: Face, want: number): Line {
  const { at, left } = measure(words, face);
  if (face !== "spine") return { text: say(words), wdth: null, hang: 0 };
  const wdth = openTo(at, want);
  return { text: say(words), wdth, hang: Math.round(widthAt(left, wdth) * 1000) / 1000 };
}

/* ---------- breaking ---------- */

/** Every way of breaking n words into so many lines, as the indexes lines start at. Only for a few words. */
function everyBreak(n: number, lines: number, from = 0): number[][] {
  if (lines === 1) return [[from]];
  const out: number[][] = [];
  for (let next = from + 1; next <= n - lines + 1; next++) {
    for (const rest of everyBreak(n, lines - 1, next)) out.push([from, ...rest]);
  }
  return out;
}

/** The one way of breaking a lot of words into so many lines that leaves the lines most alike. */
function evenBreak(words: readonly Word[], lines: number): number[] {
  const upTo = [0];
  for (const w of words) upTo.push((upTo.at(-1) ?? 0) + w.at[1] + (w.spaced ? 0.25 : 0));
  const n = words.length;
  const mean = (upTo[n] ?? 0) / lines;
  const off = (a: number, b: number) => ((upTo[b] ?? 0) - (upTo[a] ?? 0) - mean) ** 2;
  // cost[i]: the best that can be done with the first i words, one line at a time
  let cost = Array.from({ length: n + 1 }, (_, i) => (i ? off(0, i) : Infinity));
  const back: number[][] = [];
  for (let line = 2; line <= lines; line++) {
    const from: number[] = [];
    const next = cost.map(() => Infinity);
    for (let i = line; i <= n; i++) {
      for (let j = line - 1; j < i; j++) {
        const c = (cost[j] ?? Infinity) + off(j, i);
        if (c < (next[i] ?? Infinity)) {
          next[i] = c;
          from[i] = j;
        }
      }
    }
    back.push(from);
    cost = next;
  }
  const starts: number[] = [];
  let end = n;
  for (const from of back.reverse()) {
    end = from[end] ?? 0;
    starts.unshift(end);
  }
  return [0, ...starts];
}

/* ---------- fitting ---------- */

const TALL = /[bdfhijklt()[\]{}|/\\$ßłđþ]|\p{M}/u;
const TAIL = /[gjpqy,;()[\]{}|$þ]/;
const CAPS = /[\p{Lu}\d!?&%#]/u;

const topOf = (text: string, face: Face): number => {
  const m = INK[face];
  const marks = text.normalize("NFD");
  return TALL.test(marks) ? m.tall : CAPS.test(marks) ? m.caps : m.low;
};
const tailOf = (text: string, face: Face): number => (face === "system" || TAIL.test(text) ? INK[face].tail : 0.01);

/**
 * Does the tail of a letter in one line come down on a tall letter in the
 * next? Lines are as long as each other, or start together, so where a letter
 * is along its line is near enough where it is on the spine.
 */
function tangled(above: string, below: string, face: Face): boolean {
  const spots = (text: string, which: RegExp) => {
    const wide = advance(text, face)[1] || 1;
    let x = 0;
    return letters(text).flatMap((c) => {
      const from = x;
      x += advance(c, face)[1] / (face === "spine" ? wide : 1);
      return which.test(c.normalize("NFD")) ? [[from, x] as const] : [];
    });
  };
  const tall = spots(below, TALL);
  return spots(above, TAIL).some(([a, b]) => tall.some(([c, d]) => a < d && c < b));
}

type Try = Lettering & { readonly score: number };

function fit(words: readonly Word[], box: Box, face: Face, cut: boolean): Try | null {
  const m = INK[face];
  const max = box.max ?? Infinity;
  let best: Try | null = null;
  for (let count = 1; count <= Math.min(box.lines ?? 4, words.length); count++) {
    const breaks = words.length <= 10 ? everyBreak(words.length, count) : [evenBreak(words, count)];
    for (const starts of breaks) {
      const sets = starts.map((from, i) => words.slice(from, starts[i + 1]));
      const texts = sets.map(say);
      const inks = sets.map((set) => measure(set, face).at);
      // a tail hanging into the letters below wants room; otherwise lines sit as tight as bricks
      const clash = texts.some((t, i) => i < count - 1 && TAIL.test(t) && topOf(texts[i + 1] ?? "", face) > m.low);
      const caught = clash && texts.some((t, i) => i < count - 1 && tangled(t, texts[i + 1] ?? "", face));
      const leading = caught ? Math.max(m.open, m.tail + m.tall + 0.03) : clash ? m.open : m.tight;
      const top = topOf(texts[0] ?? "", face);
      const tail = tailOf(texts.at(-1) ?? "", face);
      const deep = top + (count - 1) * leading + tail;
      const size = Math.min(max, box.depth / deep, box.length / Math.max(...inks.map((at) => at[0])));
      const lines = sets.map((set) => lineOf(set, face, box.length / size));
      const long = inks.map((at, i) => widthAt(at, lines[i]?.wdth ?? 100) * size);
      const cover = long.reduce((sum, l) => sum + Math.min(1, l / box.length), 0) / count;
      let score = size * count * cover ** 3 * (count === 1 ? 1.06 : 1);
      if (face !== "spine") {
        // no width axis to justify with, so what matters is that the lines are of a length
        score = size * Math.sqrt(count) * (0.55 + (0.45 * Math.min(...long)) / Math.max(...long));
      } else {
        // one title, one voice: a squeezed line under an airy one looks like a fault in the type
        const widths = lines.map((l) => l.wdth ?? 100);
        score *= 1 - Math.max(0, Math.max(...widths) - Math.min(...widths) - 20) / 150;
      }
      if (best && score <= best.score) continue;
      // where the ink is in the block of lines, and where the bodies of the letters are: the eye goes between the two
      const base = leading / 2 + m.seat;
      const last = base + (count - 1) * leading;
      const ink = (base - top + last + tail) / 2;
      const body = (base - m.low + last) / 2;
      const round = (n: number) => Math.round(n * 1000) / 1000;
      best = {
        face,
        size: Math.floor(size * 100) / 100,
        leading,
        lines,
        nudge: round((count * leading) / 2 - (ink + body) / 2),
        rise: round(base - top),
        cut,
        score,
      };
    }
  }
  return best;
}

/* An owner's shelf is drawn again at every change they make to it, and all but
   one of its titles come out as they were. */
const SET = new Map<string, Lettering | null>();
const REMEMBER = 2000;

/**
 * Set a title in a box. Null when no part of it can be read at that size:
 * the caller then has to put it somewhere else, not print it anyway.
 *
 * A title too long to be legible whole is cut at a word, the way a publisher
 * drops the subtitle; whoever draws it must have the whole of it nearby.
 */
export function letter(title: string, box: Box): Lettering | null {
  const { length, depth, face, lines, min, max } = box;
  const key = JSON.stringify([title, length, depth, face, lines, min, max]);
  let set = SET.get(key);
  if (set === undefined) {
    if (SET.size >= REMEMBER) SET.clear();
    set = settle(title, box);
    SET.set(key, set);
  }
  return set;
}

function settle(title: string, box: Box): Lettering | null {
  const face: Face = isCovered(title) ? (box.face ?? "spine") : "system";
  const min = box.min ?? 0;
  if (box.length <= 0 || box.depth <= 0) return null;
  const legible = (words: readonly Word[], cut: boolean) => {
    if (!words.length) return null;
    const set = fit(words, box, face, cut);
    if (!set || set.size < min) return null;
    const { face: used, size, leading, lines, nudge, rise } = set;
    return { face: used, size, leading, lines, nudge, rise, cut };
  };
  const words = wordsOf(title, face);
  const whole = legible(words, false);
  if (whole || !words.length) return whole;

  const clipped = (n: number): Word[] => {
    const kept = words.slice(0, n);
    const end = kept.pop();
    const text = `${(end?.text ?? "").replace(/[\s\p{P}]+$/u, "")}…`;
    return [...kept, { text, spaced: end?.spaced ?? false, at: spacedAdvance(text, face) }];
  };
  // the most words that still fit. a longer title never sets larger, so halve the difference
  let fits = 0;
  let over = words.length;
  while (over - fits > 1) {
    const middle = (fits + over) >> 1;
    if (legible(clipped(middle), true)) fits = middle;
    else over = middle;
  }
  if (!fits) return null;
  const short = clipped(fits);
  // "the…" says nothing. better to stand the title somewhere it can be read
  return letters(say(short)).length < (face === "system" ? 4 : 9) ? null : legible(short, true);
}

/** About how many lines some running text takes, for leaving it room. `length` is in ems. */
export function linesIn(text: string, length: number, as: "spine" | "serif"): number {
  const face: Face = isCovered(text) ? as : "system";
  const gap = gapAt(face)[1];
  let lines = 1;
  let used = 0;
  for (const word of wordsOf(text, face)) {
    const w = word.at[1];
    if (used && used + gap + w > length) {
      lines += 1;
      used = w;
    } else used += (used ? gap : 0) + w;
  }
  return lines;
}

/** Printers' quotes, for anything set large. */
export const typeset = (text: string): string =>
  text
    .replace(/(^|[\s([{–—-])"/g, "$1“")
    .replaceAll('"', "”")
    .replace(/(^|[\s([{–—-])'(?=\S)/g, "$1‘")
    .replaceAll("'", "’");
