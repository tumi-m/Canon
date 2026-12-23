import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { G } from "@/components/room/world";
import { VENUES } from "@/components/room/venues";
import { arrangementSchema, loadArrangement, NOTHING_MOVED, onMovedElsewhere, pieceKey, saveArrangement, WALLS, type Arrangement, type Place } from "./arrange";

const video = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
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

  it("knows the walls of every building there is", () => {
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
    const many = (n: number, one: unknown) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`https://example.com/${i}`, one]));
    const read2 = read({ furniture: many(900, { x: 0, z: 0, rot: 0 }), pieces: many(900, hung) });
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
    const heard: Arrangement[] = [];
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
