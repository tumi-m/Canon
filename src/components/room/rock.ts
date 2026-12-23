import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { METRE, type Surface } from "./scans";
import { G } from "./world";

/**
 * A tunnel driven through a mountain with drill and blast, and sprayed white.
 *
 * What makes it that and not a cave is all in how it breaks. It comes away in
 * flat faces, a stride across and less, that lean the few ways the mountain's
 * own cracks run, and meet in edges. It is taken a round at a time, each round
 * started a hand's breadth wide of the last, so there is a step in it every
 * three metres. And down the outline, where the last row of holes was drilled,
 * half of each hole is still there: a straight round-bottomed groove.
 *
 * The spray over it is a hand deep. It rounds an edge by a finger and leaves a
 * grain like coarse sugar, the same in every direction.
 */

/** three.js is +y up; world.ts is +y down. */
const FLOOR = -G.floorY;

/* ---------- chance, the same every time ---------- */

/** a number from nought to one that belongs to a place */
export const speck = (x: number, y: number, z: number): number => {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(z | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
};
const eased = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
/** the same, drifting smoothly from one place to the next. Asked for millions of times: nothing is made and thrown away */
export const drift = (x: number, y: number, seed: number): number => {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const u = eased(x - i);
  const v = eased(y - j);
  const low = speck(i, j, seed) * (1 - u) + speck(i + 1, j, seed) * u;
  const high = speck(i, j + 1, seed) * (1 - u) + speck(i + 1, j + 1, seed) * u;
  return low * (1 - v) + high * v;
};
/** drift that meets itself again: twice as many places along as round */
export const looped = (u: number, v: number, along: number, seed: number): number => {
  const round = along / 2;
  const x = (u - Math.floor(u)) * along;
  const y = (v - Math.floor(v)) * round;
  const i = Math.floor(x) % along;
  const j = Math.floor(y) % round;
  const a = eased(x - Math.floor(x));
  const b = eased(y - Math.floor(y));
  const [right, above] = [i + 1 === along ? 0 : i + 1, j + 1 === round ? 0 : j + 1];
  return (speck(i, j, seed) * (1 - a) + speck(right, j, seed) * a) * (1 - b) + (speck(i, above, seed) * (1 - a) + speck(right, above, seed) * a) * b;
};
/** drift with smaller drift on it */
export const cloud = (x: number, y: number, seed: number) =>
  drift(x, y, seed) * 0.55 + drift(x * 2.1 + 7, y * 2.1, seed + 1) * 0.28 + drift(x * 4.3, y * 4.3 + 3, seed + 2) * 0.17;
export const smooth = (from: number, to: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
export const dice = (seed: number) => {
  let i = 0;
  return () => speck(seed, i++, 77);
};

/* ---------- how it breaks ---------- */

/** one pull of the drill, and how much further out each was started than the last ended */
const ROUND = 560;
const STEP = 30;
/** half as wide as the bit that drilled it, with the spray on: and where round the outline each went in, two patterns taken turn about */
const HOLE = 7;
const HOLES = [0, 1].flatMap((turn) => Array.from({ length: 15 }, (_, k) => ({ v: 96 + k * 236 + turn * 116 + (speck(k, turn, 301) - 0.5) * 44, turn })));
/** Only over your head is any of it left. On a wall, at eye height, a line that straight is taken for a mistake, whoever made it. */
const OVERHEAD = 900;
const overhead = (v: number) => v > OVERHEAD && v < GIRTH - OVERHEAD;
/** is half of this hole still there, this far along the tunnel? */
const drilled = (z: number, hole: number): boolean => {
  const t = (G.frontZ - z) / ROUND;
  const pull = Math.floor(t);
  const { turn } = HOLES[hole]!;
  if ((pull & 1) !== turn || speck(hole, pull, 351) > 0.74) return false;
  const from = speck(hole, pull, 352) * 0.4;
  return t - pull > from && t - pull < from + 0.34 + speck(hole, pull, 353) * 0.5;
};

/* The big faces: a net of points a stride apart, each knocked back by chance,
   and flat between any three. Everything smaller is broken off these. */
const NET = 168;
const node = (a: number, b: number) => {
  // leaning, so its rows are not the tunnel's rows
  const [x, y] = [a + (speck(a, b, 321) - 0.5) * 0.74 + b * 0.3, b + (speck(a, b, 322) - 0.5) * 0.74];
  return [x * NET, y * NET, speck(a, b, 323)] as const;
};
function face(z: number, v: number): number {
  const j = Math.floor(v / NET);
  const i = Math.floor(z / NET - j * 0.3);
  for (let b = j - 1; b <= j + 1; b++) {
    for (let a = i - 1; a <= i + 1; a++) {
      const four = [node(a, b), node(a + 1, b), node(a + 1, b + 1), node(a, b + 1)] as const;
      const cut = speck(a, b, 324) < 0.5 ? [[0, 1, 2], [0, 2, 3]] : [[0, 1, 3], [1, 2, 3]];
      for (const three of cut) {
        const [p, q, r] = [four[three[0]! as 0]!, four[three[1]! as 0]!, four[three[2]! as 0]!];
        const area = (q[1] - r[1]) * (p[0] - r[0]) + (r[0] - q[0]) * (p[1] - r[1]);
        const s = ((q[1] - r[1]) * (z - r[0]) + (r[0] - q[0]) * (v - r[1])) / area;
        const t = ((r[1] - p[1]) * (z - r[0]) + (p[0] - r[0]) * (v - r[1])) / area;
        if (s >= 0 && t >= 0 && s + t <= 1) return s * p[2] + t * q[2] + (1 - s - t) * r[2];
      }
    }
  }
  return 0.5;
}
/** how much wider than the outline the tunnel is just here: each round flares, and the next is started back in */
const flare = (z: number, v: number) => {
  // it ends in a break like any other, not along a rule drawn round the tunnel
  const t = (G.frontZ - z) / ROUND + (drift(v / 64, 3, 311) - 0.5) * 0.12 + (drift(v / 210, 5, 312) - 0.5) * 0.1;
  return STEP * (t - Math.floor(t));
};
/** How far back from the outline the rock is, at a place along the tunnel and round it. Never in front. */
const knocked = (z: number, v: number) => 8 + flare(z, v) + face(z, v) * 112 + (drift(z / 520, v / 520, 325) - 0.5) * 20;

/* ---------- the tunnel ---------- */

/** The way through the mountain, seen end on, from the floor on the left to the crown: upright walls, an arched roof. */
const ARCH: readonly (readonly [number, number])[] = [
  [-1046, FLOOR - 20], [-1056, -140], [-1060, 60], [-1050, 230], [-1010, 372], [-905, 500], [-720, 600], [-440, 664], [-200, 686], [0, 692],
];
const CROWN = new THREE.SplineCurve(
  [...ARCH, ...ARCH.slice(0, -1).reverse().map(([x, y]) => [-x, y] as const)].map(([x, y]) => new THREE.Vector2(x, y)),
);
/** how far it goes on, past where anybody is let */
export const FAR_END = -4100;
/** about how high the roof is over a place on the floor */
export const roofOver = (x: number) => {
  const i = Math.max(1, ARCH.findIndex(([ax]) => ax >= -Math.abs(x)));
  const [a, b] = [ARCH[i - 1]!, ARCH[i]!];
  return b[0] === a[0] ? b[1] : a[1] + ((b[1] - a[1]) * (-Math.abs(x) - a[0])) / (b[0] - a[0]);
};
/** once round it, from the floor on the left to the floor on the right */
export const GIRTH = CROWN.getLength();
/** a place on the outline `v` of the way round, and which way is into the rock */
const outline = (v: number): { p: THREE.Vector2; out: THREE.Vector2 } => {
  const t = Math.min(1, Math.max(0, v / GIRTH));
  const way = CROWN.getTangentAt(t);
  return { p: CROWN.getPointAt(t), out: new THREE.Vector2(-way.y, way.x) };
};

/**
 * A photograph of grit laid on a hill from straight above is dragged out down
 * every slope, and turns to fur. So each face is papered square on, from
 * whichever of these is nearest to the way it looks. Where one meets the next
 * the grain does not join up, and grain has nothing in it that would show.
 */
const SQUARE = [
  [1, 0, 0], [-1, 0, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
  [1, -1, 0], [-1, -1, 0], [1, 0, 1], [1, 0, -1], [-1, 0, 1], [-1, 0, -1], [0, -1, 1], [0, -1, -1],
  [1, -1, 1], [1, -1, -1], [-1, -1, 1], [-1, -1, -1], [2, -1, 0], [-2, -1, 0], [1, -2, 0], [-1, -2, 0], [0, 1, 0],
].map(([x, y, z], i) => {
  const out = new THREE.Vector3(x, y, z).normalize();
  const side = Math.abs(out.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0).cross(out).normalize();
  const turn = speck(i, 1, 361) * Math.PI * 2;
  const over = out.clone().cross(side);
  return {
    out,
    side: side.clone().multiplyScalar(Math.cos(turn)).addScaledVector(over, Math.sin(turn)),
    over: over.clone().multiplyScalar(Math.cos(turn)).addScaledVector(side, -Math.sin(turn)),
  };
});

/** a flat place on the rock, to bolt something to: where the middle of it is, and which way it faces */
export type Flat = { readonly at: THREE.Vector3; readonly facing: THREE.Vector3; readonly area: number };

/**
 * A stretch of it. The faces are real ones, flat from edge to edge; along every
 * edge there is a strip as wide as the spray is deep, turning from the way one
 * looks to the way the other does; and where half a hole was left there is half
 * a hole. A mesh of even squares bent to the same shape looks like a dust sheet.
 */
function stretch(
  from: number,
  to: number,
  apart: number,
  { holes, round, back }: { holes: boolean; round: number; back: number },
  stain: (x: number, y: number, z: number, proud: number) => readonly [number, number, number, number],
): { geometry: THREE.BufferGeometry; flats: Flat[] } {
  type Column = { readonly v: number; readonly hole: number };
  const list: Column[] = [];
  for (let v = 0; v < GIRTH - apart * 0.4; v += apart) if (!holes || !HOLES.some((h) => overhead(h.v) && Math.abs(v - h.v) < HOLE + apart * 0.42)) list.push({ v, hole: -1 });
  if (holes) HOLES.forEach((h, hole) => overhead(h.v) && list.push({ v: h.v - HOLE, hole }, { v: h.v + HOLE, hole }));
  list.push({ v: GIRTH, hole: -1 });
  const columns = list.filter((c) => c.v >= 0 && c.v <= GIRTH).sort((a, b) => a.v - b.v);
  const rows = Math.round((to - from) / apart) + 1;
  const m = columns.length;
  const points: THREE.Vector3[] = [];
  const deep = new Float32Array(m * rows);
  const inward: THREE.Vector2[] = [];
  const kept = new Uint8Array(m * rows);
  for (let j = 0; j < rows; j++) {
    columns.forEach(({ v, hole }, i) => {
      const end = j === 0 || j === rows - 1 || i === 0 || i === m - 1;
      const z = from + ((to - from) * j) / (rows - 1) + (end || hole >= 0 ? 0 : (speck(i, j, 331) - 0.5) * apart * 0.62);
      // where nothing was drilled there is no line for it to keep to either
      const along = v + (end ? 0 : hole >= 0 ? (drilled(z, hole) ? 0 : (speck(i, j, 332) - 0.5) * HOLE * 1.3) : (speck(i, j, 332) - 0.5) * apart * 0.62);
      const { p, out } = outline(along);
      const k = j * m + i;
      let d = knocked(z, along);
      if (hole >= 0 && drilled(z, hole)) {
        // it broke true to the hole, and further back either side of it
        d = Math.min(d, 7 + flare(z, HOLES[hole]!.v));
        kept[k] = 1;
      } else if (hole < 0) {
        // in some places the faces have come away again, in pieces
        const loose = smooth(0.42, 0.6, drift(z / 190, along / 190, 341));
        d += (speck(i, j, 333) - 0.35) * 20 * loose + (speck(i, j, 334) - 0.5) * 2;
        // and beside half a hole it is true to the hole, for a hand or two either way
        HOLES.forEach((h, k) => {
          const off = Math.abs(along - h.v);
          if (off < 110 && overhead(h.v) && drilled(z, k)) d += (9 + flare(z, h.v) + (speck(i, j, 337) - 0.3) * 8 - d) * smooth(110, 46, off);
        });
      }
      d = Math.max(3, d) + back;
      deep[k] = d;
      inward.push(out);
      points.push(new THREE.Vector3(p.x + out.x * d, p.y + out.y * d, z));
    });
  }
  const proud = new Float32Array(m * rows);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < m; i++) {
      const at = (a: number, b: number) => deep[Math.min(rows - 1, Math.max(0, j + b)) * m + Math.min(m - 1, Math.max(0, i + a))]!;
      proud[j * m + i] = Math.max(-1, Math.min(1, ((at(1, 0) + at(-1, 0) + at(0, 1) + at(0, -1)) / 4 - at(0, 0)) / (apart * 0.34)));
    }
  }

  const out = { position: [] as number[], normal: [] as number[], uv: [] as number[], color: [] as number[], bare: [] as number[] };
  const corner = (p: THREE.Vector3, n: THREE.Vector3, lit: number, paper: number) => {
    const { side, over } = SQUARE[paper]!;
    out.position.push(p.x, p.y, p.z);
    out.normal.push(n.x, n.y, n.z);
    out.uv.push(p.dot(side) / METRE, p.dot(over) / METRE);
    const [red, green, blue, bare] = stain(p.x, p.y, p.z, lit);
    out.color.push(red, green, blue);
    out.bare.push(bare);
  };
  const papered = (n: THREE.Vector3) => {
    let [best, most] = [0, -2];
    SQUARE.forEach((s, i) => {
      const faces = s.out.dot(n);
      if (faces > most) [best, most] = [i, faces];
    });
    return best;
  };

  type Face = { readonly v: readonly [number, number, number]; readonly n: THREE.Vector3; readonly paper: number; readonly inner: readonly THREE.Vector3[] };
  const faces: Face[] = [];
  const flats: Flat[] = [];
  const edges = new Map<number, { face: number; e: number }[]>();
  const edge = (s: number, t: number) => Math.min(s, t) * m * rows + Math.max(s, t);
  const around = new Map<number, number[]>();
  const add = (a: number, b: number, c: number) => {
    const [p, q, r] = [points[a]!, points[b]!, points[c]!];
    const n = q.clone().sub(p).cross(r.clone().sub(p));
    const area = n.length() / 2;
    n.normalize();
    // each corner drawn in from its two edges by the width of the strip
    const inner = [[p, q, r], [q, r, p], [r, p, q]].map(([at, one, other]) => {
      const [x, y] = [one!.clone().sub(at!).normalize(), other!.clone().sub(at!).normalize()];
      const sine = Math.max(0.25, x.clone().cross(y).length());
      return at!.clone().addScaledVector(x.add(y), Math.min(round / sine, Math.sqrt(area) * 0.24));
    });
    const which = faces.push({ v: [a, b, c], n, paper: papered(n), inner }) - 1;
    [[a, b], [b, c], [c, a]].forEach(([s, t], e) => {
      const key = edge(s!, t!);
      const known = edges.get(key);
      if (known) known.push({ face: which, e });
      else edges.set(key, [{ face: which, e }]);
    });
    for (const v of [a, b, c]) around.set(v, [...(around.get(v) ?? []), which]);
    flats.push({ at: p.clone().add(q).add(r).divideScalar(3), facing: n, area });
  };
  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < m - 1; i++) {
      const [a, b, c, d] = [j * m + i, j * m + i + 1, (j + 1) * m + i + 1, (j + 1) * m + i];
      if (columns[i]!.hole >= 0 && columns[i]!.hole === columns[i + 1]!.hole && kept[a] && kept[d]) {
        // half a hole, bit marks and all
        const bends = 7;
        // it runs out to nothing at the end it was started from, where the rock has come away past it
        const spent = j === 0 || !kept[a - m];
        const ring = (l: number, r: number, much: number) => Array.from({ length: bends + 1 }, (_, s) => {
          const t = (s / bends) * Math.PI;
          const w = inward[l]!;
          const p = points[l]!.clone().lerp(points[r]!, (1 - Math.cos(t)) / 2);
          const dip = Math.sin(t) * HOLE * 1.15 * much;
          p.x += w.x * dip;
          p.y += w.y * dip;
          const across = points[r]!.clone().sub(points[l]!).normalize();
          return { p, n: across.multiplyScalar(Math.cos(t)).add(new THREE.Vector3(-w.x * Math.sin(t), -w.y * Math.sin(t), 0)).normalize(), lit: -0.75 * Math.sin(t) * much };
        });
        const [near, far] = [ring(a, b, spent ? 0.02 : 1), ring(d, c, 1)];
        for (let s = 0; s < bends; s++) {
          const paper = papered(near[s]!.n);
          for (const q of [near[s]!, near[s + 1]!, far[s + 1]!, near[s]!, far[s + 1]!, far[s]!]) corner(q.p, q.n, q.lit, paper);
        }
        // and where it stops, the bottom of it: left open, you looked in at the end and saw out through the mountain
        for (const [ring, open, facing] of [[far, j === rows - 2 || !kept[d + m], -1]] as const) {
          if (!open) continue;
          const n = new THREE.Vector3(0, 0, facing);
          const paper = papered(n);
          for (let s = 1; s < bends; s++) {
            const three = [ring[0]!.p, ring[s]!.p, ring[s + 1]!.p] as const;
            const turned = three[1].clone().sub(three[0]).cross(three[2].clone().sub(three[0])).z * facing > 0;
            for (const p of turned ? three : [three[0], three[2], three[1]]) corner(p, n, -0.5, paper);
          }
        }
        continue;
      }
      // cut whichever way leaves it more nearly flat, unless chance says otherwise
      const bend = deep[a]! + deep[c]! - deep[b]! - deep[d]!;
      if ((Math.abs(bend) < 6 ? speck(i, j, 335) < 0.5 : bend > 0) !== speck(i, j, 336) < 0.12) { add(a, b, c); add(a, c, d); } else { add(a, b, d); add(b, c, d); }
    }
  }

  const middle = new THREE.Vector3();
  faces.forEach(({ v, n, paper, inner }) => inner.forEach((p, e) => corner(p, n, proud[v[e]!]! * 0.3, paper)));
  for (const both of edges.values()) {
    const [one, two] = both;
    const f = faces[one!.face]!;
    const [e, g] = [one!.e, (one!.e + 1) % 3];
    const [s, t] = [f.v[e]!, f.v[g]!];
    if (!two) {
      // the rim of it, or the lip of a hole
      for (const [p, k] of [[f.inner[e]!, s], [points[s]!, s], [points[t]!, t], [f.inner[e]!, s], [points[t]!, t], [f.inner[g]!, t]] as const) corner(p, f.n, proud[k]! * 0.3, f.paper);
      continue;
    }
    const h = faces[two.face]!;
    const [y, x] = [h.v.indexOf(s), h.v.indexOf(t)];
    const quad = [[f.inner[e]!, f.n, s], [h.inner[y]!, h.n, s], [h.inner[x]!, h.n, t], [f.inner[e]!, f.n, s], [h.inner[x]!, h.n, t], [f.inner[g]!, f.n, t]] as const;
    for (const [p, normal, k] of quad) corner(p, normal, proud[k]! * 0.7, f.paper);
  }
  // and where the strips meet, a cap
  for (const [k, ring] of around) {
    const n = new THREE.Vector3();
    middle.set(0, 0, 0);
    for (const i of ring) {
      n.add(faces[i]!.n);
      middle.add(faces[i]!.inner[faces[i]!.v.indexOf(k)]!);
    }
    n.normalize();
    middle.divideScalar(ring.length).lerp(points[k]!, 0.35);
    const top = middle.clone();
    const paper = papered(n);
    for (const i of ring) {
      const f = faces[i]!;
      const e = f.v.indexOf(k);
      // to whichever face is next round it: the one it shares an edge with
      const share = edges.get(edge(k, f.v[(e + 1) % 3]!))!;
      const next = share.find((s) => s.face !== i);
      const beside = next ? faces[next.face]!.inner[faces[next.face]!.v.indexOf(k)]! : points[k]!;
      const n2 = next ? faces[next.face]!.n : f.n;
      const own = f.inner[e]!;
      for (const [p, normal] of [[top, n], [beside, n2], [own, f.n]] as const) corner(p, normal, proud[k]!, paper);
      if (!edges.get(edge(k, f.v[(e + 2) % 3]!))![1]) for (const [p, normal] of [[top, n], [own, f.n], [points[k]!, f.n]] as const) corner(p, normal, proud[k]!, paper);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(out.position, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(out.normal, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(out.uv, 2));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(out.color, 3));
  geometry.setAttribute("bare", new THREE.Float32BufferAttribute(out.bare, 1));
  return { geometry, flats };
}

/** How much darker the mountain is than what was sprayed on it. */
const DARK = 0.7;

/**
 * Nobody sprays more than they have to. Where the roof was sound they left it,
 * and in places it has come away since: so there is the mountain, dark, with
 * the edge of the white stood up round it. How bare it is at a place, nought
 * to one; a half is where the edge runs, and the grain of the spray ravels it.
 */
const bareness = (x: number, y: number, z: number): number => {
  const [a, b] = [(z + y * 0.55) / 250, (x * 0.9 - y * 0.75) / 250];
  const patch = cloud(a, b, 471) * 0.72 + drift(z / 78 + 5, (x - y) / 78, 474) * 0.28;
  // the gun does not get right down to the floor
  const foot = smooth(FLOOR + 64, FLOOR + 8, y - (drift(z / 120, x / 400, 475) - 0.4) * 90);
  return Math.min(1, smooth(0.42, 0.68, patch) + foot * 0.8);
};

/**
 * The walls and the roof: closely as far as anybody walks, and roughly beyond.
 * `cold` is how much frost there is at a place. `flats` are its faces.
 */
export function tunnel(cold: (x: number, y: number, z: number) => number): { pieces: THREE.BufferGeometry[]; flats: Flat[] } {
  const stain = (x: number, y: number, z: number, proud: number): readonly [number, number, number, number] => {
    // white all over: the lamps make the shading. a very little in the creases, where nothing gets to
    let shade = 0.93 * (1 + 0.05 * Math.max(0, proud) - 0.36 * Math.max(0, -proud));
    // splash and boots along the foot of the wall
    const foot = smooth(FLOOR + 120, FLOOR + 6, y + (cloud(z / 90, x / 90, 65) - 0.5) * 120);
    shade *= 1 - 0.3 * foot;
    const iced = cold(x, y, z);
    shade += (1 - shade) * iced * 0.9;
    // where it is coldest, frost has done what the spray did not
    const bare = bareness(x, y, z) * (1 - 0.8 * smooth(0.35, 0.9, iced));
    /* Whatever works out the light when somebody stands still (trace.ts) has no
       shader of ours to tell it where the mountain shows, so it is told in the
       paint; and the shader, which knows, takes it off again. */
    const seen = shade * (1 - DARK * bare);
    return [seen * (1 - 0.01 * foot), seen * (1 - 0.018 * foot), seen * (1 - 0.05 * foot), bare];
  };
  const near = G.backZ - 40;
  const close = stretch(near, G.frontZ + 30, 56, { holes: true, round: 5.5, back: 0 }, stain);
  // a little further back, so where they lap neither fights the other
  const beyond = stretch(FAR_END, near + 60, 96, { holes: false, round: 6, back: 9 }, stain);
  return { pieces: [close.geometry, beyond.geometry], flats: close.flats };
}

/**
 * Two materials in one: the spray, and the mountain where there is none. It
 * was put on by hand, so between the two is a hand's breadth where it thins:
 * it lies longest down the cracks, the stone comes through it first where it
 * stands out, and it goes grain by grain. Drawn as a line it broke into black
 * and white squares, and they changed places at every step.
 *
 * A face is papered square on, which is right for grain and wrong for anything
 * you could follow from one face to the next. So the stone, and where the
 * edge runs, are laid the way a carpet would be: along the tunnel and round it.
 */
export function bared(sprayed: THREE.MeshStandardMaterial, stone: Surface, tile: number, colour: THREE.Color): void {
  sprayed.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      stoneColour: { value: stone.colour },
      stoneRelief: { value: stone.relief },
      stoneTint: { value: colour },
      stoneTile: { value: 1 / tile },
    });
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float bare;\nuniform float stoneTile;\nvarying float vBare;\nvarying float vSteep;\nvarying vec2 vRound;\nvarying vec2 vStone;\nvarying vec2 vFace;")
      .replace("#include <uv_vertex>", `#include <uv_vertex>
        vBare = bare;
        vRound = vec2( position.z, atan( position.x, position.y + 400.0 ) * 1090.0 ) / ${METRE}.0;
        // on the skew, and never quite straight, so that no two stretches of it are alike side by side
        vec2 bent = vRound + 0.16 * vec2( sin( vRound.y * 1.3 + vRound.x * 0.6 ), sin( vRound.x * 0.9 - vRound.y * 1.6 ) );
        vStone = mat2( 0.88, 0.47, -0.47, 0.88 ) * bent * stoneTile;
        /* A face that turns well away from the way the tunnel runs would have
           it dragged out along it, like wood: that one is papered square on. */
        vec2 wall = position.xy / vec2( 1050.0, 690.0 );
        wall.y = max( wall.y, 0.0 );
        vec2 into = normalize( - wall * wall * abs( wall ) * sign( wall ) / vec2( 1050.0, 690.0 ) - vec2( 0.0, 1e-6 ) );
        vSteep = 1.0 - smoothstep( 0.66, 0.86, dot( normal.xy, into ) );
        vFace = uv * stoneTile;`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform sampler2D stoneColour;\nuniform sampler2D stoneRelief;\nuniform vec3 stoneTint;\nvarying float vBare;\nvarying float vSteep;\nvarying vec2 vRound;\nvarying vec2 vStone;\nvarying vec2 vFace;")
      .replace("#include <map_fragment>", `
        vec4 laid = texture2D( map, vMapUv );
        vec4 under = mix( texture2D( stoneColour, vStone ), texture2D( stoneColour, vFace ), vSteep );
        // thick where a pass of the gun crossed another, and thin between
        float coat = 0.62 * ( texture2D( map, vRound * 0.19 ).a - 0.48 ) + 0.42 * ( texture2D( map, vRound.yx * 0.67 + 0.37 ).a - 0.48 ) + 0.3 * ( laid.a - 0.48 );
        float high = dot( under.rgb, vec3( 1.4 ) );
        float edge = ( vBare - 0.5 ) * 2.1 - coat - 0.34 * smoothstep( 0.85, 0.3, high ) + 0.12 * smoothstep( 0.9, 1.5, high );
        float wide = max( 0.24, fwidth( edge ) );
        float shown = smoothstep( - wide, wide, edge );
        // it goes on thinner toward the edge, and the stone beside it is wet
        float thin = smoothstep( -0.7, 0.0, edge ) * 0.12;
        diffuseColor.rgb *= mix( laid.rgb * ( 1.0 - thin ), under.rgb * stoneTint * ( 0.8 + 0.2 * smoothstep( 0.1, 0.7, edge ) ), shown );`)
      .replace("#include <color_fragment>", `diffuseColor.rgb *= vColor / ( 1.0 - ${DARK.toFixed(3)} * vBare );`)
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = mix( roughnessFactor, 0.5 + 0.4 * under.g, shown );")
      .replace("#include <normal_fragment_maps>", `
        vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
        mapN.xy *= normalScale;
        vec3 stoneN = texture2D( stoneRelief, vStone ).xyz * 2.0 - 1.0;
        vec3 faceN = texture2D( stoneRelief, vFace ).xyz * 2.0 - 1.0;
        stoneN.xy *= 1.5;
        faceN.xy *= 1.5;
        // laid another way, so it leans another way
        mat3 round = getTangentFrame( - vViewPosition, normal, vStone );
        normal = normalize( mix( tbn * mapN, mix( round * stoneN, tbn * faceN, vSteep ), shown ) );`);
  };
}

