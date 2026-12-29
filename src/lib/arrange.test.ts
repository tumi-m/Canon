import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildWorld, G } from "@/components/room/world";
import { VENUES } from "@/components/room/venues";
import {
  after, arrangedOf, arrangementSchema, asInRoom, asking, asWritten, both, BUILDINGS, difference, furnished, furnishingSchema, inThisBrowser, isNothing, less, loadArrangement, loadMoves,
  loadWaiting, NOTHING_MOVED, onMovedElsewhere, PLACE_MAX, pieceKey, placeGoesTo, ROOM_MAX, roomsFrom, saveArrangement, saveMoves, saveWaiting, stillToGo, waitFor, WALLS, without, written,
  type Arrangement, type Moves, type Place, type Stood, type Waiting,
} from "./arrange";

const video = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
/** two entries */
const [A, B] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
const hung: Place = { x: -1050, y: -40, z: -700.5, rot: 90, mount: "wall" };
const stood: Place = { x: 12, y: 171, z: -8, rot: -20, mount: "stand", on: "coffee-table" };
const some: Arrangement = {
  furniture: { sofa: { x: 100, z: -40.25, rot: 270 }, "rug-0": { x: 0, z: 0, rot: 12 } },
  pieces: { [video]: hung, "https://example.com/a": stood },
};

