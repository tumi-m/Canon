import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { finished, put, turned } from "./joinery";
import { METRE, type Scans } from "./scans";

/**
 * A chesterfield, upholstered rather than bought.
 *
 * You come into the room behind it, and the one that was scanned had only ever
 * been photographed from in front: its back was a tube. This one is made the
 * way they are made. One long stuffed roll goes along an arm, round the back
 * and out along the other arm; the leather is pulled down on it in diamonds by
 * a button at every crossing; and the outside, which has no buttons, is flat
 * panels, welted where they meet and held at their edges by brass nails.
 *
 * It is swept along one line on the plan. `along` is how far down that line,
 * and `round` how far over the roll: from the seat up the inside, over the
 * top, and down the outside to the rail.
 */

type Keep = <T extends { dispose(): void }>(thing: T) => T;

/** Its height at the roll, and how high you sit. */
export const SOFA = { top: 142, seat: 84 } as const;

const lumps = (x: number, y: number) =>
  (Math.sin(x * 1.7 + Math.sin(y * 2.3) * 1.4) + Math.sin(y * 2.1 + x * 0.7 + 1.7) + Math.sin(x * 2.9 - y * 1.8 + 4.1)) / 3;
const smooth = THREE.MathUtils.smoothstep;

/** Corners that were split for their uvs are lit as the one corner they are. */
function sewn(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  geometry.computeVertexNormals();
  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal") as THREE.BufferAttribute;
  const sums = new Map<string, THREE.Vector3>();
  const at = (i: number) => `${Math.round(position.getX(i) * 8)},${Math.round(position.getY(i) * 8)},${Math.round(position.getZ(i) * 8)}`;
  const n = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    n.fromBufferAttribute(normal, i);
    const sum = sums.get(at(i));
    if (sum) sum.add(n);
    else sums.set(at(i), n.clone());
  }
  for (let i = 0; i < position.count; i++) {
    n.copy(sums.get(at(i))!).normalize();
    normal.setXYZ(i, n.x, n.y, n.z);
  }
  return geometry;
}

/** Every piece of leather says how dark it is: in a fold, or rubbed pale by a hand. */
function toned(geometry: THREE.BufferGeometry, tone: (x: number, y: number, z: number, i: number) => number): THREE.BufferGeometry {
  const position = geometry.getAttribute("position");
  const colour = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const v = tone(position.getX(i), position.getY(i), position.getZ(i), i);
    // where it has worn it has gone tan, not pink
    colour.set([v, v * (v > 1 ? 1 + (v - 1) * 0.5 : 1), v * (v > 1 ? 1 + (v - 1) * 0.3 : 1)], i * 3);
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colour, 3));
  return geometry;
}

/** A line of welt: leather sewn round a cord. */
function welt(points: THREE.Vector3[], closed: boolean, radius = 1.5): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points, closed, "centripetal");
  const long = Math.max(24, Math.round(curve.getLength() / 5));
  const tube = new THREE.TubeGeometry(curve, long, radius, 7, closed);
  const uv = tube.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * curve.getLength()) / METRE, uv.getY(i) * 0.05);
  return toned(tube, (x, y, z) => 0.92 + 0.3 * lumps(x * 0.09 + z * 0.09, y * 0.1));
}

