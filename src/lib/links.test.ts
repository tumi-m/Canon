import { describe, expect, it } from "vitest";
import { canonicalUrl, rearrange, STEP, type Placed } from "./links";

describe("one address per thing", () => {
  it("knows a video however it was shared", () => {
    const one = "https://www.youtube.com/watch?v=THjekE5p2aw";
    for (const shared of [
      "https://www.youtube.com/watch?v=THjekE5p2aw",
      "https://youtu.be/THjekE5p2aw?si=abc123",
      "https://m.youtube.com/watch?v=THjekE5p2aw&feature=share&t=42s",
      "http://youtube.com/shorts/THjekE5p2aw",
      "https://www.youtube.com/watch?list=PL1&v=THjekE5p2aw",
    ]) {
      expect(canonicalUrl(shared), shared).toBe(one);
    }
  });

  it("drops who sent it, and keeps what it points at", () => {
    expect(canonicalUrl("http://Example.com/an-essay/?utm_source=x&id=7&fbclid=y#part-two")).toBe(
      "https://example.com/an-essay?id=7",
    );
    expect(canonicalUrl("https://example.com/?b=2&a=1")).toBe("https://example.com/?a=1&b=2");
    expect(canonicalUrl("https://me:secret@example.com/x")).toBe("https://example.com/x");
  });

  it("is settled: the address of an address is itself", () => {
    for (const url of ["https://en.wikipedia.org/wiki/Senna_(film)", "https://example.com/", "https://example.com:8443/a?b=c"]) {
      expect(canonicalUrl(canonicalUrl(url))).toBe(canonicalUrl(url));
    }
  });
});

/** the shelf after the rewrites, read left to right */
const read = (current: readonly Placed[], moves: readonly Placed[]) => {
  const moved = new Map(moves.map((m) => [m.id, m.position]));
  return current
    .map((p) => ({ id: p.id, position: moved.get(p.id) ?? p.position }))
    .sort((a, b) => a.position - b.position)
    .map((p) => p.id);
};
const shelf = (ids: string, step = STEP): Placed[] => [...ids].map((id, i) => ({ id, position: (i + 1) * step }));

describe("rearranging a shelf", () => {
  it("rewrites nothing when nothing moved", () => {
    expect(rearrange(shelf("abcd"), [..."abcd"])).toEqual([]);
  });

  it("rewrites one row when one piece moved, wherever it went", () => {
    for (const wanted of ["bacd", "bcda", "dabc", "acbd"]) {
      const moves = rearrange(shelf("abcd"), [...wanted]);
      expect(moves, wanted).toHaveLength(1);
      expect(read(shelf("abcd"), moves)).toEqual([...wanted]);
    }
  });

  it("numbers the shelf afresh when there is no room left between neighbours", () => {
    const tight = shelf("abcd", 1);
    const moves = rearrange(tight, [..."adbc"]);
    expect(read(tight, moves)).toEqual([..."adbc"]);
  });

  it("copes with a shelf where everything sits at the same place", () => {
    const flat = [..."abc"].map((id) => ({ id, position: 0 }));
    expect(read(flat, rearrange(flat, [..."cab"]))).toEqual([..."cab"]);
  });

  it("keeps a piece the list did not mention, and ignores one that is not there", () => {
    const moves = rearrange(shelf("abcd"), ["d", "zz", "a", "a"]);
    expect(read(shelf("abcd"), moves)).toEqual([..."dabc"]);
  });

  it("always reads in the order asked for, over every order of six", () => {
    const permute = (s: string): string[] =>
      s.length < 2 ? [s] : [...s].flatMap((c, i) => permute(s.slice(0, i) + s.slice(i + 1)).map((rest) => c + rest));
    for (const step of [1, 2, 7, STEP]) {
      for (const wanted of permute("abcdef")) {
        const moves = rearrange(shelf("abcdef", step), [...wanted]);
        const after = read(shelf("abcdef", step), moves);
        if (after.join("") !== wanted) throw new Error(`step ${step}: wanted ${wanted}, got ${after.join("")}`);
        for (const m of moves) if (!Number.isInteger(m.position)) throw new Error(`not whole: ${m.position}`);
      }
    }
  });
});