describe("arrangementSchema", () => {
  const read = (value: unknown) => arrangementSchema.parse(value);

  it("takes an arrangement as it is", () => {
    expect(read(some)).toEqual(some);
    expect(read(NOTHING_MOVED)).toEqual(NOTHING_MOVED);
  });

  it("knows every building there is, and its walls", () => {
    expect(VENUES.map((v) => v.id)).toEqual(BUILDINGS);
    expect(WALLS).toMatchObject({ side: G.roomX, back: G.backZ, front: G.frontZ, floor: G.floorY });
    expect(WALLS.roof).toBe(Math.min(G.ceilY, ...VENUES.map((v) => v.plan?.ceiling ?? 0)));
  });

  it("drops what it cannot read one by one, and never the lot", () => {
    const rubbish: unknown[] = [
      null, 7, "over there", [], {}, { x: 1, z: 2 }, { x: "1", z: 2, rot: 0 },
      { x: NaN, z: 0, rot: 0 }, { x: 0, z: Infinity, rot: 0 }, { x: 0, z: 0, rot: -Infinity }, { x: 1e9, z: 0, rot: 0 }, { x: 0, z: 761, rot: 0 },
    ];
    const furniture = Object.fromEntries(rubbish.map((r, i) => [`thing-${i}`, r]));
    expect(read({ ...some, furniture: { ...furniture, ...some.furniture } })).toEqual(some);

    const places: unknown[] = [
      ...rubbish, { ...hung, mount: "ceiling" }, { ...hung, y: NaN }, { ...hung, y: 291 }, { ...stood, on: 4 }, { ...stood, on: "" }, { x: 0, y: 0, z: 0, rot: 0 },
    ];
    const pieces = Object.fromEntries(places.map((r, i) => [`https://example.com/bad/${i}`, r]));
    expect(read({ ...some, pieces: { ...pieces, ...some.pieces } })).toEqual(some);
  });

  it("reads one half when the other is missing, or is nothing of the kind", () => {
    for (const bad of [undefined, null, 3, "sofa", [some.furniture]]) {
      expect(read({ furniture: bad, pieces: some.pieces })).toEqual({ furniture: {}, pieces: some.pieces });
      expect(read({ furniture: some.furniture, pieces: bad })).toEqual({ furniture: some.furniture, pieces: {} });
    }
    expect(read({})).toEqual(NOTHING_MOVED);
  });

  it("takes at most 200 pieces and 60 things", () => {
    const many = (n: number, name: string, one: unknown) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${name}${i}`, one]));
    const read2 = read({ furniture: many(900, "thing-", { x: 0, z: 0, rot: 0 }), pieces: many(900, "https://example.com/", hung) });
    expect(Object.keys(read2.furniture)).toHaveLength(60);
    expect(Object.keys(read2.pieces)).toHaveLength(200);
  });

  it("goes on taking something that has been turned round and round", () => {
    expect(read({ furniture: { sofa: { x: 0, z: 0, rot: 3690 } } }).furniture["sofa"]!.rot).toBe(90);
    expect(read({ furniture: { sofa: { x: 0, z: 0, rot: -725 } } }).furniture["sofa"]!.rot).toBe(-5);
  });

  it("is not taken in by a name that means something to the language", () => {
    const read1 = read(JSON.parse('{"furniture":{"__proto__":{"x":1,"z":2,"rot":3}},"pieces":{}}'));
    expect(Object.getPrototypeOf(read1.furniture)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>)["rot"]).toBeUndefined();
  });

  it("says nothing it was not asked about", () => {
    expect(read({ ...some, colour: "blue", furniture: { sofa: { x: 1, z: 2, rot: 3, colour: "blue" } } }).furniture).toEqual({ sofa: { x: 1, z: 2, rot: 3 } });
  });
});

describe("pieceKey", () => {
  it("is the same for a draft and for what it becomes, however the link was pasted", () => {
    expect(pieceKey("https://youtu.be/dQw4w9WgXcQ?si=abc")).toBe(video);
    expect(pieceKey(video)).toBe(video);
  });

  it("does not mind something that is no address at all", () => {
    expect(pieceKey("not a link")).toBe("not a link");
  });
});

const sofa = { x: 100, z: -40, rot: 270 };
const chair = { x: -300, z: 12.3, rot: 15 };
const moves = (furniture: Moves["furniture"], pieces: Moves["pieces"] = {}): Moves => ({ furniture, pieces });

describe("what has been moved", () => {
  it("is only what is different, and makes the one into the other", () => {
    const now: Arrangement = { furniture: { sofa, "rug-0": some.furniture["rug-0"]! }, pieces: { [video]: hung, "https://example.com/b": stood } };
    const moved = difference(some, now);
    expect(moved).toEqual(moves({ sofa }, { "https://example.com/a": null, "https://example.com/b": stood }));
    expect(after(some, moved)).toEqual(now);
    expect(isNothing(difference(now, now))).toBe(true);
    expect(after(some, moves({}))).toBe(some);
    expect(difference(some, NOTHING_MOVED)).toEqual(moves({ sofa: null, "rug-0": null }, { [video]: null, "https://example.com/a": null }));
  });

  it("is not moved by less than an eye could tell", () => {
    const hair = { x: 100.04, z: -40.0001, rot: 269.96 };
    expect(isNothing(difference({ furniture: { sofa }, pieces: {} }, { furniture: { sofa: hair }, pieces: {} }))).toBe(true);
    // but what it stands on is not a matter of distance
    expect(difference(moves({}, { a: stood }), moves({}, { a: { ...stood, on: "side-table" } })).pieces).toEqual({ a: { ...stood, on: "side-table" } });
  });

  it("twice is the later of the two, and nothing moved by only one of them is lost", () => {
    const first = moves({ sofa, armchair: chair }, { [video]: hung });
    const then = moves({ sofa: null, clock: chair });
    expect(both(first, then)).toEqual(moves({ armchair: chair, sofa: null, clock: chair }, { [video]: hung }));
    // the order they were moved in is which of two goes back if both will not go
    expect(Object.keys(both(first, moves({ sofa: chair })).furniture)).toEqual(["armchair", "sofa"]);
    // from two devices, whichever gets there first, when they moved different things
    const [one, two] = [moves({ sofa }), moves({ armchair: null }, { [video]: null })];
    expect(after(after(some, one), two)).toEqual(after(after(some, two), one));
  });

  it("is still to go if it has been moved again since it was sent", () => {
    const sent = moves({ sofa, armchair: null }, { [video]: hung });
    expect(isNothing(less(sent, sent))).toBe(true);
    expect(less(both(sent, moves({ sofa: chair, clock: chair })), sent)).toEqual(moves({ sofa: chair, clock: chair }));
    expect(less(both(sent, moves({ armchair: chair }, { [video]: null })), sent)).toEqual(moves({ armchair: chair }, { [video]: null }));
  });

  it("goes by the names it was given, and not by what a name means to the language", () => {
    const odd = JSON.parse('{"__proto__": {"x": 1, "z": 2, "rot": 3}, "constructor": {"x": 1, "z": 2, "rot": 3}}') as Record<string, typeof sofa>;
    expect(Object.keys(difference(NOTHING_MOVED, { furniture: odd, pieces: {} }).furniture)).toEqual(["__proto__", "constructor"]);
    expect(isNothing(difference(moves({}), moves({})))).toBe(true);
    expect(({} as Record<string, unknown>)["rot"]).toBeUndefined();
  });
});

describe("a canon's rooms, as they are kept with it", () => {
  const send = (value: unknown) => furnishingSchema.parse(value);

  it("read as nothing for a canon nobody has arranged", () => {
    for (const room of [{}, null, "den", [], 7, { attic: { sofa } }, { last: "den", times: 4 }]) expect(roomsFrom(room, [[video, {}]])).toBeUndefined();
    expect(arrangedOf(undefined)).toBeUndefined();
  });

  it("have the furniture from the shelf, and each piece from itself, by its address", () => {
    const rooms = roomsFrom({ den: { sofa }, vault: {}, last: "den", times: 3 }, [[video, { den: hung, vault: stood, cinema: hung }], ["https://example.com/b", {}]]);
    expect(rooms).toEqual({ door: "den", in: { den: { furniture: { sofa }, pieces: { [video]: hung } }, vault: { furniture: {}, pieces: { [video]: stood } } } });
  });

  it("open on the last one that was arranged, if it still is, and a visitor is not sent the ones that are not", () => {
    expect(roomsFrom({ den: { sofa }, vault: { desk: chair }, last: "vault" }, [])?.door).toBe("vault");
    // all put back since: the door is to one that is as somebody left it
    const back = roomsFrom({ vault: { desk: chair }, library: {}, last: "library" }, []);
    expect(back).toEqual({ door: "vault", in: { vault: { furniture: { desk: chair }, pieces: {} }, library: NOTHING_MOVED } });
    expect(arrangedOf(back)).toEqual({ door: "vault", in: { vault: { furniture: { desk: chair }, pieces: {} } } });
    expect(roomsFrom({ library: {}, last: "library" }, [])).toEqual({ in: { library: NOTHING_MOVED } });
    expect(arrangedOf(roomsFrom({ library: {}, last: "library" }, []))).toBeUndefined();
    for (const last of ["attic", 4, ["den"], null, "constructor"]) expect(roomsFrom({ den: { sofa }, last }, [])?.door).toBe("den");
  });

  it("are read one by one, whatever somebody has written in their own row", () => {
    const rooms = roomsFrom(
      { den: { sofa, clock: "words", bench: { x: 1e9, z: 0, rot: 0 } }, library: "words", vault: [sofa], last: "library" },
      [[video, { den: { ...hung, y: 1e9 } }], ["https://example.com/a", { den: { ...stood, on: "w".repeat(61) } }], ["https://example.com/b", { den: stood }], ["https://example.com/c", "words"]],
    );
    expect(rooms).toEqual({ door: "den", in: { den: { furniture: { sofa }, pieces: { "https://example.com/b": stood } }, library: NOTHING_MOVED, vault: NOTHING_MOVED } });
  });

  it("are sent as what was moved, to the nearest tenth", () => {
    const sent = send({ in: { den: { furniture: { sofa: { x: 100.04, z: -39.96, rot: 1000.04 }, clock: null }, pieces: { [A]: { ...stood, x: 1 / 3 }, [B]: null } } }, last: "den" });
    expect(sent.in.den).toEqual({ furniture: { sofa: { x: 100, z: -40, rot: 280 }, clock: null }, pieces: { [A]: { ...stood, x: 0.3 }, [B]: null } });
    // whole or not at all: it is this page that sends it
    for (const bad of [
      { in: { attic: { furniture: {}, pieces: {} } } },
      { in: { den: { furniture: { sofa: { x: 1, z: 2 } }, pieces: {} } } },
      { in: { den: { furniture: { sofa: { ...sofa, x: 1051 } }, pieces: {} } } },
      { in: { den: { furniture: { "a sofa": sofa }, pieces: {} } } },
      { in: { den: { furniture: {}, pieces: { [video]: hung } } } },
      { in: { den: { furniture: {}, pieces: {} } }, last: "attic" },
      { in: { den: { furniture: Object.fromEntries(Array.from({ length: 61 }, (_, i) => [`thing-${i}`, sofa])), pieces: {} } } },
    ])
      expect(furnishingSchema.safeParse(bad).success, JSON.stringify(bad).slice(0, 80)).toBe(false);
  });

  it("are written over only where something was moved", () => {
    const [room, places] = [{ den: { sofa }, vault: { desk: chair }, last: "vault", times: 2 }, [{ id: A, place: { den: hung, library: stood, times: 1 } }, { id: B, place: {} }]];
    const moved = send({ in: { den: { furniture: { armchair: chair }, pieces: { [A]: null } } }, last: "den" });
    expect(furnished(room, places, moved)).toEqual({ room: { den: { sofa, armchair: chair }, vault: { desk: chair }, last: "den" }, places: [{ id: A, place: { library: stood } }], late: [] });
    // said again, once it is so, it is nothing to write
    expect(furnished({ den: { sofa, armchair: chair }, last: "den" }, [{ id: A, place: { library: stood } }], moved)).toEqual({ room: null, places: [], late: [] });
    // a piece stood somewhere is somewhere to come in by, with no furniture moved at all
    expect(furnished({}, places, send({ in: { cinema: { furniture: {}, pieces: { [B]: stood } } }, last: "cinema" }))).toEqual({ room: { cinema: {}, last: "cinema" }, places: [{ id: B, place: { cinema: stood } }], late: [] });
    // and one that has gone from the shelf is not put anywhere
    expect(furnished({ den: {}, last: "den" }, [], moved).places).toEqual([]);
  });

  it("take what was in a browser before only where there is nothing", () => {
    const first = { furniture: { sofa }, pieces: { [A]: hung }, first: true };
    const moved = send({ in: { den: first, library: first } });
    expect(furnished({ library: {}, last: "library" }, [{ id: A, place: {} }], moved)).toEqual({ room: { den: { sofa }, library: {}, last: "library" }, places: [{ id: A, place: { den: hung } }], late: ["library"] });
    expect(furnished({}, [], moved).room).toMatchObject({ last: "den" });
    expect(furnished({ den: {}, library: {}, last: "library" }, [{ id: A, place: {} }], moved)).toEqual({ room: null, places: [], late: ["den", "library"] });
  });

  it("fit, with everything in all five of them moved as far as it goes", () => {
    const canon = Array.from({ length: 60 }, (_, i) => ({ work: { id: `w${i}`, kind: "film" as const, title: "t", url: `https://example.com/${i}`, runtime: "1h" }, why: "b", weight: ((i % 3) + 1) as 1 | 2 | 3, highlighted: i % 7 === 0 }));
    const far = { x: -1049.9, z: -1559.9, rot: 359.9 };
    const worlds = VENUES.map((v) => [v.id, buildWorld(canon, v.shelves, v.furnished, v.standing, v.plan)] as const);
    const room = { ...Object.fromEntries(worlds.map(([id, w]) => [id, Object.fromEntries(w.movable.map((m) => [m.key, far]))])), last: "seedbank", times: 999_999 };
    expect(written(room)).toBeLessThan(ROOM_MAX / 6);
    const longest = worlds.flatMap(([, w]) => w.things.map((t) => t.key)).reduce((a, b) => (b.length > a.length ? b : a));
    const place = { ...Object.fromEntries(BUILDINGS.map((b) => [b, { ...far, y: -899.9, mount: "stand", on: longest }])), times: 999_999 };
    expect(written(place)).toBeLessThan(PLACE_MAX / 3);
    // as the database writes it: a space after every colon and comma, and bytes, not letters
    expect(written({ a: 1, b: { c: [1, 2], d: "長: a, b" } })).toBe(new TextEncoder().encode('{"a": 1, "b": {"c": [1, 2], "d": "長: a, b"}}').length);
    expect([written({}), written([]), written(null)]).toEqual([2, 2, 4]);
  });
});

