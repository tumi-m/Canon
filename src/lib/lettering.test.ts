import { describe, expect, it } from "vitest";
import { getCanon } from "./canon";
import { isCovered, justify, letter, typeset, widthOf, type Box, type Lettering } from "./lettering";

const spine: Box = { length: 300, depth: 60, min: 15 };

/** the ink a setting really takes up, worked out again from the lines that came back */
const longest = (set: Lettering) => Math.max(...set.lines.map((l) => widthOf(l.text, l.wdth ?? 100) * set.size));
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
      const length = widthOf(line.text, line.wdth ?? 100) * (set?.size ?? 0);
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

  it("cuts a title that is too long at a word, and says that it did", () => {
    const set = letter(NASTY.long, { ...spine, depth: 40 });
    expect(set?.cut).toBe(true);
    expect(said(set)).toMatch(/^the complete and unabridged .*[a-z]…$/);
    expect(letter("senna", spine)?.cut).toBe(false);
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
