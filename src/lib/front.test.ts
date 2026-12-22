import { describe, expect, it } from "vitest";
import { isUnderLede, LEDE, OUT, shown } from "./front";
import { LABEL, layOut, MEASURE } from "./spine";
import { totalMinutes } from "./runtime";

describe("the shelf on the front page", () => {
  const { entries } = shown();
  const shelf = layOut(entries, { scale: MEASURE / totalMinutes(entries.map((e) => e.work.runtime)) });

  it("is one row, from one edge to the other, with every piece on it", () => {
    expect(shelf.rows).toHaveLength(1);
    expect(shelf.rows[0]?.long).toBeCloseTo(MEASURE, 5);
    expect(shelf.pieces.some((p) => p.id === OUT)).toBe(true);
  });

  const thin = shelf.pieces.filter((p) => p.sliver);
  const middle = (p: { x: number; thick: number }) => (p.x + p.thick / 2) / MEASURE;

  it("stands every title too thin for its spine on the wall over it, whole, and well apart", () => {
    expect(thin.length).toBeGreaterThan(0);
    for (const p of thin) {
      expect(p.label, `${p.id} has nowhere to put its title`).not.toBeNull();
      // just over its own spine and not leaning off it
      expect(p.label?.at, p.id).toBeCloseTo(p.tall + LABEL.gap, 5);
      expect(p.label?.aside, p.id).toBe(0);
      expect(p.label?.long, `${p.id} is cut short`).toBeLessThan(LABEL.most);
    }
    // 120px of a window 1440 wide
    thin.slice(1).forEach((p, i) => expect(middle(p) - middle(thin[i]!), p.id).toBeGreaterThan(120 / 1440));
  });

  it("keeps them out of the headline, and lets one stand under what is beside it", () => {
    // page.module.css: the headline ends by 60vw, and the shelf keeps clear of whatever is under the rest
    for (const p of thin) expect(middle(p), p.id).toBeGreaterThan(0.61);
    const beside = thin.filter((p) => !isUnderLede(p));
    for (const p of beside) expect(middle(p) < LEDE[0] - 0.01 || middle(p) > LEDE[1] + 0.01, p.id).toBe(true);
    expect(thin.length - beside.length).toBe(1);
  });

  it("puts no two of them bound alike side by side", () => {
    shelf.pieces.slice(1).forEach((p, i) => expect([p.cloth, p.shade], p.id).not.toEqual([shelf.pieces[i]?.cloth, shelf.pieces[i]?.shade]));
  });
});