/** A seat cushion: boxed, crowned, and sat in for thirty years. */
function squab(w: number, h: number, d: number, sat: number): THREE.BufferGeometry {
  const geometry = new THREE.BoxGeometry(w, h, d, 30, 8, 30);
  const position = geometry.getAttribute("position") as THREE.BufferAttribute;
  const uv = geometry.getAttribute("uv") as THREE.BufferAttribute;
  const normal = geometry.getAttribute("normal");
  const r = 7;
  const inner = new THREE.Vector3(w / 2 - r, h / 2 - r, d / 2 - r);
  const p = new THREE.Vector3();
  const core = new THREE.Vector3();
  const dents: number[] = [];
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i);
    core.copy(p).clamp(inner.clone().negate(), inner);
    p.sub(core).setLength(Math.min(r, p.length() || 1)).add(core);
    const [x, z] = [(p.x / w) * 2, (p.z / d) * 2];
    const crown = Math.max(0, 1 - x * x) ** 0.7 * Math.max(0, 1 - z * z) ** 0.7;
    const dent = Math.exp(-(((x - sat * 0.2) / 0.5) ** 2) - ((z + 0.05) / 0.5) ** 2);
    // creases run out from where people sit, toward the front corners
    const crease = lumps(x * 5 + sat * 9 + z * 2, z * 9 + sat) * (0.3 + dent);
    if (p.y > 0) p.y += crown * 9 - dent * 6.5 + crease * 1.1 * crown;
    // and the boxing bellies out under the weight
    const belly = (1 - (core.y / inner.y) ** 2) * 2.4;
    if (Math.abs(normal.getZ(i)) > 0.5) p.z += Math.sign(p.z) * belly * (1 + 0.5 * lumps(x * 6, sat));
    if (Math.abs(normal.getX(i)) > 0.5) p.x += Math.sign(p.x) * belly * 0.4;
    position.setXYZ(i, p.x, p.y, p.z);
    dents.push(crease * 0.16 + dent * 0.22);
    if (Math.abs(normal.getY(i)) > 0.5) uv.setXY(i, (p.x + sat * 70) / METRE, p.z / METRE);
    else uv.setXY(i, (p.x + p.z + sat * 40) / METRE, p.y / METRE);
  }
  sewn(geometry);
  return toned(geometry, (x, y, z, i) => 0.9 + dents[i]! - 0.42 * smooth(-y, 2, h / 2) - 0.3 * smooth(Math.abs(x), w / 2 - 5, w / 2));
}

