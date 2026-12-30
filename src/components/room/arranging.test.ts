import { describe, expect, it } from "vitest";
import { NOTHING_MOVED, pieceKey, pieceNames, type Arrangement, type Place } from "@/lib/arrange";
import { getCanon } from "@/lib/canon";
import { DRAFT_PREFIX } from "@/lib/drafts";
import { placeInTier } from "@/lib/keeping";
import type { Entry } from "@/lib/schema";
import { backWhereItWas, caseNow, filing, halfWay, homeOf, indexNow, inRoom, isAsItCame, isInTwo, movedHere, onYou, placing, renamed, shelfWords, shelving, slotAt, slotNamed, standing, theirsOf, whereItIs, withinWalls } from "./arranging";
import { venueById } from "./venues";
import { buildWorld, G, outOf, type Unit, type World } from "./world";

const canon = getCanon("tumelo")!.entries;
const roomOf = (id: Parameters<typeof venueById>[0], entries: readonly Entry[] = canon) => {
  const v = venueById(id);
  return buildWorld(entries, v.shelves, v.furnished, v.standing, v.plan);
};
const den = roomOf("den");
const shelf = (world: World, weight: number, highlighted = false) => world.units.find((u) => u.accepts.weight === weight && u.accepts.highlighted === highlighted)!;
const at = (title: string) => canon.findIndex((e) => e.work.title.startsWith(title));
/** the front of a shelf, `along` it and `down` it from its middle, as a raycaster would say it */
const on = (unit: Unit, along: number, down: number, out = 60) => {
  const { x, z } = outOf({ x: unit.fx, z: unit.fz, rot: unit.rot }, along, out);
  return { x, y: -(unit.fy + down), z };
};
const caseAt = (unit: Unit, i: number, aside = 0) => {
  const s = unit.sleeves[i]!;
  return on(unit, s.left + unit.slot.w / 2 - unit.width / 2 + aside, s.top + unit.slot.h / 2 - unit.height / 2);
};
const draft = (over: Partial<Entry> = {}): Entry => ({
  work: { id: `${DRAFT_PREFIX}a`, kind: "other", title: "one of mine", url: "https://example.com/mine", runtime: "—" },
  why: "because", weight: 2, highlighted: false, ...over,
});

describe("an arrangement with one thing different", () => {
  it("has the thing last, so that it is the one that goes back if two will not both go", () => {
    const a = standing(standing(NOTHING_MOVED, "sofa", { x: 1, z: 2, rot: 3 }), "clock", { x: 4, z: 5, rot: 6 });
    expect(Object.keys(standing(a, "sofa", { x: 7, z: 8, rot: 9 }).furniture)).toEqual(["clock", "sofa"]);
  });
  it("knows a piece however the link to it is written", () => {
    const place = { x: 0, y: 290, z: 0, rot: 0, mount: "stand" } as const;
    const a = placing(NOTHING_MOVED, pieceKey("https://youtu.be/7vWSi44ZTSw"), place);
    expect(a.pieces["https://www.youtube.com/watch?v=7vWSi44ZTSw"]).toEqual(place);
    expect(isAsItCame(a)).toBe(false);
    expect(isAsItCame(shelving(a, pieceKey("https://www.youtube.com/watch?v=7vWSi44ZTSw&t=3")))).toBe(true);
  });
  it("tells a piece of yours from one that was there with the same address", () => {
    const place = { x: 0, y: G.floorY, z: -300, rot: 0, mount: "stand" } as const;
    const all = [...canon, draft({ work: { ...draft().work, url: "https://youtu.be/7vWSi44ZTSw" } })];
    const names = pieceNames(all.map((e) => e.work.url));
    expect(names[canon.length]).toBe(`${names[0]} 2`);
    const v = venueById("den");
    const world = buildWorld(all, v.shelves, v.furnished, v.standing, v.plan, placing(NOTHING_MOVED, names[canon.length]!, place));
    expect(world.loci.filter((l) => l.put).map((l) => l.entry)).toEqual([canon.length]);
    expect(Object.keys(world.arrangement.pieces)).toEqual([names[canon.length]]);
  });
});

