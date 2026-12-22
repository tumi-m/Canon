import { describe, expect, it } from "vitest";
import type { Entry } from "@/lib/schema";
import { alongWay, buildWorld, clearAt, collide, G, lensFor, nearestUnit, reach, routeTo, sectionsFor, viewpointFor, type Face } from "./world";
import { getCanon } from "@/lib/canon";
import { VENUES, venueById } from "./venues";

const entries = getCanon("tumelo")!.entries;

const entry = (weight: 1 | 2 | 3, highlighted = false): Entry => ({
  work: { id: "w", kind: "youtube", title: "t", url: "https://e.com", runtime: "1m" },
  why: "because",
  weight,
  highlighted,
});

describe("sectionsFor", () => {
  it("puts every entry of a weight on its shelf", () => {
    const sections = sectionsFor([entry(3), entry(2), entry(3), entry(1)]);
    expect(sections.find((s) => s.name === "the ones that changed me")?.entries).toEqual([0, 2]);
  });

  it("drops shelves that would be empty", () => {
    expect(sectionsFor([entry(3), entry(3)]).map((s) => s.name)).toEqual([
      "the ones that changed me",
    ]);
  });

  it("falls back to one shelf rather than an empty room", () => {
    expect(sectionsFor([]).map((s) => s.name)).toEqual(["the shelf"]);
  });
});

describe("buildWorld", () => {
  const world = buildWorld(entries);

  it("puts every canon entry somewhere in the room", () => {
    // on a shelf, or in a place of its own in the memory palace
    const shelved = [
      ...world.units.flatMap((u) => u.sleeves).map((s) => s.entry),
      ...world.loci.map((l) => l.entry),
    ];
    for (let i = 0; i < entries.length; i++) expect(shelved).toContain(i);
  });

  it("gives every sleeve on a unit a distinct world position", () => {
    for (const unit of world.units) {
      const seen = new Set(unit.sleeves.map((s) => `${s.x.toFixed(2)}:${s.y}:${s.z.toFixed(2)}`));
      expect(seen.size).toBe(unit.sleeves.length);
    }
  });

  it("places sleeves consistently with the markup they are rendered at", () => {
    // the world position must be recoverable from the css `left` the sleeve is
    // drawn at, or the reticle points somewhere the sleeve is not
    for (const unit of world.units) {
      const theta = (unit.rot * Math.PI) / 180;
      const w = unit.slot.w;
      for (const s of unit.sleeves) {
        const lx = s.left + w / 2 - unit.width / 2;
        expect(s.x).toBeCloseTo(unit.fx + lx * Math.cos(theta), 6);
        expect(s.z).toBeCloseTo(unit.fz - lx * Math.sin(theta), 6);
      }
    }
  });

  it("shelves nothing that is not a canon entry", () => {
    // the cd wallet and the shoebox of sticks were cut: they held anonymous
    // clutter, not canon, and every sleeve in the room is a real entry now
    for (const unit of world.units) {
      expect(unit.sleeves.length).toBeGreaterThan(0);
      for (const sleeve of unit.sleeves) {
        expect(entries[sleeve.entry]).toBeDefined();
      }
    }
  });

  it("keeps every walkable spot inside the shell", () => {
    expect(world.bounds.zMin).toBeGreaterThan(G.backZ);
    expect(world.bounds.zMax).toBeLessThan(G.frontZ);
    expect(world.bounds.xMin).toBeGreaterThan(-G.roomX);
    expect(world.bounds.xMax).toBeLessThan(G.roomX);
  });
});

