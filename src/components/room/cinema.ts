import * as THREE from "three";
import { mergeGeometries, toCreasedNormals } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Fitted, Site } from "./fitout";
import { finished, put, rod, slab, turned } from "./joinery";
import { coneLamp } from "./light";
import { METRE } from "./scans";
import { lightSource, passesLight } from "./trace";
import { venueById, type Palette } from "./venues";
import { G, type Unit } from "./world";

/**
 * The cinema: a private screening room of about 1950, with the house lights
 * at half.
 *
 * The walls are walnut to the waist and oxblood brocade above it, the set
 * hangs between velvet curtains, two short rows of seats face it, and across
 * the room the projector looks out of its own window. The lamps are where a
 * room like this has them: fans of opal glass on the walls and two bowls of it
 * overhead, brass over the shelves, a few small lights let into the ceiling,
 * and a warm line of light hidden along the top of a lower ceiling hung inside
 * the real one.
 *
 * What stands on the floor is in venues.ts, which is where the seats, the
 * bench, the plants and the rope get their places from.
 */

/** world.ts is +y down; three.js is +y up. See scene.ts. */
const up = (worldY: number) => -worldY;
const FLOOR = up(G.floorY);
const ROOF = up(G.ceilY);
const TALL = ROOF - FLOOR;

type Keep = <T extends { dispose(): void }>(thing: T) => T;

/* ---------- cloth, and other soft things ---------- */

/** The same wander every visit: a number from nought to one for each whole n, and smoothly between them. */
const lump = (n: number) => {
  const s = Math.sin(n * 127.1) * 43758.5453;
  return s - Math.floor(s);
};
const wander = (x: number, seed: number) => {
  const i = Math.floor(x);
  const f = x - i;
  return THREE.MathUtils.lerp(lump(i + seed * 57.3), lump(i + 1 + seed * 57.3), f * f * (3 - 2 * f));
};

/**
 * Normals shared by every vertex in the same place. A cushion is made of six
 * faces with their own uvs, and without this each would end in a crease.
 */
function smoothed(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const position = geometry.getAttribute("position");
  const index = geometry.getIndex()!;
  const sums = new Map<string, THREE.Vector3>();
  const key = (i: number) => `${Math.round(position.getX(i) * 40)},${Math.round(position.getY(i) * 40)},${Math.round(position.getZ(i) * 40)}`;
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i < index.count; i += 3) {
    const corners = [index.getX(i), index.getX(i + 1), index.getX(i + 2)] as const;
    a.fromBufferAttribute(position, corners[0]);
    b.fromBufferAttribute(position, corners[1]).sub(a);
    c.fromBufferAttribute(position, corners[2]).sub(a);
    b.cross(c);
    for (const corner of corners) {
      const at = key(corner);
      const sum = sums.get(at);
      if (sum) sum.add(b);
      else sums.set(at, b.clone());
    }
  }
  const normal = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) a.copy(sums.get(key(i)) ?? a.set(0, 1, 0)).normalize().toArray(normal, i * 3);
  geometry.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
  return geometry;
}

/** How much of the room a point on a piece of cloth can see: a fold is dark inside. One number, as a grey. */
const shaded = (geometry: THREE.BufferGeometry, shade: ArrayLike<number>) =>
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(Array.from(shade).flatMap((s) => [s, s, s]), 3));

/**
 * Something stuffed: a block with its edges rounded right over, finely enough
 * cut to be pushed about. `shape` moves each point, and says how shaded it is.
 */
function pad(
  w: number,
  h: number,
  d: number,
  round: number,
  cuts: readonly [number, number, number],
  shape: (p: THREE.Vector3) => number = () => 1,
): THREE.BufferGeometry {
  const geometry = new THREE.BoxGeometry(2, 2, 2, ...cuts);
  geometry.clearGroups();
  const position = geometry.getAttribute("position") as THREE.BufferAttribute;
  const normal = geometry.getAttribute("normal");
  const uv = geometry.getAttribute("uv") as THREE.BufferAttribute;
  const half = new THREE.Vector3(w / 2, h / 2, d / 2);
  const core = half.clone().subScalar(round);
  const p = new THREE.Vector3();
  const out = new THREE.Vector3();
  const shade = new Float32Array(position.count);
  // closer together towards the edges, where the rounding is
  const crowd = (q: number) => Math.sin((q * Math.PI) / 2) * 0.55 + q * 0.45;
  for (let i = 0; i < position.count; i++) {
    p.set(crowd(position.getX(i)), crowd(position.getY(i)), crowd(position.getZ(i))).multiply(half);
    const [u, v] = Math.abs(normal.getX(i)) > 0.5 ? [p.z, p.y] : Math.abs(normal.getY(i)) > 0.5 ? [p.x, p.z] : [p.x, p.y];
    uv.setXY(i, u / METRE, v / METRE);
    out.copy(p);
    p.clamp(core.clone().negate(), core);
    out.sub(p).normalize();
    p.addScaledVector(out, round);
    shade[i] = shape(p);
    position.setXYZ(i, p.x, p.y, p.z);
  }
  shaded(geometry, shade);
  return smoothed(geometry);
}

/** Which way the pile was last brushed, by a sleeve or a hand: patches of it a little darker than the rest. */
const brushed = (x: number, y: number, seed: number) => 0.62 + 0.72 * wander(x * 0.045 + wander(y * 0.05, seed) * 1.7, seed + 1) * wander(y * 0.038 + wander(x * 0.04, seed + 2) * 1.5, seed + 3) + 0.12 * wander(x * 0.11 + y * 0.09, seed + 4);

/** A sheet of something, `point` saying where each part of it goes: u along it, v from the top down. */
function draped(
  across: number,
  down: number,
  point: (u: number, v: number, p: THREE.Vector3, uv: THREE.Vector2) => number,
): THREE.BufferGeometry {
  const geometry = new THREE.PlaneGeometry(1, 1, across, down);
  const position = geometry.getAttribute("position") as THREE.BufferAttribute;
  const uvs = geometry.getAttribute("uv") as THREE.BufferAttribute;
  const p = new THREE.Vector3();
  const uv = new THREE.Vector2();
  const shade = new Float32Array(position.count);
  for (let i = 0; i < position.count; i++) {
    shade[i] = point((i % (across + 1)) / across, Math.floor(i / (across + 1)) / down, p, uv);
    position.setXYZ(i, p.x, p.y, p.z);
    uvs.setXY(i, uv.x / METRE, uv.y / METRE);
  }
  geometry.computeVertexNormals();
  return shaded(geometry, shade);
}

/**
 * A curtain. Its folds are round at the front and pinched behind, stand
 * nearly free of each other, and wander on their way to the floor: no two the
 * same depth, and none quite where it started.
 */
function curtain(width: number, height: number, folds: number, deep: number, seed: number, cuts: readonly [number, number] = [18, 24]) {
  const pitch = width / folds;
  return draped(Math.round(folds * cuts[0]), cuts[1], (u, v, p, uv) => {
    const along = u * folds;
    const turn = along * Math.PI * 2 + (wander(along * 0.7, seed) - 0.5) * 3.4 + (wander(along * 0.5 + v * 1.7, seed + 1) - 0.5) * 3 * v;
    const depth = deep * (0.6 + 0.4 * Math.min(1, v * 2.4)) * (0.7 + 0.55 * wander(along + v * 0.7, seed + 2));
    const crest = Math.cos(turn);
    p.set(u * width - width / 2 + Math.sin(turn * 2) * pitch * 0.068, height * (0.5 - v), crest * depth + Math.cos(turn * 2) * depth * 0.12 + (wander(along * 2.3 + v * 1.1, seed + 3) - 0.5) * deep * 0.22);
    uv.set(u * width * 2.3, -v * height);
    return (0.36 + 0.64 * THREE.MathUtils.smoothstep(crest, -1.1, 0.75)) * (0.35 + 0.65 * brushed(u * width * 0.8, v * height * 0.3, seed + 5));
  });
}

/** A flat outline given a thickness, its edges eased. Drawn in the plane of x and y, thick along z. */
function sawn(outline: THREE.Shape, thick: number, ease = 1.6): THREE.BufferGeometry {
  const geometry = new THREE.ExtrudeGeometry(outline, {
    depth: thick - ease * 2,
    bevelEnabled: true,
    bevelSize: ease,
    bevelThickness: ease,
    bevelOffset: -ease,
    bevelSegments: 3,
    curveSegments: 14,
  });
  geometry.translate(0, 0, ease - thick / 2);
  geometry.clearGroups();
  const uv = geometry.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / METRE, uv.getY(i) / METRE);
  // a curve sawn out of a board is smooth to the hand; its corners are not
  const cut = toCreasedNormals(geometry, 0.75);
  // and its two faces are flat: left alone they lean with the edge, and show the triangles they are made of
  const position = cut.getAttribute("position") as THREE.BufferAttribute;
  const normal = cut.getAttribute("normal") as THREE.BufferAttribute;
  const along = cut.getAttribute("uv") as THREE.BufferAttribute;
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i < position.count; i += 3) {
    a.fromBufferAttribute(position, i);
    b.fromBufferAttribute(position, i + 1).sub(a);
    c.fromBufferAttribute(position, i + 2).sub(a);
    const face = b.cross(c).normalize().z;
    if (Math.abs(face) > 0.999) for (let k = 0; k < 3; k++) normal.setXYZ(i + k, 0, 0, Math.sign(face));
    // the grain runs along a cut edge, not across it: three lays it the other way
    else if (Math.abs(face) < 0.9) for (let k = 0; k < 3; k++) along.setXY(i + k, along.getY(i + k), along.getX(i + k));
  }
  return cut;
}