describe("an arrangement kept in this browser", () => {
  let kept: Map<string, string>;
  beforeEach(() => {
    kept = new Map();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (name: string) => kept.get(name) ?? null,
        setItem: (name: string, value: string) => void kept.set(name, value),
        removeItem: (name: string) => void kept.delete(name),
      },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("comes back as it was left, for that canon in that building and no other", () => {
    expect(saveArrangement("tumelo", "den", some)).toBe(true);
    expect([...kept.keys()]).toEqual(["canon:room:tumelo:den"]);
    expect(loadArrangement("tumelo", "den")).toEqual(some);
    expect(loadArrangement("tumelo", "library")).toBe(NOTHING_MOVED);
    expect(loadArrangement("ada", "den")).toBe(NOTHING_MOVED);
  });

  it("says so if there was more than it takes, and the last thing put down is not in it", () => {
    const place: Place = { x: 0, y: 0, z: 0, rot: 0, mount: "wall" };
    const many = (n: number) => ({ furniture: {}, pieces: Object.fromEntries(Array.from({ length: n }, (_, i) => [`https://example.com/${i}`, place])) });
    expect(saveArrangement("tumelo", "den", many(200))).toBe(true);
    expect(saveArrangement("tumelo", "den", many(201))).toBe(false);
  });

  it("is heard of when the same room is changed in another tab, and no other room is", () => {
    const heard: Moves[] = [];
    let tell: (e: unknown) => void = () => {};
    Object.assign(window, { addEventListener: (_: string, to: typeof tell) => (tell = to), removeEventListener: () => (tell = () => {}) });
    const stop = onMovedElsewhere("tumelo", "den", (now) => heard.push(now));
    saveArrangement("tumelo", "den", some);
    const [name] = [...kept.keys()];
    tell({ key: name });
    tell({ key: `${name}er` });
    tell({ key: "canon:drafts:tumelo" });
    expect(heard).toEqual([some]);
    kept.clear();
    tell({ key: null });
    expect(heard).toEqual([some, NOTHING_MOVED]);
    stop();
    tell({ key: null });
    expect(heard).toHaveLength(2);
  });

  it("is over the room as its owner has it, and only what is different from that is kept", () => {
    const theirs: Arrangement = { furniture: { sofa, clock: chair }, pieces: { [video]: hung } };
    const keeps = inThisBrowser("ada", { in: { den: theirs } });
    expect(keeps.load("den")).toBe(theirs);
    expect(keeps.load("vault")).toBe(NOTHING_MOVED);
    // one of theirs put back on its shelf, one moved, and one left alone
    const mine: Arrangement = { furniture: { sofa: chair, clock: chair }, pieces: {} };
    expect(keeps.save("den", mine, theirs)).toBe(true);
    expect(loadMoves("ada", "den")).toEqual(moves({ sofa: chair }, { [video]: null }));
    expect(keeps.load("den")).toEqual(mine);
    // the owner moves the clock, and it is moved here too
    const since = inThisBrowser("ada", { in: { den: { ...theirs, furniture: { sofa, clock: sofa } } } });
    expect(since.load("den")).toEqual({ furniture: { sofa: chair, clock: sofa }, pieces: {} });
    // all of it put back is their room again, and there is nothing left of it here
    expect(keeps.save("den", keeps.bare("den"), mine)).toBe(true);
    expect(kept.size).toBe(0);
    expect(keeps.load("den")).toBe(theirs);
  });

  it("is not where an owner's is that has still to go to their canon, so what is moved in here by nobody in particular never goes", () => {
    saveWaiting("ada", "den", { ...moves({ sofa, clock: null }), since: 12, over: moves({ sofa: chair, clock: chair }) });
    saveArrangement("ada", "den", { furniture: { sofa: chair }, pieces: {} });
    expect([...kept.keys()]).toEqual(["canon:waiting:ada:den", "canon:room:ada:den"]);
    expect(loadWaiting("ada", "den")).toEqual({ ...moves({ sofa, clock: null }), since: 12, over: moves({ sofa: chair, clock: chair }) });
    expect(loadMoves("ada", "den")).toEqual(moves({ sofa: chair }));
    for (const bad of ["now", -1, null, {}]) {
      kept.set("canon:waiting:ada:den", JSON.stringify({ ...moves({ sofa }), since: bad, first: bad, over: bad === null ? 7 : bad }));
      expect(loadWaiting("ada", "den"), String(bad)).toMatchObject(moves({ sofa }));
      expect(loadWaiting("ada", "den").since, String(bad)).toBeUndefined();
    }
    saveWaiting("ada", "den", { ...moves({}), since: 12 });
    expect([...kept.keys()]).toEqual(["canon:room:ada:den"]);
  });

  it("drops a name that could never be sent, and has none for anything there is", () => {
    kept.set("canon:waiting:ada:den", JSON.stringify(moves({ sofa, "Old Sofa": sofa, "": sofa, __proto: sofa })));
    const { furniture, pieces } = loadWaiting("ada", "den");
    expect(furniture).toEqual({ sofa });
    expect(furnishingSchema.safeParse({ in: { den: { furniture, pieces } } }).success).toBe(true);
    for (const v of VENUES) {
      const things = Object.fromEntries(buildWorld([], v.shelves, v.furnished, v.standing, v.plan).things.map((t) => [t.key, sofa]));
      saveMoves("ada", v.id, moves(things));
      expect(Object.keys(loadMoves("ada", v.id).furniture), v.id).toEqual(Object.keys(things));
    }
  });

  it("leaves nothing behind once it has all been put back", () => {
    saveArrangement("tumelo", "den", some);
    expect(saveArrangement("tumelo", "den", { furniture: {}, pieces: {} })).toBe(true);
    expect(kept.size).toBe(0);
  });

  it("is read as nothing moved when it says nothing anybody can read", () => {
    for (const written of ["", "{", "null", "[]", "7", '"sofa"', "undefined", '{"furniture":[],"pieces":null}']) {
      kept.set("canon:room:tumelo:den", written);
      expect(loadArrangement("tumelo", "den"), written).toBe(NOTHING_MOVED);
    }
  });

  it("does not keep what it would not read back", () => {
    saveArrangement("tumelo", "den", { furniture: { ...some.furniture, clock: { x: NaN, z: 0, rot: 0 } }, pieces: some.pieces });
    expect(loadArrangement("tumelo", "den")).toEqual(some);
  });

  it("does without, where the browser keeps nothing", () => {
    const no = () => {
      throw new Error("the quota has been exceeded");
    };
    const shut = { getItem: no, setItem: no, removeItem: no };
    for (const window of [undefined, {}, { localStorage: shut }, { get localStorage() { return no(); } }]) {
      vi.stubGlobal("window", window);
      expect(loadArrangement("tumelo", "den")).toBe(NOTHING_MOVED);
      expect(saveArrangement("tumelo", "den", some)).toBe(false);
      expect(saveArrangement("tumelo", "den", NOTHING_MOVED)).toBe(false);
    }
  });
});

describe("what an owner has moved that is not with their canon yet", () => {
  const none: Waiting = NOTHING_MOVED;
  const at = (x: number): Place => ({ ...hung, x });
  const piece = (id: string, url: string, draft?: string) => ({ work: { id, kind: "film" as const, title: "t", url, runtime: "1h" }, why: "b", weight: 2 as const, highlighted: false, ...(draft ? { draft } : {}) });
  const [mine, theirs] = [piece("draft-1", "https://example.com/a"), piece("w1", "https://example.com/a")];

  it("says which piece it was, whatever that was called in the room at the time", () => {
    // the only one with that address, and then not
    expect(asWritten(moves({ sofa }, { "https://example.com/a": at(1) }), [mine])).toEqual(moves({ sofa }, { "draft-1": at(1) }));
    expect(asWritten(moves({}, { "https://example.com/a": at(1), "https://example.com/a 2": at(2) }), [theirs, mine])).toEqual(moves({}, { "https://example.com/a": at(1), "draft-1": at(2) }));
    // on its way to the shelf it is the draft it was
    expect(asWritten(moves({}, { "https://example.com/a": null }), [piece("w9", "https://example.com/a", "draft-1")])).toEqual(moves({}, { "draft-1": null }));
    expect(asInRoom({ furniture: { sofa }, pieces: { "https://example.com/a": at(1), "draft-1": at(2) } }, [theirs, mine])).toEqual({ furniture: { sofa }, pieces: { "https://example.com/a": at(1), "https://example.com/a 2": at(2) } });
    // where something stood that is off the shelf is not where the draft with its address stands. one that is in neither is left as it is
    expect(asInRoom({ furniture: {}, pieces: { "https://example.com/a": at(1), "https://example.com/b": at(3) } }, [mine])).toEqual({ furniture: {}, pieces: { "https://example.com/b": at(3) } });
  });

  it("goes when it is there, and not what has been moved again since", () => {
    const one = waitFor(none, moves({ sofa }, { a: at(1) }), { furniture: { sofa: chair }, pieces: {} }, 5);
    expect(one).toEqual({ ...moves({ sofa }, { a: at(1) }), since: 5, over: moves({ sofa: chair }, { a: null }), asked: undefined });
    const two = waitFor(one, moves({ sofa: null }), { furniture: { sofa: chair }, pieces: {} }, 6);
    // still over what it was over to begin with: the first of them may never get there
    expect(two).toMatchObject({ ...moves({ sofa: null }, { a: at(1) }), since: 6, over: moves({ sofa: chair }, { a: null }) });
    const left = without(two, one);
    expect(left).toMatchObject({ ...moves({ sofa: null }), over: moves({ sofa }) });
    expect(isNothing(without(left, moves({ sofa: null })))).toBe(true);
  });

  it("is not over what the canon would not have, and is still over it if it did", () => {
    // from before there was a canon to keep it with, asked for, and moved again before the answer: too late, the den had been arranged by then
    const sent = moves({ sofa });
    const all = waitFor({ ...sent, first: true, asked: [sent] }, moves({ sofa: null, clock: chair }), NOTHING_MOVED, 6);
    const left = without(all, sent, true);
    expect(left).toMatchObject({ ...moves({ sofa: null, clock: chair }), since: 6, over: moves({ sofa: null, clock: null }) });
    const how = (at?: Stood): Arrangement => ({ furniture: { armchair: chair, ...(at ? { sofa: at } : {}) }, pieces: {} });
    // nobody has moved the sofa, or it is what was asked for that got there after all; and here somebody has
    for (const kept of [how(), how(sofa)]) expect(stillToGo(left, kept)).toMatchObject(moves({ sofa: null, clock: chair }));
    expect(stillToGo(left, how({ ...sofa, x: 7 }))).toMatchObject(moves({ clock: chair }));
  });

  it("does not go over what has been moved from somewhere else in the meantime", () => {
    const was: Arrangement = { furniture: { sofa: chair }, pieces: {} };
    const all = waitFor(none, moves({ sofa, clock: chair }, { a: at(1) }), was, 5);
    expect(stillToGo(all, was)).toEqual(all);
    expect(stillToGo(all, { furniture: { sofa: { ...sofa, x: 7 } }, pieces: { a: at(9) } })).toMatchObject(moves({ clock: chair }));
    // that it got there, and nobody heard, is not somebody else having moved it: any of what has been asked for, and not only the last
    const asked: Waiting = { ...waitFor({ ...all, asked: [moves({ sofa }), moves({ sofa: { ...sofa, x: 8 } })] }, moves({ sofa: null }), was, 6) };
    for (const got of [sofa, { ...sofa, x: 8 }]) expect(stillToGo(asked, { furniture: { sofa: got }, pieces: {} })).toMatchObject(moves({ sofa: null, clock: chair }, { a: at(1) }));
    expect(stillToGo(asked, { furniture: { sofa: { ...sofa, x: 9 } }, pieces: {} })).toMatchObject(moves({ clock: chair }, { a: at(1) }));
    // from before there was anything to go by
    expect(stillToGo(moves({ sofa }), was)).toMatchObject(moves({ sofa }));
  });

  it("is over what it is over by now, once it has been moved from somewhere else, and over nothing if it was only to be the first", () => {
    const was: Arrangement = { furniture: { sofa: chair }, pieces: {} };
    const left = stillToGo(waitFor(none, moves({ sofa, clock: chair }), was, 5), { furniture: { sofa: { ...sofa, x: 7 } }, pieces: {} });
    expect(waitFor(left, moves({ sofa }), { furniture: { sofa: { ...sofa, x: 7 } }, pieces: {} }, 6).over).toEqual(moves({ sofa: { ...sofa, x: 7 }, clock: null }));
    const first = waitFor({ ...moves({ sofa }, { a: at(1) }), first: true }, moves({ clock: chair }), { furniture: { clock: sofa }, pieces: {} }, 5);
    expect(first).toEqual({ ...moves({ sofa, clock: chair }, { a: at(1) }), since: 5, over: moves({ sofa: null, clock: sofa }, { a: null }), asked: undefined });
  });

  it("is asked for as something new once, and after that only over what is known of it", () => {
    const one = waitFor(none, moves({ sofa }, { a: at(1) }), { furniture: { sofa: chair }, pieces: {} }, 5);
    const first = asking(one, one);
    expect(first).toEqual({ over: moves({}), asked: [moves({ sofa }, { a: at(1) })] });
    // the same again, and nobody has heard: it adds nothing to what has been asked for
    expect(asking({ ...one, asked: first.asked }, one)).toEqual({ over: moves({ sofa: chair }, { a: null }), asked: first.asked });
    // moved again since, it is new again, and the rest is not
    const two = waitFor({ ...one, asked: first.asked }, moves({ sofa: null }), NOTHING_MOVED, 6);
    expect(asking(two, two)).toEqual({ over: moves({}, { a: null }), asked: [...first.asked, moves({ sofa: null })] });
    // one that nothing is known of was where it came: a piece that has been put back on the shelf, or was a draft
    expect(asking({ ...moves({}, { b: at(2) }), asked: [moves({}, { b: at(2) })] }, moves({}, { b: at(2) })).over).toEqual(moves({}, { b: null }));
    // and what is remembered can always be sent
    let all: Waiting = one;
    for (let x = 0; x < 300; x++) all = { ...waitFor(all, moves({ sofa: { ...sofa, x } }), NOTHING_MOVED, 7), asked: asking(all, moves({ sofa: { ...sofa, x } })).asked };
    expect(furnishingSchema.safeParse({ in: { den: { ...moves({ sofa }), over: moves({ sofa }), asked: all.asked!.map(({ furniture }) => ({ furniture, pieces: {} })) } } }).success).toBe(true);
    expect(all.asked!.at(-1)).toEqual(moves({ sofa: { ...sofa, x: 299 } }));
  });

  it("is the draft's while it is a draft, and the piece's once it is one", () => {
    const all: Waiting = { ...moves({ sofa }, { "draft-1": at(2), b: at(3) }), since: 5, over: moves({ sofa: chair }, { "draft-1": null, b: null }) };
    expect(placeGoesTo(all, "draft-1", "a")).toMatchObject({ ...moves({ sofa }, { b: at(3), a: at(2) }), since: 5, over: moves({ sofa: chair }, { b: null }) });
    expect(placeGoesTo(all, "draft-1", null)).toMatchObject(moves({ sofa }, { b: at(3) }));
    expect(placeGoesTo(all, "draft-2", "a")).toBe(all);
  });

  it("counts for nothing where it was only to be the first, and was not", () => {
    const moved = furnishingSchema.parse({ in: { den: { furniture: { sofa }, pieces: {}, first: true }, vault: { furniture: { sofa }, pieces: {}, first: true }, library: { furniture: { sofa }, pieces: {} } } });
    expect(furnished({ den: {}, library: {}, last: "den" }, [], moved).late).toEqual(["den"]);
    expect(furnished(null, [], moved).late).toEqual([]);
    // unless what is there is what was sent: it got there, and nobody heard
    expect(furnished({ den: { sofa }, library: {}, last: "den" }, [], moved).late).toEqual([]);
    const piece = furnishingSchema.parse({ in: { den: { furniture: { sofa }, pieces: { [A]: at(1) }, first: true } } });
    expect(furnished({ den: { sofa }, last: "den" }, [{ id: A, place: { den: at(1) } }], piece).late).toEqual([]);
    expect(furnished({ den: { sofa }, last: "den" }, [{ id: A, place: { den: at(2) } }], piece).late).toEqual(["den"]);
  });

  it("counts for nothing of a thing that has been moved from somewhere else, once it has been asked for before", () => {
    const [old, now] = [{ ...sofa, x: 7 }, { ...sofa, x: 9 }];
    const again = (asked: Moves[], over: Moves) => furnishingSchema.parse({ in: { den: { ...moves({ sofa, clock: chair }, { [A]: at(1) }), over, asked } }, last: "den" });
    const [room, places] = [{ den: { sofa: now }, library: { globe: chair }, last: "library", times: 3 }, [{ id: A, place: { den: at(9), library: at(3) } }]];
    // nothing is said of any of it having been asked for: it has only just been moved, and goes over whatever there is
    const fresh = furnishingSchema.parse({ in: { den: moves({ sofa, clock: chair }, { [A]: at(1) }) }, last: "den" });
    expect(furnished(room, places, fresh)).toEqual({ room: { den: { sofa, clock: chair }, library: { globe: chair }, last: "den" }, places: [{ id: A, place: { den: at(1), library: at(3) } }], late: [] });
    // and these are not where they were, nor where this browser would have had them. the clock has not been asked for before
    expect(furnished(room, places, again([moves({ sofa }, { [A]: at(1) })], moves({ sofa: old }, { [A]: null })))).toEqual({ room: { den: { sofa: now, clock: chair }, library: { globe: chair }, last: "den" }, places: [], late: ["den"] });
    // where they are is something that was asked for from here
    expect(furnished(room, places, again([moves({ sofa: now }, { [A]: at(9) }), moves({ sofa }, { [A]: at(1) })], moves({ sofa: old }, { [A]: null })))).toMatchObject({ room: { den: { sofa, clock: chair } }, places: [{ id: A, place: { den: at(1), library: at(3) } }], late: [] });
    // it got there, and nobody heard
    expect(furnished({ den: { sofa, clock: chair }, last: "den" }, [{ id: A, place: { den: at(1) } }], again([moves({ sofa, clock: chair }, { [A]: at(1) })], moves({ sofa: old, clock: null }, { [A]: null })))).toEqual({ room: null, places: [], late: [] });
    // and where none of it counted, it does not open the door to that building either
    const none = furnishingSchema.parse({ in: { den: { ...moves({ sofa }), over: moves({ sofa: old }), asked: [moves({ sofa })] } }, last: "den" });
    expect(furnished(room, places, none)).toEqual({ room: null, places: [], late: ["den"] });
  });
});
