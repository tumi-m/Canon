import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { finished, rod, slab } from "./joinery";
import { METRE, type Scans } from "./scans";

/**
 * A fireplace that has been lit every winter for a hundred years.
 *
 * The brickwork is one piece: its courses run round the corners instead of
 * stopping at them, and a row of bricks stood on end over an iron bar carries
 * the wall across the opening. Inside it is black where the smoke goes and
 * burnt clean where the fire is; the logs are charcoal with the fire still in
 * their cracks, over ash and what has fallen into it. The flames are air, not
 * furniture: atmosphere.ts draws them in the gaps between these logs.
 *
 * Everything here is in the hearth's own space: x across it, y up from the
 * floor, z out of the wall. `back` is where the wall is.
 */

type Keep = <T extends { dispose(): void }>(thing: T) => T;

/** The opening the fire is seen through. */
export const MOUTH = { w: 236, h: 160 } as const;
/** How tall the soldier course over it stands. */
const SOLDIER = 35;

/**
 * What stands in the fire is lit from every side by something the size of the
 * grate, and photographs as black against it. The light here is one point, so
 * the black is painted: this much darker than the thing is in a cold hearth.
 */
const IN_THE_FIRE = 0.45;

/** A small steady scatter of numbers: the same hearth every visit. */
function dice(seed: number) {
  let n = seed >>> 0;
  return () => {
    n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
    return n / 4294967296;
  };
}

/** Lumpy noise in three directions, about −1 to 1: enough to take the lathe off a log. */
const lumps = (x: number, y: number, z: number) =>
  (Math.sin(x * 1.7 + Math.sin(y * 2.3) * 1.4) + Math.sin(y * 2.1 + z * 1.3 + 1.7) + Math.sin(z * 2.9 + x * 0.8 + 4.1)) / 3;

type Shade = (x: number, y: number, z: number) => number;

/** Give a piece vertex colours: how light it is, and optionally of what cast. */
function shaded(geometry: THREE.BufferGeometry, shade: Shade, cast: readonly [number, number, number] = [1, 1, 1]): THREE.BufferGeometry {
  const position = geometry.getAttribute("position");
  const colour = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const v = shade(position.getX(i), position.getY(i), position.getZ(i));
    // soot takes the red out of a brick as it darkens it
    for (let c = 0; c < 3; c++) colour[i * 3 + c] = v * (cast[c]! + (1 - cast[c]!) * Math.min(1, v));
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colour, 3));
  return geometry;
}

/**
 * A wall that follows a line on the plan, from one height to another. Its uvs
 * are measured along the line, so a course of bricks goes round a corner and
 * carries on; each corner has its arris knocked off, as every old corner has.
 */