describe("collide", () => {
  const world = buildWorld(entries);
  const { boxes, bounds } = world;

  it("keeps you inside the room", () => {
    // a bare building, so nothing stands between you and the walls
    const bare = buildWorld(entries, undefined, false);
    const { boxes, bounds } = bare;
    // near the door the right-hand wall is clear; further in, the set stands there
    expect(collide(9999, 600, boxes, bounds)[0]).toBe(bounds.xMax);
    expect(collide(-9999, 0, boxes, bounds)[0]).toBe(bounds.xMin);
    expect(collide(0, 9999, boxes, bounds)[1]).toBe(bounds.zMax);
    // walking at the back wall stops you at the bookcase standing against it,
    // which is a little nearer than the wall itself
    const back = collide(0, -9999, boxes, bounds)[1];
    expect(back).toBeGreaterThanOrEqual(bounds.zMin);
    expect(back).toBeLessThan(0);
  });

  it("stops you at the set's sideboard before the wall behind it", () => {
    const [x] = collide(9999, world.set.z, boxes, bounds);
    expect(x).toBeLessThan(bounds.xMax);
    expect(x).toBeLessThanOrEqual(world.set.x - world.set.depth / 2);
  });

  it("stands no piece of furniture inside another", () => {
    // the set once stood straight through the shelf beside it
    const overlap = (a: (typeof boxes)[number], b: (typeof boxes)[number]) =>
      a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0;
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        expect(overlap(boxes[i]!, boxes[j]!), `box ${i} and box ${j} overlap`).toBe(false);
      }
    }
  });

  it("leaves somewhere to actually stand", () => {
    const spot = collide(0, G.spawnZ, boxes, bounds);
    expect(spot).toEqual([0, G.spawnZ]);
  });
});


describe("nearestUnit", () => {
  it("names the shelf you are standing at", () => {
    const world = buildWorld(entries);
    for (const shelf of world.units) {
      const at = nearestUnit(world.units, { x: shelf.fx, z: shelf.fz, yaw: 0, pitch: 0 });
      expect(at?.key).toBe(shelf.key);
    }
  });
});

describe("venues", () => {
  it("names the shelves in the vocabulary of the building", () => {
    const vault = sectionsFor(entries, ["sealed", "held", "deposited", "loose"]);
    expect(vault.map((s) => s.name)).toEqual(["sealed", "held", "deposited", "loose"]);
  });

  it("shelves the same canon whatever the building is called", () => {
    const den = buildWorld(entries);
    const vault = buildWorld(entries, ["sealed", "held", "deposited", "loose"]);
    const ids = (w: ReturnType<typeof buildWorld>) =>
      w.units.flatMap((u) => u.sleeves.map((s) => s.entry)).sort((a, b) => a - b);
    expect(ids(vault)).toEqual(ids(den));
  });

  it("gives every building its own light fitting, not just its own paint", () => {
    const fittings = VENUES.map((v) => v.fixture);
    expect(new Set(fittings).size).toBe(VENUES.length);
  });

  it("keeps rugs off concrete and rock", () => {
    for (const v of VENUES) if (v.floor === "stone") expect(v.rug).toBe(false);
  });

  it("falls back to the default name for any the venue leaves out", () => {
    expect(sectionsFor(entries, ["only one"])[0]?.name).toBe("only one");
    expect(sectionsFor(entries, [])[0]?.name).toBe("the ones that changed me");
  });
});

