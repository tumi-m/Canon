import * as THREE from "three";
import { mergeGeometries, mergeVertices, toCreasedNormals } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Fitted, Site } from "./fitout";
import { finished, put, rod, slab, turned } from "./joinery";
import { bareLamp } from "./light";
import { METRE } from "./scans";
import { lightSource } from "./trace";
import { venueById } from "./venues";
import { G, SET, type Standing, type Unit } from "./world";

/**
 * The seed bank: a tunnel blasted into a mountain, sprayed with white concrete
 * and kept at eighteen below. Steel racks of labelled boxes from everywhere,
 * a fat duct, a cooler at the far end, and one warm lamp over the capsule.
 *
 * The cold is in what things are made of, not in the colour of the light:
 * white rock, zinc, frost on the metal, and lamps that are only just blue.
 */

/** three.js is +y up; world.ts is +y down. */
const FLOOR = -G.floorY;

/* ---------- chance, the same every time ---------- */

/** a number from nought to one that belongs to a place */
const speck = (x: number, y: number, z: number): number => {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(z | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
};
const eased = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
/** the same, drifting smoothly from one place to the next. Asked for millions of times: nothing is made and thrown away */
const drift = (x: number, y: number, seed: number): number => {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const u = eased(x - i);
  const v = eased(y - j);
  const low = speck(i, j, seed) * (1 - u) + speck(i + 1, j, seed) * u;
  const high = speck(i, j + 1, seed) * (1 - u) + speck(i + 1, j + 1, seed) * u;
  return low * (1 - v) + high * v;
};
/** drift that meets itself again: twice as many places along as round */
const looped = (u: number, v: number, along: number, seed: number): number => {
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
const cloud = (x: number, y: number, seed: number) =>
  drift(x, y, seed) * 0.55 + drift(x * 2.1 + 7, y * 2.1, seed + 1) * 0.28 + drift(x * 4.3, y * 4.3 + 3, seed + 2) * 0.17;
const smooth = (from: number, to: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
const dice = (seed: number) => {
  let i = 0;
  return () => speck(seed, i++, 77);
};

/* ---------- the rock ---------- */

/**
 * What a blast leaves: faces, each knocked back and tilted its own way. They
 * met in sharp edges once. Sprayed over a hand deep, they meet in soft ones.
 */
function faces(u: number, v: number, seed: number, crisp: number): number {
  const [i, j] = [Math.floor(u), Math.floor(v)];
  let sum = 0;
  let weight = 0;
  for (let a = i - 1; a <= i + 1; a++) {
    for (let b = j - 1; b <= j + 1; b++) {
      const du = u - a - 0.1 - 0.8 * speck(a, b, seed);
      const dv = v - b - 0.1 - 0.8 * speck(a, b, seed + 1);
      const w = Math.exp(-crisp * (du * du + dv * dv));
      const tilt = (n: number) => (speck(a, b, seed + n) - 0.5) * 2.1;
      sum += w * (speck(a, b, seed + 2) - 0.5 + tilt(3) * du + tilt(4) * dv);
      weight += w;
    }
  }
  return sum / Math.max(weight, 1e-6);
}
/** How far back from where it was meant to be the rock is, at a place on it. Never in front. */
const knocked = (u: number, v: number, seed: number): number => {
  const d =
    30 +
    (drift(u / 430, v / 430, seed) - 0.5) * 34 +
    faces(u / 170, v / 150, seed + 10, 46) * 44 +
    faces(u / 72, v / 64, seed + 20, 34) * 14 +
    (cloud(u / 27, v / 27, seed + 30) - 0.5) * 5;
  return d > 5 ? d : 5 * Math.exp((d - 5) / 5);
};

/** The way through the mountain, seen end on, from the floor on the left to the crown: upright walls, an arched roof. */
const ARCH: readonly (readonly [number, number])[] = [
  [-1052, FLOOR - 16], [-1062, -150], [-1064, 40], [-1058, 180], [-1022, 296], [-890, 384], [-620, 432], [-300, 454], [0, 460],
];
const CROWN = new THREE.SplineCurve(
  [...ARCH, ...ARCH.slice(0, -1).reverse().map(([x, y]) => [-x, y] as const)].map(([x, y]) => new THREE.Vector2(x, y)),
);
/** about how high the roof is over a place on the floor */
const roofOver = (x: number) => {
  const i = ARCH.findIndex(([ax]) => ax >= -Math.abs(x));
  const [a, b] = [ARCH[Math.max(0, i - 1)]!, ARCH[Math.max(0, i)]!];
  return b[0] === a[0] ? b[1] : a[1] + ((b[1] - a[1]) * (-Math.abs(x) - a[0])) / (b[0] - a[0]);
};
const BACK_SEED = 400;
/** where the face of the back wall is */
const backWall = (x: number, y: number) => G.backZ - knocked(x, y, BACK_SEED) * 0.8;

/**
 * A photograph laid on a hill by looking straight down on it is dragged out
 * down every slope: on rock, the grit turned to fur. So it is laid the way
 * cloth is, let slip until every point is as far from its neighbours in the
 * picture as it is on the rock.
 */
function settle(position: Float32Array, uv: Float32Array, columns: number, rows: number) {
  const ways = [[1, 0], [0, 1], [1, 1], [-1, 1]] as const;
  const pairs: number[] = [];
  const apart: number[] = [];
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < columns; i++) {
      for (const [di, dj] of ways) {
        if (i + di < 0 || i + di >= columns || j + dj >= rows) continue;
        const [a, b] = [j * columns + i, (j + dj) * columns + i + di];
        pairs.push(a, b);
        const [x, y, z] = [0, 1, 2].map((k) => position[a * 3 + k]! - position[b * 3 + k]!) as [number, number, number];
        apart.push(Math.sqrt(x * x + y * y + z * z) / METRE);
      }
    }
  }
  const pull = new Float32Array(uv.length);
  for (let pass = 0; pass < 36; pass++) {
    pull.fill(0);
    for (let k = 0; k < apart.length; k++) {
      const a = pairs[k * 2]! * 2;
      const b = pairs[k * 2 + 1]! * 2;
      const du = uv[a]! - uv[b]!;
      const dv = uv[a + 1]! - uv[b + 1]!;
      const by = (apart[k]! / Math.max(1e-6, Math.sqrt(du * du + dv * dv)) - 1) * 0.11;
      pull[a]! += du * by; pull[a + 1]! += dv * by;
      pull[b]! -= du * by; pull[b + 1]! -= dv * by;
    }
    for (let k = 0; k < uv.length; k++) uv[k]! += pull[k]!;
  }
}

/** A sheet of rock: `columns` by `rows` of points, each somewhere in the room, with the frost and the dirt on it. */
function rockface(
  columns: number,
  rows: number,
  at: (i: number, j: number) => { x: number; y: number; z: number; u: number; v: number; deep: number },
): THREE.BufferGeometry {
  const count = columns * rows;
  const position = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const colour = new Float32Array(count * 3);
  const deep = new Float32Array(count);
  const spots = [];
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < columns; i++) {
      const k = j * columns + i;
      const p = at(i, j);
      spots.push(p);
      position.set([p.x, p.y, p.z], k * 3);
      deep[k] = p.deep;
      // led astray a little as it goes, so the photograph never lines up with itself
      const [a, b] = [p.u / METRE, p.v / METRE];
      uv.set([a + (drift(a * 0.45, b * 0.45, 51) - 0.5) * 0.5, b + (drift(a * 0.45, b * 0.45, 52) - 0.5) * 0.5], k * 2);
    }
  }
  settle(position, uv, columns, rows);
  for (let k = 0; k < count; k++) {
    const i = k % columns;
    const j = Math.floor(k / columns);
    // hollows keep their shadow; what stands proud is knocked clean
    let round = 0;
    for (const [di, dj] of [[4, 0], [-4, 0], [0, 4], [0, -4], [2, 2], [-2, -2], [2, -2], [-2, 2]] as const) {
      round += deep[Math.min(rows - 1, Math.max(0, j + dj)) * columns + Math.min(columns - 1, Math.max(0, i + di))]! / 8;
    }
    const hollow = Math.max(-1, Math.min(1, (deep[k]! - round) / 9));
    const { x, y, z, u, v } = spots[k]!;
    let shade = (0.7 + 0.17 * cloud(u / 210, v / 210, 61)) * (1 - 0.13 * Math.max(0, hollow) + 0.05 * Math.max(0, -hollow));
    // wet from the mountain, once: it ran down and dried grey
    shade *= 1 - 0.2 * smooth(0.6, 0.8, drift(u / 44, v / 900, 63)) * smooth(0.4, 0.62, cloud(u / 260, v / 260, 64));
    // the splash and the boots, along the foot of the wall
    const foot = smooth(-170, -285, y + (cloud(u / 90, v / 90, 65) - 0.5) * 120);
    shade *= 1 - 0.34 * foot;
    // frost: thickest at the cold end, up in the corners, and wherever the air is still
    const still = 0.26 * smooth(-900, -1560, z) + 0.16 * smooth(250, 420, y) + 0.1 * smooth(700, 1060, Math.abs(x)) * smooth(60, 260, y);
    const frost = smooth(0.6, 0.8, cloud(u / 150, v / 150, 66) + still + 0.12 * Math.max(0, -hollow)) * (1 - foot);
    shade += (1 - shade) * frost;
    colour.set([shade * (1 - 0.012 * foot), shade * (1 - 0.02 * foot), shade * (1 - 0.055 * foot + 0.01 * frost)], k * 3);
  }
  const index = new Uint32Array((columns - 1) * (rows - 1) * 6);
  let n = 0;
  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < columns - 1; i++) {
      const k = j * columns + i;
      // the diagonal taken turn about, so the facets do not all lean one way
      index.set((i + j) % 2 ? [k, k + 1, k + columns, k + 1, k + columns + 1, k + columns] : [k, k + 1, k + columns + 1, k, k + columns + 1, k + columns], n);
      n += 6;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  geometry.setAttribute("color", new THREE.BufferAttribute(colour, 3));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  geometry.computeVertexNormals();
  return geometry;
}

/** The walls and the roof, all of a piece. */
function tunnel(): { rock: THREE.BufferGeometry; columns: number; rows: number } {
  const [from, to] = [G.backZ - 70, G.frontZ + 26];
  const columns = 188;
  const rows = 144;
  const round = CROWN.getSpacedPoints(columns - 1);
  const length = CROWN.getLength();
  const outward = round.map((_, i) => {
    const [a, b] = [round[Math.max(0, i - 1)]!, round[Math.min(columns - 1, i + 1)]!];
    return new THREE.Vector2(a.y - b.y, b.x - a.x).normalize();
  });
  const rock = rockface(columns, rows, (i, j) => {
    const z = from + ((to - from) * j) / (rows - 1);
    const along = (length * i) / (columns - 1);
    const [p, out] = [round[i]!, outward[i]!];
    // the side bookcases stand back into the wall, so where one may be the wall stands back for it
    const behind = smooth(560, 470, Math.abs(z + 760)) * smooth(330, 270, p.y);
    const loose = knocked(z, along, 100);
    const deep = loose + (Math.max(loose, 47 + loose * 0.12) - loose) * behind;
    return { x: p.x + out.x * deep, y: p.y + out.y * deep, z, u: z, v: along, deep };
  });
  return { rock, columns, rows };
}

/** The face they stopped at. */
function face(): THREE.BufferGeometry {
  const [w, h] = [2360, 840];
  const columns = 132;
  const rows = 48;
  return rockface(columns, rows, (i, j) => {
    const x = -w / 2 + (w * i) / (columns - 1);
    const y = FLOOR - 16 + (h * j) / (rows - 1);
    const z = backWall(x, y);
    return { x, y, z, u: x, v: y, deep: G.backZ - z };
  });
}

/* ---------- what is painted or printed ---------- */

