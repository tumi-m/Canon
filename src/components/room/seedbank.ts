import * as THREE from "three";
import { mergeGeometries, mergeVertices, toCreasedNormals } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Fitted, Site } from "./fitout";
import { finished, put, rod, slab, turned } from "./joinery";
import { bareLamp } from "./light";
import { bared, cloud, crust, dice, drift, FAR_END, gathered, heap, looped, roofOver, sleeve, smooth, solid, speck, spray, thinning, tunnel } from "./rock";
import { METRE } from "./scans";
import { lightSource } from "./trace";
import { G, SET, type Standing, type Unit } from "./world";

/**
 * The seed bank: a tunnel driven into a mountain (rock.ts), sprayed white and
 * kept at eighteen below. You come in by a blast door and stand at the head of
 * the middle aisle, between steel racks of boxes from everywhere, with the
 * canon across the end of it. Behind that is a grille, locked, and behind the
 * grille the racks go on as far as there are lamps to see them by.
 *
 * The cold is in what things are made of, not in the colour of the light:
 * white rock, zinc, frost where the cooler breathes on things, and lamps that
 * are only just blue. One lamp in it is warm, and it hangs over the capsule.
 */

/** three.js is +y up; world.ts is +y down. */
const FLOOR = -G.floorY;
/** where the grille is, and where what blows the cold in hangs */
const GRILLE = -1440;
const COOLER = new THREE.Vector3(560, 474, -1330);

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

/** The labels, sixty-four to a sheet; the plates that say which bay is which under those; and along the bottom of it, figures. */
const SHEET = { columns: 8, rows: 10, w: 256, h: 128 } as const;
const LABELS = 64;
/**
 * Where a label's number goes, and how wide each figure of it is. Places and
 * plants can come round again. A number is what a thing in here is called, so
 * there is one of each: it is put on afterwards, a figure at a time.
 */
