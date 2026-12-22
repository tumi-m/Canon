import { describe, expect, it } from "vitest";
import { figure, marksIn, motifFor, type Motif } from "./figure";
import { seedOf } from "./spine";

const FIELD = { width: 86, height: 50 };
const MOTIFS: Motif[] = ["frames", "rays", "steps", "slices", "dots", "ripples", "grooves", "waves", "lines", "windows"];
const LENGTHS = [1, 6, 14, 30, 95, 360, 3600, 12000];

describe("a figure", () => {
  it.each(MOTIFS)("counts out the length of the piece: %s", (motif) => {
    for (const minutes of LENGTHS) {
      const { marks } = figure({ minutes, seed: 7 }, motif, FIELD);
      expect(marks).toHaveLength(marksIn(minutes));
      expect(marks.map((m) => m.d).join("")).not.toMatch(/NaN|Infinity|undefined/);
    }
  });

  it("is one mark for ten minutes, and never none", () => {
    expect(marksIn(1)).toBe(1);
    expect(marksIn(360)).toBe(36);
    // sixty-odd hours and up are counted in hours
    expect(marksIn(12000)).toBe(200);
  });

  it("draws nothing for a piece nobody has timed: there is nothing to count", () => {
    expect(figure({ minutes: null, seed: 7 }, "dots", FIELD).marks).toEqual([]);
  });

  it("is the same twice", () => {
    expect(figure({ minutes: 95, seed: 7 }, "waves", FIELD)).toEqual(figure({ minutes: 95, seed: 7 }, "waves", FIELD));
  });
});

describe("the figure a piece has", () => {
  const film = (id: string, minutes: number | null = 100) => motifFor({ kind: "film", seed: seedOf(id), minutes });
  const some = Array.from({ length: 200 }, (_, i) => `https://example.com/film/${i}`);

  it("is any one of those that suit a film, and none is much commoner than the rest", () => {
    const dealt = new Map<Motif, number>();
    for (const id of some) dealt.set(film(id), (dealt.get(film(id)) ?? 0) + 1);
    expect([...dealt.keys()].sort()).toEqual(["frames", "rays", "slices", "steps"]);
    expect(Math.max(...dealt.values())).toBeLessThan(200 / 3);
  });

  it("is not one that is only an oblong until there is more of it, for a short thing", () => {
    for (const id of some) expect(["steps", "windows", "lines"]).not.toContain(film(id, 6));
  });
});