function course(line: readonly (readonly [number, number])[], from: number, to: number, start: number): THREE.BufferGeometry {
  const ARRIS = 1.6;
  const points: { x: number; z: number }[] = [];
  line.forEach(([x, z], i) => {
    const before = line[i - 1];
    const after = line[i + 1];
    if (!before || !after) return void points.push({ x, z });
    for (const [ox, oz] of [before, after]) {
      const far = Math.hypot(ox - x, oz - z);
      points.push({ x: x + ((ox - x) / far) * ARRIS, z: z + ((oz - z) / far) * ARRIS });
    }
  });
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const index: number[] = [];
  const facing = points.slice(1).map((p, i) => {
    const q = points[i]!;
    const length = Math.hypot(p.x - q.x, p.z - q.z);
    return { x: -(p.z - q.z) / length, z: (p.x - q.x) / length, length };
  });
  const rows = Math.max(1, Math.round((to - from) / 12));
  let run = start;
  facing.forEach((face, i) => {
    const [a, b] = [points[i]!, points[i + 1]!];
    // the knocked-off corner is turned from one face to the next: every second stretch is one
    const corner = i % 2 === 1;
    const [na, nb] = corner ? [facing[i - 1]!, facing[i + 1] ?? face] : [face, face];
    const across = Math.max(1, Math.round(face.length / 14));
    const base = positions.length / 3;
    for (let r = 0; r <= rows; r++) {
      const y = from + ((to - from) * r) / rows;
      for (let c = 0; c <= across; c++) {
        const t = c / across;
        positions.push(a.x + (b.x - a.x) * t, y, a.z + (b.z - a.z) * t);
        normals.push(na.x + (nb.x - na.x) * t, 0, na.z + (nb.z - na.z) * t);
        uvs.push((run + face.length * t) / METRE, y / METRE);
        if (r < rows && c < across) {
          const at = base + r * (across + 1) + c;
          index.push(at, at + 1, at + across + 2, at, at + across + 2, at + across + 1);
        }
      }
    }
    run += face.length;
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  geometry.normalizeNormals();
  return geometry.toNonIndexed();
}

/** The middles of some whole bricks in the photograph, in tiles from its top left. */
const WHOLE_BRICKS = [
  [0.202, 0.047], [0.4, 0.047], [0.59, 0.047], [0.786, 0.047], [0.29, 0.116], [0.484, 0.116], [0.677, 0.116], [0.188, 0.186], [0.395, 0.186],
  [0.785, 0.186], [0.287, 0.255], [0.673, 0.255], [0.172, 0.33], [0.39, 0.33], [0.79, 0.33], [0.28, 0.4], [0.68, 0.4], [0.4, 0.47],
] as const;

/** One brick stood on end, cut out of the middle of a photographed one. */
function soldier(which: number, x: number, y: number, z: number, w: number, h: number, d: number, dice: () => number): THREE.BufferGeometry {
  const geometry = slab(w, h, d, { ease: 1.3, at: [0, 0, 0] });
  const TILE = 1.35;
  const [u, v] = WHOLE_BRICKS[which % WHOLE_BRICKS.length]!;
  const position = geometry.getAttribute("position");
  const uv = geometry.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) {
    // its length is up, and what faces the room is its face
    const along = position.getY(i) / METRE;
    const across = (position.getX(i) * 0.8 + position.getZ(i) * 0.18) / METRE;
    uv.setXY(i, u * TILE + along * 0.92, (1 - v) * TILE + across);
  }
  // nobody lays eighteen bricks dead level
  geometry.rotateZ((dice() - 0.5) * 0.02).translate(x + (dice() - 0.5) * 0.7, y + (dice() - 0.5) * 1.2, z + (dice() - 0.5) * 1.3);
  return geometry;
}

/**
 * Charcoal. Wood burns into blocks, with cracks along the grain and across it,
 * and the fire goes on living in the cracks after the faces have gone out.
 * One picture for how dark it is, one for what is still glowing, one for relief.
 */
function charcoal(): { colour: THREE.DataTexture; glow: THREE.DataTexture; relief: THREE.DataTexture } {
  const size = 256;
  const [across, along] = [13, 9];
  const roll = dice(77);
  const seeds = Array.from({ length: across * along }, () => [roll(), roll(), roll()] as const);
  const height = new Float32Array(size * size);
  const crack = new Float32Array(size * size);
  const block = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * across + Math.sin((y / size) * Math.PI * 4) * 0.12;
      const v = (y / size) * along + Math.sin((x / size) * Math.PI * 6) * 0.09;
      let [near, next, mine] = [9, 9, 0];
      for (let j = -1; j <= 1; j++) {
        for (let i = -1; i <= 1; i++) {
          const [cx, cy] = [Math.floor(u) + i, Math.floor(v) + j];
          const s = seeds[((cy + along) % along) * across + ((cx + across) % across)]!;
          // blocks, not bubbles: distance is mostly the longer of the two sides
          const [dx, dy] = [Math.abs(cx + 0.2 + s[0] * 0.6 - u), Math.abs(cy + 0.2 + s[1] * 0.6 - v)];
          const d = Math.max(dx, dy) * 0.75 + (dx + dy) * 0.25;
          if (d < near) [next, near, mine] = [near, d, s[2]];
          else if (d < next) next = d;
        }
      }
      const i = y * size + x;
      crack[i] = next - near;
      block[i] = mine;
      height[i] = Math.min(1, (next - near) * 3.4) + mine * 0.35 + (roll() - 0.5) * 0.09;
    }
  }
  const colour = new Uint8Array(size * size * 4);
  const glow = new Uint8Array(size * size * 4);
  const relief = new Uint8Array(size * size * 4);
  const screen = (v: number) => 255 * Math.min(1, Math.max(0, v)) ** (1 / 2.2);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const face = Math.min(1, crack[i]! * 4);
      const grey = (0.06 + 0.7 * face) * (0.6 + 0.6 * block[i]!) * (0.86 + roll() * 0.28);
      colour.set([screen(grey), screen(grey * 0.97), screen(grey * 0.94), 255], i * 4);
      // it lives in patches, brightest at the bottom of a crack
      const patch = 0.5 + 0.5 * Math.sin((x / size) * Math.PI * 2 + Math.sin((y / size) * Math.PI * 4) * 1.5) * Math.sin((y / size) * Math.PI * 2 + 0.8);
      const streak = 0.5 + 0.5 * Math.sin((x / size) * Math.PI * 10 + Math.sin((y / size) * Math.PI * 6) * 2);
      const live = Math.max(0, 1 - crack[i]! / 0.085) ** 1.3 * Math.max(0, patch * (0.4 + 0.6 * streak) - 0.4) * 2.2 + Math.max(0, patch - 0.8) * block[i]! ** 2 * 0.8;
      // a dull cherry red, going to orange only where it is deepest
      glow.set([screen(live), screen(live * (0.05 + 0.24 * live)), 0, 255], i * 4);
      const at = (dx: number, dy: number) => height[((y + dy + size) % size) * size + ((x + dx + size) % size)]!;
      const n = new THREE.Vector3((at(-1, 0) - at(1, 0)) * 2.2, (at(0, -1) - at(0, 1)) * 2.2, 1).normalize();
      relief.set([(n.x * 0.5 + 0.5) * 255, (n.y * 0.5 + 0.5) * 255, (n.z * 0.5 + 0.5) * 255, 255], i * 4);
    }
  }
  const picture = (data: Uint8Array, seen: boolean) => {
    const texture = new THREE.DataTexture(data, size, size);
    if (seen) texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = 4;
    // a tile of it is a hand and a half across
    texture.repeat.setScalar(1 / 0.3);
    texture.needsUpdate = true;
    return texture;
  };
  return { colour: picture(colour, true), glow: picture(glow, true), relief: picture(relief, false) };
}