function paper(w: number, h: number): CanvasRenderingContext2D {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d context unavailable — the room cannot draw its materials");
  return ctx;
}
function pictured(ctx: CanvasRenderingContext2D, repeat = false): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(ctx.canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  if (repeat) texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  return texture;
}
/** one of the site's own faces */
const typeface = (name: string, otherwise: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim() || otherwise;

const PLACES = [
  "aleppo", "tshwane", "ibadan", "cusco", "hyderabad", "lviv", "tartu", "hobart", "addis ababa", "oaxaca", "suva", "sapporo",
  "nairobi", "izmir", "tashkent", "cochabamba", "los baños", "tunis", "yerevan", "kampala", "dunedin", "lahore", "uppsala", "salta",
  "bamako", "chiang mai", "tbilisi", "lusaka", "akureyri", "arequipa", "windhoek", "thimphu",
] as const;
const PLANTS = [
  "triticum durum", "sorghum bicolor", "oryza glaberrima", "solanum tuberosum", "cicer arietinum", "secale cereale", "hordeum vulgare", "atriplex cinerea",
  "eragrostis tef", "zea mays", "colocasia esculenta", "glycine max", "phaseolus vulgaris", "lens culinaris", "cucumis melo", "chenopodium quinoa",
  "oryza sativa", "olea europaea", "aegilops tauschii", "eleusine coracana", "brassica rapa", "vigna radiata", "avena sativa", "amaranthus caudatus",
  "pennisetum glaucum", "capsicum annuum", "vitis vinifera", "zea mays", "poa pratensis", "lupinus mutabilis", "vigna subterranea", "fagopyrum esculentum",
] as const;

/** The labels, sixty-four to a sheet, and the plates that say which bay is which along the bottom of it. */
const SHEET = { columns: 8, rows: 9, w: 256, h: 128 } as const;
const LABELS = 64;
function labelSheet(): THREE.CanvasTexture {
  const { columns, rows, w, h } = SHEET;
  const ctx = paper(columns * w, rows * h);
  const mono = typeface("--mono", "ui-monospace, monospace");
  const serif = typeface("--serif", "Georgia, serif");
  const stock = ["#e9e6dc", "#e4e4de", "#e8e2cf", "#dfe3e0", "#e6dcc4"];
  const bands = ["#2b3d4f", "#6b2f28", "#2f4a3a", "#3a3a3a", "#8a6a2c"];
  for (let i = 0; i < LABELS; i++) {
    const [x, y] = [(i % columns) * w, Math.floor(i / columns) * h];
    const pick = (n: number) => speck(i, n, 9);
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.clip();
    ctx.fillStyle = stock[i % stock.length]!;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = bands[Math.floor(pick(1) * bands.length)]!;
    if (pick(2) < 0.6) ctx.fillRect(0, 0, w, 13);
    else ctx.fillRect(0, 0, 12, h);
    ctx.fillStyle = "#1d1f20";
    ctx.textBaseline = "alphabetic";
    ctx.font = `700 34px ${mono}`;
    ctx.fillText(PLACES[i % PLACES.length]!, 22, 48, 160);
    ctx.font = `600 24px ${mono}`;
    ctx.textAlign = "right";
    ctx.fillText(String(Math.floor(pick(3) * 899 + 100)), w - 12, 46);
    ctx.textAlign = "left";
    ctx.font = `italic 400 25px ${serif}`;
    ctx.fillText(PLANTS[(i * 5 + (i >> 5)) % PLANTS.length]!, 22, 78, w - 36);
    // bars for a reader, and how many are in the box
    let at = 22;
    while (at < 134) {
      const bar = 1 + Math.floor(speck(i, at, 10) * 3) * 1.5;
      ctx.fillRect(at, 92, bar, 24);
      at += bar + 2 + Math.floor(speck(i, at, 11) * 3) * 1.5;
    }
    ctx.font = `500 17px ${mono}`;
    ctx.fillText(`${Math.floor(pick(4) * 80 + 12) * 10} acc.`, 146, 111);
    // years of damp and thumbs
    const stain = ctx.createRadialGradient(pick(5) * w, pick(6) * h, 4, pick(5) * w, pick(6) * h, 150);
    stain.addColorStop(0, "rgba(96, 82, 52, 0.17)");
    stain.addColorStop(1, "rgba(96, 82, 52, 0)");
    ctx.fillStyle = stain;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }
  // bay plates
  for (let i = 0; i < columns; i++) {
    const [x, y] = [i * w, (rows - 1) * h];
    ctx.fillStyle = "#c9a23a";
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = "#17181a";
    ctx.font = `700 84px ${mono}`;
    ctx.textAlign = "center";
    ctx.fillText(`${"abcd"[i >> 1]} ${(i % 2) + 1}`, x + w / 2, y + 93);
    ctx.textAlign = "left";
  }
  return pictured(ctx);
}

/** Zinc, close to: a crust of crystals, each catching the light its own way. */
function spangle(): { colour: THREE.DataTexture; finish: THREE.DataTexture } {
  const size = 512;
  const cells = 26;
  const colour = new Uint8Array(size * size * 4);
  const finish = new Uint8Array(size * size * 4);
  const wrap = (n: number) => ((n % cells) + cells) % cells;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [u, v] = [(x / size) * cells, (y / size) * cells];
      let near = 9;
      let mine = 0;
      for (let a = Math.floor(u) - 1; a <= u + 1; a++) {
        for (let b = Math.floor(v) - 1; b <= v + 1; b++) {
          const [i, j] = [wrap(a), wrap(b)];
          const d = (u - a - speck(i, j, 1)) ** 2 + (v - b - speck(i, j, 2)) ** 2 * 1.6;
          if (d < near) [near, mine] = [d, speck(i, j, 3)];
        }
      }
      const k = (y * size + x) * 4;
      const c = 214 + mine * 26;
      colour.set([c, c, c, 255], k);
      finish.set([255, 112 + mine * 46, 255, 255], k);
    }
  }
  const made = (data: Uint8Array, space: THREE.ColorSpace) => {
    const texture = new THREE.DataTexture(data, size, size);
    texture.colorSpace = space;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = 8;
    texture.repeat.setScalar(1 / 0.42);
    texture.needsUpdate = true;
    return texture;
  };
  return { colour: made(colour, THREE.SRGBColorSpace), finish: made(finish, THREE.NoColorSpace) };
}

/**
 * The jacket on the duct: foil over lagging, creased where it was dressed round
 * by hand, taped at every seam — and furred white with frost where it is thin.
 * Frost is not metal, so where it lies the finish has to know about it too.
 */
const JACKET = { length: 760, round: 384 } as const;
function jacket(): { colour: THREE.DataTexture; relief: THREE.DataTexture; finish: THREE.DataTexture } {
  const w = 1024;
  const h = 512;
  const height = new Float32Array(w * h);
  const colour = new Uint8Array(w * h * 4);
  const relief = new Uint8Array(w * h * 4);
  const finish = new Uint8Array(w * h * 4);
  const tau = Math.PI * 2;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const k = y * w + x;
      const [u, v] = [x / w, y / h];
      const pull = (looped(u, v, 8, 87) - 0.5) * 0.05;
      const crease = (across: number, seed: number) => 1 - Math.abs(looped(u + pull, v + pull, across, seed) * 2 - 1);
      const seam = Math.abs(((u * 4 + 0.5) % 1) - 0.5) / 4;
      const tape = smooth(0.017, 0.0155, seam);
      const lap = smooth(0.012, 0.011, Math.abs(v - 0.62));
      const patch = looped(u, v, 6, 91) * 0.3 + looped(u, v, 26, 92) * 0.2 + looped(u, v, 90, 93) * 0.22 + looped(u, v, 256, 94) * 0.28;
      // it settles on top, and spreads from the seams
      const furred = 0.8 * smooth(0.42, 0.82, patch + 0.16 * smooth(0.06, 0.0, seam) + 0.17 * Math.sin(v * tau));
      height[k] = (crease(22, 81) ** 9 * 1.1 + crease(50, 82) ** 7 * 0.8 + looped(u, v, 26, 83) * 2.6) * (1 - 0.75 * furred) + tape * 1.2 + lap + furred * (1.4 + drift(x / 5, y / 5, 84) * 1.1);
      const foil = 204 + (looped(u, v, 30, 85) - 0.5) * 24 + tape * 18;
      const shown = foil + (236 - foil) * furred;
      colour.set([shown, shown, shown + 2, 255], k * 4);
      finish.set([255, 124 + looped(u, v, 36, 86) * 34 + (228 - 138) * furred - tape * 14, 150 * (1 - furred), 255], k * 4);
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const at = (i: number, j: number) => height[((j + h) % h) * w + ((i + w) % w)]!;
      const n = new THREE.Vector3(at(x - 1, y) - at(x + 1, y), at(x, y - 1) - at(x, y + 1), 2.4).normalize();
      relief.set([n.x * 127 + 128, n.y * 127 + 128, n.z * 127 + 128, 255], (y * w + x) * 4);
    }
  }
  const made = (data: Uint8Array, space: THREE.ColorSpace) => {
    const texture = new THREE.DataTexture(data, w, h);
    texture.colorSpace = space;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = 8;
    texture.needsUpdate = true;
    return texture;
  };
  return { colour: made(colour, THREE.SRGBColorSpace), relief: made(relief, THREE.NoColorSpace), finish: made(finish, THREE.NoColorSpace) };
}

/** A rack's upright, unrolled: zinc with two rows of slots punched down it, to hang a beam from at any height. */
const UPRIGHT = { width: 17, pitch: 34 } as const;
function punched(): THREE.CanvasTexture {
  const ctx = paper(128, 256);
  ctx.fillStyle = "#c6cacb";
  ctx.fillRect(0, 0, 128, 256);
  for (let i = 0; i < 420; i++) {
    const c = 178 + speck(i, 3, 5) * 46;
    ctx.fillStyle = `rgba(${c}, ${c + 2}, ${c + 3}, 0.35)`;
    ctx.fillRect(speck(i, 1, 5) * 128 - 8, speck(i, 2, 5) * 256 - 8, 6 + speck(i, 4, 5) * 16, 6 + speck(i, 5, 5) * 16);
  }
  for (const x of [38, 90]) {
    for (const y of [40, 168]) {
      ctx.fillStyle = "#e4e7e8";
      ctx.beginPath();
      ctx.roundRect(x - 13, y - 5, 26, 62, 12);
      ctx.fill();
      ctx.fillStyle = "#26292b";
      ctx.beginPath();
      ctx.roundRect(x - 11, y - 5, 22, 57, 10);
      ctx.fill();
    }
  }
  return pictured(ctx, true);
}

/** The dial by the set: how cold it is, on a face with nothing else on it. */
function dialFace(): THREE.CanvasTexture {
  const size = 512;
  const ctx = paper(size, size);
  const mono = typeface("--mono", "ui-monospace, monospace");
  ctx.fillStyle = "#e9e8e2";
  ctx.fillRect(0, 0, size, size);
  ctx.translate(size / 2, size / 2);
  ctx.fillStyle = ctx.strokeStyle = "#1b1c1d";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (let t = -40; t <= 20; t += 1) {
    const a = turnOf(t);
    const [s, c] = [Math.sin(a), -Math.cos(a)];
    const long = t % 10 === 0 ? 34 : t % 5 === 0 ? 24 : 13;
    ctx.lineWidth = t % 10 === 0 ? 6 : t % 5 === 0 ? 4 : 2.4;
    ctx.beginPath();
    ctx.moveTo(s * 226, c * 226);
    ctx.lineTo(s * (226 - long), c * (226 - long));
    ctx.stroke();
    if (t % 10 === 0) {
      ctx.font = `700 46px ${mono}`;
      ctx.fillText(String(t).replace("-", "−"), s * 152, c * 152);
    }
  }
  // where it is meant to stay
  ctx.strokeStyle = "#2f6fa3";
  ctx.lineWidth = 11;
  ctx.beginPath();
  ctx.arc(0, 0, 236, turnOf(-21) - Math.PI / 2, turnOf(-15) - Math.PI / 2);
  ctx.stroke();
  ctx.font = `500 32px ${mono}`;
  ctx.fillText("°c", 0, 104);
  return pictured(ctx);
}
/** round the dial from the top, in radians */
const turnOf = (degrees: number) => ((degrees + 10) / 60) * 1.5 * Math.PI;

/** The way out: a man running for a door. */
function exitSign(): THREE.CanvasTexture {
  const ctx = paper(512, 220);
  ctx.fillStyle = "#0d7a4c";
  ctx.fillRect(0, 0, 512, 220);
  ctx.fillStyle = ctx.strokeStyle = "#eef7f0";
  ctx.fillRect(330, 30, 104, 160);
  ctx.lineCap = ctx.lineJoin = "round";
  ctx.lineWidth = 19;
  ctx.beginPath();
  ctx.arc(284, 48, 16, 0, Math.PI * 2);
  ctx.fill();
  const limb = (...points: readonly [number, number][]) => {
    ctx.beginPath();
    points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
  };
  limb([268, 78], [246, 122]);
  limb([268, 78], [300, 96], [320, 84]);
  limb([264, 80], [232, 76], [214, 98]);
  limb([246, 122], [278, 142], [272, 182]);
  limb([246, 122], [230, 154], [192, 156]);
  // an arrow, the same way
  limb([70, 110], [150, 110]);
  limb([118, 76], [152, 110], [118, 144]);
  return pictured(ctx);
}

