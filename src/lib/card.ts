import { depthOf, isCovered, letter, typeset, type Lettering } from "./lettering";
import { lengthOf, outlineOf, outlinesOf } from "./outline";
import { formatMinutes, inWords, sayTotal } from "./runtime";
import type { Entry } from "./schema";
import { draw, gildingOf, JOINT, spanOf, type Drawn } from "./spine";

/**
 * The picture a link unfurls as: the shelf itself, and whose it is.
 *
 * It is an svg made of nothing but shapes. Words go in as outlines, so there
 * is no font to load, nothing to fetch, and nothing a title could smuggle in.
 * What cannot be drawn that way is left off, and never stops the picture.
 */

export const CARD = { width: 1200, height: 630 } as const;

/*
 * A picture made on the server cannot read css custom properties, so these
 * are the tokens in globals.css, copied. card.test.ts fails if they drift.
 */
export const INKS = {
  paper: "#a9c3b0",
  ink: "#14201b",
  "ink-soft": "#31443a",
  line: "#4f695b",
  card: "#f1ead8",
  "card-worn": "#e2d6ba",
  wrap: "#c6a676",
  stone: "#4d6759",
  night: "#14201b",
  black: "#14201b",
  press: "#14201b",
  red: "#c2261b",
  "band-great": "#fcf6e7",
  gilt: "#f6cf86",
  timber: "#8a5426",
  phos: "#6fe8a9",
  "phos-dim": "#8bb79f",
} as const;

/** `amount` of a, and the rest b: what color-mix does in cloth.module.css. */
function mix(a: string, b: string, amount: number): string {
  const part = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  return `#${[0, 1, 2].map((i) => Math.round(part(a, i) * amount + part(b, i) * (1 - amount)).toString(16).padStart(2, "0")).join("")}`;
}

/** cloth.module.css, for a picture: what a piece is bound in, what is printed on it, the slip at its foot, and the line down the side of it. */
function dyed({ cloth, shade, film, weight }: Drawn): { cloth: string; let: string; tag: string | null; tagLet: string; joint?: string } {
  const c = INKS;
  switch (cloth) {
    case "red":
      return { ...(film ? { let: c.gilt, tag: null, tagLet: mix(c.gilt, c.card, 0.5) } : { let: c.card, tag: c.card, tagLet: c.press }), cloth: c.red, joint: mix(c.red, c.press, 0.34) };
    case "film":
      return {
        cloth: weight === 1 ? mix(c.black, c.stone, 0.84) : c.black,
        let: c.gilt,
        tag: null,
        tagLet: c.gilt,
        joint: mix(c.gilt, c.black, 0.42),
      };
    case "record":
      return { cloth: shade === 1 ? mix(c.stone, c.press, 0.88) : c.stone, let: c.card, tag: c.press, tagLet: c.card };
    case "wrap":
      return { cloth: c.wrap, let: c.press, tag: c.card, tagLet: c.press };
    case "essay":
      return { cloth: c["card-worn"], let: c.press, tag: c.night, tagLet: c.card };
    default:
      return {
        cloth: weight === 1 ? c["card-worn"] : mix(c.card, c["card-worn"], [1, 0.88, 0.7][shade] ?? 1),
        let: c.press,
        tag: c.night,
        tagLet: c.card,
      };
  }
}

/* ---------- drawing ---------- */

const n = (value: number) => Math.round(value * 100) / 100;
const rect = (x: number, y: number, w: number, h: number, fill: string) =>
  `<path fill="${fill}" d="M${n(x)} ${n(y)}h${n(w)}v${n(h)}h${n(-w)}z"/>`;
const path = (d: string, fill: string) => (d ? `<path fill="${fill}" d="${d}"/>` : "");

const { width: W, height: H } = CARD;
const GUTTER = 56;
/** the board, which carries the ruler and the name of the place */
const BOARD = 86;
const LEDGE = H - BOARD;
/** a piece of the ordinary height */
const TALL = 306;
/** the least a title is lettered at: a card is mostly seen at a third of its size */
const LEAST = 17;
const SLIP = 27;

