import { describe, expect, it } from "vitest";
import { createPace, type Picture } from "./pace";

/** run for `seconds` at whatever pace the machine manages for the picture it is showing */
function run(pace: ReturnType<typeof createPace>, seconds: number, cost: (p: Picture) => number) {
  const changes: Picture[] = [];
  for (let t = 0; t < seconds; ) {
    const elapsed = Math.max(1 / 60, cost(pace.picture));
    t += elapsed;
    const next = pace.frame(elapsed);
    if (next) changes.push(next);
  }
  return changes;
}

describe("the room's pace", () => {
  it("leaves a quick machine alone", () => {
    const pace = createPace({ sharpest: 2, software: false, quality: 2 });
    expect(run(pace, 60, () => 1 / 60)).toEqual([]);
  });

  it("never draws fewer pixels than the screen has, on a graphics card", () => {
    for (const sharpest of [1, 1.5, 2]) {
      const pace = createPace({ sharpest, software: false, quality: 2 });
      run(pace, 120, () => 0.2);
      expect(pace.picture).toEqual({ quality: 0, dpr: 1 });
    }
  });

  it("starts a machine with no graphics card at the size it will end up at, and lets it earn more", () => {
    const pace = createPace({ sharpest: 1, software: true, quality: 0 });
    expect(pace.picture).toEqual({ quality: 0, dpr: 0.6 });
    expect(run(pace, 30, () => 0.2)).toEqual([]);
    run(pace, 60, () => 1 / 60);
    expect(pace.picture.dpr).toBe(1);
    // nor bigger than it was asked for
    expect(createPace({ sharpest: 0.5, software: true, quality: 0 }).picture.dpr).toBe(0.5);
  });

  it("goes gently on a card that has just given up, and still lets it earn its way back", () => {
    // it was handed the whole load again, and gave up again, until the room refused to open
    const pace = createPace({ sharpest: 2, software: false, quality: 0, gently: true });
    expect(pace.picture).toEqual({ quality: 0, dpr: 1 });
    run(pace, 60, () => 1 / 60);
    expect(pace.picture.dpr).toBe(2);
  });

  it("gives up occlusion before sharpness, and sharpness before bloom", () => {
    const pace = createPace({ sharpest: 2, software: false, quality: 2 });
    const changes = run(pace, 60, () => 0.08);
    expect(changes[0]).toEqual({ quality: 1, dpr: 2 });
    expect(changes[1]!.quality).toBe(1);
    expect(changes[1]!.dpr).toBeLessThan(2);
    expect(changes.at(-1)).toEqual({ quality: 0, dpr: 1 });
  });

  it("does not go back and forth over a sharpness it cannot hold", () => {
    const pace = createPace({ sharpest: 2, software: false, quality: 1 });
    // quick at anything under 1.7, hopeless above it
    const changes = run(pace, 120, ({ dpr }) => (dpr > 1.7 ? 0.06 : 1 / 60));
    expect(changes.length).toBeLessThanOrEqual(8);
    // and what it settles on is one it can hold
    expect(pace.picture.dpr).toBeLessThanOrEqual(1.7);
  });

  it("draws more than an ordinary screen has only on a machine with time to spare", () => {
    const quick = createPace({ sharpest: 1, software: false, quality: 2, spare: 1.5 });
    expect(quick.picture.dpr).toBe(1);
    expect(run(quick, 60, () => 1 / 60)).toEqual([{ quality: 2, dpr: 1.5 }]);
    // a screen as dense as that already is left alone
    const dense = createPace({ sharpest: 2, software: false, quality: 2, spare: 1.5 });
    expect(run(dense, 60, () => 1 / 60)).toEqual([]);
  });

  it("gives the extra back before anything else, and does not keep asking for it", () => {
    const pace = createPace({ sharpest: 1, software: false, quality: 2, spare: 1.5 });
    const changes = run(pace, 120, ({ dpr }) => (dpr > 1 ? 1 / 40 : 1 / 60));
    expect(changes.every(({ quality }) => quality === 2)).toBe(true);
    expect(changes.length).toBeLessThanOrEqual(6);
    expect(pace.picture).toEqual({ quality: 2, dpr: 1 });
  });

  it("does not take a hitch for a slow machine", () => {
    const pace = createPace({ sharpest: 2, software: false, quality: 2 });
    let n = 0;
    expect(run(pace, 30, () => (++n % 9 === 0 ? 0.3 : 1 / 60))).toEqual([]);
  });

  it("ignores the time a tab spent in the background", () => {
    const pace = createPace({ sharpest: 2, software: false, quality: 2 });
    run(pace, 3, () => 1 / 60);
    for (let i = 0; i < 40; i++) expect(pace.frame(3600)).toBeNull();
  });

  it("follows the screen when the page is zoomed or moved to another monitor", () => {
    const pace = createPace({ sharpest: 1, software: false, quality: 2 });
    pace.setSharpest(1.5);
    expect(pace.picture.dpr).toBe(1.5);
    pace.setSharpest(1);
    expect(pace.picture.dpr).toBe(1);
  });

  it("keeps what a slow machine managed when the screen changes", () => {
    const pace = createPace({ sharpest: 2, software: false, quality: 1 });
    run(pace, 30, () => 0.2);
    expect(pace.picture.dpr).toBe(1);
    pace.setSharpest(1.5);
    expect(pace.picture.dpr).toBe(1);
    pace.setSharpest(0.8);
    expect(pace.picture.dpr).toBe(0.8);
  });

  it("notices within seconds that a software rasteriser is one", () => {
    const pace = createPace({ sharpest: 1, software: true, quality: 0 });
    run(pace, 15, () => 1.2);
    expect(pace.picture.dpr).toBeLessThan(1);
    run(pace, 60, () => 1.2);
    expect(pace.picture.dpr).toBeCloseTo(0.6);
  });
});
