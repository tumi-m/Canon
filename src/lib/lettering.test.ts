import { describe, expect, it } from "vitest";
import { getCanon } from "./canon";
import { isCovered, justify, letter, seats, typeset, widthOf, type Box, type Lettering } from "./lettering";

const spine: Box = { length: 300, depth: 60, min: 15 };

/** the ink a setting really takes up, worked out again from the lines that came back */
const longest = (set: Lettering) => Math.max(...set.lines.map((l) => widthOf(l.text, l.wdth ?? 100) * l.scale * set.size));
const said = (set: Lettering | null) => set?.lines.map((l) => l.text).join(" ");

const NASTY = {
  one: "m",
  empty: " ",
  long: "the complete and unabridged history of a very small shop on a corner that nobody ever photographed, told by the four people who swept its floor, and by the cat, who had opinions about all of them, really",
  unbroken: "a".repeat(200),
  emoji: "🔥 the best one 👍🏽",
  arabic: "أغنية قصيرة عن البحر والمدينة القديمة",
  chinese: "千と千尋の神隠し：制作の裏側、そして宮崎駿の長い一日",
  accents: "les parapluies de cherbourg, à l’été naïf",
  punctuation: "(…and then—nothing!)",
  shout: "WHY?",
};

const TITLES = getCanon("tumelo")?.entries.map((e) => typeset(e.work.title)) ?? [];
/** a brick, a thick spine, two thin ones, a sleeve, and a pile on a phone */
const BOXES: Box[] = [
  { length: 570, depth: 250 },
  { length: 300, depth: 150 },
  { length: 300, depth: 60 },
  { length: 300, depth: 26 },
  { length: 330, depth: 90, lines: 3 },
  { length: 200, depth: 110 },
];

