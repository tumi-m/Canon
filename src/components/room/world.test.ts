import { afterEach, describe, expect, it, vi } from "vitest";
import type { Entry } from "@/lib/schema";
import { alongWay, behindWall, buildWorld, clearAt, collide, fits, G, hash, isTakenUp, lensFor, lying, LYING, nearestUnit, OUT, PILED, noRoomFor, placeAt, reach, routeTo, sectionsFor, sidle, signOf, standAt, viewpointFor, type Face, type World } from "./world";
import { loadArrangement, NOTHING_MOVED, type Arrangement, type Place, type Stood } from "@/lib/arrange";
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


describe("where the room says you are", () => {
  const world = buildWorld(entries);
  const at = (x: number, z: number, yaw: number) => nearestUnit([...world.units, world.hearth!, world.capsule], { x, z, yaw, pitch: 0 }, 700)?.label ?? null;
  it("is what you are facing, and not what you have your back to", () => {
    const [bookcase, crate] = [world.units.find((u) => u.key === "s0")!, world.units.find((u) => u.furniture === "crate")!];
    // at one end of it, looking straight at the cases there: the middle of it is half a room to the side
    expect(at(bookcase.fx - bookcase.width / 2 + 40, bookcase.fz + 260, 0)).toBe(bookcase.label);
    expect(at(bookcase.fx - bookcase.width / 2 + 40, bookcase.fz + 260, 360)).toBe(bookcase.label);
    expect(at(bookcase.fx, bookcase.fz + 260, 90)).not.toBe(bookcase.label);
    expect(at(bookcase.fx, bookcase.fz + 260, 180)).not.toBe(bookcase.label);
    expect(at(crate.fx + 300, crate.fz, -90)).toBe(crate.label);
    expect(at(crate.fx + 300, crate.fz, 90)).toBeNull();
    expect(at(world.capsule.fx, world.capsule.fz + 300, 0)).toBe(world.capsule.label);
  });
  it("is every place you are walked to, once you are there", () => {
    for (const v of VENUES) {
      const one = venueWorld(v.id, canonOf(16));
      const faces = [...one.units, ...(one.hearth ? [one.hearth] : []), one.screen, one.capsule, one.board];
      for (const face of faces) for (const aspect of [16 / 9, 4 / 3]) {
        const there = viewpointFor(face, one, aspect);
        if (Math.hypot(there.x - face.fx, there.z - face.fz) > 700) continue;
        expect(nearestUnit(faces, there, 700)?.label, `${v.id}: ${face.label}`).toBe(face.label);
      }
    }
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
      // and the capsule, which here is out on the floor with them, and is put down last
      const standing = boxes.slice(-venue.standing!.length - 1);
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
    expect(collide(world.start.x, world.start.z, world.boxes, world.bounds)).toEqual([world.start.x, world.start.z]);
  });

  it("stands nothing in anything else, however much there is to shelve", () => {
    for (const n of [1, 3, 5, 10, 40]) {
      const many = [...([3, 2, 1] as const).flatMap((w) => Array.from({ length: n }, () => entry(w))), ...Array.from({ length: n }, () => entry(3, true))];
      const { boxes } = buildWorld(many, venue.shelves, venue.furnished, venue.standing, venue.plan);
      boxes.forEach((p, i) => boxes.slice(i + 1).forEach((q, k) =>
        expect(p.x0 < q.x1 && p.x1 > q.x0 && p.z0 < q.z1 && p.z1 > q.z0, `boxes ${i} and ${i + 1 + k} with ${n}`).toBe(false)));
    }
  });

  it("leaves the middle aisle clear, from where you come in to the canon across the end of it", () => {
    const chief = world.units.find((u) => u.accepts.weight === 3 && !u.accepts.highlighted)!;
    for (let z = world.start.z; z > viewpointFor(chief, world).z; z -= 40) {
      expect(collide(world.start.x, z, world.boxes, world.bounds), `pushed aside at z=${z}`).toEqual([world.start.x, z]);
    }
    // it is ahead of you, and you are looking at it
    expect(Math.abs(chief.fx - world.start.x)).toBeLessThan(chief.width / 2);
    expect(Math.abs(world.start.yaw)).toBeLessThan(5);
  });

  it("does not let anybody walk through the capsule, which is out on the floor, or through where it is moved to", () => {
    const { fx, fz } = world.capsule;
    expect(clearAt(fx, fz, world.boxes, world.bounds)).toBe(false);
    const to = { x: 40, z: -260, rot: 90 };
    const now = buildWorld(entries, venue.shelves, venue.furnished, venue.standing, venue.plan, { furniture: { capsule: to }, pieces: {} });
    expect(now.arrangement.furniture).toEqual({ capsule: to });
    expect(clearAt(to.x, to.z, now.boxes, now.bounds)).toBe(false);
    // and it has not left anything behind it that you cannot see
    expect(clearAt(fx, fz, now.boxes, now.bounds)).toBe(true);
  });

  it("lets you pick up what came in, what it came in on, what you climb on and what you sit on, and none of the racks", () => {
    expect(world.movable.map((m) => m.label)).toEqual(["the crate", "the pallet", "the hand truck", "the steps", "the stool", "the capsule"]);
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
      const theta = (unit.rot * Math.PI) / 180;
      // forward is (sin yaw, -cos yaw), and a shelf's face looks out along (sin θ, cos θ)
      expect(-(Math.sin(yaw) * Math.sin(theta) - Math.cos(yaw) * Math.cos(theta))).toBeCloseTo(1, 6);
      // in front of its middle, or of the case next to the middle where that is a gap
      const aside = (at.x - unit.fx) * Math.cos(theta) - (at.z - unit.fz) * Math.sin(theta);
      expect(Math.abs(aside)).toBeLessThan(unit.sleeves.length % 2 ? unit.slot.w / 2 : unit.slot.w);
    }
  });

  /* Key four in the vault stood you in the next room, a step from the round door,
     looking at the steel of it: the trolley was on the far side of the wall. */
  it.each(VENUES.map((v) => v.id))("never stands you behind a wall, a rack or a door from what you came for: %s", (id) => {
    for (const canon of [entries, canonOf(1), canonOf(4), canonOf(9), canonOf(22), canonOf(60)]) {
      const there = venueWorld(id, canon);
      const behind: string[] = [];
      // what the building is made of that you cannot see over, but for what a shelf is let into
      const solid = there.things.filter((t) => t.built && t.height > G.floorY && (t.from ?? 0) < 100);
      for (const face of facesOf(there)) {
        const inside = (t: (typeof solid)[number], x: number, z: number) => {
          const [sin, cos] = [Math.sin((t.rot * Math.PI) / 180), Math.cos((t.rot * Math.PI) / 180)];
          const [dx, dz] = [x - t.x, z - t.z];
          return Math.abs(dx * cos - dz * sin) < t.width / 2 && Math.abs(dx * sin + dz * cos) < t.depth / 2;
        };
        const between = solid.filter((t) => t.key !== face.key && !inside(t, face.fx, face.fz) && !/^(books|boxes)-/.test(t.key));
        for (const aspect of [16 / 9, 1440 / 900, 4 / 3, 3 / 4, 390 / 844]) {
          const at = viewpointFor(face, there, aspect);
          const theta = (face.rot * Math.PI) / 180;
          for (const across of [-0.4, 0, 0.4]) {
            const to = { x: face.fx + Math.cos(theta) * face.width * across, z: face.fz - Math.sin(theta) * face.width * across };
            for (let i = 0; i < 200; i++) {
              const [x, z] = [at.x + ((to.x - at.x) * i) / 200, at.z + ((to.z - at.z) * i) / 200];
              const met = between.find((t) => inside(t, x, z));
              if (met) behind.push(`${face.label}, ${canon.length} pieces, at ${aspect.toFixed(2)}: from ${at.x.toFixed(0)} ${at.z.toFixed(0)} there is ${met.label} in front of it`);
            }
          }
        }
      }
      expect(behind).toEqual([]);
      // and the room says so itself: there is nothing in it that it has given up on
      expect([...there.already], `${canon.length} pieces`).toEqual([]);
    }
  });

  it("looks down into a crate and level at a shelf", () => {
    for (const unit of world.units) {
      const at = viewpointFor(unit, world);
      // a crate and the coffee table are below your eyes; a bookcase is not, and tipping your head at one makes every upright in it lean
      if (unit.furniture === "shelf") expect(Math.abs(at.pitch)).toBeLessThan(2);
      else expect(at.pitch).toBeLessThan(-10);
    }
  });

  /* Key three put the dot on the board between two rows, in five buildings, with
     the name of the shelf under the bottom of the picture: nothing to take, and
     nothing to say what it was. */
  it.each(VENUES.map((v) => v.id))("puts the dot on a case and the shelf's name in the picture: %s", (id) => {
    const v = venueById(id);
    for (const canon of [entries, canonOf(4), canonOf(9), canonOf(22), canonOf(38)]) {
      const there = buildWorld(canon, v.shelves, v.furnished, v.standing, v.plan);
      for (const unit of there.units.filter((u) => u.furniture === "shelf")) {
        for (const aspect of [1440 / 900, 1280 / 720, 390 / 844]) {
          const at = viewpointFor(unit, there, aspect);
          const [yaw, pitch, theta] = [at.yaw, at.pitch, unit.rot].map((d) => (d * Math.PI) / 180) as [number, number, number];
          const high = Math.tan((lensFor(aspect) * Math.PI) / 360);
          /** where a point on the face of it is in the picture: -1 to 1 across it, and up it */
          const seen = (along: number, down: number, out: number) => {
            const dx = unit.fx + along * Math.cos(theta) + out * Math.sin(theta) - at.x;
            const dz = unit.fz - along * Math.sin(theta) + out * Math.cos(theta) - at.z;
            const y = -(unit.fy + down);
            const ahead = dx * Math.sin(yaw) - dz * Math.cos(yaw);
            const deep = ahead * Math.cos(pitch) + y * Math.sin(pitch);
            return [(dx * Math.cos(yaw) + dz * Math.sin(yaw)) / deep / high / aspect, (y * Math.cos(pitch) - ahead * Math.sin(pitch)) / deep / high] as const;
          };
          const name = `${unit.label}, ${unit.sleeves.length} on it, at ${aspect.toFixed(2)}`;
          const under = unit.sleeves.some((s) => {
            const [x, y] = [s.left + unit.slot.w / 2 - unit.width / 2, s.y - unit.fy];
            // well on to it, not on its edge
            const [a, b] = [seen(x - unit.slot.w * 0.4, y - unit.slot.h * 0.42, 60), seen(x + unit.slot.w * 0.4, y + unit.slot.h * 0.42, 60)];
            return a[0] < 0 && b[0] > 0 && a[1] > 0 && b[1] < 0;
          });
          expect(under, `nothing under the dot: ${name}`).toBe(true);
          const sign = signOf(unit);
          for (const side of [-1, 1]) {
            const [x, y] = seen((side * sign.width) / 2, sign.down + sign.height / 2, 85);
            expect(Math.abs(x), `the name runs off the side: ${name}`).toBeLessThan(1);
            expect(y, `the name is under the picture: ${name}`).toBeGreaterThan(-0.9);
          }
        }
      }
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

describe("what the dot is on", () => {
  const eyeAt = (x: number, z: number) => ({ x, y: 0, z });
  // where the ray meets it: the front of the case
  const frontOf = (unit: World["units"][number], s: World["units"][number]["sleeves"][number], out = 60) => {
    const theta = (unit.rot * Math.PI) / 180;
    return { x: s.x + Math.sin(theta) * out, y: -s.y, z: s.z + Math.cos(theta) * out };
  };

  it("does not reach through the steel round the vault's door to the trolley behind it", () => {
    const vault = venueWorld("vault", entries);
    const loose = vault.units.find((u) => u.furniture === "crate")!;
    for (const s of loose.sleeves) expect(behindWall(vault, eyeAt(-162, 15), frontOf(loose, s, 0)), s.key).toBe(true);
    // nor, from the other side of the first room, through the door itself where it stands open
    const board = { x: vault.board.fx, y: -vault.board.fy, z: vault.board.fz };
    expect(behindWall(vault, eyeAt(-210, -10), board)).toBe(true);
  });

  it("goes through the hole, on a slant as well as straight, and by the sides of it that you cannot walk through", () => {
    const vault = venueWorld("vault", entries);
    const chief = vault.units[0]!;
    for (const from of [eyeAt(vault.start.x, vault.start.z), eyeAt(0, 300), eyeAt(180, 200)]) for (const s of chief.sleeves) expect(behindWall(vault, from, frontOf(chief, s)), `${s.key} from ${from.x}`).toBe(false);
    // over to the left of the hole at the height of your eyes, where the plan has the wall begin: and at your feet it has begun
    const beyond = (y: number) => ({ x: -190, y, z: -380 });
    expect(behindWall(vault, { x: -190, y: 0, z: 100 }, beyond(-10))).toBe(false);
    expect(behindWall(vault, { x: -190, y: 0, z: 100 }, beyond(-480))).toBe(true);
  });

  it.each(VENUES.map((v) => v.id))("still reaches everything on a shelf from where you are stood to look at it: %s", (id) => {
    for (const canon of [entries, canonOf(4), canonOf(22), canonOf(60)]) {
      const there = venueWorld(id, canon);
      for (const aspect of [16 / 9, 3 / 4, 390 / 844]) {
        for (const unit of there.units) {
          const at = viewpointFor(unit, there, aspect);
          for (const s of unit.sleeves) expect(behindWall(there, eyeAt(at.x, at.z), frontOf(unit, s, unit.furniture === "shelf" ? 60 : 0)), `${unit.label}: ${s.key}, ${canon.length} pieces`).toBe(false);
        }
        for (const face of [there.screen, there.capsule, there.board]) {
          const at = viewpointFor(face, there, aspect);
          expect(behindWall(there, eyeAt(at.x, at.z), { x: face.fx, y: -face.fy, z: face.fz }), face.label).toBe(false);
        }
        for (const l of there.loci) expect(behindWall(there, eyeAt(there.hearth!.fx + 500, there.hearth!.fz), { x: l.x, y: -l.y, z: l.z }), l.key).toBe(false);
      }
    }
  });
});

describe("the pile you keep going back to", () => {
  it.each([["den", 1], ["den", 3], ["den", 7], ["den", 12], ["library", 1], ["library", 3], ["library", 7]] as const)("puts the dot on the top cover, and stands you over it: %s with %i in it", (id, many) => {
    const picks = canonOf(many).map((e) => ({ ...e, weight: 1 as const, highlighted: true }));
    const world = venueWorld(id, picks);
    const pile = world.units.find((u) => u.furniture === "table")!;
    const cases = lying(pile.sleeves);
    expect(cases).toHaveLength(many);
    for (const aspect of [1440 / 900, 390 / 844]) {
      const at = viewpointFor(pile, world, aspect);
      const down = Math.tan((-at.pitch * Math.PI) / 180);
      const yaw = (at.yaw * Math.PI) / 180;
      // what the middle of the view goes through first, going down the pile from the top
      const hit = [...cases].sort((a, b) => b.high - a.high).find((c) => {
        const out = (pile.fy - c.high - PILED / 2 + 1) / down;
        const [x, away] = [at.x + Math.sin(yaw) * out - pile.fx - c.x, -(at.z - Math.cos(yaw) * out - pile.fz) - c.y];
        const [cos, sin] = [Math.cos(c.turn), Math.sin(c.turn)];
        return Math.abs(x * cos + away * sin) < LYING.w / 2 - 4 && Math.abs(away * cos - x * sin) < LYING.h / 2 - 4;
      });
      expect(hit, `${aspect}`).toBe(cases.at(-1));
      // over it, and not across the table from it; a tall pile brings its top cover up towards your eyes, and there is no helping that
      if (many === 1) expect(-at.pitch).toBeGreaterThan(id === "den" ? 30 : 25);
    }
  });

  it("lets each one down on the last without its band going into it", () => {
    const cases = lying(Array.from({ length: 4 }, (_, i) => ({ key: `s1-${i}` })));
    cases.slice(1).forEach((c, i) => expect(c.high - cases[i]!.high).toBeGreaterThanOrEqual(22 + 1.8));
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

  it("stands its desk and its walls in nothing else, however much there is to shelve", () => {
    for (const n of [1, 5, 10, 40]) {
      const canon = ([3, 2, 1] as const).flatMap((w) => Array.from({ length: n }, () => entry(w)));
      const { boxes } = build([...canon, ...Array.from({ length: n }, () => entry(3, true))]);
      // two things are meant to meet: the round door hangs on the wall, and the canon's own case is let into its block
      const [wall, , door, block] = boxes.slice(-venue.standing!.length);
      const own = new Set([wall, door]);
      for (const desk of boxes.slice(-venue.standing!.length)) {
        for (const box of boxes) {
          if (box === desk || (own.has(box) && own.has(desk))) continue;
          if ((desk === block || box === block) && (desk === boxes[0] || box === boxes[0])) continue;
          expect(desk.x0 < box.x1 && desk.x1 > box.x0 && desk.z0 < box.z1 && desk.z1 > box.z0, `in ${JSON.stringify(box)} with ${n}`).toBe(false);
        }
      }
    }
  });

  it("leaves a clear walk from where you come in, through the round door, to the case in the middle", () => {
    const { start } = world;
    for (let z = start.z; z > viewpointFor(world.units[0]!, world).z; z -= 40) expect(stands(start.x, z), `pushed aside at z=${z}`).toBe(true);
  });

  it("lets nobody through the wall between its two rooms but by the hole in it", () => {
    const { bounds } = world;
    for (let x = bounds.xMin; x <= bounds.xMax; x += 10) if (Math.abs(x) > 40) expect(stands(x, -155), `through the concrete at x=${x}`).toBe(false);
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
    // the screen is on the far wall, and the seats look down the room at it
    expect(at.z).toBeLessThan(front.z - front.depth / 2);
    expect(at.z).toBeGreaterThan(world.set.z + world.set.depth / 2);
  });

  it("keeps its shelves out of each other and off the stage, however much there is to shelve", () => {
    for (const count of [1, 5, 16, 60, 300]) {
      const many = ([1, 2, 3] as const).flatMap((weight) => Array.from({ length: count }, (_, i) => entry(weight, weight === 3 && i % 2 === 0)));
      const packed = buildWorld(many, venue.shelves, false, venue.standing, venue.plan);
      for (const [i, p] of packed.boxes.entries())
        for (const [j, q] of packed.boxes.entries()) {
          if (j <= i) continue;
          const overlap = p.x0 < q.x1 && p.x1 > q.x0 && p.z0 < q.z1 && p.z1 > q.z0;
          expect(overlap, `${count} of each: box ${i} and box ${j} overlap`).toBe(false);
        }
    }
  });

  it("opens with the programme and the screen both in view, and nothing in the way of the programme", () => {
    const { start } = world;
    expect(free(start.x, start.z)).toBe(true);
    const across = (x: number, z: number) => (Math.atan2(x - start.x, start.z - z) * 180) / Math.PI - start.yaw;
    const programme = world.units[0]!;
    for (const edge of [programme.fx - programme.width / 2, programme.fx + programme.width / 2]) expect(Math.abs(across(edge, programme.fz))).toBeLessThan(38);
    for (const edge of [world.set.x - world.set.picture.width / 2, world.set.x + world.set.picture.width / 2]) expect(Math.abs(across(edge, world.set.z))).toBeLessThan(38);
  });
});

/* ---------- moving things about ---------- */

/** a canon of this many, an equal share on every shelf, each with an address of its own */
const canonOf = (n: number): Entry[] =>
  Array.from({ length: n }, (_, i) => ({
    work: { id: `w${i}`, kind: "youtube" as const, title: `piece ${i}`, url: urlOf(i), runtime: "1m" },
    why: "because",
    weight: ([3, 2, 1, 3] as const)[i % 4]!,
    highlighted: i % 4 === 3,
  }));
/** the same rolls of the dice every time, for what is done at random */
function rolls(seed: number): () => number {
  let at = seed >>> 0;
  return () => (at = (Math.imul(at, 1664525) + 1013904223) >>> 0) / 4294967296;
}
const urlOf = (i: number) => `https://example.com/${i}`;
const venueWorld = (id: string, canon: readonly Entry[], arrangement?: Arrangement) => {
  const v = venueById(id);
  return buildWorld(canon, v.shelves, v.furnished, v.standing, v.plan, arrangement);
};
const moved = (furniture: Record<string, Stood>, pieces: Record<string, Place> = {}): Arrangement => ({ furniture, pieces });
/**
 * Where you can really walk to from where you come in, a shuffle at a time.
 *
 * It has nothing to do with how world.ts answers the same question: no wider
 * berth, no runs, no shortcuts, only one place after another that is not in
 * the furniture, looked at again half way there. Twenty at a step does for
 * nearly everything; a place it cannot find that way is looked for again five
 * at a step, before anybody is accused of anything. In a hurry it does without
 * that, where another place would do as well.
 */
function walk(world: World): (x: number, z: number, hurry?: boolean) => boolean {
  const { boxes, bounds, start } = world;
  const free = (x: number, z: number) => clearAt(x, z, boxes, bounds);
  const flood = (step: number) => {
    const wide = Math.ceil(2100 / step);
    const been = new Uint8Array((2 * wide + 1) ** 2);
    const id = (i: number, j: number) => (i + wide) * (2 * wide + 1) + j + wide;
    const at = (i: number, j: number) => [start.x + i * step, start.z + j * step] as const;
    const next: [number, number][] = free(start.x, start.z) ? [[0, 0]] : [];
    if (next.length) been[id(0, 0)] = 1;
    while (next.length) {
      const [i, j] = next.pop()!;
      for (const [a, b] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]] as const) {
        if (been[id(a, b)] || !free(...at(a, b)) || !free(...at((a + i) / 2, (b + j) / 2))) continue;
        been[id(a, b)] = 1;
        next.push([a, b]);
      }
    }
    return (x: number, z: number) => {
      const [i, j] = [Math.round((x - start.x) / step), Math.round((z - start.z) / step)];
      for (let a = i - 2; a <= i + 2; a++) {
        for (let b = j - 2; b <= j + 2; b++) {
          if (!been[id(a, b)]) continue;
          const [px, pz] = at(a, b);
          if ([0.2, 0.4, 0.6, 0.8].every((t) => free(x + (px - x) * t, z + (pz - z) * t))) return true;
        }
      }
      return false;
    };
  };
  const strides = flood(20);
  let shuffles: ReturnType<typeof flood> | undefined;
  return (x, z, hurry = false) => free(x, z) && (strides(x, z) || (!hurry && (shuffles ??= flood(5))(x, z)));
}
const thingIn = (world: World, key: string) => world.things.find((t) => t.key === key)!;
const facesOf = (world: World): (Face & { label: string })[] => [...world.units, ...(world.hearth ? [world.hearth] : []), world.screen, world.capsule, world.board];

describe("a room nobody has touched", () => {
  /* The five buildings as they were the day things could first be moved, and
     what each came out as then with nothing, one piece, sixteen and a hundred
     and forty-four in it. They are written out here, and not read from
     venues.ts, so that a building can go on being furnished without anybody
     having to come and change what "exactly" was. (The den's furniture is in
     world.ts itself: move that, and the den's four go with it.) */
  const THEN = {
    den: [["the ones that changed me", "played to death", "the good shelf", "odds and ends"], true, [], { start: { x: -20, z: 285, yaw: 1, pitch: -4 }, lamps: [{ key: "pendant-a", x: -300, y: -232, z: -820 }, { key: "pendant-b", x: 610, y: -232, z: 60 }] }],
    library: [["the canon", "annotated", "the collection", "marginalia"], true, [], { ceiling: -900, spots: { changed: { x: -190, maxWidth: 1000 }, good: { x: 1020, z: -760, maxWidth: 640 }, odds: { furniture: "shelf", x: -1020, y: -50, z: -60, rot: 90, tilt: 0, maxWidth: 480 }, played: { x: 222, y: 152, z: -462 } }, set: { x: 960, z: 70 }, capsule: { fx: 745, fz: -1436, rot: -7 }, board: { fz: 606 }, lamps: [{ key: "hoop-a", x: -110, y: -350, z: -800 }, { key: "hoop-b", x: 90, y: -350, z: 60 }], home: { furniture: [{ key: "fireplace", x: -950, z: -760, rot: 90, width: 460, depth: 200 }, { key: "armchair", x: -640, z: -1050, rot: -30, width: 190, depth: 190 }, { key: "reading-table", x: 215, z: -560, rot: 90, width: 640, depth: 250 }, { key: "globe", x: 480, z: -1190, rot: 0, width: 110, depth: 110 }, { key: "lectern", x: -770, z: -330, rot: 48, width: 100, depth: 90 }, { key: "clock", x: -330, z: 710, rot: 180, width: 132, depth: 92 }, { key: "carved-chair", x: 330, z: 680, rot: 180, width: 130, depth: 130 }, { key: "bust", x: 960, z: 680, rot: -135, width: 90, depth: 90 }], window: { x: 745, y: -245, width: 330, height: 630 }, door: { x: 0, width: 230, height: 430 }, rugs: [{ x: 60, z: -560, width: 800, depth: 1240 }] }, start: { x: -44, z: 490, yaw: -3, pitch: -1 } }],
    vault: [["sealed", "held", "deposited", "loose"], false, [{ key: "desk", x: 425, z: -318, rot: 0, width: 398, depth: 262 }], {}],
    seedbank: [["the seed stock", "duplicated", "catalogued", "samples"], false, [{ key: "rack-left", x: -988, z: 90, rot: 90, width: 620, depth: 124 }, { key: "rack-front", x: 690, z: 696, rot: 180, width: 680, depth: 124 }, { key: "rack-back", x: 814, z: -1496, rot: 0, width: 446, depth: 124 }, { key: "pallet", x: 440, z: -430, rot: -14, width: 226, depth: 150 }, { key: "hand-truck", x: -470, z: 688, rot: 172, width: 108, depth: 126 }], {}],
    cinema: [["the programme", "held over", "the back catalogue", "shorts"], false, [{ key: "row-a", x: 368, z: 70, rot: 90, width: 466, depth: 118 }, { key: "row-b", x: 176, z: 70, rot: 90, width: 466, depth: 118 }, { key: "projection", x: -990, z: 70, rot: 90, width: 420, depth: 120 }, { key: "bench", x: 725, z: -1470, rot: 0, width: 250, depth: 92 }, { key: "palm-back", x: 958, z: -1464, rot: 0, width: 130, depth: 130 }, { key: "palm-front", x: 958, z: 664, rot: 0, width: 130, depth: 130 }, { key: "rope", x: 400, z: 676, rot: 0, width: 440, depth: 44 }], {}],
  } satisfies Record<string, [string[], boolean, Parameters<typeof buildWorld>[3], Parameters<typeof buildWorld>[4]]>;
  const CAME_OUT = {
    den: { 0: "oa9ff2", 1: "10qjx2u", 16: "1bwoa15", 144: "6hrdst" },
    library: { 0: "1rm1dy9", 1: "1b0npre", 16: "1r9i3ha", 144: "100hi0l" },
    vault: { 0: "iigyyz", 1: "1yxc0he", 16: "14nthkl", 144: "1bbxtgo" },
    seedbank: { 0: "o4dhfm", 1: "1cy8qgr", 16: "1dpj58e", 144: "50klkj" },
    cinema: { 0: "1ewy5tt", 1: "qafuek", 16: "m9r4lz", 144: "1x0ucrs" },
  };

  const asItWas = ({ things, movable, arrangement, already, ...rest }: World) => {
    void [things, movable, arrangement, already];
    // the day it was written down every set was the one set, and nothing said how big its picture was: now one of them is a cinema's
    const { picture, ...set } = rest.set;
    expect(picture).toEqual({ width: 600, height: 338, foot: 182 });
    return { ...rest, set };
  };
  const print = (world: World) => hash(JSON.stringify(asItWas(world), (_, v) => (typeof v === "number" ? Math.round(v * 1e6) / 1e6 + 0 : v))).toString(36);

  it.each(Object.keys(THEN) as (keyof typeof THEN)[])("is exactly the room it always was: %s", (id) => {
    const [shelves, furnished, standing, plan] = THEN[id];
    for (const n of [0, 1, 16, 144] as const) expect(print(buildWorld(canonOf(n), shelves, furnished, standing, plan)), `${n} pieces`).toBe(CAME_OUT[id][n]);
  });

  it("is the same room whether it is told that nothing has moved or told nothing", () => {
    for (const v of VENUES) {
      for (const n of [0, 1, 16, 144]) {
        const world = venueWorld(v.id, canonOf(n));
        expect(venueWorld(v.id, canonOf(n), NOTHING_MOVED)).toEqual(world);
        expect(world.arrangement).toBe(NOTHING_MOVED);
        // nor does putting a thing down exactly where it was count as moving it
        const still = moved(Object.fromEntries(world.movable.map(({ key, x, z, rot }) => [key, { x, z, rot }])));
        expect(venueWorld(v.id, canonOf(n), still)).toEqual(world);
      }
    }
  });

  it("knows what every box in it is a box round", () => {
    for (const v of VENUES) {
      const world = venueWorld(v.id, canonOf(144));
      expect(world.things.flatMap((t) => t.boxes)).toEqual(world.boxes);
      for (const t of world.things) for (const b of t.boxes) expect(t.x > b.x0 && t.x < b.x1 && t.z > b.z0 && t.z < b.z1, `${v.id}: ${t.key}`).toBe(true);
    }
  });
});

describe("what can be moved", () => {
  it("is everything that is not built in, by a name you would call it", () => {
    const called = (id: string) => venueWorld(id, canonOf(16)).movable.map((m) => m.label);
    expect(called("den")).toEqual([
      "the crate", "the armchair", "the sofa", "the coffee table", "the lamp table", "the tall clock", "the wireless and its table", "the plant", "the plant", "the capsule", "the rug", "the rug", "the rug",
    ]);
    expect(called("library")).toEqual(["the armchair", "the reading table", "the globe", "the lectern", "the tall clock", "the carved chair", "the bust", "the capsule", "the rug"]);
    expect(called("vault")).toEqual(["the trolley", "the desk", "the green chair", "the hand truck", "the capsule"]);
    for (const v of VENUES) {
      const { movable, units, hearth } = venueWorld(v.id, canonOf(16));
      const keys = movable.map((m) => m.key);
      expect(new Set(keys).size).toBe(keys.length);
      for (const fixed of ["board", "set", hearth?.key, ...units.filter((u) => u.furniture === "shelf").map((u) => u.key)]) expect(keys, v.id).not.toContain(fixed);
    }
  });

  it("goes where it is put, turned the way it is turned, in every list it is in", () => {
    const crate = { x: 760, z: -860, rot: -70 };
    const capsule = { x: -440, z: -590, rot: 45 };
    const sofa = { x: 320, z: -740, rot: 0 };
    const world = venueWorld("den", canonOf(16), moved({ sofa, capsule, crate, "rug-2": { x: 300, z: -900, rot: 12 } }));
    expect(world.home!.furniture.find((f) => f.key === "sofa")).toMatchObject(sofa);
    expect(world.capsule).toMatchObject({ fx: capsule.x, fz: capsule.z, rot: capsule.rot });
    expect(world.home!.rugs[2]).toMatchObject({ x: 300, z: -900, rot: 12 });
    const unit = world.units.find((u) => u.furniture === "crate")!;
    expect(unit).toMatchObject({ fx: crate.x, fz: crate.z, rot: crate.rot });
    expect(unit.sleeves.length).toBeGreaterThan(0);
    for (const s of unit.sleeves) expect(Math.hypot(s.x - crate.x, s.z - crate.z)).toBeLessThan(unit.width / 2);
    for (const key of ["sofa", "capsule", "crate", "rug-2"]) expect(world.movable.find((m) => m.key === key)).toBe(thingIn(world, key));
    // and you walk round it there, and no longer where it was
    for (const at of [sofa, crate, capsule]) expect(clearAt(at.x, at.z, world.boxes, world.bounds)).toBe(false);
    expect(clearAt(330, 70, venueWorld("den", canonOf(16)).boxes, world.bounds)).toBe(false);
    expect(clearAt(330, 70, world.boxes, world.bounds)).toBe(true);
  });

  it("can be walked right up to when it stands cornerwise", () => {
    // one square box round a turned sofa is three times the size of the sofa
    const world = venueWorld("den", canonOf(16), moved({ sofa: { x: 220, z: -820, rot: 45 } }));
    const sofa = thingIn(world, "sofa");
    expect(world.arrangement.furniture).toHaveProperty("sofa");
    const across = Math.SQRT1_2;
    const behind = (out: number, along: number) => [sofa.x - (sofa.depth / 2 + out) * across + along * across, sofa.z - (sofa.depth / 2 + out) * across - along * across] as const;
    for (const along of [-160, 0, 160]) {
      expect(clearAt(...behind(20, along), world.boxes, world.bounds)).toBe(false);
      expect(clearAt(...behind(260, along), world.boxes, world.bounds)).toBe(true);
    }
  });
});

describe("a table that is moved", () => {
  /** where things on it are, measured from it */
  const laid = (world: World, key: string) => {
    const t = thingIn(world, key);
    const from = (x: number, z: number, rot: number) => {
      const a = (t.rot * Math.PI) / 180;
      const [dx, dz] = [x - t.x, z - t.z];
      return [dx * Math.cos(a) - dz * Math.sin(a), dx * Math.sin(a) + dz * Math.cos(a), rot - t.rot];
    };
    const pile = world.units.find((u) => u.furniture === "table")!;
    return [from(pile.fx, pile.fz, pile.rot), ...pile.sleeves.map((s) => from(s.x, s.z, 0).slice(0, 2)), ...world.loci.filter((l) => l.on === key).map((l) => from(l.x, l.z, l.rot))].flat();
  };

  it.each([["den", "coffee-table", { x: -60, z: -620, rot: 20 }], ["library", "reading-table", { x: 60, z: -640, rot: 65 }]] as const)("takes its pile with it: %s", (id, key, to) => {
    const canon = canonOf(144);
    const [was, now] = [venueWorld(id, canon), venueWorld(id, canon, moved({ [key]: to }))];
    expect(now.arrangement.furniture).toEqual({ [key]: to });
    const [before, after] = [laid(was, key), laid(now, key)];
    expect(before.length).toBeGreaterThan(70);
    before.forEach((n, i) => expect(after[i]).toBeCloseTo(n, 4));
    // and the scene is told what to hang on it
    const pile = now.units.find((u) => u.furniture === "table")!;
    expect(thingIn(now, key).carries).toEqual([pile.key]);
    expect(now.units.filter((u) => u !== pile)).toEqual(was.units.filter((u) => u.key !== pile.key));
  });

  it("takes a piece somebody stood on it as well, and gives it back where it was", () => {
    const canon = canonOf(16);
    const eye = { x: 560, y: 0, z: 520 };
    const put = placeAt(venueWorld("den", canon), { x: 640, y: -171, z: -30 }, { x: 0, y: 1, z: 0 }, eye, 2);
    if (!put.ok) throw new Error(put.why);
    expect(put.place).toMatchObject({ on: "coffee-table", mount: "stand", y: 171 });
    const pieces = { [urlOf(2)]: put.place };
    const [was, now] = [venueWorld("den", canon, moved({}, pieces)), venueWorld("den", canon, moved({ "coffee-table": { x: -60, z: -620, rot: 20 } }, pieces))];
    expect(was.loci.at(-1)).toMatchObject({ entry: 2, on: "coffee-table", y: 171 - OUT.stand.height / 2, put: true });
    // near where it was pointed at, and turned to whoever put it there
    expect(Math.hypot(was.loci.at(-1)!.x - 640, was.loci.at(-1)!.z + 30)).toBeLessThan(45);
    laid(was, "coffee-table").forEach((n, i) => expect(laid(now, "coffee-table")[i]).toBeCloseTo(n, 4));
    expect(now.loci.at(-1)!.x).not.toBeCloseTo(was.loci.at(-1)!.x, 0);
  });
});

describe("a piece with a place of its own", () => {
  const canon = canonOf(16);
  const world = venueWorld("den", canon);
  const onWall: Place = { x: 1046, y: -60, z: 560, rot: -90, mount: "wall" };
  const onFloor: Place = { x: -300, y: G.floorY, z: -300, rot: 30, mount: "stand" };
  const everywhere = (w: World, entry: number) => [...w.units.flatMap((u) => u.sleeves.filter((s) => s.entry === entry).map((s) => s.key)), ...w.loci.filter((l) => l.entry === entry).map((l) => l.key)];

  it("is there, and nowhere else", () => {
    // the third is in the pile and in the bookcase, and the first is over the mantel
    for (const entry of [3, 0, 1, 2]) {
      expect(everywhere(world, entry).length).toBeGreaterThan(0);
      for (const place of [onWall, onFloor]) {
        const now = venueWorld("den", canon, moved({}, { [urlOf(entry)]: place }));
        expect(everywhere(now, entry)).toEqual([`put-${entry}`]);
        expect(now.loci.find((l) => l.entry === entry)).toMatchObject({ x: place.x, z: place.z, rot: place.rot, mount: place.mount, place: "where it was put", put: true, ...OUT_SIZE[place.mount] });
        for (let other = 0; other < 16; other++) if (other !== entry) expect(everywhere(now, other)).toEqual(everywhere(world, other));
      }
    }
  });
  const OUT_SIZE = { wall: { width: OUT.wall.width, height: OUT.wall.height }, stand: { width: OUT.stand.width, height: OUT.stand.height } };

  it("leaves a gap, and the shelf as it was: nothing closes up, and nothing else moves", () => {
    const good = world.units.find((u) => u.accepts.weight === 2)!;
    const all = Object.fromEntries(good.sleeves.map((s, i) => [urlOf(s.entry), { ...onFloor, x: -200 + i * 160, z: -700, rot: 0 }]));
    const now = venueWorld("den", canon, moved({}, all));
    const bare = now.units.find((u) => u.key === good.key)!;
    expect(Object.keys(now.arrangement.pieces)).toHaveLength(good.sleeves.length);
    expect({ ...bare, sleeves: good.sleeves }).toEqual(good);
    expect(bare.sleeves).toEqual([]);
    const first = { [urlOf(0)]: onFloor };
    // take the picture down from over the mantel and the wall is bare: nobody else is hung there for you
    expect(venueWorld("den", canon, moved({}, first)).loci.map((l) => l.key)).toEqual(["mantel-left", "mantel-right", "put-0"]);
  });

  it("is walked round if it is on the floor, and not if it is not", () => {
    const stood = venueWorld("den", canon, moved({}, { [urlOf(0)]: onFloor }));
    expect(clearAt(onFloor.x, onFloor.z, stood.boxes, stood.bounds)).toBe(false);
    expect(venueWorld("den", canon, moved({}, { [urlOf(0)]: onWall })).boxes).toEqual(world.boxes);
  });

  it("is the same piece once it has been kept, though the draft of it had the link as it was pasted", () => {
    const at = (url: string) => canonOf(3).map((e, i) => (i === 2 ? { ...e, work: { ...e.work, url } } : e));
    const pasted = "https://youtu.be/dQw4w9WgXcQ?si=share";
    for (const url of [pasted, "https://www.youtube.com/watch?v=dQw4w9WgXcQ"]) {
      expect(venueWorld("den", at(url), moved({}, { [pasted]: onFloor })).loci.at(-1)).toMatchObject({ entry: 2, put: true });
    }
  });

  it("is only one of two that have the same address", () => {
    const twins = canonOf(6).map((e) => ({ ...e, work: { ...e.work, url: urlOf(0) } }));
    const now = venueWorld("den", twins, moved({}, { [urlOf(0)]: onFloor }));
    expect(now.loci.filter((l) => l.put)).toHaveLength(1);
    for (let i = 0; i < 6; i++) expect(everywhere(now, i).length).toBeGreaterThan(0);
  });

  it("makes the same room whichever of them was put down first", () => {
    // it is asked about with the one in your hands last, and built with it wherever it was in the list
    const places = [[0, -300, -300], [5, 200, -700], [2, -150, -900]].map(([i, x, z]) => [urlOf(i!), { ...onFloor, x: x!, z: z! }] as const);
    const [one, other] = [places, [...places].reverse()].map((list) => venueWorld("den", canon, moved({}, Object.fromEntries(list))));
    expect(Object.keys(one!.arrangement.pieces)).toHaveLength(3);
    expect(other!.boxes).toEqual(one!.boxes);
  });

  it("that is not in the canon today is nowhere, and has its place kept for it", () => {
    const now = venueWorld("den", canon, moved({}, { "https://example.com/gone": onFloor }));
    expect({ ...now, arrangement: NOTHING_MOVED }).toEqual(world);
    expect(now.arrangement.pieces).toEqual({ "https://example.com/gone": onFloor });
  });
});

describe("a piece in somebody's hands", () => {
  const canon = canonOf(16);
  const v = VENUES.find((one) => one.id === "den")!;
  const holding = (piece: number, a: Arrangement = NOTHING_MOVED) => buildWorld(canon, v.shelves, v.furnished, v.standing, v.plan, a, piece);
  const wall: Place = { x: 1046, y: -60, z: 560, rot: -90, mount: "wall" };
  const over = holding(5).loci.find((l) => l.key === "over-mantel")!;
  const there: Place = { x: over.x, y: over.y, z: over.z, rot: over.rot, mount: "wall" };

  it("is nowhere in the room, wherever it was", () => {
    for (const a of [NOTHING_MOVED, moved({}, { [urlOf(0)]: wall }), moved({}, { [urlOf(3)]: wall })]) {
      for (const piece of [0, 3]) {
        const world = holding(piece, a);
        expect([...world.units.flatMap((u) => u.sleeves), ...world.loci].some((one) => one.entry === piece)).toBe(false);
        expect(world.arrangement.pieces[urlOf(piece)]).toBeUndefined();
      }
    }
  });

  it("does not have what has been hung over the fire since taken down again", () => {
    const both = moved({}, { [urlOf(0)]: wall, [urlOf(5)]: there });
    expect(venueWorld("den", canon, both).arrangement).toEqual(both);
    const world = holding(0, both);
    expect(world.loci.find((l) => l.entry === 5)).toMatchObject({ put: true });
    expect(world.arrangement).toEqual(moved({}, { [urlOf(5)]: there }));
    // and its own frame is not there to be put back in
    expect(isTakenUp(world, over)).toBe(true);
    expect(isTakenUp(holding(0, moved({}, { [urlOf(0)]: wall })), over)).toBe(false);
  });
});

describe("whether a thing will go there", () => {
  const den = venueWorld("den", canonOf(16));
  const why = (world: World, key: string, to: Stood, you?: { x: number; z: number }) => {
    const answer = fits(world, key, to, you);
    return answer.ok ? "yes" : answer.why;
  };

  it("says so in words you could put on the screen", () => {
    expect(why(den, "sofa", { x: 240, z: -640, rot: 0 })).toBe("yes");
    expect(why(den, "rug-2", { x: 560, z: 70, rot: 30 })).toBe("yes"); // under the coffee table, which is what a rug is for
    expect(why(den, "sofa", { x: 1000, z: -300, rot: 0 })).toBe("there is a wall there");
    expect(why(den, "rug-2", { x: 1000, z: -300, rot: 0 })).toBe("there is a wall there");
    expect(why(den, "armchair", { x: 640, z: 70, rot: 0 })).toBe("the coffee table is there");
    expect(why(den, "armchair", { x: 0, z: -1440, rot: 0 })).toBe("there is a bookcase there");
    expect(why(den, "armchair", { x: -1003, z: -640, rot: 0 })).toBe("there is a wall there");
    expect(why(den, "armchair", { x: -940, z: -640, rot: 90 })).toBe("the wireless and its table are there");
    expect(why(den, "armchair", { x: 0, z: 650, rot: 180 })).toBe("that is across the door");
    expect(why(den, "armchair", { x: 180, z: 440, rot: 180 })).toBe("that is where you come in");
    expect(why(den, "sofa", { x: -60, z: -80, rot: 0 })).toBe("nobody could get to the ones that changed me");
    expect(why(den, "clock", { x: 640, z: -760, rot: 90 })).toBe("it would hide the good shelf");
    expect(why(den, "fireplace", { x: 0, z: 0, rot: 0 })).toBe("that does not move");
    expect(why(den, "a hat", { x: 0, z: 0, rot: 0 })).toBe("that does not move");
    for (const nowhere of [{ x: NaN, z: 0, rot: 0 }, { x: 0, z: Infinity, rot: 0 }, { x: 0, z: 0, rot: NaN }]) expect(why(den, "sofa", nowhere)).toBe("that is nowhere in the room");
  });

  it("does not put a piece you have stood on the floor under the sofa", () => {
    const put = venueWorld("den", canonOf(16), moved({}, { [urlOf(1)]: { x: 240, y: 290, z: -640, rot: 0, mount: "stand" } }));
    expect(why(put, "sofa", { x: 240, z: -640, rot: 0 })).toBe("there is a piece there");
  });

  it("minds what is standing on a thing as well as the thing", () => {
    // the coffee table goes under a picture; the case at the back of the coffee table does not
    const under = { x: 885, z: G.frontZ - 92, rot: 180 };
    const picture: Place = { x: 760, y: G.floorY - 165 - OUT.wall.height / 2, z: G.frontZ - 4, rot: 180, mount: "wall" };
    const stood: Place = { x: 125, y: G.floorY - 119, z: -68, rot: 0, mount: "stand", on: "coffee-table" };
    const hung = venueWorld("den", canonOf(16), moved({}, { [urlOf(0)]: picture }));
    const both = venueWorld("den", canonOf(16), moved({}, { [urlOf(0)]: picture, [urlOf(2)]: stood }));
    expect(Object.keys(both.arrangement.pieces)).toHaveLength(2);
    expect(why(hung, "coffee-table", under)).toBe("yes");
    expect(why(both, "coffee-table", under)).toBe("there is a piece there");
  });

  it("does not cut the room in two, though you could see the bookcase over the top of it", () => {
    // the capsule laid from the crate to the lamp table: the whole of the back of the room is behind it
    expect(why(den, "capsule", { x: -60, z: -560, rot: 0 })).toBe("nobody could get to the ones that changed me");
  });

  it("does not shut you in, if it is told where you are", () => {
    // the clock in the gap between the door and the sofa, with you the other side of it by the set
    const [across, you] = [{ x: 0, z: 500, rot: 90 }, { x: 700, z: 350 }];
    expect(why(den, "clock", across)).toBe("yes");
    expect(why(den, "clock", across, { x: -300, z: 300 })).toBe("yes");
    expect(why(den, "clock", across, you)).toBe("that would shut you in");
    expect(walk(den)(you.x, you.z)).toBe(true);
    expect(walk(venueWorld("den", canonOf(16), moved({ clock: across })))(you.x, you.z)).toBe(false);
  });

  it("goes to the wall when it is near one, with its back to it", () => {
    const thing = thingIn(den, "console");
    expect(sidle(den, "console", { x: 1050 - thing.depth / 2 - 50, z: 400, rot: 12 })).toEqual({ x: 1050 - thing.depth / 2 - 2, z: 400, rot: -90 });
    expect(sidle(den, "console", { x: 300, z: 760 - 70, rot: 12 })).toMatchObject({ x: 300, rot: 180 });
    // no nearer the corner than it is long, and not at all if it is out in the room
    expect(sidle(den, "console", { x: 1030, z: 700, rot: 0 }).z + thing.width / 2).toBeLessThanOrEqual(760);
    const out = { x: 0, z: -300, rot: 33 };
    expect(sidle(den, "console", out)).toBe(out);
    // the library's walls are books
    const library = venueWorld("library", canonOf(16));
    const clock = thingIn(library, "clock");
    const back = sidle(library, "clock", { x: -900, z: 100, rot: 0 });
    expect(back).toMatchObject({ x: -1050 + 106 + clock.depth / 2 + 2, rot: 90 });
    expect(fits(library, "clock", back)).toEqual({ ok: true });
    expect(sidle(den, "rug-2", { x: -760, z: -300, rot: 4 })).toEqual({ x: -760, z: -300, rot: 4 });
  });
});

describe("a shelf there was none of until now", () => {
  it("goes where it goes, and what was standing there is told of by not being in the arrangement", () => {
    const canon = canonOf(16).filter((e) => e.weight !== 1);
    const spot = { x: -560, z: -480, rot: 0 };
    expect(venueWorld("den", canon, moved({ sofa: spot })).arrangement.furniture).toEqual({ sofa: spot });
    const full = venueWorld("den", canonOf(16), moved({ sofa: spot }));
    expect(full.arrangement).toEqual(NOTHING_MOVED);
    expect(noRoomFor(moved({ sofa: spot }), full, String)).toEqual(["the sofa"]);
  });

  it("is told of by what it is called: a piece by its title, and more than two of them by how many", () => {
    const den = venueWorld("den", canonOf(16));
    const places = (n: number) => moved({}, Object.fromEntries(Array.from({ length: n }, (_, i) => [urlOf(i), { x: 0, y: 0, z: 0, rot: 0, mount: "stand" as const }])));
    const titleOf = (name: string) => `number ${name.split("/").pop()}`;
    expect(noRoomFor(places(1), den, titleOf)).toEqual([`“${titleOf(urlOf(0))}”`]);
    expect(noRoomFor(places(2), den, titleOf)).toHaveLength(2);
    expect(noRoomFor(places(3), den, titleOf)).toEqual(["3 pieces"]);
  });
});

describe("a shelf that has not finished growing", () => {
  const some = (n: number, weight: 1 | 2 | 3, highlighted = false): Entry[] => Array.from({ length: n }, (_, i) => ({ ...canonOf(1)[0]!, work: { ...canonOf(1)[0]!.work, id: `${weight}${highlighted}${i}`, url: `https://example.com/${weight}/${highlighted}/${i}` }, weight, highlighted }));
  const small = (more = 0) => [...some(5 + more, 3), ...some(1 + more, 3, true), ...some(1 + more, 2), ...some(1 + more, 1)];

  it("has room kept for it, so that what is let stand beside it goes on standing there", () => {
    for (const v of VENUES) {
      const world = venueWorld(v.id, small());
      const full = [1, 3, 12].map((more) => small(more));
      let [yes, told] = [0, 0];
      for (const thing of world.movable.filter((t) => !t.flat)) {
        for (const near of world.units.filter((u) => u.furniture !== "table")) {
          for (let turn = 0; turn < 360; turn += 36) {
            for (const out of [150, 260]) {
              const rad = (turn * Math.PI) / 180;
              const to = { x: Math.round(near.fx + Math.cos(rad) * (out + near.width / 2)), z: Math.round(near.fz + Math.sin(rad) * out), rot: 0 };
              const answer = fits(world, thing.key, to);
              if (!answer.ok) {
                if (/grow$/.test(answer.why)) told++;
                continue;
              }
              yes++;
              for (const canon of full) {
                const then = venueWorld(v.id, canon, moved({ [thing.key]: to }));
                if (then.arrangement.furniture[thing.key]) continue;
                // a bigger shelf is looked at from further off, and that can be where this is. never that the shelf has grown into it
                const why = fits(venueWorld(v.id, canon), thing.key, to);
                expect(why.ok ? "yes" : why.why, `${v.id}: ${thing.key} at ${to.x} ${to.z}, ${canon.length} pieces`).toMatch(/^(nobody could get to|it would hide) /);
              }
            }
          }
        }
      }
      expect([yes > 5, told > 0], `${v.id}: ${yes} ${told}`).toEqual([true, true]);
    }
  }, 60_000);

  it("has it for a piece on the floor or the wall beside it as well", () => {
    const world = venueWorld("den", small());
    const crate = thingIn(world, "crate");
    const eye = { x: -20, y: 0, z: 285 };
    let [yes, told] = [0, 0];
    for (let x = -400; x <= 400; x += 25) {
      for (let z = -200; z <= 200; z += 25) {
        const point = { x: crate.x + x, y: -G.floorY, z: crate.z + z };
        const answer = placeAt(world, point, { x: 0, y: 1, z: 0 }, eye, 0);
        if (!answer.ok) {
          if (answer.why === "the crate needs room to grow") told++;
          continue;
        }
        yes++;
        // the piece itself being the one that makes it wider
        for (const canon of [small(1), small(6)]) expect(venueWorld("den", canon, moved({}, { [canon[0]!.work.url]: answer.place })).arrangement.pieces).toEqual({ [canon[0]!.work.url]: answer.place });
      }
    }
    expect([yes > 50, told > 5]).toEqual([true, true]);
    expect(placeAt(world, { x: 330, y: 60, z: G.backZ }, { x: 0, y: 0, z: 1 }, eye, 0)).toEqual({ ok: false, why: "the bookcase needs room to grow" });
  });

  it("does not make a room that nothing can be put back in", () => {
    for (const v of VENUES) {
      for (const canon of [small(), canonOf(1), canonOf(4), canonOf(16), small(3), small(14)]) {
        const world = venueWorld(v.id, canon);
        for (const { key, x, z, rot } of world.movable) {
          const answer = fits(world, key, { x, z, rot });
          expect(answer.ok ? "yes" : answer.why, `${v.id}: ${key}, ${canon.length}`).not.toMatch(/grow$/);
        }
      }
    }
  });
});

describe("pointing at somewhere to put a piece", () => {
  const canon = canonOf(16);
  const den = venueWorld("den", canon);
  const eye = { x: -20, y: 0, z: 285 };
  /** the scene's axes: up is up */
  const put = (world: World, at: [number, number, number], normal: [number, number, number], from = eye, moving = 2) =>
    placeAt(world, { x: at[0], y: at[1], z: at[2] }, { x: normal[0], y: normal[1], z: normal[2] }, from, moving);
  const placed = (...args: Parameters<typeof put>) => {
    const answer = put(...args);
    if (!answer.ok) throw new Error(answer.why);
    return answer.place;
  };
  const refused = (...args: Parameters<typeof put>) => {
    const answer = put(...args);
    return answer.ok ? "yes" : answer.why;
  };
  const FLOOR = -G.floorY;

  it("stands it on the floor, turned to whoever put it there", () => {
    const place = placed(den, [-300, FLOOR, -300], [0, 1, 0]);
    expect(place).toEqual({ x: -300, y: G.floorY, z: -300, rot: expect.closeTo((Math.atan2(280, 585) * 180) / Math.PI, 1), mount: "stand" });
    // and where the answer says is where the room puts it
    const locus = venueWorld("den", canon, moved({}, { [urlOf(2)]: place })).loci.at(-1)!;
    expect(locus).toMatchObject({ entry: 2, x: -300, z: -300, y: G.floorY - OUT.stand.height / 2, mount: "stand", width: 110, height: 150 });
    // pointed at right in the corner, it comes in as far as it must
    const corner = placed(den, [1049, FLOOR, 755], [0, 1, 0]);
    const { dx, dz } = reach(OUT.stand.width, OUT.stand.depth, corner.rot);
    expect(corner.x + dx).toBeLessThan(1050);
    expect(corner.z + dz).toBeLessThan(760);
  });

  it("stands it on a table, a mantel or the capsule, and measures it from there", () => {
    const { x, z } = thingIn(den, "coffee-table");
    expect(placed(den, [x, 119 + FLOOR, z - 105], [0, 1, 0])).toMatchObject({ on: "coffee-table", mount: "stand", y: G.floorY - 119 });
    const mantel = placed(den, [-895, 225 + FLOOR, 0], [0, 1, 0]);
    expect(mantel).toMatchObject({ on: "fireplace", mount: "stand", y: G.floorY - 225 });
    // it is a line from across the room, and pointing at what is under it is pointing at it
    for (const [y, z] of [[215, 0], [120, -40], [40, 40]] as const) {
      const under = placed(den, [-852, y + FLOOR, z], [1, 0, 0]);
      expect(under).toMatchObject({ on: "fireplace", mount: "stand", y: G.floorY - 225 });
      expect(venueWorld("den", canon, moved({}, { [urlOf(2)]: under })).loci.at(-1)).toMatchObject({ entry: 2, place: "the fireplace", put: true });
    }
    // there is not the depth on a mantel to turn it to you
    expect(Math.abs(mantel.rot)).toBeLessThan(45);
    expect(placed(den, [den.capsule.fx, den.capsule.height + FLOOR, den.capsule.fz], [0, 1, 0])).toMatchObject({ on: "capsule" });
    // off the end of the table is brought back on to it
    const end = placed(den, [x, 119 + FLOOR, z - 164], [0, 1, 0]);
    expect(Math.abs(end.x) + OUT.stand.depth / 2).toBeLessThanOrEqual(330 / 2);
  });

  it("hangs it on a wall at the height pointed at, square to it", () => {
    expect(placed(den, [1050, 60, 600], [-1, 0, 0])).toEqual({ x: 1046, y: -60, z: 600, rot: -90, mount: "wall" });
    expect(placed(den, [-1050, 60, -400], [1, 0, 0])).toMatchObject({ x: -1046, z: -400, rot: 90 });
    expect(placed(den, [-600, 100, 760], [0, 0, -1])).toMatchObject({ x: -600, z: 756, rot: 180 });
    // too near the floor or the ceiling is brought to where a picture would be
    expect(placed(den, [1050, FLOOR + 10, 600], [-1, 0, 0]).y).toBe(G.floorY - 165 - OUT.wall.height / 2);
    expect(placed(den, [1050, 298, 600], [-1, 0, 0]).y).toBe(G.ceilY + 30 + OUT.wall.height / 2);
    // the chimney breast is a wall like any other, once the picture is down from it
    const { hearth } = den;
    const over = [hearth!.fx, 60, hearth!.fz] as [number, number, number];
    expect(refused(den, over, [1, 0, 0])).toBe("there is a piece there already");
    expect(placed(den, over, [1, 0, 0], eye, 0)).toMatchObject({ mount: "wall", rot: 90 });
    // and it is the picture that is pointed at, or its frame, and not the wall behind it: nothing hangs across the front of that, over the fire or anywhere else
    const hung = placed(den, [-600, 100, 760], [0, 0, -1]);
    const two = venueWorld("den", canon, moved({}, { [urlOf(5)]: hung }));
    for (let out = 0; out <= 36; out += 4) {
      expect(refused(den, [over[0] + out, 60, over[2]], [1, 0, 0]), `${out}`).toBe("there is a piece there already");
      expect(refused(two, [-600, 100, 760 - out], [0, 0, -1]), `${out}`).toBe("there is a piece there already");
      expect(placed(two, [-750, 100, 760 - out], [0, 0, -1]), `${out}`).toMatchObject({ mount: "wall" });
    }
  });

  it("will not, and says why", () => {
    expect(refused(den, [-300, 299, -300], [0, -1, 0])).toBe("nothing would stay up there");
    // the underneath of the lid of the teapot, which is not the ceiling
    expect(refused(den, [640, 134 + FLOOR, 60], [0, -0.8, 0.6])).toBe("there is something there already");
    expect(refused(den, [330, 150 + FLOOR, 70], [0, 0.7, 0.7])).toBe("it would slide off that");
    expect(refused(den, [330, 100 + FLOOR, 70], [0, 1, 0])).toBe("it would not stand up on the sofa");
    expect(refused(den, [960, 214 + FLOOR, 200], [0, 1, 0])).toBe("it would be in front of the picture");
    expect(refused(den, [640, 119 + FLOOR, 70], [0, 1, 0])).toBe("the pile is there");
    expect(refused(den, [640, 40 + FLOOR, 160], [0, 1, 0])).toBe("there is no room for it under there");
    expect(refused(den, [0, FLOOR, 660], [0, 1, 0])).toBe("that is across the door");
    expect(refused(den, [eye.x, FLOOR, eye.z - 60], [0, 1, 0])).toBe("that is where you come in");
    expect(refused(den, [-300, FLOOR, -260], [0, 1, 0], { x: -300, y: 0, z: -200 })).toBe("you are standing there");
    const { window: win } = den.home!;
    expect(refused(den, [win.x + 60, -win.y, G.backZ], [0, 0, 1])).toBe("the window is there");
    expect(refused(den, [60, 60, G.frontZ], [0, 0, -1])).toBe("the door is there");
    expect(refused(den, [0, 60, G.backZ], [0, 0, 1])).toBe("there is a bookcase there");
    expect(refused(den, [1050, -60, 70], [-1, 0, 0])).toBe("the set is there");
    expect(refused(den, [560, 0, -1395], [0, 0, 1])).toMatch(/^there is no (wall there to hang it on|hanging it on )/);
    expect(refused(den, [NaN, 0, 0], [0, 1, 0])).toBe("that is nowhere in the room");
    expect(refused(den, [0, 0, 0], [NaN, 1, 0])).toBe("that is nowhere in the room");
  });

  it("does not trip over the piece in your hands", () => {
    const at = [-300, FLOOR, -300] as [number, number, number];
    const first = placed(den, at, [0, 1, 0]);
    const now = venueWorld("den", canon, moved({}, { [urlOf(2)]: first }));
    expect(refused(now, at, [0, 1, 0], eye, 5)).toBe("there is a piece there already");
    expect(placed(now, [-310, FLOOR, -300], [0, 1, 0])).toMatchObject({ x: -310 });
  });

  it("knows a tall building from a low one, and a building with no fire from one with", () => {
    const library = venueWorld("library", canon);
    const high = placed(library, [-500, 500, 760], [0, 0, -1], { x: -44, y: 0, z: 400 });
    expect(high.y).toBe(-500);
    expect(refused(library, [-1050, 60, 320], [1, 0, 0])).toBe("there is a wall of books there");
    for (const v of VENUES) {
      const world = venueWorld(v.id, canon);
      const from = { x: world.start.x, y: 0, z: world.start.z };
      let hung = 0;
      for (let z = -1500; z < 700; z += 50) for (const side of [-1, 1]) if (put(world, [side * G.roomX, 60, z], [-side, 0, 0], from).ok) hung++;
      expect(hung, v.id).toBeGreaterThan(0);
    }
  });

  it("does not hang one over what is on the wall already", () => {
    const [left, front] = [G.roomX - 1, G.frontZ - 1];
    const taken = (id: string, at: [number, number, number], normal: [number, number, number]) => refused(venueWorld(id, canonOf(6)), at, normal, { x: 0, y: 0, z: 0 });
    expect(taken("den", [-left, 90, -782], [1, 0, 0])).toBe("there is a picture there");
    // half over one is over it
    expect(taken("den", [-left, 90, -540], [1, 0, 0])).toBe("there is a picture there");
    expect(taken("den", [-330, 40, front], [0, 0, -1])).toBe("there is a rail of pegs there");
    expect(taken("library", [-690, 100, front], [0, 0, -1])).toBe("the tapestry is there");
    expect(taken("library", [0, 400, front], [0, 0, -1])).toBe("the shield is there");
    expect(taken("seedbank", [470, 20, front], [0, 0, -1])).toBe("the dial is there");
    expect(taken("cinema", [-left, 50, 270], [1, 0, 0])).toBe("there is a poster there");
    expect(taken("cinema", [left, 50, -470], [-1, 0, 0])).toBe("the lamp is there");
    // its doors are off to one side, and what is in the middle of that wall is not a door
    expect(taken("cinema", [-560, 50, front], [0, 0, -1])).toBe("the door is there");
    expect(taken("cinema", [-124, 50, front], [0, 0, -1])).toBe("there is a poster there");
    // and there is still wall to be had
    expect(placed(venueWorld("den", canonOf(6)), [-left, 40, -400], [1, 0, 0], { x: 0, y: 0, z: 0 })).toMatchObject({ mount: "wall" });
  });

  it("knows a wall in the middle of a building for a wall, and a wall of boxes for boxes", () => {
    const vault = venueWorld("vault", canon);
    const [out, inside] = [{ x: 200, y: 0, z: 420 }, { x: 0, y: 0, z: -330 }];
    // in the first room, on the wall with the round door in it
    expect(placed(vault, [620, 60, -100], [0, 0, 1], out)).toEqual({ x: 620, y: -60, z: -96, rot: 0, mount: "wall" });
    // the other side of the same wall is boxes, and so is all of the strongroom
    expect(refused(vault, [620, 60, -250], [0, 0, -1], inside)).toBe("there is no hanging it on a wall of boxes");
    expect(refused(vault, [1046, 60, -1300], [-1, 0, 0], inside)).toBe("there is a wall of boxes there");
    expect(refused(vault, [-600, 0, 756], [0, 0, -1], out)).toBe("the key cupboard is there");
    // a thing is pushed back against the wall from the front of it, and not through it from behind
    const chair = thingIn(vault, "chair");
    expect(sidle(vault, "chair", { x: 700, z: -100 + chair.depth / 2 + 40, rot: 30 })).toEqual({ x: 700, z: -100 + chair.depth / 2 + 2, rot: 0 });
    const behind = { x: 500, z: -330, rot: 30 };
    expect(sidle(vault, "chair", behind)).toBe(behind);
    // and against the boxes, not into them
    expect(sidle(vault, "chair", { x: 940, z: -1200, rot: 0 })).toEqual({ x: 1050 - 48 - chair.depth / 2 - 2, z: -1200, rot: -90 });
  });
});

describe("an arrangement read back", () => {
  afterEach(() => vi.unstubAllGlobals());
  const readBack = (handle: string, venue: string, kept: unknown): Arrangement => {
    const text = typeof kept === "string" ? kept : JSON.stringify(kept);
    vi.stubGlobal("window", { localStorage: { getItem: () => text, setItem() {}, removeItem() {} } });
    return loadArrangement(handle, venue);
  };

  it("full of rubbish opens the room as it should be", () => {
    const rubbish: unknown[] = [
      "", "{", "null", "[]", "7", { furniture: 4, pieces: "x" },
      { furniture: { sofa: null, armchair: { x: "0", z: 0, rot: 0 }, clock: { x: 0 }, capsule: [] }, pieces: { [urlOf(1)]: { x: 0, y: 290, z: -300, rot: 0, mount: "ceiling" }, [urlOf(2)]: 3 } },
      '{"furniture":{"sofa":{"x":1e999,"z":0,"rot":0},"crate":{"x":0,"z":-1e999,"rot":0}},"pieces":{"https://example.com/1":{"x":0,"y":1e999,"z":0,"rot":0,"mount":"wall"}}}',
      { furniture: { sofa: { x: 90000, z: 0, rot: 0 }, "rug-0": { x: 1040, z: 0, rot: 0 } }, pieces: { [urlOf(1)]: { x: 0, y: 290, z: 40000, rot: 0, mount: "stand" }, [urlOf(2)]: { x: 0, y: -60, z: 0, rot: 0, mount: "wall" }, [urlOf(3)]: { x: 0, y: 0, z: -300, rot: 0, mount: "stand" } } },
      { furniture: { board: { x: 0, z: 0, rot: 0 }, set: { x: 0, z: -300, rot: 0 }, fireplace: { x: 300, z: -500, rot: 0 }, "rack-left": { x: 0, z: -300, rot: 0 } }, pieces: { [urlOf(4)]: { x: 0, y: 40, z: 0, rot: 0, mount: "stand", on: "side-table" } } },
    ];
    for (const v of VENUES) {
      const home = venueWorld(v.id, canonOf(16));
      rubbish.forEach((kept, i) => {
        const world = venueWorld(v.id, canonOf(16), readBack("wren", v.id, kept));
        // a key this building has none of is remembered; nothing in the room is any different for it
        expect({ ...world, arrangement: NOTHING_MOVED }, `${v.id} ${i}`).toEqual(home);
      });
    }
  });

  it("that says not-a-number straight to the room does not get far either", () => {
    const home = venueWorld("den", canonOf(16));
    const bad = moved({ sofa: { x: NaN, z: 0, rot: 0 }, crate: { x: 0, z: 0, rot: Infinity } }, { [urlOf(1)]: { x: 0, y: NaN, z: 0, rot: 0, mount: "stand" }, [urlOf(2)]: { x: NaN, y: 0, z: 0, rot: 0, mount: "wall" } });
    expect(venueWorld("den", canonOf(16), bad)).toEqual(home);
  });

  it("with two things in one spot has the first there, and the second where it came", () => {
    const spot = { x: 240, z: -640, rot: 0 };
    const world = venueWorld("den", canonOf(16), moved({ sofa: spot, armchair: spot }));
    expect(world.arrangement.furniture).toEqual({ sofa: spot });
    expect(thingIn(world, "armchair")).toEqual(thingIn(venueWorld("den", canonOf(16)), "armchair"));
    const place: Place = { x: -300, y: G.floorY, z: -300, rot: 0, mount: "stand" };
    const two = venueWorld("den", canonOf(16), moved({}, { [urlOf(2)]: place, [urlOf(5)]: place }));
    expect(two.arrangement.pieces).toEqual({ [urlOf(2)]: place });
    expect(two.units.flatMap((u) => u.sleeves).some((s) => s.entry === 5)).toBe(true);
  });

  it("lets two things have changed places, though each is in the way of the other", () => {
    const den = venueWorld("den", canonOf(16));
    const [a, b] = [thingIn(den, "plant-sofa"), thingIn(den, "side-table")];
    const swapped = { "plant-sofa": { x: b.x, z: b.z, rot: 0 }, "side-table": { x: a.x, z: a.z, rot: 0 } };
    expect(fits(den, "plant-sofa", swapped["plant-sofa"]).ok).toBe(false);
    expect(venueWorld("den", canonOf(16), moved(swapped)).arrangement.furniture).toEqual(swapped);
  });

  it("undoes only what it must: what walls the bookcase off, and not the rest", () => {
    const across = { x: -60, z: -80, rot: 0 };
    const clock = { x: 560, z: -1500, rot: 0 };
    const world = venueWorld("den", canonOf(16), moved({ clock, sofa: across }));
    expect(fits(venueWorld("den", canonOf(16)), "sofa", across)).toEqual({ ok: false, why: "nobody could get to the ones that changed me" });
    expect(Object.keys(world.arrangement.furniture)).toEqual(["clock"]);
    // a fence of pieces across the room is let down as far as you can get past it
    const fence = Object.fromEntries(Array.from({ length: 16 }, (_, i) => [urlOf(i), { x: -980 + i * 130, y: G.floorY, z: -330, rot: 0, mount: "stand" as const }]));
    const fenced = venueWorld("den", canonOf(16), moved({}, fence));
    expect(Object.keys(fenced.arrangement.pieces).length).toBeGreaterThan(3);
    expect(allThere(fenced)).toEqual([]);
    // and the ones that went back are on their shelves
    for (let i = 0; i < 16; i++) expect(fenced.units.some((u) => u.sleeves.some((s) => s.entry === i)) || fenced.loci.some((l) => l.entry === i), `piece ${i}`).toBe(true);
  });

  it("gives back the arrangement it honoured, which it then honours whole", () => {
    const world = venueWorld("den", canonOf(16), moved({ sofa: { x: 240, z: -640, rot: 0 }, armchair: { x: 240, z: -640, rot: 0 }, "a-hat": { x: 0, z: 0, rot: 0 } }));
    const again = venueWorld("den", canonOf(16), world.arrangement);
    expect(again).toEqual(world);
    expect(again.arrangement.furniture).toEqual({ sofa: { x: 240, z: -640, rot: 0 }, "a-hat": { x: 0, z: 0, rot: 0 } });
  });
});

/**
 * Everything you came for that you cannot walk up to, by the slow way round.
 * On a screen of any shape you can get to where you would look at it from; on
 * the shapes people have, that is not the far end of the room either: unless it
 * is a picture thrown the length of the room, which on a phone is looked at over
 * the backs of the seats.
 */
function allThere(world: World, odd = 1): string[] {
  const there = walk(world);
  const trouble: string[] = [];
  for (const face of facesOf(world)) {
    // right up to it, and not only to where it can be seen from over the top of something
    const [sin, cos] = [Math.sin((face.rot * Math.PI) / 180), Math.cos((face.rot * Math.PI) / 180)];
    const front = (x: number, z: number, hurry: boolean) => Math.hypot(x, z) <= 450 && (face.furniture === "table" || x * sin + z * cos > 0) && there(face.fx + x, face.fz + z, hurry);
    // nearly always the first few it tries; looked for between them before it is given up on
    const close = [30, 5].some((step) => {
      for (let x = -450; x <= 450; x += step) for (let z = -450; z <= 450; z += step) if (front(x, z, step > 5)) return true;
      return false;
    });
    if (!close) trouble.push(`right up to ${face.label}`);
    for (const aspect of [16 / 9, 4 / 3, 3 / 4, 390 / 844, odd]) {
      const at = viewpointFor(face, world, aspect);
      if (!there(at.x, at.z)) trouble.push(`${face.label} at ${aspect.toFixed(2)}`);
      else if (aspect !== odd && Math.hypot(at.x - face.fx, at.z - face.fz) > (face === world.screen && world.set.projected ? 1500 : 1250)) trouble.push(`${face.label} is miles off at ${aspect.toFixed(2)}`);
    }
  }
  return trouble;
}

/* Somebody with all evening and no sense, moving things about at random. As
   many of them as the machine has time for: this many every time the tests are
   run, and as many more as ROOMS says. */
const ROOMS = Number(process.env["ROOMS"] ?? 4);

describe("a room arranged by somebody with no sense at all", () => {
  it.each(VENUES.map((v) => v.id))("never shuts anybody in, or anything off: %s", async (id) => {
    const rnd = rolls(hash(id) + Number(process.env["SEED"] ?? 0));
    const some = <T,>(list: readonly T[]) => list[Math.floor(rnd() * list.length)]!;
    let [asked, allowed] = [0, 0];
    for (let r = 0; r < ROOMS; r++) {
      // a breath between rooms: a long evening of this and the test runner thinks it has died
      await new Promise((resolve) => setTimeout(resolve));
      const n = some([0, 1, 5, 16, 60, 144]);
      const canon = canonOf(n);
      let world = venueWorld(id, canon);
      let there = walk(world);
      let you = { x: world.start.x, z: world.start.z };
      for (let turn = 0; turn < 120; turn++) {
        // walked about in between
        for (let i = 0; i < 6; i++) {
          const to = { x: -950 + rnd() * 1900, z: -1460 + rnd() * 2120 };
          if (there(to.x, to.z, true)) you = to;
        }
        let next: Arrangement;
        asked++;
        if (n && rnd() < 0.4) {
          const entry = Math.floor(rnd() * Math.min(n, 40));
          const put = placeAt(world, { x: -1045 + rnd() * 2090, y: -G.floorY, z: -1550 + rnd() * 2300 }, { x: 0, y: 1, z: 0 }, { ...you, y: 0 }, entry);
          if (!put.ok) continue;
          next = { ...world.arrangement, pieces: { ...world.arrangement.pieces, [urlOf(entry)]: put.place } };
        } else {
          const { key } = some(world.movable);
          // half the time right in front of something, where it does most harm
          const face = some(facesOf(world));
          const t = (face.rot * Math.PI) / 180;
          const [out, along] = [60 + rnd() * 350, (rnd() - 0.5) * face.width];
          const rot = rnd() < 0.5 ? Math.floor(rnd() * 4) * 90 : Math.round(rnd() * 360);
          const spot =
            rnd() < 0.5
              ? { x: face.fx + Math.sin(t) * out + Math.cos(t) * along, z: face.fz + Math.cos(t) * out - Math.sin(t) * along, rot }
              : { x: -1040 + rnd() * 2080, z: -1550 + rnd() * 2300, rot };
          const to = rnd() < 0.3 ? sidle(world, key, spot) : spot;
          if (!fits(world, key, to, you).ok) continue;
          next = { ...world.arrangement, furniture: { ...world.arrangement.furniture, [key]: to } };
        }
        allowed++;
        world = venueWorld(id, canon, next);
        there = walk(world);
        const what = `${id}, ${n} pieces: ${JSON.stringify(next)}`;
        // what it let you do is what it does
        expect(world.arrangement, what).toEqual(next);
        expect(allThere(world, 0.45 + rnd() * 1.9), what).toEqual([]);
        // everything is somewhere, once if it was put there
        for (const name of Object.keys(next.pieces)) {
          const entry = canon.findIndex((e) => e.work.url === name);
          expect(world.loci.filter((l) => l.entry === entry)).toHaveLength(1);
          expect(world.units.some((u) => u.sleeves.some((s) => s.entry === entry))).toBe(false);
        }
        // you are where you were, or have been moved off the thing that is there now, and can still get to the door
        const [x, z] = standAt(you.x, you.z, world.boxes, world.bounds, world.start);
        expect(there(x, z), `${what} from ${you.x}, ${you.z}`).toBe(true);
        if (clearAt(you.x, you.z, world.boxes, world.bounds)) expect([x, z]).toEqual([you.x, you.z]);
        else you = { x, z };
      }
    }
    expect(allowed, `of ${asked}`).toBeGreaterThan(ROOMS * 20);
  }, 60_000 + ROOMS * 5_000);
});

describe("where you are stood after something has been put down on you", () => {
  it("is somewhere you can get out of", () => {
    // a corner closed off by two long boxes: the nearest clear floor is inside it
    const bounds = { xMin: -955, xMax: 955, zMin: -1465, zMax: 665 };
    const boxes = [{ x0: 500, x1: 560, z0: -1560, z1: -900 }, { x0: 500, x1: 1050, z0: -960, z1: -900 }];
    const start = { x: 0, z: 520 };
    const inside = standAt(640, -1200, boxes, bounds);
    expect(inside[0]).toBeGreaterThan(560);
    const out = standAt(640, -1200, boxes, bounds, start);
    expect(clearAt(out[0], out[1], boxes, bounds)).toBe(true);
    expect(out[0] < 500 || out[1] > -900).toBe(true);
    // and where you are if there is nothing the matter with it
    expect(standAt(0, 0, boxes, bounds, start)).toEqual([0, 0]);
  });
});

describe("carrying something about", () => {
  /** milliseconds for one: the middle of a great many, since a machine doing something else now and then is not what is being asked */
  const each = (times: number[]) => [...times].sort((a, b) => a - b)[Math.floor(times.length / 2)]!;

  it("asks whether it fits quickly enough to ask on every frame of the fullest room", () => {
    const rnd = rolls(9);
    for (const v of VENUES) {
      const canon = canonOf(144);
      // and forty of them stood about on the floor, which is more than anybody has floor for
      let world = venueWorld(v.id, canon);
      for (let tries = 0; tries < 400 && Object.keys(world.arrangement.pieces).length < 40; tries++) {
        const entry = Object.keys(world.arrangement.pieces).length;
        const put = placeAt(world, { x: -1040 + rnd() * 2080, y: -G.floorY, z: -1550 + rnd() * 2300 }, { x: 0, y: 1, z: 0 }, { ...world.start, y: 0 }, entry);
        if (put.ok) world = venueWorld(v.id, canon, { ...world.arrangement, pieces: { ...world.arrangement.pieces, [urlOf(entry)]: put.place } });
      }
      expect(Object.keys(world.arrangement.pieces).length, v.id).toBeGreaterThan(25);
      for (const room of [venueWorld(v.id, canon), world]) {
        // only the ones it has to go the whole way round the room to answer
        const long: number[] = [];
        for (let i = 0; i < 4000 && long.length < 150; i++) {
          const { key } = room.movable[Math.floor(rnd() * room.movable.length)]!;
          const to = { x: -1000 + rnd() * 2000, z: -1500 + rnd() * 2200, rot: Math.floor(rnd() * 24) * 15 };
          const from = performance.now();
          const answer = fits(room, key, to);
          const took = performance.now() - from;
          if (answer.ok || /^nobody|^it would hide/.test(answer.why)) long.push(took);
        }
        expect(long.length, v.id).toBeGreaterThan(5);
        // half a millisecond or so where this was written; sixteen is a frame, and there is the frame to draw as well
        expect(each(long), v.id).toBeLessThan(5);
      }
    }
  }, 60_000);
});