describe("a thing in your arms", () => {
  it("stays in the room", () => {
    const sofa = den.movable.find((m) => m.key === "sofa")!;
    const to = withinWalls(sofa, { x: 5000, z: -5000, rot: 90 });
    expect(to.x + sofa.depth / 2).toBeCloseTo(G.roomX);
    expect(to.z - sofa.width / 2).toBeCloseTo(G.backZ);
  });
  it("is further from its middle to you along its length than across it", () => {
    const sofa = { width: 500, depth: 226 };
    expect(halfWay(sofa, 0, 0, 1)).toBeCloseTo(113);
    expect(halfWay(sofa, 0, 1, 0)).toBeCloseTo(250);
    expect(halfWay(sofa, 90, 0, 1)).toBeCloseTo(250);
  });
  it("is not put down round your ankles, unless it is a rug", () => {
    const sofa = { width: 500, depth: 226 };
    expect(onYou(sofa, { x: 0, z: 0, rot: 0 }, { x: 0, z: 200 })).toBe(true);
    expect(onYou(sofa, { x: 0, z: 0, rot: 0 }, { x: 0, z: 220 })).toBe(false);
    expect(onYou({ ...sofa, flat: true }, { x: 0, z: 0, rot: 0 }, { x: 0, z: 0 })).toBe(false);
  });
});

describe("pointing at a shelf", () => {
  const good = shelf(den, 2);
  it("is on it, and between the cases either side of there", () => {
    for (let i = 0; i < good.sleeves.length; i++) {
      expect(slotAt(den, den, caseAt(good, i, -20))).toMatchObject({ unit: { key: good.key }, at: i });
      expect(slotAt(den, den, caseAt(good, i, 20))).toMatchObject({ unit: { key: good.key }, at: i + 1 });
    }
  });
  it("counts the gap a piece has left", () => {
    const place = { x: 0, y: G.floorY, z: 0, rot: 0, mount: "stand" } as const;
    const v = venueById("den");
    const gone = buildWorld(canon, v.shelves, v.furnished, v.standing, v.plan, placing(NOTHING_MOVED, pieceKey(canon[good.sleeves[0]!.entry]!.work.url), place));
    expect(gone.units.find((u) => u.key === good.key)!.sleeves).toHaveLength(good.sleeves.length - 1);
    expect(slotAt(gone, den, caseAt(good, 1, 20))?.at).toBe(2);
  });
  it("is not on it from half way across the room, or under it, or past the end of it", () => {
    expect(slotAt(den, den, on(good, 0, 0, 300))).toBeNull();
    expect(slotAt(den, den, on(good, 0, good.height / 2 + 60))).toBeNull();
    expect(slotAt(den, den, on(good, good.width / 2 + 40, 0))).toBeNull();
  });
  it("finds the crate, and the pile on its table, wherever they have been put", () => {
    for (const id of ["den", "library"] as const) {
      const room = roomOf(id);
      for (const unit of room.units.filter((u) => u.furniture !== "shelf")) {
        const spot = unit.furniture === "table" ? { x: unit.fx, y: -unit.fy + 12, z: unit.fz } : on(unit, 0, -unit.height / 2, 0);
        expect(slotAt(room, room, spot)?.unit.key, `${id} ${unit.label}`).toBe(unit.key);
      }
    }
  });
});