/* ---------- the spray ---------- */

/**
 * Shotcrete, close to: what stuck and what bounced. Grains of a few
 * millimetres on lumps of a few centimetres, no way up and no way round.
 */
export function spray(size = 1024): { colour: THREE.DataTexture; relief: THREE.DataTexture; finish: THREE.DataTexture; tile: number } {
  const tile = 1.15;
  const height = new Float32Array(size * size);
  /* Thrown at the wall a grain at a time, as it was: `many` across, each a
     round lump about `wide` of its share of the wall. */
  const thrown = (many: number, wide: number, high: number, seed: number) => {
    const share = size / many;
    for (let a = 0; a < many; a++) {
      for (let b = 0; b < many; b++) {
        const r = share * wide * (0.45 + 0.75 * speck(a, b, seed));
        const [cx, cy, up] = [(a + speck(a, b, seed + 1)) * share, (b + speck(a, b, seed + 2)) * share, high * (0.5 + 0.7 * speck(a, b, seed + 3))];
        for (let y = Math.ceil(cy - r); y <= cy + r; y++) {
          const row = ((y + size) % size) * size;
          for (let x = Math.ceil(cx - r); x <= cx + r; x++) {
            const d = 1 - ((x - cx) * (x - cx) + (y - cy) * (y - cy)) / (r * r);
            if (d > 0) height[row + ((x + size) % size)]! += up * d * (2 - d);
          }
        }
      }
    }
  };
  // it goes on in passes, and where two crossed it stands up in a lump as big as a fist
  thrown(7, 0.95, 15, 385);
  thrown(12, 0.9, 8.5, 386);
  thrown(22, 1.5, 3.2, 381);
  thrown(54, 1.3, 2, 382);
  thrown(120, 1.05, 1.5, 383);
  thrown(230, 0.95, 1.15, 384);
  const colour = new Uint8Array(size * size * 4);
  const relief = new Uint8Array(size * size * 4);
  const finish = new Uint8Array(size * size * 4);
  const at = (i: number, j: number) => height[((j + size) % size) * size + ((i + size) % size)]!;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const k = (y * size + x) * 4;
      const [dx, dy] = [at(x - 1, y) - at(x + 1, y), at(x, y - 1) - at(x, y + 1)];
      const by = 1 / Math.hypot(dx, dy, 2.6);
      relief.set([dx * by * 127 + 128, dy * by * 127 + 128, 2.6 * by * 127 + 128, 255], k);
      // the pits between grains keep their own shadow
      const pit = at(x, y) - (at(x - 4, y) + at(x + 4, y) + at(x, y - 4) + at(x, y + 4)) / 4;
      const c = 236 + Math.max(-34, Math.min(12, pit * 13)) - (speck(x >> 1, y >> 1, 391) > 0.9965 ? 46 : 0);
      colour.set([c, c, c, 255], k);
      finish.set([255, 226 + pit * 6, 0, 255], k);
    }
  }
  // how thick it is, nought to one, goes along with its colour: see bared
  let [low, high] = [Infinity, -Infinity];
  for (const h of height) [low, high] = [Math.min(low, h), Math.max(high, h)];
  for (let k = 0; k < height.length; k++) colour[k * 4 + 3] = 255 * smooth(0.06, 0.8, (height[k]! - low) / (high - low));
  const made = (data: Uint8Array, space: THREE.ColorSpace) => {
    const texture = new THREE.DataTexture(data, size, size);
    texture.colorSpace = space;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = 8;
    texture.repeat.setScalar(1 / tile);
    texture.needsUpdate = true;
    return texture;
  };
  return { colour: made(colour, THREE.SRGBColorSpace), relief: made(relief, THREE.NoColorSpace), finish: made(finish, THREE.NoColorSpace), tile };
}

