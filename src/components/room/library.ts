import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Fitted, Site } from "./fitout";
import type { HomeAnchors } from "./atmosphere";
import { bookBinding, Shelver, shuffled } from "./books";
import { billet, burningWood } from "./hearth";
import { finished, put, rod, sheet, slab, turned } from "./joinery";
import { bareLamp, coneLamp } from "./light";
import { METRE } from "./scans";
import { lightSource } from "./trace";
import { G, SET, type Furnishing, type Unit } from "./world";

/**
 * The castle library.
 *
 * It was the den with its materials changed, and it looked it. What makes a
 * library in a castle is none of what makes a den: it is twice as high, its
 * walls are books from the flagstones to a cornice four metres up and squared
 * stone above that, and the shelves the canon is on are bays of the same oak
 * as all the rest, with lamps of their own, so that what is on them reads as
 * the lit, chosen few among thousands.
 *
 * Everything here is said the way the walls say it: along the wall, up from
 * the eye, and out from it. `Wall` turns that into the room.
 */

const FLOOR = -G.floorY;
/** the underside of the cornice, and so the top of the last row of books */
const TOP = 470;
/** the ledge over the cupboards, that a big book is opened on */
const LEDGE = FLOOR + 150;
/** how far the ordinary cases stand out from the wall, and their cupboards further */
const DEEP = 92;
const STEP = 16;

type Fix = (geometry: THREE.BufferGeometry, material: THREE.Material, wall?: THREE.Matrix4) => void;

/** A wall's own axes, stood in the room: along it, up, and out of it. */
const wallAt = (x: number, z: number, turn: number) => new THREE.Matrix4().makeRotationY((turn * Math.PI) / 180).setPosition(x, 0, z);

/** the same colour at every corner, so a stone or a plank can differ from the next */
function dyed(geometry: THREE.BufferGeometry, shade: (x: number, y: number, z: number) => number): THREE.BufferGeometry {
  const at = geometry.getAttribute("position");
  const dye = new Float32Array(at.count * 3);
  for (let i = 0; i < at.count; i++) dye.fill(shade(at.getX(i), at.getY(i), at.getZ(i)), i * 3, i * 3 + 3);
  geometry.setAttribute("color", new THREE.BufferAttribute(dye, 3));
  return geometry;
}