describe("the seed bank", () => {
  const venue = VENUES.find((v) => v.id === "seedbank")!;
  const world = buildWorld(entries, venue.shelves, venue.furnished, venue.standing, venue.plan);

  it("keeps every rack inside the walls, clear of the shelves and of each other", () => {
    for (const piece of venue.standing!) {
      const { dx, dz } = reach(piece.width, piece.depth, piece.rot);
      expect(Math.abs(piece.x) + dx, piece.key).toBeLessThanOrEqual(G.roomX);
      expect(piece.z - dz, piece.key).toBeGreaterThanOrEqual(G.backZ);
      expect(piece.z + dz, piece.key).toBeLessThanOrEqual(G.frontZ);
    }
    for (const size of [1, 5, 10, 40]) {
      const many = [3, 2, 1].flatMap((w) => Array.from({ length: size }, () => entry(w as 1 | 2 | 3))).concat(Array.from({ length: size }, () => entry(3, true)));
      const { boxes } = buildWorld(many, venue.shelves, venue.furnished, venue.standing, venue.plan);
      const standing = boxes.slice(-venue.standing!.length);
      for (const a of standing) {
        for (const b of boxes) {
          if (a === b) continue;
          expect(a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0, `${JSON.stringify(a)} stands in ${JSON.stringify(b)}`).toBe(false);
        }
      }
    }
  });

  it("leaves you standing where you came in", () => {
    expect(collide(0, G.spawnZ, world.boxes, world.bounds)).toEqual([0, G.spawnZ]);
  });

  it("can be walked, from the door to every shelf, the set, the capsule and the board", () => {
    // everywhere a stride at a time can take you
    const stride = 15;
    const key = (x: number, z: number) => `${Math.round(x / stride)},${Math.round(z / stride)}`;
    const free = (x: number, z: number) => {
      const [nx, nz] = collide(x, z, world.boxes, world.bounds);
      return nx === x && nz === z;
    };
    const been = new Set([key(0, G.spawnZ)]);
    const next: [number, number][] = [[0, Math.round(G.spawnZ / stride) * stride]];
    while (next.length) {
      const [x, z] = next.pop()!;
      for (const [dx, dz] of [[stride, 0], [-stride, 0], [0, stride], [0, -stride]] as const) {
        const [a, b] = [x + dx, z + dz];
        if (been.has(key(a, b)) || !free(a, b)) continue;
        been.add(key(a, b));
        next.push([a, b]);
      }
    }
    for (const aspect of [16 / 9, 390 / 844]) {
      for (const face of [...world.units, world.screen, world.capsule, world.board]) {
        const at = viewpointFor(face, world, aspect);
        const { label } = face;
        expect(free(at.x, at.z), `${label} at ${aspect}`).toBe(true);
        const near = [0, 1, -1].flatMap((i) => [0, 1, -1].map((j) => key(at.x + i * stride, at.z + j * stride)));
        expect(near.some((k) => been.has(k)), `${label} cannot be walked to at ${aspect}`).toBe(true);
      }
    }
  });
});

describe("viewpointFor", () => {
  const world = buildWorld(entries);

  it("stands you somewhere you could have walked to", () => {
    for (const unit of world.units) {
      const at = viewpointFor(unit, world);
      expect(collide(at.x, at.z, world.boxes, world.bounds)).toEqual([at.x, at.z]);
    }
  });

  it("faces you square on to the shelf", () => {
    for (const unit of world.units) {
      const at = viewpointFor(unit, world);
      const yaw = (at.yaw * Math.PI) / 180;
      const toShelf = Math.hypot(unit.fx - at.x, unit.fz - at.z);
      // forward is (sin yaw, -cos yaw); the shelf's centre should be dead ahead
      const ahead =
        (Math.sin(yaw) * (unit.fx - at.x) - Math.cos(yaw) * (unit.fz - at.z)) / toShelf;
      expect(ahead).toBeCloseTo(1, 6);
    }
  });

  it("looks down into a crate and up at a shelf", () => {
    for (const unit of world.units) {
      const at = viewpointFor(unit, world);
      // a crate and the coffee table are below your eyes; a bookcase is not
      if (unit.furniture === "shelf") expect(at.pitch).toBeGreaterThanOrEqual(0);
      else expect(at.pitch).toBeLessThan(0);
    }
  });

  it("stands further back on a screen held upright, so the whole shelf still fits", () => {
    const back = world.units[0]!;
    const wide = viewpointFor(back, world, 16 / 9);
    const tall = viewpointFor(back, world, 390 / 844);
    const from = (p: { x: number; z: number }) => Math.hypot(back.fx - p.x, back.fz - p.z);
    expect(from(tall)).toBeGreaterThan(from(wide));
    // held across, all of it is in view with the name under it
    const across = Math.tan((lensFor(16 / 9) * Math.PI) / 360) * (16 / 9);
    expect((back.width / 2) / (from(wide) - 75)).toBeLessThan(across);
  });

  it("looks through a lens that does not pull the edges of the room out of shape", () => {
    const across = (aspect: number) => (Math.atan(Math.tan((lensFor(aspect) * Math.PI) / 360) * aspect) * 360) / Math.PI;
    for (const aspect of [4 / 3, 16 / 10, 16 / 9]) expect(across(aspect)).toBeCloseTo(76, 0);
    // a very wide window is not a letterbox, and a phone held upright still sees the floor and the ceiling
    expect(lensFor(32 / 9)).toBe(42);
    expect(lensFor(390 / 844)).toBe(72);
  });

  it("never stands you out of reach of what you came for, however narrow the screen", () => {
    // the reticle takes hold of things up to 1500 away; these want to be well inside that
    for (const venue of VENUES) {
      const there = buildWorld(entries, venue.shelves, venue.furnished, venue.standing, venue.plan);
      for (const unit of there.units) {
        const at = viewpointFor(unit, there, 320 / 700);
        expect(Math.hypot(unit.fx - at.x, unit.fz - at.z), `${venue.id}: ${unit.label}`).toBeLessThan(1250);
      }
    }
  });

  it("puts the back bookcase straight ahead of the door", () => {
    const back = world.units[0]!;
    expect(viewpointFor(back, world).yaw).toBeCloseTo(0, 6);
  });
});