/** What feet leave between the door and the room: rubber dragged on paint, and snow off a few boots. */
const TRODDEN = { width: 620, depth: 310 } as const;
function trodden(): THREE.CanvasTexture {
  const ctx = paper(2048, 1024);
  const k = 2048 / TRODDEN.width;
  const roll = dice(23);
  // dirt walked in, most of it by the door: the bottom of the sheet
  for (let i = 0; i < 90; i++) {
    const [x, y] = [1024 + (roll() - 0.5) * 1500 * (0.4 + roll()), 1024 - roll() ** 2 * 900];
    const r = 60 + roll() * 190;
    const spot = ctx.createRadialGradient(x, y, 0, x, y, r);
    spot.addColorStop(0, "rgba(38, 35, 31, 0.1)");
    spot.addColorStop(1, "rgba(38, 35, 31, 0)");
    ctx.fillStyle = spot;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // and it thins out to nothing before the sheet does
  ctx.globalCompositeOperation = "destination-in";
  const fade = ctx.createLinearGradient(0, 0, 0, 700);
  fade.addColorStop(0, "rgba(0, 0, 0, 0)");
  fade.addColorStop(1, "rgba(0, 0, 0, 1)");
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, 2048, 1024);
  const sides = ctx.createLinearGradient(0, 0, 2048, 0);
  for (const [at, much] of [[0, 0], [0.22, 1], [0.78, 1], [1, 0]] as const) sides.addColorStop(at, `rgba(0, 0, 0, ${much})`);
  ctx.fillStyle = sides;
  ctx.fillRect(0, 0, 2048, 1024);
  ctx.globalCompositeOperation = "source-over";
  ctx.lineCap = "round";
  for (let i = 0; i < 46; i++) {
    const [x, y] = [1024 + (roll() - 0.5) * 1300, 130 + Math.sqrt(roll()) * 820];
    const [long, turn, bend] = [40 + roll() * 210, (roll() - 0.5) * 2.6, (roll() - 0.5) * 90];
    const wide = 2 + roll() * 7;
    // a heel comes down, drags, and lifts: strongest in the middle
    for (let t = 0; t < 1; t += 0.04) {
      const at = (q: number) => [x + Math.cos(turn) * long * q - Math.sin(turn) * bend * q * q, y + Math.sin(turn) * long * q + Math.cos(turn) * bend * q * q] as const;
      ctx.strokeStyle = `rgba(20, 20, 21, ${(0.08 + 0.36 * Math.sin(Math.PI * t)) * (0.5 + roll() * 0.5)})`;
      ctx.lineWidth = wide * (0.6 + 0.4 * Math.sin(Math.PI * t));
      ctx.beginPath();
      ctx.moveTo(...at(t));
      ctx.lineTo(...at(t + 0.04));
      ctx.stroke();
    }
  }
  // boots: five bars and a heel to each, fainter the further they have come
  const step = (x: number, y: number, turn: number, left: boolean, much: number) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(turn);
    ctx.scale(left ? -k : k, k);
    ctx.beginPath();
    ctx.ellipse(0.8, -9, 8.6, 17, 0.06, 0, Math.PI * 2);
    ctx.roundRect(-6.2, 11, 13, 14, 5);
    ctx.clip();
    for (let i = -28; i < 28; i += 4.4) {
      ctx.fillStyle = `rgba(226, 232, 235, ${much * (0.35 + roll() * 0.65)})`;
      ctx.beginPath();
      ctx.moveTo(-10, i + 1.8);
      ctx.lineTo(0, i);
      ctx.lineTo(10, i + 1.8);
      ctx.lineTo(10, i + 4.4);
      ctx.lineTo(0, i + 2.6);
      ctx.lineTo(-10, i + 4.4);
      ctx.fill();
    }
    ctx.restore();
  };
  for (let i = 0; i < 9; i++) step(1080 + Math.sin(i * 0.9) * 20 + (i % 2 ? 34 : -34) - i * 16, 990 - i * 118, -0.13 + (roll() - 0.5) * 0.16, i % 2 === 0, 0.66 - i * 0.055);
  for (let i = 0; i < 7; i++) step(930 - (i % 2 ? 30 : -30) - i * i * 9, 960 - i * 112, -0.2 - i * 0.06, i % 2 === 0, 0.42 - i * 0.048);
  return pictured(ctx);
}

/** A line painted on the floor, and driven over. */
function painted(): THREE.CanvasTexture {
  const ctx = paper(64, 1024);
  const image = ctx.createImageData(64, 1024);
  for (let y = 0; y < 1024; y++) {
    for (let x = 0; x < 64; x++) {
      const edge = Math.min(x, 63 - x) + (drift(x / 3, y / 5, 72) - 0.5) * 5;
      const worn = cloud(x / 34, y / 60, 73);
      const chips = drift(x / 3.2, y / 4.4, 74);
      const left = smooth(2, 5, edge) * smooth(0.34, 0.5, worn + (chips - 0.5) * 0.34) * 0.82;
      const c = 0.86 + 0.2 * drift(x / 20, y / 30, 75);
      image.data.set([176 * c, 138 * c, 52 * c, left * 255], (y * 64 + x) * 4);
    }
  }
  ctx.putImageData(image, 0, 0);
  return pictured(ctx, true);
}

/**
 * The filler in a cut between two bays: gone grey, picked at along its edges,
 * and dirty for a hand's breadth either side. It is painted, not a gap: a gap
 * that narrow is thinner than a pixel from across the room, and came and went
 * along its length as a row of dots.
 */
const JOINT = { wide: 20, long: 300 } as const;
function joint(): THREE.CanvasTexture {
  const [w, h] = [64, 1024];
  const ctx = paper(w, h);
  const image = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    const at = (n: number, seed: number) => looped(y / h, 0.3, n, seed);
    const wander = (at(6, 101) - 0.5) * 2.4;
    for (let x = 0; x < w; x++) {
      const off = Math.abs(x - w / 2 + 0.5 - wander) + (looped(y / h, x / w, 128, 102) - 0.5) * 3;
      const filler = smooth(6.6, 4.4, off) * (0.6 + 0.3 * at(16, 103));
      const grime = 0.2 * smooth(30, 4, off) * (0.4 + 0.9 * at(12, 104));
      const c = 40 + 26 * at(24, 105) * filler;
      image.data.set([c, c * 0.99, c * 0.96, (filler + grime * (1 - filler)) * 255], (y * w + x) * 4);
    }
  }
  ctx.putImageData(image, 0, 0);
  return pictured(ctx, true);
}

/** Black off a truck's small hard wheels, laid down a little at a time. */
function rolled(): THREE.CanvasTexture {
  const [w, h] = [32, 1024];
  const ctx = paper(w, h);
  const image = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const edge = smooth(0.5, 9, Math.min(x, w - 1 - x) + (looped(y / h, x / w, 64, 111) - 0.5) * 4);
      const much = smooth(0.42, 0.85, looped(y / h, 0.2, 8, 112)) * (0.35 + 0.65 * looped(y / h, x / w, 64, 113));
      image.data.set([24, 24, 25, edge * much * 88], (y * w + x) * 4);
    }
  }
  ctx.putImageData(image, 0, 0);
  return pictured(ctx, true);
}

/**
 * How shiny a sealed floor is, which is never the same twice: worn dull where
 * it is walked on, wiped in arcs, and dried on in rings where something
 * dripped. Nobody sees it until a lamp is in it.
 */
const SHEEN = 1500;
function sheen(): THREE.CanvasTexture {
  const size = 512;
  const ctx = paper(size, size);
  const image = ctx.createImageData(size, size);
  const n = (u: number, v: number, many: number, seed: number) => looped(u, v * 2, many, seed);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [u, v] = [x / size, y / size];
      const bend = (n(u, v, 6, 151) - 0.5) * 0.12;
      const patch = n(u + bend, v - bend, 8, 152) * 0.5 + n(u - bend, v + bend, 22, 153) * 0.3 + n(u, v, 70, 154) * 0.2;
      // a mop goes one way, and leaves its strings behind it
      const wiped = n(v + bend * 0.5, bend, 60, 155);
      const g = 122 + 118 * smooth(0.3, 0.72, patch) + 34 * (wiped - 0.5);
      image.data.set([255, g, 0, 255], (y * size + x) * 4);
    }
  }
  ctx.putImageData(image, 0, 0);
  for (let i = 0; i < 40; i++) {
    const [x, y, r] = [speck(i, 1, 156) * size, speck(i, 2, 156) * size, 3 + speck(i, 3, 156) ** 2 * 13];
    ctx.strokeStyle = `rgba(255, 235, 0, ${0.2 + 0.4 * speck(i, 4, 156)})`;
    ctx.lineWidth = 0.8 + speck(i, 5, 156);
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * (0.7 + 0.3 * speck(i, 6, 156)), i, 0, Math.PI * 2);
    ctx.stroke();
  }
  const texture = pictured(ctx, true);
  texture.colorSpace = THREE.NoColorSpace;
  texture.repeat.setScalar(METRE / SHEEN);
  return texture;
}

/** Frost on a floor nobody walks on: ferns of it, run together in some places and barely there in others. */
const RIME = 300;
function rime(): THREE.CanvasTexture {
  const size = 1024;
  const ctx = paper(size, size);
  const image = ctx.createImageData(size, size);
  // `looped` goes half as far round as along: the same number both ways, by asking for twice as much
  const n = (u: number, v: number, many: number, seed: number) => looped(u, v * 2, many, seed);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [u, v] = [x / size, y / size];
      const [a, b] = [(n(u, v, 10, 121) - 0.5) * 0.11, (n(u, v, 10, 122) - 0.5) * 0.11];
      const patch = n(u + a, v + b, 6, 123) * 0.4 + n(u + a, v + b, 18, 124) * 0.3 + n(u + b, v + a, 52, 125) * 0.2 + n(u, v, 150, 126) * 0.1;
      const vein = 1 - Math.abs(n(u + a * 1.6, v + b * 1.6, 34, 127) * 2 - 1);
      const grain = 0.82 + 0.18 * n(u, v, 340, 128);
      const alpha = Math.min(1, smooth(0.2, 0.78, patch) * 0.74 + vein ** 6 * 0.1) * grain;
      const c = 206 + 26 * n(u, v, 90, 129);
      image.data.set([c * 0.985, c * 0.995, c, alpha * 255], (y * size + x) * 4);
    }
  }
  ctx.putImageData(image, 0, 0);
  return pictured(ctx, true);
}

/** A plastic box after twenty years of being slid along steel: what it is dyed is laid over this. */
function scuffed(): { colour: THREE.CanvasTexture; finish: THREE.CanvasTexture } {
  const size = 1024;
  const [ctx, gloss] = [paper(size, size), paper(size, size)];
  const roll = dice(131);
  ctx.fillStyle = "#d9d9d8";
  ctx.fillRect(0, 0, size, size);
  gloss.fillStyle = "rgb(255, 128, 0)";
  gloss.fillRect(0, 0, size, size);
  // everything is drawn where it is and again a sheet away each side, so it tiles
  const round = (draw: () => void, on: CanvasRenderingContext2D) => {
    for (const dx of [-size, 0, size]) for (const dy of [-size, 0, size]) {
      on.save();
      on.translate(dx, dy);
      draw();
      on.restore();
    }
  };
  for (let i = 0; i < 60; i++) {
    const [x, y, r] = [roll() * size, roll() * size, 60 + roll() * 190];
    const [pale, much] = [roll() < 0.45, 0.05 + roll() * 0.08];
    for (const on of [ctx, gloss]) {
      const spot = on.createRadialGradient(x, y, 0, x, y, r);
      const c = on === ctx ? (pale ? "255, 255, 255" : "92, 88, 80") : pale ? "255, 200, 0" : "255, 168, 0";
      spot.addColorStop(0, `rgba(${c}, ${on === ctx ? much : much * 4})`);
      spot.addColorStop(1, `rgba(${c}, 0)`);
      round(() => { on.fillStyle = spot; on.fillRect(x - r, y - r, r * 2, r * 2); }, on);
    }
  }
  for (let i = 0; i < 420; i++) {
    // nearly all of them run the way it was pushed
    const [x, y, long] = [roll() * size, roll() * size, 12 + roll() ** 2 * 260];
    const turn = (roll() - 0.5) * (roll() < 0.75 ? 0.24 : 2.6);
    const [dx, dy, bow] = [Math.cos(turn) * long, Math.sin(turn) * long, (roll() - 0.5) * 16];
    const [much, wide] = [0.05 + roll() ** 2 * 0.3, 1 + roll() * 2.2];
    for (const on of [ctx, gloss]) {
      round(() => {
        on.strokeStyle = on === ctx ? `rgba(255, 255, 255, ${much})` : `rgba(255, 215, 0, ${Math.min(1, much * 2.4)})`;
        on.lineWidth = wide;
        on.lineCap = "round";
        on.beginPath();
        on.moveTo(x, y);
        on.quadraticCurveTo(x + dx / 2 + bow, y + dy / 2 + bow, x + dx, y + dy);
        on.stroke();
      }, on);
    }
  }
  const [colour, finish] = [pictured(ctx, true), pictured(gloss, true)];
  finish.colorSpace = THREE.NoColorSpace;
  return { colour, finish };
}

/** The lit face of a fitting: two tubes behind a ribbed sheet, brightest over each. */
function diffuser(): THREE.CanvasTexture {
  const ctx = paper(64, 256);
  const across = ctx.createLinearGradient(0, 0, 64, 0);
  for (const [t, v] of [[0, 120], [0.12, 168], [0.29, 255], [0.46, 196], [0.54, 196], [0.71, 255], [0.88, 168], [1, 120]] as const) {
    across.addColorStop(t, `rgb(${v}, ${v}, ${v})`);
  }
  ctx.fillStyle = across;
  ctx.fillRect(0, 0, 64, 256);
  const along = ctx.createLinearGradient(0, 0, 0, 256);
  for (const [t, a] of [[0, 0.62], [0.05, 0.16], [0.12, 0], [0.88, 0], [0.95, 0.16], [1, 0.62]] as const) along.addColorStop(t, `rgba(0, 0, 0, ${a})`);
  ctx.fillStyle = along;
  ctx.fillRect(0, 0, 64, 256);
  return pictured(ctx);
}

/* ---------- many of one thing ---------- */

/**
 * A tote with its lid shut, in metres, its foot at nothing: tapered, ribbed up
 * its sides, with a deep rim and two flaps that mesh down the middle. There is
 * a good scan of one, but thinned enough to stand forty of them its panels
 * came apart at the seams, and you could see daylight through a box of seed.
 */
