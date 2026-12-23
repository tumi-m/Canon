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
 * And it is one title in one voice. Where its lines turn is decided by what
 * it says, not by the box, so it turns in the same places wherever there is
 * the same number of them; and no line of it is much wider in its cut than
 * another, or the shortest word would always be the loudest.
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
  /** its size, of the size of the whole: less than one for what is in brackets, and for a line a good deal longer than the rest */
  readonly scale: number;
  /** ems of the whole that it comes down by, or up if it is less than nothing, from where a line of its own size would sit */
  readonly down: number;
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
  /** only the first part of the title is here: what came after its colon, or was in brackets, had no room */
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
  /** it will be set with the middle of its small letters in the middle of the depth, and still has to be all inside it */
  readonly centred?: boolean;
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
  // the number that goes with it is no part of how long the word is
  if (letters(run.replace(/ .*$/, "")).length <= LONGEST) return [run];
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

const hangAt = (left: Widths, wdth: number) => Math.round(widthAt(left, wdth) * 1000) / 1000;

function lineOf(words: readonly Word[], face: Face, want: number): Line {
  const { at, left } = measure(words, face);
  if (face !== "spine") return { text: say(words), wdth: null, hang: 0, scale: 1, down: 0 };
  const wdth = openTo(at, want);
  return { text: say(words), wdth, hang: hangAt(left, wdth), scale: 1, down: 0 };
}

/* ---------- breaking ---------- */

