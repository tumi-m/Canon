import { describe, expect, it } from "vitest";
import { getCanon } from "./canon";
import { balanced, dress, ROUND, WHY_LEADING } from "./cover";
import { seats } from "./lettering";
import type { Entry } from "./schema";
import { draw } from "./spine";

const entries = getCanon("tumelo")!.entries;
const piece = (work: Partial<Entry["work"]>, why = "because"): Entry => ({
  work: { id: "w", kind: "film", title: "t", url: "https://e.com/w", runtime: "1h 40m", ...work },
  why,
  weight: 3,
  highlighted: false,
});

const LONGEST_WHY = "the one that made it plain that ".repeat(8).slice(0, 200);
const LONGEST_TITLE = "everything i have ever wanted to say about the sea and never got round to ".repeat(3).slice(0, 200);
const AWKWARD: readonly Entry[] = [
  piece({}, LONGEST_WHY),
  piece({ title: LONGEST_TITLE }, LONGEST_WHY),
  piece({ kind: "youtube", title: LONGEST_TITLE }),
  piece({ kind: "music", title: "x" }, LONGEST_WHY),
  piece({ kind: "article", title: "千と千尋の神隠し", runtime: "" }),
];

describe("dress", () => {
  // a sleeve on the page, a square one, and the shapes a case comes in: on a shelf, in a crate, on the table
  const SHAPES = [125, 100, 130.3, 99, 130];

  it("leaves the picture its room, and never lets a title run off the cloth", () => {
    for (const entry of [...entries, ...AWKWARD])
      for (const high of SHAPES)
        for (const photo of [true, false]) {
          const cut = dress(draw(entry), { high, photo });
          const said = `${entry.work.title.slice(0, 30)} at ${high}`;
          expect(cut.field, said).toBeGreaterThanOrEqual(cut.least);
          expect(cut.why, said).toBeGreaterThanOrEqual(5.5);
          expect(cut.title.set?.cut ?? false, said).toBe(false);
        }
  });

  it("says where a title ends, whatever sizes its lines are: the room starts the picture there", () => {
    for (const entry of entries) {
      const { title } = dress(draw(entry), { high: 125, photo: true });
      if (!title.set) continue;
      const { at, high } = seats(title.set);
      expect(title.set.lines.length * title.leading, entry.work.title).toBeCloseTo(high, 6);
      expect(high).toBeGreaterThan(at.at(-1)!);
    }
  });

  it("fits everything on for the canon it was drawn for", () => {
    for (const entry of entries)
      for (const high of [125, 130.3]) {
        const cut = dress(draw(entry), { high, photo: true });
        const lines = cut.title.set ? cut.title.set.lines.length * cut.title.leading - cut.title.rise : 0;
        const why = cut.why * WHY_LEADING + ROUND;
        expect(lines * cut.title.size + cut.least + why + cut.foot, entry.work.title).toBeLessThan(high);
      }
  });
});

describe("balanced", () => {
  const letters = (line: string) => line.length;

  it("takes no more lines than it has to, and drops no word", () => {
    const text = "what it looks like when someone survives their own art.";
    const lines = balanced(text, letters, 22);
    expect(lines).toHaveLength(3);
    expect(lines.join(" ")).toBe(text);
    expect(Math.max(...lines.map(letters))).toBeLessThanOrEqual(22);
  });

  it("evens them out rather than leaving a word on its own", () => {
    const lines = balanced("one two three four five six", letters, 24);
    expect(lines).toHaveLength(2);
    expect(Math.abs(letters(lines[0]!) - letters(lines[1]!))).toBeLessThan(8);
  });

  it("sets a word too long for the line on a line of its own", () => {
    expect(balanced("a donaudampfschifffahrt b", letters, 8)).toEqual(["a", "donaudampfschifffahrt", "b"]);
  });
});
