import { describe, expect, it } from "vitest";
import { getCanon } from "./canon";
import type { Entry, Kind, Weight } from "./schema";
import { atRest, draw, hoursIn, layOut, listScaleFor, MEASURE, NOMINAL, pileScaleFor, scaleFor, SLIVER, smallerThan, yardstick } from "./spine";

const piece = (id: string, runtime?: string, weight: Weight = 2, kind: Kind = "youtube"): Entry => ({
  work: { id, kind, title: `the one called ${id}`, url: `https://example.com/${id}`, runtime: runtime ?? "???" },
  why: "because.",
  weight,
  highlighted: false,
});
const byWeight = (entries: readonly Entry[]) => ([3, 2, 1] as const).map((w) => entries.filter((e) => e.weight === w));

describe("drawing a piece", () => {
  it("keeps red for what changed you, whatever it is bound in", () => {
    expect(draw(piece("a", "2h", 3, "film")).cloth).toBe("red");
    expect(draw(piece("a", "2h", 2, "film")).cloth).toBe("film");
    expect(draw(piece("a", "2h", 1, "music")).cloth).toBe("record");
  });

  it("leaves anything nobody has timed in its brown paper, changed you or not", () => {
    const untimed = draw(piece("a", undefined, 3, "film"));
    expect(untimed).toMatchObject({ cloth: "wrap", minutes: null, film: false });
  });

  it("draws the same piece the same way every time", () => {
    expect(draw(piece("a", "6m"))).toEqual(draw(piece("a", "6m")));
    expect(draw(piece("a", "6m")).seed).not.toBe(draw(piece("b", "6m")).seed);
  });
});

describe("the shelf", () => {
  const shelves = byWeight(getCanon("tumelo")?.entries ?? []);
  const scale = scaleFor(shelves);

  it("has something on it", () => expect(shelves.map((s) => s.length)).toEqual([8, 7, 1]));

  it("makes every piece exactly as thick as it is long", () => {
    for (const shelf of shelves) {
      for (const p of layOut(shelf, { scale }).pieces) expect(p.thick).toBeCloseTo((p.minutes ?? NOMINAL) * scale, 6);
    }
  });

  it("keeps to the order it was given, touching, and never off the end", () => {
    for (const shelf of shelves) {
      const { pieces, rows } = layOut(shelf, { scale });
      expect(pieces.map((p) => p.id)).toEqual(shelf.map((e) => e.work.id));
      rows.forEach((row, i) => {
        const on = pieces.filter((p) => p.row === i);
        expect(row.long).toBeLessThanOrEqual(MEASURE + 0.01);
        on.forEach((p, j) => expect(p.x).toBeCloseTo(on.slice(0, j).reduce((sum, q) => sum + q.thick, 0), 6));
      });
    }
  });

  it("starts another row rather than cutting a piece in two", () => {
    const { pieces, rows } = layOut([piece("a", "3h"), piece("b", "3h"), piece("c", "3h")], { scale: 5 });
    expect(rows).toHaveLength(3);
    expect(pieces.map((p) => [p.row, p.x])).toEqual([[0, 0], [1, 0], [2, 0]]);
  });

  it("draws one short thing large, and a series no longer than the shelf", () => {
    expect(scaleFor([[piece("a", "6m")]])).toBe(12);
    const wire = [piece("wire", "60h"), piece("b", "10m")];
    const { pieces, rows } = layOut(wire, { scale: scaleFor([wire]) });
    expect(pieces[0]?.thick).toBeLessThanOrEqual(MEASURE + 0.01);
    expect(rows.length).toBeLessThanOrEqual(2);
  });

  it("keeps a crowded pile to a sensible length on a phone", () => {
    const many = Array.from({ length: 12 }, (_, i) => piece(`p${i}`, "1h 30m"));
    expect(pileScaleFor([many]) * 12 * 90).toBeLessThanOrEqual(1000);
  });

  it("lists a six minute video as a thing, and a sixty hour series as a brick", () => {
    expect(listScaleFor([piece("a", "6m")]) * 6).toBeGreaterThan(20);
    expect(listScaleFor([piece("a", "6m"), piece("b", "60h")]) * 3600).toBeLessThanOrEqual(330);
    // nothing in it at all is still a number
    expect(listScaleFor([])).toBeGreaterThan(0);
  });

  it("offers a length to judge the list by that is long enough to see", () => {
    expect(yardstick(0.9)).toEqual({ minutes: 60, said: "an hour" });
    for (const scale of [6, 2.6, 1.2, 0.6, 0.25, 0.09]) expect(yardstick(scale).minutes * scale).toBeGreaterThanOrEqual(40);
  });

  it("counts what has been timed, and says how much has not", () => {
    const { total, untimed } = layOut([piece("a", "1h"), piece("b"), piece("c", "30m"), piece("d")], { scale: 2 });
    expect({ total, untimed }).toEqual({ total: 90, untimed: 2 });
  });
});