/** A frame round something `w` by `h`: one piece, so no gap opens at its corners. It stands `past` the edge, and laps `over` it. */
function framed(w: number, h: number, past: number, over: number, thick: number, ease: number): THREE.BufferGeometry {
  const [x, y] = [w / 2 + past, h / 2 + past];
  const [i, k] = [w / 2 - over, h / 2 - over];
  const shape = new THREE.Shape().moveTo(-x, -y).lineTo(x, -y).lineTo(x, y).lineTo(-x, y).closePath();
  shape.holes.push(new THREE.Path().moveTo(-i, -k).lineTo(-i, k).lineTo(i, k).lineTo(i, -k).closePath());
  return sawn(shape, thick, ease);
}

/** Where a piece goes: its place, which way it is turned, and how far it is tipped back. */
const at = (x: number, y: number, z: number, turn = 0, tip = 0) =>
  new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(tip, turn, 0, "YXZ")),
    new THREE.Vector3(1, 1, 1),
  );

/* ---------- the hung ceiling, and the light along its edge ---------- */

/** A lower ceiling hung inside the real one, clear of every bookcase. Heights are the room's own. */
const RAFT = { x0: -600, x1: 600, z0: -1020, z1: 300, lip: 262, under: 226 } as const;
/** the lamps lie this far in from its edge, just below the top of its lip */
const TUBE = { inset: 16, y: 258 } as const;

/**
 * What the hidden lamps do to the ceiling above them.
 *
 * They are four lines of light in a reflector that throws them outward, and a
 * line of light on a flat ceiling can be worked out rather than approximated
 * by a row of bulbs: brightest straight above it, and falling away from there
 * to the walls. It is laid on the ceiling as light the ceiling gives off, so
 * the rest of the room is lit by it the way it is by the picture on the set:
 * when the bounced light is measured.
 */
export function coveLight(p: Palette, keep: Keep): THREE.MeshStandardMaterialParameters {
  const across = 300;
  const deep = 332;
  const width = G.roomX * 2;
  const depth = G.frontZ - G.backZ;
  const h = ROOF - TUBE.y;
  const { x0, x1, z0, z1 } = RAFT;
  const i = TUBE.inset;
  /** the light at a point `off` outward of a line running from a to b along it */
  const line = (off: number, a: number, b: number) => {
    const d = h * h + off * off;
    const thrown = (1 + off / Math.sqrt(d)) ** 2;
    return ((h * h) / 2 / d) * thrown * (b / Math.sqrt(d + b * b) - a / Math.sqrt(d + a * a));
  };
  const data = new Uint16Array(across * deep * 4);
  for (let row = 0; row < deep; row++) {
    const z = G.backZ + ((row + 0.5) / deep) * depth;
    for (let column = 0; column < across; column++) {
      const x = -G.roomX + ((column + 0.5) / across) * width;
      const lit =
        line(x0 + i - x, z0 + i - z, z1 - i - z) +
        line(x - (x1 - i), z0 + i - z, z1 - i - z) +
        line(z0 + i - z, x0 + i - x, x1 - i - x) +
        line(z - (z1 - i), x0 + i - x, x1 - i - x);
      const o = (row * across + column) * 4;
      data[o] = data[o + 1] = data[o + 2] = THREE.DataUtils.toHalfFloat(lit);
      data[o + 3] = THREE.DataUtils.toHalfFloat(1);
    }
  }
  const map = keep(new THREE.DataTexture(data, across, deep, THREE.RGBAFormat, THREE.HalfFloatType));
  map.magFilter = map.minFilter = THREE.LinearFilter;
  map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
  map.repeat.set(METRE / width, METRE / depth);
  map.needsUpdate = true;
  return { emissive: new THREE.Color(p.light), emissiveMap: map, emissiveIntensity: 1 };
}

/* ---------- things that are drawn ---------- */

/** One of the site's own typefaces. */
const face = (name: "spine" | "serif" | "mono") => {
  const otherwise = { spine: "system-ui, sans-serif", serif: "Georgia, serif", mono: "ui-monospace, monospace" }[name];
  return getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim() || otherwise;
};

function drawn(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d context unavailable — the cinema cannot print its posters");
  draw(ctx);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/**
 * The carpet: roses on a dark ground, tied to each other by vines that sway
 * one way and then the other, the way the floor of every picture house was
 * once. A stride and a half to a repeat and no flower brighter than the next,
 * so across a room it is a floor and not a row of dots. Drawn as dyed wool
 * rather than as lines, and a little uneven the way a floor that has been
 * walked on is.
 */
export function axminster(p: Palette): THREE.Texture {
  const n = 1536;
  const across = 3;
  const cell = n / across;
  const texture = drawn(n, n, (ctx) => {
    const [ground, under, wine, rust, gold, straw, leaf, moss] = [p.floor, "#1e1214", "#5c1f20", "#6b3324", "#6d5030", "#836945", "#33433a", "#434d3d"];
    ctx.fillStyle = ground;
    ctx.fillRect(0, 0, n, n);
    const dot = (x: number, y: number, r: number, colour: string) => {
      ctx.fillStyle = colour;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    };
    const placed = (x: number, y: number, a: number, flip: number, draw: () => void) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(a);
      ctx.scale(1, flip);
      draw();
      ctx.restore();
    };
    /** a leaf that sets off one way and curls back the other, from where the pen is */
    const frond = (length: number, wide: number, curl: number, colour: string) => {
      ctx.fillStyle = colour;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.bezierCurveTo(length * 0.3, -wide, length * 0.8, -wide * 0.8 + curl * 0.4, length, curl);
      ctx.bezierCurveTo(length * 0.72, wide * 0.2 + curl * 0.6, length * 0.3, wide * 0.7, 0, 0);
      ctx.fill();
    };
    /** woven the way a leaf is: a dark edge, the leaf, and a lighter side where it turns over */
    const sprig = (length: number, wide: number, curl: number, body: string, light: string) => {
      frond(length + 5, wide + 5, curl, under);
      frond(length, wide, curl, body);
      placed(length * 0.12, -wide * 0.16, 0, 1, () => frond(length * 0.7, wide * 0.36, curl * 0.62, light));
    };
    /** a ring of petals, each with an edge to it */
    const ring = (count: number, r: number, wide: number, turn: number, colour: string) => {
      for (const [grow, shade] of [[3, under], [0, colour]] as const) {
        ctx.fillStyle = shade;
        for (let i = 0; i < count; i++)
          placed(0, 0, ((i + turn) / count) * Math.PI * 2, 1, () => {
            ctx.beginPath();
            ctx.ellipse(r * 0.6, 0, r * 0.42 + grow, r * wide + grow, 0, 0, Math.PI * 2);
            ctx.fill();
          });
      }
    };
    const reach = cell * Math.SQRT1_2;
    /** from one flower to the next: a stem that sways across the line between them and back, in leaf all the way */
    const vine = (sway: number) => {
      const bend = (t: number) => Math.sin(t * Math.PI * 2) * sway;
      const lean = (t: number) => Math.atan2(Math.cos(t * Math.PI * 2) * Math.PI * 2 * sway, reach);
      for (const [wide, colour] of [[17, under], [8, gold]] as const) {
        ctx.strokeStyle = colour;
        ctx.lineWidth = wide;
        ctx.lineCap = "round";
        ctx.beginPath();
        for (let k = 0; k <= 40; k++) ctx.lineTo((k / 40) * reach, bend(k / 40));
        ctx.stroke();
      }
      for (const [t, side, length, body, light] of [
        [0.24, 1, 96, leaf, moss], [0.3, -1, 112, wine, rust], [0.44, 1, 74, gold, straw],
        [0.56, 1, 74, gold, straw], [0.7, -1, 112, wine, rust], [0.76, 1, 96, leaf, moss],
      ] as const) {
        // the far half is the near half seen from the other flower
        const back = t > 0.5 ? Math.PI : 0;
        placed(t * reach, bend(t), lean(t) + back + side * 0.62, side, () => sprig(length, length * 0.24, length * 0.42, body, light));
      }
    };
    // drawn past every edge, so what leaves one side comes in at the other
    const each = (draw: (x: number, y: number, kind: boolean) => void) => {
      for (let row = -2; row <= across * 2 + 2; row++)
        for (let column = -2; column <= across + 1; column++) draw((column + (row & 1 ? 0.5 : 0)) * cell, (row * cell) / 2, (row & 1) === 0);
    };
    // the ground is not bare: a scroll in its own colour, only just there
    each((x, y) => {
      for (let k = 0; k < 8; k++)
        placed(x + cell / 2, y, (k * Math.PI) / 4 + 0.2, k & 1 ? 1 : -1, () => {
          placed(50, 0, 0.1, 1, () => frond(150, 30, 64, "#4c1f20"));
          placed(96, 16, -0.7, 1, () => frond(80, 20, 34, "#4c1f20"));
          placed(70, 2, 0.12, 1, () => frond(110, 8, 52, "#32191d"));
        });
    });
    each((x, y) => {
      // swayed the same way round, so no two of them run on into one long line across the floor
      placed(x, y, Math.PI / 4, 1, () => vine(50));
      placed(x, y, -Math.PI / 4, 1, () => vine(50));
    });
    each((x, y, open) => {
      // in the gaps, a nosegay looking the four ways
      placed(x + cell / 2, y, open ? 0 : Math.PI / 4, 1, () => {
        for (let k = 0; k < 4; k++)
          placed(0, 0, (k * Math.PI) / 2, 1, () => {
            placed(20, 0, 0.42, 1, () => sprig(60, 14, 20, leaf, moss));
            placed(20, 0, -0.42, -1, () => sprig(60, 14, 20, leaf, moss));
            placed(26, 0, 0, 1, () => {
              dot(46, 0, 15, under);
              dot(46, 0, 11, rust);
              dot(46, 0, 4, gold);
            });
          });
        ring(5, 34, 0.32, 0, wine);
        ring(5, 20, 0.34, 0.5, rust);
        dot(0, 0, 6, straw);
      });
      placed(x, y, open ? 0 : 0.3, 1, () => {
        for (let k = 0; k < 8; k++) placed(0, 0, (k * Math.PI) / 4 + 0.39, k & 1 ? 1 : -1, () => placed(44, 0, 0, 1, () => sprig(58, 15, 12, k & 1 ? moss : leaf, moss)));
        ring(8, 88, 0.29, 0, open ? wine : rust);
        ring(8, 64, 0.26, 0.5, open ? rust : wine);
        ring(6, 40, 0.3, 0, gold);
        dot(0, 0, 13, under);
        dot(0, 0, 9, rust);
        for (let k = 0; k < 6; k++) dot(Math.cos((k * Math.PI) / 3) * 16, Math.sin((k * Math.PI) / 3) * 16, 3, straw);
      });
    });
    // every tuft leans, no two hanks took the dye alike, and feet have been over it
    const from = ctx.getImageData(0, 0, n, n);
    const to = ctx.createImageData(n, n);
    let seed = 7;
    const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const lean = () => Math.round((r() + r() - 1) * 4.4);
    const step = 16;
    const wide = n / step;
    const worn = Float32Array.from({ length: wide * wide }, (_, i) => {
      const [u, v] = [((i % wide) / wide) * Math.PI * 2, (Math.floor(i / wide) / wide) * Math.PI * 2];
      return 0.05 * Math.sin(u + 2 * v + 1) + 0.045 * Math.sin(3 * u - v) + 0.04 * Math.sin(2 * u + 5 * v + 2) + 0.03 * Math.sin(7 * u + 3 * v);
    });
    for (let y = 0; y < n; y++) {
      const furrow = y % 4 === 0 ? -0.08 : 0;
      for (let x = 0; x < n; x++) {
        const read = (((y + lean() + n) % n) * n + ((x + lean() + n) % n)) * 4;
        const write = (y * n + x) * 4;
        const k = 1 + furrow + worn[Math.floor(y / step) * wide + Math.floor(x / step)]! + (r() - 0.5) * 0.32;
        for (let c = 0; c < 3; c++) to.data[write + c] = from.data[read + c]! * k;
        to.data[write + 3] = 255;
      }
    }
    ctx.putImageData(to, 0, 0);
  });
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.setScalar(1 / 1.6);
  return texture;
}