export function buildChesterfield(scans: Scans, keep: Keep, width: number, depth: number, wool: THREE.Material): THREE.Group {
  const group = new THREE.Group();
  const leather = keep(finished(scans, "leather", { colour: "#4d2517", relief: 1.5, rough: 0.74, extra: { vertexColors: true } }));
  const studs = keep(new THREE.MeshStandardMaterial({ color: "#a97c3c", roughness: 0.38, metalness: 1 }));
  const feet = keep(finished(scans, "walnut", { colour: "#2e1c12", rough: 0.6 }));

  /* ---------- the line it is swept along ---------- */
  const RADIUS = 46;
  const X = width / 2 - 32;
  const front = depth / 2 - 26;
  const rear = -depth / 2 + 34;
  const straight = front - rear - RADIUS;
  const turn = (RADIUS * Math.PI) / 2;
  const across = 2 * (X - RADIUS);
  const LENGTH = 2 * (straight + turn) + across;
  /** a point on the line and which way is out from it */
  const line = (along: number): { x: number; z: number; nx: number; nz: number } => {
    let s = along;
    if (s <= straight) return { x: X, z: front - s, nx: 1, nz: 0 };
    s -= straight;
    if (s <= turn) {
      const a = s / RADIUS;
      return { x: X - RADIUS + Math.cos(a) * RADIUS, z: rear + RADIUS - Math.sin(a) * RADIUS, nx: Math.cos(a), nz: -Math.sin(a) };
    }
    s -= turn;
    if (s <= across) return { x: X - RADIUS - s, z: rear, nx: 0, nz: -1 };
    const mirrored = line(LENGTH - along);
    return { ...mirrored, x: -mirrored.x, nx: -mirrored.nx };
  };

  /* ---------- its section ----------
     Out from the line, and up from the floor. */
  const section = new THREE.SplineCurve(
    ([[-15, 50], [-17, 74], [-18, 94], [-19, 106], [-19.5, 118], [-14, 131], [-3, 139.5], [9, 141], [21, 136], [28, 125], [27.5, 113], [20, 104.5], [12, 101], [11.5, 92], [12.5, 74], [12.5, 50], [11.5, 24]] as const).map(([n, y]) => new THREE.Vector2(n, y)),
  );
  const ROUND = section.getLength();
  // where on the way round the buttons stop: under the roll, where the pleats are tacked down
  const ROLL_ENDS = 0.655;
  const PITCH = { along: LENGTH / 25, round: (ROUND * ROLL_ENDS) / 6.6 };

  /** How far the stuffing stands out here, and how deep in a fold it is (0 to 1). */
  const stuffing = (along: number, t: number): { out: number; fold: number } => {
    const over = 1 - smooth(t, ROLL_ENDS - 0.1, ROLL_ENDS);
    const ends = smooth(Math.min(along, LENGTH - along), 2, 22);
    const [a, b] = [along / PITCH.along, (t * ROUND) / PITCH.round + 0.35];
    const [p, q] = [(a + b) / 2, (a - b) / 2];
    const ridge = Math.abs(Math.sin(p * Math.PI) * Math.sin(q * Math.PI));
    const puff = ridge ** 0.42;
    const near = Math.hypot(p - Math.round(p), q - Math.round(q));
    const button = Math.exp(-((near / 0.1) ** 2));
    // under the roll there are no buttons: only the pleats running down from the last row
    const pleat = 1 - Math.abs(Math.sin(a * Math.PI)) ** 0.5;
    const pleats = smooth(t, ROLL_ENDS - 0.17, ROLL_ENDS - 0.06) * (1 - smooth(t, ROLL_ENDS - 0.03, ROLL_ENDS + 0.01));
    const uneven = 1 + 0.16 * lumps(along * 0.035, t * 9);
    return {
      out: ends * (over * (puff * 7.4 * uneven - 4.6 - button * 3.2) - pleats * pleat * 2.6),
      fold: ends * Math.min(1, over * ((1 - puff) * 1.15 + button * 0.6) + pleats * pleat * 0.8),
    };
  };
  const spot = new THREE.Vector2();
  const lean = new THREE.Vector2();
  /** Somewhere on the leather, or `lift` off it. */
  const on = (along: number, t: number, lift: number, out: THREE.Vector3, stuffed = true): THREE.Vector3 => {
    section.getPointAt(Math.min(1, Math.max(0, t)), spot);
    section.getTangentAt(Math.min(1, Math.max(0, t)), lean);
    const l = line(Math.min(LENGTH, Math.max(0, along)));
    const flat = smooth(t, ROLL_ENDS + 0.02, ROLL_ENDS + 0.12);
    // the outside is stretched over a frame, and pulls where it is tacked
    const pull = flat * (1.1 * lumps(along * 0.021, t * 5) + 0.55 * Math.sin(along * 0.42 + lumps(along * 0.05, 1) * 2) * (Math.exp(-(t - ROLL_ENDS - 0.03) * 22) + Math.exp(-(1 - t) * 18)));
    const push = lift + (stuffed ? stuffing(along, t).out + pull : 0) + 0.5 * lumps(along * 0.08, t * 21) * (1 - flat);
    const n = spot.x - lean.y * push;
    const y = spot.y + lean.x * push;
    return out.set(l.x + l.nx * n, y, l.z + l.nz * n);
  };
  /** a piece of cloth or leather laid over the roll, from here to there */
  const skin = (from: number, to: number, t0: number, t1: number, cols: number, rows: number, lift: number | ((u: number, v: number) => number), stuffed = true) => {
    const plane = new THREE.PlaneGeometry(1, 1, cols, rows);
    const position = plane.getAttribute("position") as THREE.BufferAttribute;
    const uv = plane.getAttribute("uv") as THREE.BufferAttribute;
    const p = new THREE.Vector3();
    const where: [number, number][] = [];
    for (let i = 0; i < position.count; i++) {
      const [u, v] = [uv.getX(i), uv.getY(i)];
      const [along, t] = [from + (to - from) * u, t0 + (t1 - t0) * v];
      on(along, t, typeof lift === "number" ? lift : lift(u, v), p, stuffed);
      position.setXYZ(i, p.x, p.y, p.z);
      uv.setXY(i, along / METRE, (t * ROUND) / METRE);
      where.push([along, t]);
    }
    // the plane faces the stuffing: turn it to face the room
    const index = plane.getIndex()!;
    for (let i = 0; i < index.count; i += 3) {
      const swap = index.getX(i);
      index.setX(i, index.getX(i + 1));
      index.setX(i + 1, swap);
    }
    return { geometry: plane, where };
  };

  const hide: THREE.BufferGeometry[] = [];
  const body = skin(0, LENGTH, 0, 1, 300, 84, 0);
  sewn(body.geometry);
  hide.push(
    toned(body.geometry, (_x, y, _z, i) => {
      const [along, t] = body.where[i]!;
      const { fold } = stuffing(along, t);
      // hands and heads have been along the top; feet and the hoover along the bottom
      const rubbed = Math.exp(-(((t - 0.42) / 0.13) ** 2)) * (0.32 + 0.3 * lumps(along * 0.02, t * 4)) * (1 - fold);
      const scuffed = smooth(-y, -40, -24) * 0.25 * lumps(along * 0.11, y * 0.2);
      return (1 + rubbed + scuffed + 0.07 * lumps(along * 0.03, t * 7)) * (1 - 0.66 * fold) * (0.72 + 0.28 * smooth(y, 22, 62)) * (1 - 0.35 * Math.exp(-(((t - ROLL_ENDS - 0.015) / 0.03) ** 2)));
    }),
  );

  /* ---------- the welts, and the nails ---------- */
  const nails: THREE.BufferGeometry[] = [];
  const nail = new THREE.SphereGeometry(2.1, 9, 5, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.6, 1).rotateX(Math.PI / 2);
  const outward = new THREE.Quaternion();
  const hammer = (at: THREE.Vector3, facing: THREE.Vector3) => {
    outward.setFromUnitVectors(new THREE.Vector3(0, 0, 1), facing);
    nails.push(nail.clone().applyQuaternion(outward).translate(at.x, at.y, at.z));
  };
  const seam = (t: number, lift: number) => Array.from({ length: 90 }, (_, i) => on((LENGTH * i) / 89, t, lift, new THREE.Vector3()));
  hide.push(welt(seam(ROLL_ENDS + 0.012, 0.6), false, 1.7), welt(seam(0.992, 0.4), false, 1.6));
  // the outside is five panels: an arm, a corner, the back in two, a corner, an arm
  const joins = [straight - 4, LENGTH / 2, LENGTH - straight + 4];
  for (const along of joins) hide.push(welt(Array.from({ length: 12 }, (_, i) => on(along, ROLL_ENDS + 0.02 + (0.97 - ROLL_ENDS) * (i / 11), 0.5, new THREE.Vector3())), false, 1.5));
  const p = new THREE.Vector3();
  const q = new THREE.Vector3();
  const rows = Math.floor(LENGTH / 9.4);
  for (let i = 1; i < rows; i++) {
    const along = (LENGTH * i) / rows + lumps(i, 3) * 0.5;
    const l = line(along);
    q.set(l.nx, 0, l.nz);
    hammer(on(along, 0.972, 0.2, p), q.clone());
    if (joins.some((j) => Math.abs(j - along) < 5)) continue;
    hammer(on(along, ROLL_ENDS + 0.034, 0.2, p), q.clone());
  }
  // the buttons themselves, each at the bottom of its pit
  for (let row = 0; row < 9; row++) {
    for (let col = 0; col <= 26; col++) {
      const along = col * PITCH.along;
      const t = ((row - 0.35) * PITCH.round) / ROUND;
      // a button wherever two folds cross
      if ((row + col) % 2 || t < 0.02 || t > ROLL_ENDS - 0.1 || along < 14 || along > LENGTH - 14) continue;
      on(along, t, 1.2, p);
      const l = line(along);
      section.getTangentAt(t, lean);
      q.set(-lean.y * l.nx, lean.x, -lean.y * l.nz).normalize();
      const button = new THREE.SphereGeometry(3.1, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.62, 1).rotateX(Math.PI / 2);
      outward.setFromUnitVectors(new THREE.Vector3(0, 0, 1), q);
      hide.push(toned(button.applyQuaternion(outward).translate(p.x, p.y, p.z), () => 0.62));
    }
  }

  /* ---------- the ends of the arms ----------
     The scroll: the section seen square on, a board with leather over it,
     welted round and nailed. */
  const outline = section.getSpacedPoints(70).map((s) => new THREE.Vector2(s.x, s.y));
  for (const side of [1, -1]) {
    const shape = new THREE.Shape(outline.map((o) => new THREE.Vector2(side * o.x, o.y)));
    const face = new THREE.ShapeGeometry(shape, 1);
    const uv = face.getAttribute("uv") as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / METRE + side, uv.getY(i) / METRE);
    face.translate(side * X, 0, front + 1.4);
    hide.push(toned(face, (x, y) => 0.92 + 0.12 * lumps(x * 0.07, y * 0.06) - 0.3 * smooth(-y, -48, -24)));
    const rim = outline.map((o) => new THREE.Vector3(side * (X + o.x), o.y, front + 1.2));
    hide.push(welt(rim, false, 1.8));
    const loop = new THREE.CatmullRomCurve3(rim);
    const many = Math.round(loop.getLength() / 9);
    const middle = new THREE.Vector3(side * (X + 4), 92, front + 1.6);
    for (let i = 1; i < many; i++) {
      loop.getPointAt(i / many, p);
      // set in from the edge, toward the middle of the board
      const inward = q.copy(middle).setY(p.y > 108 ? 121 : p.y).sub(p).setLength(5.2);
      hammer(p.add(inward).setZ(front + 1.6), new THREE.Vector3(0, 0, 1));
    }
  }

  /* ---------- what you sit on ---------- */
  const inner = X - 15;
  const w = (inner * 2 - 2) / 3;
  const deep = front - rear + 4;
  const middleZ = (front + rear) / 2 + 9;
  for (let i = 0; i < 3; i++) {
    const [h, x] = [25, (i - 1) * (w + 0.6)];
    const y = SOFA.seat - 9 - h / 2;
    // the middle one is where nobody sits: it is the crisp one
    hide.push(squab(w, h, deep, [0.9, 0.25, -0.8][i]!).translate(x, y, middleZ).rotateY(0.004 * (i - 1)));
    for (const s of [1, -1]) {
      const [cx, cz, r] = [w / 2 - 2.6, deep / 2 - 2.6, 6];
      const loop: THREE.Vector3[] = [];
      for (const [sx, sz, a] of [[1, 1, 0], [-1, 1, 1], [-1, -1, 2], [1, -1, 3]] as const) {
        for (let k = 0; k <= 3; k++) {
          const angle = (a + k / 3) * (Math.PI / 2);
          loop.push(new THREE.Vector3(x + sx * (cx - r) + Math.cos(angle) * r, y + s * (h / 2 - 2.2), middleZ + sz * (cz - r) + Math.sin(angle) * r));
        }
      }
      hide.push(welt(loop, true, 1.5));
    }
  }
  // the rail under the cushions, and its nails
  const rail = new THREE.PlaneGeometry(inner * 2 + 24, 30, 60, 6);
  const railAt = rail.getAttribute("position") as THREE.BufferAttribute;
  const railUv = rail.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < railAt.count; i++) {
    const [x, y] = [railAt.getX(i), railAt.getY(i)];
    railAt.setZ(i, 2.6 * (1 - (y / 15) ** 2) + 0.5 * lumps(x * 0.07, y * 0.1));
    railUv.setXY(i, x / METRE, y / METRE);
  }
  rail.computeVertexNormals();
  hide.push(toned(rail.translate(0, 39, front - 6), (_x, y) => 0.6 + 0.3 * smooth(-y, -50, -30)));
  const railEdge = [-1, 1].map((s) => new THREE.Vector3(s * (inner + 10), 25, front - 5));
  hide.push(welt(railEdge, false, 1.6));
  for (let x = -inner + 4; x < inner; x += 9.4) hammer(p.set(x, 29, front - 4.6), new THREE.Vector3(0, 0, 1));
  // the underneath, so the lamp does not shine through it
  const under = new THREE.BoxGeometry(inner * 2 + 20, 4, front - rear + 10);
  hide.push(toned(under.translate(0, 26, (front + rear) / 2), () => 0.2));

  const flat = (pieces: THREE.BufferGeometry[]) => {
    const merged = mergeGeometries(pieces.map((g) => (g.index ? g.toNonIndexed() : g)))!;
    pieces.forEach((g) => g.dispose());
    return merged;
  };
  group.add(put(flat(hide), leather), put(flat(nails), studs));
  nail.dispose();

  const bun = [[0, 0], [9, 0], [13, 3], [14, 9], [11, 15], [7, 18], [9, 21], [9, 26], [0, 26]] as const;
  const legs = [1, -1].flatMap((s) => [front - 8, rear + 6].map((z) => turned(bun, 24).translate(s * (X - 4), 0, z)));
  group.add(put(flat(legs), feet));

  /* ---------- a blanket, over the back ----------
     Pulled out from behind a cushion, over the roll, and let go. It lies on the
     leather as cloth does, touching it at the top of every diamond and sagging
     a little way into the pits. At the widest part of the roll it leaves it and
     falls straight down, in folds that start where the diamonds hold it out. It
     used to be bent round under the roll as well, and was cardboard. */
  const [START, WIDE, DROP] = [LENGTH / 2 + 46, 96, 71];
  const TUCKED = 0.13;
  // where the roll is widest, and what is over it has nothing under it any more
  let LEAVES = 0.4;
  for (let t = LEAVES; t < ROLL_ENDS; t += 0.002) if (section.getPointAt(t).x > section.getPointAt(LEAVES).x) LEAVES = t;
  const OVER = (LEAVES - TUCKED) * ROUND;
  /** how far out the puffs just round here hold it: it is pulled from one to the next and does not go down between */
  const held = (along: number, t: number) => {
    let [sum, weight] = [0, 0];
    for (let a = -3; a <= 3; a++) for (let b = -2; b <= 2; b++) {
      const { out } = stuffing(along + (a * PITCH.along) / 5, Math.min(t + (b * PITCH.round) / 5 / ROUND, ROLL_ENDS - 0.12));
      const w = Math.exp(out * 0.55);
      [sum, weight] = [sum + out * w, weight + w];
    }
    return sum / weight;
  };
  /** a place on the cloth, `u` across it and `v` down it from the cushion to the hem */
  const draped = (u: number, v: number, into: THREE.Vector3): number => {
    const far = v * (OVER + DROP);
    const falls = Math.max(0, far - OVER) / DROP;
    const edge = Math.min(u, 1 - u);
    // nobody straightened it: it goes over at a slant, its sides wander, and it draws in as it gathers into folds
    const along = START + WIDE * (0.5 + (u - 0.5) * (1 - 0.07 * falls)) + 9 * (v - 0.6) + 1.3 * lumps(v * 5, u > 0.5 ? 8 : 3) * smooth(0.5 - edge, 0.3, 0.5);
    const t = TUCKED + Math.min(far, OVER) / ROUND;
    const own = stuffing(along, t).out;
    // along its sides it lies down on the leather, or you would see in under it
    const taut = 0.76 * smooth(edge, 0, 0.1) + 0.14;
    // and it was never ironed: a few long creases across it from where it was folded, and pulled
    const crease = Math.max(0, lumps(u * 5 - v * 6, v * 5 + u * 3)) ** 2 * 2.4 + 0.35 * (1 + lumps(u * 11 + v * 7, v * 16));
    const lift = 1.3 + Math.max(0, held(along, t) - own) * taut + crease * smooth(edge, 0, 0.08) * (1 - 0.6 * smooth(falls, 0, 0.3));
    on(along, t, lift, into);
    if (!falls) return 1;
    const { nx, nz } = line(along);
    // five folds, none of them the same as the next, each wandering a little on its way down and opening as it goes
    const phase = u * 27 + 1.5 * lumps(u * 3.1, 4) + falls * 0.8 * lumps(u * 5, 7);
    const wave = Math.sin(phase) + 0.35 * Math.sin(phase * 2.3 + 1);
    const opens = smooth(falls, 0, 0.75);
    const out = opens * (3.1 * wave - 2.6) * (0.75 + 0.4 * lumps(u * 4, 11)) - 2 * opens * smooth(0.5 - edge, 0.42, 0.5);
    into.x += nx * out;
    into.z += nz * out;
    into.y -= falls * (DROP + 3.5 * lumps(u * 2.4, 5) + 5 * (u - 0.5));
    // the back of a fold is in the shade of the two beside it
    return 1 - opens * 0.3 * smooth(-wave, -0.1, 1.2);
  };
  const cloth = new THREE.PlaneGeometry(1, 1, 84, 110);
  const at = cloth.getAttribute("position") as THREE.BufferAttribute;
  const weave = cloth.getAttribute("uv") as THREE.BufferAttribute;
  const shade: number[] = [];
  for (let i = 0; i < at.count; i++) {
    const [u, v] = [weave.getX(i), weave.getY(i)];
    const lit = draped(u, v, p);
    at.setXYZ(i, p.x, p.y, p.z);
    const from = (1 - v) * (OVER + DROP);
    weave.setXY(i, (u * WIDE) / METRE, from / METRE);
    // three bands above the hem, where the weaver changed the wool
    shade.push(lit * ([9, 15, 21].some((band) => Math.abs(from - band) < 1.3) ? 0.4 : 1));
  }
  // the plane faces the stuffing: turn it to face the room
  const order = cloth.getIndex()!;
  for (let i = 0; i < order.count; i += 3) {
    const swap = order.getX(i);
    order.setX(i, order.getX(i + 1));
    order.setX(i + 1, swap);
  }
  cloth.computeVertexNormals();
  group.add(put(toned(cloth, (_x, _y, _z, i) => shade[i]!), wool));
  // it is as thick as wool is, which shows at its sides: a selvedge down each
  const sides = [0, 1].map((u) => {
    const run = new THREE.CatmullRomCurve3(Array.from({ length: 60 }, (_, i) => (draped(u, 1 - i / 59, p), p.clone())));
    return toned(new THREE.TubeGeometry(run, 150, 1.25, 7), () => 0.92);
  });
  // and its fringe: the ends of the warp, knotted, hanging from wherever the hem has got to
  const tassels: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 38; i++) {
    draped((i + 0.5) / 38, 1, p);
    const long = 8.5 + 2 * lumps(i * 1.7, 2);
    tassels.push(toned(new THREE.CylinderGeometry(0.75, 1.15, long, 6, 1).translate(0, -long / 2 + 0.6, 0).rotateZ(0.16 * lumps(i * 2.3, 1)).rotateX(0.12 * lumps(i * 1.9, 6)).translate(p.x, p.y, p.z), () => 0.82));
  }
  group.add(put(flat([...tassels, ...sides]), wool));
  return group;
}