describe("walking to a place picked from the list", () => {
  /** every place on the list, in every building, on a wide screen, a squarish one and a phone */
  const visits = VENUES.flatMap((v) => {
    const world = buildWorld(entries, v.shelves, v.furnished, v.standing, v.plan);
    const faces: Face[] = [...world.units, ...(world.hearth ? [world.hearth] : []), world.screen, world.capsule, world.board];
    return [16 / 9, 4 / 3, 390 / 844].map((aspect) => ({
      name: `${v.id} at ${aspect.toFixed(2)}`,
      world,
      spots: [{ x: 0, z: G.spawnZ }, ...faces.map((face) => viewpointFor(face, world, aspect))],
    }));
  });

  it("only ever stands you where there is room to stand", () => {
    // the set used to put you between the sofa and the table, too close together to move in
    for (const { name, world, spots } of visits)
      for (const at of spots) expect(clearAt(at.x, at.z, world.boxes, world.bounds), `${name}: ${at.x},${at.z}`).toBe(true);
  });

  it("goes round the furniture, in steps the size of a step", () => {
    for (const { name, world, spots } of visits) {
      for (const from of spots) {
        for (const to of spots) {
          const way = routeTo(from, to, world.boxes, world.bounds);
          const straight = Math.hypot(to.x - from.x, to.z - from.z);
          let [px, pz, length, pushed] = [from.x, from.z, 0, 0];
          for (let i = 0; i <= 80; i++) {
            const at = alongWay(way, i / 80);
            length += Math.hypot(at.x - px, at.z - pz);
            const [cx, cz] = collide(at.x, at.z, world.boxes, world.bounds);
            pushed = Math.max(pushed, Math.hypot(cx - at.x, cz - at.z));
            [px, pz] = [at.x, at.z];
          }
          // nobody is pushed aside on the way: there is nothing for a collision to correct by more than a hair
          expect(pushed, `${name}: ${from.x},${from.z} to ${to.x},${to.z}`).toBeLessThan(1);
          expect(Math.hypot(px - to.x, pz - to.z)).toBeLessThan(1);
          expect(length, name).toBeLessThanOrEqual(straight * 2.5 + 1);
        }
      }
    }
  });
});