/** A length of tree: not round, not straight, and broken rather than sawn at the ends. */
export function billet(radius: number, length: number, seed: number, split = 0): THREE.BufferGeometry {
  const geometry = new THREE.CylinderGeometry(radius, radius, length, 22, 16);
  const position = geometry.getAttribute("position") as THREE.BufferAttribute;
  const uv = geometry.getAttribute("uv") as THREE.BufferAttribute;
  const roll = dice(seed * 7919);
  const [a, b] = [roll() * 9, roll() * 9];
  for (let i = 0; i < position.count; i++) {
    let [x, z] = [position.getX(i), position.getZ(i)];
    const y = position.getY(i);
    const angle = Math.atan2(z, x);
    const end = Math.abs(y) / (length / 2);
    // knots and hollows, and a taper to one end
    const k = 1 + 0.13 * lumps(Math.cos(angle) * 1.4 + a, y * 0.045 + b, Math.sin(angle) * 1.4) + 0.05 * Math.sin(angle * 5 + a) - 0.1 * (y / length) - (end > 0.93 ? 0.14 : 0);
    x *= k;
    z *= k;
    // a quarter of it was split off with an axe
    if (split) z = Math.min(z, radius * split + 0.04 * radius * Math.sin(y * 0.2 + a));
    const bow = radius * 0.16 * Math.cos((y / length) * Math.PI) + radius * 0.08 * Math.sin(y * 0.07 + b);
    position.setXYZ(i, x + bow, y + (end > 0.99 ? radius * 0.3 * lumps(x * 0.3 + b, a, z * 0.3) : 0), z);
    uv.setXY(i, (uv.getX(i) * radius * 6.28) / METRE + a, (uv.getY(i) * length) / METRE + b);
  }
  geometry.computeVertexNormals();
  return geometry.toNonIndexed();
}

