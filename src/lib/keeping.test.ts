import { describe, expect, it } from "vitest";
import { newLinkSchema } from "./drafts";
import { after, arriving, asKept, changedFrom, isOn, isPending, linkFrom, moved, placeOf, type Change } from "./keeping";
import type { Weight } from "./schema";
import type { Kept } from "./shelf";

const piece = (id: string, weight: Weight = 2): Kept => ({
  id: `entry-${id}`,
  work: { id, kind: "film", title: `piece ${id}`, url: `https://example.com/${id}`, runtime: "1h 40m" },
  why: `because ${id}`,
  weight,
  highlighted: false,
});
const works = (entries: readonly Kept[]) => entries.map((e) => e.work.id).join("");
const shelf = [piece("a", 3), piece("b"), piece("c", 3), piece("d"), piece("e")];
const link = newLinkSchema.parse({ url: "https://youtu.be/THjekE5p2aw?si=x", title: "second sky", why: "it is", weight: 3 });

describe("after a change", () => {
  const changes: Change[] = [
    { do: "add", entry: arriving(link, 1) },
    { do: "say", work: "b", to: { why: "said better", weight: 3, highlighted: true } },
    { do: "take off", work: "c" },
    { do: "order", works: ["e", "d", "c", "b", "a"] },
  ];

  it("comes out the same made twice, as it is when the server's answer already has it", () => {
    for (const change of changes) {
      const once = after(shelf, change);
      expect(once, change.do).not.toEqual(shelf);
      expect(after(once, change), change.do).toEqual(once);
    }
  });

  it("does not add a piece the server has already sent back under its real id", () => {
    const real = { ...arriving(link, 1), id: "entry-z", work: { ...arriving(link, 1).work, id: "z" } };
    expect(after([...shelf, real], { do: "add", entry: arriving(link, 1) })).toEqual([...shelf, real]);
  });

  it("keeps what an order does not mention, after everything it does, in the order it was", () => {
    expect(works(after(shelf, { do: "order", works: ["d", "gone", "a"] }))).toBe("dabce");
  });

  it("puts a piece that was taken off back where it was", () => {
    const off = after(shelf, { do: "take off", work: "b" });
    const back = after(after(off, { do: "add", entry: shelf[1]! }), { do: "order", works: ["a", "b", "c", "d", "e"] });
    expect(back).toEqual(shelf);
  });
});

describe("what was changed about a piece", () => {
  const was = { why: "it is", weight: 3, highlighted: true } as const;

  it("is only what is different from when they began", () => {
    expect(changedFrom(was, { ...was, why: "said better" })).toEqual({ why: "said better" });
    expect(changedFrom(was, { ...was, why: " it is " })).toEqual({});
    // the mark goes with the paper it is on: half of that is not something anybody chose
    expect(changedFrom(was, { ...was, highlighted: false })).toEqual({ weight: 3, highlighted: false });
    expect(changedFrom(was, { ...was, weight: 2, highlighted: false })).toEqual({ weight: 2, highlighted: false });
  });

  it("leaves everything else about it as it is by now", () => {
    const elsewhere = after(shelf, { do: "say", work: "a", to: { weight: 1, highlighted: false } });
    expect(after(elsewhere, { do: "say", work: "a", to: { why: "said better" } })[0]).toMatchObject({ why: "said better", weight: 1 });
  });
});

describe("moving a piece", () => {
  it("goes past its neighbour on its own shelf, over anything on another", () => {
    expect(moved(shelf, "c", 0).join("")).toBe("cabde");
    expect(moved(shelf, "d", 0).join("")).toBe("adbce");
    expect(moved(shelf, "b", 1).join("")).toBe("acdbe");
    expect(moved(shelf, "b", 2).join("")).toBe("acdeb");
  });

  it("stops at either end, and leaves a piece on its own alone", () => {
    expect(moved(shelf, "e", 9).join("")).toBe("abcde");
    expect(moved(shelf, "b", -1).join("")).toBe("abcde");
    expect(moved(shelf, "d", 1).join("")).toBe("abcde");
    expect(moved([piece("a", 3), piece("b")], "a", 1).join("")).toBe("ab");
    expect(moved(shelf, "nobody", 0).join("")).toBe("abcde");
  });

  it("knows where on its shelf a piece is", () => {
    expect(placeOf(shelf, "d")).toEqual({ at: 1, of: 3 });
    expect(placeOf(shelf, "nobody")).toBeNull();
  });
});

describe("a link and the piece it becomes", () => {
  it("looks the way it will once it is saved", () => {
    const entry = arriving(link, 7);
    expect(isPending(entry)).toBe(true);
    expect(entry.work).toMatchObject({ kind: "youtube", youtubeId: "THjekE5p2aw", url: "https://www.youtube.com/watch?v=THjekE5p2aw", runtime: "—" });
  });

  it("goes back into a link that can be put on again, saying nothing about a length nobody gave", () => {
    expect(newLinkSchema.parse(linkFrom(shelf[0]!))).toMatchObject({ url: "https://example.com/a", title: "piece a", why: "because a", weight: 3, runtime: "1h 40m", kind: "film" });
    expect(linkFrom(arriving(link, 1))).not.toHaveProperty("runtime");
    // whoever put it in the catalogue wrote something nobody can read. it can still be put back on
    const odd = { ...shelf[0]!, work: { ...shelf[0]!.work, runtime: "9999h" } };
    expect(newLinkSchema.safeParse(linkFrom(odd)).success).toBe(true);
  });

  it("is found on the shelf however it was shared", () => {
    expect(isOn(shelf, "http://example.com/a/?utm_source=friend")?.work.id).toBe("a");
    expect(isOn(shelf, "https://example.com/z")).toBeUndefined();
    expect(isOn(shelf, "https://exa")).toBeUndefined();
    expect(isOn(shelf, "not a link")).toBeUndefined();
  });
});

describe("a piece somebody else put in the catalogue first", () => {
  const kept = (work: Partial<Kept["work"]>) => ({ ...arriving(link, 1), work: { ...arriving(link, 1).work, ...work } });
  const film = newLinkSchema.parse({ url: "https://example.com/film", title: "a film", why: "it is", weight: 3, runtime: "95m", kind: "film" });

  it("has nothing to say when they said the same", () => {
    expect(asKept(film, kept({ title: "a film", runtime: "1hr 35m", kind: "film" }))).toBeNull();
    // nothing was said, so nothing was lost
    expect(asKept(link, kept({ runtime: "2h" }))).toBeNull();
    expect(asKept({ ...film, kind: undefined }, kept({ title: "a film", runtime: "95m", kind: "film" }))).toBeNull();
  });

  it("says what stays as it was, whichever of it that is", () => {
    expect(asKept(film, kept({ title: "a film", runtime: "9h", kind: "film" }))).toContain("here: 9h long and not 1h 35m. that cannot");
    expect(asKept(film, kept({ title: "a film", runtime: "—", kind: "film" }))).toContain("here: with no length, so your 1h 35m is not on it. that cannot");
    expect(asKept(film, kept({ title: "other", runtime: "9h", kind: "tv" }))).toContain("here: called “other”, 9h long and not 1h 35m, down as a series. that cannot");
  });
});