describe("a canon of any size", () => {
  /** a canon with a given number of pieces on each tier */
  const canonOf = (changed: number, great: number, solid: number, picks = 0): Entry[] => {
    const make = (weight: 1 | 2 | 3, n: number) =>
      Array.from({ length: n }, (_, i) => ({
        ...entry(weight, weight === 3 && i < picks),
        work: { id: `${weight}-${i}`, kind: "youtube" as const, title: `t${weight}-${i}`, url: "https://e.com", runtime: "1m" },
      }));
    return [...make(3, changed), ...make(2, great), ...make(1, solid)];
  };

  const sizes: [number, number, number, number][] = [];
  for (const n of [1, 2, 4, 5, 6, 9, 10, 11, 16, 24, 40]) {
    sizes.push([n, 0, 0, 0], [0, n, 0, 0], [3, n, 2, 1], [n, n, n, Math.min(n, 6)]);
  }

  it.each(sizes)("fits %i / %i / %i (picks %i) inside the room", (a, b, c, d) => {
    const world = buildWorld(canonOf(a, b, c, d));
    for (const unit of world.units) {
      // the pile on the coffee table lies flat: its "height" runs along the tabletop
      if (unit.furniture === "table") continue;
      const top = unit.fy - unit.height / 2;
      const bottom = unit.fy + unit.height / 2;
      // +y is down: the ceiling is the smaller number
      expect(top, `${unit.label} goes through the ceiling`).toBeGreaterThanOrEqual(G.ceilY);
      expect(bottom, `${unit.label} goes through the floor`).toBeLessThanOrEqual(G.floorY);
      expect(Math.abs(unit.fx) + (unit.rot === 0 ? unit.width / 2 : 0)).toBeLessThanOrEqual(G.roomX);
    }
  });

  it.each(sizes)("stands nothing inside anything else at %i / %i / %i (picks %i)", (a, b, c, d) => {
    const { boxes } = buildWorld(canonOf(a, b, c, d));
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const [p, q] = [boxes[i]!, boxes[j]!];
        const overlap = p.x0 < q.x1 && p.x1 > q.x0 && p.z0 < q.z1 && p.z1 > q.z0;
        expect(overlap, `box ${i} and box ${j} overlap`).toBe(false);
      }
    }
  });

  it.each(sizes)("shelves every piece at %i / %i / %i (picks %i)", (a, b, c, d) => {
    const entries = canonOf(a, b, c, d);
    const world = buildWorld(entries);
    const shelved = new Set([
      ...world.units.flatMap((u) => u.sleeves.map((s) => s.entry)),
      ...world.loci.map((l) => l.entry),
    ]);
    for (let i = 0; i < entries.length; i++) expect(shelved.has(i), `piece ${i} is nowhere`).toBe(true);
  });
});

describe("the living room", () => {
  const world = buildWorld(entries);
  const home = world.home!;

  it("is furnished by default, and the bare buildings are not", () => {
    expect(world.home).not.toBeNull();
    expect(buildWorld(entries, undefined, false).home).toBeNull();
  });

  it("keeps every piece of furniture inside the walls", () => {
    for (const piece of home.furniture) {
      const { dx, dz } = reach(piece.width, piece.depth, piece.rot);
      expect(Math.abs(piece.x) + dx, piece.key).toBeLessThanOrEqual(G.roomX + 0.001);
      expect(piece.z - dz, piece.key).toBeGreaterThanOrEqual(G.backZ - 0.001);
      expect(piece.z + dz, piece.key).toBeLessThanOrEqual(G.frontZ);
    }
  });

  it("leaves a clear walk from the door to the bookcase", () => {
    // straight down the middle, a stride at a time: nothing turns you aside
    for (let z = G.spawnZ; z > world.bounds.zMin; z -= 40) {
      expect(collide(0, z, world.boxes, world.bounds)[0], `pushed aside at z=${z}`).toBe(0);
    }
  });

  it("puts the window in the back wall beside the bookcase, not behind it", () => {
    const shelf = world.units[0]!;
    expect(home.window.x - home.window.width / 2).toBeGreaterThan(shelf.fx + shelf.width / 2);
    expect(home.window.x + home.window.width / 2).toBeLessThan(G.roomX);
  });

  it("can walk you to the noticeboard by the door", () => {
    const at = viewpointFor(world.board, world);
    expect(collide(at.x, at.z, world.boxes, world.bounds)).toEqual([at.x, at.z]);
  });
});