function toteShape(): THREE.BufferGeometry {
  const position: number[] = [];
  const colour: number[] = [];
  type Ring = [number, number, number][];
  /** once round it, anticlockwise from above: along the front, up the right, back along the back, down the left */
  const round = (a: number, b: number, r: number, y: number, bend: number, ribs?: { front: readonly number[]; side: readonly number[]; out: number }): Ring => {
    const along = (at: readonly number[], out: number) =>
      at.flatMap((c) => [[c - 0.012, 0], [c - 0.007, out], [c + 0.007, out], [c + 0.012, 0]] as [number, number][]);
    const ring: Ring = [];
    const { front, side, out } = ribs ?? { front: [], side: [], out: 0 };
    const [fronts, sides] = [along(front, out), along(side, out)];
    const corner = (cx: number, cz: number, from: number) => {
      for (let i = 0; i <= bend; i++) {
        const t = from + (Math.PI / 2) * (i / bend);
        ring.push([cx + Math.sin(t) * r, y, cz + Math.cos(t) * r]);
      }
    };
    for (const [t, o] of fronts) ring.push([t, y, b + o]);
    corner(a - r, b - r, 0);
    for (const [t, o] of sides) ring.push([a + o, y, -t]);
    corner(a - r, -b + r, Math.PI / 2);
    for (const [t, o] of fronts) ring.push([-t, y, -b - o]);
    corner(-a + r, -b + r, Math.PI);
    for (const [t, o] of sides) ring.push([-a - o, y, t]);
    corner(-a + r, b - r, Math.PI * 1.5);
    return ring;
  };
  const face = (points: readonly (readonly [number, number, number])[], shade: readonly number[]) => {
    points.forEach((p, i) => {
      position.push(...p);
      colour.push(shade[i]!, shade[i]!, shade[i]!);
    });
  };
  /** rings joined one to the next, each as clean or as dirty as it is said to be */
  const skin = (rings: readonly { ring: Ring; shade: number }[]) => {
    for (let k = 0; k < rings.length - 1; k++) {
      const [low, high] = [rings[k]!, rings[k + 1]!];
      low.ring.forEach((p, i) => {
        const j = (i + 1) % low.ring.length;
        const [q, u, v] = [low.ring[j]!, high.ring[i]!, high.ring[j]!];
        face([p, q, v, p, v, u], [low.shade, low.shade, high.shade, low.shade, high.shade, high.shade]);
      });
    }
  };
  const ribs = { front: [-0.109, 0.109], side: [-0.215, -0.13, -0.045, 0.045, 0.13, 0.215], out: 0.005 };
  const [a0, b0, a1, b1] = [0.147, 0.257, 0.157, 0.272];
  skin([
    { ring: round(a0 - 0.007, b0 - 0.007, 0.016, 0, 3, { ...ribs, out: 0 }), shade: 0.5 },
    { ring: round(a0, b0, 0.016, 0.008, 3, ribs), shade: 0.62 },
    { ring: round(a0 + 0.002, b0 + 0.003, 0.016, 0.07, 3, ribs), shade: 0.86 },
    { ring: round(a1 - 0.001, b1 - 0.001, 0.016, 0.325, 3, ribs), shade: 0.96 },
    { ring: round(a1, b1, 0.016, 0.336, 3, ribs), shade: 0.6 },
  ]);
  // the rim, folded down over the walls, and the lid shut on it
  skin([
    { ring: round(a1 - 0.006, b1 - 0.006, 0.02, 0.3355, 3), shade: 0.45 },
    { ring: round(a1 + 0.011, b1 + 0.011, 0.026, 0.337, 3), shade: 0.85 },
    { ring: round(a1 + 0.0125, b1 + 0.0125, 0.026, 0.339, 3), shade: 1 },
    { ring: round(a1 + 0.0125, b1 + 0.0125, 0.026, 0.379, 3), shade: 1 },
    { ring: round(a1 + 0.009, b1 + 0.009, 0.024, 0.382, 3), shade: 0.5 },
    { ring: round(a1 + 0.009, b1 + 0.009, 0.024, 0.385, 3), shade: 0.5 },
    { ring: round(a1 + 0.0165, b1 + 0.0165, 0.028, 0.3865, 3), shade: 0.9 },
    { ring: round(a1 + 0.018, b1 + 0.018, 0.028, 0.389, 3), shade: 1 },
    { ring: round(a1 + 0.018, b1 + 0.018, 0.028, 0.401, 3), shade: 1 },
    { ring: round(a1 + 0.0155, b1 + 0.0155, 0.026, 0.404, 3), shade: 0.95 },
  ]);
  const cap = round(a1 + 0.0155, b1 + 0.0155, 0.026, 0.404, 3);
  cap.forEach((p, i) => face([[0, 0.404, 0], p, cap[(i + 1) % cap.length]!], [0.55, 0.8, 0.8]));
  const parts = [new THREE.BufferGeometry()];
  parts[0]!.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  parts[0]!.setAttribute("color", new THREE.Float32BufferAttribute(colour, 3));
  const add = (geometry: THREE.BufferGeometry, shade: number) => {
    const loose = geometry.index ? geometry.toNonIndexed() : geometry;
    for (const name of ["uv", "normal"]) loose.deleteAttribute(name);
    loose.setAttribute("color", new THREE.BufferAttribute(new Float32Array(loose.getAttribute("position").count * 3).fill(shade), 3));
    parts.push(loose);
  };
  // two flaps, with the teeth they shut on
  for (const side of [1, -1]) {
    const [far, long, gap] = [a1 + 0.006, b1 + 0.006, 0.0028];
    const flap = new THREE.Shape([new THREE.Vector2(far, -long), new THREE.Vector2(far, long)]);
    const teeth = 7;
    for (let i = 0; i <= teeth * 2; i++) {
      const at = long - (i * long * 2) / (teeth * 2);
      const out = (Math.floor((i + 1) / 2) % 2 ? 1 : -1) * 0.02;
      flap.lineTo((side > 0 ? out : -out) + gap, at);
    }
    const plate = new THREE.ExtrudeGeometry(flap, { depth: 0.0075, bevelThickness: 0.002, bevelSize: 0.0022, bevelSegments: 1, steps: 1 });
    add(plate.rotateX(-Math.PI / 2).rotateY(side > 0 ? 0 : Math.PI).translate(0, 0.4035, 0), 1);
    // and what they hinge on
    for (const z of [-0.2, -0.067, 0.067, 0.2]) add(new THREE.BoxGeometry(0.01, 0.017, 0.055).translate(side * (a1 + 0.0205), 0.394, z), 0.9);
  }
  // a hand's hold under the rim at each end
  for (const side of [1, -1]) {
    add(new THREE.BoxGeometry(0.13, 0.026, 0.004).translate(0, 0.3585, side * (b1 + 0.0126)), 0.2);
    add(new THREE.BoxGeometry(0.15, 0.007, 0.013).translate(0, 0.375, side * (b1 + 0.0155)), 1);
  }
  const whole = toCreasedNormals(mergeGeometries(parts), 0.62);
  for (const part of parts) part.dispose();
  // in metres, on whichever side a face is nearest to
  const [p, n] = [whole.getAttribute("position"), whole.getAttribute("normal")];
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [Math.abs(n.getX(i)), Math.abs(n.getY(i)), Math.abs(n.getZ(i))];
    if (y > x && y > z) uv.set([p.getZ(i), p.getX(i)], i * 2);
    else if (x > z) uv.set([p.getZ(i) + 0.3, p.getY(i) + 0.4], i * 2);
    else uv.set([p.getX(i) + 0.7, p.getY(i) + 0.1], i * 2);
  }
  whole.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return mergeVertices(whole);
}

type Copy = {
  readonly at: THREE.Matrix4;
  readonly dye: THREE.Color;
  /** the way its scan faced when only its front can be seen: 1 as it was, -1 turned about; 0 for all of it */
  readonly seen: 1 | -1 | 0;
};

/**
 * The same thing stood in many places, each dyed its own colour, as one mesh.
 * What is pushed back into a rack shows its front, its top and its sides: the
 * rest is left out. Each has a different stretch of its picture on it, if the
 * picture is one that tiles, and frost on top of it, if it has been here long.
 */
function copies(source: THREE.BufferGeometry, list: readonly Copy[], tiles: boolean): THREE.BufferGeometry {
  const position = source.getAttribute("position");
  const normal = source.getAttribute("normal");
  const uv = source.getAttribute("uv");
  const shade = source.getAttribute("color");
  const index = source.getIndex()!;
  source.computeBoundingBox();
  const { min, max } = source.boundingBox!;
  const [n, c] = [new THREE.Vector3(), new THREE.Vector3()];
  /** which corners are used, seen from each way round, and which triangles they make */
  const kept = new Map<number, { corners: number[]; triangles: number[] }>();
  for (const seen of [1, -1, 0]) {
    const corners: number[] = [];
    const triangles: number[] = [];
    const place = new Map<number, number>();
    for (let t = 0; t < index.count; t += 3) {
      n.set(0, 0, 0);
      const three = [index.getX(t), index.getX(t + 1), index.getX(t + 2)];
      for (const v of three) n.add(c.fromBufferAttribute(normal, v));
      n.normalize();
      // the far end only: a rib down its side has a far side too, and without it is a crack
      const deep = three.reduce((sum, v) => sum + position.getZ(v) / 3, 0);
      const far = seen > 0 ? deep - min.z : max.z - deep;
      const low = three.reduce((sum, v) => sum + position.getY(v) / 3, 0) - min.y;
      if ((n.y < -0.6 && low < 0.05) || (seen && n.z * seen < -0.4 && far < 0.05)) continue;
      for (const v of three) {
        if (!place.has(v)) place.set(v, corners.push(v) - 1);
        triangles.push(place.get(v)!);
      }
    }
    kept.set(seen, { corners, triangles });
  }
  const total = (of: "corners" | "triangles") => list.reduce((sum, { seen }) => sum + kept.get(seen)![of].length, 0);
  const count = total("corners");
  const out = { position: new Float32Array(count * 3), normal: new Float32Array(count * 3), uv: new Float32Array(count * 2), color: new Float32Array(count * 3) };
  const order = new Uint32Array(total("triangles"));
  let [v, i] = [0, 0];
  const turn = new THREE.Matrix3();
  const [dyed, white] = [new THREE.Color(), new THREE.Color(0.8, 0.82, 0.84)];
  list.forEach(({ at, dye, seen }, which) => {
    turn.getNormalMatrix(at);
    const { corners, triangles } = kept.get(seen)!;
    const [du, dv] = tiles ? [speck(which, 1, 141), speck(which, 2, 141)] : [0, 0];
    const iced = 0.05 + 0.3 * speck(which, 3, 141) ** 2;
    for (const k of triangles) order[i++] = k + v;
    for (const k of corners) {
      c.fromBufferAttribute(position, k).applyMatrix4(at).toArray(out.position, v * 3);
      n.fromBufferAttribute(normal, k).applyMatrix3(turn).normalize().toArray(out.normal, v * 3);
      out.uv[v * 2] = uv.getX(k) + du;
      out.uv[v * 2 + 1] = uv.getY(k) + dv;
      dyed.copy(dye);
      if (shade) dyed.multiplyScalar(shade.getX(k)).lerp(white, iced * smooth(0.5, 0.95, n.y));
      dyed.toArray(out.color, v * 3);
      v++;
    }
  });
  const geometry = new THREE.BufferGeometry();
  for (const [name, size] of [["position", 3], ["normal", 3], ["uv", 2], ["color", 3]] as const) geometry.setAttribute(name, new THREE.BufferAttribute(out[name], size));
  geometry.setIndex(new THREE.BufferAttribute(order, 1));
  return geometry;
}

const meshOf = (group: THREE.Group | null): THREE.Mesh | null => {
  let found: THREE.Mesh | null = null;
  group?.traverse((o) => {
    if (!found && (o as THREE.Mesh).isMesh) found = o as THREE.Mesh;
  });
  return found;
};

/* ---------- the building ---------- */