/** A lump of charcoal, or of something that was a log yesterday. */
function coal(size: number, roll: () => number): THREE.BufferGeometry {
  const geometry = new THREE.IcosahedronGeometry(size, 1);
  const position = geometry.getAttribute("position") as THREE.BufferAttribute;
  const [a, b] = [roll() * 20, roll() * 20];
  for (let i = 0; i < position.count; i++) {
    const [x, y, z] = [position.getX(i) / size, position.getY(i) / size, position.getZ(i) / size];
    // every copy of a corner is moved the same way, so it stays shut
    const k = size * (1 + 0.42 * lumps(x * 2 + a, y * 2 + b, z * 2 + a * 0.7));
    position.setXYZ(i, x * k * 1.35, y * k * 0.8, z * k);
  }
  geometry.computeVertexNormals();
  const uv = geometry.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (position.getX(i) + position.getZ(i) * 0.6) / METRE + a, (position.getY(i) + position.getZ(i) * 0.8) / METRE + b);
  return geometry.rotateX(roll() * 6).rotateY(roll() * 6);
}

/**
 * What is burning, in the hearth's own space: five logs lying across each other,
 * and what has fallen out of them. atmosphere.ts puts its flames in the gaps
 * between these, so whoever else has a fire lays the same one. `sooty` is how
 * much of the light on it comes back, for a fire that is lit harder than this one.
 */
export function burningWood(keep: Keep, { back = 0, roll = dice(4021), sooty = 1 }: { back?: number; roll?: () => number; sooty?: number } = {}): { readonly glowing: THREE.MeshStandardMaterial; readonly wood: THREE.BufferGeometry[] } {
  const wood: THREE.BufferGeometry[] = [];
  const { colour, glow, relief } = charcoal();
  [colour, glow, relief].forEach(keep);
  const burning = (strength: number) =>
    keep(
      new THREE.MeshPhysicalMaterial({
        map: colour,
        normalMap: relief,
        normalScale: new THREE.Vector2(0.75, 0.75),
        emissive: new THREE.Color("#ffffff"),
        emissiveMap: glow,
        emissiveIntensity: strength,
        roughness: 0.94,
        // soot has next to no shine: this near a lamp, what there was came out as a coat of tan
        specularIntensity: sooty,
        vertexColors: true,
      }),
    );
  const glowing = burning(1.1);
  /** Charred, with the ash of it lying on whatever faces up. */
  const charred = (geometry: THREE.BufferGeometry, ash: number) => {
    const normal = geometry.getAttribute("normal");
    const position = geometry.getAttribute("position");
    const tone = new Float32Array(normal.count * 3);
    for (let i = 0; i < normal.count; i++) {
      const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
      const lies = THREE.MathUtils.smoothstep(normal.getY(i) + 0.5 * lumps(x * 0.09, y * 0.1, z * 0.12), 0.45, 1.1) * ash;
      tone.set([0.05 + lies * 0.6, 0.044 + lies * 0.57, 0.04 + lies * 0.54].map((v) => v * IN_THE_FIRE * sooty), i * 3);
    }
    geometry.setAttribute("color", new THREE.BufferAttribute(tone, 3));
    return geometry;
  };
  const log = (r: number, length: number, x: number, y: number, z: number, turn: number, lean: number, seed: number, ash: number, split = 0) => {
    const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(lean, turn, Math.PI / 2, "YXZ")).setPosition(x, y, back + z);
    // its own roll about its length, so no two show the same side
    wood.push(charred(billet(r, length, seed, split).rotateY(seed * 2.1).applyMatrix4(m), ash));
  };
  log(17, 168, 6, 49, 48, 0.05, 0.03, 1, 0.5);
  log(14.5, 156, -8, 45, 96, -0.07, 0, 2, 0.9, 0.5);
  log(12, 132, 10, 74, 70, 0.34, 0.09, 3, 0.35);
  log(8.5, 92, -44, 68, 78, -0.62, -0.18, 5, 0.6, 0.4);
  // and one that burnt through and dropped its end in the ash
  log(9, 54, 74, 27, 116, 0.95, -0.3, 6, 1);
  for (let i = 0; i < 64; i++) {
    // most of them under the grate and between the logs; a few rolled out toward you
    const out = Math.sqrt(roll());
    const turn = roll() * 6.28;
    const low = i % 3 > 0;
    const size = 2.6 + roll() * 4.4;
    wood.push(charred(coal(size, roll), 0.5).translate(Math.cos(turn) * out * (low ? 88 : 66), low ? 18 + roll() * 6 : 36 + roll() * 5, back + 72 + Math.sin(turn) * out * (low ? 44 : 30)));
  }
  return { glowing, wood };
}