describe("the memory palace", () => {
  const world = buildWorld(entries);
  const changed = entries.flatMap((e, i) => (e.weight === 3 ? [i] : []));

  it("hangs the piece that changed you most over the mantel, and stands the next two on it", () => {
    expect(world.loci.map((l) => l.key)).toEqual(["over-mantel", "mantel-left", "mantel-right"]);
    expect(world.loci.map((l) => l.entry)).toEqual(changed.slice(0, 3));
  });

  it("takes them off the bookcase, rather than keeping a second copy there", () => {
    const back = world.units.find((u) => u.accepts.weight === 3 && !u.accepts.highlighted)!;
    const onShelf = back.sleeves.map((s) => s.entry);
    for (const locus of world.loci) expect(onShelf).not.toContain(locus.entry);
    expect(onShelf).toEqual(changed.slice(3));
  });

  it("lays the played-to-death pile on the coffee table", () => {
    const pile = world.units.find((u) => u.accepts.highlighted)!;
    expect(pile.furniture).toBe("table");
    const table = world.home!.furniture.find((f) => f.key === "coffee-table")!;
    // somewhere on the tabletop: it runs along z, the long way
    expect(Math.abs(pile.fx - table.x)).toBeLessThan(table.depth / 2);
    expect(Math.abs(pile.fz - table.z)).toBeLessThan(table.width / 2);
  });

  it("files each tier by what it is, not by its place in the list", () => {
    // no picks at all: the good shelf must still go to the right-hand wall
    const noPicks = entries.map((e) => ({ ...e, highlighted: false }));
    const good = buildWorld(noPicks).units.find((u) => u.accepts.weight === 2)!;
    expect(good.fx).toBeGreaterThan(0);
    expect(good.furniture).toBe("shelf");
  });

  it("keeps the mantel pieces inside the room, facing into it", () => {
    for (const l of world.loci) {
      expect(l.x).toBeGreaterThan(-G.roomX);
      expect(l.y - l.height / 2).toBeGreaterThan(G.ceilY);
      expect(Math.sin((l.rot * Math.PI) / 180)).toBeGreaterThan(0.99); // facing +x, into the room
    }
  });

  it("can walk you to the fireplace", () => {
    const at = viewpointFor(world.hearth!, world);
    expect(collide(at.x, at.z, world.boxes, world.bounds)).toEqual([at.x, at.z]);
  });

  it("leaves a bare building without one", () => {
    const bare = buildWorld(entries, undefined, false);
    expect(bare.loci).toEqual([]);
    expect(bare.hearth).toBeNull();
  });
});


