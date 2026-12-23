import { describe, expect, it } from "vitest";
import { newLinkSchema } from "./drafts";
import {
  after,
  anchorOf,
  arriving,
  asKept,
  changedFrom,
  isOn,
  isPending,
  isUnnamed,
  linkFrom,
  moved,
  movedIn,
  placeOf,
  returned,
  sayMoved,
  type Change,
  type Held,
  startingScale,
  NEXT,
} from "./keeping";
import type { Weight } from "./schema";
import type { Kept } from "./shelf";
import { layOut, MEASURE } from "./spine";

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

  it("lets go of a piece that never got there, and of nothing else that goes by the same name", () => {
    const entry = arriving(link, 1);
    const gone: Change = { do: "give up", id: entry.id };
    expect(after([...shelf, entry], gone)).toEqual(shelf);
    // saved by now, or a second try at the same link while the first is still on its way
    for (const id of ["entry-z", arriving(link, 2).id]) {
      const there = [...shelf, { ...entry, id }];
      expect(after(there, gone)).toEqual(there);
    }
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

describe("putting back a piece that was taken off", () => {
  const off = (work: string) => shelf.filter((e) => e.work.id !== work);
  const back = (now: readonly Kept[], work: string) => returned(now, shelf.find((e) => e.work.id === work)!, shelf).join("");

  it("is exactly where it was, if nothing else has moved", () => {
    for (const { work } of shelf) expect(back(off(work.id), work.id), work.id).toBe("abcde");
  });

  it("leaves alone whatever was moved in the meantime", () => {
    // e was brought to the front while b was off: b used to come back and send it to the end again
    const now = after(off("b"), { do: "order", works: ["e", "a", "c", "d"] });
    expect(back(now, "b")).toBe("eacbd");
    // it follows the one it came after
    const then = after(off("d"), { do: "order", works: ["a", "c", "e", "b"] });
    expect(back(then, "d")).toBe("acebd");
  });

  it("goes by its own shelf, whatever has been done on another", () => {
    // c is red and b is not: b has gone to the end of its own shelf, past e, and c still belongs straight after a
    const now = after(off("c"), { do: "order", works: ["a", "d", "e", "b"] });
    expect(back(now, "c")).toBe("acdeb");
  });

  it("does not need what was beside it to be there still, or anything at all", () => {
    expect(back(off("b").filter((e) => e.work.id !== "d"), "b")).toBe("acbe");
    expect(back([], "b")).toBe("b");
    // and one that has been added since stays where it is
    expect(back([...off("e"), piece("z")], "e")).toBe("abcdez");
  });
});

describe("moving drafts in", () => {
  const said = (url: string, why: string) => newLinkSchema.parse({ url: `https://example.com/${url}`, title: url, why, weight: 3 });
  const keeps = (index: number, url: string, why: string) => ({ index, kept: { ...arriving(said(url, why), 9), id: `entry-${index}` } });

  it("clears a draft only when what was written in it is on the shelf", () => {
    // the second was there already with other words, and the third is a second try at the first
    const links = [said("one", "first line"), said("two", "all evening"), said("one", "second line"), said("four", "it is")];
    const came = [keeps(0, "one", "first line"), keeps(1, "two", "short why"), keeps(2, "one", "first line")];
    const { made, stays } = movedIn(links, came);
    expect(made).toEqual([0]);
    expect(stays.get(1)).toBe("that one is on your shelf already, with other words: “short why”");
    expect(stays.get(2)).toContain("“first line”");
    expect(stays.get(3)).toBe("this one would not go on the shelf.");
    expect(sayMoved(made.length, links.length)).toBe("one of them is on the shelf.");
  });

  it("clears one that was there already, word for word", () => {
    expect(movedIn([said("one", "it is")], [keeps(0, "one", "it is")])).toEqual({ made: [0], stays: new Map() });
  });

  it("keeps one the shelf would not say anything about", () => {
    expect(movedIn([said("one", "it is")], [{ index: 0, kept: null }]).made).toEqual([]);
  });

  it("keeps one the shelf calls something else, whatever the words", () => {
    const there = keeps(0, "one", "it is");
    const called = { ...there, kept: { ...there.kept, work: { ...there.kept.work, title: "uno" } } };
    const { made, stays } = movedIn([said("one", "it is")], [called]);
    expect([made, stays.get(0)]).toEqual([[], "that one is on your shelf already, called “uno”"]);
  });

  it("keeps one that is in another paper there, or marked there and not here", () => {
    const draft = { ...said("one", "it is"), highlighted: true };
    const there = (weight: Weight, highlighted: boolean) => [{ index: 0, kept: { ...keeps(0, "one", "it is").kept, weight, highlighted } }];
    expect(movedIn([draft], there(3, true)).made).toEqual([0]);
    for (const other of [there(1, false), there(3, false), there(2, true)]) {
      const { made, stays } = movedIn([draft], other);
      expect(made).toEqual([]);
      expect(stays.get(0)).toContain("that one is on your shelf already, ");
    }
  });

  it("says how many", () => {
    expect(sayMoved(0, 3)).toBeNull();
    expect(sayMoved(1, 1)).toBe("it is on the shelf.");
    expect(sayMoved(2, 2)).toBe("both are on the shelf.");
    expect(sayMoved(3, 3)).toBe("all three are on the shelf.");
    expect(sayMoved(1, 2)).toBe("one of them is on the shelf.");
  });
});

describe("what an address points at a piece by", () => {
  it("is never the name a new one goes by until it is saved", () => {
    const coming: Held = arriving(link, 1);
    expect(isUnnamed(coming)).toBe(true);
    const saved: Held = { ...coming, id: "entry-z", anchor: "z" };
    expect([isUnnamed(saved), anchorOf(saved)]).toEqual([false, "z"]);
    // and for everything that was here when the page came, its own
    expect([isUnnamed(shelf[0]!), anchorOf(shelf[0]!)]).toEqual([false, "a"]);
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
    // a length from before anybody checked them, which nobody can read. it can still be put back on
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

describe("a piece that is on the shelf already", () => {
  const film = newLinkSchema.parse({ url: "https://example.com/film", title: "a film", why: "it is", weight: 3, runtime: "95m", kind: "film" });
  const kept = (work: Partial<Kept["work"]> = {}, more: Partial<Kept> = {}) => ({ ...arriving(film, 1), ...more, work: { ...arriving(film, 1).work, ...work } });

  it("has nothing to say when it says the same", () => {
    expect(asKept(film, kept({ runtime: "1hr 35m" }))).toBeNull();
    // nothing was said, so nothing was lost
    expect(asKept({ ...film, runtime: undefined, kind: undefined }, kept({ runtime: "2h", kind: "tv" }))).toBeNull();
  });

  it("says what it has instead, whichever of it that is", () => {
    const already = "that one is on your shelf already, ";
    expect(asKept(film, kept({ runtime: "9h" }))).toBe(`${already}9h long and not 1h 35m`);
    expect(asKept(film, kept({ runtime: "—" }))).toBe(`${already}with no length and not 1h 35m`);
    expect(asKept(film, kept({}, { weight: 1 }))).toBe(`${already}in “solid” paper and not “changed me”`);
    expect(asKept(film, kept({}, { highlighted: true }))).toBe(`${already}marked as one you keep going back to`);
    expect(asKept({ ...film, highlighted: true }, kept())).toBe(`${already}not marked as one you keep going back to`);
    expect(asKept(film, kept({ title: "other", runtime: "9h", kind: "tv" }, { weight: 2, why: "it was" }))).toBe(
      `${already}called “other”, 9h long and not 1h 35m, down as a series, in “great” paper and not “changed me”, with other words: “it was”`,
    );
  });
});

describe("a shelf somebody is starting", () => {
  const of = (...lengths: string[]) => lengths.map((runtime, i) => ({ ...piece(`p${i}`), work: { ...piece(`p${i}`).work, runtime } }));
  const last = (entries: readonly Kept[]) => layOut(entries, { scale: startingScale(entries).scale }).rows.at(-1)!.long;

  it("is a book and not a wall with one thing on it, however long that is, and has room beside it for the next", () => {
    for (const length of ["2m", "6m", "1h 47m", "9h", "40h", "—"]) {
      const one = of(length);
      expect(startingScale(one).room, length).toBe(true);
      expect(last(one), length).toBeLessThanOrEqual(MEASURE - NEXT);
      expect(last(one), length).toBeGreaterThan(20);
    }
    expect(last(of("1h 47m"))).toBeLessThanOrEqual(300);
  });

  it("stays on one board for as long as it can, and keeps the place after the last", () => {
    for (let many = 2; many <= 12; many += 1) {
      const some = of(...Array.from({ length: many }, (_, i) => `${20 + i * 15}m`));
      const { scale, room } = startingScale(some);
      expect(layOut(some, { scale }).rows.length, `${many}`).toBe(1);
      expect(room).toBe(true);
    }
  });

  it("draws two hundred things, and one that is longer than any board", () => {
    const many = of(...Array.from({ length: 200 }, (_, i) => `${3 + ((i * 37) % 140)}m`));
    expect(layOut(many, { scale: startingScale(many).scale }).rows.length).toBeLessThanOrEqual(6);
    const endless = startingScale(of("500h"));
    expect(500 * 60 * endless.scale).toBeLessThanOrEqual(MEASURE);
  });
});