/** soft lumps, nought to one: where a wall is damp and where it is not */
function lumps(x: number, y: number, z: number): number {
  const at = (i: number, j: number, k: number) => {
    const n = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453;
    return n - Math.floor(n);
  };
  const [i, j, k] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  const ease = (t: number) => t * t * (3 - 2 * t);
  const [a, b, c] = [ease(x - i), ease(y - j), ease(z - k)];
  const mix = (p: number, q: number, t: number) => p + (q - p) * t;
  const face = (n: number) => mix(mix(at(i, j, n), at(i + 1, j, n), a), mix(at(i, j + 1, n), at(i + 1, j + 1, n), a), b);
  return mix(face(k), face(k + 1), c);
}
const mottle = (x: number, y: number, z: number, size: number) => lumps(x / size, y / size, z / size) * 0.6 + lumps(x / size / 2.3 + 9, y / size / 2.3, z / size / 2.3 + 4) * 0.28 + lumps(x / size / 5.1, y / size / 5.1 + 7, z / size / 5.1) * 0.12;
const smooth = (from: number, to: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/** uvs in metres for a shape three cut out for us, read straight off its front */
function metred(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const at = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  const uv = new Float32Array(at.count * 2);
  for (let i = 0; i < at.count; i++) {
    const [nx, ny, nz] = [normal.getX(i), normal.getY(i), normal.getZ(i)].map(Math.abs) as [number, number, number];
    const [a, b] = nz >= nx && nz >= ny ? [at.getX(i), at.getY(i)] : nx > ny ? [at.getZ(i), at.getY(i)] : [at.getX(i), at.getZ(i)];
    uv.set([a / METRE, b / METRE], i * 2);
  }
  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return geometry;
}

/** some of three's shapes share their corners and some do not: before they can be one mesh, none do */
const loosed = (g: THREE.BufferGeometry) => (g.index ? g.toNonIndexed() : g);
const joined = (pieces: readonly THREE.BufferGeometry[]) => {
  const whole = mergeGeometries(pieces.map(loosed));
  for (const g of pieces) g.dispose();
  return whole;
};

/** A pointed arch, from its left foot over the top to its right foot. */
function pointed(half: number, foot: number, spring: number, rise: number, steps = 10): THREE.Vector2[] {
  const points = [new THREE.Vector2(-half, foot)];
  // each side is struck from a centre out on the springing line, far enough over to reach the point
  const radius = (half * half + rise * rise) / (2 * half);
  const sweep = Math.asin(Math.min(1, rise / radius));
  for (let i = 0; i <= steps; i++) {
    const a = (sweep * i) / steps;
    points.push(new THREE.Vector2(radius - half - Math.cos(a) * radius, spring + Math.sin(a) * radius));
  }
  for (let i = steps - 1; i >= 0; i--) {
    const p = points[1 + i]!;
    points.push(new THREE.Vector2(-p.x, p.y));
  }
  points.push(new THREE.Vector2(half, foot));
  return points;
}

/**
 * A timber that grew bent, squared up along its own curve: `thick` in the plane
 * of the bend and `deep` across it. The grain goes round with it, which is why
 * they went looking for a bent tree and did not cut one out of a plank.
 */
function bowed(line: readonly (readonly [number, number])[], thick: number, deep: number): THREE.BufferGeometry {
  const curve = new THREE.SplineCurve(line.map(([x, y]) => new THREE.Vector2(x, y)));
  const steps = 24;
  const long = curve.getLength();
  const ease = 2.4;
  const [t, d] = [thick / 2, deep / 2];
  // round the outside of it, a pair of corners to every arris
  const ring = [[t, -d + ease], [t, d - ease], [t - ease, d], [-t + ease, d], [-t, d - ease], [-t, -d + ease], [-t + ease, -d], [t - ease, -d]] as const;
  const at: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= steps; i++) {
    const p = curve.getPointAt(i / steps);
    const along = curve.getTangentAt(i / steps);
    let round = 0;
    // every side of it has corners of its own, so that light turns at an arris and not across a face
    ring.forEach(([a, b], k) => {
      const [c, e] = ring[(k + 1) % ring.length]!;
      const side = Math.hypot(c - a, e - b);
      for (const [m, n, r] of [[a, b, round], [c, e, round + side]] as const) {
        at.push(p.x + along.y * m, p.y - along.x * m, n);
        uv.push(r / METRE, (i / steps) * (long / METRE));
      }
      round += side;
      if (i) {
        const q = (i * ring.length + k) * 2;
        const o = q - ring.length * 2;
        index.push(o, q, o + 1, o + 1, q, q + 1);
      }
    });
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(at, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/* ---------- the bookcases ---------- */

type Bay = {
  readonly from: number;
  readonly to: number;
  /** a shelf of the canon's, or the recess the set stands in; otherwise books */
  readonly unit?: Unit;
  readonly set?: boolean;
  readonly deep: number;
};

/** `from` to `to` in bays about as wide as a shelf of books can be before it sags */
const plainBays = (from: number, to: number, wide = 215): Bay[] => {
  const n = Math.max(1, Math.round((to - from) / wide));
  return Array.from({ length: n }, (_, i) => ({ from: from + ((to - from) * i) / n, to: from + ((to - from) * (i + 1)) / n, deep: DEEP }));
};

/** how much wider than its shelves a bay of the canon's is: a post each side */
const POST = 28;

export function fitLibrary({ scene, world, palette: p, scans, keep, still, timber, metal: brass }: Site): Fitted {
  const home = world.home!;
  const ROOF = -(world.ceiling ?? G.ceilY);
  const r = shuffled(0xca57e);
  const piece = (key: Furnishing["key"]) => home.furniture.find((f) => f.key === key);

  /* ---------- what it is made of ---------- */
  const oakDark = keep(finished(scans, "oak", { colour: "#2a1c12", rough: 1.1, relief: 1.2 }));
  const beamWood = keep(finished(scans, "worn-timber", { colour: "#4a3524", relief: 1.6 }));
  const stone = keep(finished(scans, "dressed-stone", { colour: "#a89a80", relief: 1.1, extra: { vertexColors: true } }));
  const iron = keep(new THREE.MeshStandardMaterial({ color: "#191716", roughness: 0.6, metalness: 0.8 }));
  // hammered, blacked, and never cleaned: with candles standing on it, anything brighter looks like dust
  const blacked = keep(new THREE.MeshPhysicalMaterial({ color: "#0b0a09", roughness: 0.7, specularIntensity: 0.05 }));
  const wax = keep(new THREE.MeshPhysicalMaterial({ color: "#e9dcba", roughness: 0.55, clearcoat: 0.25 }));
  const wick = keep(new THREE.MeshStandardMaterial({ color: "#120c08", roughness: 1 }));
  const flame = keep(lightSource("#ffc774", 7));
  const binding = bookBinding(keep);

  /** cut a piece at a time, hung as one: everything of one stuff is one thing to draw */
  type Pieces = Map<THREE.Material, THREE.BufferGeometry[]>;
  const building: Pieces = new Map();
  /** what is being cut: the building, or something that only stands in it */
  let fixed = building;
  const fix: Fix = (geometry, material, wall) => {
    if (wall) geometry.applyMatrix4(wall);
    const pieces = fixed.get(material);
    if (pieces) pieces.push(geometry);
    else fixed.set(material, [geometry]);
  };
  /**
   * Something that can be picked up and stood somewhere else is one object,
   * its origin on the floor where world.ts has it, and none of it is part of
   * the building. Inside `make`, everything is cut and placed as if it stood in
   * the middle of the floor facing you, and anything not cut is added to `into`.
   * `turn` is for something that was cut facing another way.
   */
  const movable = (spot: { readonly key: string; readonly x: number; readonly z: number; readonly rot: number }, make: (into: THREE.Group) => void, turn = 0) => {
    const thing = new THREE.Group();
    const into = new THREE.Group();
    thing.position.set(spot.x, FLOOR, spot.z);
    thing.rotation.y = (spot.rot * Math.PI) / 180;
    thing.userData["movable"] = spot.key;
    into.rotation.y = turn;
    fixed = new Map();
    make(into);
    for (const [material, pieces] of fixed) into.add(put(joined(pieces), material));
    fixed = building;
    scene.add(thing.add(into));
  };
  /** a box with its middle at a place on a wall */
  const on = (wall: THREE.Matrix4, w: number, h: number, d: number, x: number, y: number, z: number, material: THREE.Material = timber, ease = 1.4) =>
    fix(slab(w, h, d, { ease }).translate(x, y, z), material, wall);
  /** a stone, no two of them quite the one colour */
  const block = (w: number, h: number, d: number, x: number, y: number, z: number, wall: THREE.Matrix4, soot: (x: number, y: number, z: number) => number = () => 1, bend?: (g: THREE.BufferGeometry) => void) => {
    const own = 0.84 + r() * 0.3;
    const g = slab(w - 0.8, h - 0.8, d, { ease: 2.6, grain: "x" }).translate(x, y, z);
    dyed(g, (px, py, pz) => own * (0.7 + 0.6 * mottle(px + 900, py, pz, 150)) * soot(px, py, pz));
    bend?.(g);
    fix(g, stone, wall);
  };

  /* ---------- four hundred years on the walls, the floor and the roof ----------
     The one picture of stone repeats every couple of metres, and a bare wall of
     it could be counted across. What is laid over it here does not repeat:
     damp coming up out of the floor, smoke from the fire and the candles, and
     the pale way through the flagstones where everybody has always walked. */
  const fireAt = piece("fireplace")!;
  const shell = scene.children.filter((o): o is THREE.Mesh => (o as THREE.Mesh).geometry?.type === "PlaneGeometry");
  for (const mesh of shell) {
    const flat = mesh.geometry as THREE.PlaneGeometry;
    const { width, height } = flat.parameters;
    const from = flat.getAttribute("uv");
    const fine = new THREE.PlaneGeometry(width, height, Math.max(2, Math.round(width / 34)), Math.max(2, Math.round(height / 34)));
    const v = fine.getAttribute("position");
    const uv = fine.getAttribute("uv");
    const dye = new Float32Array(v.count * 3);
    const q = new THREE.Vector3();
    mesh.updateMatrixWorld(true);
    const lying = Math.abs(mesh.rotation.x) > 1;
    for (let i = 0; i < v.count; i++) {
      // three lays a plane's corners out top left first and bottom right last
      const [a, b] = [uv.getX(i), uv.getY(i)];
      uv.setXY(i, from.getX(2) + (from.getX(3) - from.getX(2)) * a, from.getY(2) + (from.getY(0) - from.getY(2)) * b);
      q.fromBufferAttribute(v, i).applyMatrix4(mesh.matrixWorld);
      const { x, y, z } = q;
      const blotch = mottle(x, y, z, 330);
      let [k, damp] = [0.62 + blotch * 0.76, 0];
      const edge = Math.min(G.roomX - Math.abs(x), z - G.backZ, G.frontZ - z);
      if (lying && y < 0) {
        // boots have polished a way from the door to the shelves; what they brought in is along the walls
        const way = Math.exp(-(((x + 150 + 70 * Math.sin(z * 0.004)) / 190) ** 2));
        k = (0.74 + blotch * 0.4) * (0.62 + 0.38 * smooth(0, 190, edge)) * (1 + 0.22 * way);
        const ash = Math.hypot(x + 850, z - fireAt.z);
        k *= 1 - 0.4 * smooth(330, 90, ash);
      } else if (lying) {
        k = (0.6 + blotch * 0.7) * (0.55 + 0.45 * smooth(0, 340, edge));
        for (const lamp of world.lamps) k *= 1 - 0.5 * Math.exp(-((Math.hypot(x - lamp.x, z - lamp.z) / 190) ** 2));
      } else {
        damp = smooth(150, -20, y - FLOOR + (blotch - 0.5) * 220);
        k *= 1 - 0.34 * damp;
        k *= 1 - 0.3 * smooth(ROOF - 420, ROOF, y + (blotch - 0.5) * 200);
        // rain has been getting in by the window for as long as there has been one
        if (z < G.backZ + 5) k *= 1 - 0.32 * smooth(120, 20, Math.abs(x - home.window.x) - 60 + mottle(x, 0, 0, 40) * 60) * smooth(-40, -140, y);
      }
      dye.set([k, k * (1 - 0.02 * damp), k * (1 - 0.1 * damp - 0.06 * (1 - blotch))], i * 3);
    }
    fine.setAttribute("color", new THREE.BufferAttribute(dye, 3));
    mesh.geometry = fine;
    flat.dispose();
  }

  /* ---------- the bookcases, floor to cornice on three walls ---------- */
  /** the stones of an arch: each a wedge, wider the further out it is, so that they close up like the slices of a pie */
  const voussoirs = (arch: readonly THREE.Vector2[], n: number, long: number, deep: number, back: number, wall: THREE.Matrix4, x0 = 0) => {
    const ends = arch.slice(1, (arch.length + 1) / 2 + 0.5);
    const lengths = ends.map((q, i) => (i ? q.distanceTo(ends[i - 1]!) : 0));
    const whole = lengths.reduce((a, b) => a + b, 0);
    const point = (t: number) => {
      let left = t * whole;
      for (let i = 1; i < ends.length; i++) {
        if (left <= lengths[i]! + 1e-6) {
          const along = ends[i]!.clone().sub(ends[i - 1]!);
          return { q: ends[i - 1]!.clone().add(along.clone().multiplyScalar(left / lengths[i]!)), along: along.normalize() };
        }
        left -= lengths[i]!;
      }
      return { q: ends[ends.length - 1]!.clone(), along: ends[ends.length - 1]!.clone().sub(ends[ends.length - 2]!).normalize() };
    };
    for (const s of [-1, 1]) {
      for (let i = 0; i < n; i++) {
        const [a, m, b] = [point(i / n), point((i + 0.5) / n), point((i + 1) / n)];
        const reach = long * (0.94 + r() * 0.12);
        const wide = a.q.distanceTo(b.q);
        // how much the joints either side of it open out by its far end
        const open = 1 + (reach * Math.acos(Math.min(1, a.along.dot(b.along)))) / wide;
        const g = slab(reach, wide - 0.9, deep, { ease: 2.4, grain: "x" });
        const v = g.getAttribute("position");
        for (let k = 0; k < v.count; k++) v.setY(k, v.getY(k) * (1 + (open - 1) * (0.5 - v.getX(k) / reach)));
        const own = 0.84 + r() * 0.3;
        dyed(g, () => own);
        g.translate(-reach / 2, 0, 0).rotateZ(Math.atan2(m.along.y, m.along.x) - Math.PI / 2).translate(m.q.x, m.q.y, 0);
        if (s > 0) g.rotateY(Math.PI);
        fix(g.translate(x0, 0, back + deep / 2), stone, wall);
      }
    }
    // and the one at the top that holds the rest up
    const top = ends[ends.length - 1]!;
    block(26, long * 1.12, deep + 5, x0 + top.x, top.y + long * 0.5, back + deep / 2 + 1, wall, () => 1, (g) => {
      const v = g.getAttribute("position");
      for (let k = 0; k < v.count; k++) v.setX(k, x0 + (v.getX(k) - x0) * (1 + ((v.getY(k) - top.y - long * 0.5) / long) * 0.5));
    });
  };

  const lamps: { from: THREE.Vector3; to: THREE.Vector3; candela: number; angle: number; colour: string }[] = [];
  const reflector = keep(lightSource("#ffe2b8", 8));

  /** a swan-necked brass lamp over a shelf, reaching out far enough to light the whole of it */
  const swan = (wall: THREE.Matrix4, x: number, y: number, out: number, reach: number, aim: THREE.Vector3, candela: number, angle = 0.6, colour = "#ffeedb") => {
    const head = new THREE.Vector3(x, y + 12, out + reach);
    const neck = new THREE.CatmullRomCurve3([
      new THREE.Vector3(x, y - 26, out), new THREE.Vector3(x, y - 24, out + 16), new THREE.Vector3(x, y + 22, out + 34), new THREE.Vector3(x, y + 56, out + reach * 0.55), new THREE.Vector3(x, y + 50, out + reach * 0.86), head,
    ]);
    fix(new THREE.TubeGeometry(neck, 30, 2.3, 8), brass, wall);
    fix(turned([[0, 0], [10, 0], [10.5, 2], [6, 4.5], [0, 5]], 20).rotateX(Math.PI / 2).translate(x, y - 26, out), brass, wall);
    const down = aim.clone().sub(head).normalize();
    const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), down);
    const hood = turned([[0, 9], [4, 8.5], [6.5, 4], [9, -6], [15.5, -22], [16.6, -23], [15.2, -23.4], [8, -7], [0, -3]], 28);
    fix(hood.applyQuaternion(turn).translate(head.x, head.y, head.z), brass, wall);
    const lit = new THREE.CircleGeometry(12, 24).rotateX(Math.PI / 2).translate(0, -15, 0);
    fix(lit.applyQuaternion(turn).translate(head.x, head.y, head.z), reflector, wall);
    lamps.push({ from: head.clone().addScaledVector(down, 17).applyMatrix4(wall), to: aim.clone().applyMatrix4(wall), candela, angle, colour });
  };

  const bookcase = (wall: THREE.Matrix4, bays: readonly Bay[], seed: number, ends: { readonly left: boolean; readonly right: boolean }) => {
    const books = new Shelver(seed);
    const [first, last] = [bays[0]!.from, bays[bays.length - 1]!.to];
    // the back of it: old oak, nearly black, seen between the books
    fix(sheet(last - first, TOP - FLOOR).translate((first + last) / 2, (TOP + FLOOR) / 2, 2), oakDark, wall);

    /** boards from `y` up to `to`, and books on them; each row a little lower than the one under it, as they are */
    const shelves = (from: number, to: number, y: number, top: number, out: number, rows: number, back = 4) => {
      const each = (top - y) / rows;
      let foot = y;
      for (let i = 0; i < rows; i++) {
        const taper = rows > 2 ? 1 + 0.16 * (1 - (2 * i) / (rows - 1)) : 1;
        const pitch = i === rows - 1 ? top - foot : each * taper + (r() - 0.5) * 5;
        if (i) on(wall, to - from, 7, out - back - 3, (from + to) / 2, foot - 3.5, back + (out - back - 3) / 2, timber, 1.6);
        books.row(from, to, foot, pitch - 8, out - 7, out - back - 6, 0.92);
        foot += pitch;
      }
    };
    /** a pair of panelled doors */
    const doors = (from: number, to: number, y: number, top: number, out: number) => {
      const n = Math.max(1, Math.round((to - from) / 104));
      const wide = (to - from) / n;
      const h = top - y;
      on(wall, to - from, h, 5, (from + to) / 2, (y + top) / 2, out - 4);
      for (let i = 0; i < n; i++) {
        const x = from + wide * (i + 0.5);
        for (const s of [-1, 1]) {
          on(wall, 15, h - 2, 6, x + s * (wide / 2 - 8.3), (y + top) / 2, out);
          on(wall, wide - 30, 15, 6, x, (y + top) / 2 + s * (h / 2 - 8.5), out - 0.3);
        }
        // the panel stands up in the middle and falls away to its frame
        const raised = slab(wide - 38, h - 38, 7, { ease: 3.4, grain: "y" }).translate(x, (y + top) / 2, out - 2.6);
        fix(raised, timber, wall);
        if (h > 80) fix(turned([[0, 0], [2.4, 0], [2.2, 4], [4.6, 7], [4.4, 10], [0, 12]], 16).rotateX(Math.PI / 2).translate(x + (i % 2 ? -1 : 1) * (wide / 2 - 8), (y + top) / 2 + 8, out + 3), brass, wall);
      }
    };
    /** a post at the edge of a bay, the full height, with a foot and a cap to it */
    const post = (x: number, wide: number, out: number, deep: number) => {
      on(wall, wide, TOP - LEDGE, 9, x, (TOP + LEDGE) / 2, out + 1.5);
      // two beads run up it
      for (const s of [-1, 1]) on(wall, 3.4, TOP - LEDGE - 90, 4, x + s * wide * 0.24, (TOP + LEDGE) / 2, out + 6.4, timber, 1.5);
      on(wall, 8, TOP - LEDGE, deep - 4, x, (TOP + LEDGE) / 2, deep / 2);
      on(wall, wide + 7, 9, 15, x, TOP - 26, out + 3, timber, 3);
      on(wall, wide + 3, 26, 12, x, TOP - 12, out + 2);
      on(wall, wide + 5, 20, 13, x, LEDGE + 16, out + 2.5, timber, 3);
      on(wall, wide + 5, LEDGE - FLOOR - 22, 10, x, (LEDGE + FLOOR) / 2 + 6, out + STEP + 1);
      on(wall, 12, LEDGE - FLOOR - 10, deep + STEP - 8, x, (LEDGE + FLOOR) / 2, (deep + STEP) / 2);
    };

    bays.forEach((bay, i) => {
      const { from, to, deep: out, unit } = bay;
      const wide = to - from;
      const x = (from + to) / 2;
      const chosen = !!unit || !!bay.set;
      const edge = chosen ? POST / 2 : 0;
      // its foot, its ledge, and what runs along the top of it
      on(wall, wide, 15, out + STEP + 3, x, FLOOR + 7.5, (out + STEP + 3) / 2, timber, 2);
      // (a shelf of the canon's comes down past the ledge as often as not, so there it stops at the posts)
      if (!unit) on(wall, wide + (chosen ? 10 : 0), 8, out + STEP + 10, x, LEDGE - 3.6, (out + STEP + 10) / 2, timber, 3);
      else for (const s of [-1, 1]) on(wall, POST + 8, 8, out + STEP + 10, x + s * (wide / 2 - POST / 2), LEDGE - 3.6, (out + STEP + 10) / 2, timber, 3);
      for (const [h, proud, y] of [[34, 3, 17], [7, 9, 36], [13, 17, 46], [9, 27, 57], [6, 32, 64]] as const) {
        on(wall, wide + (chosen ? proud * 2 : 0.4), h, out + proud, x, TOP + y, (out + proud) / 2, timber, 2.4);
      }
      // a row of blocks under the cornice, a hand's width apart
      const blocks = Math.round(wide / 15);
      for (let k = 0; k < blocks; k++) fix(new THREE.BoxGeometry(8, 7, 7).translate(from + (wide * (k + 0.5)) / blocks, TOP + 36, out + 11), timber, wall);

      if (chosen || i === 0 || bays[i - 1]!.unit || bays[i - 1]!.set) {
        if (chosen || i === 0) post(from + (chosen ? edge : 12), chosen ? POST : 24, out, out);
      } else post(from, 24, out, out);
      if (chosen) post(to - edge, POST, out, out);
      else if (i === bays.length - 1) post(to - 12, 24, out, out);

      const [a, b] = chosen ? [from + POST - 3, to - POST + 3] : [from + 6, to - 6];
      /** how many upright divisions a wide bay needs, so that no shelf of it sags */
      const parts = Math.max(1, Math.round((b - a) / 230));
      const across = (k: number) => a + ((b - a) * k) / parts;
      const upright = (y: number, top: number) => {
        for (let k = 1; k < parts; k++) {
          on(wall, 11, top - y, out - 6, across(k), (y + top) / 2, out / 2 - 1);
          on(wall, 14, top - y, 5, across(k), (y + top) / 2, out - 1);
        }
      };
      const stock = (y: number, top: number, front = out - 4) => {
        const rows = Math.max(1, Math.round((top - y) / 86));
        upright(y, top);
        for (let k = 0; k < parts; k++) shelves(across(k) + 7, across(k + 1) - 7, y, top, front, rows);
      };

      if (unit) {
        const middle = -unit.fy;
        const [foot, head] = [middle - unit.height / 2, middle + unit.height / 2];
        // the boards the canon stands on: these are where world.ts says they are
        on(wall, unit.width - 14, 16, out - 6, x, foot, out / 2, timber, 2.4);
        on(wall, unit.width - 14, 16, out - 6, x, head, out / 2, timber, 2.4);
        for (let k = 1; k < unit.rows; k++) on(wall, unit.width - 14, 12, out - 14, x, foot + (unit.height / unit.rows) * k, out / 2 - 4, timber, 2);
        // a wall of its own a hand's breadth behind the cases, so they are not standing in front of a hole
        fix(sheet(unit.width - 10, unit.height).translate(x, middle, out - 62), oakDark, wall);
        // the strip its name is on, and the shelf edge over it
        const strip = foot - 8;
        on(wall, wide - 2 * POST + 6, 92, 8, x, strip - 46, out + 1);
        on(wall, wide - 2 * POST + 10, 7, 20, x, strip - 1, out + 2, timber, 2.6);
        on(wall, wide - 2 * POST + 10, 7, 18, x, strip - 92, out + 2, timber, 2.6);
        const left = strip - 95 - (FLOOR + 15);
        if (left > 60) stock(FLOOR + 15, strip - 96, out + 2);
        else if (left > 8) on(wall, wide - 2 * POST + 6, left, 8, x, FLOOR + 15 + left / 2, out + 1);
        if (TOP - head > 60) stock(head + 8, TOP);
        else if (TOP - head > 12) on(wall, unit.width, TOP - head, 8, x, (TOP + head) / 2, out - 4);
        // its lamps: on the divisions over it where there are any, and over the middle of each half where not
        const count = unit.width > 620 ? 3 : unit.width > 330 ? 2 : 1;
        for (let k = 0; k < count; k++) {
          const along = count === 1 ? 0 : count === 2 ? (k - 0.5) * 0.52 : (k - 1) * 0.33;
          const y = Math.min(TOP - 8, head + 150);
          const lx = x + along * unit.width;
          const tall = y - middle;
          swan(wall, lx, y, out, 172, new THREE.Vector3(lx, middle - 12, out - 10), 3.0 * (tall * tall + 172 * 172) * Math.min(1.6, 0.6 + tall / 420));
        }
      } else if (bay.set) {
        const [foot, head] = [FLOOR + SET.sideboard, FLOOR + SET.sideboard + SET.foot + SET.height + 34];
        on(wall, b - a + 6, 11, out + 8, x, foot - 5.1, (out + 8) / 2, timber, 3);
        doors(a, b, FLOOR + 18, foot - 12, out + 6);
        fix(sheet(b - a, head - foot).translate(x, (foot + head) / 2, 34), oakDark, wall);
        for (const s of [a - 2, b + 2]) on(wall, 9, head - foot, out - 34, s, (foot + head) / 2, 34 + (out - 34) / 2);
        on(wall, b - a + 6, 15, out - 6, x, head + 7, out / 2, timber, 2.4);
        stock(head + 15, TOP);
        // the doors it is shut away behind, folded back on themselves out of the way
        for (const s of [-1, 1]) {
          const width = 118;
          const cx = (s < 0 ? from : to) + s * (width / 2 + 2);
          for (const [z, tilt] of [[out + 10, 0.05], [out + 20, 0.09]] as const) {
            const leaf: THREE.BufferGeometry[] = [slab(width, head - foot - 4, 6, { grain: "y" })];
            for (const e of [-1, 1]) {
              leaf.push(slab(15, head - foot - 4, 8, { ease: 1.6 }).translate(e * (width / 2 - 7.5), 0, 1.6));
              leaf.push(slab(width - 28, 18, 8, { ease: 1.6 }).translate(0, e * ((head - foot) / 2 - 11), 1.5));
              leaf.push(slab(width - 42, (head - foot) / 2 - 38, 7, { ease: 3.4, grain: "y" }).translate(0, e * ((head - foot) / 4 - 4), 1.4));
            }
            leaf.push(slab(width - 28, 16, 8, { ease: 1.6 }).translate(0, 0, 1.5));
            const whole = joined(leaf);
            // hung on the post's side of it
            fix(whole.translate((s * width) / 2, 0, 0).rotateY(s * tilt).translate(cx - (s * width) / 2, (foot + head) / 2, z), timber, wall);
          }
          for (const y of [foot + 50, head - 50]) fix(rod(2.4, 26, 10).translate(cx - s * (width / 2 + 1), y, out + 16), brass, wall);
        }
      } else {
        // cupboards mostly, and here and there the biggest books standing on the floor of it
        if ((i + seed) % 3 === 0) stock(FLOOR + 15, LEDGE - 8, out + STEP - 6);
        else doors(a + 4, b - 4, FLOOR + 17, LEDGE - 9, out + STEP - 1);
        stock(LEDGE + 1, TOP);
      }
    });
    // the end of a run is a side, and somebody can see it
    for (const [is, x, s, bay] of [[ends.left, first, 1, bays[0]!], [ends.right, last, -1, bays[bays.length - 1]!]] as const) {
      if (!is) continue;
      on(wall, 9, TOP - LEDGE, bay.deep, x + s * 4, (TOP + LEDGE) / 2, bay.deep / 2);
      on(wall, 10, LEDGE - FLOOR, bay.deep + STEP, x + s * 4, (LEDGE + FLOOR) / 2, (bay.deep + STEP) / 2);
    }
    const mesh = put(books.shelved(wall), binding);
    scene.add(mesh);
  };

  /** the canon's shelf on a wall, as a bay of it. `along` is where the wall's own axis runs in the room. */
  const bayOf = (unit: Unit, along: number, out: number): Bay => ({ from: along - unit.width / 2 - POST + 5, to: along + unit.width / 2 + POST - 5, unit, deep: out });
  const at = (rot: number) => world.units.filter((u) => u.furniture === "shelf" && u.rot === rot);
  /** ordinary bays from end to end, with the canon's let in where they stand */
  const between = (from: number, to: number, lets: readonly Bay[]): Bay[] => {
    const all: Bay[] = [];
    let x = from;
    for (const bay of [...lets].sort((a, b) => a.from - b.from)) {
      if (bay.from - x > 40) all.push(...plainBays(x, bay.from));
      all.push(bay);
      x = bay.to;
    }
    if (to - x > 40) all.push(...plainBays(x, to));
    return all;
  };

  const { window: win } = home;
  const hearth = piece("fireplace")!;
  const [northWall, eastWall, westWall] = [wallAt(0, G.backZ, 0), wallAt(G.roomX, 0, -90), wallAt(-G.roomX, 0, 90)];
  // straight ahead: from the corner to the window
  bookcase(northWall, between(-G.roomX + DEEP - 4, win.x - win.width / 2 - 22, at(0).map((u) => bayOf(u, u.fx, u.fz + 75 - G.backZ))), 3, { left: false, right: true });
  // the long wall on the right, with the set shut away in the middle of it
  const setBay: Bay = { from: world.set.z - world.set.length / 2 - POST - 2, to: world.set.z + world.set.length / 2 + POST + 2, set: true, deep: 166 };
  bookcase(eastWall, between(-1410, 566, [...at(-90).map((u) => bayOf(u, u.fz, G.roomX - u.fx + 75)), setBay]), 11, { left: true, right: true });
  // and on the left, either side of the fire
  const breast = 262;
  bookcase(westWall, between(-hearth.z + breast + 20, -G.backZ - DEEP - STEP, []), 23, { left: true, right: false });
  bookcase(westWall, between(-420, -hearth.z - breast - 20, at(90).map((u) => bayOf(u, -u.fz, u.fx + G.roomX + 75))), 37, { left: true, right: true });

  /* The noticeboard hangs in the corner furthest from the fire and from both
     hoops, and it is where a visitor is told how to add something. So it has
     the lamp the canon's shelves have, nearer to and so wider, and as warm as the
     candles beside it. */
  const { board } = world;
  swan(westWall, -board.fz, -board.fy + board.height / 2 + 34, 0, 74, new THREE.Vector3(-board.fz, -board.fy - 14, 12), 125_000, 0.95, "#ffd9ac");

  for (const { from, to, candela, angle, colour } of lamps) {
    // no shadow of its own: nothing stands between it and the books it is for
    const light = new THREE.SpotLight(new THREE.Color(colour), candela, 1000, angle, 1, 2);
    light.position.copy(from);
    light.target.position.copy(to);
    scene.add(light, light.target);
  }

  /* ---------- the chimneypiece: a hood of squared stone over a fire you could stand in ---------- */
  const west = new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(-G.roomX, FLOOR, hearth.z);
  const mouth = { w: 284, h: 166 };
  // and the light of this one stands in front of it and not over it, so the wood is that much blacker
  const burning = burningWood(keep, { sooty: 0.3 });
  const FACE = 72; // where world.ts hangs the picture: the front of the stone over the mantel
  {
    /** smoke has got out for four hundred years, and this is where it went */
    const smoked = (x: number, y: number) => {
      const over = Math.max(0, 1 - Math.abs(x) / (120 + (y - mouth.h) * 0.25)) * Math.max(0, 1 - Math.max(0, y - mouth.h) / 330);
      return 1 - 0.74 * over ** 0.8;
    };
    const cheek = (x: number, y: number) => 1 - 0.55 * Math.max(0, 1 - Math.abs(Math.abs(x) - mouth.w / 2) / 30) * Math.min(1, 0.3 + y / 150);
    for (const s of [-1, 1]) {
      for (const [y, h] of [[31, 38], [84, 68], [138, 40]] as const) block(94, h, 132, s * (mouth.w / 2 + 47), y, 66, west, cheek);
      block(110, 14, 146, s * (mouth.w / 2 + 48), 7 + 0.5, 73, west);
      // a round shaft on the corner of each, with a base and a bell cap
      fix(dyed(rod(10.5, 104, 20).translate(s * (mouth.w / 2 + 15), 82, 137), () => 1.02), stone, west);
      for (const [profile, y] of [[[[0, 0], [17, 0], [17.5, 5], [13, 8], [14, 11], [11, 15], [0, 15]], 15], [[[0, 0], [11, 0], [12.4, 2], [11, 4], [13, 12], [19, 19], [19.5, 22], [0, 22]], 132]] as const) {
        fix(dyed(metred(turned(profile, 24)).translate(s * (mouth.w / 2 + 15), y, 137), () => 1), stone, west);
      }
      // and a corbel stepping out over it to carry the lintel
      block(84, 13, 160, s * (mouth.w / 2 + 40), 160, 80, west);
    }
    // the lintel: seven stones, cut to lean on each other
    const stones = 7;
    const span = mouth.w + 184;
    for (let i = 0; i < stones; i++) {
      const [w, x] = [span / stones, -span / 2 + (span * (i + 0.5)) / stones];
      block(w, 42, 158, x, mouth.h + 21, 79, west, (px, py) => smoked(px, py) * (0.9 + 0.1 * r()), (g) => {
        // the joints splay outward from below, all toward one point, as a flat arch's do
        const a = g.getAttribute("position");
        for (let k = 0; k < a.count; k++) a.setX(k, a.getX(k) * (1 + ((a.getY(k) - mouth.h - 21) / 42) * 0.12));
      });
    }
    for (const [w, h, d, y] of [[span + 30, 7, 164, 211.5], [span + 46, 11, 178, 219.5]] as const) {
      for (const s of [-1, 1]) block(w / 2, h, d, (s * w) / 4, y, d / 2, west, (px) => 1 - 0.3 * Math.max(0, 1 - Math.abs(px) / 130));
    }
    // over the mantel it goes straight up as far as the picture, then draws in to the flue
    const draw = (y: number) => {
      const t = Math.min(1, Math.max(0, (y - 556) / 270));
      return 1 - 0.42 * (t * t * (3 - 2 * t));
    };
    const high = ROOF - FLOOR;
    const course = 56;
    const wide = 452;
    for (let y = 225, row = 0; y < high; y += course, row++) {
      if (y > 540 && y < 560) y = 556;
      const cuts = [-wide / 2];
      const n = 4 - (row % 2);
      for (let i = 1; i < n; i++) cuts.push(-wide / 2 + (wide * i) / n + (r() - 0.5) * 34);
      cuts.push(wide / 2);
      for (let i = 0; i < n; i++) {
        const [a, b] = [cuts[i]!, cuts[i + 1]!];
        block(b - a, course, FACE, (a + b) / 2, y + course / 2, FACE / 2 - r() * 1.6, west, smoked, (g) => {
          const v = g.getAttribute("position");
          for (let k = 0; k < v.count; k++) {
            const f = draw(v.getY(k));
            v.setX(k, v.getX(k) * f);
            v.setZ(k, v.getZ(k) * (0.35 + 0.65 * f));
          }
          g.computeVertexNormals();
        });
      }
    }
    // the weathering where the hood starts to lean
    for (const [w, h, d, y] of [[wide + 22, 9, FACE + 18, 548], [wide + 12, 7, FACE + 9, 540]] as const) for (const s of [-1, 1]) block(w / 2, h, d, (s * w) / 4, y, d / 2, west);
    // the hearth: three worn slabs, ash trodden into them
    for (const [x, w] of [[-176, 176], [0, 176], [176, 176]] as const) block(w, 11, 226, x, 5, 113, west, (px, _y, pz) => 1 - 0.86 * Math.max(0, 1 - Math.hypot(px * 0.75, pz - 70) / 230) ** 0.7);

    // the inside of it, black
    const soot = keep(finished(scans, "masonry", { colour: "#14100e", relief: 1.6, rough: 1.3 }));
    soot.color.multiplyScalar(0.35);
    fix(sheet(mouth.w, mouth.h + 20).translate(0, (mouth.h + 20) / 2, 3), soot, west);
    for (const s of [-1, 1]) fix(sheet(132, mouth.h + 20).rotateY((-s * Math.PI) / 2).translate((s * mouth.w) / 2, (mouth.h + 20) / 2, 66), soot, west);
    fix(sheet(mouth.w, 132).rotateX(Math.PI / 2).translate(0, mouth.h + 0.5, 66), soot, west);
    // an iron plate behind the fire, arched, with a border cast on it
    const plate = new THREE.Shape([new THREE.Vector2(-74, 12), ...Array.from({ length: 15 }, (_, i) => new THREE.Vector2(-74 * Math.cos((i / 14) * Math.PI), 96 + 30 * Math.sin((i / 14) * Math.PI))), new THREE.Vector2(74, 12)]);
    fix(metred(new THREE.ExtrudeGeometry(plate, { depth: 4, bevelSize: 2, bevelThickness: 2, bevelSegments: 2 })).translate(0, 0, 6), iron, west);

    // the dogs, the logs across them, and what is left of the last ones
    for (const s of [-1, 1]) {
      on(west, 6, 6, 104, s * 82, 27, 74, iron, 1.5);
      on(west, 7, 58, 7, s * 82, 40, 124, iron, 1.5);
      for (const e of [-1, 1]) fix(rod(3, 22, 8).rotateZ(e * 0.6).translate(s * 82 + e * 6, 19, 124), iron, west);
      fix(turned([[0, 0], [5, 1], [4, 5], [9, 11], [9.5, 15], [6, 21], [2, 25], [0, 27]], 18).translate(s * 82, 68, 124), brass, west);
      on(west, 6, 16, 6, s * 82, 20, 26, iron, 1.5);
    }
    // the same fire the den has: it is laid by the flames, which are the same flames
    for (const piece of burning.wood) fix(piece, burning.glowing, west);
    /* A deep bed of ash, burning underneath. Cut from the same photograph as the
       hearth, it had the hearth's own veins in it and an outline round it, and was
       a hole in the stone. It is dust: no veins, nothing to throw a shadow at its
       edge, and at the edge less and less of it until there is only the stone. */
    const ashes = keep(new THREE.MeshStandardMaterial({ map: keep(dust()), roughness: 1, transparent: true, depthWrite: false }));
    const deep = (x: number, z: number) => {
      const fall = Math.max(0, 1 - Math.hypot(x / 118, z / 78));
      return 0.4 + 23 * smooth(0, 0.9, fall) + (mottle(x, 3, z, 13) - 0.5) * 15 * smooth(0, 0.35, fall);
    };
    const bed = new THREE.PlaneGeometry(262, 176, 72, 48).rotateX(-Math.PI / 2);
    const lie = bed.getAttribute("position");
    for (let i = 0; i < lie.count; i++) lie.setY(i, deep(lie.getX(i), lie.getZ(i)));
    bed.computeVertexNormals();
    const heap = put(bed.translate(0, 11, 82).applyMatrix4(west), ashes);
    heap.castShadow = false;
    scene.add(heap);
    // and what has dropped off the logs since: charcoal, some of it still going
    const roll = shuffled(0xc1de);
    const live = keep(lightSource("#ff7a22", 0.95));
    for (let i = 0; i < 84; i++) {
      const hot = i % 2 === 0;
      const [round, out, size] = [roll() * Math.PI * 2, (hot ? 0.2 : 0.3) + (hot ? 0.55 : 0.68) * roll(), hot ? 0.5 + roll() * 0.9 : 1.4 + roll() * roll() * 5];
      const lump = new THREE.IcosahedronGeometry(size, 1);
      const v = lump.getAttribute("position");
      for (let k = 0; k < v.count; k++) {
        const swell = 0.6 + 0.8 * mottle(v.getX(k) + i * 50, v.getY(k), v.getZ(k), size * 1.6);
        v.setXYZ(k, v.getX(k) * swell * 1.3, v.getY(k) * swell * 0.8, v.getZ(k) * swell);
      }
      lump.computeVertexNormals();
      const [x, z] = [Math.cos(round) * 104 * out, Math.sin(round) * 62 * out];
      fix(dyed(metred(lump.rotateY(roll() * 6)), () => 0.03 + 0.05 * roll()).translate(x, 11 + deep(x, z) + size * 0.2, 82 + z), hot ? live : burning.glowing, west);
    }
    // more wood, waiting in a basket: all of it on the hearth, between the pier and the edge
    const basket = scans.model("basket", [1.5, 1.9, 1.2]);
    if (basket) {
      const g = new THREE.Group();
      g.applyMatrix4(west);
      basket.position.set(-206, 11, 187);
      basket.rotation.y = 0.05;
      g.add(basket);
      scene.add(g);
      const bark = keep(finished(scans, "bark", { colour: "#6f5d49", relief: 1.8 }));
      for (const [thick, long, x, y, z, turn, seed, split] of [[10, 84, -206, 32, 176, 0.06, 11, 0.4], [11, 80, -204, 34, 197, -0.08, 12, 0], [9.5, 86, -208, 52, 186, 0.16, 13, 0.5]] as const) {
        fix(billet(thick, long, seed, split).rotateY(seed * 2.1).rotateZ(Math.PI / 2).rotateY(turn).translate(x, y, z), bark, west);
      }
    }
    // the irons, leaning where they were left
    for (const [x, tip] of [[206, 0.1], [216, 0.14], [226, 0.09]] as const) {
      const lean = (g: THREE.BufferGeometry) => fix(g.rotateX(-tip).translate(x, 12, 152), iron, west);
      lean(rod(2, 128, 8).translate(0, 64, 0));
      lean(turned([[0, 0], [4, 2], [3, 6], [5, 10], [0, 15]], 12).translate(0, 126, 0));
      if (x === 216) lean(slab(22, 26, 3).translate(0, 12, 2));
    }
  }
  // a fire is a deeper orange than any lamp
  const fireLight = bareLamp({ colour: "#ff7d2c", candela: 175_000, at: new THREE.Vector3(0, 96, 214).applyMatrix4(west), size: 40 });
  fireLight.shadow.camera.near = 6;
  scene.add(fireLight);

  /* ---------- the window: a pointed light in a wall as thick as a man is long ---------- */
  const north = wallAt(win.x, G.backZ, 0);
  const wy = -win.y;
  const [sill, crown] = [wy - win.height / 2, wy + win.height / 2];
  const THICK = 176;
  /* The recess is lit by the window it is beside. The bounced light is measured
     inside the room and there is none of it in here, so each stone is told how
     much of the glass it can see: that is what makes it pale by the tracery and
     dark by the time it gets to the room. */
  const reveal = keep(finished(scans, "dressed-stone", { colour: "#a89a80", relief: 1.1, extra: { vertexColors: true } }));
  reveal.onBeforeCompile = (shader) => {
    const [across, up] = [win.width - 132, win.height - 150];
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <emissivemap_fragment>",
      /* glsl */ `#include <emissivemap_fragment>
      {
        vec3 stone = cameraPosition + ( vec4( - vViewPosition, 0.0 ) * viewMatrix ).xyz;
        vec3 facing = inverseTransformDirection( normal, viewMatrix );
        float sky = 0.0;
        for ( int i = 0; i < 12; i ++ ) {
          vec3 to = vec3( ${(win.x - across / 2).toFixed(1)}, ${(-win.y - win.height / 2 + 66).toFixed(1)}, ${(G.backZ - 178).toFixed(1)} ) + vec3( ( float( i % 3 ) + 0.5 ) * ${(across / 3).toFixed(1)}, ( float( i / 3 ) + 0.5 ) * ${(up / 4).toFixed(1)}, 0.0 ) - stone;
          float far = dot( to, to ) + 1600.0;
          to /= sqrt( far );
          sky += max( dot( facing, to ), 0.0 ) * max( - to.z, 0.0 ) / far;
        }
        totalEmissiveRadiance += diffuseColor.rgb * vec3( 0.42, 0.55, 0.8 ) * sky * ${((across * up) / 12 / Math.PI).toFixed(1)};
      }`,
    );
  };
  const near = pointed(win.width / 2 - 14, sill + 10, crown - 214, 190);
  const far = pointed(win.width / 2 - 66, sill + 62, crown - 214, 134);
  {
    // the face of it: dressed stone round the opening, a few courses each side and an arch of wedges
    const holed = (outer: THREE.Vector2[], holes: THREE.Vector2[][], depth: number) => {
      const shape = new THREE.Shape(outer);
      for (const h of holes) shape.holes.push(new THREE.Path(h));
      return metred(new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 1 }));
    };
    const [w2, m] = [win.width / 2, 26];
    fix(dyed(holed([new THREE.Vector2(-w2 - 1, sill - 1), new THREE.Vector2(w2 + 1, sill - 1), new THREE.Vector2(w2 + 1, crown + 1), new THREE.Vector2(-w2 - 1, crown + 1)], [near], 9).translate(0, 0, -5), () => 0.98), stone, north);
    // long stones and short ones up each side, turn and turn about
    for (let y = sill - 4, i = 0; y < crown - 214; y += 50, i++) for (const s of [-1, 1]) block(i % 2 ? m + 30 : m + 6, 50, 16, s * (w2 + (i % 2 ? 11 : -1)), y + 25, 2, north);
    voussoirs(near, 6, 46, 16, -5, north);
    // the splay: from the opening in the room to the glass, a good deal smaller, with its joints
    const steps = 5;
    const at3: number[] = [];
    const uv: number[] = [];
    const dye: number[] = [];
    const index: number[] = [];
    let run = 0;
    near.forEach((a, i) => {
      if (i) run += a.distanceTo(near[i - 1]!);
      for (let k = 0; k <= steps; k++) {
        const q = a.clone().lerp(far[i]!, k / steps);
        at3.push(q.x, q.y, -(THICK * k) / steps);
        uv.push((THICK * k) / steps / METRE, run / METRE);
        const c = (0.9 + 0.1 * Math.sin(run * 0.12 + Math.floor(k / 2) * 2)) * (1 - 0.12 * (k / steps));
        dye.push(c, c, c);
        if (i && k) {
          const [n, c0] = [steps + 1, i * (steps + 1) + k];
          // facing in: turned the other way it was not there, and what you saw in the recess was the dark behind it
          index.push(c0 - n - 1, c0 - n, c0 - 1, c0 - n, c0, c0 - 1);
        }
      }
    });
    const splay = new THREE.BufferGeometry();
    splay.setAttribute("position", new THREE.Float32BufferAttribute(at3, 3));
    splay.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    splay.setAttribute("color", new THREE.Float32BufferAttribute(dye, 3));
    splay.setIndex(index);
    const loose = splay.toNonIndexed();
    loose.computeVertexNormals();
    fix(loose, reveal, north);
    /* and the wall behind it, facing out, where nobody can see it. It is for the
       moon: a surface only stops a light that comes at its back, and the splay
       has its face to this one, so the light went through and lit the edges of
       every stone behind. */
    const shell = [pointed(win.width / 2 - 9, sill + 5, crown - 214, 195), pointed(win.width / 2 - 61, sill + 57, crown - 214, 139)] as const;
    const back: number[] = [];
    const round = near.length;
    for (let i = 0; i < round; i++) {
      const [p, q, u, v] = [shell[0][i]!, shell[0][(i + 1) % round]!, shell[1][i]!, shell[1][(i + 1) % round]!];
      for (const [c, z] of [[p, 0], [q, 0], [u, 1], [u, 1], [q, 0], [v, 1]] as const) back.push(c.x, c.y, -2 - z * (THICK - 2));
    }
    const behind = new THREE.BufferGeometry();
    behind.setAttribute("position", new THREE.Float32BufferAttribute(back, 3));
    behind.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array((back.length / 3) * 2), 2));
    behind.computeVertexNormals();
    fix(dyed(behind, () => 0.5), stone, north);
    // the sill inside, sloped to throw the light down
    const foot = new THREE.BufferGeometry();
    const [a, b] = [near[0]!, far[0]!];
    foot.setAttribute("position", new THREE.Float32BufferAttribute([a.x, a.y, 0, -a.x, a.y, 0, b.x, b.y, -THICK, -b.x, b.y, -THICK], 3));
    foot.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, win.width / METRE, 0, 0.2, THICK / METRE, (win.width - 40) / METRE, THICK / METRE], 2));
    foot.setIndex([0, 1, 2, 2, 1, 3]);
    foot.computeVertexNormals();
    fix(dyed(foot, () => 1.02), reveal, north);
    // the shelf of it, in the room
    for (const s of [-1, 1]) block(win.width / 2 + 24, 17, 40, s * (win.width / 4 + 12), sill + 2, 12, north);

    // tracery: two lights and a round one over them, cut through one slab
    const lancet = (cx: number) => pointed(far[far.length - 1]!.x / 2 - 7, sill + 70, crown - 262, 66, 7).map((q) => q.clone().setX(q.x + cx));
    const half = far[far.length - 1]!.x;
    const lights = [lancet(-half / 2 - 0.5), lancet(half / 2 + 0.5)];
    const eye = Array.from({ length: 24 }, (_, i) => {
      const t = (i / 24) * Math.PI * 2;
      const lobe = 24 + 5.5 * Math.abs(Math.cos(t * 2));
      return new THREE.Vector2(Math.cos(t) * lobe, crown - 157 + Math.sin(t) * lobe);
    });
    const outer = pointed(half + 8, sill + 50, crown - 214, 146);
    fix(dyed(holed(outer, [...lights, eye], 26).translate(0, 0, -THICK - 20), () => 0.92), reveal, north);
    // a wall outside it, cut the same, so that the only way in for the moon is the glass
    fix(dyed(holed([new THREE.Vector2(-420, sill - 300), new THREE.Vector2(420, sill - 300), new THREE.Vector2(420, crown + 260), new THREE.Vector2(-420, crown + 260)], [...lights, eye], 6).translate(0, 0, -THICK - 28), () => 0.5), stone, north);

    /* What is between you and the moon is lit on its far side, and from in
       here that is a line a fraction of a pixel wide and forty times brighter
       than the lead: a row of sparks. So it is lit as the side you can see. */
    const faced = (g: THREE.BufferGeometry) => {
      const normal = g.getAttribute("normal");
      for (let i = 0; i < normal.count; i++) normal.setXYZ(i, 0, 0, 1);
      return g;
    };
    /* Leaded lights: small panes on the slant, in strips of lead. The lead is
       real, because its shadow is what falls across the floor. */
    const lead = keep(new THREE.MeshStandardMaterial({ color: "#23242a", roughness: 0.55, metalness: 0.6 }));
    const shapes = [...lights, eye];
    const within = (x: number, y: number, poly: readonly THREE.Vector2[]) => {
      let odd = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [q, w] = [poly[i]!, poly[j]!];
        if (q.y > y !== w.y > y && x < ((w.x - q.x) * (y - q.y)) / (w.y - q.y) + q.x) odd = !odd;
      }
      return odd;
    };
    const PANE = { w: 27, h: 40 };
    const lean = Math.atan2(PANE.w, PANE.h);
    for (const shape of shapes) {
      for (const s of [-1, 1]) {
        for (let k = -40; k < 40; k++) {
          // the line x = s·(y − sill)·w/h + k·w, cut to whatever of it is inside the stone
          let from: number | null = null;
          for (let y = sill + 40; y <= crown; y += 2) {
            const x = s * ((y - sill) * PANE.w) / PANE.h + k * PANE.w - s * 180;
            const inn = within(x, y, shape);
            if (inn && from === null) from = y;
            if (!inn && from !== null) {
              const [y0, y1] = [from - 3, y + 1];
              const mid = (y0 + y1) / 2;
              const bar = new THREE.BoxGeometry(2, (y1 - y0) / Math.cos(lean), 3).rotateZ(-s * lean);
              fix(faced(bar).translate(s * ((mid - sill) * PANE.w) / PANE.h + k * PANE.w - s * 180, mid, -THICK - 6), lead, north);
              from = null;
            }
          }
        }
      }
    }
    // and iron bars across to hold the glass against the wind
    for (const y of [sill + 150, sill + 240, sill + 330]) for (const c of [-1, 1]) fix(faced(new THREE.BoxGeometry(half - 13, 3, 4)).translate((c * half) / 2, y, -THICK - 2), lead, north);
  }

  /* The night: rocky ground going off to a ridge with the sky down behind it, and
     a moon out of sight to the right, where the light comes from. It is as far
     away as it looks, so it goes where your eye goes and never slides: what moves
     against it as you walk past is the lead. The horizon is a little over the
     level of your eye, because the castle is not on the top of the hill. */
  const outside = keep(lightSource(scans.night ? "#ffffff" : "#8fa6cc", scans.night ? 0.8 : 0.12, scans.night ? { emissiveMap: scans.night } : { emissive: new THREE.Color("#6f86c0") }));
  outside.fog = false;
  const [wide, tall] = [104, 72].map(THREE.MathUtils.degToRad) as [number, number];
  const dome = new THREE.SphereGeometry(6500, 40, 28, -Math.PI / 2 - wide / 2, wide, THREE.MathUtils.degToRad(90 - 52 - 6.5), tall);
  const night = new THREE.Mesh(dome.scale(-1, 1, 1), outside);
  night.position.set(win.x, 0, G.backZ);
  night.frustumCulled = false;
  night.onBeforeRender = (_renderer, _scene, eye) => void night.matrixWorld.copyPosition(eye.matrixWorld);
  scene.add(night);

  /* The moon is outside, and what gets in is the shape of the glass: lead,
     bars and all. */
  const middle = new THREE.Vector3(win.x, wy + 10, G.backZ - THICK);
  const toward = new THREE.Vector3(-0.42, -0.62, 0.72).normalize();
  const moonFrom = middle.clone().addScaledVector(toward, -1050);
  const moonAt = middle.clone().addScaledVector(toward, (middle.y - FLOOR) / -toward.y);
  const moon = coneLamp({ colour: "#a9c0ea", candela: 4_200_000, at: moonFrom, to: moonAt, size: 9, angle: 0.24, soft: 0.2, map: 2048, clear: 700 });
  scene.add(moon, moon.target);

  /* Glass, by its reflections and nothing else: each little pane set at a
     slightly different angle to the next, which is what leaded glass looks
     like from inside at night. */
  const panes: THREE.BufferGeometry[] = [];
  {
    // between the leads and not across them: a lozenge to each
    const half = win.width / 2 - 66;
    const across = Math.ceil(half / 13.5);
    for (let j = -14; j < 30; j++) {
      const y = sill + (180 * 40) / 27 + j * 20;
      if (y < sill + 50 || y > crown - 90) continue;
      for (let i = -across; i <= across; i++) {
        if ((i + j) % 2 === 0) continue;
        const x = i * 13.5;
        if (Math.abs(x) > half * (y > crown - 214 ? 1 - (y - crown + 214) / 140 : 1) + 13) continue;
        const [nx, ny] = [(r() - 0.5) * 0.09, (r() - 0.5) * 0.09];
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.Float32BufferAttribute([x, y - 20, 0, x + 13.5, y, 0, x, y + 20, 0, x - 13.5, y, 0], 3));
        g.setAttribute("normal", new THREE.Float32BufferAttribute([0, 1, 2, 3].flatMap(() => [nx, ny, 1]), 3));
        g.setIndex([0, 1, 2, 0, 2, 3]);
        panes.push(g);
      }
    }
  }
  const glass = new THREE.Mesh(
    mergeGeometries(panes),
    keep(new THREE.MeshStandardMaterial({ color: 0x000000, roughness: 0.05, metalness: 0, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })),
  );
  glass.position.set(win.x, 0, G.backZ - THICK - 5);

  /* ---------- the roof: great beams on stone corbels, and joists over them ---------- */
  const beams = [-1370, -960, -560, -160, 240, 640];
  for (const z of beams) {
    const beam = slab(G.roomX * 2, 58, 50, { ease: 5 }).translate(0, ROOF - 58, z);
    // adzed, not sawn: it wanders a little along its length
    const v = beam.getAttribute("position");
    for (let i = 0; i < v.count; i++) v.setY(i, v.getY(i) + Math.sin(v.getX(i) * 0.004 + z) * 5);
    fix(beam, beamWood);
    for (const s of [-1, 1]) {
      if (s < 0 && Math.abs(z - hearth.z) < 150) continue;
      // the post down the wall, the curved brace, and the stone it all stands on
      fix(slab(34, 250, 40, { ease: 3 }).translate(s * (G.roomX - 17), ROOF - 200, z), beamWood);
      const brace = bowed([[-16, -8], [0, 66], [44, 146], [120, 206], [228, 246]], 38, 30);
      if (s > 0) brace.rotateY(Math.PI);
      fix(brace.translate(s * (G.roomX - 34), ROOF - 326, z), beamWood);
      const corbel = wallAt(s * G.roomX, z, s > 0 ? -90 : 90);
      block(62, 16, 62, 0, ROOF - 332, 31, corbel);
      block(52, 24, 48, 0, ROOF - 352, 24, corbel);
      block(42, 24, 32, 0, ROOF - 376, 16, corbel);
    }
  }
  const deep = G.frontZ - G.backZ;
  for (let x = -G.roomX + 60; x < G.roomX; x += 110) fix(slab(24, 30, deep, { ease: 3 }).translate(x + (r() - 0.5) * 8, ROOF - 14, (G.frontZ + G.backZ) / 2), beamWood);

  /* ---------- the chandeliers: iron hoops, high up, on chains ---------- */
  const hanging: { group: THREE.Group; phase: number }[] = [];
  /* Each flame moves by itself, and twenty of them that were twenty meshes were
     a tenth of everything drawn. So a fitting's flames are one mesh, and what
     moves is the points of it. */
  type Wick = { x: number; y: number; z: number; tall: number };
  const flames: { mesh: THREE.Mesh; rest: Float32Array; foot: Float32Array; each: number }[] = [];
  const alight = (wicks: readonly Wick[], into: THREE.Object3D, wide = 3.1, round = 10) => {
    // fat a quarter of the way up, and drawn out to nothing at the top
    const outline = Array.from({ length: 15 }, (_, i) => new THREE.Vector2(wide * Math.max(0, Math.sin(Math.PI * Math.sqrt(i / 14))), (26 * i) / 14));
    const shapes = wicks.map(({ x, y, z, tall }) => {
      const g = new THREE.LatheGeometry(outline, round);
      return g.scale(1, tall, 1).rotateX((r() - 0.5) * 0.16).rotateZ((r() - 0.5) * 0.16).translate(x, y, z);
    });
    const each = shapes[0]!.getAttribute("position").count;
    const mesh = new THREE.Mesh(mergeGeometries(shapes)!, flame);
    for (const g of shapes) g.dispose();
    into.add(mesh);
    flames.push({ mesh, rest: Float32Array.from(mesh.geometry.getAttribute("position").array), foot: Float32Array.from(wicks, (w) => w.y), each });
  };
  world.lamps.forEach((lamp, which) => {
    const fitting = new THREE.Group();
    fitting.position.set(lamp.x, ROOF - 86, lamp.z);
    const drop = ROOF - 86 + lamp.y;
    const radius = 158;
    const wicks: Wick[] = [];
    const parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
    const hang = (g: THREE.BufferGeometry, material: THREE.Material) => {
      const list = parts.get(material);
      if (list) list.push(g);
      else parts.set(material, [g]);
    };
    // a flat band with rivets, not a pipe
    const band = new THREE.LatheGeometry([[radius - 3, -9], [radius + 3, -9], [radius + 4, 0], [radius + 3, 9], [radius - 3, 9], [radius - 3, -9]].map(([a, b]) => new THREE.Vector2(a!, b!)), 60).translate(0, -drop, 0);
    hang(band, blacked);
    hang(new THREE.TorusGeometry(26, 4, 8, 28).rotateX(Math.PI / 2).translate(0, -drop, 0), blacked);
    const count = 10;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + which;
      const [x, z] = [Math.cos(a) * radius, Math.sin(a) * radius];
      const long = 26 + r() * 20;
      hang(turned([[0, 0], [11, 1], [15, 5], [14, 7], [0, 4]], 18).translate(x, -drop + 9, z), blacked);
      // burnt down by different amounts, with a run of wax down one side
      hang(turned([[0, 0], [6.4, 0], [6, 3], [5.6, long - 2], [4.8, long], [2, long - 2.4], [0, long - 2.6]], 14).translate(x, -drop + 12, z), wax);
      hang(rod(1.9, long * 0.6, 6, 0.6).translate(x + 5.4 * Math.cos(i * 2), -drop + 12 + long * 0.66, z + 5.4 * Math.sin(i * 2)), wax);
      hang(rod(0.6, 7, 5).translate(x, -drop + 12 + long + 1, z), wick);
      wicks.push({ x, y: -drop + 12 + long + 1.5, z, tall: 0.8 + r() * 0.5 });
      if (i % 2 === 0) hang(rod(3, radius - 28, 8).rotateZ(Math.PI / 2).translate((radius + 26) / 2, 0, 0).rotateY(-a).translate(0, -drop, 0), blacked);
    }
    // four chains to a ring, and one long one from there: links, each a quarter turn from the last
    const link = (at: THREE.Vector3, along: THREE.Vector3, i: number) =>
      hang(new THREE.TorusGeometry(5, 1.3, 5, 10).scale(0.7, 1.35, 1).rotateY((i % 2) * (Math.PI / 2)).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), along)).translate(at.x, at.y, at.z), blacked);
    const ring = new THREE.Vector3(0, -drop + 170, 0);
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + which + 0.3;
      const foot = new THREE.Vector3(Math.cos(a) * radius, -drop + 9, Math.sin(a) * radius);
      const run = ring.clone().sub(foot);
      const n = Math.round(run.length() / 11);
      for (let i = 0; i < n; i++) link(foot.clone().addScaledVector(run, (i + 0.5) / n), run.clone().normalize(), i);
    }
    hang(new THREE.TorusGeometry(9, 2.2, 6, 20).translate(0, -drop + 172, 0), blacked);
    for (let y = -drop + 186, i = 0; y < 34; y += 11, i++) link(new THREE.Vector3(0, y, 0), new THREE.Vector3(0, 1, 0), i);
    // a timber across the joists, since there is no beam just there, and a plate on it with an eye for the last link
    fix(slab(178, 14, 36, { ease: 3 }).translate(lamp.x, ROOF - 35, lamp.z), beamWood);
    hang(turned([[0, -4], [15, -4], [16, 0], [16, 4], [0, 5]], 24).translate(0, 42, 0), blacked);
    hang(new THREE.TorusGeometry(5, 1.8, 6, 16).translate(0, 35, 0), blacked);
    for (const [material, list] of parts) {
      const mesh = put(joined(list), material);
      // candles have no shade: they light the roof over them and the walls to the top
      mesh.castShadow = false;
      fitting.add(mesh);
    }
    alight(wicks, fitting);
    scene.add(fitting);
    hanging.push({ group: fitting, phase: which * 2.3 });
    scene.add(bareLamp({ colour: p.light, candela: 430_000, at: new THREE.Vector3(lamp.x, -lamp.y + 62, lamp.z), size: 70 }));
  });

  /* ---------- the rug: one great one, walked on for two hundred years ---------- */
  const patterned = (w: number, d: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void) => {
    const canvas = document.createElement("canvas");
    // about a knot to a pixel, on something this size
    canvas.width = 1024;
    canvas.height = Math.round((1024 * d) / w);
    draw(canvas.getContext("2d")!, canvas.width, canvas.height);
    const pattern = keep(new THREE.CanvasTexture(canvas));
    pattern.colorSpace = THREE.SRGBColorSpace;
    pattern.anisotropy = 8;
    pattern.repeat.set(METRE / w, METRE / d);
    pattern.offset.set(0.5, 0.5);
    return pattern;
  };
  home.rugs.forEach((rug, which) => {
    const worn = (ctx: CanvasRenderingContext2D, w: number, h: number) => {
      const rub = shuffled(77 + which);
      // sunned and dusty all over; down to the warp where people walk, up the left of the table; and dark where nobody does
      ctx.fillStyle = "rgba(122,102,74,0.24)";
      ctx.fillRect(0, 0, w, h);
      /* Boots take the pile off a knot at a time and the warp shows through,
         thickest where everybody walks, up the left of the table. So it is worn
         a knot at a time here too: a soft pale patch looks like fog on it. */
      for (let i = 0; i < 15000; i++) {
        const path = i < 9500;
        const x = (path ? 0.25 + 0.17 * (rub() + rub() + rub() - 1.5) : rub()) * w;
        const y = rub() * h;
        const thin = mottle(x, y, 5, 90);
        if (rub() > thin * thin * (path ? 2.6 : 1.5)) continue;
        ctx.fillStyle = `rgba(${rub() < 0.78 ? "142,122,92" : "38,29,21"},${0.1 + rub() * 0.3})`;
        ctx.fillRect(x, y, 2 + rub() * rub() * 26, 1 + rub() * 1.6);
      }
    };
    const wool = keep(finished(scans, "carpet", { colour: "#ffffff", pattern: patterned(rug.width, rug.depth, (ctx, w, h) => {
      knotted(ctx, w, h);
      worn(ctx, w, h);
    }), relief: 1.7, rough: 1.2 }));
    const lie = (x: number, z: number) => 2.4 + 1.5 * Math.max(0, Math.sin(x * 0.021 + z * 0.004) * Math.sin(z * 0.013 + 1.1)) + 3.2 * Math.max(0, Math.abs(x) / (rug.width / 2) - 0.93) * Math.max(0, Math.sin(z * 0.02));
    const pile = new THREE.PlaneGeometry(rug.width, rug.depth, 60, 90).rotateX(-Math.PI / 2);
    const v = pile.getAttribute("position");
    const uv = pile.getAttribute("uv");
    for (let i = 0; i < v.count; i++) {
      uv.setXY(i, v.getX(i) / METRE, -v.getZ(i) / METRE);
      // it has crept: no edge of it is straight any more
      const [x, z] = [v.getX(i), v.getZ(i)];
      v.setXYZ(i, x + Math.sin(z * 0.011) * 3.5 + Math.sin(z * 0.031) * 1.2, lie(x, z), z + Math.sin(x * 0.013 + 2) * 4);
    }
    pile.computeVertexNormals();
    movable({ key: `rug-${which}`, x: rug.x, z: rug.z, rot: 0 }, (thing) => {
      const mesh = put(pile, wool);
      mesh.castShadow = false;
      thing.add(mesh);
      // the sides are bound over in one plain colour, and the warp hangs out at both ends
      const bound = keep(finished(scans, "linen", { colour: "#3d3021", relief: 2 }));
      for (const s of [-1, 1]) {
        const line = Array.from({ length: 40 }, (_, i) => {
          const z = -rug.depth / 2 + (rug.depth * i) / 39;
          return new THREE.Vector3((s * rug.width) / 2 + Math.sin(z * 0.011) * 3.5 + Math.sin(z * 0.031) * 1.2, lie((s * rug.width) / 2, z) - 0.8, z + Math.sin((s * rug.width) / 2 * 0.013 + 2) * 4);
        });
        fix(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(line), 80, 2.3, 6), bound);
      }
      const warp = keep(finished(scans, "linen", { colour: "#a08d6c", relief: 1.5 }));
      for (const s of [-1, 1]) for (let x = -rug.width / 2 + 3; x < rug.width / 2; x += 4.6) {
        const long = 9 + r() * 9;
        const g = new THREE.BoxGeometry(1.5, 0.9, long).translate(0, 0, (s * long) / 2).rotateY((r() - 0.5) * 0.9);
        fix(g.translate(x + Math.sin(rug.depth * 0.011) * 3 * s, 1, (s * rug.depth) / 2 + Math.sin(x * 0.013 + 2) * 4 - s), warp);
      }
    });
  });

  /* ---------- the reading table ---------- */
  const paper = keep(openPages());
  const leaf = keep(new THREE.MeshStandardMaterial({ map: paper, roughness: 0.9 }));
  const calf = keep(finished(scans, "oak", { colour: "#4a2c19", relief: 0.3, rough: 0.8 }));
  /** a big book lying open: two swells of pages, on its boards */
  const openBook = (w: number, h: number, stand: THREE.Matrix4) => {
    const across = 36;
    const page = new THREE.PlaneGeometry(w, h, across, 1).rotateX(-Math.PI / 2);
    const v = page.getAttribute("position");
    for (let i = 0; i < v.count; i++) {
      const u = Math.abs(v.getX(i)) / (w / 2);
      v.setY(i, 2.2 + w * 0.085 * Math.sqrt(u) * (1 - u) ** 0.7 + (v.getX(i) < 0 ? 1.3 : 0));
    }
    page.computeVertexNormals();
    fix(page, leaf, stand);
    fix(slab(w + 5, 2.2, h + 5, { ease: 0.8 }).translate(0, 1.1, 0), calf, stand);
    // the thickness of them, at the fore edges and the foot
    for (const s of [-1, 1]) fix(slab(w * 0.44, 3, h - 1, { ease: 1 }).translate(s * w * 0.27, 2.6, 0), leaf, stand);
  };
  const green = keep(new THREE.MeshPhysicalMaterial({ color: "#0d4a2e", roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.05, emissive: new THREE.Color("#0f7a48"), emissiveIntensity: 0.24, side: THREE.DoubleSide }));
  const white = keep(lightSource("#ffdca6", 2.4, { side: THREE.DoubleSide }));
  const tube = keep(lightSource("#ffe6bf", 9));
  const trough = (rx: number, ry: number, long: number) => {
    const [n, m] = [22, 16];
    const [at3, index]: [number[], number[]] = [[], []];
    for (let i = 0; i <= n; i++) {
      const t = (i / n) * 2 - 1;
      const full = Math.sqrt(Math.max(0, 1 - Math.abs(t) ** 7));
      for (let j = 0; j <= m; j++) {
        const a = -0.12 + (j / m) * (Math.PI + 0.24);
        at3.push(Math.cos(a) * rx * full, Math.sin(a) * ry * full, (t * long) / 2);
        if (i && j) {
          const c = i * (m + 1) + j;
          index.push(c - m - 2, c - 1, c - m - 1, c - m - 1, c - 1, c);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(at3, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(new Array((at3.length / 3) * 2).fill(0), 2));
    g.setIndex(index);
    g.computeVertexNormals();
    return g;
  };
  const desk = piece("reading-table");
  if (desk) movable(desk, (thing) => {
    const HIGH = 138;
    const [long, wide] = [desk.width, 172];
    const tableAt = new THREE.Matrix4();
    // five boards, each its own stretch of tree, with a line of dark between
    const planks = 5;
    for (let i = 0; i < planks; i++) {
      const w = wide / planks;
      on(tableAt, w - 0.7, 8, long, -wide / 2 + w * (i + 0.5), HIGH - 4 + (r() - 0.5) * 0.5, 0, timber, 1.6);
    }
    for (const s of [-1, 1]) on(tableAt, wide, 8.4, 15, 0, HIGH - 4, s * (long / 2 - 5), timber, 2);
    on(tableAt, wide - 10, 5, long - 10, 0, HIGH - 10.5, 0, timber, 2);
    for (const s of [-1, 1]) {
      on(tableAt, 7, 19, long - 50, s * (wide / 2 - 17), HIGH - 22, 0);
      on(tableAt, wide - 40, 19, 7, 0, HIGH - 22, s * (long / 2 - 24));
      on(tableAt, 11, 9, long - 50, s * (wide / 2 - 17), 15, 0, timber, 2.4);
      for (const z of [-long / 2 + 25, 0, long / 2 - 25]) {
        const x = s * (wide / 2 - 17);
        // square where it is jointed, and turned to a great cup between
        on(tableAt, 19, 26, 19, x, HIGH - 25, z, timber, 2);
        on(tableAt, 19, 20, 19, x, 16, z, timber, 2);
        fix(turned([[0, 26], [8, 26], [9.5, 29], [6, 33], [6.5, 40], [9, 47], [15, 56], [17.5, 66], [16, 75], [10, 82], [7.5, 85], [10, 89], [7, 94], [7.6, 99], [0, 99]], 28).translate(x, 0, z), timber, tableAt);
        fix(turned([[0, 0], [7, 0], [9.5, 3], [7, 6], [0, 6]], 20).translate(x, 0, z), timber, tableAt);
      }
    }
    for (const z of [-long / 2 + 25, 0, long / 2 - 25]) on(tableAt, wide - 40, 9, 11, 0, 15, z, timber, 2.4);

    /** brass, with a shade of green glass: the light a library is read by */
    const lamp = (z: number, turn: number) => {
      const stand = new THREE.Matrix4().makeRotationY(turn).setPosition(0, HIGH, z);
      fix(turned([[0, 0], [23, 0], [24.5, 1.6], [23, 4], [14, 6.4], [8, 10], [4.6, 15], [3.4, 24], [5.6, 29], [3.4, 34], [3, 46], [5, 50], [3, 54], [0, 54]], 36), brass, stand);
      for (const s of [-1, 1]) {
        const arm = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 48, 0), new THREE.Vector3(0, 50, s * 9), new THREE.Vector3(0, 57, s * 14), new THREE.Vector3(0, 70, s * 15)]);
        fix(new THREE.TubeGeometry(arm, 14, 1.4, 7), brass, stand);
      }
      const shade = new THREE.Mesh(trough(18, 17, 82), green);
      const lining = new THREE.Mesh(trough(17.1, 16.1, 80.6), white);
      const lit = new THREE.Mesh(rod(4, 42, 12).rotateX(Math.PI / 2), tube);
      const g = new THREE.Group();
      g.applyMatrix4(stand);
      for (const m of [shade, lining, lit]) {
        m.position.y = m === lit ? 63 : 58;
        g.add(m);
      }
      fix(turned([[0, 0], [3, 0], [3.4, 2], [1.6, 4], [2.4, 6], [0, 8]], 14).translate(0, 74.6, 0), brass, stand);
      // the chain it is pulled on by
      for (let i = 0; i < 9; i++) fix(new THREE.SphereGeometry(0.9, 6, 5).translate(9, 55 - i * 2.6, 22), brass, stand);
      const light = new THREE.SpotLight(new THREE.Color("#ffdba4"), 52_000, 270, 1.28, 0.7, 2);
      light.position.set(0, HIGH + 60, z);
      light.target.position.set(0, 0, z);
      thing.add(g, light, light.target);
    };
    lamp(-218, 0.05);
    lamp(-18, -0.08);

    // what has been left on it
    const top = (x: number, z: number, turn: number) => new THREE.Matrix4().makeRotationY(turn).setPosition(x, HIGH, z);
    openBook(74, 50, top(52, -72, Math.PI / 2 + 0.12));
    openBook(66, 44, top(-48, -150, -Math.PI / 2 - 0.2));
    const pile = (x: number, z: number, turn: number, how: number, size: number) => {
      const own = new Shelver(Math.round(x * 31 + z * 7 + 9000), true);
      own.pile(0, 0, size * 0.35, how, size, size * 0.7, 90, 0.3);
      piles.push(own.shelved(top(x, z, turn)));
    };
    const piles: THREE.BufferGeometry[] = [];
    pile(50, -152, 1.9, 4, 62);
    pile(-46, -40, -1.4, 3, 58);
    pile(34, -272, 0.5, 5, 66);
    pile(-54, 104, -1.2, 2, 60);
    thing.add(put(mergeGeometries(piles)!, binding));
    for (const g of piles) g.dispose();
    // letters, and somebody's notes
    for (const [x, z, t] of [[-42, 34, 0.3], [-38, 40, 0.12], [-16, -236, -0.5], [62, 34, 1.8]] as const) fix(sheet(34, 46).rotateX(-Math.PI / 2).rotateY(t).translate(x, HIGH + 0.5 + r() * 0.5, z), leaf);
    const left = (name: "candelabra" | "magnifying-glass" | "goblet", size: number, x: number, z: number, turn: number) => {
      const model = scans.model(name, size);
      if (!model) return null;
      const g = new THREE.Group();
      g.position.set(x, HIGH, z);
      g.rotation.y = turn;
      g.add(model);
      thing.add(g);
      return model;
    };
    left("goblet", 0.95, -66, 6, 0);
    const glassy = left("magnifying-glass", 1.1, 60, 0, 0.7);
    if (glassy) glassy.rotation.x = -Math.PI / 2;
    if (left("candelabra", 1.3, -20, -262, 0.5)) {
      alight(([[-0.1063, 0.3639], [0, 0.3794], [0.1073, 0.3623]] as const).map(([x, y]) => {
        const at = new THREE.Vector3(x * METRE * 1.3, y * METRE * 1.3 + 1.5, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.5);
        return { x: at.x - 20, y: HIGH + at.y, z: at.z - 262, tall: 0.6 + r() * 0.2 };
      }), thing, 2.1, 18);
    }
    // chairs, pushed in; and one that was not
    for (const [x, z, turn] of [[88, -170, -92], [90, 60, -86], [-92, -60, 93], [-104, 168, 64]] as const) {
      const chair = scans.model("reading-chair", 1.06) ?? new THREE.Group().add(put(slab(80, 84, 80, { ease: 6 }), timber, 0, 42, 0));
      chair.position.set(x, 0, z);
      chair.rotation.y = (turn * Math.PI) / 180;
      thing.add(chair);
    }
    // it was cut with its length going away from you
  }, -Math.PI / 2);

  /* ---------- the chair by the fire, and the great one nobody sits in ---------- */
  for (const [key, name, size] of [["armchair", "fireside-chair", 1.16], ["carved-chair", "carved-chair", 1.05]] as const) {
    const spot = piece(key);
    if (!spot) continue;
    const chair = scans.model(name, size) ?? new THREE.Group().add(put(slab(spot.width * 0.8, 90, spot.depth * 0.8, { ease: 10 }), timber, 0, 45, 0));
    // it was scanned in cream, and two hundred years by a fire is not good for cream
    if (name === "fireside-chair") chair.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const own = keep((m.material as THREE.MeshStandardMaterial).clone());
      own.color.set("#8f6c48");
      m.material = own;
    });
    movable(spot, (thing) => void thing.add(chair));
  }

  /* ---------- the globe ---------- */
  const world3 = piece("globe");
  if (world3) movable(world3, (thing) => {
    const stand = new THREE.Matrix4().makeRotationY(0.5);
    const R = 45;
    const high = 122;
    const ball = put(new THREE.SphereGeometry(R, 48, 32), keep(new THREE.MeshPhysicalMaterial({ map: keep(oldWorld()), roughness: 0.42, clearcoat: 0.5, clearcoatRoughness: 0.3 })));
    ball.position.y = high;
    // with the old world to the room and the ocean to the wall
    ball.rotation.set(0.15, -2.1, 0.41, "ZYX");
    thing.add(ball);
    const tip = (g: THREE.BufferGeometry) => g.rotateZ(0.41).translate(0, high, 0);
    fix(tip(new THREE.TorusGeometry(R + 4, 1.7, 8, 64)), brass, stand);
    for (const s of [-1, 1]) fix(tip(rod(1.6, 9, 8).translate(0, s * (R + 3), 0)), brass, stand);
    // the horizon it turns in, on four turned legs with a stretcher
    fix(new THREE.LatheGeometry([[R + 6, -3], [R + 19, -3], [R + 20, 0], [R + 19, 3], [R + 6, 3], [R + 6, -3]].map(([a, b]) => new THREE.Vector2(a!, b!)), 64).translate(0, high, 0), timber, stand);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      const leg = turned([[0, 0], [4, 0], [6, 4], [3.6, 9], [4, 20], [6.4, 28], [4, 34], [3.4, 60], [5.6, 78], [6.8, 86], [4, 92], [5, 104], [5, high - 3], [0, high - 3]], 18);
      fix(leg.translate(Math.cos(a) * (R + 12), 0, Math.sin(a) * (R + 12)), timber, stand);
      fix(rod(2.8, R + 12, 10).rotateZ(Math.PI / 2).translate((R + 12) / 2, 24, 0).rotateY(-a), timber, stand);
    }
    fix(turned([[0, 14], [7, 16], [9, 24], [6, 31], [3, 36], [0, 40]], 20), timber, stand);
  });

  const ribbon = keep(new THREE.MeshStandardMaterial({ color: "#2b4a3a", roughness: 0.8, side: THREE.DoubleSide }));

  /* ---------- the lectern, with the biggest book in the place open on it ---------- */
  const lectern = piece("lectern");
  if (lectern) movable(lectern, () => {
    const stand = new THREE.Matrix4();
    for (const [w, h, y] of [[86, 9, 4.5], [70, 8, 13]] as const) on(stand, w, h, w * 0.86, 0, y, 0, timber, 3);
    fix(turned([[0, 17], [20, 17], [22, 21], [15, 27], [9, 36], [8, 60], [12, 72], [14, 80], [8, 90], [7.4, 140], [10, 150], [17, 160], [17, 166], [0, 166]], 8), timber, stand);
    const slope = stand.clone().multiply(new THREE.Matrix4().makeRotationX(0.56).setPosition(0, 190, 0));
    on(slope, 112, 7, 84, 0, -3.5, 0, timber, 2.4);
    on(slope, 116, 9, 7, 0, 3, 40, timber, 2.4);
    // two battens across the back of the board, and a block on the pillar cut to the slope of it
    for (const s of [-1, 1]) on(slope, 9, 6, 74, s * 34, -9.6, 0, timber, 1.6);
    const block = slab(44, 40, 40, { ease: 2, grain: "x" });
    const v = block.getAttribute("position");
    for (let i = 0; i < v.count; i++) if (v.getY(i) > 0) v.setY(i, v.getY(i) - 7 - v.getZ(i) * Math.tan(0.56));
    block.computeVertexNormals();
    fix(block.translate(0, 171, 0), timber, stand);
    openBook(104, 70, slope);
    // a ribbon down the gutter of it
    fix(sheet(3, 84).rotateX(-Math.PI / 2).translate(3, 5.4, 6), ribbon, slope);
  });

  /* ---------- the ladder, on a brass rail along the shelves in the corner ---------- */
  {
    const [from, to] = [-G.roomX + DEEP + 34, (at(0)[0] ? at(0)[0]!.fx - at(0)[0]!.width / 2 : -200) - 34];
    const [rail, out] = [TOP - 74, DEEP + 17];
    fix(rod(3, to - from, 14).rotateZ(Math.PI / 2).translate((from + to) / 2, rail, out), brass, northWall);
    for (let x = from + 14; x <= to; x += (to - from - 28) / 2) {
      fix(rod(2.4, 16, 10).rotateX(Math.PI / 2).translate(x, rail, out - 8), brass, northWall);
      fix(new THREE.SphereGeometry(4.6, 14, 10).translate(x, rail, out), brass, northWall);
    }
    const [foot, reach] = [78, rail + 22 - FLOOR];
    const lean = Math.atan2(foot, reach);
    const long = Math.hypot(foot, reach);
    const ladder = northWall.clone().multiply(new THREE.Matrix4().makeRotationX(-lean).setPosition(from + 74, FLOOR, out + foot + 4));
    for (const s of [-1, 1]) {
      on(ladder, 7, long, 15, s * 27, long / 2, 0, timber, 2.2);
      fix(turned([[0, 0], [7, 0], [8, 3], [7, 6], [0, 6]], 20).rotateZ(Math.PI / 2).translate(s * 27 + 3, 7, 11), iron, ladder);
      fix(new THREE.TorusGeometry(6.5, 1.7, 8, 20, Math.PI * 1.3).rotateY(Math.PI / 2).translate(s * 27, long - 24, -9), brass, ladder);
    }
    for (let y = 36; y < long - 20; y += 41) on(ladder, 50, 5, 17, 0, y, 0, timber, 1.8);
  }

  /* ---------- heads: two over the canon, looking down on you, and one on a plinth by the door ---------- */
  const head = (into: THREE.Object3D, x: number, y: number, z: number, turn: number, size: number) => {
    const bust = scans.model("bust", size);
    if (!bust) return;
    bust.position.set(x, y, z);
    bust.rotation.y = turn;
    into.add(bust);
  };
  const chief = at(0)[0];
  if (chief) for (const s of [-1, 1]) head(scene, chief.fx + s * (chief.width / 2 + 2), TOP + 67, G.backZ + 92, s * -0.3 + 0.1, 1.42);
  const plinth = piece("bust");
  if (plinth) movable(plinth, (thing) => {
    const stand = new THREE.Matrix4();
    for (const [w, h, y] of [[80, 14, 7], [66, 10, 19], [56, 66, 57], [56, 62, 121], [66, 8, 156], [76, 10, 165]] as const) block(w, h, w, 0, y, 0, stand);
    head(thing, 0, 170, 0, 0, 1.4);
  });

  /* ---------- the door you came in by, and what hangs on that wall ---------- */
  const south = wallAt(0, G.frontZ, 180);
  {
    const { width, height } = home.door;
    const x0 = -home.door.x;
    const arch = pointed(width / 2, FLOOR, FLOOR + height - 150, 150, 12);
    const topAt = (x: number) => {
      for (let i = 1; i < arch.length; i++) {
        const [a, b] = [arch[i - 1]!, arch[i]!];
        if (x >= a.x && x <= b.x && b.x > a.x) return a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x);
      }
      return FLOOR;
    };
    // seven oak boards, each cut to the arch
    const boards = 7;
    for (let i = 0; i < boards; i++) {
      const [a, b] = [-width / 2 + (width * i) / boards + 0.7, -width / 2 + (width * (i + 1)) / boards - 0.7];
      const shape = new THREE.Shape([new THREE.Vector2(a, FLOOR + 3), new THREE.Vector2(b, FLOOR + 3), ...Array.from({ length: 6 }, (_, k) => b + ((a - b) * k) / 5).map((x) => new THREE.Vector2(x, topAt(Math.max(-width / 2 + 1, Math.min(width / 2 - 1, x)))))]);
      fix(metred(new THREE.ExtrudeGeometry(shape, { depth: 5, bevelSize: 0.6, bevelThickness: 1, bevelSegments: 1 })).translate(x0, 0, 2 + r() * 0.8), beamWood, south);
    }
    // iron straps from the hinges, with a stud in every board, and a ring to pull it by
    for (const y of [FLOOR + 62, FLOOR + 186, FLOOR + 296]) {
      on(south, width - 34, 13, 3, x0 + 12, y, 10, iron, 1.2);
      fix(new THREE.TorusGeometry(10, 3, 6, 18, Math.PI * 1.5).rotateZ(Math.PI * 0.25 + Math.PI).translate(x0 - width / 2 + 22, y, 10), iron, south);
      for (let i = 0; i < boards; i++) fix(new THREE.SphereGeometry(3.4, 10, 6).scale(1, 1, 0.6).translate(x0 - width / 2 + (width * (i + 0.5)) / boards, y, 11.6), iron, south);
    }
    const ringAt = new THREE.Vector3(x0 - width / 2 + 34, FLOOR + 176 - 40, 10);
    fix(turned([[0, 0], [11, 0], [12, 2], [7, 4], [4, 7], [0, 8]], 20).rotateX(Math.PI / 2).translate(ringAt.x, ringAt.y + 13, ringAt.z), iron, south);
    fix(new THREE.TorusGeometry(12, 1.9, 8, 28).rotateX(0.16).translate(ringAt.x, ringAt.y, ringAt.z + 6), iron, south);
    // the stone it is hung in
    for (const s of [-1, 1]) {
      for (let y = FLOOR, i = 0; y < FLOOR + height - 152; y += 46.6, i++) block(i % 2 ? 58 : 40, 46.6, 24, x0 + s * (width / 2 + (i % 2 ? 29 : 20)), y + 23.3, 12, south);
    }
    voussoirs(arch, 5, 46, 24, 0, south, x0);
    block(width + 20, 7, 60, x0, FLOOR + 3, 30, south, (px) => 1 - 0.25 * Math.max(0, 1 - Math.abs(px - x0) / 80));

    // a shield over it, on two swords
    const shield = scans.model("shield", 1.3);
    const arms = new THREE.Group();
    arms.position.set(home.door.x, FLOOR + height + 236, G.frontZ);
    arms.rotation.y = Math.PI;
    if (shield) {
      shield.position.set(0, 6, 26);
      // painted once in the red that is kept for the canon: smoke has had it since
      shield.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const own = keep((m.material as THREE.MeshStandardMaterial).clone());
        own.color.set("#7f8468");
        m.material = own;
      });
      arms.add(shield);
    }
    for (const s of [-1, 1]) {
      const sword = scans.model("sword", 1.6);
      if (!sword) continue;
      const held = new THREE.Group();
      held.add(sword);
      // hung by the middle, points up
      sword.position.set(0, -158, 0);
      held.position.z = s > 0 ? 9 : 14;
      held.rotation.z = s * 0.74;
      arms.add(held);
    }
    scene.add(arms);
    /* The hoops cannot see the stone close in under the arms: that is their
       shadow, and it was a soft dark line. The candles below can, from so low
       that every grain of it had a bright side and a black one, and the line was
       hair. But things that hang on a wall for that long are taken down and put
       back, and the stone round them is rubbed smooth: so there, and nowhere
       else, there is next to no grain left for a candle to find. */
    const wall = shell.find((m) => Math.abs(m.position.z - G.frontZ) < 1)!;
    const rubbed = keep((wall.material as THREE.MeshStandardMaterial).clone());
    rubbed.normalScale.multiplyScalar(0.2);
    rubbed.transparent = true;
    rubbed.depthWrite = false;
    const grid = wall.geometry as THREE.PlaneGeometry;
    const { width: across, height: tall, widthSegments, heightSegments } = grid.parameters;
    /** how far a place on the wall is from the arms: the shield, a sword's grip on either side, and its guard */
    const from = (px: number, py: number) => {
      const near = (x1: number, y1: number, x2: number, y2: number, thick: number) => {
        const t = Math.min(1, Math.max(0, ((px - x1) * (x2 - x1) + (py - y1) * (y2 - y1)) / ((x2 - x1) ** 2 + (y2 - y1) ** 2)));
        return Math.hypot(px - x1 - t * (x2 - x1), py - y1 - t * (y2 - y1)) - thick;
      };
      const y = arms.position.y;
      return Math.min(near(0, y + 100, 0, y - 113, 47), near(54, y - 56, 148, y - 144, 7), near(43, y - 117, 118, y - 34, 4));
    };
    const patch = new THREE.PlaneGeometry(440, 420, 55, 52).translate(arms.position.x, arms.position.y - 50 - wall.position.y, 0);
    const [v, uv, dye] = [patch.getAttribute("position"), patch.getAttribute("uv"), new Float32Array(56 * 53 * 4)];
    const [its, uvs] = [grid.getAttribute("color"), grid.getAttribute("uv")];
    for (let i = 0; i < v.count; i++) {
      // the same stone, in the same place: whatever the wall has here, read off between its own four corners
      const [a, b] = [(v.getX(i) / across + 0.5) * widthSegments, (0.5 - v.getY(i) / tall) * heightSegments];
      const [c, d] = [Math.floor(a), Math.floor(b)];
      const read = (of: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, k: number) => {
        const at = (x: number, y: number) => of.getComponent(y * (widthSegments + 1) + x, k);
        return THREE.MathUtils.lerp(THREE.MathUtils.lerp(at(c, d), at(c + 1, d), a - c), THREE.MathUtils.lerp(at(c, d + 1), at(c + 1, d + 1), a - c), b - d);
      };
      uv.setXY(i, read(uvs, 0), read(uvs, 1));
      dye.set([read(its, 0), read(its, 1), read(its, 2), smooth(52, 20, from(Math.abs(v.getX(i) - arms.position.x), v.getY(i) + wall.position.y))], i * 4);
    }
    patch.setAttribute("color", new THREE.BufferAttribute(dye, 4));
    const worn = put(patch, rubbed, wall.position.x, wall.position.y, wall.position.z - 0.4);
    worn.rotation.copy(wall.rotation);
    worn.castShadow = false;
    scene.add(worn);

    /* Two candles on a bracket either side of the door. The hoops are over the
       middle of the room and there was nothing at this end: the wall was lit the
       same all over, from nowhere, and what stands against it stood in no light
       of its own. From here the light runs along the wall, which is what shows
       that it is rough, and out past the chair and the clock, which is what
       stands them clear of it. */
    for (const s of [-1, 1]) {
      const [x, y, out] = [s * 219, 58, 44];
      const bracket: THREE.BufferGeometry[] = [slab(13, 74, 4, { ease: 1.4 }).translate(x, y - 40, 2)];
      for (const dy of [-70, -10]) bracket.push(new THREE.SphereGeometry(3.2, 10, 6).scale(1, 1, 0.6).translate(x, y + dy, 4.4));
      const arm = [[-58, 4], [-66, 16], [-58, 34], [-34, 44], [-8, out]] as const;
      bracket.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(arm.map(([dy, z]) => new THREE.Vector3(x, y + dy, z))), 30, 2.6, 8));
      bracket.push(slab(44, 5, 7, { ease: 1.2 }).translate(x, y - 6, out));
      const tallow: THREE.BufferGeometry[] = [];
      const wicks: Wick[] = [];
      const at3 = new THREE.Vector3();
      for (const [e, long] of [[-1, 34], [1, 25]] as const) {
        const cx = x + e * 19;
        bracket.push(turned([[0, 0], [11, 1], [15, 5], [14, 7], [0, 4]], 22).translate(cx, y - 3, out));
        tallow.push(turned([[0, 0], [7, 0], [6.6, 3], [6.2, long - 2], [5.4, long], [2, long - 2.4], [0, long - 2.6]], 16).translate(cx, y + 1, out));
        tallow.push(rod(2, long * 0.6, 6, 0.6).translate(cx + 5.6 * e, y + 1 + long * 0.66, out + 1.6));
        fix(rod(0.6, 7, 5).translate(cx, y + 2 + long, out), wick, south);
        at3.set(cx, y + 2.5 + long, out).applyMatrix4(south);
        wicks.push({ x: at3.x, y: at3.y, z: at3.z, tall: 0.9 + r() * 0.3 });
      }
      for (const [pieces, material] of [[bracket, blacked], [tallow, wax]] as const) {
        const mesh = put(joined(pieces).applyMatrix4(south), material);
        // as the hoops are: a candle lights the floor under it, whatever it is standing in
        mesh.castShadow = false;
        scene.add(mesh);
      }
      alight(wicks, scene, 3.1, 14);
      const light = bareLamp({ colour: "#ffc27e", candela: 100_000, at: new THREE.Vector3(x, y + 48, out + 6).applyMatrix4(south), size: 12, map: 512, clear: 40, spread: 100 });
      // it is for this end of the room: the shelves have lamps of their own
      light.distance = 1100;
      scene.add(light);
    }

    // hangings, for the draught: wool, on an iron rod, gone brown with the smoke
    for (const [x, w, h, seed] of [[-690, 400, 560, 61], [660, 330, 520, 68]] as const) {
      const old = (ctx: CanvasRenderingContext2D, cw: number, ch: number) => {
        ctx.fillStyle = "rgba(112,90,62,0.16)";
        ctx.fillRect(0, 0, cw, ch);
        const dirt = ctx.createLinearGradient(0, 0, 0, ch);
        dirt.addColorStop(0, "rgba(24,16,10,0.35)");
        dirt.addColorStop(0.4, "rgba(24,16,10,0)");
        dirt.addColorStop(1, "rgba(24,16,10,0.25)");
        ctx.fillStyle = dirt;
        ctx.fillRect(0, 0, cw, ch);
      };
      const cloth = keep(finished(scans, "carpet", { colour: "#ffffff", pattern: patterned(w, h, (ctx, cw, ch) => {
        woven(ctx, cw, ch, seed);
        old(ctx, cw, ch);
      }), relief: 1.8, rough: 1.3, extra: { side: THREE.DoubleSide } }));
      const g = new THREE.PlaneGeometry(w, h, 60, 24);
      const v = g.getAttribute("position");
      const uv = g.getAttribute("uv");
      for (let i = 0; i < v.count; i++) {
        const [px, py] = [v.getX(i), v.getY(i)];
        const fall = 0.5 - py / h;
        uv.setXY(i, px / METRE, py / METRE);
        v.setZ(i, 12 + 5 * fall + Math.sin(px * 0.042 + fall * 1.7) * (3 + 6 * fall) + Math.sin(px * 0.11 + 2) * 1.4 * fall);
        v.setY(i, py - Math.sin(px * 0.02 + seed) * 3 * fall);
      }
      g.computeVertexNormals();
      const cy = 100;
      scene.add(put(g.translate(-x, cy, 0).applyMatrix4(south), cloth));
      fix(rod(4, w + 60, 12).rotateZ(Math.PI / 2).translate(-x, cy + h / 2 + 3, 13), iron, south);
      for (const s of [-1, 1]) {
        fix(turned([[0, 0], [5, 1], [8, 6], [5, 12], [2, 17], [0, 20]], 14).rotateZ(s * -Math.PI / 2).translate(-x + s * (w / 2 + 30), cy + h / 2 + 3, 13), iron, south);
        on(south, 8, 26, 16, -x + s * (w / 2 + 12), cy + h / 2, 7, iron);
      }
      for (let k = 0; k <= 12; k++) fix(new THREE.TorusGeometry(6, 2.4, 6, 14).rotateY(Math.PI / 2).translate(-x - w / 2 + 8 + ((w - 16) * k) / 12, cy + h / 2 + 2, 13), iron, south);
    }
  }

  /* ---------- the clock, telling the real time ----------
     It was scanned at 7:34. Each hand is hung from the middle of the dial and
     turned from where it was found. */
  const hands: { arm: THREE.Group; found: number; turns(now: Date): number }[] = [];
  const clockSpot = piece("clock");
  const clock = clockSpot ? scans.model("tall-clock", [1.12, 1.16, 1.12]) : null;
  if (clock && clockSpot) {
    movable(clockSpot, (thing) => void thing.add(clock));
    for (const [name, found, turns] of [
      ["HourHand", 226, (d: Date) => ((d.getHours() % 12) + d.getMinutes() / 60) / 12],
      ["MinuteHand", 205.2, (d: Date) => (d.getMinutes() + d.getSeconds() / 60) / 60],
    ] as const) {
      const hand = clock.children.find((c) => c.name.endsWith(name));
      if (!hand) continue;
      const arm = new THREE.Group();
      arm.position.set(0, 1.791, 0);
      clock.add(arm);
      hand.position.set(0, -1.791, 0);
      arm.add(hand);
      hands.push({ arm, found, turns });
    }
  }
  const tell = () => {
    const now = new Date();
    for (const { arm, found, turns } of hands) arm.rotation.z = THREE.MathUtils.degToRad(found - turns(now) * 360);
  };
  tell();

  for (const [material, pieces] of building) {
    scene.add(put(joined(pieces), material));
  }

  const corners = ([[-1, crown], [1, crown], [1, sill], [-1, sill]] as const).map(([s, y]) => new THREE.Vector3(win.x + s * (win.width / 2 - 66), y, G.backZ - THICK));
  const anchors: HomeAnchors = {
    fire: new THREE.Vector3(0, 30, 72).applyMatrix4(west),
    fireAcross: new THREE.Vector3(0, 0, -1),
    fireOut: new THREE.Vector3(1, 0, 0),
    fireTop: FLOOR + mouth.h,
    mug: new THREE.Vector3(0, -2000, 0),
    moon: moonFrom,
    moonAt,
    moonCone: [moon.angle, moon.angle * (1 - moon.penumbra)],
    window: corners,
  };
  const fierce = fireLight.intensity;
  return {
    shelved: true,
    anchors,
    glass,
    tick(t) {
      tell();
      if (still) return;
      // a fire never burns the same way twice: sums of unrelated sines
      const flicker = Math.sin(t * 9.1) * 0.5 + Math.sin(t * 13.7 + 1.3) * 0.3 + Math.sin(t * 4.3) * 0.2;
      fireLight.intensity = fierce * (0.86 + 0.14 * flicker);
      burning.glowing.emissiveIntensity = 1.1 + 0.25 * Math.sin(t * 2.3) + 0.15 * flicker;
      let nth = 0;
      for (const { mesh, rest, foot, each } of flames) {
        const at = mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
        for (let i = 0; i < foot.length; i++, nth++) {
          const [y0, k] = [foot[i]!, 1 + Math.sin(t * 10 + nth * 2.1) * 0.07 + Math.sin(t * 3.1 + nth) * 0.06];
          for (let v = i * each; v < (i + 1) * each; v++) at.setY(v, y0 + (rest[v * 3 + 1]! - y0) * k);
        }
        at.needsUpdate = true;
      }
      for (const { group, phase } of hanging) {
        group.rotation.x = Math.sin(t * 0.5 + phase) * 0.004;
        group.rotation.z = Math.cos(t * 0.41 + phase) * 0.004;
      }
    },
  };
}