function spine(piece: Drawn, x: number, thick: number): string {
  const high = piece.height * TALL;
  const top = LEDGE - high;
  const inks = dyed(piece);
  const title = typeset(piece.entry.work.title);
  const long = piece.minutes === null ? "?" : formatMinutes(piece.minutes);
  const { film } = piece;
  const flat = !film && thick > high * 0.92;
  const slip = thick >= long.length * 9.6 + 10;

  let out = rect(x, top, thick, high, inks.cloth);
  const gilding = gildingOf(piece);
  if (film && thick > 12) {
    const head = top + gilding.head;
    const foot = LEDGE - gilding.foot;
    for (const [y, h] of [[head, 1.5], [head + 5, 3.5], [foot - 5, 3.5], [foot, 1.5]] as const) out += rect(x, y, thick, h, inks.let);
  }
  if (slip && inks.tag && !flat) out += rect(x, LEDGE - SLIP, thick, SLIP, inks.tag);
  if (slip) {
    const size = 16;
    const wide = lengthOf(long, { face: "mono", size });
    const at = flat ? { x: x + thick - 24 - wide, y: LEDGE - 24 } : { x: x + (thick - wide) / 2, y: LEDGE - (film ? 12 : 8) };
    out += path(outlineOf(long, { face: "mono", size, ...at }), flat ? inks.let : inks.tagLet);
  }

  if (flat) {
    const set = letter(title, { length: thick - 48, depth: high - 74, min: LEAST });
    if (set) out += path(outlinesOf(set, { x: x + 24, top: top + 24 - set.rise * set.size }), inks.let);
  } else {
    const head = film ? gilding.head : 0;
    const foot = film ? gilding.foot : slip ? SLIP : 0;
    const length = high - head - foot - (film ? 36 : 26);
    const set = letter(title, {
      face: film ? "serif" : "spine",
      length,
      depth: thick - JOINT - 2 * Math.max(2.5, thick * (film ? 0.15 : 0.11)),
      lines: thick < 60 ? 1 : 4,
      centred: true,
      min: LEAST,
    });
    if (set) {
      // centred as a block: the serif has no width to justify with, and a short title only opens so far
      const { face } = set;
      const run =
        face === "system" ? length : Math.max(...set.lines.map((l) => lengthOf(l.text, { face, size: set.size * l.scale, ...(l.wdth ? { wdth: l.wdth } : {}) })));
      const middle = top + (head + high - foot) / 2;
      out += `<g transform="translate(${n(x + (thick - JOINT) / 2)} ${n(middle)}) rotate(90)">${path(outlinesOf(set, { x: -run / 2, middle: 0 }), inks.let)}</g>`;
    }
  }
  // the hard edge it turns away at
  const joint = Math.min(JOINT, thick * 0.24);
  return out + rect(x + thick - joint, top, joint, high, inks.joint ?? mix(inks.cloth, INKS.press, 0.54));
}

/** The place kept for the first piece on a shelf with nothing to show, its band on already with the address on it. */
const PLACE = { width: 400, height: TALL };
function place(address: string): string {
  const { width, height } = PLACE;
  const left = W - GUTTER - width;
  const top = LEDGE - height;
  const band = { y: top + height * 0.4, high: height * 0.27 };
  const size = Math.min(40, 340 / lengthOf(address, { face: "serif", size: 1 }));
  return (
    `<path fill="none" stroke="${INKS.line}" stroke-width="3" stroke-dasharray="11 8" d="M${left} ${LEDGE}V${top}H${left + width}V${LEDGE}"/>` +
    rect(left - 4, band.y, width + 8, band.high, INKS["band-great"]) +
    rect(left - 4, band.y + band.high, width + 8, 2.5, mix(INKS.paper, INKS.press, 0.45)) +
    path(outlineOf(address, { face: "serif", size, x: left + 30, y: band.y + band.high / 2 + size * 0.24 }), INKS.press)
  );
}