/** Everything engraved on brass, on one sheet: where each piece of it is, in pixels. */
const PLATES = {
  a: [0, 0, 128, 128],
  b: [128, 0, 128, 128],
  1: [256, 0, 128, 128],
  2: [384, 0, 128, 128],
  3: [512, 0, 128, 128],
  4: [640, 0, 128, 128],
  projection: [0, 128, 1024, 128],
} as const;
const SHEET = { w: 1024, h: 256 } as const;

const engraved = () =>
  drawn(SHEET.w, SHEET.h, (ctx) => {
    ctx.fillStyle = "#c2a669";
    ctx.fillRect(0, 0, SHEET.w, SHEET.h);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#1c120a";
    for (const [text, [x, y, w, h]] of Object.entries(PLATES)) {
      const size = text.length === 1 ? 84 : 92;
      ctx.font = `600 ${size}px ${face("spine")}`;
      ctx.letterSpacing = text === "projection" ? "18px" : "0px";
      ctx.fillText(text, x + w / 2, y + h * 0.5);
    }
  });

/** A piece of a drawn sheet, laid flat and facing +z. */
function print(w: number, h: number, [x, y, pw, ph]: readonly [number, number, number, number], sheet: { w: number; h: number }) {
  const geometry = new THREE.PlaneGeometry(w, h);
  const uv = geometry.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (x + uv.getX(i) * pw) / sheet.w, 1 - (y + (1 - uv.getY(i)) * ph) / sheet.h);
  return geometry;
}

/** The same, cut to a circle. */
function token(radius: number, [x, y, pw, ph]: readonly [number, number, number, number]) {
  const geometry = new THREE.CircleGeometry(radius, 32);
  const uv = geometry.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (x + uv.getX(i) * pw) / SHEET.w, 1 - (y + (1 - uv.getY(i)) * ph) / SHEET.h);
  return geometry;
}

const POSTER = { w: 126, h: 196, count: 5 } as const;
const POSTER_PX = { w: 600, h: 933 } as const;

/** What is showing. Nothing you could look up: the house's own, set in the house's own type. */
const posters = () =>
  drawn(POSTER_PX.w * POSTER.count, POSTER_PX.h, (ctx) => {
    const { w, h } = POSTER_PX;
    const bill = (i: number, ground: string, draw: () => void) => {
      ctx.save();
      ctx.translate(i * w, 0);
      ctx.beginPath();
      ctx.rect(0, 0, w, h);
      ctx.clip();
      ctx.fillStyle = ground;
      ctx.fillRect(0, 0, w, h);
      draw();
      ctx.restore();
    };
    const say = (lines: readonly string[], x: number, y: number, size: number, colour: string, font: "spine" | "serif" | "mono" = "spine", weight = 700, lead = 0.98) => {
      ctx.fillStyle = colour;
      ctx.font = `${weight} ${size}px ${face(font)}`;
      ctx.textBaseline = "alphabetic";
      ctx.textAlign = "left";
      lines.forEach((line, k) => ctx.fillText(line, x, y + k * size * lead, w - x - 30));
    };
    const disc = (x: number, y: number, r: number, colour: string) => {
      ctx.fillStyle = colour;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    };
    bill(0, "#15302d", () => {
      disc(300, 300, 214, "#e8d3a4");
      disc(388, 244, 190, "#15302d");
      say(["tonight"], 44, 610, 40, "#d9a441", "serif", 400);
      say(["the one you", "keep going", "back to."], 44, 690, 84, "#f0e4c8");
    });
    bill(1, "#a82a1c", () => {
      ctx.fillStyle = "#f2dca8";
      ctx.beginPath();
      ctx.moveTo(600, 70);
      ctx.lineTo(0, 330);
      ctx.lineTo(0, 560);
      ctx.fill();
      ctx.fillStyle = "#1a0f0c";
      ctx.fillRect(520, 36, 80, 68);
      say(["one more,", "then bed."], 44, 706, 104, "#fbeed0");
      say(["the late show. every night, somehow."], 46, 876, 27, "#fbeed0", "mono", 500);
    });
    bill(2, "#e6d6b4", () => {
      for (let row = 0; row < 4; row++)
        for (let k = 0; k < 5; k++) {
          ctx.fillStyle = row === 1 && k === 2 ? "#d9942e" : "#7c1c20";
          ctx.beginPath();
          ctx.roundRect(52 + k * 102, 60 + row * 112, 86, 92, [38, 38, 12, 12]);
          ctx.fill();
        }
      say(["keep the", "middle seat for", "someone you", "like."], 46, 610, 76, "#231714");
    });
    bill(3, "#17130f", () => {
      for (let k = 6; k > 0; k--) disc(300, 292, k * 40, k % 2 ? "#17130f" : ["#b8862f", "#c9a25a", "#8f2a22"][k / 2 - 1]!);
      say(["coming soon"], 46, 636, 40, "#c9a25a", "serif", 400);
      say(["whatever you", "press play", "on next."], 46, 716, 82, "#f0e4c8");
    });
    bill(4, "#d9b98a", () => {
      // the names going up at the end, fainter the higher they get
      const widths = [250, 330, 190, 380, 300, 220, 350, 270, 310];
      widths.forEach((wide, k) => {
        ctx.fillStyle = `rgba(74,20,18,${0.14 + k * 0.1})`;
        ctx.beginPath();
        ctx.roundRect(300 - wide / 2, 70 + k * 54, wide, 24, 12);
        ctx.fill();
      });
      say(["stay for", "the names."], 46, 712, 100, "#4a1412");
      say(["somebody made this."], 48, 872, 27, "#4a1412", "mono", 500);
    });
  });