describe("the castle library", () => {
  const venue = VENUES.find((v) => v.id === "library")!;
  const build = (canon: readonly Entry[]) => buildWorld(canon, venue.shelves, venue.furnished, venue.standing, venue.plan);
  const world = build(entries);
  /** a canon with this many on every tier */
  const stocked = (n: number) => build([...([3, 2, 1] as const).flatMap((w) => Array.from({ length: n }, () => entry(w))), ...Array.from({ length: n }, () => entry(3, true))]);

  it("is a plan of its own, and not the den's", () => {
    const den = buildWorld(entries);
    for (const key of ["fireplace", "armchair", "clock"] as const) {
      const [here, there] = [world, den].map((w) => w.home!.furniture.find((f) => f.key === key)!);
      expect([here!.x, here!.z], key).not.toEqual([there!.x, there!.z]);
    }
    expect(world.home!.furniture.some((f) => f.key === "sofa" || f.key === "coffee-table")).toBe(false);
  });

  it("stands nothing in anything else, however much there is to shelve", () => {
    for (const n of [1, 3, 5, 10, 40]) {
      const { boxes } = stocked(n);
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          const [p, q] = [boxes[i]!, boxes[j]!];
          expect(p.x0 < q.x1 && p.x1 > q.x0 && p.z0 < q.z1 && p.z1 > q.z0, `boxes ${i} and ${j} with ${n}`).toBe(false);
        }
      }
    }
  });

  it("keeps every piece of furniture inside the walls", () => {
    for (const piece of world.home!.furniture) {
      const { dx, dz } = reach(piece.width, piece.depth, piece.rot);
      expect(Math.abs(piece.x) + dx, piece.key).toBeLessThanOrEqual(G.roomX + 0.001);
      expect(piece.z - dz, piece.key).toBeGreaterThanOrEqual(G.backZ);
      expect(piece.z + dz, piece.key).toBeLessThanOrEqual(G.frontZ);
    }
  });

  it("leaves the canon clear of the window however big it is, with the window clear of the good shelf", () => {
    for (const n of [1, 5, 10, 40]) {
      const chief = stocked(n).units.find((u) => u.accepts.weight === 3 && !u.accepts.highlighted);
      const { window: win } = world.home!;
      // a post's width at the end of it, and the stone the window is set in
      if (chief) expect(chief.fx + chief.width / 2 + 28).toBeLessThan(win.x - win.width / 2 - 22);
    }
  });

  it("leaves a clear walk from where you come in to the canon", () => {
    for (let z = world.start.z; z > world.bounds.zMin; z -= 40) {
      expect(collide(world.start.x, z, world.boxes, world.bounds), `pushed aside at z=${z}`).toEqual([world.start.x, z]);
    }
  });

  it("lays the pile on the reading table", () => {
    const pile = world.units.find((u) => u.accepts.highlighted)!;
    const table = world.home!.furniture.find((f) => f.key === "reading-table")!;
    expect(pile.furniture).toBe("table");
    expect(Math.abs(pile.fx - table.x)).toBeLessThan(table.depth / 2);
    expect(Math.abs(pile.fz - table.z)).toBeLessThan(table.width / 2);
  });
});

describe("the vault", () => {
  const venue = VENUES.find((v) => v.id === "vault")!;
  const build = (canon: readonly Entry[]) => buildWorld(canon, venue.shelves, venue.furnished, venue.standing, venue.plan);
  const world = build(entries);
  const stands = (x: number, z: number) => {
    const [nx, nz] = collide(x, z, world.boxes, world.bounds);
    return nx === x && nz === z;
  };

  it("stands its desk in nothing else, however much there is to shelve", () => {
    for (const n of [1, 5, 10, 40]) {
      const canon = ([3, 2, 1] as const).flatMap((w) => Array.from({ length: n }, () => entry(w)));
      const { boxes } = build([...canon, ...Array.from({ length: n }, () => entry(3, true))]);
      for (const desk of boxes.slice(-venue.standing!.length)) {
        for (const box of boxes) {
          if (box === desk) continue;
          expect(desk.x0 < box.x1 && desk.x1 > box.x0 && desk.z0 < box.z1 && desk.z1 > box.z0, `in ${JSON.stringify(box)} with ${n}`).toBe(false);
        }
      }
    }
  });

  it("leaves a clear walk from the door to the bookcase", () => {
    for (let z = G.spawnZ; z > world.bounds.zMin; z -= 40) expect(stands(0, z), `pushed aside at z=${z}`).toBe(true);
  });

  it("can walk you to every shelf, the crate, the set, the capsule and the board", () => {
    // from the door, a pace at a time, everywhere there is room for you
    const pace = 20;
    const at = (x: number, z: number) => `${Math.round(x / pace)} ${Math.round(z / pace)}`;
    const been = new Set([at(0, G.spawnZ)]);
    const next: (readonly [number, number])[] = [[0, G.spawnZ]];
    for (const [x, z] of next) {
      for (const [a, b] of [[x + pace, z], [x - pace, z], [x, z + pace], [x, z - pace]] as const) {
        if (been.has(at(a, b)) || !stands(a, b)) continue;
        been.add(at(a, b));
        next.push([a, b]);
      }
    }
    for (const aspect of [16 / 9, 390 / 844]) {
      for (const face of [...world.units, world.screen, world.capsule, world.board]) {
        const spot = viewpointFor(face, world, aspect);
        expect(stands(spot.x, spot.z), `${face.label} at ${aspect}`).toBe(true);
        const near = [-pace, 0, pace].some((dx) => [-pace, 0, pace].some((dz) => been.has(at(spot.x + dx, spot.z + dz))));
        expect(near, `no way to ${face.label} at ${aspect}`).toBe(true);
      }
    }
  });
});