/* ---------- frost ---------- */

/**
 * What frost is made of. How much of it there is at a place comes with the
 * geometry, as the last of four numbers for its colour, and where there is
 * little it is grains with whatever they grew on between them. A crust that
 * simply stopped was a piece of card somebody had cut out and stuck on.
 */
export function thinning(hoar: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  hoar.vertexColors = true;
  hoar.transparent = true;
  hoar.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <color_fragment>", `
      diffuseColor.rgb *= vColor.rgb;
      // the grain is finer close to than its picture is, and by across the room it is only a tone
      float grain = 0.55 * diffuseColor.a + 0.45 * texture2D( map, vMapUv * 3.1 + 0.21 ).a;
      diffuseColor.a = opacity * smoothstep( grain * 0.62 - 0.14, grain * 0.62 + 0.38, vColor.a );`);
  };
  return hoar;
}
/** a piece of it with no edge in it anywhere: there is as much as there can be, all over */
export const solid = (geometry: THREE.BufferGeometry): THREE.BufferGeometry => {
  if (!geometry.getAttribute("color")) geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(geometry.getAttribute("position").count * 4).fill(1), 4));
  return geometry;
};

/**
 * Frost on a flat thing: a crust with a thickness, heaped where the wet air
 * reaches it first and gone to nothing at a ragged edge. `w` by `h`, facing +z,
 * its back at nothing; `much` says how thick it is at a place on it, nought to
 * one. Where there is none, there is no geometry.
 */
export function crust(w: number, h: number, thick: number, much: (x: number, y: number) => number, apart = 3.2, seed = 401): THREE.BufferGeometry | null {
  const [m, n] = [Math.max(2, Math.round(w / apart)), Math.max(2, Math.round(h / apart))];
  const position = new Float32Array((m + 1) * (n + 1) * 3);
  const colour = new Float32Array((m + 1) * (n + 1) * 4).fill(1);
  const high = new Float32Array((m + 1) * (n + 1));
  /** how far below where it would have ended it still lies, as a dusting */
  const THIN = -0.75;
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= m; i++) {
      const [x, y] = [(i / m - 0.5) * w, (j / n - 0.5) * h];
      const lumps = drift(x / 10 + seed, y / 10, seed) * 0.64 + drift(x / 4, y / 4 + seed, seed + 1) * 0.36;
      const up = much(x, y) * 1.5 - 0.42 - (lumps - 0.5) * 0.9;
      const k = j * (m + 1) + i;
      high[k] = up;
      // turned down at its rim, so nobody looks in under it
      const rim = i === 0 || j === 0 || i === m || j === n;
      position.set([x, y, rim ? -0.5 : 0.1 + thick * smooth(THIN, 1, up) ** 2.4 * (0.5 + lumps * 0.9)], k * 3);
      colour[k * 4 + 3] = smooth(THIN, 0.45, up);
    }
  }
  const index: number[] = [];
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < m; i++) {
      const k = j * (m + 1) + i;
      if (Math.max(high[k]!, high[k + 1]!, high[k + m + 1]!, high[k + m + 2]!) <= THIN) continue;
      index.push(k, k + 1, k + m + 2, k, k + m + 2, k + m + 1);
    }
  }
  if (!index.length) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colour, 4));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  const uv = new Float32Array((m + 1) * (n + 1) * 2);
  for (let k = 0; k < uv.length / 2; k++) uv.set([position[k * 3]! / METRE + seed * 0.37, position[k * 3 + 1]! / METRE], k * 2);
  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  const loose = geometry.toNonIndexed();
  geometry.dispose();
  return loose;
}

/**
 * Frost all the way round a pipe, in one piece from end to end. `much` says
 * how thick it is, nought to one, so far along it and so far round.
 */
export function sleeve(along: THREE.Curve<THREE.Vector3>, r: number, thick: number, much: (t: number, turn: number) => number, seed: number): THREE.BufferGeometry {
  const [steps, sides] = [Math.round(along.getLength() / 4), 18];
  const geometry = new THREE.TubeGeometry(along, steps, r, sides, false);
  const [position, normal, uv] = [geometry.getAttribute("position"), geometry.getAttribute("normal"), geometry.getAttribute("uv")];
  const colour = new Float32Array(position.count * 4).fill(1);
  const long = along.getLength();
  for (let k = 0; k < position.count; k++) {
    const [t, turn] = [uv.getX(k), uv.getY(k) * Math.PI * 2];
    // read off a circle, or it would not meet itself round the back
    const [a, b] = [Math.cos(turn) * r, Math.sin(turn) * r];
    const lumps = drift((t * long + a) / 8, (b + seed * 9) / 8, seed) * 0.55 + drift((t * long - a) / 3.4, (b + seed * 5) / 3.4, seed + 1) * 0.45;
    const up = much(t, turn) * 1.5 - 0.42 - (lumps - 0.5) * 0.9;
    const out = 0.15 + thick * smooth(-0.75, 1, up) ** 2 * (0.5 + lumps * 0.9);
    position.setXYZ(k, position.getX(k) + normal.getX(k) * out, position.getY(k) + normal.getY(k) * out, position.getZ(k) + normal.getZ(k) * out);
    colour[k * 4 + 3] = smooth(-0.75, 0.45, up);
    uv.setXY(k, (t * long) / METRE + seed * 0.37, (uv.getY(k) * r * Math.PI * 2) / METRE);
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colour, 4));
  geometry.computeVertexNormals();
  return geometry;
}

/** A heap of frost on the floor round the foot of something, `r` across. */
export function heap(r: number, high: number, seed: number): THREE.BufferGeometry {
  const rings = 6;
  const sides = 18;
  const position: number[] = [0, high, 0];
  const colour: number[] = [1, 1, 1, 1];
  for (let i = 1; i <= rings; i++) {
    for (let k = 0; k < sides; k++) {
      const a = (k / sides) * Math.PI * 2;
      const t = i / rings;
      const reach = r * 1.25 * t * (0.72 + 0.56 * speck(k, 1, seed)) * (0.9 + 0.2 * speck(k, i, seed + 1));
      const up = 0.15 + high * (1 - smooth(0, 1, t)) * (0.7 + 0.6 * speck(k, i, seed + 2));
      position.push(Math.cos(a) * reach, up, Math.sin(a) * reach);
      colour.push(1, 1, 1, smooth(1, 0.45, t));
    }
  }
  const index: number[] = [];
  for (let k = 0; k < sides; k++) index.push(0, 1 + ((k + 1) % sides), 1 + k);
  for (let i = 0; i < rings - 1; i++) {
    for (let k = 0; k < sides; k++) {
      const [a, b] = [1 + i * sides + k, 1 + i * sides + ((k + 1) % sides)];
      index.push(a, b, b + sides, a, b + sides, a + sides);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colour, 4));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(position.flatMap((_, i) => (i % 3 === 0 ? [position[i]! / METRE, position[i + 2]! / METRE] : [])), 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  const loose = geometry.toNonIndexed();
  geometry.dispose();
  return loose;
}

/** Pieces of the same thing, as one; what they were cut from goes. */
export function gathered(pieces: readonly THREE.BufferGeometry[]): THREE.BufferGeometry {
  const whole = mergeGeometries([...pieces]);
  for (const piece of pieces) piece.dispose();
  return whole;
}