describe("the ruler", () => {
  it("does not let time pass under a piece nobody has timed", () => {
    const { pieces, rows } = layOut([piece("a", "1h"), piece("b"), piece("c", "2h")], { scale: 2 });
    const second = rows[0]?.ticks.find((t) => t.label === "1h");
    // the second hour starts where the third piece does, not an hour's width along
    expect(second?.x).toBe(pieces[2]?.x);
  });

  it("leaves its labels room", () => {
    for (const scale of [12, 5, 2.4, 1.7, 0.8, 0.25]) {
      const ticks = layOut([piece("a", "9h")], { scale, measure: 1e6 }).rows[0]?.ticks ?? [];
      ticks.slice(1).forEach((t, i) => expect(t.x - (ticks[i]?.x ?? 0)).toBeGreaterThanOrEqual(60));
    }
  });

  it("never writes an hour where it would run out of the piece it is on", () => {
    const { pieces } = layOut([piece("a", "50m"), piece("b", "15m"), piece("c", "3h")], { scale: 1.2 });
    for (const p of pieces) {
      for (const hour of hoursIn(p, 1.2)) {
        if (hour.side === "under") expect(((p.minutes ?? 0) - hour.at) * 1.2).toBeGreaterThanOrEqual(16);
        if (hour.side === "over") expect(hour.at * 1.2).toBeGreaterThanOrEqual(16);
      }
    }
  });

  it("does not mark every hour of a pile that is nothing but the longest things there can be", () => {
    for (const many of [1, 5, 16, 60]) {
      const pile = Array.from({ length: many }, (_, i) => piece(`p${i}`, "500h"));
      const scale = pileScaleFor([pile]);
      const marks = layOut(pile, { scale: scaleFor([pile]) }).pieces.reduce((sum, p) => sum + hoursIn(p, scale).length, 0);
      expect(marks, `${many} of them`).toBeLessThanOrEqual(Math.max(50, many * 2));
    }
  });
});

describe("a piece too thin to letter", () => {
  const thin = Array.from({ length: 30 }, (_, i) => piece(`t${i}`, `${2 + (i % 4)}m`));

  it("has its title over it, and no two of those touch", () => {
    const { pieces } = layOut(thin, { scale: 2 });
    expect(pieces.every((p) => p.sliver && p.thick < SLIVER)).toBe(true);
    const middles = pieces.flatMap((p) => (p.label ? [p.x + p.thick / 2 + p.label.aside] : []));
    expect(middles.length).toBeGreaterThan(3);
    // nor does the first hang off the end of the shelf
    expect(middles[0]).toBeGreaterThanOrEqual(5);
    middles.slice(1).forEach((x, i) => expect(x - (middles[i] ?? 0)).toBeGreaterThanOrEqual(15));
  });

  it("borrows room to be hit in, but never the middle of what is next to it", () => {
    const { pieces } = layOut(thin, { scale: 2 });
    pieces.forEach((p, i) => {
      const after = pieces[i + 1];
      const before = pieces[i - 1];
      if (after) expect(p.reach[1]).toBeLessThan(after.thick / 2);
      if (before) expect(p.reach[0]).toBeLessThan(before.thick / 2);
    });
  });

  it("makes the shelf tall enough for the titles standing on it", () => {
    const { pieces, rows } = layOut(thin, { scale: 2 });
    for (const p of pieces) if (p.label) expect(p.label.at + p.label.long).toBeLessThanOrEqual(rows[p.row]?.high ?? 0);
    // and with the titles left out, for all the pieces themselves
    for (const p of pieces) expect(p.tall).toBeLessThan((rows[p.row]?.high ?? 0) - (rows[p.row]?.titles ?? 0) + (rows[p.row - 1]?.titles ?? 0));
  });
});

it("takes off the shelf the one its owner marked, or the first", () => {
  const [a, b] = [piece("a"), piece("b")];
  expect(atRest([a, b])).toBe(a);
  expect(atRest([a, { ...b, highlighted: true }])?.work.id).toBe("b");
  expect(atRest([])).toBeUndefined();
});

describe("drawing a small canon smaller, so that all of it is on one board", () => {
  it("stops before anything that had its title on it would lose it", () => {
    const few = [piece("a", "18m"), piece("b", "1h 38m"), piece("c", "1h")];
    const largest = scaleFor([[few[0]!], [few[1]!], [few[2]!]]);
    const smaller = smallerThan(largest, few);
    expect(smaller.length).toBeGreaterThan(0);
    for (const scale of smaller) {
      expect(scale).toBeLessThan(largest);
      expect(layOut(few, { scale }).pieces.some((p) => p.sliver)).toBe(false);
    }
  });

  it("does not hold the rest up for one that never had room", () => {
    const largest = scaleFor([[piece("a", "2h"), piece("b", "1m")]]);
    expect(smallerThan(largest, [piece("a", "2h"), piece("b", "1m")]).length).toBeGreaterThan(0);
  });
});