/**
 * What is left of a winter's fires: grey dust, whiter where it burnt out
 * completely, with crumbs of charcoal in it. How much of it there is goes in the
 * alpha, and gives out a grain at a time towards the edge.
 */
function dust(): THREE.Texture {
  const [w, h] = [512, 336];
  const data = new Uint8Array(w * h * 4);
  const r = shuffled(0xa5e5);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i += 4) {
      const far = Math.hypot((x / w) * 2 - 1, (y / h) * 2 - 1) + (mottle(x, y, 3, 74) - 0.5) * 0.55;
      const [grain, clod] = [r(), mottle(x, y, 11, 9)];
      const there = smooth(0, 0.4, 1.5 * (1 - smooth(0.42, 0.9, far)) - 0.35 * grain - 0.55 * clod);
      const burnt = smooth(0.64, 0.74, mottle(x, y, 20, 15));
      const grey = (64 + 80 * (mottle(x, y, 9, 60) - 0.5) + 34 * (grain - 0.5) + 60 * (clod - 0.5)) * (1 - 0.65 * burnt);
      // by firelight anything not a little blue is the colour of sand
      data.set([grey * 0.96, grey, grey * 1.06, 255 * there], i);
    }
  }
  const texture = new THREE.DataTexture(data, w, h);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