export type Hearth = {
  readonly group: THREE.Group;
  /** the coals and the cracks: they breathe with the fire */
  readonly glowing: THREE.MeshStandardMaterial;
};

export function buildHearth(options: {
  scans: Scans;
  keep: Keep;
  /** what the mantel is made of */
  timber: THREE.Material;
  iron: THREE.Material;
  brass: THREE.Material;
  width: number;
  /** z of the wall behind it */
  back: number;
  /** floor to ceiling */
  height: number;
}): Hearth {
  const { scans, keep, timber, iron, brass, width, back, height } = options;
  const group = new THREE.Group();
  const roll = dice(4021);

  const batches = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const add = (geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0) => {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry;
    flat.translate(x, y, z);
    const pieces = batches.get(material);
    if (pieces) pieces.push(flat);
    else batches.set(material, [flat]);
  };

  /* ---------- the brickwork ---------- */
  const brick = keep(finished(scans, "brick", { colour: "#8d5a48", relief: 1.5, extra: { vertexColors: true, side: THREE.DoubleSide, specularIntensity: 0.25 } }));
  const front = back + 116;
  const breast = back + 70;
  const half = MOUTH.w / 2;
  const outer = half + 112;
  const breastHalf = width / 2 + 30;
  const inside = back + 3;
  const lintelTop = MOUTH.h + SOLDIER + 2;
  /** Smoke comes out over the lintel and up the breast; the jambs are black by the fire and clean by the room. */
  const outside: Shade = (x, y, z) => {
    const over = Math.max(0, 1 - Math.abs(x) / (half * 0.95)) ** 0.7 * THREE.MathUtils.smoothstep(y, MOUTH.h - 30, MOUTH.h + 10);
    const within = z < front - 3 && Math.abs(x) < half + 3 ? THREE.MathUtils.smoothstep(front - z, 0, 60) : 0;
    const patchy = 0.94 + 0.1 * lumps(x * 0.03, y * 0.04, z * 0.05);
    // the foot of anything is where the mop and the coal scuttle reach
    const foot = 0.72 + 0.28 * THREE.MathUtils.smoothstep(y, 0, 34);
    // the corners of the mouth are the first thing the fire reaches: sooted, and chipped by every log that was ever swung in
    const arris = Math.abs(Math.abs(x) - half) < 5 && front - z < 5 && y < lintelTop ? 0.05 + 0.4 * Math.max(0, lumps(y * 0.21 + x, y * 0.06, 3)) ** 2 : 1;
    return Math.max(0.03, (1 - 0.6 * over) * (1 - 0.9 * within) * patchy * foot * arris);
  };
  const bricks: THREE.BufferGeometry[] = [];
  const lay = (geometry: THREE.BufferGeometry, shade: Shade = outside) => bricks.push(shaded(geometry, shade, [0.86, 0.95, 1]));
  // each pier, from the wall round its outside corner, across its face, round into the fire
  lay(course([[-outer, breast], [-outer, front], [-half, front], [-half, inside]], 0, lintelTop, -outer - (front - breast)));
  lay(course([[half, inside], [half, front], [outer, front], [outer, breast]], 0, lintelTop, half - (front - inside)));
  // the wall the lintel carries, up to the mantel
  lay(course([[-outer, breast], [-outer, front], [outer, front], [outer, breast]], lintelTop, 216, -outer - (front - breast)));
  // and the breast, all the way up, with its flanks going back to the wall
  const flank = breast - back;
  lay(course([[-breastHalf, back], [-breastHalf, breast], [-outer, breast]], 0, 212, -breastHalf - flank));
  lay(course([[outer, breast], [breastHalf, breast], [breastHalf, back]], 0, 212, outer));
  lay(course([[-breastHalf, back], [-breastHalf, breast], [breastHalf, breast], [breastHalf, back]], 212, height, -breastHalf - flank), (x, y, z) => 0.97 + 0.06 * lumps(x * 0.02, y * 0.02, z * 0.02) - 0.25 * Math.max(0, 1 - Math.abs(x) / 150) * THREE.MathUtils.smoothstep(300 - y, 0, 90));
  // the soldiers, and the mortar behind them
  const joint = 14.6;
  const count = Math.round((MOUTH.w + 34) / joint);
  for (let i = 0; i < count; i++) lay(soldier(i * 7 + 3, (i - (count - 1) / 2) * joint, MOUTH.h + 2 + SOLDIER / 2, front - 3.4, joint - 1.9, SOLDIER - 1.6, 12, roll));
  const mortar = keep(finished(scans, "plaster", { colour: "#6f675c", relief: 1.4, extra: { vertexColors: true } }));
  add(shaded(slab(count * joint, SOLDIER + 1, 10, { ease: 0.5 }), (x) => 0.35 + 0.5 * Math.min(1, Math.abs(x) / half)), mortar, 0, MOUTH.h + 2 + SOLDIER / 2, front - 6.6);
  // an iron bar under them: what actually holds the wall up
  add(slab(count * joint - 4, 2.4, 13, { ease: 0.6 }), iron, 0, MOUTH.h + 1, front - 7);

  /* ---------- inside it ----------
     Black where the smoke goes, spreading as it climbs; paler low down behind
     the fire, where every winter has burnt the soot off again. */
  const burnt: Shade = (x, y) => {
    const spread = 34 + y * 0.72;
    const smoke = 1 - THREE.MathUtils.smoothstep(Math.abs(x) + 9 * lumps(x * 0.06, y * 0.05, 2), spread * 0.62, spread * 1.25);
    const clean = Math.exp(-((x / 62) ** 2) - ((y - 44) / 34) ** 2);
    const climbs = THREE.MathUtils.smoothstep(y, 20, 120);
    return Math.max(0.018, 0.17 * (1 - 0.93 * smoke * (0.45 + 0.55 * climbs)) * (1 - 0.4 * climbs) + 0.2 * clean) * 1.3 * IN_THE_FIRE;
  };
  lay(course([[-half, inside], [half, inside]], 0, MOUTH.h + 60, -half), burnt);
  // the throat of the chimney: a slope of black brick up into the dark
  const throat = new THREE.PlaneGeometry(MOUTH.w, 118, 1, 1).rotateX(Math.PI / 2.35).toNonIndexed();
  lay(throat.translate(0, MOUTH.h + 22, back + 60), () => 0.004);
  // a floor of firebrick, under the ash
  add(slab(MOUTH.w, 2, 116, { ease: 0.5 }), iron, 0, 13.2, back + 58);
  const walls = mergeGeometries(bricks)!;
  bricks.forEach((g) => g.dispose());
  batches.set(brick, [walls]);

  /* ---------- the mantel, and the hearth stone ---------- */
  for (const [w, h, d, y] of [[width - 4, 9, 62, 200.5], [width + 10, 10, 80, 208], [width + 34, 15, 104, 217.5]] as const) {
    add(slab(w, h, d, { ease: 3 }), timber, 0, y, back + 116 + (d - 46) / 2 - 23);
  }
  const slate = keep(finished(scans, "slate", { colour: "#57514f", rough: 4.6, extra: { vertexColors: true } }));
  // the floor right under its front edge is nearer the far side of the stone than a shadow can tell: cast by the near side, no thread of firelight gets under it
  slate.shadowSide = THREE.FrontSide;
  /* Crazy paving, bedded and pointed as one: it used to be two slabs with a
     slot between them that you could see the fire down. The picture is turned a
     little, so that where it comes round again is off the edge of the stone. */
  const stone = slab(width + 20, 14, 176, { ease: 2.6, at: [0, 0, 0] });
  const paving = stone.getAttribute("uv") as THREE.BufferAttribute;
  const [cos, sin] = [Math.cos(0.44), Math.sin(0.44)];
  for (let i = 0; i < paving.count; i++) paving.setXY(i, paving.getX(i) * cos - paving.getY(i) * sin + 0.31, paving.getX(i) * sin + paving.getY(i) * cos + 0.87);
  // walked on and swept in front of the fire, and grey where nobody's foot goes
  add(shaded(stone, (x, y) => 0.95 + 0.06 * lumps(x * 0.02, y, 4)), slate, 0, 6, back + 150);

  /* ---------- the grate ---------- */
  for (let i = 0; i < 7; i++) add(slab(4.4, 5, 78, { ease: 1 }), iron, -78 + i * 26, 29, back + 74);
  for (const z of [back + 40, back + 108]) add(slab(176, 4, 4.4, { ease: 1 }), iron, 0, 25, z);
  for (const x of [-86, 86]) {
    add(slab(6, 48, 6, { ease: 1.5 }), iron, x, 35, back + 112);
    add(slab(6, 30, 6, { ease: 1.5 }), iron, x, 26, back + 38);
    add(slab(5, 5, 76, { ease: 1 }), iron, x, 24, back + 74);
    add(new THREE.SphereGeometry(6.4, 20, 14), brass, x, 64, back + 112);
    add(rod(2.6, 5, 12), brass, x, 58, back + 112);
  }

  /* ---------- what is burning ---------- */
  const { glowing, wood } = burningWood(keep, { back, roll });
  for (const piece of wood) add(piece, glowing);

  /* ---------- the ash ----------
     Weeks of it: a bank under the grate that thins to nothing on the stone. */
  const ash = keep(finished(scans, "plaster", { colour: "#8f8881", relief: 3.2, extra: { vertexColors: true } }));
  const bank = new THREE.PlaneGeometry(MOUTH.w - 2, 150, 58, 38).rotateX(-Math.PI / 2);
  const lie = bank.getAttribute("position") as THREE.BufferAttribute;
  const bankUv = bank.getAttribute("uv") as THREE.BufferAttribute;
  const grey = new Float32Array(lie.count * 3);
  for (let i = 0; i < lie.count; i++) {
    const [x, z] = [lie.getX(i), lie.getZ(i)];
    const rough = lumps(x * 0.06, z * 0.07, 3) + 0.5 * lumps(x * 0.17 + 5, z * 0.21, 8) + 0.3 * lumps(x * 0.5, z * 0.47, 1);
    const pile = Math.exp(-((x / 96) ** 2)) * Math.exp(-(((z + 6) / 44) ** 2));
    // out on the stone it is a dusting with a ragged edge: past that it is under the stone
    const edge = 58 + 16 * lumps(x * 0.045, 1, 6) - Math.abs(x) * 0.08;
    lie.setY(i, 14.4 + pile * 9 + rough * 1.5 * (0.35 + pile) - THREE.MathUtils.smoothstep(z, edge - 22, edge) * 3.4);
    bankUv.setXY(i, x / METRE, z / METRE);
    // white where it burnt out completely, dark where bits of charcoal are still in it
    const dark = 0.62 + 0.3 * rough - 0.34 * pile * Math.max(0, lumps(x * 0.33, z * 0.37, 9));
    const near = IN_THE_FIRE * 1.3 + (1 - IN_THE_FIRE * 1.3) * THREE.MathUtils.smoothstep(z, 10, 80);
    grey.set([dark * near, dark * near * 0.98, dark * near * 0.95], i * 3);
  }
  bank.setAttribute("color", new THREE.BufferAttribute(grey, 3));
  bank.computeVertexNormals();
  add(bank, ash, 0, 0, back + 72);

  for (const [material, pieces] of batches) {
    const mesh = new THREE.Mesh(pieces.length > 1 ? mergeGeometries(pieces)! : pieces[0]!, material);
    if (pieces.length > 1) pieces.forEach((g) => g.dispose());
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
  return { group, glowing };
}
