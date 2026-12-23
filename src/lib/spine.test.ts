import { describe, expect, it } from "vitest";
import { getCanon } from "./canon";
import type { Entry, Kind, Weight } from "./schema";
import { typeset } from "./lettering";
import {
  atRest,
  draw,
  filling,
  hoursIn,
  LABEL,
  layOut,
  lettered,
  listScaleFor,
  MEASURE,
  NOMINAL,
  pileScaleFor,
  scaleFor,
  smallerThan,
  TALL,
  tieAt,
  yardstick,
} from "./spine";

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

  it("never stands two of a height side by side, or they read as one", () => {
    for (const shelf of [...shelves, Array.from({ length: 40 }, (_, i) => piece(`p${i}`, "20m", 3))]) {
      const { pieces } = layOut(shelf, { scale });
      pieces.slice(1).forEach((p, i) => p.row === pieces[i]!.row && expect(Math.abs(p.plain - pieces[i]!.plain), p.id).toBeGreaterThanOrEqual(11.99));
    }
  });

  it("runs from one margin to the other once it is most of the way there, and is left alone when it is not", () => {
    const most = [[piece("a", "6h"), piece("b", "5h")], [piece("c", "1h")]];
    const scale = filling(1.7, most);
    expect(layOut(most[0]!, { scale }).rows[0]?.long).toBeCloseTo(MEASURE, 6);
    expect(filling(1.7, [[piece("a", "2h")]])).toBe(1.7);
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

  it("leaves its labels room, and marks every division between them, all of a size", () => {
    for (const scale of [12, 5, 2.4, 1.7, 0.8, 0.25]) {
      const ticks = layOut([piece("a", "9h")], { scale, measure: 1e6 }).rows[0]?.ticks ?? [];
      const said = ticks.filter((t) => t.label);
      said.slice(1).forEach((t, i) => expect(t.x - (said[i]?.x ?? 0)).toBeGreaterThanOrEqual(60));
      const apart = ticks[1]!.x;
      ticks.forEach((t, i) => expect(t.x).toBeCloseTo(i * apart, 6));
      expect(9 * 60 * scale - ticks.at(-1)!.x).toBeLessThanOrEqual(apart + 0.01);
    }
  });

  it("goes on being one ruler across a whole shelf, whatever stands on it", () => {
    for (const shelf of byWeight(getCanon("tumelo")?.entries ?? [])) {
      const { rows, total } = layOut(shelf, { scale: 1.7 });
      const hours = rows.flatMap((r) => r.ticks).filter((t) => t.label);
      expect(hours).toHaveLength(Math.ceil(total / 60));
      if (rows.length === 1) hours.forEach((t, i) => expect(t.x).toBeCloseTo(i * 60 * 1.7, 6));
    }
  });

  it("never drops an hour beside a pile: it is marked, and only goes unsaid where there is no room to say it", () => {
    const { pieces, total } = layOut([piece("a", "50m"), piece("b", "15m"), piece("c", "3h"), piece("d", "58m")], { scale: 1.2 });
    const hours = pieces.flatMap((p) => hoursIn(p, 1.2).map((hour) => ({ ...hour, gone: p.from + hour.at, left: ((p.minutes ?? 0) - hour.at) * 1.2 })));
    expect(hours.map((hour) => hour.gone)).toEqual(Array.from({ length: Math.ceil(total / 60) }, (_, i) => i * 60));
    for (const hour of hours) expect(hour.said, hour.label).toBe(hour.left >= 17);
    // the ruler may go on past the end of the piece, and then there is room again
    const b = pieces[1]!;
    expect(hoursIn(b, 1.2)[0]?.said).toBe(false);
    expect(hoursIn(b, 1.2, 40)[0]?.said).toBe(true);
  });

  it("carries on down to a sleeve without going through a figure", () => {
    const ticks = [0, 60, 120].map((minutes) => ({ x: minutes * 2, label: `${minutes / 60}h` }));
    const clear = (x: number) => ticks.every((t) => x <= t.x + 1 || x >= t.x + 24);
    for (const [x, thick] of [[0, 12], [0, 40], [10, 220], [112, 20], [118, 60], [235, 90]] as const) {
      const at = tieAt({ x, thick }, ticks);
      expect(at, `${x}, ${thick}`).toBeGreaterThanOrEqual(x);
      expect(at, `${x}, ${thick}`).toBeLessThanOrEqual(x + thick);
      expect(clear(at), `${x}, ${thick}: ${at}`).toBe(true);
    }
    // and no further along than its sleeve is
    expect(tieAt({ x: 0, thick: 900 }, [], 300)).toBe(300);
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

  type Laid = ReturnType<typeof layOut>["pieces"][number];
  /** the ground a flying title covers */
  const flag = (p: Laid) => {
    const { at, long, side, lines } = p.label!;
    const pole = side === "right" ? p.x + p.thick + LABEL.off : p.x - LABEL.off + p.thick - long;
    return { from: pole, to: pole + long, foot: at, top: at + LABEL.high + (lines.length - 1) * LABEL.leading };
  };

  it("flies its title over what is beside it, whole, and through nobody else's", () => {
    const { pieces } = layOut([...thin.slice(0, 5), piece("wide", "2h"), ...thin.slice(5, 9), piece("wider", "3h")], { scale: 2 });
    const slivers = pieces.filter((p) => p.sliver);
    expect(slivers).toHaveLength(9);
    const flying = slivers.filter((p) => p.label);
    expect(flying.length).toBeGreaterThan(3);
    for (const p of flying) {
      expect(p.label?.lines.join(" ")).toBe(typeset(p.entry.work.title));
      const a = flag(p);
      expect(a.from).toBeGreaterThanOrEqual(0);
      expect(a.to).toBeLessThanOrEqual(MEASURE);
      for (const q of pieces) if (q !== p && q.x < a.to && q.x + q.thick > a.from) expect(a.foot, `${p.id} over ${q.id}`).toBeGreaterThan(q.plain);
      for (const q of flying) {
        const b = flag(q);
        if (q !== p) expect(a.to <= b.from || b.to <= a.from || a.foot >= b.top || b.foot >= a.top, `${p.id} and ${q.id}`).toBe(true);
      }
    }
  });

  it("is anything whose title could not be read on it, and nothing else", () => {
    for (const p of layOut([...thin, piece("a", "14m"), piece("b", "2h")], { scale: 2 }).pieces) {
      expect(p.sliver, p.id).toBe(lettered(p, p.thick, p.plain).set === null);
      if (!p.sliver) expect(p.label, p.id).toBeNull();
    }
  });

  it("does not go up without end, however many of them there are", () => {
    for (const p of layOut(thin, { scale: 2 }).pieces) expect(p.tall).toBeLessThanOrEqual(TALL + LABEL.up);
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
    for (const p of pieces) if (p.label) expect(flag(p).top).toBeLessThanOrEqual(rows[p.row]?.high ?? 0);
    // and with the titles left out, for all the pieces themselves
    for (const p of pieces) expect(p.plain).toBeLessThan((rows[p.row]?.high ?? 0) - (rows[p.row]?.titles ?? 0) + (rows[p.row - 1]?.titles ?? 0));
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