/** Two pages of an old book: a column of black letter a side, a big initial, and a brown edge. */
function openPages(): THREE.Texture {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [1024, 704];
  const ctx = canvas.getContext("2d")!;
  const r = shuffled(0xb00c);
  const serif = getComputedStyle(document.documentElement).getPropertyValue("--serif").trim() || "Georgia, serif";
  ctx.fillStyle = "#c9b48a";
  ctx.fillRect(0, 0, 1024, 704);
  for (let i = 0; i < 130; i++) {
    ctx.fillStyle = `rgba(${r() < 0.5 ? "120,86,44" : "232,216,178"},${r() * 0.09})`;
    ctx.beginPath();
    ctx.ellipse(r() * 1024, r() * 704, 20 + r() * 120, 12 + r() * 60, r() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  const words = "of the and that in a to which was as for his with by from her they had not all upon this one light when came into were house stone river winter book read again who under name before".split(" ");
  for (const side of [0, 1]) {
    const x0 = side ? 572 : 84;
    const wide = 368;
    let y = 86;
    ctx.fillStyle = "#33261a";
    ctx.font = `600 19px ${serif}`;
    ctx.textAlign = "center";
    ctx.fillText(side ? "OF THE WINTER" : "THE SECOND BOOK", x0 + wide / 2, 58);
    ctx.textAlign = "left";
    ctx.font = `20px ${serif}`;
    for (let line = 0; y < 640; line++, y += 25) {
      const inset = side === 0 && line < 4 ? 92 : 0;
      let x = x0 + inset;
      // the end of a paragraph, now and then
      const end = r() < 0.1 ? x0 + wide * (0.3 + r() * 0.5) : x0 + wide;
      for (;;) {
        const word = words[Math.floor(r() * words.length)]!;
        const w = ctx.measureText(word).width;
        if (x + w > end) break;
        ctx.fillStyle = `rgba(44,32,22,${0.66 + r() * 0.3})`;
        ctx.fillText(word, x, y);
        x += w + 6.5;
      }
    }
    if (!side) {
      ctx.fillStyle = "#3b4f6a";
      ctx.fillRect(x0, 68, 80, 84);
      ctx.fillStyle = "#b58c3f";
      ctx.fillRect(x0 + 5, 73, 70, 74);
      ctx.fillStyle = "#2b3f35";
      ctx.font = `700 78px ${serif}`;
      ctx.fillText("W", x0 + 1, 138, 78);
    }
  }
  // the gutter, and thumbs at the edges
  const shade = ctx.createLinearGradient(0, 0, 1024, 0);
  for (const [at, dark] of [[0, 0.32], [0.05, 0.06], [0.42, 0], [0.5, 0.5], [0.58, 0], [0.95, 0.06], [1, 0.32]] as const) shade.addColorStop(at, `rgba(70,44,20,${dark})`);
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, 1024, 704);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** The world as it was known: brown seas, coasts gone over in ink, and a net of meridians. */
function oldWorld(): THREE.Texture {
  const canvas = document.createElement("canvas");
  const [w, h] = [1024, 512];
  [canvas.width, canvas.height] = [w, h];
  const ctx = canvas.getContext("2d")!;
  const r = shuffled(0x910be);
  ctx.fillStyle = "#8b8560";
  ctx.fillRect(0, 0, w, h);
  const at = (lon: number, lat: number) => [((lon + 180) / 360) * w, ((90 - lat) / 180) * h] as const;
  // rough coasts, longitude and latitude, by eye
  const lands: readonly (readonly [string, readonly number[]])[] = [
    ["#c9b27c", [-168, 66, -140, 70, -95, 72, -80, 64, -62, 58, -56, 50, -70, 42, -80, 28, -97, 26, -96, 18, -84, 10, -78, 8, -90, 14, -106, 22, -118, 34, -125, 48, -140, 60]],
    ["#b99b62", [-78, 10, -60, 10, -36, -6, -40, -22, -56, -36, -68, -54, -74, -46, -71, -20, -81, -5]],
    ["#c3a66a", [-16, 14, -6, 35, 11, 37, 32, 31, 43, 12, 51, 11, 40, -14, 32, -29, 19, -35, 12, -16, 9, 4, -8, 5]],
    ["#cdb884", [-9, 38, -2, 48, 8, 55, 12, 66, 28, 71, 60, 69, 100, 77, 140, 73, 178, 67, 158, 58, 140, 50, 128, 38, 120, 26, 106, 10, 98, 16, 88, 22, 78, 8, 68, 24, 56, 26, 45, 13, 35, 30, 27, 37, 14, 41, 2, 42]],
    ["#bd9f68", [114, -22, 130, -12, 142, -11, 153, -27, 146, -39, 130, -32, 115, -34]],
    ["#cfc09a", [-50, 60, -22, 70, -30, 82, -60, 82, -70, 77]],
  ];
  for (const [colour, coast] of lands) {
    ctx.beginPath();
    for (let i = 0; i < coast.length; i += 2) {
      const next = (i + 2) % coast.length;
      // a coast is crooked all the way along
      for (let k = 0; k < 6; k++) {
        const t = k / 6;
        const [x, y] = at(coast[i]! + (coast[next]! - coast[i]!) * t + (r() - 0.5) * 3.4, coast[i + 1]! + (coast[next + 1]! - coast[i + 1]!) * t + (r() - 0.5) * 3.4);
        if (i || k) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      }
    }
    ctx.closePath();
    ctx.fillStyle = colour;
    ctx.fill();
    ctx.strokeStyle = "rgba(52,32,16,0.35)";
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.strokeStyle = "#3d2814";
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }
  ctx.strokeStyle = "rgba(60,40,20,0.4)";
  ctx.lineWidth = 1;
  for (let x = 0; x < w; x += w / 24) ctx.strokeRect(x, -1, 0.01, h + 2);
  for (let y = 0; y < h; y += h / 12) ctx.strokeRect(-1, y, w + 2, 0.01);
  for (let i = 0; i < 160; i++) {
    ctx.fillStyle = `rgba(${r() < 0.7 ? "62,38,16" : "226,204,156"},${r() * 0.1})`;
    ctx.beginPath();
    ctx.ellipse(r() * w, r() * h, 8 + r() * 60, 5 + r() * 30, r() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

/**
 * The carpet: a medallion with a pendant at each end, corners cut from the same
 * drawing, a close field of rosettes in a diamond trellis, and three borders.
 *
 * It is drawn as the weavers drew it, a quarter at a time and turned over, so
 * the halves answer each other. What is not the same twice is the dye: wool was
 * dyed by the armful and every armful came out a little different, and that is
 * the bands of colour running across it.
 */
function knotted(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const r = shuffled(0x5ca1e);
  const ink = "#17120e";
  const ivory = "#a39470";
  const ochre = "#8f6a34";
  const rust = "#4f3024";
  const field = "#1f2f2b";
  const teal = "#4d6a60";
  const [hw, hh] = [w / 2, h / 2];
  const oval = (x: number, y: number, a: number, b: number, turn: number, colour: string) => {
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.ellipse(x, y, a, b, turn, 0, Math.PI * 2);
    ctx.fill();
  };
  const rosette = (x: number, y: number, size: number, petals: number, outer: string, inner: string) => {
    for (let i = 0; i < petals; i++) {
      const a = (i / petals) * Math.PI * 2;
      oval(x + Math.cos(a) * size * 0.62, y + Math.sin(a) * size * 0.62, size * 0.42, size * 0.27, a, ink);
      oval(x + Math.cos(a) * size * 0.62, y + Math.sin(a) * size * 0.62, size * 0.34, size * 0.2, a, outer);
    }
    oval(x, y, size * 0.42, size * 0.42, 0, ink);
    oval(x, y, size * 0.34, size * 0.34, 0, inner);
    oval(x, y, size * 0.14, size * 0.14, 0, ink);
  };
  /** the flower cut in half that every carpet has: three rows of petals fanned out of a cup */
  const palmette = (x: number, y: number, size: number, turn: number, a: string, b: string) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(turn);
    for (const [reach, n, colour] of [[1, 7, a], [0.7, 5, b], [0.42, 3, ivory]] as const) {
      for (let i = 0; i < n; i++) {
        const t = ((i + 0.5) / n - 0.5) * 2.7;
        oval(Math.sin(t) * size * reach * 0.58, -Math.cos(t) * size * reach * 0.62, size * 0.19, size * reach * 0.42, t, ink);
        oval(Math.sin(t) * size * reach * 0.58, -Math.cos(t) * size * reach * 0.62, size * 0.13, size * reach * 0.36, t, colour);
      }
    }
    oval(0, size * 0.12, size * 0.26, size * 0.18, 0, ink);
    oval(0, size * 0.1, size * 0.18, size * 0.11, 0, ochre);
    ctx.restore();
  };
  const leaf = (x: number, y: number, long: number, turn: number, colour: string) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(turn);
    for (const [grow, c] of [[2.4, ink], [0, colour]] as const) {
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.moveTo(-long / 2 - grow, 0);
      ctx.quadraticCurveTo(0, -long * 0.42 - grow, long / 2 + grow, 0);
      ctx.quadraticCurveTo(0, -long * 0.12 + grow, -long / 2 - grow, 0);
      ctx.fill();
    }
    ctx.restore();
  };
  const trellis = (cw: number, ch: number, x0: number, y0: number, x1: number, y1: number, on: string) => {
    ctx.lineWidth = 1.5;
    for (let j = Math.floor(y0 / ch); j <= y1 / ch + 1; j++) for (let i = Math.floor(x0 / cw); i <= x1 / cw + 1; i++) {
      const [x, y] = [(i + (j % 2 ? 0.5 : 0)) * cw, j * ch * 0.5];
      if (y > y1 + ch) continue;
      ctx.strokeStyle = on;
      ctx.beginPath();
      ctx.moveTo(x, y - ch * 0.5);
      ctx.quadraticCurveTo(x + cw * 0.12, y - ch * 0.12, x + cw * 0.5, y);
      ctx.quadraticCurveTo(x + cw * 0.12, y + ch * 0.12, x, y + ch * 0.5);
      ctx.stroke();
      if (j % 2) rosette(x, y, cw * 0.17, 8, (i + j) % 3 ? ivory : ochre, rust);
      else {
        palmette(x, y - ch * 0.02, cw * 0.17, (i + j / 2) % 2 ? 0 : Math.PI, rust, ochre);
        for (const s of [-1, 1]) leaf(x + s * cw * 0.27, y, cw * 0.26, s * 1.1, s > 0 ? teal : ochre);
      }
    }
  };
  /** the medallion's edge, between two curves of it: scallops, pointed where they meet */
  const lobed = (rx: number, ry: number, lobes: number, deep: number) => {
    ctx.beginPath();
    for (let i = 0; i <= 480; i++) {
      const a = (i / 480) * Math.PI * 2;
      const k = 1 - deep + deep * Math.abs(Math.sin((a * lobes) / 2)) ** 0.7;
      const [x, y] = [Math.sin(a) * rx * k, Math.cos(a) * ry * k];
      if (i) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    }
    ctx.closePath();
  };
  const nested = (rx: number, ry: number, lobes: number, bands: readonly (readonly [number, string])[]) => {
    for (const [inset, colour] of bands) {
      lobed(rx - inset, ry - inset, lobes, 0.11);
      ctx.fillStyle = colour;
      ctx.fill();
    }
  };

  ctx.fillStyle = "#2a2019";
  ctx.fillRect(0, 0, w, h);
  const border = 150;
  for (const [sx, sy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]] as const) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(sx > 0 ? hw : 0, sy > 0 ? hh : 0, hw, hh);
    ctx.clip();
    ctx.translate(hw, hh);
    ctx.scale(sx, sy);
    const [fx, fy] = [hw - border, hh - border];
    // the field
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, fx, fy);
    ctx.clip();
    ctx.fillStyle = field;
    ctx.fillRect(0, 0, fx, fy);
    trellis(68, 84, 0, 0, fx, fy, "#5d6a50");
    // the corners: the medallion again, a quarter of it in each
    ctx.save();
    ctx.translate(fx, fy);
    nested(300, 360, 16, [[0, ink], [3, ivory], [6, ink], [8, rust]]);
    lobed(286, 346, 16, 0.11);
    ctx.clip();
    for (const [a, d, k] of [[0.12, 236, 25], [0.42, 238, 28], [0.79, 240, 30], [1.15, 236, 28], [1.45, 232, 25], [0.26, 176, 22], [0.62, 172, 24], [0.98, 172, 24], [1.32, 176, 22], [0.3, 112, 20], [0.79, 110, 22], [1.27, 112, 20], [0.79, 48, 22]] as const) palmette(-Math.sin(a) * d, -Math.cos(a) * d * 1.16, k, -a, teal, ochre);
    for (let i = 0; i < 22; i++) leaf(-Math.sin(0.05 + i * 0.07) * (i % 2 ? 206 : 142), -Math.cos(0.05 + i * 0.07) * (i % 2 ? 240 : 166), 24, i * 0.9, i % 3 ? teal : ivory);
    ctx.restore();
    // a pendant above the medallion, and the medallion
    ctx.save();
    ctx.translate(0, 372);
    nested(62, 84, 8, [[0, ink], [3, ivory], [6, ink], [8, rust]]);
    palmette(0, 20, 26, Math.PI, teal, ochre);
    palmette(0, -34, 20, 0, ochre, teal);
    ctx.restore();
    nested(262, 318, 16, [[0, ink], [3, ivory], [6, ink], [9, rust]]);
    ctx.save();
    lobed(246, 302, 16, 0.11);
    ctx.clip();
    for (let i = 0; i <= 8; i++) {
      const a = (i / 8) * (Math.PI / 2);
      palmette(Math.sin(a) * 212, Math.cos(a) * 260, 24, Math.PI - a, i % 2 ? ochre : teal, i % 2 ? teal : ochre);
      const b = a + Math.PI / 32;
      leaf(Math.sin(b) * 216, Math.cos(b) * 264, 24, -b + 0.9, ivory);
      rosette(Math.sin(b) * 182, Math.cos(b) * 224, 11, 6, ivory, ochre);
      leaf(Math.sin(a) * 178, Math.cos(a) * 219, 22, -a - 0.7, teal);
    }
    ctx.restore();
    nested(158, 196, 12, [[0, ink], [4, ochre], [9, ink], [12, field]]);
    for (let i = 0; i <= 6; i++) {
      const a = (i / 6) * (Math.PI / 2);
      palmette(Math.sin(a) * 120, Math.cos(a) * 150, 20, Math.PI - a, i % 2 ? ochre : "#6b4232", i % 2 ? teal : ochre);
      leaf(Math.sin(a + 0.13) * 92, Math.cos(a + 0.13) * 114, 20, -a, i % 2 ? ivory : teal);
    }
    nested(66, 82, 8, [[0, ink], [3, ivory], [7, rust]]);
    rosette(0, 0, 44, 12, ivory, ochre);
    ctx.restore();

    // three borders: a running guard, the great one, and a guard again
    const bands: readonly (readonly [number, number, string])[] = [[0, 6, ink], [6, 22, ochre], [28, 4, ink], [32, 82, rust], [114, 4, ink], [118, 24, teal], [142, 8, ink]];
    for (const [at, thick, colour] of bands) {
      ctx.fillStyle = colour;
      ctx.beginPath();
      ctx.rect(0, 0, fx + at + thick, fy + at + thick);
      ctx.rect(0, 0, fx + at, fy + at);
      ctx.fill("evenodd");
    }
    const along = (at: number, pitch: number, draw: (x: number, y: number, turn: number, i: number) => void) => {
      const [ex, ey] = [fx + at, fy + at];
      const [nx, ny] = [Math.round(ex / pitch), Math.round(ey / pitch)];
      for (let i = 0; i < nx; i++) draw((ex * i) / nx, ey, 0, i);
      for (let i = 0; i < ny; i++) draw(ex, (ey * i) / ny, -Math.PI / 2, i);
      draw(ex, ey, -Math.PI / 4, 0);
    };
    along(17, 21, (x, y, _t, i) => rosette(x, y, 8, 5, i % 2 ? rust : field, ivory));
    along(130, 23, (x, y, _t, i) => rosette(x, y, 9, 5, i % 2 ? ivory : rust, ink));
    along(73, 34, (x, y, turn, i) => {
      if (i % 2) {
        rosette(x, y, 15, 8, i % 4 === 1 ? ivory : ochre, field);
        return;
      }
      palmette(x, y, 25, turn + (i % 4 ? Math.PI : 0), field, i % 4 ? ochre : teal);
      const [dx, dy] = [Math.cos(turn), Math.sin(turn)];
      for (const s of [-1, 1]) leaf(x + dx * s * 25 - dy * 27 * s, y + dy * s * 25 + dx * 27 * s, 24, turn + s * 0.5, ivory);
    });
    ctx.restore();
  }
  // the armfuls of wool
  for (let y = 0; y < h; ) {
    const band = 8 + r() * r() * 90;
    ctx.fillStyle = `rgba(${r() < 0.5 ? "10,8,6" : "168,146,104"},${r() * 0.13})`;
    ctx.fillRect(0, y, w, band);
    y += band;
  }
}