describe("letter", () => {
  it("keeps every line inside its box, for every title anybody could type", () => {
    const titles = [...Object.values(NASTY), ...(getCanon("tumelo")?.entries.map((e) => e.work.title) ?? [])];
    for (const title of titles) {
      for (const face of ["spine", "serif"] as const) {
        for (const depth of [12, 19, 34, 80, 160, 400]) {
          const set = letter(title, { ...spine, face, depth });
          if (!set) continue;
          expect(set.size).toBeGreaterThanOrEqual(15);
          if (set.face === "spine") expect(longest(set), title).toBeLessThanOrEqual(300.5);
          // from the top of a small letter on the first line to the last baseline
          expect(((set.lines.length - 1) * set.leading + 0.45) * set.size, title).toBeLessThanOrEqual(depth);
        }
      }
    }
    // a few hundred settings, each tried at every width: seconds of arithmetic on a busy machine
  }, 20_000);

  it("fills the measure: the lines of a title come out the same length", () => {
    const set = letter("the beatles: get back", { length: 560, depth: 270 });
    expect(set?.lines.length).toBeGreaterThan(1);
    for (const line of set?.lines ?? []) {
      const length = widthOf(line.text, line.wdth ?? 100) * line.scale * (set?.size ?? 0);
      expect(length).toBeGreaterThan(560 * 0.97);
      expect(length).toBeLessThanOrEqual(560);
    }
  });

  it("says the whole title, in order, whatever the breaks", () => {
    expect(said(letter("day in the life of a korean fish cake vendor", { length: 300, depth: 200 }))).toBe(
      "day in the life of a korean fish cake vendor",
    );
  });

  it("never starts a line with a stray number or dash", () => {
    for (const depth of [40, 90, 200, 320]) {
      const lines = letter("making of gta 1, 1996 — part 2", { length: 220, depth })?.lines ?? [];
      for (const { text } of lines) expect(text).not.toMatch(/^(1,|—|2$)/);
    }
  });

  it("gives up rather than printing something nobody can read", () => {
    expect(letter("making of gta 1, 1996", { ...spine, depth: 8 })).toBeNull();
    expect(letter(NASTY.empty, spine)).toBeNull();
    expect(letter("m", { ...spine, depth: 0 })).toBeNull();
  });

  it("never stops a title in the middle: one too long to read loses its subtitle whole, and says so, or is not printed", () => {
    const lord = letter("the lord of the rings: the fellowship of the ring", { length: 150, depth: 17, min: 13 });
    expect(said(lord)).toBe("the lord of the rings");
    expect(lord?.cut).toBe(true);
    expect(letter("senna", spine)?.cut).toBe(false);
    expect(letter(NASTY.long, { ...spine, depth: 40 })).toBeNull();
    for (const title of TITLES) for (const box of BOXES) expect(said(letter(title, { ...box, min: 13 })) ?? "").not.toMatch(/…|\.\.\./);
  });

  it("says a title in one voice: no line of it is much wider in its cut than another, or much smaller", () => {
    for (const title of TITLES)
      for (const box of BOXES) {
        const set = letter(title, { ...box, min: 13 });
        // what is in brackets is an aside, and is meant to be quieter
        const lines = set?.lines.filter((l) => !l.text.startsWith("(")) ?? [];
        const widths = lines.map((l) => l.wdth ?? 100);
        expect(Math.max(...widths) / Math.min(...widths), `${title} in ${box.length} by ${box.depth}`).toBeLessThanOrEqual(1.26);
        for (const line of lines) expect(line.scale, title).toBeGreaterThanOrEqual(0.84);
      }
  });

  it("never leaves an article, an of or a bracket on a line of its own", () => {
    for (const title of [...TITLES, "the wire", "a separation", "of mice and men", "the thing (the one from 1982)", "spirited away (making of)"])
      for (const box of BOXES)
        for (const { text } of letter(title, box)?.lines ?? []) expect(text, title).not.toMatch(/^[(\[]?(the|an?|of|and|in|on|to|for|from)[)\]]?$/);
  });

  it("says what is in brackets more quietly, together, and last", () => {
    for (const box of BOXES) {
      const lines = letter("something comforting (music video)", box)?.lines ?? [];
      if (lines.length < 2) continue;
      expect(lines.at(-1)?.text).toBe("(music video)");
      expect(lines.at(-1)?.scale).toBeLessThan(0.8);
    }
  });

  it("breaks a title into so many lines in one way only, whatever it is printed on", () => {
    for (const title of TITLES) {
      const ways = new Map<number, string>();
      for (const box of BOXES)
        for (const face of ["spine", "serif"] as const) {
          const lines = letter(title, { ...box, face })?.lines.map((l) => l.text) ?? [];
          const way = lines.join(" / ");
          expect(ways.get(lines.length) ?? way, title).toBe(way);
          ways.set(lines.length, way);
        }
    }
  });

  it("keeps a title that is centred on its small letters inside what it is printed on, tall letters and tails and all", () => {
    for (const title of [...TITLES, "the wire", "moon", "gypsy", "jeep"])
      for (const depth of [15, 22, 40, 90]) {
        const set = letter(title, { length: 300, depth, centred: true });
        if (!set || set.face === "system") continue;
        const { at, high } = seats(set);
        // where the ink goes to once the block is moved by its nudge
        const top = depth / 2 - (high / 2 - set.rise - set.nudge) * set.size;
        const foot = depth / 2 + ((at.at(-1) ?? 0) - high / 2 + set.nudge) * set.size;
        expect(top, `${title} in ${depth}`).toBeGreaterThanOrEqual(-0.1);
        expect(foot, `${title} in ${depth}`).toBeLessThanOrEqual(depth);
      }
  });

  it("breaks a title with nowhere to break, only because it has to", () => {
    const set = letter(NASTY.unbroken, { length: 300, depth: 300, min: 15, lines: 5 });
    expect(set?.lines.map((l) => l.text).join("")).toBe(NASTY.unbroken);
    expect(letter("supercalifragilistic", { length: 300, depth: 300 })?.lines).toHaveLength(1);
  });

  it("leaves writing the face does not have to the reader's own machine, at its natural width", () => {
    for (const title of [NASTY.emoji, NASTY.arabic, NASTY.chinese]) {
      const set = letter(title, { length: 300, depth: 120 });
      expect(set?.face).toBe("system");
      expect(set?.lines.every((l) => l.wdth === null)).toBe(true);
    }
    expect(isCovered(NASTY.accents)).toBe(true);
    // a skin tone and the hand it belongs to are one letter, never two
    expect(said(letter(NASTY.emoji, { length: 80, depth: 200 }))).toContain("👍🏽");
  });

  it("never lets the tail of one line run into a tall letter in the next", () => {
    const set = letter("get back", { length: 150, depth: 200 });
    expect(set?.lines.map((l) => l.text)).toEqual(["get", "back"]);
    expect(set?.leading).toBeGreaterThan(1);
    // given the choice, it turns the line somewhere that does not arise
    expect(letter("the beatles: get back", { length: 372, depth: 250 })?.leading).toBeLessThan(0.9);
  });

  it("turns a long name at its hyphen rather than anywhere", () => {
    const set = letter("bartholomew featherstonehaugh-cholmondeley", { length: 816, depth: 230 });
    expect(set?.lines.map((l) => l.text)).toContain("cholmondeley");
  });

  it("comes out the same every time", () => {
    expect(letter("minecraft: the story of mojang", spine)).toEqual(letter("minecraft: the story of mojang", spine));
  });
});

describe("justify", () => {
  it("opens a short line and closes a long one to the same length", () => {
    const short = justify("the content", { size: 138, length: 720 });
    const long = justify("that made you", { size: 138, length: 720 });
    expect(short.wdth).toBeGreaterThan(long.wdth ?? 0);
    for (const line of [short, long]) expect(widthOf(line.text, line.wdth ?? 0) * 138).toBeCloseTo(720, -1);
  });

  it("stops at the widest cut there is, and well before the narrowest, where letters run together", () => {
    expect(justify("m", { size: 10, length: 1000 }).wdth).toBe(150);
    expect(justify("a very long line indeed", { size: 100, length: 10 }).wdth).toBe(62.5);
  });
});

describe("typeset", () => {
  it("curls quotes the right way round", () => {
    expect(typeset(`the beatles weren't "geniuses"`)).toBe("the beatles weren’t “geniuses”");
    expect(typeset("she said 'no', and meant it")).toBe("she said ‘no’, and meant it");
  });
});