/** Words that say nothing on their own. A line may start with one; it may not be one, and had better not end in one. */
const WEAK = /^[([{“‘"']?(the|an?|of|and|in|on|at|to|for|from|with|by|or|&|\+|vs\.?)$/i;
/** Where whoever wrote the title turned the line themselves. */
const TURNS = /[:;–—-]$/;

/** What is in brackets at the end of a title is said more quietly. How many of its words that is. */
function bracketed(words: readonly Word[]): number {
  const from = words.findIndex((w) => /^[([]/.test(w.text));
  const rest = from > 0 ? say(words.slice(from)) : "";
  return /^\([^()]*\)$|^\[[^[\]]*\]$/.test(rest) ? words.length - from : 0;
}

/**
 * The one way of breaking some words into so many lines: the lines as alike in
 * length as they go, turned where the title itself turns, and none of them an
 * article left on its own. Nothing about the box comes into it, nor which of
 * the two faces it is in. `cost` is how far short of that it falls.
 */
function breakInto(words: readonly Word[], lines: number, face: Face): { starts: number[]; cost: number } {
  const n = words.length;
  const upTo = [0];
  for (const w of words) upTo.push((upTo.at(-1) ?? 0) + (face === "serif" ? spacedAdvance(w.text, "spine") : w.at)[1] + (w.spaced ? 0.25 : 0));
  const mean = (upTo[n] ?? 0) / lines;
  // is a bracket still open where this word starts?
  const inside = words.map((_, i) => /[([][^)\]]*$/.test(say(words.slice(0, i))));
  const off = (a: number, b: number) => {
    const last = words[b - 1]?.text ?? "";
    const alone = lines > 1 && words.slice(a, b).every((w) => WEAK.test(w.text));
    const turned = words.slice(a, b - 1).some((w) => TURNS.test(w.text));
    return (
      (((upTo[b] ?? 0) - (upTo[a] ?? 0)) / mean - 1) ** 2 +
      (alone ? 9 : 0) +
      // nor is a year much of a line
      (lines > 1 && b - a === 1 && /^\d+$/.test(last) ? 0.9 : 0) +
      (b < n && WEAK.test(last) ? 0.09 : 0) +
      (a > 0 && inside[a] ? 0.3 : 0) +
      (b < n && TURNS.test(last) ? -0.05 : 0) +
      // a colon in the middle of a line is a turn that was missed
      (turned ? 0.3 : 0)
    );
  };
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
  return { starts: [0, ...starts], cost: Math.max(0, (cost[n] ?? 0) / lines) };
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

/** The widest line of a title is no more than this much wider in its cut than the narrowest. */
export const SPREAD = 1.25;
/** Before one is left short of the measure, the longest may be this much smaller than the rest. */
const SMALLER = 0.84;
/** What is in brackets, of the size of what is not; and how small it may get before it is not worth saying quietly. */
const ASIDE = [0.56, 0.42] as const;
/** A word that cannot reach the end of its line however wide it is set is left at a width that suits it. */
const EASY = 112;
/** The wide cut is for the large sizes. This is as wide as anything is set at the least that can be read, and it is all of it at four times that. */
const PLAIN = 96;
const widestAt = (size: number, min: number) =>
  min ? PLAIN + (SPINE[2].wdth - PLAIN) * Math.min(1, Math.max(0, (size / min - 1.25) / 2.75)) : SPINE[2].wdth;

/** The width and the size of each line, for all of them to be the length of the measure: `want`, in ems. */
function justified(inks: readonly Widths[], want: number, widest: number): { wdth: number; scale: number }[] {
  const reaches = inks.some((at) => widthAt(at, widest) >= want * 0.94);
  const most = reaches ? widest : Math.min(widest, EASY);
  const needs = inks.map((at) => Math.min(most, openTo(at, want)));
  const least = Math.max(...needs) / SPREAD;
  const lines = inks.map((at, i) => {
    const need = needs[i] ?? 100;
    if (need >= least && at[0] <= want) return { wdth: need, scale: 1 };
    // too long to be as wide as the others: a little smaller instead, and then narrower
    const scale = Math.min(1, Math.max(SMALLER, want / widthAt(at, Math.max(least, SPINE[0].wdth))));
    return { wdth: openTo(at, want / scale), scale };
  });
  const stop = Math.floor(Math.min(...lines.map((l) => l.wdth)) * SPREAD * 2) / 2;
  return lines.map(({ wdth, scale }) => ({ wdth: Math.min(wdth, stop), scale }));
}

/** A line of its own size sits this far under the one before it, baseline to baseline: ems of the whole. */
const pitch = (leading: number, above: number, below: number) => leading * (0.36 * above + 0.64 * below);

/** Ems from the top of the block to each line's baseline, and to the bottom of the block. */
export function seats({ face, leading, lines }: Pick<Lettering, "face" | "leading" | "lines">): { at: number[]; high: number } {
  const own = leading / 2 + INK[face].seat;
  let high = 0;
  const at = lines.map(({ scale, down }) => {
    const seat = high + down + own * scale;
    high += down + leading * scale;
    return seat;
  });
  return { at, high };
}
/** Ems from the top of the ink to the bottom of the block. */
export const depthOf = (set: Lettering): number => seats(set).high - set.rise;

function fit(words: readonly Word[], box: Box, face: Face, cut: boolean): Try | null {
  const m = INK[face];
  const max = box.max ?? Infinity;
  const round = (n: number) => Math.round(n * 1000) / 1000;
  const quiet = bracketed(words);
  let best: Try | null = null;
  for (let count = 1; count <= Math.min(box.lines ?? 4, words.length); count++) {
    // what is in brackets has a line to itself, as soon as there is more than one
    const aside = count > 1 && quiet ? words.slice(-quiet) : [];
    const loud = aside.length ? words.slice(0, -quiet) : words;
    const main = count - (aside.length ? 1 : 0);
    if (main > loud.length) break;
    const { starts, cost } = breakInto(loud, main, face);
    const sets = starts.map((from, i) => loud.slice(from, starts[i + 1]));
    const inks = sets.map((set) => measure(set, face).at);
    const longest = Math.max(...inks.map((at) => at[0]));
    const murmur = measure(aside, face).at;
    if (aside.length) sets.push(aside);

    const texts = sets.map(say);
    // a tail hanging into the letters below wants room; otherwise lines sit as tight as bricks
    const clash = texts.some((t, i) => i < main - 1 && TAIL.test(t) && topOf(texts[i + 1] ?? "", face) > m.low);
    const caught = clash && texts.some((t, i) => i < main - 1 && tangled(t, texts[i + 1] ?? "", face));
    const leading = caught ? Math.max(m.open, m.tail + m.tall + 0.03) : clash ? m.open : m.tight;
    const top = topOf(texts[0] ?? "", face);
    const tail = tailOf(texts.at(-1) ?? "", face);

    // the sizes the lines come out at change how deep they are, and that the size: twice round and it has settled
    let size = 0;
    let shapes: { wdth: number | null; scale: number }[] = [];
    let scales: number[] = sets.map((_, i) => (i < main ? 1 : ASIDE[0]));
    for (let go = 0; go < 3; go++) {
      const over = top * (scales[0] ?? 1);
      const under = tail * (scales.at(-1) ?? 1);
      const down = scales.slice(1).reduce((sum, k, i) => sum + pitch(leading, scales[i] ?? 1, k), 0);
      const low = m.low * (scales[0] ?? 1);
      // set about the middle of its small letters, whichever side of that goes further has to fit twice
      const deep = box.centred ? Math.max(2 * over + down - low, down + low + 2 * under) : over + down + under;
      size = Math.min(max, box.depth / deep, box.length / (longest * (face === "spine" && main > 1 ? SMALLER : 1)));
      const want = box.length / size;
      shapes = face === "spine" ? justified(inks, want, widestAt(size, box.min ?? 0)) : inks.map(() => ({ wdth: null, scale: 1 }));
      if (aside.length) {
        const wdth = face === "spine" ? Math.min(100, Math.min(...shapes.map((l) => l.wdth ?? 100)) * 1.12) : null;
        shapes.push({ wdth, scale: Math.min(ASIDE[0], (want / widthAt(murmur, wdth ?? 100)) * 0.995) });
      }
      scales = shapes.map((l) => l.scale);
    }
    // more in the brackets than there is room to say quietly
    if (aside.length && (scales.at(-1) ?? 0) < ASIDE[1]) continue;

    // sizes are rounded down, and never up: a line may be a hair short but not a hair long
    const lines = sets.map((set, i): Line => {
      const { wdth = null, scale = 1 } = shapes[i] ?? {};
      const above = scales[i - 1];
      // where its own line height would have put it, against where it goes
      const down = above === undefined ? 0 : pitch(leading, above, scale) - leading / 2 * (above + scale) - m.seat * (scale - above);
      return { text: texts[i] ?? "", wdth, hang: wdth === null ? 0 : hangAt(measure(set, face).left, wdth), scale: Math.floor(scale * 1000) / 1000, down: round(down) };
    });

    const reach = inks.map((at, i) => (widthAt(at, lines[i]?.wdth ?? 100) * (lines[i]?.scale ?? 1) * size) / box.length);
    // no width axis to justify with, so what matters there is that the lines are of a length
    const even = face === "spine" ? reach.reduce((sum, r) => sum + Math.min(1, r), 0) / main : 0.8 + (0.2 * Math.min(...reach)) / Math.max(...reach);
    const tightest = Math.min(...lines.map((l) => l.wdth ?? 100));
    // more lines are only worth having while they are easy to read
    const easy = box.min ? Math.min(1, size / (box.min * 1.35)) : 1;
    const score = ((size * count ** (face === "spine" ? 0.6 : 0.3) * even ** 1.5 * easy) / (1 + 2.6 * cost)) * (0.9 + 0.1 * Math.min(1, (tightest - SPINE[0].wdth) / 16));
    if (best && score <= best.score) continue;

    const { at, high } = seats({ face, leading, lines });
    const first = at[0] ?? 0;
    // the middle of the small letters, from the top of them on the first line to the last line's feet: that is where the eye puts it
    const body = (first - m.low * (scales[0] ?? 1) + (at.at(-1) ?? 0)) / 2;
    best = {
      face,
      size: Math.floor(size * 100) / 100,
      leading,
      lines,
      nudge: round(high / 2 - body),
      rise: round(first - top * (scales[0] ?? 1)),
      cut,
      score,
    };
  }
  return best;
}

/* An owner's shelf is drawn again at every change they make to it, and all but
   one of its titles come out as they were. */
const SET = new Map<string, Lettering | null>();
const REMEMBER = 2000;

/**
 * Set a title in a box. Null when it cannot be read at the size that would
 * take: the caller then has to put it somewhere else, not print it anyway.
 *
 * A title is never stopped in the middle with three dots after it: no spine
 * was ever printed like that. One too long to be legible whole loses its
 * subtitle, the way a publisher drops it, and whoever draws it must have the
 * whole of it nearby.
 */
export function letter(title: string, box: Box): Lettering | null {
  const { length, depth, face, lines, min, max, centred } = box;
  const key = JSON.stringify([title, length, depth, face, lines, min, max, centred]);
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
  for (const short of withoutSubtitle(words, face)) {
    const set = legible(short, true);
    if (set) return set;
  }
  return null;
}

/** A title without what is in brackets at the end of it, and then without what comes after its colon. */
function withoutSubtitle(words: readonly Word[], face: Face): Word[][] {
  const loud = words.slice(0, words.length - bracketed(words));
  const turn = loud.findIndex((w) => TURNS.test(w.text));
  const before = loud.slice(0, turn + 1).map((w, i) => {
    const text = i === turn ? w.text.replace(/[\s:;–—-]+$/u, "") : w.text;
    return { ...w, text, at: spacedAdvance(text, face) };
  });
  // "a: …" without the rest of it says nothing
  return [loud, before].filter((short) => say(short) !== say(words) && letters(say(short)).length >= 4);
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