/** Bullion fringe: a woven heading, and under it a twist of gold thread for every few millimetres of hem. Ten centimetres of it. */
const fringe = () =>
  Object.assign(
    drawn(128, 128, (ctx) => {
      ctx.fillStyle = "#2a1a0c";
      ctx.fillRect(0, 0, 128, 128);
      for (let k = 0; k < 16; k++) {
        const across = ctx.createLinearGradient(k * 8, 0, k * 8 + 8, 0);
        const bright = 0.72 + 0.28 * lump(k + 3);
        for (const [t, v] of [[0, 0.25], [0.4, 1], [0.65, 0.8], [1, 0.22]] as const) across.addColorStop(t, `rgb(${176 * v * bright},${132 * v * bright},${70 * v * bright})`);
        ctx.fillStyle = across;
        ctx.fillRect(k * 8, 0, 8, 128);
      }
      // the heading: two cords, and a plait between them
      ctx.fillStyle = "#6e4f27";
      ctx.fillRect(0, 0, 128, 40);
      for (let k = 0; k < 8; k++)
        for (const s of [-1, 1]) {
          ctx.strokeStyle = s > 0 ? "#b88d4e" : "#9a733a";
          ctx.lineWidth = 6;
          ctx.beginPath();
          ctx.moveTo(k * 16 + 8 - s * 9, 8);
          ctx.lineTo(k * 16 + 8 + s * 9, 32);
          ctx.stroke();
        }
      for (const y of [0, 32]) {
        ctx.fillStyle = "#c29a5a";
        ctx.fillRect(0, y, 128, 8);
        ctx.fillStyle = "#5c4019";
        ctx.fillRect(0, y + 7, 128, 3);
      }
    }),
    { wrapS: THREE.RepeatWrapping },
  );

/** One of them again, on a card the size you are handed at the door, lying flat. */
const leaflet = (which: number) =>
  print(36, 56, [which * POSTER_PX.w, 0, POSTER_PX.w, POSTER_PX.h], { w: POSTER_PX.w * POSTER.count, h: POSTER_PX.h }).rotateX(-Math.PI / 2);

/** How dull brass has gone where hands have been: not a picture of it, only its finish, in broad smears. */
function handled(): THREE.Texture {
  const n = 256;
  const texture = drawn(n, n, (ctx) => {
    const image = ctx.createImageData(n, n);
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const smear = wander(x * 0.03 + wander(y * 0.05, 5) * 1.6, 6) * wander(y * 0.022 + wander(x * 0.04, 7), 8);
        const rubbed = 0.3 + 0.34 * smear + 0.05 * wander(y * 0.8 + x * 0.04, 9);
        const write = (y * n + x) * 4;
        image.data[write] = image.data[write + 1] = image.data[write + 2] = Math.round(rubbed * 255);
        image.data[write + 3] = 255;
      }
    ctx.putImageData(image, 0, 0);
  });
  texture.colorSpace = THREE.NoColorSpace;
  // turned back on itself at each edge, so there is no join to see
  texture.wrapS = texture.wrapT = THREE.MirroredRepeatWrapping;
  texture.repeat.setScalar(1.6);
  return texture;
}

/** Light through frosted glass: most in the middle. */
const frosted = () =>
  drawn(128, 128, (ctx) => {
    const glow = ctx.createRadialGradient(58, 70, 4, 64, 64, 70);
    glow.addColorStop(0, "#ffffff");
    glow.addColorStop(0.55, "#c9b9a4");
    glow.addColorStop(1, "#5a4a3c");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 128, 128);
  });

/* ---------- all of it ---------- */