describe("which piece is which, when the list changes", () => {
  const X = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
  const piece = (id: string, url = `https://example.com/${id}`, over: Partial<Entry> = {}): Entry => ({ ...draft(over), work: { ...draft().work, id, title: id, url } });
  const [a, b, c] = [piece("a"), piece("b"), piece("c")];
  const place = { x: 0, y: G.floorY, z: 0, rot: 0, mount: "stand" } as const;

  it("goes by the piece, and not by where it was in the list", () => {
    expect(indexNow([b, c], [a, b, c], c)).toBe(1);
    expect(indexNow([b, c], [a, b, c], a)).toBe(-1);
  });

  it("knows one that would not save for the draft it has become, and never another with the same address", () => {
    const [asked, set] = [piece("new-1", X), piece(`${DRAFT_PREFIX}1`, "https://youtu.be/dQw4w9WgXcQ?si=share")];
    expect(indexNow([a, set], [a], asked)).toBe(1);
    // that draft was there all along: the one that was asked for is simply not here
    expect(indexNow([a, set], [a, set], asked)).toBe(-1);
  });

  it("keeps what is standing somewhere there, when another with its address goes in front of it", () => {
    const [draft, kept] = [piece(`${DRAFT_PREFIX}1`, X), piece("new-1", X)];
    const was = placing(NOTHING_MOVED, pieceKey(X), place);
    expect(renamed(was, [a, draft], [a, kept, draft]).pieces).toEqual({ [`${pieceKey(X)} 2`]: place });
    expect(renamed(renamed(was, [a, draft], [a, kept, draft]), [a, kept, draft], [a, draft]).pieces).toEqual(was.pieces);
    // moved in, it is the same piece in the same place
    expect(renamed(was, [a, draft], [a, kept])).toBe(was);
    expect(renamed(was, [a, draft], [a])).toBe(was);
  });

  it("finds its case again, in the pile if that is where it was", () => {
    const both = piece("both", undefined, { highlighted: true });
    const [one, two] = [[both, b], [a, b, both]].map((entries) => roomOf("den", entries));
    const [pile, good] = [shelf(two!, 3, true), shelf(two!, 2)];
    expect(caseNow(two!, two!, 2, pile.label)).toBe(pile.sleeves[0]!.key);
    expect(caseNow(two!, two!, 2, good.label)).toBe(good.sleeves[2]!.key);
    expect(caseNow(one!, one!, 0, "the good shelf")).toBe(shelf(one!, 2).sleeves[0]!.key);
    const stood = buildWorld([a, b, both], undefined, true, [], {}, placing(NOTHING_MOVED, both.work.url, { ...place, x: -300, z: -300 }));
    expect(caseNow(stood, two!, 2, "the good shelf")).toBe("locus-put-2");
    expect(caseNow(two!, two!, 9, "the good shelf")).toBe(null);
  });
});