/** The shelf, on its board, with its ruler. */
function shelf(entries: readonly Entry[]): string {
  const pieces = entries.map(draw);
  const total = pieces.reduce((sum, piece) => sum + spanOf(piece), 0);
  const timed = pieces.reduce((sum, piece) => sum + (piece.minutes ?? 0), 0);
  // the whole of it, edge to edge; or if there is not enough to go round, from the margin, at a size that is still a book
  const scale = Math.min(12, W / Math.max(1, total));
  let x = total * scale < W - 1 ? GUTTER : 0;

  let out = rect(0, LEDGE, W, BOARD, INKS.night);

  const step = [15, 30, 60, 120, 300, 600, 1200, 3000, 6000].find((s) => s * scale >= 70) ?? 6000;
  let from = 0;
  let next = 0;
  for (const piece of pieces) {
    const thick = spanOf(piece) * scale;
    out += spine(piece, x, thick);
    if (piece.minutes !== null) {
      for (; next < from + piece.minutes; next += step) out += rect(x + (next - from) * scale, LEDGE + 6, 2, next % (step * 2) ? 12 : 22, INKS["phos-dim"]);
      from += piece.minutes;
    }
    x += thick;
  }
  out += rect(0, LEDGE, W, 6, INKS.timber);

  const foot = H - 25;
  out += path(outlineOf("canon.", { face: "spine", size: 38, wdth: 118, x: GUTTER - 2, y: foot }), INKS.card);
  if (timed) {
    const said = formatMinutes(timed);
    const set = { face: "mono", size: 30 } as const;
    out += path(outlineOf(said, { ...set, x: W - GUTTER - lengthOf(said, set), y: foot }), INKS.phos);
  }
  return out;
}

const card = (inside: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${rect(0, 0, W, H, INKS.paper)}${inside}</svg>`;

/** Something large at the top of a card, from the margin. `top` is where its tallest letters come to. */
const written = (set: Lettering | null, top = 40) => (set ? path(outlinesOf(set, { x: GUTTER, top: top - set.rise * set.size }), INKS.ink) : "");

/** The front page's: the line, and one real shelf. */
export function siteCard(line: string, entries: readonly Entry[]): string {
  const set = letter(line, { length: W - 2 * GUTTER, depth: 124, lines: 1 });
  return card(written(set, 62) + shelf(entries));
}

export type Whose = { handle: string; displayName: string; entries: readonly Entry[] };

/** A canon's: whose it is, what it comes to, and what is on it. */
export function canonCard({ handle, displayName, entries }: Whose): string {
  const name = displayName.replace(/\s+/g, " ").trim();
  // a name in letters there are no outlines for goes by its address
  const called = name && isCovered(name) ? name : `/${handle}`;
  const top = 40;

  if (!entries.length) {
    // closed, or empty: the card does not say which, because it does not know who is looking at it
    const set = letter(called, { length: W - 3 * GUTTER - PLACE.width, depth: 400, lines: 3 });
    return card(written(set) + place(`/${handle}`) + shelf([]));
  }

  const room = { length: W - 2 * GUTTER, depth: 124 };
  const one = letter(called, { ...room, lines: 1, min: 70 });
  // two lines of a long name before any of it is left off
  const set = one && !one.cut ? one : letter(called, { ...room, lines: 2 });
  const deep = set ? depthOf(set) * set.size : 0;
  const said = outlineOf(sum(entries), { face: "serif", size: 38, x: GUTTER, y: Math.min(LEDGE - TALL - 26, top + deep + 44) });
  return card(written(set) + path(said, INKS["ink-soft"]) + shelf(entries));
}

/** "16 pieces. eight changed me." The hours are on the board, unless some of them were never counted. */
function sum(entries: readonly Entry[]): string {
  const pieces = entries.map(draw);
  const untimed = pieces.filter((p) => p.minutes === null).length;
  const total = sayTotal(pieces.reduce((all, p) => all + (p.minutes ?? 0), 0), untimed);
  const changed = entries.filter((e) => e.weight === 3).length;
  const said = `${entries.length === 1 ? "one piece" : `${entries.length} pieces`}${untimed ? `, ${total}` : ""}.`;
  if (!changed) return said;
  return `${said} ${changed < entries.length ? inWords(changed) : changed === 1 ? "it" : changed === 2 ? "both" : "all of them"} changed me.`;
}