export function fitCinema({ scene, world, palette: p, scans, keep, timber, metal: brass }: Site): Fitted {
  const spot = (key: string) => venueById("cinema").standing!.find((s) => s.key === key)!;

  /* ---------- materials ---------- */
  // velvet: nearly black straight on, and bright where it turns away
  const velvet = (colour: string, sheen: string, relief: number, extra: THREE.MeshPhysicalMaterialParameters = {}) =>
    keep(
      finished(scans, "velvet", {
        colour,
        relief,
        // no gloss to speak of: the white haze a duller cloth has would turn it to plastic
        extra: { sheen: 1, sheenRoughness: 0.4, sheenColor: new THREE.Color(sheen), specularIntensity: 0.12, vertexColors: true, ...extra },
      }),
    );
  // cloth that hangs has a back to it, and you can stand under the pelmet and see it
  const hanging = { side: THREE.DoubleSide, shadowSide: THREE.BackSide } as const;
  const seatVelvet = velvet("#33060b", "#9a1f2a", 0.35);
  const curtainVelvet = velvet("#38070c", "#8c1b26", 0.4, { ...hanging, sheenRoughness: 0.55 });
  const braid = keep(new THREE.MeshStandardMaterial({ map: keep(fringe()), roughness: 0.75, vertexColors: true, ...hanging }));
  // french polished, a good while ago
  const shell = keep(finished(scans, "veneer", { colour: "#5c3520", rough: 1.3, extra: { clearcoat: 0.35, clearcoatRoughness: 0.32 } }));
  const stick = keep(finished(scans, "mahogany", { colour: "#4c2d1c", rough: 1.8, relief: 0.6, extra: { specularIntensity: 0.5 } }));
  // brass that has been polished every week for years, and pushed every night
  const plate = keep(new THREE.MeshStandardMaterial({ color: "#b59b62", metalness: 1, roughness: 1, roughnessMap: keep(handled()) }));
  const tarnished = keep(new THREE.MeshStandardMaterial({ color: "#54462a", metalness: 1, roughness: 0.55 }));
  const iron = keep(new THREE.MeshStandardMaterial({ color: "#2b2623", roughness: 0.55, metalness: 0.35 }));
  const plaster = keep(finished(scans, "plaster", { colour: "#c9b798", relief: 0.45 }));
  // leaf, not metal: it was laid on plaster, and shines like it
  const gilt = keep(new THREE.MeshStandardMaterial({ color: "#a98d55", metalness: 0.85, roughness: 0.52 }));
  const dark = keep(new THREE.MeshStandardMaterial({ color: "#171310", roughness: 0.9 }));
  const plates = keep(new THREE.MeshStandardMaterial({ map: keep(engraved()), roughness: 0.34, metalness: 0.9 }));
  const bills = keep(posters());
  const card = keep(new THREE.MeshStandardMaterial({ map: bills, roughness: 0.7, side: THREE.DoubleSide }));
  const lens = keep(lightSource(p.light, 5));
  // the ones by the floor: low enough to look at
  const glimmer = keep(lightSource(p.light, 0.38));

  /* Everything fixed is cut a piece at a time and hung as one: a mesh for each
     material, whatever it is part of. */
  const heap = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const fix = (material: THREE.Material, geometry: THREE.BufferGeometry, ...places: THREE.Matrix4[]) => {
    const piece = geometry.index ? geometry.toNonIndexed() : geometry;
    if (piece !== geometry) geometry.dispose();
    if (material.vertexColors && !piece.hasAttribute("color")) shaded(piece, new Float32Array(piece.getAttribute("position").count).fill(1));
    if (!material.vertexColors) piece.deleteAttribute("color");
    const pieces = heap.get(material) ?? [];
    heap.set(material, pieces);
    places.forEach((place, i) => pieces.push((i === places.length - 1 ? piece : piece.clone()).applyMatrix4(place)));
  };

  /* ---------- the walls ----------
     `along` runs left to right as you face a wall, from its middle; `out` is
     into the room. A wall is its turn and where its middle is. */
  type Wall = { readonly x: number; readonly z: number; readonly turn: number };
  const midZ = (G.frontZ + G.backZ) / 2;
  const deep = G.frontZ - G.backZ;
  const WALLS = {
    back: { x: 0, z: G.backZ, turn: 0 },
    front: { x: 0, z: G.frontZ, turn: Math.PI },
    left: { x: -G.roomX, z: midZ, turn: Math.PI / 2 },
    right: { x: G.roomX, z: midZ, turn: -Math.PI / 2 },
  } as const satisfies Record<string, Wall>;
  /** where a point on a wall is in the room; y is up from the floor */
  const on = (wall: Wall, along: number, y: number, out: number, tip = 0) =>
    at(wall.x + along * Math.cos(wall.turn) + out * Math.sin(wall.turn), FLOOR + y, wall.z - along * Math.sin(wall.turn) + out * Math.cos(wall.turn), wall.turn, tip);

  /* Where two runs meet in a corner they cross rather than mitre, so the ones
     down the sides sit a hair higher: two boards at exactly one height flicker. */
  const lift = (wall: Wall) => (Math.abs(Math.sin(wall.turn)) > 0.5 ? 1.2 : 0);
  const RAIL = 122;
  /** walnut to the waist: a skirting, framed panels, a rail to lean on */
  const dado = (wall: Wall, from: number, to: number) => {
    const length = to - from;
    const mid = (from + to) / 2;
    const higher = lift(wall);
    const run = (h: number, d: number, y: number, ease = 1.6) => fix(timber, slab(length, h, d, { ease }), on(wall, mid, y + higher, d / 2));
    fix(timber, slab(length, RAIL - 6, 3, { ease: 0.5, grain: "y" }), on(wall, mid, (RAIL - 6) / 2, 1.5));
    // the skirting stands on the floor whichever wall it is
    run(27 + higher, 13, 13.5 - higher / 2);
    run(5, 9, 30);
    run(17, 8.5, RAIL - 14);
    run(9, 20, RAIL - 1, 3.4);
    run(5, 12, RAIL - 7.5, 2);
    const count = Math.max(1, Math.round(length / 132));
    const wide = length / count;
    for (let i = 0; i <= count; i++) {
      const x = Math.max(from + 10, Math.min(to - 10, from + i * wide));
      fix(timber, slab(20, 74, 8), on(wall, x, 69, 4));
      if (i < count && wide > 60) fix(timber, slab(wide - 42, 52, 5.5, { ease: 2.4, grain: "y" }), on(wall, from + (i + 0.5) * wide, 68, 4));
    }
  };
  const cornice = (wall: Wall, from: number, to: number) => {
    const mid = (from + to) / 2;
    // three steps up to the ceiling, each further out than the last
    for (const [h, d, y] of [[15, 34, TALL - 7.5], [13, 23, TALL - 21.5], [11, 13, TALL - 33.5]] as const)
      fix(timber, slab(to - from, h, d, { ease: 3 }), on(wall, mid, y + lift(wall), d / 2));
  };
  for (const [wall, length] of [[WALLS.back, G.roomX * 2], [WALLS.left, deep], [WALLS.right, deep]] as const) {
    dado(wall, -length / 2, length / 2);
    cornice(wall, -length / 2, length / 2);
  }
  const DOOR = { width: 284, height: 446 } as const;
  for (const s of [-1, 1]) {
    const edge = DOOR.width / 2 + 26;
    dado(WALLS.front, s > 0 ? edge : -G.roomX, s > 0 ? G.roomX : -edge);
  }
  cornice(WALLS.front, -G.roomX, G.roomX);

  /** how far along its wall a shelf reaches, with a hand to spare: nothing is hung where one stands */
  const taken = (wall: Wall, along: number, half: number) =>
    world.units.some((unit) => {
      if (unit.furniture !== "shelf" || Math.abs((unit.rot * Math.PI) / 180 - wall.turn) > 0.01) return false;
      const middle = (unit.fx - wall.x) * Math.cos(wall.turn) - (unit.fz - wall.z) * Math.sin(wall.turn);
      return Math.abs(along - middle) < unit.width / 2 + 30 + half;
    });

  /** a reeded post standing on the rail, from there to the cornice */
  const pilaster = (wall: Wall, along: number) => {
    const foot = RAIL + 4;
    const head = TALL - 39;
    const mid = (foot + head) / 2;
    fix(timber, slab(58, head - foot, 5, { ease: 1.5 }), on(wall, along, mid, 2.5));
    for (const k of [-1, 0, 1]) fix(timber, slab(13, head - foot - 44, 6, { ease: 2.8 }), on(wall, along + k * 15.5, mid, 7));
    for (const y of [foot + 11, head - 11]) fix(timber, slab(64, 22, 12, { ease: 2.4 }), on(wall, along, y, 6));
  };

  /* ---------- the lamps on the walls ----------
     A fan of opal glass in a brass cup, its ribs catching the light. */
  const petals = 7;
  const fan = draped(petals * 8, 14, (u, v, q, uv) => {
    const a = (u - 0.5) * 2.36;
    const petal = Math.abs(Math.sin(u * petals * Math.PI));
    const r = 11 + 55 * (1 - v) * (0.93 + 0.07 * petal);
    q.set(Math.sin(a) * r, Math.cos(a) * r, (9 + 21 * Math.sin((0.16 + 0.66 * (1 - v)) * Math.PI) + petal * 2.2 * (1 - v)) * Math.cos(a * 0.98) ** 0.5);
    uv.set(u * METRE, (1 - v) * METRE);
    return 1;
  });
  fan.deleteAttribute("color");
  const fluted = (...how: Parameters<typeof drawn>) => Object.assign(drawn(...how), { wrapS: THREE.RepeatWrapping });
  const opal = keep(
    new THREE.MeshPhysicalMaterial({
      color: "#efe2c8",
      roughness: 0.35,
      clearcoat: 0.6,
      emissive: new THREE.Color(p.light),
      emissiveMap: keep(
        fluted(224, 64, (ctx) => {
          // brightest over the bulb, and a shade darker down every seam
          const down = ctx.createLinearGradient(0, 64, 0, 0);
          for (const [k, v] of [[0, 0.95], [0.3, 1], [0.62, 0.62], [1, 0.3]] as const) down.addColorStop(k, `rgb(${255 * v},${246 * v},${226 * v})`);
          ctx.fillStyle = down;
          ctx.fillRect(0, 0, 224, 64);
          for (let x = 0; x < 224; x++) {
            ctx.fillStyle = `rgba(70,34,12,${0.62 * (1 - Math.abs(Math.sin((x / 224) * petals * Math.PI)) ** 0.5)})`;
            ctx.fillRect(x, 0, 1, 64);
          }
        }),
      ),
      emissiveIntensity: 2.2,
      side: THREE.DoubleSide,
    }),
  );
  opal.userData["source"] = true;
  passesLight(opal);
  const sconce = (wall: Wall, along: number, reach = 1500) => {
    if (taken(wall, along, 34)) return;
    pilaster(wall, along);
    const y = 336;
    fix(opal, fan.clone(), on(wall, along, y, 10));
    fix(brass, turned([[0, 0], [5, 1], [12, 8], [17, 17], [16, 19], [0, 17]], 24), on(wall, along, y - 9, 24));
    fix(brass, turned([[0, -9], [4, -7], [5, -3], [2.4, 0], [0, 0.4]], 14), on(wall, along, y - 9, 24));
    // nearest the bulb of anything, and the dullest: it would be a white oblong otherwise
    fix(tarnished, slab(27, 62, 2.6, { ease: 1 }), on(wall, along, y - 6, 11));
    fix(tarnished, slab(19, 70, 3, { ease: 1.4 }), on(wall, along, y - 6, 13));
    const from = new THREE.Vector3().setFromMatrixPosition(on(wall, along, y + 40, 54));
    // none of them casts a shadow, so none may reach what it could not see
    const lamp = new THREE.PointLight(new THREE.Color(p.light), 74_000, reach, 2);
    lamp.position.copy(from);
    scene.add(lamp);
  };
  for (const s of [-1, 1]) sconce(WALLS.back, s * 560);
  // on the side walls `along` is measured from the middle of the room: turned back into z here
  // this one has the projection box next to it, and would shine straight through to the noticeboard
  sconce(WALLS.left, midZ + 335, 640);
  sconce(WALLS.right, 660 - midZ);
  for (const s of [-1, 1]) sconce(WALLS.front, s * 236);

  /* ---------- the hung ceiling ---------- */
  const bowl = (x: number, z: number, from: number) => {
    const y = from - 58;
    const dish = turned([[0, -25], [15, -24.4], [30, -19], [41, -9], [46, 3], [47, 5], [45.4, 5.4], [44, 3]], 63);
    // the glass is the same glass as the fans': the same seams down it, further apart
    const uv = dish.getAttribute("uv") as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * 3);
    fix(opal, dish, at(x, y, z));
    fix(brass, new THREE.TorusGeometry(46.6, 1.9, 10, 72).rotateX(Math.PI / 2), at(x, y + 3.6, z));
    fix(brass, turned([[0, -7], [2.4, -6], [3.4, -3.6], [1.8, -1.6], [6.4, 0], [6.4, 1.4], [0, 2]], 24), at(x, y - 26, z));
    fix(brass, rod(2.3, 70, 14), at(x, y + 17, z));
    fix(brass, turned([[2, -13], [4.6, -11], [6, -6], [13, -3], [16, 0], [0, 0.4]], 36), at(x, from - 0.4, z));
    const lamp = new THREE.PointLight(new THREE.Color(p.light), 60_000, 1300, 2);
    lamp.position.set(x, y + 9, z);
    scene.add(lamp);
  };
  {
    const wide = RAFT.x1 - RAFT.x0;
    const long = RAFT.z1 - RAFT.z0;
    const x = (RAFT.x0 + RAFT.x1) / 2;
    const z = (RAFT.z0 + RAFT.z1) / 2;
    // three steps down, the way a cake is made, upside down
    fix(plaster, slab(wide, 13, long, { ease: 3, grain: "z" }), at(x, RAFT.under + 26.5, z));
    fix(plaster, slab(wide - 44, 12, long - 44, { ease: 3, grain: "z" }), at(x, RAFT.under + 16, z));
    // and underneath, a flat border for the lamps to be let into, round shallow coffers
    const field = { w: wide - 112, d: long - 112, border: 112 };
    const inner = { w: field.w - field.border * 2, d: field.d - field.border * 2 };
    const strip = (w: number, h: number, d: number, dx: number, y: number, dz: number, ease = 2.4, of: THREE.Material = plaster) =>
      fix(of, slab(w, h, d, { ease, grain: w > d ? "x" : "z" }), at(x + dx, RAFT.under + y, z + dz));
    for (const s of [-1, 1]) {
      strip(field.border, 12, field.d, s * (field.w - field.border) / 2, 6, 0, 3);
      strip(inner.w + 2, 12, field.border, 0, 7.5, s * (field.d - field.border) / 2, 3);
    }
    const [columns, rows] = [3, 4];
    const bay = { w: inner.w / columns, d: inner.d / rows };
    for (let i = 1; i < columns; i++) strip(30, 9, inner.d + 2, (i - columns / 2) * bay.w, 7.5, 0);
    for (let i = 1; i < rows; i++) strip(inner.w + 2, 9, 30, 0, 9, (i - rows / 2) * bay.d);
    // a bead inside each
    for (let i = 0; i < columns; i++)
      for (let k = 0; k < rows; k++) {
        const [dx, dz] = [(i + 0.5 - columns / 2) * bay.w, (k + 0.5 - rows / 2) * bay.d];
        const [w, d] = [bay.w - 44 - (i === 1 ? 0 : -8), bay.d - 44];
        for (const s of [-1, 1]) {
          strip(9, 5, d - 18, dx + s * (w / 2 - 4.5), 9.6, dz, 2.2, gilt);
          strip(w, 5, 9, dx, 9.7, dz + s * (d / 2 - 4.5), 2.2, gilt);
        }
      }
    // a bowl of opal glass in every other one down the middle: most of its light goes up, and the ceiling gives it back.
    // none in the row nearest the programme, where from the door it would hang in front of it
    for (const k of [1, 3]) bowl(x, z + (k + 0.5 - rows / 2) * bay.d, RAFT.under + 10);
    // the lip that keeps the lamps out of sight
    for (const s of [-1, 1]) {
      fix(plaster, slab(6, RAFT.lip - RAFT.under - 30, long, { ease: 1.5, grain: "z" }), at(x + s * (wide / 2 - 3), (RAFT.lip + RAFT.under + 30) / 2, z));
      fix(plaster, slab(wide - 12, RAFT.lip - RAFT.under - 30, 6, { ease: 1.5, grain: "x" }), at(x, (RAFT.lip + RAFT.under + 30) / 2 - 0.2, z + s * (long / 2 - 3)));
    }
  }
  /** a small light let into the hung ceiling: a brass ring with a lens in it */
  const recessed = (x: number, z: number) => {
    fix(brass, turned([[15, 0], [22, -0.4], [24, -2.2], [21, -4], [17, -3.4], [15, -1]], 28), at(x, RAFT.under, z));
    fix(lens, new THREE.CircleGeometry(15.6, 32).rotateX(Math.PI / 2), at(x, RAFT.under - 0.8, z));
  };
  const downlight = (x: number, z: number, candela: number, to: readonly [number, number], angle: number) => {
    recessed(x, z);
    const lamp = coneLamp({ colour: p.light, candela, at: new THREE.Vector3(x, RAFT.under - 7, z), to: new THREE.Vector3(to[0], FLOOR, to[1]), size: 15, angle, soft: 0.75, map: 2048 });
    scene.add(lamp, lamp.target);
  };
  downlight(488, 70, 560_000, [510, 70], 0.9);
  downlight(-170, 188, 640_000, [-250, 90], 0.86);
  downlight(0, -908, 820_000, [-150, -890], 1);

  /* ---------- a lamp over each bookcase, and a small one over the noticeboard ---------- */
  const overShelf = (unit: Pick<Unit, "fx" | "fy" | "fz" | "rot" | "width" | "height">, front = 75, reachOut = 66, candela = 135_000) => {
    const from = at(unit.fx, up(unit.fy), unit.fz, (unit.rot * Math.PI) / 180);
    const place = (x: number, y: number, z: number, tip = 0) => from.clone().multiply(at(x, y, z, 0, tip));
    const y = Math.min(unit.height / 2 + 40, ROOF - 26 - up(unit.fy));
    const out = front + reachOut;
    const length = Math.min(unit.width * 0.62, 460);
    const trough = new THREE.CylinderGeometry(9.5, 9.5, length, 24, 1, true, -Math.PI * 0.62, Math.PI * 1.1).rotateZ(Math.PI / 2);
    fix(hood, trough, place(0, y, out));
    for (const s of [-1, 1]) {
      fix(brass, new THREE.CylinderGeometry(9.8, 9.8, 3, 24).rotateZ(Math.PI / 2), place((s * length) / 2, y, out));
      // the arm that holds it, from the top of the case
      const reach = new THREE.Vector3(0, y + 5 - (unit.height / 2 - 2), out - front);
      fix(brass, rod(2.6, reach.length(), 10).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), reach.clone().normalize())), place(s * length * 0.32, unit.height / 2 - 2 + reach.y / 2, front + reach.z / 2));
    }
    fix(lens, rod(4.6, length - 10, 14).rotateZ(Math.PI / 2), place(0, y - 1.5, out));
    // a long lamp is more than one point: a wide case gets two
    const points = unit.width > 480 ? [-0.27, 0.27] : [0];
    for (const k of points) {
      const lamp = new THREE.SpotLight(new THREE.Color(p.light), candela, 900, 1.12, 0.7, 2);
      lamp.position.setFromMatrixPosition(place(k * unit.width, y - 6, out + 26));
      lamp.target.position.setFromMatrixPosition(place(k * unit.width * 0.9, -unit.height * 0.44, front - 30));
      scene.add(lamp, lamp.target);
    }
  };
  const hood = keep(new THREE.MeshStandardMaterial({ color: "#c2a669", roughness: 0.32, metalness: 1, side: THREE.DoubleSide }));
  for (const unit of world.units) if (unit.furniture === "shelf") overShelf(unit);
  overShelf(world.board, 5, 58, 52_000);

  /* ---------- the seats ---------- */
  const PITCH = 110;
  const COUNT = 4;
  type Part = [THREE.Material, THREE.BufferGeometry];
  const HINGE = at(0, 73, -17);
  const LEAN = at(0, 60, -27, 0, -0.2);
  /** the back: five channels of stuffing in a curved shell of walnut */
  const back = (seed: number): Part[] => {
    const [w, h] = [101, 118];
    const bowed = (x: number) => 9 * (x / (w / 2)) ** 2;
    const flutes = 5;
    const stuffed = pad(w, h, 17, 7.5, [60, 14, 4], (q) => {
      const u = q.x / (w / 2);
      const v = q.y / h + 0.5;
      const front = THREE.MathUtils.smoothstep(q.z, -2, 6);
      const across = (((u * 0.5 + 0.5) * flutes) % 1) * 2 - 1;
      // each channel runs up and over the top, shallower as it goes: nothing gathers it there
      const inside = THREE.MathUtils.smoothstep(v, 0.02, 0.12) * (1 - 0.5 * THREE.MathUtils.smoothstep(v, 0.62, 1)) * (1 - THREE.MathUtils.smoothstep(Math.abs(u), 0.94, 1));
      const swell = Math.sqrt(Math.max(0, 1 - across * across));
      const over = THREE.MathUtils.smoothstep(v, 0.9, 1) * THREE.MathUtils.smoothstep(q.z, -6, 2);
      q.z += front * (6 * (swell - 1) * inside + 3 * Math.exp(-(((v - 0.88) / 0.13) ** 2)) + 4 * Math.sin(v * Math.PI) ** 2) + bowed(q.x);
      q.y += 2.2 * (swell - 1) * over;
      // the top is a shallow arch
      q.y -= 9 * u * u * THREE.MathUtils.smoothstep(v, 0.4, 1);
      return (1 - 0.66 * Math.max(front * inside, 0.4 * over) * (1 - THREE.MathUtils.smoothstep(swell, 0.08, 0.7))) * brushed(q.x, q.y, seed);
    });
    const veneer = pad(w + 3, h - 14, 5, 2, [24, 12, 1], (q) => {
      q.y -= 9 * (q.x / (w / 2)) ** 2 * THREE.MathUtils.smoothstep(q.y / h + 0.5, 0.4, 1);
      q.z += bowed(q.x);
      return 1;
    });
    return [
      [seatVelvet, stuffed.translate(0, h / 2 + 4, 0).applyMatrix4(LEAN)],
      [shell, veneer.translate(0, h / 2 - 8, -9).applyMatrix4(LEAN)],
    ];
  };
  /** the cushion, sprung to tip up when nobody is on it */
  const cushion = (tipped: boolean, seed: number): Part[] => {
    const [w, d] = [93, 84];
    const swing = at(0, 0, 0, 0, tipped ? -1.12 : -0.05);
    const place = HINGE.clone().multiply(swing);
    const top = pad(w, 25, d, 11, [20, 6, 20], (q) => {
      const [u, v] = [q.x / (w / 2), q.z / (d / 2)];
      if (q.y > 0) q.y += 7 * (1 - u ** 4) * (1 - v ** 4) + 3 * Math.exp(-(((v - 0.72) / 0.22) ** 2)) * (1 - u ** 6);
      return brushed(q.x, q.z, seed);
    });
    const pan = slab(w - 8, 6, d - 10, { ease: 2.4, grain: "x" });
    return [
      [seatVelvet, top.translate(0, 4, d / 2 + 2).applyMatrix4(place)],
      [stick, pan.translate(0, -10.5, d / 2 + 2).applyMatrix4(place)],
    ];
  };
  /** what holds two seats up: a cast-iron leg, bolted down */
  const leg = new THREE.Shape();
  leg.moveTo(-40, 0).lineTo(40, 0).quadraticCurveTo(42, 7, 30, 9);
  leg.quadraticCurveTo(12, 14, 11, 40).lineTo(13, 84).quadraticCurveTo(15, 103, 40, 105).lineTo(-30, 105);
  leg.quadraticCurveTo(-24, 92, -24, 70).lineTo(-26, 20).quadraticCurveTo(-28, 10, -42, 7).lineTo(-40, 0);
  /** and what closes a row: a walnut end, swept up behind to follow the back */
  const end = new THREE.Shape();
  end.moveTo(-46, 0).lineTo(50, 0).lineTo(52, 84).quadraticCurveTo(52, 108, 30, 109).lineTo(-6, 109);
  end.quadraticCurveTo(-26, 110, -34, 134).lineTo(-44, 174).quadraticCurveTo(-52, 182, -62, 174);
  end.quadraticCurveTo(-58, 120, -46, 0);
  const inset = new THREE.Shape();
  inset.moveTo(-34, 38).lineTo(40, 38).lineTo(41, 82).quadraticCurveTo(41, 97, 26, 97).lineTo(-10, 97);
  inset.quadraticCurveTo(-36, 98, -40, 100).quadraticCurveTo(-37, 70, -34, 38);
  // drawn from the side, front to the right: turned so the front is the way the seat faces
  const side = (outline: THREE.Shape, thick: number, ease?: number) => sawn(outline, thick, ease).rotateY(-Math.PI / 2);

  for (const [letter, key] of [["a", "row-a"], ["b", "row-b"]] as const) {
    const { x, z, rot } = spot(key);
    const row = at(x, FLOOR, z, (rot * Math.PI) / 180);
    const put_ = (dx: number, dy: number, dz: number, turn = 0) => row.clone().multiply(at(dx, dy, dz, turn));
    for (let i = 0; i < COUNT; i++) {
      const across = (i - (COUNT - 1) / 2) * PITCH;
      // two have been left down, as if somebody has only just got up
      const down = key === "row-a" ? i === 1 || i === 2 : i === 2;
      const seed = i * 7 + (key === "row-a" ? 100 : 0);
      // and one of them left the programme behind
      if (key === "row-a" && i === 2) fix(card, leaflet(3), put_(across, 0, 0).multiply(HINGE).multiply(at(0, 0, 0, 0, -0.05)).multiply(at(-9, 25, 40, 0.5)));
      for (const [material, piece] of [...back(seed), ...cushion(!down, seed + 3)]) {
        // no two shells from the same stretch of tree
        const uv = piece.getAttribute("uv") as THREE.BufferAttribute;
        for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) + i * 0.31 + (key === "row-a" ? 0.17 : 0), uv.getY(k) + i * 0.23);
        fix(material, piece, put_(across, 0, 0));
      }
      const number = String(i + 1) as "1" | "2" | "3" | "4";
      const tag = put_(across, 0, 0).multiply(LEAN).multiply(at(0, 86, -12.4, Math.PI));
      fix(brass, new THREE.CylinderGeometry(8, 8.4, 2, 32).rotateX(Math.PI / 2), tag);
      fix(plates, token(7.6, PLATES[number]), tag.clone().multiply(at(0, 0, 1.4)));
    }
    for (let i = 0; i <= COUNT; i++) {
      const across = (i - COUNT / 2) * PITCH;
      const last = i === 0 || i === COUNT;
      const way = i === 0 ? -1 : 1;
      if (last) {
        const out = across + way * 2;
        fix(stick, side(end, 13, 3), put_(out, 0, 0));
        fix(seatVelvet, side(inset, 4, 1.8), put_(out + way * 7, 0, 0));
        // a light down by the floor on the ends you come to first, so nobody has to feel for the step
        if (way < 0) {
          const low = put_(out + way * 6.5, 21, 6, (way * Math.PI) / 2);
          fix(brass, slab(30, 13, 7, { ease: 2.4 }), low.clone().multiply(at(0, 5, 3.4)));
          fix(glimmer, slab(24, 7, 3.4, { ease: 1.4 }), low.clone().multiply(at(0, -3.6, 3.6)));
          const pool = new THREE.SpotLight(new THREE.Color(p.light), 9_500, 260, 1.15, 0.9, 2);
          pool.position.setFromMatrixPosition(low.clone().multiply(at(0, -2, 8)));
          pool.target.position.setFromMatrixPosition(low.clone().multiply(at(0, -21, 24)));
          scene.add(pool, pool.target);
        }
        // the row's letter, where you can read it from the aisle
        const tag = put_(out + way * 6.8, 143, -42.5, (way * Math.PI) / 2);
        fix(brass, new THREE.CylinderGeometry(8.6, 9.2, 3, 36).rotateX(Math.PI / 2), tag);
        fix(plates, token(8.2, PLATES[letter]), tag.clone().multiply(at(0, 0, 1.9)));
      } else fix(iron, side(leg, 8, 1.4), put_(across, 0, 0));
      fix(stick, slab(14, 8, 82, { ease: 3.6, grain: "z" }), put_(across + (last ? way * 1 : 0), last ? 112 : 109, 8));
    }
  }

  /* ---------- the curtains round the set ----------
     A velvet box above it, folds to the floor either side, and more of the
     same behind, so the set hangs in cloth rather than on a wall. */
  {
    const { set } = world;
    const wall = WALLS.right;
    const along = (z: number) => z - midZ;
    const shelf = world.units.find((u) => u.furniture === "shelf" && u.rot === -90);
    // up to the bookcase, wherever this canon's stops, and as far the other way
    const from = Math.max(set.z - set.length / 2 - 142, shelf ? shelf.fz + shelf.width / 2 + 34 : -Infinity);
    const to = set.z + set.length / 2 + 170;
    const inner = [set.z - set.length / 2 - 6, set.z + set.length / 2 + 8] as const;
    const top = TALL - 4;
    const drop = (a: number, b: number, folds: number, depth: number, seed: number, out: number, foot: number, cuts?: readonly [number, number]) =>
      fix(curtainVelvet, curtain(b - a, top - foot, folds, depth, seed, cuts), on(wall, along((a + b) / 2), (top + foot) / 2, out));
    drop(from + 4, inner[0], 5, 17, 3, 46, 2);
    drop(inner[1], to - 4, 6, 17, 11, 46, 2);
    drop(inner[0] - 12, inner[1] + 12, 24, 7, 19, 15, 130, [8, 6]);
    // the pelmet: short folds round three sides of a board, with braid along the hem
    const front = 122;
    const hem = 534; // clear of the top of the set, by a hand
    const gathers = (length: number, seed: number) => curtain(length, top - hem, Math.round(length / 21), 4.6, seed, [12, 6]);
    const trim = (length: number, seed: number) => {
      // a fringe hangs straighter than the cloth it is sewn to, and just proud of it
      const strip = curtain(length, 17, Math.round(length / 21), 1.5, seed, [12, 2]);
      const position = strip.getAttribute("position") as THREE.BufferAttribute;
      const uv = strip.getAttribute("uv") as THREE.BufferAttribute;
      for (let i = 0; i < position.count; i++) {
        position.setZ(i, position.getZ(i) + 6.6);
        uv.setXY(i, (position.getX(i) + length / 2) / 18, position.getY(i) / 17 + 0.5);
      }
      // too shallow to be dark in its folds
      return shaded(strip, new Float32Array(position.count).fill(1));
    };
    const long = to - from;
    const middle = along((from + to) / 2);
    for (const [piece, y, material] of [[gathers, (top + hem) / 2, curtainVelvet], [trim, hem + 4, braid]] as const) {
      fix(material, piece(long, 5), on(wall, middle, y, front));
      for (const s of [-1, 1]) {
        const corner = on(wall, middle + (s * long) / 2, y, front / 2).multiply(at(0, 0, 0, (s * Math.PI) / 2));
        fix(material, piece(front, 5 + s), corner);
      }
    }
    fix(timber, slab(long + 14, 11, front + 9, { ease: 3 }), on(wall, middle, TALL - 6, front / 2 + 3));
    // each of them has a lamp of its own in the ceiling, far enough out to light the folds from the front
    for (const [a, b, near] of [[from, inner[0], 0], [inner[1], to, -285]] as const) {
      const z = (a + b) / 2;
      recessed(488, z + near);
      const lamp = new THREE.SpotLight(new THREE.Color(p.light), 400_000, 1100, 0.42, 1, 2);
      lamp.position.set(488, RAFT.under - 7, z + near);
      // a little past the middle of it, away from the glass of the set
      lamp.target.position.set(G.roomX - 46, FLOOR + 250, z + Math.sign(z - set.z) * 40);
      scene.add(lamp, lamp.target);
    }
  }

  /* ---------- the projection room ----------
     A walnut box on the long wall with a window in it, and the projector
     behind the glass looking straight across at the set. */
  {
    const place = spot("projection");
    const box: Wall = { x: -G.roomX, z: place.z, turn: Math.PI / 2 };
    const { width, depth } = place;
    const front: Wall = { ...box, x: box.x + depth };
    const port = { w: 168, h: 112, y: 350 };
    const thick = 9;
    const boards = (w: number, h: number, along: number, y: number) => fix(shell, slab(w, h, thick, { ease: 2.2, grain: "y" }), on(front, along, y, -thick / 2));
    boards(width, port.y - port.h / 2, 0, (port.y - port.h / 2) / 2);
    boards(width, TALL - port.y - port.h / 2, 0, (TALL + port.y + port.h / 2) / 2);
    for (const s of [-1, 1]) {
      const beside = (width - port.w) / 2;
      boards(beside, port.h, (s * (port.w + beside)) / 2, port.y);
      fix(shell, slab(thick, TALL, depth - thick, { ease: 1, grain: "y" }), on(box, s * (width / 2 - thick / 2), TALL / 2, (depth - thick) / 2));
      const placed: Wall = { x: box.x + depth / 2, z: box.z - s * (width / 2), turn: s > 0 ? Math.PI : 0 };
      dado(placed, -depth / 2, depth / 2);
      cornice(placed, -depth / 2, depth / 2 + 34);
      // a post up each corner, over the joint
      const post = RAIL + (TALL - RAIL - 44) / 2 + 4;
      fix(timber, slab(26, TALL - RAIL - 44, 5), on(front, s * (width / 2 - 13), post, 2.5));
      fix(timber, slab(26, TALL - RAIL - 44, 5), on(placed, -s * (depth / 2 - 8), post, 2.5));
    }
    dado(front, -width / 2, width / 2);
    cornice(front, -width / 2 - 30, width / 2 + 30);
    // the window: a brass frame, and glass that gives a little of the room back
    fix(brass, framed(port.w, port.h, 6, 2, 7, 2.6), on(front, 0, port.y, 2.5));
    const glass = passesLight(keep(new THREE.MeshStandardMaterial({ color: "#050505", roughness: 0.03, transparent: true, opacity: 0.16, envMapIntensity: 3, depthWrite: false })));
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(port.w, port.h), glass);
    pane.applyMatrix4(on(front, 0, port.y, -3));
    scene.add(pane);
    const name = on(front, 0, port.y + port.h / 2 + 34, 1.8);
    fix(brass, slab(124, 17, 3, { ease: 1 }), name);
    fix(plates, print(120, 15, PLATES.projection, SHEET), name.clone().multiply(at(0, 0, 1.8)));
    // inside: painted out black, a shelf, one small lamp
    const sill = port.y - port.h / 2 - 5;
    fix(dark, slab(width - 30, 3, depth - 20), on(box, 0, port.y + port.h / 2 + 26, depth / 2 - 6));
    fix(dark, slab(width - 30, 190, 3), on(box, 0, port.y, 4));
    fix(shell, slab(width - 30, 7, depth - 22, { grain: "x" }), on(box, 0, sill, depth / 2 - 6));
    const projector = scans.model("projector", 1.7);
    if (projector) {
      // swung round on its shelf, the way it is left after the last reel
      projector.applyMatrix4(on(box, -22, sill + 3.5, 52).multiply(at(0, 0, 0, 0.78)));
      scene.add(projector);
    }
    // cans of film, stacked as they came out of it
    for (const [k, turn] of [0, 0.4, -0.3].entries())
      fix(plate, turned([[0, 0], [23, 0], [24, 0.6], [24, 5.6], [23.4, 6.4], [21.5, 6.6], [21, 6], [6, 6], [5, 5.4], [0, 5.4]], 44), on(box, 56 + turn * 5, sill + 3.6 + k * 6.9, 60 + turn * 4));
    fix(lens, new THREE.SphereGeometry(4.5, 16, 12), on(box, -4, port.y + port.h / 2 + 10, 92));
    fix(brass, turned([[0, 18], [3, 17], [11, 4], [12, 0], [11, 0]], 24), on(box, -4, port.y + port.h / 2 + 10, 92));
    // thrown down and back by its shade: straight out, it would light the brass on the far side of the boards
    const lamp = new THREE.SpotLight(new THREE.Color("#ffc98e"), 120_000, 260, 1.12, 0.5, 2);
    lamp.position.setFromMatrixPosition(on(box, -10, port.y + port.h / 2 + 4, 98));
    lamp.target.position.setFromMatrixPosition(on(box, -8, sill, 30));
    scene.add(lamp, lamp.target);
  }

  /* ---------- the doors you came in by ---------- */
  {
    const wall = WALLS.front;
    const { width, height } = DOOR;
    const glow = keep(lightSource(p.light, 1.5, { emissiveMap: keep(frosted()), roughness: 0.25 }));
    for (const s of [-1, 1]) {
      const middle = (s * width) / 4;
      fix(shell, slab(width / 2 - 2, height, 8, { ease: 1.6, grain: "y" }), on(wall, middle, height / 2, 5));
      // a round window, and the foyer still lit on the other side of it
      const eye = on(wall, middle, 318, 9);
      fix(brass, new THREE.TorusGeometry(31, 4, 10, 40), eye);
      const pane = new THREE.Mesh(new THREE.CircleGeometry(30, 40), glow);
      pane.applyMatrix4(on(wall, middle, 318, 10));
      scene.add(pane);
      fix(plate, slab(width / 2 - 26, 46, 1.8, { ease: 0.8 }), on(wall, middle, 30, 9.8));
      fix(plate, slab(19, 72, 1.8, { ease: 0.8 }), on(wall, middle - s * (width / 4 - 17), 214, 9.8));
      // the frame, stepped back twice
      fix(timber, slab(16, height, 22, { ease: 3 }), on(wall, s * (width / 2 + 8), height / 2, 11));
      fix(timber, slab(14, height + 16, 13, { ease: 3 }), on(wall, s * (width / 2 + 21), (height + 16) / 2, 6.5));
    }
    fix(timber, slab(width + 32, 16, 22, { ease: 3 }), on(wall, 0, height + 8.5, 11.2));
    fix(timber, slab(width + 56, 14, 13, { ease: 3 }), on(wall, 0, height + 23, 6.6));
    // the way out, for when the lights go down
    const sign = drawn(420, 120, (ctx) => {
      ctx.fillStyle = "#08261c";
      ctx.fillRect(0, 0, 420, 120);
      ctx.fillStyle = "#e9f7dc";
      ctx.font = `700 78px ${face("spine")}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("way out", 210, 60);
    });
    fix(brass, slab(112, 36, 16, { ease: 2.4 }), on(wall, 0, height + 58, 8));
    const lit = new THREE.Mesh(new THREE.PlaneGeometry(105, 30), keep(lightSource("#ffffff", 1.1, { emissiveMap: keep(sign), roughness: 0.3 })));
    lit.applyMatrix4(on(wall, 0, height + 58, 16.6));
    scene.add(lit);
  }

  /* ---------- what is showing ---------- */
  {
    // behind glass
    const paper = keep(new THREE.MeshPhysicalMaterial({ map: bills, roughness: 0.75, clearcoat: 0.8, clearcoatRoughness: 0.05 }));
    const sheet = { w: POSTER_PX.w * POSTER.count, h: POSTER_PX.h };
    const hang = (wall: Wall, along: number, which: number) => {
      const { w, h } = POSTER;
      if (taken(wall, along, w / 2 + 12)) return;
      const y = 336;
      fix(paper, print(w, h, [which * POSTER_PX.w, 0, POSTER_PX.w, POSTER_PX.h], sheet), on(wall, along, y, 6.5));
      fix(brass, framed(w, h, 6, 1, 9, 1.8), on(wall, along, y, 5));
    };
    hang(WALLS.back, 800, 0);
    hang(WALLS.back, -800, 3);
    hang(WALLS.front, -400, 1);
    hang(WALLS.front, 440, 2);
    hang(WALLS.left, midZ + 1118, 4);
  }

  /* ---------- somewhere to wait ---------- */
  {
    const { x, z, width, depth } = spot("bench");
    const seat = pad(width - 4, 24, depth - 4, 10, [40, 5, 14], (q) => {
      const [u, v] = [q.x / (width / 2), q.z / (depth / 2)];
      if (q.y > 0) q.y += 5 * (1 - u ** 8) * (1 - v ** 4);
      return brushed(q.x, q.z, 61);
    });
    fix(seatVelvet, seat, at(x, FLOOR + 74, z));
    fix(card, leaflet(0), at(x + 52, FLOOR + 92, z + 4, 0.35));
    fix(card, leaflet(4), at(x + 30, FLOOR + 93.6, z - 3, -0.2));
    fix(stick, slab(width - 14, 10, depth - 14, { ease: 2.4 }), at(x, FLOOR + 57, z));
    for (const s of [-1, 1]) for (const t of [-1, 1]) fix(stick, rod(5.6, 54, 16), at(x + s * (width / 2 - 22), FLOOR + 27, z + t * (depth / 2 - 20)));
  }

  /* ---------- something green, in the two corners you do not walk through ---------- */
  for (const [key, turn] of [["palm-back", 0.7], ["palm-front", 2.6]] as const) {
    const { x, z } = spot(key);
    const palm = scans.model("plant", 1.6);
    if (!palm) continue;
    palm.applyMatrix4(at(x, FLOOR, z, turn));
    scene.add(palm);
  }

  /* ---------- a rope, in case there is ever a queue ---------- */
  {
    const { x, z, width } = spot("rope");
    const posts = [-1, 0, 1].map((k) => x + k * (width / 2 - 22));
    for (const px of posts) {
      fix(brass, turned([[0, 0], [21, 0], [22, 2], [19, 6], [8, 10], [4, 14], [0, 15]], 30), at(px, FLOOR, z));
      fix(brass, rod(3.6, 156, 18), at(px, FLOOR + 90, z));
      fix(brass, turned([[0, 0], [6, 0], [6.6, 3], [4.6, 6], [7.4, 11], [7.6, 15], [5, 20], [0, 22]], 20), at(px, FLOOR + 162, z));
    }
    for (let i = 0; i < posts.length - 1; i++) {
      const [a, b] = [posts[i]! + 8, posts[i + 1]! - 8];
      const hung = new THREE.CatmullRomCurve3(
        Array.from({ length: 13 }, (_, k) => {
          const t = k / 12;
          return new THREE.Vector3(a + (b - a) * t, FLOOR + 152 - 46 * (1 - (2 * t - 1) ** 2), z);
        }),
      );
      const rope = new THREE.TubeGeometry(hung, 48, 5, 14);
      const uv = rope.getAttribute("uv") as THREE.BufferAttribute;
      for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * 1.2, uv.getY(k) * 0.17);
      fix(seatVelvet, rope, new THREE.Matrix4());
      for (const [px, s] of [[a, 1], [b, -1]] as const) fix(brass, rod(5.8, 13, 16).rotateZ(Math.PI / 2 - s * 0.75), at(px + s * 1, FLOOR + 150, z));
    }
  }

  for (const [material, pieces] of heap) {
    const mesh = put(mergeGeometries(pieces), material);
    if (material === lens || material === glimmer || material === opal || material === plates) mesh.castShadow = false;
    scene.add(mesh);
    for (const piece of pieces) piece.dispose();
  }
  fan.dispose();
  return {};
}