describe("putting a piece on a shelf", () => {
  const good = shelf(den, 2);
  const changed = shelf(den, 3);
  const pile = shelf(den, 3, true);
  const whose = (entry: Entry, index: number | null, own: boolean, from: string | null) => ({ entry, index, own, from });

  it("that is not yours is only ever putting it back", () => {
    const i = good.sleeves[2]!.entry;
    const theirs = whose(canon[i]!, i, false, good.key);
    expect(filing({ unit: good, at: 0 }, den, canon, theirs)).toEqual({ does: "back" });
    expect(filing({ unit: changed, at: 0 }, den, canon, theirs)).toEqual({ does: "refuse" });
    expect(filing({ unit: pile, at: 0 }, den, canon, theirs)).toEqual({ does: "refuse" });
  });
  it("says what that shelf says, in front of what was pointed at", () => {
    const i = good.sleeves[2]!.entry;
    expect(filing({ unit: changed, at: 1 }, den, canon, whose(canon[i]!, i, true, good.key))).toEqual({
      does: "file", at: 1, before: changed.sleeves[1]!.entry, says: { weight: 3, highlighted: false },
    });
  });
  it("along the shelf it is on says nothing new, and where it was is nowhere new", () => {
    const i = good.sleeves[2]!.entry;
    const mine = whose(canon[i]!, i, true, good.key);
    expect(filing({ unit: good, at: 2 }, den, canon, mine)).toEqual({ does: "back" });
    expect(filing({ unit: good, at: 3 }, den, canon, mine)).toEqual({ does: "back" });
    expect(filing({ unit: good, at: 0 }, den, canon, mine)).toEqual({ does: "file", at: 0, before: good.sleeves[0]!.entry, says: null });
    expect(filing({ unit: good, at: good.sleeves.length }, den, canon, mine)).toEqual({ does: "file", at: good.sleeves.length, before: null, says: null });
  });
  it("on the pile leaves the paper it is on alone, and off the pile takes only that back", () => {
    const i = good.sleeves[0]!.entry;
    expect(filing({ unit: pile, at: 9 }, den, canon, whose(canon[i]!, i, true, good.key))).toMatchObject({ does: "file", says: { weight: 2, highlighted: true } });
    const fish = at("day in the life");
    expect(filing({ unit: pile, at: 9 }, den, canon, whose(canon[fish]!, fish, true, pile.key))).toEqual({ does: "back" });
    expect(filing({ unit: good, at: 0 }, den, canon, whose(canon[fish]!, fish, true, pile.key))).toMatchObject({ does: "file", says: { weight: 2, highlighted: false } });
  });
  it("on this device goes after what is in the canon, which is where it is kept", () => {
    const mine = draft();
    const all = [...canon, mine];
    const room = roomOf("den", all);
    const there = shelf(room, 2);
    expect(filing({ unit: there, at: 0 }, room, all, whose(mine, canon.length, true, there.key))).toEqual({ does: "back" });
    // and one that has only just been added is on none of them yet
    expect(filing({ unit: good, at: 0 }, den, canon, whose(mine, null, true, null))).toMatchObject({ does: "file", at: good.sleeves.length, before: null, last: true });
    // which is only worth saying to somebody who pointed anywhere else
    expect(filing({ unit: good, at: good.sleeves.length }, den, canon, whose(mine, null, true, null))).not.toHaveProperty("last");
    const kept = there.sleeves[0]!.entry;
    expect(filing({ unit: there, at: there.sleeves.length }, room, all, whose(canon[kept]!, kept, true, there.key))).toMatchObject({ before: canon.length });
  });
});

describe("a shelf pointed at by its name", () => {
  const whose = (entry: Entry, index: number | null, own: boolean, from: string | null) => ({ entry, index, own, from });
  it("is that shelf: at the end for anything new, and where it was for what lives there", () => {
    for (const unit of den.units) {
      expect(slotNamed(den, den, unit.label, null)).toEqual({ unit, at: unit.sleeves.length });
      const mine = unit.sleeves.at(-1)!.entry;
      const there = slotNamed(den, den, unit.label, mine)!;
      expect(filing(there, den, canon, whose(canon[mine]!, mine, false, unit.key))).toEqual({ does: "back" });
    }
    // the noticeboard is no shelf's
    expect(slotNamed(den, den, den.board.label, null)).toBeNull();
  });
});

describe("its place in the tier", () => {
  const first = canon.filter((e) => e.weight === 3);
  it("is in front of what it was put in front of, and otherwise last", () => {
    expect(placeInTier(canon, first[0]!, 3, first[4]!, 0)).toBe(3);
    expect(placeInTier(canon, first[0]!, 3, null, 0)).toBe(first.length - 1);
  });
  it("is not over the fire, if it was put on the shelf", () => {
    // the shelf starts at the fourth. the piece is the first, and with it gone the fourth is over the fire
    expect(placeInTier(canon, first[0]!, 3, first[3]!, den.loci.length)).toBe(3);
  });
});

describe("where a piece came from", () => {
  it("is the one it was taken from, if there are two", () => {
    const i = at("making of gta");
    const homes = [homeOf(den, i), homeOf(den, i, "locus-over-mantel")];
    expect(homes[0]!.shelf?.accepts.highlighted).toBe(true);
    expect(homes[1]!.locus?.key).toBe("over-mantel");
    expect(homeOf(den, 999)).toBeNull();
    // and it is known to be the one piece in both
    expect(isInTwo(den, i)).toBe(true);
    expect(isInTwo(den, 999)).toBe(false);
  });
});