export function fitSeedbank({ scene, world, scans, palette, keep }: Site): Fitted {
  const spot = (key: string): Standing => venueById("seedbank").standing!.find((s) => s.key === key)!;

  /* The shell scene.ts puts up is five flat sheets and a floor. Rock is not
     flat: what they were cut from is kept, and they come away. */
  const shell = scene.children.filter((o): o is THREE.Mesh => (o as THREE.Mesh).geometry?.type === "PlaneGeometry");
  const ground = shell.find((m) => m.rotation.x < -1)!.material as THREE.MeshStandardMaterial;
  const rock = shell.find((m) => m.rotation.x === 0)!.material as THREE.Material;
  for (const mesh of shell) {
    scene.remove(mesh);
    mesh.geometry.dispose();
  }

  /* ---------- materials ---------- */
  const { colour: crystals, finish: crystalFinish } = spangle();
  keep(crystals);
  keep(crystalFinish);
  const zinc = keep(new THREE.MeshStandardMaterial({ map: crystals, roughnessMap: crystalFinish, color: "#b4bbbf", roughness: 1, metalness: 0.7 }));
  /* The same, gone dull in the damp. A bright plate at the edge of a shadow
     catches the lamp in every other pixel. */
  const dulled = keep(new THREE.MeshStandardMaterial({ map: crystals, color: "#8f9699", roughness: 0.85, metalness: 0.15 }));
  const slotted = keep(new THREE.MeshStandardMaterial({ map: keep(punched()), color: "#c8cdd0", roughness: 0.5, metalness: 0.65 }));
  const enamel = keep(finished(scans, "plaster", { colour: "#d3d7d7", relief: 0.12, rough: 0.5 }));
  const orange = keep(finished(scans, "plaster", { colour: "#b4622f", relief: 0.12, rough: 0.55 }));
  const red = keep(finished(scans, "plaster", { colour: "#8e1f18", relief: 0.1, rough: 0.35 }));
  const poured = keep(finished(scans, "poured-wall", { colour: "#b9bcbb", relief: 1.5 }));
  const pine = keep(finished(scans, "worn-timber", { colour: "#ffffff", relief: 1.2, extra: { vertexColors: true } }));
  const rubber = keep(new THREE.MeshStandardMaterial({ color: "#17191a", roughness: 0.75 }));
  const dark = keep(new THREE.MeshStandardMaterial({ color: "#0b0c0c", roughness: 1 }));
  const print = keep(new THREE.MeshStandardMaterial({ map: keep(labelSheet()), roughness: 0.78 }));

  /** cut a piece at a time, hung as one */
  const fixed = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const fix = (geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0, frame?: THREE.Matrix4) => {
    geometry.translate(x, y, z);
    if (frame) geometry.applyMatrix4(frame);
    const loose = geometry.index ? geometry.toNonIndexed() : geometry;
    const pieces = fixed.get(material);
    if (pieces) pieces.push(loose);
    else fixed.set(material, [loose]);
  };
  /** a small thing's edges are smaller than anybody can see: twelve triangles, not a hundred */
  const block = (w: number, h: number, d: number) => {
    const geometry = new THREE.BoxGeometry(w, h, d);
    const uv = geometry.getAttribute("uv");
    [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]].forEach(([u, v], side) => {
      for (let i = side * 4; i < side * 4 + 4; i++) uv.setXY(i, (uv.getX(i) * u!) / METRE + side * 0.31 + w * 0.7, (uv.getY(i) * v!) / METRE + h * 0.9);
    });
    return geometry;
  };
  /** a rod from one place to another */
  const strung = (from: THREE.Vector3, to: THREE.Vector3, radius: number, material: THREE.Material, sides = 8) => {
    const run = to.clone().sub(from);
    const geometry = rod(radius, run.length(), sides);
    geometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), run.normalize()));
    fix(geometry, material, (from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2);
  };
  const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  /** a slotted upright, its foot at nothing */
  const upright = (tall: number, x: number, z: number, frame: THREE.Matrix4) => {
    const post = slab(UPRIGHT.width, tall, 13, { ease: 1.6, at: [0, 0, 0] });
    const [p, uv, n] = [post.getAttribute("position"), post.getAttribute("uv"), post.getAttribute("normal")];
    for (let k = 0; k < p.count; k++) {
      const side = Math.abs(n.getX(k)) > Math.abs(n.getZ(k));
      uv.setXY(k, side ? 0.5 + p.getZ(k) / 60 : p.getX(k) / UPRIGHT.width + 0.5, (p.getY(k) + tall / 2) / UPRIGHT.pitch);
    }
    fix(post, slotted, x, tall / 2 + 3, z, frame);
    fix(block(26, 3, 24), zinc, x, 1.6, z + (z > 0 ? -2 : 2), frame);
  };
  /** what ties a front upright to the one behind it: rungs, and a brace across each gap, turn about */
  const lattice = (from: number, to: number, x: number, deep: number, frame: THREE.Matrix4) => {
    const gaps = Math.max(1, Math.round((to - from) / 110));
    const rung = (to - from) / gaps;
    for (let k = 0; k <= gaps; k++) {
      const y = from + k * rung;
      fix(block(8, 4, deep), zinc, x, y, 0, frame);
      if (k === gaps) continue;
      fix(block(7, 3, Math.hypot(rung, deep) - 6).rotateX(Math.atan2(rung, deep) * (k % 2 ? -1 : 1)), zinc, x + 4, y + rung / 2, 0, frame);
    }
  };
  const dyed = (geometry: THREE.BufferGeometry, colour: THREE.Color) => {
    const count = geometry.getAttribute("position").count;
    const data = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) colour.toArray(data, i * 3);
    geometry.setAttribute("color", new THREE.BufferAttribute(data, 3));
    return geometry;
  };

  /* ---------- the rock, and what holds it up ---------- */
  const { rock: vaulted, columns, rows } = tunnel();
  scene.add(put(vaulted, rock), put(face(), rock));
  // rock bolts: a steel plate and a nut every stride and a half, holding the roof to the mountain
  {
    const position = vaulted.getAttribute("position");
    const normal = vaulted.getAttribute("normal");
    for (let j = 7; j < rows - 4; j += 15) {
      for (let i = 24 + ((j / 15) % 2 < 1 ? 0 : 7); i < columns - 20; i += 15) {
        const k = (j + Math.round(speck(i, j, 31) * 5)) * columns + i + Math.round(speck(i, j, 32) * 4);
        const at = v3(position.getX(k), position.getY(k), position.getZ(k));
        const out = v3(normal.getX(k), normal.getY(k), normal.getZ(k));
        const frame = new THREE.Matrix4().compose(
          at.addScaledVector(out, 1.2),
          new THREE.Quaternion().setFromUnitVectors(v3(0, 0, 1), out).multiply(new THREE.Quaternion().setFromAxisAngle(v3(0, 0, 1), speck(i, j, 33) * 1.2)),
          v3(1, 1, 1),
        );
        fix(block(25, 25, 3), dulled, 0, 0, 0, frame);
        fix(rod(5.4, 6, 6).rotateX(Math.PI / 2), dulled, 0, 0, 4, frame);
        fix(rod(2.6, 15, 8).rotateX(Math.PI / 2), dulled, 0, 0, 6, frame);
      }
    }
  }

  /* The floor: poured in one go, cut into bays, sealed, and walked grey down
     the middle. */
  const [x0, x1, z0, z1] = [-1170, 1170, G.backZ - 90, G.frontZ + 20];
  // off the middle, so that no cut runs from the door straight at the shelf
  const across = [x0, -810, -190, 430, x1];
  const along = [z0, -1310, -690, -70, 550, z1];
  /** how much frost there is at a place: along the walls, most of it at the cold end, and none where feet go */
  const frosted = (x: number, z: number) => {
    const wander = (cloud(x / 120, z / 120, 42) - 0.5) * 330;
    const [side, end] = [1050 - Math.abs(x), z - G.backZ];
    return Math.max(smooth(150 + 90 * smooth(400, -1500, z), 0, side + wander * 0.7), smooth(330, 20, end + wander)) * smooth(G.frontZ, G.frontZ - 260, z);
  };
  {
    const [m, n] = [60, 62];
    const slabbed = new THREE.PlaneGeometry(x1 - x0, z1 - z0, m, n).rotateX(-Math.PI / 2).translate(0, FLOOR, (z0 + z1) / 2);
    const position = slabbed.getAttribute("position");
    const uv = slabbed.getAttribute("uv");
    const colour = new Float32Array(position.count * 3);
    for (let i = 0; i < position.count; i++) {
      const [x, z] = [position.getX(i), position.getZ(i)];
      uv.setXY(i, x / METRE + (drift(x / 700, z / 700, 45) - 0.5) * 0.5, z / METRE);
      const trod = smooth(440, 90, Math.abs(x + 60 + (cloud(z / 300, 3, 44) - 0.5) * 300)) * smooth(-1350, -900, z);
      const shade = (0.72 + 0.5 * cloud(x / 260, z / 260, 41)) * (1 + 0.1 * trod) * (1 - 0.18 * smooth(130, 20, 1050 - Math.abs(x)));
      colour.set([shade, shade * 0.995, shade * 0.985], i * 3);
    }
    slabbed.setAttribute("color", new THREE.BufferAttribute(colour, 3));
    ground.roughnessMap = keep(sheen());
    const floor = put(slabbed, ground);
    floor.castShadow = false;
    scene.add(floor);
  }

  /* On top of the floor, a coat of paint thick: what walks over it, and the
     line you are meant to keep to. */
  let laid = 0;
  const over = (map: THREE.Texture) =>
    keep(new THREE.MeshStandardMaterial({ map: keep(map), roughness: 0.8, transparent: true, depthWrite: false }));
  {
    const boots = put(new THREE.PlaneGeometry(TRODDEN.width, TRODDEN.depth), over(trodden()), 0, FLOOR + 1.5, G.frontZ - 8 - TRODDEN.depth / 2);
    boots.rotation.x = -Math.PI / 2;
    boots.castShadow = false;
    /** a strip laid along the floor from place to place, its picture running along it */
    const ribbon = (points: readonly (readonly [number, number])[], wide: number, repeat: number, y: number, from = 0) => {
      const [position, uv, index]: [number[], number[], number[]] = [[], [], []];
      let gone = from;
      points.forEach(([x, z], i) => {
        const [a, b] = [points[Math.max(0, i - 1)]!, points[Math.min(points.length - 1, i + 1)]!];
        const run = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const [sx, sz] = [(-(b[1] - a[1]) / run) * (wide / 2), ((b[0] - a[0]) / run) * (wide / 2)];
        if (i) gone += Math.hypot(x - points[i - 1]![0], z - points[i - 1]![1]) / repeat;
        position.push(x - sx, FLOOR + y, z - sz, x + sx, FLOOR + y, z + sz);
        uv.push(0, gone, 1, gone);
        if (i) index.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2 - 1, i * 2 + 1, i * 2);
      });
      const strip = new THREE.BufferGeometry();
      strip.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
      strip.setAttribute("normal", new THREE.Float32BufferAttribute(points.flatMap(() => [0, 1, 0, 0, 1, 0]), 3));
      strip.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
      strip.setIndex(index);
      return strip;
    };
    const lay = (pieces: THREE.BufferGeometry[], material: THREE.Material) => {
      const mesh = put(mergeGeometries(pieces), material);
      for (const g of pieces) g.dispose();
      mesh.castShadow = false;
      // in the order they were laid, not in whichever is nearer
      mesh.renderOrder = ++laid;
      scene.add(mesh);
    };
    const cuts = [
      ...across.slice(1, -1).map((x, i) => ribbon([[x, z0], [x, z1]], JOINT.wide, JOINT.long, 0.9, i * 0.37)),
      ...along.slice(1, -1).map((z, i) => ribbon([[x0, z], [x1, z]], JOINT.wide, JOINT.long, 0.9, i * 0.29 + 0.1)),
    ];
    lay(cuts, over(joint()));
    // the way the truck comes, in from the door and off towards the pallet
    const way = new THREE.CatmullRomCurve3([v3(20, 0, 730), v3(60, 0, 420), v3(200, 0, 60), v3(310, 0, -190), v3(372, 0, -330)]).getSpacedPoints(40);
    lay([-29, 29].map((side) => ribbon(way.map((p, i) => {
      const q = way[Math.min(way.length - 1, i + 1)]!.clone().sub(way[Math.max(0, i - 1)]!).normalize();
      return [p.x - q.z * side, p.z + q.x * side] as const;
    }), 7, 700, 1.3, side * 0.013)), over(rolled()));
    lay([ribbon([[-850, -1290], [-850, 560]], 11, 260, 1.7), ribbon([[300, 560], [300, G.frontZ - 40]], 11, 260, 1.7, 0.4)], over(painted()));
    boots.renderOrder = ++laid;
    scene.add(boots);
    // frost, thickest in the corners
    const [m, n] = [54, 60];
    const sheet = new THREE.PlaneGeometry(x1 - x0, z1 - z0, m, n).rotateX(-Math.PI / 2).translate(0, FLOOR + 2.1, (z0 + z1) / 2);
    const [position, uv] = [sheet.getAttribute("position"), sheet.getAttribute("uv")];
    const much = new Float32Array(position.count * 4).fill(1);
    for (let i = 0; i < position.count; i++) {
      const [x, z] = [position.getX(i), position.getZ(i)];
      uv.setXY(i, x / RIME, z / RIME);
      much[i * 4 + 3] = frosted(x, z);
    }
    sheet.setAttribute("color", new THREE.BufferAttribute(much, 4));
    // only where there is any: the rest would be a sheet of nothing, drawn over the whole floor
    const all = sheet.getIndex()!;
    const some: number[] = [];
    for (let t = 0; t < all.count; t += 3) {
      const three = [all.getX(t), all.getX(t + 1), all.getX(t + 2)];
      if (three.some((k) => much[k * 4 + 3]! > 0.004)) some.push(...three);
    }
    sheet.setIndex(some);
    const cold = over(rime());
    cold.vertexColors = true;
    const frost = put(sheet, cold);
    frost.castShadow = false;
    frost.renderOrder = ++laid;
    scene.add(frost);
  }

  /* ---------- the bulkhead, and the door you came in by ---------- */
  {
    const z = G.frontZ;
    // concrete, poured in two lifts against ply
    fix(slab(2360, 370, 60, { ease: 3, grain: "y" }), poured, 0, FLOOR + 185 - 6, z + 30);
    fix(slab(2360, 460, 60, { ease: 3, grain: "y" }), poured, 0, FLOOR + 370 - 6 + 230, z + 31);
    const [w, h] = [250, 446];
    const on = (geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, out: number) => fix(geometry, material, x, FLOOR + y, z - out);
    // the frame, the seal, the leaf
    for (const s of [-1, 1]) on(slab(26, h + 26, 14, { ease: 2 }), zinc, s * (w / 2 + 14), (h + 26) / 2, 6);
    on(slab(w + 54, 26, 14, { ease: 2 }), zinc, 0, h + 13, 6.4);
    on(slab(w, h, 8, { ease: 3 }), rubber, 0, h / 2, 6);
    on(slab(w - 10, h - 16, 22, { ease: 7 }), enamel, 0, h / 2 - 1, 16);
    on(slab(w - 34, 88, 2, { ease: 0.8 }), zinc, 0, 60, 28.4);
    for (const y of [134, h - 92]) {
      on(slab(66, 24, 7, { ease: 3 }), zinc, -w / 2 + 34, y, 30);
      on(rod(9, 34, 16), zinc, -w / 2 - 4, y, 25);
    }
    // the handle: a long lever, the kind you can work in mittens
    on(slab(28, 78, 5, { ease: 3 }), zinc, w / 2 - 34, 204, 29);
    on(rod(5.5, 26, 14).rotateX(Math.PI / 2), zinc, w / 2 - 34, 216, 40);
    on(slab(96, 11, 8, { ease: 3.6 }), rubber, w / 2 - 70, 216, 52);
    // the sign over it
    on(slab(128, 58, 13, { ease: 3 }), enamel, 0, h + 66, 7);
    const lit = keep(lightSource("#ffffff", 1.5, { emissiveMap: keep(exitSign()) }));
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(120, 51), lit);
    sign.position.set(0, FLOOR + h + 66, z - 15.2);
    sign.rotation.y = Math.PI;
    scene.add(sign);
    on(rod(4.6, 260, 12), zinc, 0, h + 222, 7);
    // the switch, and the pipe its wires come down
    on(slab(26, 40, 15, { ease: 3 }), enamel, -w / 2 - 62, 212, 8);
    on(slab(9, 15, 5, { ease: 2 }), rubber, -w / 2 - 62, 212, 17);
    on(rod(4.6, 420, 12), zinc, -w / 2 - 62, 440, 7);
    for (const y of [280, 400, 520]) on(slab(20, 7, 10, { ease: 1.4 }), zinc, -w / 2 - 62, y, 6);
    /* The extinguisher hangs where the door will not hide it. */
    const [ex, ey, eo] = [-w / 2 - 128, 118, 25];
    on(turned([[0, 0], [17, 0], [18, 3], [18, 74], [16, 82], [8, 90], [6, 92], [6, 97], [0, 97]], 32), red, ex, ey - 48, eo);
    on(turned([[0, 0], [8, 0], [8, 9], [4, 12], [0, 12]], 20), zinc, ex, ey + 48, eo);
    on(slab(7, 5, 34, { ease: 1.8 }), rubber, ex, ey + 63, eo + 8);
    on(slab(7, 4, 30, { ease: 1.8 }).rotateX(0.32), rubber, ex, ey + 72, eo + 8);
    on(rod(6.4, 4, 18).rotateX(Math.PI / 2), enamel, ex + 9, ey + 54, eo + 2);
    const hose = new THREE.CatmullRomCurve3([v3(ex - 4, FLOOR + ey + 54, z - eo), v3(ex - 24, FLOOR + ey + 46, z - eo - 4), v3(ex - 27, FLOOR + ey + 6, z - eo - 6), v3(ex - 21, FLOOR + ey - 34, z - eo - 4)]);
    fix(new THREE.TubeGeometry(hose, 24, 3, 8), rubber);
    on(slab(44, 5, 4, { ease: 1.2 }), zinc, ex, ey + 10, 3);
    on(slab(4, 5, 18, { ease: 1.2 }), zinc, ex - 19.5, ey + 10, 12);
    on(slab(4, 5, 18, { ease: 1.2 }), zinc, ex + 19.5, ey + 10, 12);
  }

  /* ---------- lamps ----------
     Four long fittings on rods from the roof, low enough to rake along the
     rock above them: a pair side by side where people work, one further in,
     one at the far end. */
  const glow = keep(lightSource(palette.light, 4.2, { emissiveMap: keep(diffuser()) }));
  // its light is worked out from the lamp in it
  glow.userData["source"] = true;
  for (const [x, z, candela] of [[-350, 390, 280_000], [370, 310, 260_000], [-30, -390, 350_000], [40, -1060, 380_000]] as const) {
    const y = 272;
    const [wide, long] = [58, 238];
    fix(slab(wide, 9, long, { ease: 2 }), enamel, x, y + 8, z);
    for (const s of [-1, 1]) {
      fix(slab(4, 16, long, { ease: 1 }), enamel, x + s * (wide / 2 - 2), y + 1, z);
      fix(slab(wide - 7, 16, 5, { ease: 1 }), enamel, x, y + 1, z + s * (long / 2 - 2.5));
      for (const a of [-1, 1]) strung(v3(x + a * 20, y + 12, z + s * 88), v3(x + a * 20, roofOver(x) + 60, z + s * 88), 1.7, zinc, 6);
      fix(slab(52, 5, 9, { ease: 1.4 }), zinc, x, y + 15, z + s * 88);
    }
    const lit = new THREE.Mesh(new THREE.PlaneGeometry(wide - 9, long - 11), glow);
    lit.rotation.x = Math.PI / 2;
    lit.position.set(x, y - 5, z);
    const lamp = bareLamp({ colour: palette.light, candela, at: v3(x, y - 26, z), size: 46, map: 1024, clear: 34 });
    lamp.shadow.camera.near = 12;
    scene.add(lit, lamp);
  }

  /* ---------- the duct ---------- */
  {
    const [x, y, r] = [-650, 318, 60];
    const [from, to] = [G.backZ - 40, G.frontZ + 6];
    const long = to - from;
    const pipe = new THREE.CylinderGeometry(r, r, long, 44, 120, true).rotateX(Math.PI / 2);
    const position = pipe.getAttribute("position");
    const uv = pipe.getAttribute("uv");
    for (let i = 0; i < position.count; i++) {
      const [px, py, pz] = [position.getX(i), position.getY(i), position.getZ(i)];
      const a = Math.atan2(py, px);
      // lagging is soft: it sags between its straps and is nipped in at each
      const strap = Math.abs((((pz + long / 2) / 190) % 1) - 0.5) * 2;
      const fat = 1 + 0.022 * Math.sin(a * 3 + pz / 60) * drift(pz / 90, a + 9, 71) + 0.045 * (1 - smooth(0.7, 1, strap)) - 0.02;
      position.setXYZ(i, px * fat, py * fat, pz);
      uv.setXY(i, (pz + long / 2) / JACKET.length, uv.getX(i));
    }
    pipe.computeVertexNormals();
    const skin = jacket();
    for (const map of Object.values(skin)) keep(map);
    const foil = keep(
      new THREE.MeshStandardMaterial({
        map: skin.colour, normalMap: skin.relief, roughnessMap: skin.finish, metalnessMap: skin.finish,
        color: "#d9dee0", roughness: 1, metalness: 1, normalScale: new THREE.Vector2(0.8, 0.8),
      }),
    );
    scene.add(put(pipe, foil, x, y, (from + to) / 2));
    // a band round it at every hanger, and a rod either side up to the roof
    for (let z = from + 190; z < to - 20; z += 190) {
      fix(new THREE.CylinderGeometry(r * 1.0, r * 1.0, 9, 48, 1, true).rotateX(Math.PI / 2), zinc, x, y, z);
      for (const s of [-1, 1]) {
        fix(slab(9, 14, 9, { ease: 1.4 }), zinc, x + s * (r + 4), y + 2, z);
        strung(v3(x + s * (r + 4), y, z), v3(x + s * (r + 4), roofOver(x + s * (r + 4)) + 60, z), 1.9, zinc, 6);
      }
    }
    // where it goes through the wall at each end
    for (const [z, d] of [[G.frontZ - 3, 6], [G.backZ - 6, 16]] as const) {
      fix(slab(176, 176, d, { ease: 2 }), zinc, x, y, z);
    }
    // the fan that pushes it: a drum in the line, with its motor box underneath
    const drum = -300;
    fix(turned([[0, 0], [64, 0], [74, 3], [76, 8], [76, 138], [74, 143], [64, 146], [0, 146]], 48).rotateX(Math.PI / 2), enamel, x, y, drum);
    for (const z of [drum + 6, drum + 140]) {
      fix(new THREE.TorusGeometry(77, 4, 8, 56), zinc, x, y, z);
      for (let i = 0; i < 12; i++) fix(rod(2.8, 12, 6).rotateX(Math.PI / 2), zinc, x + Math.cos((i / 12) * Math.PI * 2 + 0.2) * 77, y + Math.sin((i / 12) * Math.PI * 2 + 0.2) * 77, z);
    }
    fix(slab(62, 40, 76, { ease: 4 }), zinc, x, y - 90, drum + 73);
  }

  /* ---------- the cooler, over the bookcase at the far end ---------- */
  {
    const [x, y, z] = [0, 388, G.backZ + 86];
    const [w, h, d] = [500, 106, 116];
    fix(slab(w, h, d, { ease: 4 }), enamel, x, y, z);
    fix(slab(w + 12, 8, d + 26, { ease: 2 }), zinc, x, y - h / 2 - 6, z + 6);
    for (const s of [-1, 1]) {
      fix(slab(5, h + 6, d + 4, { ease: 1.4 }), zinc, x + s * (w / 2 + 2), y, z);
      for (const e of [-1, 1]) strung(v3(x + s * (w / 2 - 30), y + h / 2 - 3, z + e * 40), v3(x + s * (w / 2 - 30), roofOver(200) + 70, z + e * 40), 2.4, zinc, 6);
    }
    const fan = scans.model("fan", 1.02);
    const blades = meshOf(fan);
    for (const at of [-160, 0, 160]) {
      fix(new THREE.CircleGeometry(46, 40), dark, x + at, y, z + d / 2 + 1.6);
      if (!blades) continue;
      const one = blades.clone();
      one.geometry.computeBoundingBox();
      const middle = one.geometry.boundingBox!.getCenter(v3(0, 0, 0));
      one.scale.setScalar(METRE * 1.02);
      one.position.set(x + at, y, z + d / 2 + 15).addScaledVector(middle, -METRE * 1.02);
      scene.add(one);
    }
    // it drips from its tray when it defrosts, and is caught at it
    const drips: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 46; i++) {
      const long = 3 + speck(i, 1, 161) ** 3 * 34;
      const wide = 0.9 + long * 0.055;
      const drip = turned([[0, -long], [0.25, -long * 0.94], [wide * 0.55, -long * 0.45], [wide, -0.5], [wide * 1.3, 1]], 8);
      drips.push(drip.translate(x + (speck(i, 2, 161) - 0.5) * (w - 4), y - h / 2 - 10, z + 6 + (d + 26) / 2 - 2 - speck(i, 3, 161) * 3));
    }
    const ice = put(mergeGeometries(drips), keep(new THREE.MeshPhysicalMaterial({ color: "#dfe8ec", roughness: 0.12, transparent: true, opacity: 0.72, depthWrite: false })));
    for (const g of drips) g.dispose();
    ice.castShadow = false;
    scene.add(ice);
    // what feeds it: two lagged pipes, up and into the rock
    for (const [i, r] of [[0, 7], [1, 11]] as const) {
      const px = x + w / 2 + 16 + i * 30;
      strung(v3(x + w / 2 - 6, y - 20 + i * 34, z), v3(px, y - 20 + i * 34, z), r, rubber, 14);
      fix(new THREE.SphereGeometry(r, 14, 10), rubber, px, y - 20 + i * 34, z);
      strung(v3(px, y - 20 + i * 34, z), v3(px, 540, z), r, rubber, 14);
    }
  }

  /* ---------- a tray of cables down the right-hand side ---------- */
  {
    const [x, y] = [610, 352];
    const [from, to] = [G.backZ - 30, G.frontZ];
    const bottom = block(58, 2, to - from);
    const under = bottom.getAttribute("uv");
    const at = bottom.getAttribute("position");
    for (let i = 0; i < under.count; i++) under.setXY(i, (at.getX(i) / 58) * 3, at.getZ(i) / UPRIGHT.pitch);
    fix(bottom, slotted, x, y, (from + to) / 2);
    for (const s of [-1, 1]) fix(slab(2, 13, to - from, { ease: 0.6 }), zinc, x + s * 29, y + 6, (from + to) / 2);
    for (const [along, r] of [[-17, 4.4], [-7, 3.4], [2, 5.2], [14, 3.8]] as const) fix(rod(r, to - from, 10).rotateX(Math.PI / 2), rubber, x + along, y + 2 + r, (from + to) / 2);
    for (let z = from + 150; z < to; z += 270) {
      fix(slab(78, 5, 8, { ease: 1.4 }), zinc, x, y - 4, z);
      for (const s of [-1, 1]) strung(v3(x + s * 35, y - 6, z), v3(x + s * 35, roofOver(x + s * 35) + 60, z), 1.9, zinc, 6);
    }
  }

  /* ---------- racks, and what is on them ---------- */
  const totes: Copy[] = [];
  const cartons: Copy[] = [];
  const tote = toteShape();
  const carton = meshOf(scans.model("carton"))?.geometry ?? null;
  const roll = dice(5);
  const labels: { at: THREE.Matrix4; w: number; h: number; cell: number }[] = [];
  let next = 0;
  /** how far out the front of a scan is at a height: the furthest of three places across it */
  const proud = (source: THREE.BufferGeometry, side: 1 | -1, y: number) => {
    const p = source.getAttribute("position");
    const index = source.getIndex()!;
    let far = 0;
    const [a, b, c] = [v3(0, 0, 0), v3(0, 0, 0), v3(0, 0, 0)];
    for (let t = 0; t < index.count; t += 3) {
      a.fromBufferAttribute(p, index.getX(t));
      b.fromBufferAttribute(p, index.getX(t + 1));
      c.fromBufferAttribute(p, index.getX(t + 2));
      const area = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
      if (Math.abs(area) < 1e-9) continue;
      for (const x of [-0.1, 0, 0.1]) {
        const u = ((b.x - x) * (c.y - y) - (c.x - x) * (b.y - y)) / area;
        const v = ((c.x - x) * (a.y - y) - (a.x - x) * (c.y - y)) / area;
        if (u >= 0 && v >= 0 && u + v <= 1) far = Math.max(far, (u * a.z + v * b.z + (1 - u - v) * c.z) * side);
      }
    }
    return far;
  };
  // faded: a bank keeps what it is sent, in whatever it was sent in
  const plastics = ["#46545f", "#303336", "#8f9ba0", "#5b7684", "#66786a", "#b4b8b6", "#7c4038"].map((c) => new THREE.Color(c).multiplyScalar(1.35));
  const cards = ["#ffffff", "#e8e2d8", "#d8d8d8", "#f4ead8"].map((c) => new THREE.Color(c));
  const stains = ["#8d7350", "#a08763", "#7c4138", "#7d7362", "#5d6a66"].map((c) => new THREE.Color(c));

  type Kind = "tote" | "carton" | "crate";
  type Lot = { kind: Kind; dye: THREE.Color; scale: THREE.Vector3; flip: 1 | -1; cell: number; left: number };
  const lot = (): Lot => {
    const r = roll();
    const kind: Kind = r < 0.5 ? "tote" : r < 0.8 && carton ? "carton" : "crate";
    const s = METRE * 1.04;
    const pick = <T,>(list: readonly T[]) => list[Math.floor(roll() * list.length)]!;
    const flip = roll() < 0.5 ? 1 : -1;
    if (kind === "tote") return { kind, dye: pick(plastics), scale: v3(s, s, s), flip, cell: next++, left: 1 + Math.floor(roll() * 4) };
    if (kind === "carton") return { kind, dye: pick(cards), scale: v3(s * (0.92 + roll() * 0.24), s * (0.8 + roll() * 0.4), s * 1.08), flip, cell: next++, left: 1 + Math.floor(roll() * 3) };
    return { kind, dye: pick(stains), scale: v3(82 + roll() * 16, 46 + roll() * 22, 104), flip, cell: next++, left: 1 + Math.floor(roll() * 2) };
  };
  const widthOf = (l: Lot) => (l.kind === "tote" ? 0.35 * l.scale.x : l.kind === "carton" ? 0.39 * l.scale.x : l.scale.x);

  const measured = new Map<string, readonly [number, number]>();
  const stuck = (kind: Kind, source: THREE.BufferGeometry, side: 1 | -1, y: number) => {
    const key = `${kind}${side}`;
    const known = measured.get(key) ?? ([proud(source, side, y - 0.05), proud(source, side, y + 0.05)] as const);
    measured.set(key, known);
    return known;
  };

  /** one box, its foot at y and its front face at z, in a rack's own space — or all round it, off one */
  const box = (l: Lot, frame: THREE.Matrix4, x: number, y: number, z: number, whole = false) => {
    const askew = (roll() - 0.5) * 0.055;
    const at = new THREE.Matrix4();
    const label = (w: number, h: number, px: number, py: number, out: number, lean = 0) => {
      const flat = new THREE.Matrix4().makeRotationX(lean).setPosition(px, py, out);
      labels.push({ at: flat.premultiply(at), w, h, cell: (l.cell * 7) % LABELS });
    };
    if (l.kind === "crate") {
      const { x: w, y: h, z: d } = l.scale;
      at.makeRotationY(askew).setPosition(x, y, z - d / 2).premultiply(frame);
      const board = (bw: number, bh: number, bd: number, px: number, py: number, pz: number, shade = 1) =>
        fix(dyed(whole || bw > 60 ? slab(bw, bh, bd, { ease: 1.2 }) : block(bw, bh, bd).toNonIndexed(), l.dye.clone().multiplyScalar(shade)), pine, px, py, pz, at);
      const courses = h > 58 ? 3 : 2;
      const tall = (h - 5) / courses;
      for (let i = 0; i < courses; i++) {
        const py = tall * (i + 0.5);
        const shade = 0.88 + roll() * 0.24;
        board(w - 5, tall - 1.2, 4, 0, py, d / 2 - 2, shade);
        for (const s of [-1, 1]) board(4, tall - 1.2, d - 5, s * (w / 2 - 2), py, 0, shade);
        if (whole) board(w - 5, tall - 1.2, 4, 0, py, -d / 2 + 2, shade);
      }
      for (let i = 0; i < 3; i++) board(w + 1.5, 4, d / 3 - 1, 0, h - 2.5, (i - 1) * (d / 3), 0.92 + roll() * 0.16);
      for (const s of [-1, 1]) board(9, h - 6, 3.4, s * (w / 2 - 10), h / 2 - 2, d / 2 + 1.2, 0.9);
      label(38, 19, 0, h * 0.5, d / 2 + 0.7);
      return;
    }
    const source = l.kind === "tote" ? tote : carton!;
    const s = l.scale;
    source.computeBoundingBox();
    const deep = l.flip > 0 ? source.boundingBox!.max.z : -source.boundingBox!.min.z;
    const turn = new THREE.Matrix4().makeRotationY(l.flip > 0 ? 0 : Math.PI);
    at.makeRotationY(askew).setPosition(x, y - source.boundingBox!.min.y * s.y, z - deep * s.z).premultiply(frame);
    (l.kind === "tote" ? totes : cartons).push({ at: at.clone().multiply(turn).scale(s), dye: l.dye.clone().multiplyScalar(0.9 + roll() * 0.2), seen: whole ? 0 : l.flip });
    // stuck on flat, as near as a battered face allows
    const high = l.kind === "tote" ? 0.2 : 0.25;
    const [below, above] = stuck(l.kind, source, l.flip, high);
    label(l.kind === "tote" ? 36 : 38, l.kind === "tote" ? 18 : 19, (roll() - 0.5) * 6, high * s.y, ((below + above) / 2) * s.z + 1, Math.atan2((below - above) * s.z, 0.1 * s.y) * -1);
  };

  const LEVELS = [20, 140, 260, 380, 496] as const;
  const rack = (key: string, bays: number, bay: number) => {
    const { x, z, rot, width: w, depth: d } = spot(key);
    const frame = new THREE.Matrix4().makeRotationY((rot * Math.PI) / 180).setPosition(x, FLOOR, z);
    const tall = 512;
    const step = (w - UPRIGHT.width) / bays;
    for (let i = 0; i <= bays; i++) {
      const px = -w / 2 + UPRIGHT.width / 2 + i * step;
      for (const s of [-1, 1]) upright(tall, px, s * (d / 2 - 7), frame);
      lattice(44, 484, px, d - 26, frame);
    }
    for (let i = 0; i < bays; i++) {
      const mid = -w / 2 + UPRIGHT.width / 2 + (i + 0.5) * step;
      const clear = step - UPRIGHT.width;
      LEVELS.forEach((y, level) => {
        for (const s of [-1, 1]) {
          fix(slab(clear - 5, 15, 7, { ease: 1.6 }), orange, mid, y - 10, s * (d / 2 - 6), frame);
          for (const e of [-1, 1]) {
            fix(block(3.4, 26, 15), orange, mid + e * (clear / 2 - 2), y - 12, s * (d / 2 - 7), frame);
            fix(block(20, 24, 2.6), orange, mid + e * (clear / 2 + 5.5), y - 12, s * (d / 2 + 0.8), frame);
          }
        }
        fix(block(clear - 2, 2, d - 5), zinc, mid, y - 1.2, 0, frame);
        // stock it, a lot at a time, and leave a gap where something was taken out
        let at = mid - clear / 2 + 5;
        const end = mid + clear / 2 - 3;
        let l = lot();
        while (true) {
          if (l.left-- <= 0) l = lot();
          const wide = widthOf(l);
          if (at + wide > end) break;
          if (roll() > 0.055) {
            const lift = l.kind === "tote" ? 0.415 * l.scale.y : l.kind === "carton" ? 0.35 * l.scale.y : l.scale.y;
            const front = d / 2 - 1 - roll() * 7;
            box(l, frame, at + wide / 2, y, front);
            // low things go two high, where there is the headroom
            if (lift < 54 && level < 4 && roll() < 0.6) box({ ...l, cell: next++ }, frame, at + wide / 2 + (roll() - 0.5) * 3, y + lift + 0.4, front - roll() * 4);
          }
          at += wide + 2.5 + roll() * 5;
        }
        // which shelf this is
        if (level > 0) labels.push({ at: new THREE.Matrix4().setPosition(mid - clear / 2 + 40, y - 10, d / 2 - 1.2).premultiply(frame), w: 26, h: 13, cell: LABELS + ((bay + i) % SHEET.columns) });
      });
    }
  };
  rack("rack-left", 2, 0);
  rack("rack-front", 2, 2);
  rack("rack-back", 2, 4);

  /* ---------- the shelves the canon is on ----------
     The same steel, painted, with the same feet and slots: scene.ts knows only
     how to build a bookcase, so what it builds here is made of nothing (see
     fabricOf) and this stands exactly where it would have. */
  const shelving = (unit: Unit) => {
    const { width: w, height: h, rows: tiers } = unit;
    const frame = new THREE.Matrix4().makeRotationY((unit.rot * Math.PI) / 180).setPosition(unit.fx, FLOOR, unit.fz);
    const deep = 150;
    /** the middle of it, up from the floor: everything on it is measured from there */
    const middle = G.floorY - unit.fy;
    const top = middle + h / 2;
    const foot = middle - h / 2;
    for (const s of [-1, 1]) {
      for (const e of [-1, 1]) upright(top + 30, (s * w) / 2, e * (deep / 2 - 6.5), frame);
      lattice(30, top - 6, (s * w) / 2, deep - 24, frame);
    }
    const clear = w - UPRIGHT.width;
    const deck = (y: number, thick: number) => {
      fix(block(clear, 2, deep - 14), zinc, 0, y - 1, -2, frame);
      for (const s of [-1, 1]) {
        fix(slab(clear - 3, thick, 7, { ease: 1.6 }), enamel, 0, y - thick / 2, s * (deep / 2 - 4), frame);
        for (const e of [-1, 1]) fix(block(19.4, thick + 9, 2.4), enamel, e * (w / 2), y - thick / 2 - 2, s * (deep / 2 + 1.4), frame);
      }
    };
    // where the bottom of a case is, and each board that was under one
    deck(foot + 8, 16);
    for (let r = 1; r < tiers; r++) deck(foot + (h / tiers) * r + 6, 12);
    deck(top + 8, 16);
    // a brace corner to corner behind it, so it cannot lean
    for (const s of [-1, 1]) {
      const [across, up] = [clear, h - 20];
      const strap = block(Math.hypot(across, up), 6, 1.6).rotateZ(s * Math.atan2(up, across));
      fix(strap, zinc, 0, middle, -deep / 2 + 1.5 + s, frame);
    }
    /* A plate across it below the shelves, for its name. It laps the beam
       above: a slit between them would break into dashes from the door. */
    const [high, low] = [foot - 4, Math.max(5, foot - 104)];
    fix(slab(clear - 1, high - low, 7.6, { ease: 1.8 }), enamel, 0, (high + low) / 2, deep / 2 + 4.2, frame);
    for (const s of [-1, 1]) for (const y of [high - 10, low + 10]) fix(rod(3, 2, 6).rotateX(Math.PI / 2), zinc, s * (clear / 2 - 9), y, deep / 2 + 8.8, frame);
    /* Where there is height for one, a locker under that. scene.ts hangs a
       bookcase's cupboard knobs there, and its doors are cut to meet them. */
    const lid = foot - 126;
    if (lid > 46) {
      fix(slab(clear - 2, foot - 122, deep + 10, { ease: 2 }), enamel, 0, 14 + (foot - 122) / 2, 5.5, frame);
      const doors = Math.max(2, Math.round(w / 165));
      const wide = (w + 16) / doors;
      for (let i = 0; i < doors; i++) {
        const [from, to] = [Math.max(-clear / 2 + 1, -(w + 16) / 2 + wide * i + 2), Math.min(clear / 2 - 1, -(w + 16) / 2 + wide * (i + 1) - 2)];
        const [x, y] = [(from + to) / 2, 26 + lid / 2 - 3];
        fix(slab(to - from, lid + 4, 5, { ease: 1.8 }), enamel, x, y, deep / 2 + 15, frame);
        // air has to get at what is in it
        for (let k = 0; k < 4; k++) fix(slab((to - from) * 0.42, 3, 2.4, { ease: 1 }), rubber, x + (i % 2 ? 1 : -1) * wide * 0.12, y + lid / 2 - 12 - k * 7, deep / 2 + 16.9, frame);
      }
    }
    return { frame, top: top + 8, clear, deep };
  };
  for (const unit of world.units) {
    if (unit.furniture !== "shelf") continue;
    const { frame, top, clear, deep } = shelving(unit);
    const stock = (y: number, high: number, gaps: number) => {
      let at = -clear / 2 + 6 + roll() * 30;
      let l = lot();
      while (true) {
        if (l.left-- <= 0) l = lot();
        const lift = l.kind === "tote" ? 0.415 * l.scale.y : l.kind === "carton" ? 0.35 * l.scale.y : l.scale.y;
        if (lift > high) { l = lot(); continue; }
        const wide = widthOf(l);
        if (at + wide > clear / 2 - 4) break;
        if (roll() > gaps) box(l, frame, at + wide / 2, y, deep / 2 - 9 - roll() * 9);
        at += wide + 3 + roll() * 6;
      }
    };
    // something on top of it, if there is anywhere between it and the rock
    if (unit.rot && top < 500) stock(top + 0.4, 90, 0.4);
  }

  /* ---------- what came in this week: a pallet of it, and the truck it came on ---------- */
  {
    const { x, z, rot } = spot("pallet");
    const frame = new THREE.Matrix4().makeRotationY((rot * Math.PI) / 180).setPosition(x, FLOOR, z);
    const bare = new THREE.Color("#a38a66");
    const plank = (w: number, h: number, d: number, px: number, py: number, pz: number) =>
      fix(dyed(slab(w, h, d, { ease: 1.2 }), bare.clone().multiplyScalar(0.8 + roll() * 0.35)), pine, px, py, pz, frame);
    for (const pz of [-63, 0, 63]) {
      plank(217, 4, 18, 0, 2.2, pz);
      for (const px of [-95, 0, 95]) plank(26, 14, 18, px, 11.4, pz);
    }
    for (const px of [-95, 0, 95]) plank(26, 4, 145, px, 20.6, 0);
    for (const pz of [-61, -31, 0, 31, 61]) plank(217, 4, pz === 0 || Math.abs(pz) === 61 ? 26 : 18, 0, 24.8, pz);
    const s = METRE * 1.04;
    const on = (kind: Kind, dye: THREE.Color, scale: THREE.Vector3, px: number, py: number, pz: number, flip: 1 | -1 = 1) =>
      box({ kind, dye, scale, flip, cell: next++, left: 1 }, frame, px, py, pz, true);
    const top = 27.2;
    on("tote", plastics[0]!, v3(s, s, s), -72, top, 60);
    on("tote", plastics[0]!, v3(s, s, s), -3, top, 62, -1);
    on("tote", plastics[2]!, v3(s, s, s), 66, top, 58);
    on("carton", cards[0]!, v3(s * 1.02, s * 0.95, s * 1.02), -66, top + 78.6, 52);
    on("tote", plastics[1]!, v3(s, s, s), 8, top + 78.6, 60);
    on("crate", stains[2]!, v3(88, 54, 104), 72, top + 78.6, 50);
  }
  {
    const { x, z, rot } = spot("hand-truck");
    const truck = scans.model("hand-truck");
    if (truck) {
      truck.position.set(x, FLOOR, z);
      truck.rotation.y = (rot * Math.PI) / 180;
      truck.children.forEach((c) => c.position.set(0, 0, -0.25));
      scene.add(truck);
    }
  }

  {
    const { colour, finish } = scuffed();
    const plastic = keep(new THREE.MeshStandardMaterial({ map: keep(colour), roughnessMap: keep(finish), roughness: 0.92, vertexColors: true }));
    const totesMesh = put(copies(tote, totes, true), plastic);
    tote.dispose();
    scene.add(totesMesh);
    const scanned = meshOf(scans.model("carton"));
    if (carton && scanned && cartons.length) {
      const card = keep((scanned.material as THREE.MeshStandardMaterial).clone());
      card.vertexColors = true;
      scene.add(put(copies(carton, cartons, false), card));
    }
  }

  /* ---------- the warm lamp, over the capsule ---------- */
  {
    const [x, y] = [-545, 66];
    const z = Math.max(backWall(x, y), backWall(x - 20, y - 20), backWall(x + 20, y + 20)) + 3;
    fix(slab(74, 92, 5, { ease: 2 }), zinc, x, y - 6, z);
    strung(v3(x, y + 38, z + 5), v3(x, 470, z + 5), 4.4, zinc, 12);
    const size = 1.35;
    const fitting = scans.model("caged-lamp", size);
    const lit = meshOf(fitting);
    if (fitting && lit) {
      const material = keep((lit.material as THREE.MeshStandardMaterial).clone());
      material.emissive.set("#ffb469");
      material.emissiveIntensity = 7;
      material.toneMapped = false;
      material.userData["source"] = true;
      lit.material = material;
      lit.position.set(-0.5, 0, 0);
      lit.castShadow = false;
      fitting.position.set(x, y - 12, z + 2.5);
      scene.add(fitting);
    }
    const lamp = bareLamp({ colour: "#ffb976", candela: 36_000, at: v3(x, y + 22, z + 34), size: 13, map: 512, clear: 30 });
    lamp.shadow.camera.near = 8;
    scene.add(lamp);
  }

  /* ---------- what tells you how cold it is, by the set ---------- */
  {
    const [x, y, z] = [G.roomX - 6, 20, 505];
    const frame = new THREE.Matrix4().makeRotationY(-Math.PI / 2).setPosition(x, y, z);
    fix(slab(210, 250, 4, { ease: 1.4 }), zinc, 0, 0, 0, frame);
    for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
      fix(rod(6, 90, 10).rotateX(Math.PI / 2), zinc, a * 88, b * 108, -46, frame);
      fix(rod(9, 2, 18).rotateX(Math.PI / 2), zinc, a * 88, b * 108, 2.6, frame);
      fix(rod(6, 6, 6).rotateX(Math.PI / 2), zinc, a * 88, b * 108, 6, frame);
    }
    const r = 58;
    fix(turned([[0, 0], [r + 5, 0], [r + 6, 3], [r + 6, 12], [r + 3, 15], [r, 14.5], [r - 1, 9], [0, 9]], 56).rotateX(Math.PI / 2), zinc, -28, 38, 2, frame);
    const dial = put(new THREE.CircleGeometry(r - 1, 56), keep(new THREE.MeshPhysicalMaterial({ map: keep(dialFace()), roughness: 0.6, clearcoat: 1, clearcoatRoughness: 0.03 })));
    dial.applyMatrix4(new THREE.Matrix4().makeTranslation(-28, 38, 12.6).premultiply(frame));
    dial.castShadow = false;
    scene.add(dial);
    const needle = keep(new THREE.MeshStandardMaterial({ color: "#a5281c", roughness: 0.5 }));
    const lean = new THREE.Matrix4().makeRotationZ(-turnOf(-18));
    lean.setPosition(-28, 38, 14.4).premultiply(frame);
    const arm = new THREE.Group();
    arm.applyMatrix4(lean);
    const hand = put(mergeGeometries([slab(2.6, 60, 1.2, { ease: 0.4 }).translate(0, 19, 0), rod(5, 2.4, 20).rotateX(Math.PI / 2).toNonIndexed()]), needle);
    arm.add(hand);
    scene.add(arm);
    // the switchgear beside it, and the pipe its wires come down
    fix(slab(62, 94, 26, { ease: 3 }), enamel, 62, 44, 16, frame);
    fix(slab(54, 86, 3, { ease: 1.4 }), enamel, 62, 44, 30, frame);
    fix(slab(5, 17, 6, { ease: 1.6 }), rubber, 40, 44, 34, frame);
    fix(slab(44, 60, 20, { ease: 3 }), enamel, 62, -62, 13, frame);
    fix(rod(9, 8, 20).rotateX(Math.PI / 2), rubber, 62, -52, 26, frame);
    fix(slab(5, 20, 7, { ease: 1.6 }), rubber, 62, -52, 32, frame);
    fix(rod(5, 190, 12), zinc, 62, 180, 12, frame);
    fix(rod(4, 60, 12), zinc, 62, -18, 12, frame);
  }

  /* ---------- how the noticeboard hangs on a wall that is not flat ---------- */
  {
    const { fx, fy, fz, rot, width: w, height: h } = world.board;
    const frame = new THREE.Matrix4().makeRotationY((rot * Math.PI) / 180).setPosition(fx, -fy, fz);
    fix(slab(w, h, 10, { ease: 1.4 }), zinc, 0, 0, 0, frame);
    for (const s of [-1, 1]) {
      fix(slab(13, h + 6, 9, { ease: 2.4 }), enamel, s * (w / 2 - 3.5), 0, 5, frame);
      fix(slab(w - 6, 13, 9, { ease: 2.4 }), enamel, 0, s * (h / 2 - 3.5), 4.8, frame);
    }
  }
  for (const z of [590 - 84, 590 + 84]) {
    fix(slab(9, 236, 9, { ease: 1.4 }), zinc, -G.roomX - 0.6, 40, z);
    for (const y of [40 - 106, 40 + 106]) {
      fix(rod(4, 84, 8).rotateZ(Math.PI / 2), zinc, -G.roomX - 44, y, z);
      fix(rod(6.5, 5, 6).rotateZ(Math.PI / 2), zinc, -G.roomX + 6, y, z);
    }
  }

  /* ---------- the capsule's own fittings: a lid, and what keeps it down ---------- */
  {
    const { fx, fz, rot, width: w, height: h } = world.capsule;
    const frame = new THREE.Matrix4().makeRotationY((rot * Math.PI) / 180).setPosition(fx, FLOOR, fz);
    fix(slab(w, h - 8, 176, { ease: 6 }), enamel, 0, h / 2 + 4, 0, frame);
    fix(slab(w + 3, 5, 179, { ease: 1.2 }), rubber, 0, h * 0.72, 0, frame);
    for (const s of [-1, 1]) {
      for (const e of [-1, 1]) for (const y of [16, h - 8]) fix(slab(26, 26, 26, { ease: 4 }), zinc, s * (w / 2 - 10.5), y, e * 77.5, frame);
      // draw latches across the seam, and a handle at each end
      fix(slab(17, 44, 5, { ease: 1.6 }), zinc, s * w * 0.15, h * 0.72, 92.5, frame);
      fix(slab(11, 20, 5, { ease: 1.6 }), zinc, s * w * 0.15, h * 0.72 + 4, 96, frame);
      for (const e of [-1, 1]) fix(slab(12, 10, 10, { ease: 2 }), zinc, s * (w / 2 + 6), h * 0.5, e * 34, frame);
      fix(rod(3.6, 74, 12).rotateX(Math.PI / 2), zinc, s * (w / 2 + 11), h * 0.5, 0, frame);
    }
  }

  /* ---------- the cabinet under the set: drawers, for the small stuff ---------- */
  {
    const { x: middle, z, length: long } = world.set;
    const [front, back, high] = [middle + 6 - 78, middle + 6 + 78, SET.sideboard];
    const [x, deep] = [(front + back) / 2, back - front];
    fix(slab(deep, high - 20, long, { ease: 2.4 }), enamel, x, FLOOR + 14 + (high - 20) / 2, z);
    fix(slab(deep + 9, 6, long + 12, { ease: 2 }), zinc, x - 3, FLOOR + high - 3, z);
    // set back under it, so it stands in its own shadow
    fix(slab(deep - 24, 15, long - 24, { ease: 1 }), rubber, x + 6, FLOOR + 7.5, z);
    const [wide, tall] = [long / 4, (high - 24) / 3];
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 3; j++) {
        const [cy, cz] = [FLOOR + 16 + (j + 0.5) * tall, z - long / 2 + (i + 0.5) * wide];
        fix(slab(5, tall - 3.6, wide - 4, { ease: 1.8 }), enamel, front - 2.4, cy, cz);
        fix(slab(5, 4, 46, { ease: 1.6 }), zinc, front - 10, cy + 7, cz);
        for (const s of [-1, 1]) fix(slab(6, 4, 4, { ease: 1.2 }), zinc, front - 7, cy + 7, cz + s * 20);
        // what is in it, on a card in a holder
        labels.push({ at: new THREE.Matrix4().makeRotationY(-Math.PI / 2).setPosition(front - 5.3, cy - 12.5, cz), w: 26, h: 13, cell: (i * 11 + j * 5 + 3) % LABELS });
      }
    }
  }

  /* ---------- labels, all on one sheet ---------- */
  {
    const geometry = new THREE.BufferGeometry();
    const n = labels.length;
    const position = new Float32Array(n * 12);
    const normal = new Float32Array(n * 12);
    const uv = new Float32Array(n * 8);
    const index: number[] = [];
    const p = v3(0, 0, 0);
    labels.forEach(({ at, w, h, cell }, i) => {
      const [cx, cy] = [cell % SHEET.columns, Math.floor(cell / SHEET.columns)];
      const out = v3(0, 0, 1).transformDirection(at);
      [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([a, b], k) => {
        p.set((a! * w) / 2, (b! * h) / 2, 0).applyMatrix4(at).toArray(position, i * 12 + k * 3);
        out.toArray(normal, i * 12 + k * 3);
        uv.set([(cx + (a! + 1) / 2) / SHEET.columns, 1 - (cy + (1 - b!) / 2) / SHEET.rows], i * 8 + k * 2);
      });
      index.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
    });
    geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
    geometry.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
    geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    geometry.setIndex(index);
    const sheet = put(geometry, print);
    sheet.castShadow = false;
    scene.add(sheet);
  }

  for (const [material, pieces] of fixed) {
    const mesh = put(mergeGeometries(pieces), material);
    scene.add(mesh);
    for (const g of pieces) g.dispose();
  }

  return {};
}