const NUMBER = { x: 148, y: 88, figures: 4, w: 24, h: 30 } as const;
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
    ctx.fillText(PLACES[i % PLACES.length]!, 22, 48, w - 36);
    ctx.font = `italic 400 25px ${serif}`;
    ctx.fillText(PLANTS[(i * 5 + (i >> 5)) % PLANTS.length]!, 22, 78, w - 36);
    // bars for a reader, and how many are in the box
    let at = 22;
    while (at < 128) {
      const bar = 1 + Math.floor(speck(i, at, 10) * 3) * 1.5;
      ctx.fillRect(at, 92, bar, 24);
      at += bar + 2 + Math.floor(speck(i, at, 11) * 3) * 1.5;
    }
    // one nobody will get near enough to read has its number printed on it
    for (let k = 0; k < NUMBER.figures; k++) figure(ctx, mono, Math.floor(speck(i, k, 12) * 10), NUMBER.x + k * NUMBER.w, NUMBER.y, 1);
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
    const [x, y] = [i * w, (rows - 2) * h];
    ctx.fillStyle = "#c9a23a";
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = "#17181a";
    ctx.font = `700 84px ${mono}`;
    ctx.textAlign = "center";
    ctx.fillText(`${"abcd"[i >> 1]} ${(i % 2) + 1}`, x + w / 2, y + 93);
    ctx.textAlign = "left";
  }
  for (let i = 0; i < 10; i++) figure(ctx, mono, i, i * FIGURE.w, (rows - 1) * h, FIGURE.k);
  return pictured(ctx);
}
/** a figure on its bit of white sticker, and the same three times the size, to be cut out and put on */
function figure(ctx: CanvasRenderingContext2D, mono: string, n: number, x: number, y: number, k: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(k, k);
  ctx.fillStyle = "#f3f2ec";
  ctx.fillRect(0, 0, NUMBER.w, NUMBER.h);
  ctx.fillStyle = "#1d1f20";
  ctx.fillRect(0, 0, NUMBER.w, 1);
  ctx.fillRect(0, NUMBER.h - 1, NUMBER.w, 1);
  ctx.font = `700 26px ${mono}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(String(n), NUMBER.w / 2, 24);
  ctx.restore();
}
const FIGURE = { k: 3, w: NUMBER.w * 3, h: NUMBER.h * 3 } as const;

/**
 * Zinc, close to. It freezes on the steel in crystals about a centimetre
 * across, each a fern grown out from a point, each at its own tilt: so one is
 * bright and the one beside it dull, and they trade places as you walk past.
 */
function spangle(): { colour: THREE.DataTexture; finish: THREE.DataTexture; relief: THREE.DataTexture } {
  const size = 1024;
  const cells = 40;
  const [colour, finish, relief] = [0, 1, 2].map(() => new Uint8Array(size * size * 4)) as [Uint8Array, Uint8Array, Uint8Array];
  const wrap = (n: number) => ((n % cells) + cells) % cells;
  // eight numbers to a crystal, drawn once: where it started, how it leans, how bright it is
  const each = new Float32Array(cells * cells * 8);
  for (let k = 0; k < cells * cells; k++) for (let c = 0; c < 8; c++) each[k * 8 + c] = speck(k % cells, Math.floor(k / cells), c + 1);
  const tau = Math.PI * 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [s, t] = [x / size, y / size];
      // the edge of a crystal is ragged: it grew until it met another
      const u = s * cells + 0.12 * Math.sin(tau * (31 * s + 17 * t)) + 0.09 * Math.sin(tau * (67 * t - 43 * s));
      const v = t * cells + 0.12 * Math.sin(tau * (29 * t - 19 * s)) + 0.09 * Math.sin(tau * (71 * s + 37 * t));
      let [near, next, mine, dx, dy] = [9, 9, 0, 0, 0];
      const [i, j] = [Math.floor(u), Math.floor(v)];
      for (let a = i - 1; a <= i + 1; a++) {
        for (let b = j - 1; b <= j + 1; b++) {
          const k = (wrap(b) * cells + wrap(a)) * 8;
          const [ex, ey] = [u - a - each[k]!, v - b - each[k + 1]!];
          const d = (ex * ex + ey * ey) * (0.7 + 0.8 * each[k + 5]!);
          if (d < near) [next, near, mine, dx, dy] = [near, d, k, ex, ey];
          else if (d < next) next = d;
        }
      }
      // six arms, and barbs off each
      const [far, gap] = [Math.sqrt(near), Math.sqrt(next) - Math.sqrt(near)];
      const a = (((Math.atan2(dy, dx) + each[mine + 3]! * 6.28) / 1.0472) % 1 + 1) % 1;
      const barb = Math.sin((far * 26 + Math.abs(a - 0.5) * 9) * 1.6);
      const edge = smooth(0, 0.09, gap);
      const patch = Math.sin(tau * (2 * s + 3 * t)) + Math.sin(tau * (4 * t - 3 * s + 0.3));
      const k = (y * size + x) * 4;
      // years in the damp have dulled it: from across the room it is one grey, and close to you can find the crystals
      const cloudy = looped(s, t * 2, 10, 142) * 0.6 + looped(s, t * 2, 34, 143) * 0.4;
      const c = 205 + (each[mine + 2]! - 0.5) * 17 * edge + barb * 2.4 * edge - (1 - edge) * 3 + (cloudy - 0.5) * 44 + patch * 2;
      colour.set([c, c + 1, c + 2, 255], k);
      finish.set([255, 124 + each[mine + 4]! * 22 + (cloudy - 0.5) * 74 + patch * 6, 255, 255], k);
      const [lean, way] = [(0.02 + 0.045 * each[mine + 6]!) * edge, each[mine + 7]! * 6.28];
      relief.set([128 + Math.cos(way) * lean * 127 + barb * 3, 128 + Math.sin(way) * lean * 127, 252, 255], k);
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
    texture.repeat.setScalar(1 / 0.48);
    texture.needsUpdate = true;
    return texture;
  };
  return { colour: made(colour, THREE.SRGBColorSpace), finish: made(finish, THREE.NoColorSpace), relief: made(relief, THREE.NoColorSpace) };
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

/**
 * The same picture with one colour of paint changed for another, and the rust,
 * the rubber and the dirt left as they were. What is red is what was painted.
 */
function resprayed(map: THREE.Texture, paint: readonly [number, number, number]): THREE.CanvasTexture {
  const image = map.image as ImageBitmap;
  const ctx = paper(image.width, image.height);
  ctx.drawImage(image, 0, 0);
  const picture = ctx.getImageData(0, 0, image.width, image.height);
  const { data } = picture;
  for (let k = 0; k < data.length; k += 4) {
    const [r, g, b] = [data[k]!, data[k + 1]!, data[k + 2]!];
    const red = smooth(18, 60, r - Math.max(g, b));
    // as light as the red was, so that every scratch is where it was
    const light = r * 0.62 + (g + b) * 0.45;
    [r, g, b].forEach((was, c) => void (data[k + c] = was + (Math.min(255, light * paint[c]! * 2.4) - was) * red));
  }
  ctx.putImageData(picture, 0, 0);
  const texture = pictured(ctx);
  texture.flipY = map.flipY;
  texture.channel = map.channel;
  texture.wrapS = map.wrapS;
  texture.wrapT = map.wrapT;
  return texture;
}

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

/**
 * What thirty winters do to a concrete wall: a joint every sheet of ply, no two
 * sheets quite the one grey, water that got in along a joint and ran, the salt
 * it left, and along the bottom everything a truck has ever been driven into.
 */
const BULKHEAD = { width: 2160, height: 1190, lifts: [360, 726] } as const;
function weathered(): THREE.CanvasTexture {
  const [w, h] = [2048, 1128];
  const k = w / BULKHEAD.width;
  const ctx = paper(w, h);
  const roll = dice(211);
  const up = (y: number) => h - y * k;
  const ply = 244 * k;
  for (let i = -1; i * ply < w; i++) {
    for (const [low, high] of [[0, BULKHEAD.lifts[0]], [BULKHEAD.lifts[0], BULKHEAD.lifts[1]], [BULKHEAD.lifts[1], BULKHEAD.height]] as const) {
      const x = i * ply + (low ? ply * 0.5 : 0) + 30;
      const shade = roll();
      ctx.fillStyle = shade < 0.5 ? `rgba(44, 46, 47, ${0.02 + shade * 0.16})` : `rgba(226, 230, 230, ${(shade - 0.5) * 0.17})`;
      ctx.fillRect(x, up(high), ply, (high - low) * k);
      // where two sheets met: a fin of grout, knocked off, and its shadow
      for (let y = up(high); y < up(low); y += 5) {
        ctx.fillStyle = `rgba(28, 29, 30, ${0.12 + 0.42 * drift(y / 40, i, 212)})`;
        ctx.fillRect(x + (drift(y / 60, i, 213) - 0.5) * 2, y, 1.1 + drift(y / 14, i, 214), 5);
        ctx.fillStyle = `rgba(236, 238, 238, ${0.16 * drift(y / 26, i, 215)})`;
        ctx.fillRect(x + 2, y, 1.4, 5);
      }
    }
  }
  /** it ran down from here, and dried before it got to the floor */
  const run = (x: number, y: number, long: number, wide: number, colour: string, much: number) => {
    for (let t = 0; t < 1; t += 0.02) {
      const at = x + (drift(t * 9, x, 216) - 0.5) * wide * 1.4;
      const half = (wide * (0.55 + 0.6 * drift(t * 14, x, 217)) * (1 - t * 0.5)) / 2;
      const spread = ctx.createLinearGradient(at - half, 0, at + half, 0);
      const alpha = much * (1 - t) ** 1.4 * (0.6 + 0.6 * drift(t * 22, x, 218));
      spread.addColorStop(0, `rgba(${colour}, 0)`);
      spread.addColorStop(0.3, `rgba(${colour}, ${alpha})`);
      spread.addColorStop(0.75, `rgba(${colour}, ${alpha * 0.8})`);
      spread.addColorStop(1, `rgba(${colour}, 0)`);
      ctx.fillStyle = spread;
      ctx.fillRect(at - half, y + t * long, half * 2, long * 0.021);
    }
  };
  for (const lift of BULKHEAD.lifts) {
    for (let i = 0; i < 46; i++) {
      // it finds the same few places every time
      const x = (Math.floor(roll() * 9) / 9 + (roll() - 0.5) * 0.09 + 0.05) * w;
      const salt = roll() < 0.3;
      run(x, up(lift) - 2, (50 + roll() ** 2 * 330) * k, 6 + roll() * 30, salt ? "232, 236, 236" : "46, 45, 42", salt ? 0.3 : 0.2);
    }
  }
  for (let i = 0; i < 90; i++) run(roll() * w, up(BULKHEAD.height) - 10, (120 + roll() * 320) * k, 14 + roll() * 60, "50, 50, 48", 0.13);
  // damp off the floor, and dirt off wheels
  const damp = ctx.createLinearGradient(0, up(130), 0, h);
  damp.addColorStop(0, "rgba(48, 47, 44, 0)");
  damp.addColorStop(0.72, "rgba(48, 47, 44, 0.16)");
  damp.addColorStop(1, "rgba(38, 37, 34, 0.5)");
  ctx.fillStyle = damp;
  ctx.fillRect(0, up(130), w, 130 * k);
  for (let i = 0; i < 70; i++) {
    const [x, y, long] = [roll() * w, up(16 + roll() * 44), (12 + roll() ** 2 * 150) * k];
    ctx.strokeStyle = `rgba(24, 24, 25, ${0.1 + roll() * 0.3})`;
    ctx.lineWidth = 0.8 + roll() * 3.4;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + long / 2, y + (roll() - 0.5) * 6, x + long, y + (roll() - 0.5) * 9);
    ctx.stroke();
  }
  return pictured(ctx);
}

/** Which hall it is and how cold it is kept, sprayed on the wall through a stencil: so every letter is in pieces, and the edges are soft where it lifted. */
function stencilled(): THREE.CanvasTexture {
  const ctx = paper(1024, 512);
  const face = typeface("--display", "Helvetica, Arial, sans-serif");
  ctx.fillStyle = "#22333d";
  ctx.textBaseline = "alphabetic";
  ctx.font = `800 236px ${face}`;
  ctx.fillText("hall 2", 20, 214, 980);
  ctx.font = `800 150px ${face}`;
  ctx.fillText("−18 °c", 24, 408, 700);
  // what holds the middles of the letters in
  for (let x = 34; x < 1024; x += 131) ctx.clearRect(x, 0, 9, 512);
  const image = ctx.getImageData(0, 0, 1024, 512);
  for (let y = 0; y < 512; y++) {
    for (let x = 0; x < 1024; x++) {
      const k = (y * 1024 + x) * 4 + 3;
      if (!image.data[k]) continue;
      const worn = cloud(x / 60, y / 60, 221) * 0.6 + drift(x / 4, y / 4, 223) * 0.4;
      image.data[k] = image.data[k]! * (0.42 + 0.46 * smooth(0.3, 0.56, worn));
    }
  }
  ctx.putImageData(image, 0, 0);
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
    // nobody puts a whole boot down: some of it never touched, and some has dried since
    ctx.globalCompositeOperation = "destination-out";
    for (let i = 0; i < 9; i++) {
      const [bx, by, r] = [(roll() - 0.5) * 20, -28 + roll() * 54, 3 + roll() * 9];
      const gone = ctx.createRadialGradient(bx, by, 0, bx, by, r);
      gone.addColorStop(0, `rgba(0, 0, 0, ${0.5 + roll() * 0.5})`);
      gone.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = gone;
      ctx.fillRect(bx - r, by - r, r * 2, r * 2);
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

/* ---------- many of one thing ---------- */

/**
 * A lidded plastic box, in metres, its foot at nothing and its front facing
 * +z: the grey ones every bank in the world sends its seed in. `w` across the
 * front, `d` from front to back. Square, near enough: it narrows by a finger
 * from the lid to the foot, so they come out of one another when they are empty.
 */
function boxShape(w: number, h: number, d: number): THREE.BufferGeometry {
  const position: number[] = [];
  const colour: number[] = [];
  type Ring = [number, number, number][];
  /** once round it, anticlockwise from above */
  const round = (out: number, y: number): Ring => {
    const [a, b, r] = [w / 2 + out, d / 2 + out, 0.014];
    const ring: Ring = [];
    for (const [cx, cz, from] of [[a - r, b - r, 0], [a - r, -b + r, 1], [-a + r, -b + r, 2], [-a + r, b - r, 3]] as const) {
      for (let i = 0; i <= 2; i++) {
        const t = (Math.PI / 2) * (from + i / 2);
        ring.push([cx + Math.sin(t) * r, y, cz + Math.cos(t) * r]);
      }
    }
    return ring;
  };
  const face = (points: readonly (readonly [number, number, number])[], shade: readonly number[]) =>
    points.forEach((p, i) => {
      position.push(...p);
      colour.push(shade[i]!, shade[i]!, shade[i]!);
    });
  // how far out it is, how high, and how clean: from the foot up, over a flange, and up to the lid that shuts on it
  const skins = ([
    [-0.017, 0, 0.5], [-0.013, 0.006, 0.7], [-0.009, h * 0.45, 0.93], [-0.006, h - 0.062, 1], [-0.0055, h - 0.06, 0.62], [0.001, h - 0.058, 0.9], [0.002, h - 0.046, 1],
    [-0.005, h - 0.044, 0.6], [-0.005, h - 0.029, 0.55], [0.004, h - 0.0275, 0.75], [0.005, h - 0.006, 1], [0.001, h - 0.001, 1], [-0.014, h, 0.94], [-0.017, h - 0.0045, 0.72],
  ] as const).map(([out, y, shade]) => ({ ring: round(out, y), shade }));
  for (let k = 0; k < skins.length - 1; k++) {
    const [low, high] = [skins[k]!, skins[k + 1]!];
    low.ring.forEach((p, i) => {
      const j = (i + 1) % low.ring.length;
      const [q, u, v] = [low.ring[j]!, high.ring[i]!, high.ring[j]!];
      face([p, q, v, p, v, u], [low.shade, low.shade, high.shade, low.shade, high.shade, high.shade]);
    });
  }
  const { ring: cap } = skins[skins.length - 1]!;
  cap.forEach((p, i) => face([[0, h - 0.0045, 0], p, cap[(i + 1) % cap.length]!], [0.9, 0.86, 0.86]));
  const parts = [new THREE.BufferGeometry()];
  parts[0]!.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  parts[0]!.setAttribute("color", new THREE.Float32BufferAttribute(colour, 3));
  const add = (geometry: THREE.BufferGeometry, shade: number) => {
    const loose = geometry.toNonIndexed();
    for (const name of ["uv", "normal"]) loose.deleteAttribute(name);
    loose.setAttribute("color", new THREE.BufferAttribute(new Float32Array(loose.getAttribute("position").count * 3).fill(shade), 3));
    parts.push(loose);
    geometry.dispose();
  };
  for (const s of [1, -1]) {
    // ribs down its long sides and either side of its label, a hand's hold at each end
    for (const x of [-0.41, 0.41]) add(new THREE.BoxGeometry(0.014, h - 0.075, 0.008).translate(x * w, (h - 0.055) / 2, s * (d / 2 - 0.008)), 0.95);
    for (const z of [-0.3, 0, 0.3]) add(new THREE.BoxGeometry(0.008, h - 0.075, 0.014).translate(s * (w / 2 - 0.008), (h - 0.055) / 2, z * d), 0.95);
    add(new THREE.BoxGeometry(0.1, 0.02, 0.004).translate(0, h - 0.078, s * (d / 2 - 0.0068)), 0.16);
  }
  const whole = toCreasedNormals(mergeGeometries(parts), 0.7);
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

/** The same from further off than anybody can get to it: a box, and the shadow under its lid. */
function farShape(w: number, h: number, d: number): THREE.BufferGeometry {
  const parts = [[w - 0.016, h - 0.03, d - 0.016, (h - 0.03) / 2, 0.9], [w + 0.008, 0.026, d + 0.008, h - 0.013, 1]].map(([a, b, c, y, shade]) => {
    const part = new THREE.BoxGeometry(a, b, c).translate(0, y!, 0);
    const n = part.getAttribute("position").count;
    part.setAttribute("color", new THREE.BufferAttribute(new Float32Array(n * 3).fill(shade!), 3));
    return part;
  });
  return gathered(parts);
}

type Copy = {
  readonly at: THREE.Matrix4;
  readonly dye: THREE.Color;
  /** the way its scan faced when only its front can be seen: 1 as it was, -1 turned about; 0 for all of it */
  readonly seen: 1 | -1 | 0;
  /** how much frost has settled on it */
  readonly cold: number;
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
  list.forEach(({ at, dye, seen, cold }, which) => {
    turn.getNormalMatrix(at);
    const { corners, triangles } = kept.get(seen)!;
    const [du, dv] = tiles ? [speck(which, 1, 141), speck(which, 2, 141)] : [0, 0];
    const iced = 0.04 + 0.14 * speck(which, 3, 141) ** 2 + cold;
    // a reflection is inside out until its corners are gone round the other way
    if (at.determinant() < 0) for (let t = 0; t < triangles.length; t += 3) for (const k of [0, 2, 1]) order[i++] = triangles[t + k]! + v;
    else for (const k of triangles) order[i++] = k + v;
    for (const k of corners) {
      c.fromBufferAttribute(position, k).applyMatrix4(at).toArray(out.position, v * 3);
      n.fromBufferAttribute(normal, k).applyMatrix3(turn).normalize().toArray(out.normal, v * 3);
      out.uv[v * 2] = uv.getX(k) + du;
      out.uv[v * 2 + 1] = uv.getY(k) + dv;
      dyed.copy(dye);
      if (shade) dyed.multiplyScalar(shade.getX(k)).lerp(white, iced * (0.22 + 0.78 * smooth(0.5, 0.95, n.y)));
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

type Label = { readonly at: THREE.Matrix4; readonly w: number; readonly h: number; readonly cell: number; readonly number?: number };

/** Labels, all printed on the one sheet: a card for each, where it is stuck, with its number set into it. */
function stuck(labels: readonly Label[]): THREE.BufferGeometry {
  const [position, normal, uv, index]: [number[], number[], number[], number[]] = [[], [], [], []];
  const p = new THREE.Vector3();
  const [sw, sh] = [SHEET.columns * SHEET.w, SHEET.rows * SHEET.h];
  for (const { at, w, h, cell, number } of labels) {
    const [cx, cy] = [(cell % SHEET.columns) * SHEET.w, Math.floor(cell / SHEET.columns) * SHEET.h];
    const out = new THREE.Vector3(0, 0, 1).transformDirection(at);
    /** a piece of the card, from here to there on it, and where on the sheet its picture is */
    const piece = (x0: number, y0: number, x1: number, y1: number, from: readonly [number, number] = [cx + x0, cy + y0], k = 1) => {
      const first = position.length / 3;
      for (const [x, y] of [[x0, y1], [x1, y1], [x1, y0], [x0, y0]] as const) {
        p.set((x / SHEET.w - 0.5) * w, (0.5 - y / SHEET.h) * h, 0).applyMatrix4(at);
        position.push(p.x, p.y, p.z);
        normal.push(out.x, out.y, out.z);
        uv.push((from[0] + (x - x0) * k) / sw, 1 - (from[1] + (y - y0) * k) / sh);
      }
      index.push(first, first + 1, first + 2, first, first + 2, first + 3);
    };
    if (number === undefined) {
      piece(0, 0, SHEET.w, SHEET.h);
      continue;
    }
    const [x, y, right, low] = [NUMBER.x, NUMBER.y, NUMBER.x + NUMBER.w * NUMBER.figures, NUMBER.y + NUMBER.h];
    piece(0, 0, SHEET.w, y);
    piece(0, low, SHEET.w, SHEET.h);
    piece(0, y, x, low);
    piece(right, y, SHEET.w, low);
    for (let k = 0; k < NUMBER.figures; k++) {
      const n = Math.floor(number / 10 ** (NUMBER.figures - 1 - k)) % 10;
      piece(x + k * NUMBER.w, y, x + (k + 1) * NUMBER.w, low, [n * FIGURE.w, (SHEET.rows - 1) * SHEET.h], FIGURE.k);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  return geometry;
}

/* ---------- the building ---------- */

/**
 * The dark that gathers where a thing meets the floor. The lamps are high and
 * there are a lot of them, so between them they leave a pair of steps next to
 * no shadow, and without one it was laid on the picture and not stood in the
 * room. Made from whatever of the thing is near the ground — there is no
 * telling from here where a photographed stool has its feet — and it belongs
 * to the thing, so it is picked up with it.
 */
function underfoot(thing: THREE.Object3D): { sheet: THREE.BufferGeometry; dark: THREE.DataTexture } | null {
  const [cell, low, room] = [3, 100, 45];
  thing.updateMatrixWorld(true);
  const home = thing.matrixWorld.clone().invert();
  const [a, b, c, at] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const near: number[] = [];
  thing.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const { index, attributes } = o.geometry as THREE.BufferGeometry;
    const position = attributes["position"]!;
    const here = home.clone().multiply(o.matrixWorld);
    const corner = (into: THREE.Vector3, i: number) => into.fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(here);
    for (let i = 0; i < (index ? index.count : position.count); i += 3) {
      corner(a, i); corner(b, i + 1); corner(c, i + 2);
      if (Math.min(a.y, b.y, c.y) > low) continue;
      // as many places on it as it takes to leave no gaps
      const steps = Math.min(120, Math.ceil(Math.max(a.distanceTo(b), a.distanceTo(c), b.distanceTo(c)) / cell));
      for (let u = 0; u <= steps; u++) for (let w = 0; w <= steps - u; w++) {
        at.copy(a).multiplyScalar(1 - (u + w) / steps).addScaledVector(b, u / steps).addScaledVector(c, w / steps);
        if (at.y < low) near.push(at.x, at.y, at.z);
      }
    }
  });
  if (!near.length) return null;
  const [min, max] = [{ x: Infinity, z: Infinity }, { x: -Infinity, z: -Infinity }];
  for (let i = 0; i < near.length; i += 3) {
    min.x = Math.min(min.x, near[i]!); max.x = Math.max(max.x, near[i]!);
    min.z = Math.min(min.z, near[i + 2]!); max.z = Math.max(max.z, near[i + 2]!);
  }
  const [m, n] = [Math.ceil((max.x - min.x + room * 2) / cell), Math.ceil((max.z - min.z + room * 2) / cell)];
  // what touches the floor, and what is only over it
  const [touches, hangs] = [new Float32Array(m * n), new Float32Array(m * n)];
  for (let i = 0; i < near.length; i += 3) {
    const k = Math.floor((near[i]! - min.x + room) / cell) + Math.floor((near[i + 2]! - min.z + room) / cell) * m;
    const y = near[i + 1]!;
    if (y < 9) touches[k] = 1;
    hangs[k] = Math.max(hangs[k]!, 1 - y / low);
  }
  // spread, three times over, which is as good as a proper blur
  const spread = (of: Float32Array, by: number) => {
    for (let pass = 0; pass < 3; pass++) for (const [step, line, long, lines] of [[1, m, m, n], [m, 1, n, m]] as const) {
      const was = of.slice();
      for (let j = 0; j < lines; j++) for (let i = 0; i < long; i++) {
        let sum = 0;
        for (let k = Math.max(0, i - by); k <= Math.min(long - 1, i + by); k++) sum += was[j * line + k * step]!;
        of[j * line + i * step] = sum / (by * 2 + 1);
      }
    }
    return of;
  };
  spread(touches, 1);
  spread(hangs, 4);
  const data = new Uint8Array(m * n * 4);
  for (let k = 0; k < m * n; k++) data[k * 4 + 3] = 255 * (1 - (1 - 0.6 * touches[k]!) * (1 - 0.62 * hangs[k]!));
  const dark = new THREE.DataTexture(data, m, n);
  dark.magFilter = dark.minFilter = THREE.LinearFilter;
  dark.needsUpdate = true;
  const sheet = new THREE.PlaneGeometry(m * cell, n * cell).rotateX(-Math.PI / 2);
  // laid down, its top edge is the far one, and the picture was filled in from there
  const uv = sheet.getAttribute("uv");
  for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
  sheet.translate(min.x - room + (m * cell) / 2, 1.9, min.z - room + (n * cell) / 2);
  return { sheet, dark };
}

/** How cold it is at a place, from nought to one: most by what blows it in, and cold all through behind the grille. */
const chill = (x: number, y: number, z: number) =>
  Math.min(1, 0.95 * smooth(760, 150, Math.hypot(x - COOLER.x, (y - COOLER.y) * 0.75, z - COOLER.z)) + 0.5 * smooth(-1250, -2300, z));

/** how bright the inside of a lamp is, against tubes at five */
const TRAY = 1.5;

/** a kind of box: how big one is in metres, and how it is put on a shelf */
type Kind = "small" | "long" | "flat" | "carton" | "pine";
const BOX: Record<Exclude<Kind, "carton" | "pine">, readonly [number, number, number]> = {
  small: [0.4, 0.262, 0.3],
  long: [0.4, 0.262, 0.6],
  flat: [0.6, 0.15, 0.4],
};
type Lot = { kind: Kind; dye: THREE.Color; size: THREE.Vector3; left: number; high: number };

export function fitSeedbank({ scene, world, scans, palette, keep }: Site): Fitted {
  // where it stands now, which is not always where it came
  const spot = (key: string): Standing => world.things.find((t) => t.key === key)!;

  /* The shell scene.ts puts up is five flat sheets and a floor. A mountain is
     not flat: what the floor was cut from is kept, and they come away. */
  const shell = scene.children.filter((o): o is THREE.Mesh => (o as THREE.Mesh).geometry?.type === "PlaneGeometry");
  const ground = shell.find((m) => m.rotation.x < -1)!.material as THREE.MeshStandardMaterial;
  for (const mesh of shell) {
    scene.remove(mesh);
    mesh.geometry.dispose();
  }

  /* ---------- materials ---------- */
  const kept = <T extends Record<string, unknown>>(maps: T): T => {
    for (const map of Object.values(maps)) if (map instanceof THREE.Texture) keep(map);
    return maps;
  };
  const grit = kept(spray());
  const rock = keep(new THREE.MeshStandardMaterial({
    map: grit.colour, normalMap: grit.relief, roughnessMap: grit.finish, normalScale: new THREE.Vector2(0.9, 0.9), color: palette.wall, roughness: 1, vertexColors: true,
  }));
  const stone = scans.surface("rock-face");
  // a grey that is a little brown, so that the white beside it is what looks cold
  if (stone) bared(rock, stone, 2.7, new THREE.Color("#7d7b78").multiplyScalar(1 / 0.22));
  const hoar = thinning(keep(new THREE.MeshStandardMaterial({ map: grit.colour, normalMap: grit.relief, normalScale: new THREE.Vector2(1.1, 1.1), color: "#e8edef", roughness: 0.86 })));
  const crystal = kept(spangle());
  const zinc = keep(new THREE.MeshStandardMaterial({ map: crystal.colour, roughnessMap: crystal.finish, normalMap: crystal.relief, normalScale: new THREE.Vector2(0.7, 0.7), color: "#c5cbce", roughness: 1, metalness: 0.72 }));
  /* The same, gone dull in the damp. A bright plate at the edge of a shadow
     catches the lamp in every other pixel. */
  const dulled = keep(new THREE.MeshStandardMaterial({ map: crystal.colour, color: "#9ba2a5", roughness: 0.8, metalness: 0.2 }));
  const slotted = keep(new THREE.MeshStandardMaterial({ map: keep(punched()), color: "#c8cdd0", roughness: 0.5, metalness: 0.6 }));
  /* Painted steel, and boxes, both: scratched the way things are slid along
     it. Off a photograph of plaster it had clouds in it, and was marble. */
  const scuffs = scuffed();
  const [scratched, rubbed] = [keep(scuffs.colour), keep(scuffs.finish)];
  const enamel = keep(new THREE.MeshStandardMaterial({ map: scratched, roughnessMap: rubbed, color: new THREE.Color("#dde1e1").multiplyScalar(1.36), roughness: 0.8 }));
  const orange = keep(finished(scans, "plaster", { colour: "#b8602a", relief: 0.12, rough: 0.55 }));
  // one red in the whole of this means something, so what other places paint red is black or yellow here
  const black = keep(finished(scans, "plaster", { colour: "#26292b", relief: 0.1, rough: 0.35 }));
  const yellow = keep(finished(scans, "plaster", { colour: "#c39a35", relief: 0.12, rough: 0.5 }));
  const poured = keep(finished(scans, "poured-wall", { colour: "#a8aaa8", relief: 1.9 }));
  const pine = keep(finished(scans, "worn-timber", { colour: "#ffffff", relief: 1.2, extra: { vertexColors: true } }));
  const rubber = keep(new THREE.MeshStandardMaterial({ color: "#1b1d1e", roughness: 0.75 }));
  const flex = keep(new THREE.MeshStandardMaterial({ color: "#b9bdbd", roughness: 0.6 }));
  const dark = keep(new THREE.MeshStandardMaterial({ color: "#0b0c0c", roughness: 1 }));
  const backing = keep(finished(scans, "plaster", { colour: "#7d868b", relief: 0.1, rough: 0.7 }));
  const print = keep(new THREE.MeshStandardMaterial({ map: keep(labelSheet()), roughness: 0.78 }));

  /** cut a piece at a time, hung as one: the building's own, or those of whatever is being made just now */
  type Cut = Map<THREE.Material, THREE.BufferGeometry[]>;
  const building: Cut = new Map();
  let fixed = building;
  const fix = (geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0, frame?: THREE.Matrix4) => {
    geometry.translate(x, y, z);
    if (frame) geometry.applyMatrix4(frame);
    if (material === hoar) solid(geometry);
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
  const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  /** a rod from one place to another */
  const strung = (from: THREE.Vector3, to: THREE.Vector3, radius: number, material: THREE.Material, sides = 8) => {
    const run = to.clone().sub(from);
    const geometry = rod(radius, run.length(), sides);
    geometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(v3(0, 1, 0), run.normalize()));
    fix(geometry, material, (from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2);
  };
  /** high enough over a place for what hangs from the roof to come out of it: the roof is anything up to a stride above where it is said to be */
  const intoRock = (x: number) => roofOver(x) + 200;
  /** a crust of frost on a flat face of something: where its middle is, and which way it faces */
  let grown = 0;
  const frosted = (w: number, h: number, thick: number, at: THREE.Vector3, facing: THREE.Vector3, much: (x: number, y: number) => number, apart = 3.4, frame?: THREE.Matrix4) => {
    const piece = crust(w, h, thick, much, apart, 401 + (grown++ % 90));
    if (!piece) return;
    const turn = new THREE.Matrix4();
    const up = Math.abs(facing.y) > 0.9 ? v3(0, 0, -1) : v3(0, 1, 0);
    const side = up.clone().cross(facing).normalize();
    turn.makeBasis(side, facing.clone().cross(side), facing).setPosition(at);
    fix(piece.applyMatrix4(turn), hoar, 0, 0, 0, frame);
  };
  const UP = v3(0, 1, 0);
  /** something painted, trodden or run down over whatever is under it, a coat thick */
  const over = (map: THREE.Texture) =>
    keep(new THREE.MeshStandardMaterial({ map: keep(map), roughness: 0.8, transparent: true, depthWrite: false }));

  /** a slotted upright, its foot at nothing */
  const upright = (tall: number, x: number, z: number, frame: THREE.Matrix4) => {
    const post = slab(UPRIGHT.width, tall, 13, { ease: 1.6, at: [0, 0, 0] });
    const [p, uv, n] = [post.getAttribute("position"), post.getAttribute("uv"), post.getAttribute("normal")];
    for (let k = 0; k < p.count; k++) {
      const side = Math.abs(n.getX(k)) > Math.abs(n.getZ(k));
      uv.setXY(k, side ? 0.5 + p.getZ(k) / 60 : p.getX(k) / UPRIGHT.width + 0.5, (p.getY(k) + tall / 2) / UPRIGHT.pitch);
    }
    fix(post, slotted, x, tall / 2 + 3, z, frame);
    fix(block(27, 3, 25), zinc, x, 1.6, z + (z > 0 ? -2 : 2), frame);
    for (const s of [-1, 1]) fix(rod(2.2, 5, 6), dulled, x + s * 10.6, 4, z + (z > 0 ? -9 : 9), frame);
    // frost gathers where steel comes out of a floor this cold
    const at = v3(x, 0, z).applyMatrix4(frame);
    const cold = chill(at.x, FLOOR + 160, at.z) + 0.12 * smooth(-700, -1100, at.z);
    if (cold > 0.16) fix(heap(17 + cold * 15 + speck(at.x, at.z, 411) * 7, 3 + cold * 9, Math.round(at.x + at.z)), hoar, x, 1, z, frame);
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
  const mountain = tunnel((x, y, z) => smooth(0.5, 0.8, chill(x, y, z) * 0.7 + cloud(z / 60, (x + y) / 60, 66) * 0.5));
  for (const piece of mountain.pieces) scene.add(put(piece, rock));
  /* Rock bolts: a steel plate and a nut every stride and a half, holding the
     roof to the mountain. They go in where there is a flat to put them on, and
     some were sprayed half over. */
  for (let j = 0; j < 11; j++) {
    for (let i = 0; i < 9; i++) {
      if (speck(i, j, 34) < 0.16) continue;
      const [a, z] = [Math.PI * (0.12 + (0.76 * (i + (j % 2 ? 0.75 : 0.25))) / 9), G.frontZ - 130 - j * 212];
      const want = v3(-Math.cos(a) * 1080, 60 + Math.sin(a) * 650, z);
      const { at: flat, facing } = mountain.flats.reduce((best, f) => (f.area > 480 && f.at.distanceToSquared(want) < best.at.distanceToSquared(want) ? f : best));
      const at = flat.clone();
      const frame = new THREE.Matrix4().compose(
        at.addScaledVector(facing, 1.4 - 2 * speck(i, j, 35)),
        new THREE.Quaternion().setFromUnitVectors(v3(0, 0, 1), facing).multiply(new THREE.Quaternion().setFromAxisAngle(v3(0, 0, 1), speck(i, j, 33) * 1.2)),
        v3(1, 1, 1),
      );
      fix(slab(27, 27, 3, { ease: 1 }), dulled, 0, 0, 0, frame);
      fix(rod(8.5, 3, 14).rotateX(Math.PI / 2), dulled, 0, 0, 2.6, frame);
      fix(rod(5.4, 6, 6).rotateX(Math.PI / 2), dulled, 0, 0, 5, frame);
      fix(rod(2.8, 17, 8).rotateX(Math.PI / 2), dulled, 0, 0, 7, frame);
      const cold = chill(at.x, at.y, at.z);
      // along the edges of the plate only: half buried, it was a black mark on the roof with nothing to say what had made it
      if (cold > 0.15) frosted(29, 29, 4, v3(0, 0, 1.4), v3(0, 0, 1), (x, y) => cold * 0.35 + 0.5 * smooth(9, 14, Math.max(Math.abs(x), Math.abs(y))) - 0.14, 3.7, frame);
    }
  }

  /* The floor: poured in one go, cut into bays, sealed, and walked grey down
     the middle. */
  const [x0, x1, z0, z1] = [-1170, 1170, FAR_END, G.frontZ + 20];
  const across = [-810, -205, 415];
  const along = [-2550, -1930, -1310, -690, -70, 550];
  {
    const [m, n] = [52, 120];
    const slabbed = new THREE.PlaneGeometry(x1 - x0, z1 - z0, m, n).rotateX(-Math.PI / 2).translate(0, FLOOR, (z0 + z1) / 2);
    const position = slabbed.getAttribute("position");
    const uv = slabbed.getAttribute("uv");
    const colour = new Float32Array(position.count * 3);
    for (let i = 0; i < position.count; i++) {
      const [x, z] = [position.getX(i), position.getZ(i)];
      uv.setXY(i, x / METRE + (drift(x / 700, z / 700, 45) - 0.5) * 0.5, z / METRE);
      const trod = smooth(330, 60, Math.abs(x + 20 + (cloud(z / 300, 3, 44) - 0.5) * 200)) * smooth(-1350, -900, z);
      const shade = (0.86 + 0.24 * cloud(x / 260, z / 260, 41)) * (1 - 0.1 * trod) * (1 - 0.2 * smooth(130, 20, 1050 - Math.abs(x)));
      colour.set([shade, shade * 0.998, shade * 0.99], i * 3);
    }
    slabbed.setAttribute("color", new THREE.BufferAttribute(colour, 3));
    ground.roughnessMap = keep(sheen());
    const floor = put(slabbed, ground);
    floor.castShadow = false;
    scene.add(floor);
  }

  /* On top of the floor, a coat of paint thick: what walks over it, and the
     lines you are meant to keep between. */
  let laid = 0;
  {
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
    const lay = (geometry: THREE.BufferGeometry, material: THREE.Material) => {
      const mesh = put(geometry, material);
      mesh.castShadow = false;
      // in the order they were laid, not in whichever is nearer
      mesh.renderOrder = ++laid;
      scene.add(mesh);
      return mesh;
    };
    lay(gathered([
      ...across.map((x, i) => ribbon([[x, z0], [x, z1]], JOINT.wide, JOINT.long, 0.9, i * 0.37)),
      ...along.map((z, i) => ribbon([[x0, z], [x1, z]], JOINT.wide, JOINT.long, 0.9, i * 0.29 + 0.1)),
    ]), over(joint()));
    // the way the truck comes, in from the door and off to where the pallet is
    const way = new THREE.CatmullRomCurve3([v3(40, 0, 730), v3(-20, 0, 600), v3(-230, 0, 480), v3(-520, 0, 420), v3(-650, 0, 400)]).getSpacedPoints(40);
    lay(gathered([-29, 29].map((side) => ribbon(way.map((p, i) => {
      const q = way[Math.min(way.length - 1, i + 1)]!.clone().sub(way[Math.max(0, i - 1)]!).normalize();
      return [p.x - q.z * side, p.z + q.x * side] as const;
    }), 7, 700, 1.3, side * 0.013))), over(rolled()));
    lay(gathered([-1, 1].map((s) => ribbon([[s * 352, 300], [s * 352, GRILLE + 40]], 13, 260, 1.7, s * 0.2))), over(painted()));
    const boots = lay(new THREE.PlaneGeometry(TRODDEN.width, TRODDEN.depth).rotateX(-Math.PI / 2), over(trodden()));
    boots.position.set(0, FLOOR + 1.5, G.frontZ - 8 - TRODDEN.depth / 2);
    // rime on the floor, where the cold comes down
    const [m, n] = [46, 60];
    const [far, near] = [-3200, -640];
    const sheet = new THREE.PlaneGeometry(x1 - x0, near - far, m, n).rotateX(-Math.PI / 2).translate(0, FLOOR + 2.1, (far + near) / 2);
    const [position, uv] = [sheet.getAttribute("position"), sheet.getAttribute("uv")];
    const much = new Float32Array(position.count * 4).fill(1);
    for (let i = 0; i < position.count; i++) {
      const [x, z] = [position.getX(i), position.getZ(i)];
      uv.setXY(i, x / RIME, z / RIME);
      const under = smooth(560, 60, Math.hypot(x - COOLER.x, (z - COOLER.z) * 0.9)) + 0.55 * smooth(GRILLE + 60, GRILLE - 260, z);
      much[i * 4 + 3] = Math.min(0.9, under * (0.55 + 0.9 * cloud(x / 130, z / 130, 42)));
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
    lay(sheet, cold);
  }

  /* ---------- the bulkhead, and the blast door you came in by ---------- */
  {
    const z = G.frontZ;
    /* Concrete, poured in three lifts against ply, and the last of them up past
       the rock and out behind it on both sides: where it only came as high as
       the roof is said to be, the roof was higher, and you saw out over it. */
    for (const [y, tall] of [[0, 366], [366, 366], [732, 480]] as const) fix(slab(2600, tall - 3, 60, { ease: 3, grain: "y" }), poured, 0, FLOOR + y + tall / 2 - 6, z + 30 + y * 0.002);
    // between one lift and the next is a finger's breadth of nothing: with nothing behind it either, you saw daylight in it out past the edge of the stains
    fix(block(2600, 1200, 30), dark, 0, FLOOR + 598, z + 34);
    // and what is round the far end of it all, where nobody goes
    fix(slab(2600, 1220, 60, { ease: 3, grain: "y" }), poured, 0, FLOOR + 600, FAR_END + 60);
    const [w, h] = [310, 440];
    const on = (geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, out: number) => fix(geometry, material, x, FLOOR + y, z - out);
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(BULKHEAD.width, BULKHEAD.height), over(weathered()));
    const words = new THREE.Mesh(new THREE.PlaneGeometry(300, 150), over(stencilled()));
    wall.position.set(0, FLOOR + BULKHEAD.height / 2, z - 1);
    words.position.set(-840, FLOOR + 420, z - 1.6);
    [wall, words].forEach((sheet, i) => {
      sheet.rotation.y = Math.PI;
      sheet.receiveShadow = true;
      sheet.renderOrder = 20 + i;
      scene.add(sheet);
    });
    // the frame it shuts into: heavy channel, let into the concrete and bolted
    for (const s of [-1, 1]) {
      on(slab(46, h + 46, 30, { ease: 3 }), dulled, s * (w / 2 + 23), (h + 46) / 2, 6);
      for (let y = 40; y < h; y += 72) on(rod(5.5, 7, 6).rotateX(Math.PI / 2), zinc, s * (w / 2 + 33), y, 23);
    }
    on(slab(w + 92, 46, 30.6, { ease: 3 }), dulled, 0, h + 23, 6);
    on(slab(w + 6, 7, 34, { ease: 2 }), zinc, 0, 3.4, 14);
    // the leaf: a hand and a half thick, stood proud of the frame, with ribs across it
    on(slab(w + 2, h - 2, 6, { ease: 2 }), rubber, 0, h / 2 + 4, 23);
    on(slab(w - 6, h - 12, 30, { ease: 6 }), enamel, 0, h / 2 + 4, 34);
    for (const y of [78, 236, 394]) on(slab(w - 44, 26, 15, { ease: 3 }), enamel, 0, y, 53);
    for (const s of [-1, 1]) on(slab(24, h - 70, 14, { ease: 3 }), enamel, s * (w / 2 - 34), h / 2 + 4, 52.6);
    // what it swings on: three barrels, each as thick as an arm
    for (const y of [70, 226, 382]) {
      for (const k of [-1, 0, 1]) on(rod(13, 25, 24), k ? dulled : zinc, w / 2 + 19, y + k * 26, 36);
      on(slab(88, 40, 8, { ease: 2.4 }), dulled, w / 2 - 24, y, 53);
      for (const x of [0, 26, 52]) on(rod(5, 6, 6).rotateX(Math.PI / 2), zinc, w / 2 - 54 + x, y, 59);
    }
    // and what holds it shut: four dogs down the side, all thrown by the one wheel
    for (const y of [60, 170, 290, 402]) {
      on(slab(66, 17, 15, { ease: 4 }), zinc, -w / 2 + 4, y, 58);
      on(slab(26, 34, 26, { ease: 3 }), dulled, -w / 2 + 30, y, 58);
      on(slab(24, 36, 30, { ease: 3 }), dulled, -w / 2 - 22, y, 34);
    }
    on(rod(5, 350, 12), zinc, -w / 2 + 30, 231, 72);
    {
      const [wx, wy, out] = [-26, 316, 88];
      on(new THREE.TorusGeometry(42, 4.6, 14, 56), yellow, wx, wy, out);
      /* Its middle is turned out of one lump, deeper than the spokes are thick,
         and each spoke stops at it in a bead of weld: run through it, all six
         met in a star on its face. */
      const facing = (geometry: THREE.BufferGeometry) => geometry.rotateX(-Math.PI / 2);
      on(facing(turned([[0, -12], [11.4, -12], [12.6, -10.6], [12.6, -6.6], [11.2, -5], [11.2, 5], [12.6, 6.8], [12.6, 9], [11.6, 10.2], [0, 10.2]], 40)), yellow, wx, wy, out);
      for (let i = 0; i < 6; i++) {
        const turn = (i / 6) * Math.PI * 2 + 0.3;
        on(rod(3.3, 29, 12).translate(0, 25, 0).rotateZ(turn), yellow, wx, wy, out);
        for (const [at, r] of [[11.4, 3.7], [38.2, 3.5]] as const) on(new THREE.TorusGeometry(r, 1.2, 8, 16).rotateX(Math.PI / 2).translate(0, at, 0).rotateZ(turn), yellow, wx, wy, out);
      }
      // rubbed to the metal where a glove goes round it, a washer, a nut, and the end of the thread
      on(facing(new THREE.TorusGeometry(11.9, 0.9, 6, 40).rotateX(Math.PI / 2).translate(0, 9.7, 0)), dulled, wx, wy, out);
      on(facing(turned([[0, 10], [8.6, 10], [8.8, 10.6], [8.6, 11.6], [0, 11.6]], 32)), dulled, wx, wy, out);
      on(facing(rod(6.6, 5.4, 6).translate(0, 14.2, 0)), zinc, wx, wy, out);
      on(facing(turned([[0, 16], [3.5, 16], [3.5, 19.4], [2.6, 20.6], [0, 21]], 20)), dulled, wx, wy, out);
      // the shaft, and the gland it goes in through
      on(rod(6.4, 40, 20).rotateX(Math.PI / 2), dulled, wx, wy, out - 26);
      on(facing(turned([[0, 0], [19, 0], [19.6, 1], [19.6, 4], [18.6, 5.2], [11.6, 5.6], [11, 10], [10, 11], [0, 11]], 36)), enamel, wx, wy, 48.6);
      for (let i = 0; i < 4; i++) on(rod(2.5, 3.4, 6).rotateX(Math.PI / 2), zinc, wx + Math.cos(i * 1.571 + 0.78) * 15.2, wy + Math.sin(i * 1.571 + 0.78) * 15.2, 55);
      on(rod(4.4, 100, 12).rotateZ(Math.PI / 2), zinc, wx - 52, wy, 66);
      on(slab(20, 20, 16, { ease: 3 }), dulled, -w / 2 + 30, wy, 70);
    }
    /* The one place warm air gets in, a breath at a time, is round the edge of
       this: so round the edge of it is where that ends up. It starts in the
       gap and grows out over whatever is next to it, further in some places
       than others, and it is one piece the whole way round. */
    const tall = h + 46;
    /** past the end of the crust there is a dusting, with the steel showing through: so far past it, and this wide */
    const dusted = (past: number, over: number) => 0.13 - 0.5 * smooth(-6, over, past);
    /** how far out of the gap it has got, just here */
    const reach = (x: number, y: number) => 7 + 30 * drift(x / 58 + 3, y / 58, 241) ** 1.4 + 9 * drift(x / 17, y / 17, 242);
    frosted(w + 92, tall, 8, v3(0, FLOOR + tall / 2, z - 21.1), v3(0, 0, -1), (x, up) => {
      const y = up + tall / 2;
      const [dx, dy] = [Math.abs(x) - w / 2, y - h];
      const out = dx > 0 && dy > 0 ? Math.hypot(dx, dy) : Math.max(dx, dy);
      if (out < -5) return -1;
      // the cold lies along the floor, and what is wet in the air goes to the top
      const more = 1 + 0.5 * smooth(110, 0, y) + 0.25 * smooth(h - 60, h, y);
      const far = reach(x, y) * more;
      return Math.max(1.05 - 1.36 * smooth(-2, far, out), dusted(out - far * 0.8, 12 + 26 * drift(x / 31, y / 31, 245)));
    }, 3.3);
    // and on the face of the door, along its rim: a dusting, but for the foot of it
    const [lw, lh] = [w - 15, h - 21];
    frosted(lw, lh, 3.4, v3(0, FLOOR + h / 2 + 4, z - 49.1), v3(0, 0, -1), (x, up) => {
      const [side, foot, head] = [lw / 2 - Math.abs(x), up + lh / 2, lh / 2 - up];
      const from = Math.min(side, head, foot * 0.5);
      if (from > 60) return -1;
      const far = reach(x + 400, up) * 0.66;
      return Math.max(0.9 - 1.24 * smooth(-6, far, from), dusted(from - far * 0.8, 16));
    }, 3);
    // what falls off it, and what the draught lays down in front: a drift against the foot of the door, thin by the time you would tread in it
    const [fw, deep] = [w + 150, 128];
    frosted(fw, deep, 15, v3(0, FLOOR + 0.6, z - deep / 2 - 6), UP, (x, y) => {
      const out = y + deep / 2;
      const end = fw / 2 - Math.abs(x);
      // round at the ends, and further into the room in some places than others
      const far = (28 + 58 * drift(x / 52, 5, 243) + 26 * drift(x / 19, 8, 244)) * smooth(-14, 86, end) ** 0.6;
      return Math.max(1.15 - 1.6 * Math.max(smooth(20, 26 + far, out), smooth(46, 6, end)), dusted(Math.max(out - 14 - far, 40 - end), 30));
    }, 3.2);
    // a rail of pegs, and the hats for whoever goes further in
    {
      const [px, py] = [700, 372];
      fix(dyed(slab(190, 15, 6, { ease: 1.6 }), new THREE.Color("#8d7f6c")), pine, px, FLOOR + py, z - 3);
      const shell = turned([[17.4, 0], [17.2, 3], [16.6, 8], [14.4, 13.6], [10, 17.6], [4, 19.4], [0, 19.7]], 36);
      const brim = turned([[16.6, 1.2], [20.6, 0.2], [21, 0.7], [17.2, 2.4]], 36);
      const ridge = slab(4.4, 3.2, 27, { ease: 1.3 }).translate(0, 18.4, 0);
      for (const [i, paint] of [[0, enamel], [1, yellow], [2, enamel]] as const) {
        const x = px - 64 + i * 64;
        fix(rod(2.2, 24, 10).rotateX(Math.PI / 2 - 0.22), zinc, x, FLOOR + py, z - 17);
        const hung = new THREE.Matrix4().makeRotationY((speck(i, 4, 231) - 0.5) * 0.3).multiply(new THREE.Matrix4().makeRotationX(-1.12)).setPosition(x, FLOOR + py - 11, z - 12);
        for (const part of [shell, brim, ridge]) fix(part.clone(), paint, 0, 0, 0, hung);
        // the peak of it, over the eyes
        fix(slab(23, 1.6, 13, { ease: 0.7 }).rotateX(0.14).translate(0, 0.6, 21), paint, 0, 0, 0, hung);
      }
      for (const part of [shell, brim, ridge]) part.dispose();
    }
    // the sign over it
    on(slab(128, 58, 13, { ease: 3 }), enamel, 0, h + 92, 7);
    const lit = keep(lightSource("#ffffff", 0.62, { emissiveMap: keep(exitSign()) }));
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(120, 51), lit);
    sign.position.set(0, FLOOR + h + 92, z - 15.2);
    sign.rotation.y = Math.PI;
    scene.add(sign);
    /* What wires come down is a pipe, and every pipe on this wall comes out of
       the rock: they used to stop part way up, on bare concrete, going nowhere.
       `foot` is where it starts, and there is a clip every stride above that. */
    const riser = (x: number, foot: number, clips = foot + 130) => {
      const top = 1180;
      on(rod(4.6, top - foot, 12), zinc, x, (top + foot) / 2, 7);
      for (let y = clips; y < top - 60; y += 120) on(slab(20, 7, 10, { ease: 1.4 }), zinc, x, y, 6);
    };
    riser(0, h + 120, h + 260);
    // the switch, and the pipe its wires come down
    const sx = -w / 2 - 92;
    on(slab(26, 40, 15, { ease: 3 }), enamel, sx, 212, 8);
    on(slab(9, 15, 5, { ease: 2 }), rubber, sx, 212, 17);
    riser(sx, 230, 280);
    /* The extinguisher hangs where the door will not hide it. */
    const [ex, ey, eo] = [w / 2 + 116, 118, 25];
    on(turned([[0, 0], [17, 0], [18, 3], [18, 74], [16, 82], [8, 90], [6, 92], [6, 97], [0, 97]], 32), black, ex, ey - 48, eo);
    on(turned([[0, 0], [8, 0], [8, 9], [4, 12], [0, 12]], 20), zinc, ex, ey + 48, eo);
    on(new THREE.CylinderGeometry(18.25, 18.25, 30, 32, 1, true), enamel, ex, ey - 6, eo);
    on(slab(7, 5, 34, { ease: 1.8 }), rubber, ex, ey + 63, eo + 8);
    on(slab(7, 4, 30, { ease: 1.8 }).rotateX(0.32), rubber, ex, ey + 72, eo + 8);
    on(rod(6.4, 4, 18).rotateX(Math.PI / 2), enamel, ex + 9, ey + 54, eo + 2);
    const hose = new THREE.CatmullRomCurve3([v3(ex - 4, FLOOR + ey + 54, z - eo), v3(ex - 24, FLOOR + ey + 46, z - eo - 4), v3(ex - 27, FLOOR + ey + 6, z - eo - 6), v3(ex - 21, FLOOR + ey - 34, z - eo - 4)]);
    fix(new THREE.TubeGeometry(hose, 24, 3, 8), rubber);
    on(slab(44, 5, 4, { ease: 1.2 }), zinc, ex, ey + 10, 3);
    for (const s of [-1, 1]) on(slab(4, 5, 18, { ease: 1.2 }), zinc, ex + s * 19.5, ey + 10, 12);
  }

  /* ---------- lamps ----------
     Bare tubes, two to a batten, hung on rods from the roof: a row down the
     middle aisle that goes on behind the grille until it is one line, and one
     over the aisle at each side. A tube is as long as a person is tall to the
     chin, so its shadows are soft along it. */
  const glow = keep(lightSource(palette.light, 5));
  const tubes: THREE.BufferGeometry[] = [];
  /* What the tubes hang in. The light this lamp gives the room comes from a
     point a hand below it, and a hand from a point the paint would be as white
     as the tubes are: so the tray is not lit by it. How bright each part of it
     is, is worked out here, from how squarely it faces each tube and how near. */
  const trays: THREE.BufferGeometry[] = [];
  const TUBE = { x: 9.5, y: -10 } as const;
  const tray = (long: number, wide: number, gap: number): THREE.BufferGeometry => {
    const pieces: THREE.BufferGeometry[] = [];
    const add = (geometry: THREE.BufferGeometry) => void pieces.push(geometry.index ? geometry.toNonIndexed() : geometry);
    const [spine, lip] = [wide * 0.36, wide];
    // in strips, so that it can be brighter near a tube than away from it
    add(new THREE.BoxGeometry(spine * 2, 12, long, 10, 1, 1).translate(0, 3, 0));
    for (const s of [-1, 1]) {
      const run = Math.hypot(lip - spine, 11);
      add(new THREE.BoxGeometry(run, 1.2, long, 8, 1, 1).rotateZ(-s * Math.atan2(11, lip - spine)).translate(s * (spine + lip) * 0.5, -6.5, 0));
      // folded under along the edge, as anything pressed out of sheet is
      add(new THREE.BoxGeometry(1.8, 5, long).translate(s * lip, -13.6, 0));
      add(new THREE.BoxGeometry(5, 1.4, long).translate(s * (lip - 2), -15.6, 0));
      const end = new THREE.Shape([[-spine - 1, 9.6], [spine + 1, 9.6], [lip + 1.4, -10], [lip + 1.4, -16.6], [-lip - 1.4, -16.6], [-lip - 1.4, -10]].map(([x, y]) => new THREE.Vector2(x, y)));
      add(new THREE.ExtrudeGeometry(end, { depth: 2.4, bevelEnabled: false }).translate(0, 0, s * (long / 2 + 0.6) - 1.2));
      // what a tube plugs into
      for (const t of gap ? [-gap, gap] : [0]) add(rod(4.6, 9, 14).rotateX(Math.PI / 2).translate(t, TUBE.y, s * (long / 2 - 5)));
    }
    const whole = gathered(pieces.map((piece) => {
      const [p, n] = [piece.getAttribute("position"), piece.getAttribute("normal")];
      const uv = new Float32Array(p.count * 2);
      for (let i = 0; i < p.count; i++) {
        let lit = 0;
        for (const t of gap ? [-gap, gap] : [0]) {
          const [dx, dy] = [t - p.getX(i), TUBE.y - p.getY(i)];
          const far = Math.max(4, Math.hypot(dx, dy));
          lit += Math.max(0, (dx * n.getX(i) + dy * n.getY(i)) / far) / far;
        }
        // the ends of it see a tube end on, and the outside of it sees only the room
        const inside = Math.abs(n.getZ(i)) > 0.9 ? (Math.abs(p.getZ(i)) < long / 2 ? 0.34 : 0.13) : 0;
        uv.set([Math.min(0.98, Math.max(inside, 0.11 + 0.05 * n.getY(i) * -1 + lit * 5.2)), 0.5], i * 2);
      }
      piece.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
      return piece;
    }));
    return whole;
  };
  const batten = (x: number, z: number, y = 430) => {
    const long = 274;
    trays.push(tray(long, 37, TUBE.x).translate(x, y, z));
    for (const s of [-1, 1]) {
      strung(v3(x, y + 4, z + s * 92), v3(x, intoRock(x), z + s * 92), 1.7, zinc, 6);
      fix(slab(17, 5, 9, { ease: 1.4 }), zinc, x, y + 11, z + s * 92);
      tubes.push(rod(3.1, long - 18, 10).rotateX(Math.PI / 2).translate(x + s * TUBE.x, y + TUBE.y, z));
    }
  };
  const lamps = [[0, 170, 330_000], [0, -760, 380_000], [-775, -330, 250_000], [775, -450, 250_000]] as const;
  for (const [x, z, candela] of lamps) {
    batten(x, z);
    const lamp = bareLamp({ colour: palette.light, candela, at: v3(x, 400, z), size: 46, map: 1024, clear: 30 });
    lamp.shadow.camera.near = 12;
    scene.add(lamp);
  }
  /* One on the bulkhead over the door, on arms, close enough in to rake down
     the concrete and find everything that is wrong with it. */
  {
    const [y, out] = [FLOOR + 636, 58];
    trays.push(tray(236, 25, 0).rotateY(Math.PI / 2).translate(0, y, G.frontZ - out));
    for (const s of [-1, 1]) {
      fix(slab(9, 7, out, { ease: 1.8 }), zinc, s * 74, y + 8, G.frontZ - out / 2);
      fix(slab(26, 34, 4, { ease: 1.4 }), zinc, s * 74, y + 4, G.frontZ - 2);
    }
    tubes.push(rod(3.1, 216, 10).rotateZ(Math.PI / 2).translate(0, y - 10, G.frontZ - out));
    const rake = new THREE.PointLight(palette.light, 52_000, 2400, 2);
    rake.position.set(0, y - 26, G.frontZ - out - 8);
    scene.add(rake);
  }
  /* Behind the grille: too far off for a shadow of theirs to be told from any
     other, so they are not asked for one. */
  for (const z of [-1700, -2620, -3540]) {
    batten(0, z);
    for (const x of [-740, 740]) batten(x, z + 260);
    if (z < -3000) continue;
    const lamp = new THREE.PointLight(palette.light, 420_000, 5200, 2);
    lamp.position.set(0, 400, z);
    scene.add(lamp);
  }
  {
    scene.add(new THREE.Mesh(gathered(tubes), glow));
    // from the grey of its outside to as white as paint gets beside a tube
    const ramp = new Uint8Array(64 * 4);
    for (let i = 0; i < 64; i++) ramp.fill(Math.round((i / 63) * 255), i * 4, i * 4 + 3).fill(255, i * 4 + 3, i * 4 + 4);
    const shades = keep(new THREE.DataTexture(ramp, 64, 1));
    shades.magFilter = shades.minFilter = THREE.LinearFilter;
    shades.needsUpdate = true;
    const tin = keep(lightSource(palette.light, TRAY, { emissiveMap: shades }));
    // what it shows is the light of the tubes, which has been counted
    tin.userData["source"] = true;
    scene.add(put(gathered(trays), tin));
  }

  /* ---------- the duct ---------- */
  {
    const [x, y, r] = [-560, 536, 62];
    const [from, to] = [FAR_END + 40, G.frontZ + 6];
    const skin = kept(jacket());
    const foil = keep(new THREE.MeshStandardMaterial({
      map: skin.colour, normalMap: skin.relief, roughnessMap: skin.finish, metalnessMap: skin.finish,
      color: "#e3e8ea", roughness: 1, metalness: 0.85, normalScale: new THREE.Vector2(0.8, 0.8),
    }));
    const pipes = ([[GRILLE - 200, to, 44, 110], [from, GRILLE - 200, 24, 40]] as const).map(([a, b, round, along]) => {
      const pipe = new THREE.CylinderGeometry(r, r, b - a, round, along, true).rotateX(Math.PI / 2).translate(x, y, (a + b) / 2);
      const [position, uv] = [pipe.getAttribute("position"), pipe.getAttribute("uv")];
      for (let i = 0; i < position.count; i++) {
        const [px, py, pz] = [position.getX(i) - x, position.getY(i) - y, position.getZ(i)];
        const turn = Math.atan2(py, px);
        // lagging is soft: it sags between its straps and is nipped in at each
        const strap = Math.abs((((pz + 6000) / 190) % 1) - 0.5) * 2;
        const fat = 1 + 0.022 * Math.sin(turn * 3 + pz / 60) * drift(pz / 90, turn + 9, 71) + 0.045 * (1 - smooth(0.7, 1, strap)) - 0.02;
        position.setXYZ(i, x + px * fat, y + py * fat, pz);
        uv.setXY(i, (pz + 6000) / JACKET.length, uv.getX(i));
      }
      pipe.computeVertexNormals();
      return pipe;
    });
    scene.add(put(gathered(pipes), foil));
    // a band round it at every hanger, a rod either side up to the roof, and frost at the joints the cold gets out of
    for (let k = Math.ceil((GRILLE - 1500 + 6000) / 190); k * 190 - 6000 < to - 20; k++) {
      const z = k * 190 - 6000;
      fix(new THREE.CylinderGeometry(r, r, 9, 48, 1, true).rotateX(Math.PI / 2), zinc, x, y, z);
      for (const s of [-1, 1]) {
        fix(slab(9, 14, 9, { ease: 1.4 }), zinc, x + s * (r + 4), y + 2, z);
        strung(v3(x + s * (r + 4), y, z), v3(x + s * (r + 4), intoRock(x + s * (r + 4)), z), 1.9, zinc, 6);
      }
      const cold = 0.2 + 0.75 * smooth(200, -1300, z);
      const ring = new THREE.CylinderGeometry(r, r, 52, 46, 11, true);
      const position = ring.getAttribute("position");
      for (let i = 0; i < position.count; i++) {
        const [px, py, pz] = [position.getX(i), position.getY(i), position.getZ(i)];
        const turn = Math.atan2(pz, px);
        const lumps = drift(turn * 9 + k * 7, py / 6, 431) * 0.55 + drift(turn * 24 + k * 7, py / 2.6, 432) * 0.45;
        // it hangs heaviest underneath, where the damp ran to before it froze
        const much = cold * (1 - Math.abs(py) / 26) * (1.1 + 0.4 * Math.sin(turn)) - 0.28 - (lumps - 0.5) * 0.7;
        const out = (r + (much > 0 ? 1.5 + 6.5 * Math.min(1, much * 1.6) * (0.6 + lumps * 0.7) : -3)) / r;
        position.setXYZ(i, px * out, py, pz * out);
      }
      const uv = ring.getAttribute("uv");
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2.15, uv.getY(i) * 0.29);
      ring.computeVertexNormals();
      fix(ring.rotateX(Math.PI / 2), hoar, x, y, z);
    }
    fix(slab(184, 184, 6, { ease: 2 }), zinc, x, y, G.frontZ - 3);
    // the fan that pushes it: a drum in the line, with its motor box underneath
    const drum = -120;
    fix(turned([[0, 0], [66, 0], [76, 3], [78, 8], [78, 138], [76, 143], [66, 146], [0, 146]], 48).rotateX(Math.PI / 2), enamel, x, y, drum);
    for (const z of [drum + 6, drum + 140]) {
      fix(new THREE.TorusGeometry(79, 4, 8, 56), zinc, x, y, z);
      for (let i = 0; i < 12; i++) fix(rod(2.8, 12, 6).rotateX(Math.PI / 2), zinc, x + Math.cos((i / 12) * Math.PI * 2 + 0.2) * 79, y + Math.sin((i / 12) * Math.PI * 2 + 0.2) * 79, z);
    }
    fix(slab(62, 40, 76, { ease: 4 }), zinc, x, y - 92, drum + 73);
  }

  /* ---------- the cooler ---------- */
  {
    const { x, y, z } = COOLER;
    const [w, h, d] = [500, 112, 124];
    fix(slab(w, h, d, { ease: 4 }), enamel, x, y, z);
    fix(slab(w + 12, 8, d + 26, { ease: 2 }), zinc, x, y - h / 2 - 6, z + 6);
    for (const s of [-1, 1]) {
      fix(slab(5, h + 6, d + 4, { ease: 1.4 }), zinc, x + s * (w / 2 + 2), y, z);
      for (const e of [-1, 1]) strung(v3(x + s * (w / 2 - 30), y + h / 2 - 3, z + e * 40), v3(x + s * (w / 2 - 30), intoRock(x + s * (w / 2 - 30)), z + e * 40), 2.4, zinc, 6);
    }
    const fan = scans.model("fan", 1.06);
    const blades = meshOf(fan);
    const fans = [-164, 0, 164];
    for (const at of fans) {
      fix(new THREE.CircleGeometry(48, 40), dark, x + at, y, z + d / 2 + 1.6);
      if (!blades) continue;
      const one = blades.clone();
      one.geometry.computeBoundingBox();
      const middle = one.geometry.boundingBox!.getCenter(v3(0, 0, 0));
      one.scale.setScalar(METRE * 1.06);
      one.position.set(x + at, y, z + d / 2 + 15).addScaledVector(middle, -METRE * 1.06);
      scene.add(one);
    }
    // it is furred with its own frost: thickest along the tray and in the corners, blown clear in front of each fan
    const clear = (px: number, py: number) => Math.min(...fans.map((at) => Math.hypot(px - at, py)));
    frosted(w, h, 11, v3(x, y, z + d / 2), v3(0, 0, 1), (px, py) => 0.34 + 0.5 * smooth(4, -52, py) + 0.35 * smooth(20, 54, py) + 0.24 * smooth(200, 246, Math.abs(px)) - 1.4 * smooth(66, 52, clear(px, py)), 3.9);
    frosted(w + 12, d + 20, 9, v3(x, y + h / 2, z), UP, (px, py) => 0.62 + 0.3 * smooth(140, 250, Math.abs(px)) + 0.2 * smooth(20, 70, Math.abs(py)), 9);
    frosted(d, h, 9, v3(x - w / 2 - 4.5, y, z), v3(-1, 0, 0), (px, py) => 0.44 + 0.5 * smooth(6, -54, py) + 0.2 * smooth(30, 60, Math.abs(px)));
    frosted(w + 12, 9, 8, v3(x, y - h / 2 - 6, z + 6 + (d + 26) / 2), v3(0, 0, 1), (px) => 0.75 + 0.2 * Math.sin(px / 23), 2.4);
    frosted(w + 8, d + 22, 7, v3(x, y - h / 2 - 10, z + 6), v3(0, -1, 0), (px, py) => 0.62 + 0.4 * smooth(20, 72, Math.abs(py)), 5.6);
    // it drips from its tray when it defrosts, and is caught at it
    const drips: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 58; i++) {
      const long = 4 + speck(i, 1, 161) ** 3 * 46;
      const wide = 1 + long * 0.06;
      const drip = turned([[0, -long], [0.25, -long * 0.94], [wide * 0.55, -long * 0.45], [wide, -0.5], [wide * 1.3, 1]], 8);
      drips.push(drip.translate(x + (speck(i, 2, 161) - 0.5) * (w - 4), y - h / 2 - 11, z + 6 + (d + 26) / 2 - 2 - speck(i, 3, 161) * 5));
    }
    const ice = put(gathered(drips), keep(new THREE.MeshPhysicalMaterial({ color: "#e6eff3", roughness: 0.12, transparent: true, opacity: 0.78, depthWrite: false })));
    ice.castShadow = false;
    scene.add(ice);
    /* What feeds it: two lagged pipes, out of its end, round, and up into the
       rock, one behind the other in the gap between it and the cables. The
       frost on them starts at the cooler, is thickest where the elbow holds
       the wet, and has given up by the roof. */
    for (const [i, r] of [[0, 8], [1, 11]] as const) {
      const [px, py, pz] = [x - w / 2 - 19 - i * 1.5, y - 20 + i * 34, z + 30 - i * 56];
      const [side, bend, roof] = [x - w / 2 + 4, 12 + r, intoRock(px)];
      const run = new THREE.CurvePath<THREE.Vector3>();
      run.add(new THREE.LineCurve3(v3(side, py, pz), v3(px + 12, py, pz)));
      run.add(new THREE.QuadraticBezierCurve3(v3(px + 12, py, pz), v3(px, py, pz), v3(px, py + bend, pz)));
      run.add(new THREE.LineCurve3(v3(px, py + bend, pz), v3(px, roof, pz)));
      const pipe = run as unknown as THREE.Curve<THREE.Vector3>;
      fix(new THREE.TubeGeometry(pipe, 90, r, 18), backing);
      fix(rod(r + 5, 5, 24).rotateZ(Math.PI / 2), zinc, side - 4, py, pz);
      // clips, up to where it goes in
      for (const up of [96, 176]) fix(rod(r + 1.6, 6, 24), zinc, px, py + up, pz);
      const long = pipe.getLength();
      fix(sleeve(pipe, r, 6.5, (t, turn) => {
        const at = t * long;
        return 0.98 - 0.78 * smooth(46, 210, at + 70 * (drift(at / 30, turn + i * 9, 251) - 0.5)) + 0.3 * smooth(34, 8, Math.abs(at - 22));
      }, 453 + i), hoar);
    }
  }

  /* ---------- a tray of cables, right of the lamps ---------- */
  {
    const [x, y] = [236, 566];
    const [from, to] = [FAR_END + 40, G.frontZ];
    const bottom = block(58, 2, to - from);
    const under = bottom.getAttribute("uv");
    const at = bottom.getAttribute("position");
    for (let i = 0; i < under.count; i++) under.setXY(i, (at.getX(i) / 58) * 3, at.getZ(i) / UPRIGHT.pitch);
    fix(bottom, slotted, x, y, (from + to) / 2);
    for (const s of [-1, 1]) fix(slab(2, 13, to - from, { ease: 0.6 }), zinc, x + s * 29, y + 6, (from + to) / 2);
    for (const [off, r] of [[-17, 4.4], [-7, 3.4], [2, 5.2], [14, 3.8]] as const) fix(rod(r, to - from, 10).rotateX(Math.PI / 2), rubber, x + off, y + 2 + r, (from + to) / 2);
    // where it goes through the wall there is a plate round it, as there is round the duct
    fix(slab(112, 62, 6, { ease: 2 }), zinc, x, y + 5, to - 3);
    for (let z = to - 150; z > -2900; z -= 270) {
      fix(slab(78, 5, 8, { ease: 1.4 }), zinc, x, y - 4, z);
      for (const s of [-1, 1]) strung(v3(x + s * 35, y - 6, z), v3(x + s * 35, intoRock(x + s * 35), z), 1.9, zinc, 6);
    }
    /* A flex off it to every lamp in the middle, hung slack along the roof and
       down the lamp's own rod. Pulled tight across the gap it was a black line
       in the air with nothing to say what it was. */
    for (const z of [170, -760, -1700]) {
      const rodZ = z + 92;
      const slack = new THREE.CatmullRomCurve3([v3(x - 30, y + 3, rodZ + 6), v3(x - 52, y - 10, rodZ + 5), v3(x - 120, y - 21, rodZ + 4), v3(60, y - 14, rodZ + 3), v3(7, y - 2, rodZ + 2), v3(2.6, y - 20, rodZ + 2), v3(2.6, 470, rodZ + 2), v3(4, 439, rodZ + 1)]);
      fix(new THREE.TubeGeometry(slack, 60, 1.5, 7), flex);
      for (const h of [y - 26, 486]) fix(slab(6, 2.4, 6, { ease: 0.8 }), rubber, 1.4, h, rodZ + 1);
    }
  }

  /* ---------- the boxes ---------- */
  const shapes = { small: boxShape(...BOX.small), long: boxShape(...BOX.long), flat: boxShape(...BOX.flat), far: farShape(...BOX.small), farLong: farShape(...BOX.long) };
  const scanned = meshOf(scans.model("carton"));
  const carton = scanned?.geometry ?? null;
  const plastic = keep(new THREE.MeshStandardMaterial({ map: scratched, roughnessMap: rubbed, roughness: 0.92, vertexColors: true }));
  const card = scanned && keep((scanned.material as THREE.MeshStandardMaterial).clone());
  if (card) card.vertexColors = true;
  /** boxes and what is written on them, wherever they are being stacked just now: the racks, or something that can be moved */
  type Stack = { readonly stood: Record<keyof typeof shapes, Copy[]>; readonly cartons: Copy[]; readonly labels: Label[] };
  const stack = (): Stack => ({ stood: { small: [], long: [], flat: [], far: [], farLong: [] }, cartons: [], labels: [] });
  const racked = stack();
  let { stood, cartons, labels } = racked;
  /** everything cut and everything stacked, each of them one mesh, in here */
  const hang = (into: THREE.Object3D, cut: Cut, boxes: Stack) => {
    const made = (Object.keys(shapes) as (keyof typeof shapes)[]).filter((kind) => boxes.stood[kind].length).map((kind) => copies(shapes[kind], boxes.stood[kind], true));
    if (made.length) into.add(put(gathered(made), plastic));
    if (carton && card && boxes.cartons.length) into.add(put(copies(carton, boxes.cartons, false), card));
    if (boxes.labels.length) {
      const sheet = put(stuck(boxes.labels), print);
      sheet.castShadow = false;
      into.add(sheet);
    }
    for (const [material, pieces] of cut) into.add(put(gathered(pieces), material));
  };
  /** the dark under one thing, laid under another: which is the same thing, unless that is not here to be measured */
  const darken = (thing: THREE.Object3D, into: THREE.Object3D) => {
    const under = underfoot(thing);
    if (!under) return;
    const shade = put(under.sheet, keep(new THREE.MeshStandardMaterial({ color: "#000000", map: keep(under.dark), roughness: 1, transparent: true, depthWrite: false })));
    shade.castShadow = false;
    // over whatever is painted on the floor
    shade.renderOrder = 40;
    into.add(shade);
  };
  /**
   * Something a person could pick up and stand somewhere else. It is one
   * object with everything of its own inside it, its foot on the floor where
   * world.ts has it, and none of it is part of the building. Inside `make`
   * it stands in the middle of an empty floor, facing you.
   */
  const movable = (at: Pick<Standing, "key" | "x" | "z" | "rot">, make: (into: THREE.Group) => void) => {
    const thing = new THREE.Group();
    thing.position.set(at.x, FLOOR, at.z);
    thing.rotation.y = (at.rot * Math.PI) / 180;
    thing.userData["movable"] = at.key;
    const [cut, boxes]: [Cut, Stack] = [new Map(), stack()];
    fixed = cut;
    ({ stood, cartons, labels } = boxes);
    make(thing);
    hang(thing, cut, boxes);
    fixed = building;
    ({ stood, cartons, labels } = racked);
    darken(thing, thing);
    scene.add(thing);
  };
  /** the middle of a floor with nothing else on it */
  const HERE = new THREE.Matrix4();
  const roll = dice(5);
  let next = 0;
  /** the next number, and never the same one twice: 7919 goes into nine thousand no whole number of times */
  let given = 0;
  const numbered = () => 1000 + ((given++ * 7919 + 2741) % 9000);
  /** has this rack had its torn box yet? one box was photographed, and it has a tear in it anybody would know again */
  let torn = false;
  // faded: a bank keeps what it is sent, in whatever it was sent in. most of it is grey
  const plastics = ["#7e878c", "#7e878c", "#969da0", "#3b3f42", "#3b3f42", "#565d61", "#b3b8b8", "#50697a", "#5d7364", "#a9ada6"].map((c) => new THREE.Color(c).multiplyScalar(1.2));
  const cards = ["#ffffff", "#e8e2d8", "#dcdcdc", "#f4ead8"].map((c) => new THREE.Color(c));
  const stains = ["#a58a63", "#b3966e", "#8d8577", "#7d8279"].map((c) => new THREE.Color(c));
  const pick = <T,>(list: readonly T[]) => list[Math.floor(roll() * list.length)]!;
  const lot = (plain = false): Lot => {
    const r = roll();
    const kind: Kind = r < 0.42 ? "small" : r < 0.72 ? "long" : r < 0.82 || plain ? "flat" : r < 0.93 && carton ? "carton" : "pine";
    if (kind === "carton") {
      const s = METRE * (0.86 + roll() * 0.18);
      // end on, or side on
      const [w, d] = roll() < 0.45 ? [0.387, 0.516] : [0.516, 0.387];
      return { kind, dye: pick(cards), size: v3(w * s, 0.342 * s, d * s), left: 1 + Math.floor(roll() * 3), high: 1 };
    }
    if (kind === "pine") return { kind, dye: pick(stains), size: v3(76 + roll() * 12, 44 + roll() * 12, 104), left: 1 + Math.floor(roll() * 2), high: roll() < 0.5 ? 2 : 1 };
    const [w, h, d] = BOX[kind];
    return { kind, dye: pick(plastics), size: v3(w, h, d).multiplyScalar(METRE), left: 2 + Math.floor(roll() * 5), high: kind === "flat" ? 3 : 2 };
  };
  /** one box, its foot at y and the middle of it at x and z, in a rack's own space. `named` is which of its ends has a label on it */
  const box = (l: Lot, frame: THREE.Matrix4, x: number, y: number, z: number, { back = false, both = false, far = false } = {}) => {
    const at = new THREE.Matrix4().makeRotationY((roll() - 0.5) * 0.05 + (back ? Math.PI : 0)).setPosition(x, y, z).premultiply(frame);
    const { x: w, y: h, z: d } = l.size;
    const cell = (next++ * 7) % LABELS;
    const number = numbered();
    const label = (lw: number, px: number, py: number, out: number, behind = false) => {
      const flat = new THREE.Matrix4().makeRotationY(behind ? Math.PI : 0);
      flat.setPosition(px, py, behind ? -out : out);
      labels.push({ at: flat.premultiply(at), w: lw, h: lw / 2, cell, ...(far ? {} : { number }) });
    };
    const where = v3(0, 0, 0).setFromMatrixPosition(at);
    const cold = Math.min(0.55, chill(where.x, where.y, where.z) * 0.7);
    if (l.kind === "pine") {
      const board = (bw: number, bh: number, bd: number, px: number, py: number, pz: number, shade = 1) =>
        fix(dyed(far ? block(bw, bh, bd).toNonIndexed() : slab(bw, bh, bd, { ease: 1.1 }), l.dye.clone().multiplyScalar(shade)), pine, px, py, pz, at);
      const courses = h > 50 ? 3 : 2;
      const tall = (h - 5) / courses;
      for (let i = 0; i < courses; i++) {
        const shade = 0.88 + roll() * 0.24;
        for (const s of [-1, 1]) {
          board(w - 5, tall - 1.2, 4, 0, tall * (i + 0.5), s * (d / 2 - 2), shade);
          board(4, tall - 1.2, d - 9, s * (w / 2 - 2), tall * (i + 0.5), 0, shade);
        }
      }
      for (let i = 0; i < 3; i++) board(w + 1.5, 4, d / 3 - 1, 0, h - 2.5, (i - 1) * (d / 3), 0.92 + roll() * 0.16);
      for (const s of [-1, 1]) for (const e of [-1, 1]) board(9, h - 6, 3.4, s * (w / 2 - 10), h / 2 - 2, e * (d / 2 + 1.2), 0.9);
      label(36, 0, h * 0.5, d / 2 + 0.8);
      if (both) label(36, 0, h * 0.5, d / 2 + 0.8, true);
      return;
    }
    if (l.kind === "carton") {
      const s = h / 0.342;
      /* Which side of it is to the front, and whether it is the box or its
         reflection: no two that stand together are the same way about. The end
         with the tear in it comes out once to a rack. */
      const which = cartons.length;
      const side = w > d;
      const quarter = side ? (which % 3 === 1 ? 1 : 3) : torn ? 0 : 2;
      if (!side) torn = true;
      const turned = quarter !== 1 && which % 2 ? -1 : 1;
      const turn = new THREE.Matrix4().makeScale(turned * s, s, s).multiply(new THREE.Matrix4().makeRotationY((quarter * Math.PI) / 2)).multiply(new THREE.Matrix4().makeTranslation(-0.001, 0, -0.033));
      cartons.push({ at: at.clone().multiply(turn), dye: l.dye.clone().multiplyScalar(0.92 + roll() * 0.14), seen: 0, cold });
      label(36, (roll() - 0.5) * 8, h * 0.6, d / 2 + 1.4);
      return;
    }
    const list = far ? stood[l.kind === "long" ? "farLong" : "far"] : stood[l.kind];
    list.push({ at: at.clone().scale(v3(METRE, METRE, METRE)), dye: l.dye.clone().multiplyScalar(0.9 + roll() * 0.2), seen: 0, cold });
    // in a holder on its front, under the hand hold
    const [high, wide] = l.kind === "flat" ? [0.36, 30] : [0.38, 38];
    label(wide, 0, h * high, d / 2 - 0.5);
    if (both && l.kind !== "small") label(wide, 0, h * high, d / 2 - 0.5, true);
  };

  /**
   * A shelf of a rack stocked from one end to the other, a lot at a time, with
   * gaps where something was taken out. Small ones stand two deep, everything
   * is stacked as high as it goes, and nothing is quite in line.
   */
  const stock = (frame: THREE.Matrix4, from: number, to: number, y: number, high: number, deep: number, { both = false, far = false, sparse = 0.08 } = {}) => {
    let at = from;
    let l = lot(far);
    for (let guard = 0; guard < 40; guard++) {
      if (l.left-- <= 0) l = lot(far);
      // nothing that would stick out of the back of a shallow shelf: it came through the sheet the canon stands against
      while (l.size.z > deep) l = lot(far);
      const { x: w, y: h, z: d } = l.size;
      if (at + w > to) {
        if (to - at < 60 || w < 80) break;
        l = lot(far);
        continue;
      }
      const rows = d * 2 < deep ? [1, -1] : [0];
      for (const row of rows) {
        if (roll() < sparse) continue;
        const up = Math.max(1, Math.min(l.high - (roll() < 0.3 ? 1 : 0), Math.floor((high - 2) / h)));
        const mid = row ? row * (deep / 2 - d / 2 - 3) : (roll() - 0.5) * Math.max(2, deep - d - 6);
        for (let k = 0; k < up; k++) box(l, frame, at + w / 2 + (roll() - 0.5) * 3, y + k * (h + 0.3), mid + (roll() - 0.5) * 4, { back: row < 0, both, far });
      }
      at += w + 2 + roll() * 5;
    }
  };

  /* ---------- the racks ---------- */
  const LEVELS = [20, 140, 260, 380, 496] as const;
  type Row = Pick<Standing, "x" | "z" | "rot" | "width" | "depth">;
  const rack = ({ x, z, rot, width: w, depth: d }: Row, bay: number, { both = false, far = false } = {}) => {
    const frame = new THREE.Matrix4().makeRotationY((rot * Math.PI) / 180).setPosition(x, FLOOR, z);
    const bays = Math.max(1, Math.round(w / 285));
    const tall = 512;
    torn = false;
    const step = (w - UPRIGHT.width) / bays;
    for (let i = 0; i <= bays; i++) {
      const px = -w / 2 + UPRIGHT.width / 2 + i * step;
      for (const s of [-1, 1]) {
        if (far) fix(block(UPRIGHT.width - 3, tall, 11), dulled, px, tall / 2, s * (d / 2 - 7), frame);
        else upright(tall, px, s * (d / 2 - 7), frame);
      }
      if (!far) lattice(44, 484, px, d - 26, frame);
    }
    for (let i = 0; i < bays; i++) {
      const mid = -w / 2 + UPRIGHT.width / 2 + (i + 0.5) * step;
      const clear = step - UPRIGHT.width;
      LEVELS.forEach((y, level) => {
        for (const s of [-1, 1]) {
          if (far) {
            fix(block(clear, 15, 7), orange, mid, y - 10, s * (d / 2 - 6), frame);
            continue;
          }
          fix(slab(clear - 5, 15, 7, { ease: 1.6 }), orange, mid, y - 10, s * (d / 2 - 6), frame);
          for (const e of [-1, 1]) {
            fix(block(3.4, 26, 15), orange, mid + e * (clear / 2 - 2), y - 12, s * (d / 2 - 7), frame);
            fix(block(20, 24, 2.6), orange, mid + e * (clear / 2 + 5.5), y - 12, s * (d / 2 + 0.8), frame);
          }
          const here = v3(mid, y, 0).applyMatrix4(frame);
          const cold = chill(here.x, here.y, here.z);
          if (cold > 0.2) frosted(clear, 15, 3.4, v3(mid, y - 10, s * (d / 2 - 2.5)), v3(0, 0, s), (_, py) => cold * 0.7 + 0.35 * smooth(0, 7, py) - 0.1, 4.8, frame);
        }
        fix(block(clear - 2, 2, d - 5), far ? dulled : zinc, mid, y - 1.2, 0, frame);
        stock(frame, mid - clear / 2 + 4, mid + clear / 2 - 3, y, level === 4 ? 64 : 100, d - 4, { both, far, sparse: level === 4 ? 0.3 : 0.07 });
        // which shelf this is
        if (level > 0 && !far) for (const s of both ? [1, -1] : [1]) labels.push({ at: new THREE.Matrix4().makeRotationY(s > 0 ? 0 : Math.PI).setPosition(mid - s * (clear / 2 - 40), y - 10, s * (d / 2 - 1.9)).premultiply(frame), w: 26, h: 13, cell: LABELS + ((bay + i) % SHEET.columns) });
      });
    }
  };
  rack(spot("rack-middle"), 0, { both: true });
  rack(spot("rack-left"), 2);
  rack(spot("rack-right"), 5);
  // the same rows, going on behind the grille
  for (const [x, rot] of [[-492, 90], [492, -90], [-988, 90], [988, -90]] as const) {
    rack({ x, z: GRILLE - 44 - 290, rot, width: 580, depth: 124 }, x > 0 ? 1 : 3, { both: Math.abs(x) < 600 });
    for (let k = 0; k < 3; k++) rack({ x, z: GRILLE - 650 - 285 - k * 600, rot, width: 570, depth: 124 }, k, { far: true, both: Math.abs(x) < 600 });
  }

  /* ---------- the grille across the tunnel ---------- */
  {
    const [z, high] = [GRILLE, 604];
    const bars: THREE.BufferGeometry[] = [];
    for (let x = -1044; x <= 1044; x += 25) bars.push(block(4.2, high - 10, 4.2).translate(x, FLOOR + high / 2 + 4, z));
    fix(gathered(bars), dulled);
    for (const [y, tall] of [[9, 12], [230, 9], [high, 14]] as const) {
      fix(slab(2110, tall, 15, { ease: 1.8 }), dulled, 0, FLOOR + y, z);
      if (y < 600) frosted(2110, 15, 6, v3(0, FLOOR + y + tall / 2, z), UP, (x) => 0.2 + 0.7 * chill(x, y < 100 ? COOLER.y : FLOOR + y, z) + 0.15 * Math.sin(x / 31), 4.6);
    }
    for (const x of [-1050, -430, 430, 1050]) {
      fix(slab(22, high + 12, 22, { ease: 2.4 }), dulled, x, FLOOR + high / 2 + 6, z);
      fix(block(52, 5, 52), dulled, x, FLOOR + 2.5, z);
      fix(heap(40, 13, Math.round(x + 2000)), hoar, x, FLOOR + 3, z + 4);
    }
    // a gate in it, and what keeps it shut
    fix(slab(12, high - 40, 18, { ease: 2 }), dulled, -540, FLOOR + high / 2, z + 1);
    fix(slab(34, 62, 26, { ease: 3 }), enamel, -554, FLOOR + 236, z + 6);
    fix(rod(4, 40, 10), zinc, -554, FLOOR + 236, z + 28);
  }

  /* ---------- the shelves the canon is on ----------
     The same steel, painted, with the same feet and slots, on the boards
     world.ts measured its cases to: see `shelved`. */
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
    /* Its back is half way in. A case is a hand deep and the steel is most of a
       metre: with the back at the back, each stood in front of a dark hole. The
       other half faces the aisle behind, and is stocked like any other. */
    const half = 27;
    const sheets = Math.max(1, Math.round(clear / 170));
    for (let i = 0; i < sheets; i++) {
      const wide = clear / sheets;
      fix(slab(wide - 0.8, h + 6, 3, { ease: 1.2 }), backing, -clear / 2 + (i + 0.5) * wide, middle, half, frame);
      // a strip behind each joint: through a gap a finger wide you saw a lamp four racks off, and it went on and off as you leaned
      if (i) fix(block(12, h + 6, 1.4), dark, -clear / 2 + i * wide, middle, half - 2.2, frame);
    }
    for (const s of [-1, 1]) fix(block(4, h, 40), zinc, s * (clear / 2 - 1), middle, half + 16, frame);
    if (unit.rot) {
      const behind = frame.clone().multiply(new THREE.Matrix4().makeRotationY(Math.PI)).multiply(new THREE.Matrix4().makeTranslation(0, 0, (deep / 2 - half) / 2 + 1));
      const room = deep / 2 + half - 6;
      for (let r = 0; r < tiers; r++) {
        const y = foot + (h / tiers) * r + (r ? 6 : 8);
        const gap = h / tiers - 14;
        const levels = gap > 150 ? 2 : 1;
        for (let k = 0; k < levels; k++) {
          const at = y + (k * h) / tiers / 2;
          if (k) {
            fix(block(clear, 2, room), zinc, 0, at - 1, -(deep / 2 - half) / 2 - 14, frame);
            fix(slab(clear - 3, 12, 7, { ease: 1.6 }), enamel, 0, at - 6, -deep / 2 + 4, frame);
          }
          stock(behind, -clear / 2 + 5, clear / 2 - 4, at + 0.3, Math.min(100, gap / levels - 12), room - 2, { sparse: 0.05 });
        }
      }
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
      // the plate hides the top of it from this side. from the other it is somewhere to put things
      if (unit.rot) stock(frame.clone().multiply(new THREE.Matrix4().makeRotationY(Math.PI)), -clear / 2 + 12, clear / 2 - 12, foot - 107.6, 84, deep - 12, { sparse: 0.2 });
      const doors = Math.max(2, Math.round(w / 165));
      const wide = (w + 16) / doors;
      for (let i = 0; i < doors; i++) {
        const [from, to] = [Math.max(-clear / 2 + 1, -(w + 16) / 2 + wide * i + 2), Math.min(clear / 2 - 1, -(w + 16) / 2 + wide * (i + 1) - 2)];
        const [x, y] = [(from + to) / 2, 26 + lid / 2 - 3];
        fix(slab(to - from, lid + 4, 5, { ease: 1.8 }), enamel, x, y, deep / 2 + 15, frame);
        fix(slab(4, 34, 5, { ease: 1.6 }), zinc, x + (i % 2 ? -1 : 1) * ((to - from) / 2 - 13), y + 4, deep / 2 + 20, frame);
        // air has to get at what is in it
        for (let k = 0; k < 4; k++) fix(slab((to - from) * 0.42, 3, 2.4, { ease: 1 }), rubber, x + (i % 2 ? 1 : -1) * wide * 0.12, y + lid / 2 - 12 - k * 7, deep / 2 + 16.9, frame);
      }
    }
    return { frame, top: top + 8, clear, deep };
  };
  for (const unit of world.units) {
    if (unit.furniture !== "shelf") continue;
    const { frame, top, clear, deep } = shelving(unit);
    // more of the same on top of it, where there is anywhere to put it
    if (top < 500) stock(frame, -clear / 2 + 8, clear / 2 - 8, top + 0.4, 100, deep - 26, { both: true, sparse: 0.25 });
  }

  /* ---------- what came in this week: a pallet of it, and the truck it came on ---------- */
  movable(spot("pallet"), () => {
    const bare = new THREE.Color("#a38a66");
    const plank = (w: number, h: number, d: number, px: number, py: number, pz: number) =>
      fix(dyed(slab(w, h, d, { ease: 1.2 }), bare.clone().multiplyScalar(0.8 + roll() * 0.35)), pine, px, py, pz);
    for (const pz of [-63, 0, 63]) {
      plank(217, 4, 18, 0, 2.2, pz);
      for (const px of [-95, 0, 95]) plank(26, 14, 18, px, 11.4, pz);
    }
    for (const px of [-95, 0, 95]) plank(26, 4, 145, px, 20.6, 0);
    for (const pz of [-61, -31, 0, 31, 61]) plank(217, 4, pz === 0 || Math.abs(pz) === 61 ? 26 : 18, 0, 24.8, pz);
    const top = 27.2;
    const on = (kind: Kind, dye: THREE.Color, px: number, tier: number, pz: number) => {
      const [w, h, d] = kind === "carton" || kind === "pine" ? [0.387, 0.342, 0.516] : BOX[kind];
      box({ kind, dye, size: v3(w, h, d).multiplyScalar(METRE), left: 1, high: 1 }, HERE, px, top + tier, pz, { both: true });
    };
    const tall = BOX.long[1] * METRE + 0.3;
    for (const px of [-73, 1, 75]) on("long", plastics[px < 0 ? 3 : 0]!, px, 0, 8);
    on("long", plastics[3]!, -72, tall, 6);
    on("small", plastics[7]!, 3, tall, 34);
    on("small", plastics[7]!, 0, tall, -24);
    if (carton) on("carton", cards[0]!, 74, tall, 12);
    on("small", plastics[0]!, -70, tall * 2, 20);
  });
  movable(spot("hand-truck"), (into) => {
    const truck = scans.model("hand-truck");
    const body = meshOf(truck);
    if (!truck || !body) return;
    // it was scanned painted red, and red is spoken for
    const paint = keep((body.material as THREE.MeshStandardMaterial).clone());
    if (paint.map) paint.map = keep(resprayed(paint.map, [0.2, 0.29, 0.31]));
    body.material = paint;
    truck.children.forEach((c) => c.position.set(0, 0, -0.25));
    into.add(truck);
  });

  /* ---------- three treads on wheels, for the top shelf, and a stool for the set ---------- */
  movable(spot("steps"), () => {
    const [w, rise, going] = [104, 45, 44];
    const back = -86;
    const tube = (points: readonly THREE.Vector3[], r: number, material: THREE.Material) => {
      const path = new THREE.CurvePath<THREE.Vector3>();
      for (let i = 1; i < points.length; i++) {
        // a bend is as tight as a pipe will go round without creasing
        const [a, b, c] = [points[i - 1]!, points[i]!, points[i + 1]];
        const from = i > 1 ? b.clone().sub(a).setLength(7).add(a) : a;
        if (!c) { path.add(new THREE.LineCurve3(from, b)); continue; }
        const [near, far] = [a.clone().sub(b).setLength(7).add(b), c.clone().sub(b).setLength(7).add(b)];
        path.add(new THREE.LineCurve3(from, near));
        path.add(new THREE.QuadraticBezierCurve3(near, b, far));
      }
      fix(new THREE.TubeGeometry(path as unknown as THREE.Curve<THREE.Vector3>, 60, r, 10), material);
    };
    for (let i = 0; i < 3; i++) {
      const [y, z] = [rise * (i + 1), 66 - going * i];
      const deep = i === 2 ? 84 : 48;
      const mid = z + 24 - deep / 2;
      // chequer plate, turned down at the front, with a strip of grit along the edge you put your foot on
      fix(slab(w - 6, 3, deep, { ease: 1 }), zinc, 0, y, mid);
      fix(slab(w - 6, 12, 3, { ease: 1 }), yellow, 0, y - 5, z + 23);
      fix(slab(w - 10, 1.2, 9, { ease: 0.5 }), rubber, 0, y + 1.8, z + 17);
      for (let k = 0; k < Math.floor((deep - 12) / 7); k++) fix(block(w - 18, 0.9, 2), dulled, 0, y + 1.7, z + 8 - k * 7);
    }
    for (const s of [-1, 1]) {
      const x = (s * w) / 2;
      // the side of it: one pipe up the front of the treads and one up the back, tied across at each
      tube([v3(x, 9, 84), v3(x, rise * 3 - 8, -4), v3(x, rise * 3 - 8, back)], 3.2, enamel);
      tube([v3(x, 9, back), v3(x, 250, back), v3(x, 250, back + 40), v3(x, rise * 3 - 6, back + 62)], 3.2, enamel);
      tube([v3(x, 9, 84), v3(x, 9, back)], 3.2, enamel);
      // what each tread is laid on: a pipe from the front leg, where it has got to by then, to the back one
      for (const y of [rise - 5, rise * 2 - 5]) {
        const front = 84 - (88 * (y - 9)) / (rise * 3 - 17);
        fix(rod(2.6, front - back, 8).rotateX(Math.PI / 2), enamel, x, y, (front + back) / 2);
      }
      fix(rod(5.4, 9, 14), rubber, x, 4.5, 80);
      // it goes on its back wheels when you lean on it
      fix(rod(8, 5, 20).rotateZ(Math.PI / 2), rubber, x + s * 6, 8, back);
      fix(rod(2, 14, 8).rotateZ(Math.PI / 2), zinc, x + s * 3, 8, back);
    }
    for (const y of [250, 196]) fix(rod(2.9, w, 10).rotateZ(Math.PI / 2), enamel, 0, y, back);
    fix(rod(2.6, w, 8).rotateZ(Math.PI / 2), enamel, 0, 44, back);
  });
  movable(spot("stool"), (into) => {
    const stool = scans.model("steel-stool", 1.1);
    if (stool) into.add(stool);
  });

  /* ---------- what tells you how cold it is, by the door ---------- */
  {
    const frame = new THREE.Matrix4().makeRotationY(Math.PI).setPosition(470, 20, G.frontZ - 3);
    fix(slab(210, 250, 4, { ease: 1.4 }), zinc, 0, 0, 0, frame);
    for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
      fix(rod(9, 2, 18).rotateX(Math.PI / 2), zinc, a * 88, b * 108, 2.6, frame);
      fix(rod(6, 6, 6).rotateX(Math.PI / 2), zinc, a * 88, b * 108, 6, frame);
    }
    const r = 58;
    fix(turned([[0, 0], [r + 5, 0], [r + 6, 3], [r + 6, 12], [r + 3, 15], [r, 14.5], [r - 1, 9], [0, 9]], 56).rotateX(Math.PI / 2), zinc, -28, 38, 2, frame);
    const dial = put(new THREE.CircleGeometry(r - 1, 56), keep(new THREE.MeshPhysicalMaterial({ map: keep(dialFace()), roughness: 0.6, clearcoat: 1, clearcoatRoughness: 0.03 })));
    dial.applyMatrix4(new THREE.Matrix4().makeTranslation(-28, 38, 12.6).premultiply(frame));
    dial.castShadow = false;
    scene.add(dial);
    const needle = keep(new THREE.MeshStandardMaterial({ color: "#1d1f20", roughness: 0.5 }));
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
    // up into the rock, like the others
    fix(rod(5, 785, 12), zinc, 62, 477.5, 12, frame);
    for (let y = 200; y < 780; y += 120) fix(slab(21, 7, 14, { ease: 1.4 }), zinc, 62, y, 8, frame);
    fix(rod(4, 60, 12), zinc, 62, -18, 12, frame);
  }

  /* ---------- the noticeboard's frame ---------- */
  {
    const { fx, fy, fz, rot, width: w, height: h } = world.board;
    const frame = new THREE.Matrix4().makeRotationY((rot * Math.PI) / 180).setPosition(fx, -fy, fz);
    fix(slab(w, h, 10, { ease: 1.4 }), zinc, 0, 0, 0, frame);
    for (const s of [-1, 1]) {
      fix(slab(13, h + 6, 9, { ease: 2.4 }), enamel, s * (w / 2 - 3.5), 0, 5, frame);
      fix(slab(w - 6, 13, 9, { ease: 2.4 }), enamel, 0, s * (h / 2 - 3.5), 4.8, frame);
    }
  }

  /* ---------- the capsule: a steel box, and the one warm lamp in the place ----------
     The lamp is on a mast bolted to the back of the box, with an arm out over
     its lid: so wherever the box is stood, that is where the light is. */
  movable({ key: "capsule", x: world.capsule.fx, z: world.capsule.fz, rot: world.capsule.rot }, (into) => {
    const { width: w, height: h } = world.capsule;
    fix(slab(w, h - 8, 176, { ease: 6 }), enamel, 0, h / 2 + 4, 0);
    fix(slab(w + 3, 5, 179, { ease: 1.2 }), rubber, 0, h * 0.72, 0);
    for (const s of [-1, 1]) {
      for (const e of [-1, 1]) for (const y of [16, h - 8]) fix(slab(26, 26, 26, { ease: 4 }), zinc, s * (w / 2 - 10.5), y, e * 77.5);
      // draw latches across the seam, and a handle at each end
      fix(slab(17, 44, 5, { ease: 1.6 }), zinc, s * w * 0.15, h * 0.72, 92.5);
      fix(slab(11, 20, 5, { ease: 1.6 }), zinc, s * w * 0.15, h * 0.72 + 4, 96);
      for (const e of [-1, 1]) fix(slab(12, 10, 10, { ease: 2 }), zinc, s * (w / 2 + 6), h * 0.5, e * 34);
      fix(rod(3.6, 74, 12).rotateX(Math.PI / 2), zinc, s * (w / 2 + 11), h * 0.5, 0);
    }
    const [px, pz, high, out] = [-96, -94, 432, 24];
    fix(slab(13, high - 12, 11, { ease: 2.4 }), zinc, px, high / 2 + 6, pz);
    for (const y of [34, h - 30]) {
      fix(slab(44, 16, 4, { ease: 1.2 }), zinc, px, y, pz + 4);
      for (const a of [-1, 1]) fix(rod(3, 4, 6).rotateX(Math.PI / 2), dulled, px + a * 15, y, pz - 1);
    }
    fix(slab(9, 9, out - pz, { ease: 2 }), zinc, px, high - 10, (out + pz) / 2);
    fix(block(5, 66, 6).rotateX(0.78), zinc, px, high - 38, pz + 28);
    fix(slab(34, 9, 40, { ease: 2 }), zinc, px, high - 18, out);
    const size = 1.3;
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
      const holder = new THREE.Group();
      holder.add(fitting);
      holder.rotation.x = Math.PI / 2;
      holder.position.set(px, high - 23, out);
      into.add(holder);
    }
    const lamp = bareLamp({ colour: "#ffb571", candela: 150_000, at: v3(px, high - 62, out), size: 13, map: 512, clear: 26 });
    lamp.shadow.camera.near = 8;
    into.add(lamp);
  });

  /* The crate of samples is made where every other building's is (scene.ts),
     and is not here yet. All of it that is near enough the floor to darken it
     is its foot, which is a box: so a box is what is measured, and what it
     leaves on the floor goes with the crate when that is moved. */
  const loose = world.units.find((u) => u.furniture === "crate");
  if (loose) {
    const spread = new THREE.Group();
    spread.position.set(loose.fx, FLOOR, loose.fz);
    spread.rotation.y = (loose.rot * Math.PI) / 180;
    spread.userData["movable"] = "crate";
    // a hand wider than it is, all round: exactly its size, it was darkest where the crate hides it, and the front of it still floated
    const box = new THREE.Mesh(new THREE.BoxGeometry(loose.width + 38, 90, 104).translate(0, 45, 3));
    darken(box, spread);
    box.geometry.dispose();
    scene.add(spread);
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
        labels.push({ at: new THREE.Matrix4().makeRotationY(-Math.PI / 2).setPosition(front - 5.3, cy - 12.5, cz), w: 26, h: 13, cell: (i * 11 + j * 5 + 3) % LABELS, number: numbered() });
      }
    }
  }

  hang(scene, building, racked);
  for (const g of Object.values(shapes)) g.dispose();

  return { shelved: true };
}