describe("saying where things are", () => {
  it("in words", () => {
    expect(["the good shelf", "odds and ends"].map(shelfWords)).toEqual(["the good shelf", "“odds and ends”"]);
    const place = { x: 0, y: 0, z: 0, rot: 10, mount: "stand" } as const;
    expect(whereItIs(den, place)).toBe("on the floor");
    expect(whereItIs(den, { ...place, on: "coffee-table" })).toBe("on the coffee table");
    expect(whereItIs(den, { ...place, on: "fireplace" })).toBe("on the mantel");
    expect(whereItIs(den, { ...place, mount: "wall" })).toBe("on the wall");
  });
  it("and in the room, with what they stand on", () => {
    const table = den.things.find((t) => t.key === "coffee-table")!;
    expect(inRoom(den, { x: 0, y: 0, z: 0, rot: 10, mount: "stand", on: "coffee-table" })).toEqual({ x: table.x, z: table.z, rot: table.rot + 10 });
    expect(inRoom(den, { x: 0, y: 0, z: 0, rot: 10, mount: "stand", on: "a boat" })).toBeNull();
  });
});

describe("somebody else's room, with some of it moved", () => {
  const at = (x: number) => ({ x, z: 0, rot: 0 });
  const bare = { furniture: { sofa: at(1), clock: at(2) }, pieces: { a: { ...at(3), y: 290, mount: "stand" as const } } };
  const now = { furniture: { sofa: at(1), clock: at(20), armchair: at(30) }, pieces: {} };

  it("is theirs in what they moved, and the owner's in the rest", () => {
    expect(theirsOf(now, bare)).toEqual({ furniture: { clock: at(20), armchair: at(30) }, pieces: {} });
    expect(theirsOf(now, NOTHING_MOVED)).toEqual(now);
    expect(theirsOf(bare, bare)).toEqual(NOTHING_MOVED);
  });

  it("goes back to how the owner has it where there is no room for what they did", () => {
    const went = { furniture: {}, pieces: {} };
    // nothing would go, the owner's sofa included, and that is not for a visitor to put right
    expect(backWhereItWas(now, went, bare)).toEqual({ furniture: { sofa: at(1), clock: at(2) }, pieces: {} });
    // in a room that is nobody's to put back but theirs, it is back where it came from
    expect(backWhereItWas(now, { furniture: { clock: at(20) }, pieces: {} }, NOTHING_MOVED)).toEqual({ furniture: { clock: at(20) }, pieces: {} });
  });

  it("has something of theirs in it only if what they moved is in it", () => {
    const { shelves, furnished, standing: stand, plan } = venueById("den");
    const onTheFloor: Place = { x: -300, y: G.floorY, z: -300, rot: 30, mount: "stand" };
    const isIn = (theirs: Arrangement, owners: Arrangement) => {
      const all = { furniture: { ...owners.furniture, ...theirs.furniture }, pieces: { ...owners.pieces, ...theirs.pieces } };
      return movedHere(buildWorld(canon, shelves, furnished, stand, plan, all), canon, all, owners);
    };
    const armchair = den.things.find((t) => t.key === "armchair")!;
    const owners: Arrangement = { furniture: { armchair: { x: armchair.x, z: armchair.z, rot: armchair.rot + 3 } }, pieces: {} };
    for (const bare of [NOTHING_MOVED, owners]) {
      expect(isIn(NOTHING_MOVED, bare)).toBe(false);
      expect(isIn({ furniture: {}, pieces: { [pieceKey(canon[0]!.work.url)]: onTheFloor } }, bare)).toBe(true);
      // it has gone from the shelf since, or there never was such a thing
      expect(isIn({ furniture: {}, pieces: { "https://example.com/gone": onTheFloor } }, bare)).toBe(false);
      expect(isIn({ furniture: { "a boat": at(30) }, pieces: {} }, bare)).toBe(false);
    }
  });
});