/**
 * A verdure: the tapestry you hung in a stone room because it was cold. Trees
 * with every leaf drawn, a ground of small flowers as thick as they would go,
 * and a border of fruit. The dyes that made green have gone, as they all have,
 * and left it blue and brown.
 */
function woven(ctx: CanvasRenderingContext2D, w: number, h: number, seed: number): void {
  const r = shuffled(seed);
  const any = <T,>(of: readonly T[]) => of[Math.floor(r() * of.length)]!;
  ctx.fillStyle = "#1f2a28";
  ctx.fillRect(0, 0, w, h);
  const edge = w * 0.115;
  // a pale sky between the trees, and hills under it
  const sky = ctx.createLinearGradient(0, 0, 0, h * 0.6);
  sky.addColorStop(0, "#5d6457");
  sky.addColorStop(1, "#8a8262");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h * 0.56);
  for (let k = 0; k < 4; k++) {
    ctx.fillStyle = ["#5f6a58", "#4a5a4e", "#3a4a40", "#28352e"][k]!;
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let x = 0; x <= w; x += 8) ctx.lineTo(x, h * (0.36 + k * 0.07) + Math.sin(x * (0.006 + k * 0.003) + seed + k * 2) * h * 0.035);
    ctx.lineTo(w, h);
    ctx.fill();
  }
  const leaf = (x: number, y: number, size: number, turn: number, colour: string) => {
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.ellipse(x, y, size, size * 0.42, turn, 0, Math.PI * 2);
    ctx.fill();
  };
  // a keep on the hill, a long way off
  const kx = w * (0.44 + r() * 0.16);
  for (const [dx, tw, th] of [[-60, 34, 100], [0, 64, 74], [58, 38, 128]] as const) {
    ctx.fillStyle = "#9a8c66";
    ctx.fillRect(kx + dx - tw / 2, h * 0.4 - th, tw, th + 30);
    ctx.fillStyle = "#5b5139";
    ctx.fillRect(kx + dx + tw * 0.14, h * 0.4 - th, tw * 0.36, th + 30);
    for (let i = 0; i < 4; i++) ctx.fillRect(kx + dx - tw / 2 + (i * tw) / 4, h * 0.4 - th - 9, tw / 7, 10);
    ctx.fillRect(kx + dx - 4, h * 0.4 - th * 0.6, 7, 17);
  }
  // the ground: flowers, each its own small plant
  for (let i = 0; i < 520; i++) {
    const y = h * (0.6 + 0.4 * ((i + r()) / 520));
    const x = r() * w;
    const size = 5 + ((y / h - 0.6) / 0.4) * 9;
    ctx.strokeStyle = "#55664c";
    ctx.lineWidth = 2;
    for (let k = -2; k <= 2; k++) {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + k * size * 0.5, y - size * 1.6, x + k * size * 0.95, y - size * (2.6 - Math.abs(k) * 0.4));
      ctx.stroke();
      leaf(x + k * size * 0.5, y - size * 0.9, size * 0.7, k * 0.5 - 1.4, any(["#6a7a58", "#4c6156", "#7c7a50"]));
    }
    const petal = any(["#b9a77c", "#8d5a40", "#a5803f", "#7f9390", "#c3b48c"]);
    for (let k = -2; k <= 2; k += r() < 0.5 ? 1 : 2) for (let q = 0; q < 5; q++) leaf(x + k * size * 0.95 + Math.cos(q * 1.256) * size * 0.36, y - size * (2.6 - Math.abs(k) * 0.4) + Math.sin(q * 1.256) * size * 0.36, size * 0.3, q * 1.256, petal);
  }
  // the trees: boughs first, then all their leaves, darkest at the back
  const trees = seed % 2 ? [[0.27, 0.93, 1.05], [0.8, 0.84, 0.86]] : [[0.7, 0.93, 1.04], [0.16, 0.8, 0.7]];
  for (const [tx, ty, big] of trees as [number, number, number][]) {
    const ends: [number, number][] = [];
    const bough = (x: number, y: number, a: number, long: number, thick: number) => {
      const [nx, ny] = [x + Math.sin(a) * long, y - Math.cos(a) * long];
      for (const [c, k, o] of [["#1c1510", 1, 0], ["#6b5236", 0.7, -0.1], ["#947650", 0.22, -0.26]] as const) {
        ctx.strokeStyle = c;
        ctx.lineCap = "round";
        ctx.lineWidth = thick * k;
        ctx.beginPath();
        ctx.moveTo(x + thick * o, y);
        ctx.quadraticCurveTo(x + (nx - x) * 0.3 + Math.cos(a) * long * 0.12 + thick * o, y + (ny - y) * 0.5, nx + thick * o, ny);
        ctx.stroke();
      }
      if (thick < 9) {
        ends.push([nx, ny]);
        return;
      }
      for (const s of [-1, 1]) bough(nx, ny, a * 0.7 + s * (0.34 + r() * 0.4), long * (0.62 + r() * 0.2), thick * 0.62);
      if (r() < 0.6) bough(nx, ny, a * 0.5, long * 0.7, thick * 0.6);
    };
    bough(tx * w, ty * h, (0.5 - tx) * 0.16, h * 0.27 * big, w * 0.055 * big);
    for (const [tones, n, spread, up] of [[["#16211e", "#1f2c26"], 90, 84, 10], [["#3c5147", "#4b5a40", "#35483f"], 90, 76, 0], [["#76805a", "#8c8a5c", "#5f7462", "#9a8f62"], 34, 66, -14]] as const) {
      for (const [x, y] of ends) for (let i = 0; i < n; i++) {
        const [a, d] = [r() * Math.PI * 2, Math.sqrt(r()) * spread * big];
        leaf(x + Math.cos(a) * d * 1.15, y + Math.sin(a) * d * 0.8 + up, 6 + r() * 5, a + r(), any(tones));
      }
    }
  }
  // the border, over everything: leaves and fruit tied in bunches between two guards
  const band = (inset: number, colour: string) => {
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.rect(inset, inset, w - inset * 2, h - inset * 2);
    ctx.rect(edge, edge, w - edge * 2, h - edge * 2);
    ctx.fill("evenodd");
  };
  band(0, "#241c15");
  band(10, "#8a6f3e");
  band(17, "#2b2219");
  ctx.strokeStyle = "#8a6f3e";
  ctx.lineWidth = 7;
  ctx.strokeRect(edge - 5, edge - 5, w - edge * 2 + 10, h - edge * 2 + 10);
  const mid = edge / 2 + 4;
  const run = 2 * (w + h) - 8 * mid;
  for (let i = 0; i < Math.round(run / 62); i++) {
    let t = (i / Math.round(run / 62)) * run;
    let [x, y] = [mid, mid];
    for (const [dx, dy, long] of [[1, 0, w - mid * 2], [0, 1, h - mid * 2], [-1, 0, w - mid * 2], [0, -1, h - mid * 2]] as const) {
      const go = Math.min(t, long);
      [x, y] = [x + dx * go, y + dy * go];
      t -= go;
      if (t <= 0) break;
    }
    for (let k = 0; k < 9; k++) leaf(x + (r() - 0.5) * 46, y + (r() - 0.5) * 46, 14, r() * 6, any(["#54644e", "#6f7350", "#3c4f46"]));
    const fruit = any(["#a27a3c", "#7c4a33", "#b19c6a"]);
    for (const [dx, dy] of i % 3 ? [[0, 0]] : [[-9, 5], [9, 5], [0, -8]]) {
      ctx.fillStyle = "#17110c";
      ctx.beginPath();
      ctx.arc(x + dx!, y + dy!, i % 3 ? 15 : 11, 0, 7);
      ctx.fill();
      ctx.fillStyle = fruit;
      ctx.beginPath();
      ctx.arc(x + dx!, y + dy!, i % 3 ? 12.5 : 8.8, 0, 7);
      ctx.fill();
      ctx.fillStyle = "rgba(226,206,156,0.45)";
      ctx.beginPath();
      ctx.arc(x + dx! - 4, y + dy! - 4, 3.4, 0, 7);
      ctx.fill();
    }
  }
  // it is woven sideways, in short passes, and each pass faded by itself
  for (let i = 0; i < 1500; i++) {
    ctx.fillStyle = `rgba(${r() < 0.5 ? "20,15,10" : "176,156,116"},${r() * 0.13})`;
    ctx.fillRect(r() * w, r() * h, 12 + r() * 120, 1.5 + r() * 2);
  }
}
