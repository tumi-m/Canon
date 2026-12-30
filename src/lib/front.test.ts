import { describe, expect, it } from "vitest";
import { OUT, shown } from "./front";
import { LABEL, layOut, MEASURE } from "./spine";
import { typeset } from "./lettering";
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

  it("flies every title too thin for its spine from the top of it, whole", () => {
    expect(thin.length).toBeGreaterThan(0);
    for (const p of thin) {
      expect(p.label, `${p.id} has nowhere to put its title`).not.toBeNull();
      expect(p.label?.lines.join(" "), p.id).toBe(typeset(p.entry.work.title));
      // over its own spine, and not over the edge of the window
      expect(p.label?.at, p.id).toBeGreaterThanOrEqual(p.plain + LABEL.over);
      const end = p.label?.side === "left" ? p.x - LABEL.off - p.label.long : p.x + p.thick + LABEL.off + (p.label?.long ?? 0);
      expect(end, p.id).toBeGreaterThan(0);
      expect(end, p.id).toBeLessThan(MEASURE);
    }
  });

  it("keeps them low: never more than one over another, so none of them gets up among the words", () => {
    const bare = Math.max(...shelf.pieces.map((p) => p.plain));
    // what a piece comes up when it is taken off, a title, and another with what is left between the two
    for (const p of thin) expect(p.tall, p.id).toBeLessThan(bare + LABEL.over + 28 + 2 * (LABEL.high + LABEL.over + 7));
  });

  it("stands something that changed him beside something that did not, all the way along", () => {
    shelf.pieces.slice(1).forEach((p, i) => expect(p.cloth === "red", p.id).not.toBe(shelf.pieces[i]?.cloth === "red"));
  });
});