describe("the cinema", () => {
  const venue = venueById("cinema");
  const world = buildWorld(entries, venue.shelves, false, venue.standing, venue.plan);
  const { boxes, bounds } = world;
  const free = (x: number, z: number) => {
    const [a, b] = collide(x, z, boxes, bounds);
    return a === x && b === z;
  };

  /** everywhere you can get to from the door, a short step at a time */
  const STEP = 20;
  const walked = new Set<string>();
  const queue: [number, number][] = [[0, G.spawnZ]];
  while (queue.length) {
    const [x, z] = queue.pop()!;
    if (walked.has(`${x},${z}`) || !free(x, z)) continue;
    walked.add(`${x},${z}`);
    for (const [dx, dz] of [[STEP, 0], [-STEP, 0], [0, STEP], [0, -STEP]] as const) queue.push([x + dx, z + dz]);
  }
  const reached = (at: { x: number; z: number }) => {
    for (const key of walked) {
      const [x, z] = key.split(",").map(Number) as [number, number];
      if (Math.hypot(x - at.x, z - at.z) <= STEP) return true;
    }
    return false;
  };

  it("stands no seat, bench or rope inside anything else", () => {
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const [p, q] = [boxes[i]!, boxes[j]!];
        const overlap = p.x0 < q.x1 && p.x1 > q.x0 && p.z0 < q.z1 && p.z1 > q.z0;
        expect(overlap, `box ${i} and box ${j} overlap`).toBe(false);
      }
  });

  it("keeps everything on its floor inside the walls", () => {
    for (const piece of venue.standing!) {
      const { dx, dz } = reach(piece.width, piece.depth, piece.rot);
      expect(Math.abs(piece.x) + dx, piece.key).toBeLessThanOrEqual(G.roomX);
      expect(piece.z - dz, piece.key).toBeGreaterThanOrEqual(G.backZ);
      expect(piece.z + dz, piece.key).toBeLessThanOrEqual(G.frontZ);
    }
  });

  it("leaves a clear walk from the door to the programme", () => {
    for (let z = G.spawnZ; z > viewpointFor(world.units[0]!, world).z; z -= 40) expect(free(0, z), `in the way at z=${z}`).toBe(true);
  });

  it("can walk you from the door to every shelf, the set, the capsule and the noticeboard", () => {
    for (const face of [...world.units, world.screen, world.capsule, world.board]) {
      const at = viewpointFor(face, world);
      expect(free(at.x, at.z), `${face.key}: standing in something`).toBe(true);
      expect(reached(at), `${face.key}: no way there`).toBe(true);
    }
  });

  it("puts you between the front row and the set, not behind the seats", () => {
    const at = viewpointFor(world.screen, world);
    const front = venue.standing!.find((s) => s.key === "row-a")!;
    expect(at.x).toBeGreaterThan(front.x + front.depth / 2);
    expect(at.x).toBeLessThan(world.set.x - world.set.depth / 2);
  });
});
