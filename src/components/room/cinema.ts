import * as THREE from "three";
import { mergeGeometries, toCreasedNormals } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Fitted, Site } from "./fitout";
import { finished, PAINTED, put, rod, slab, turned } from "./joinery";
import { coneLamp } from "./light";
import { METRE, type Scans } from "./scans";
import { lightSource, passesLight } from "./trace";
import type { Palette } from "./venues";
import { G, HUNG, type Face, type Thing, type Unit } from "./world";

/**
 * The cinema: a private screening room of about 1950, with the house lights
 * at half.
 *
 * It is laid out round the screen: matte white cloth in a black border on a low
 * stage, velvet either side of it, a slide on it thrown from a lit window in
 * the wall at the other end, and three short rows of seats between the two.
 * Down the aisle beside them is the programme, up the way what is showing is
 * up outside a picture house, in lit cases with brass round them; the other
 * shelves are the same. The walls are walnut to the waist and tobacco brocade
 * above it, and the velvet is bottle green: a picture house is red, and in this
 * one red is said of a piece, and only of a piece. The lamps are where a room like this has them: fans of opal glass
 * on the walls and two bowls of it over the aisle, brass cans aimed at the
 * cases, footlights, a few small lights let into the ceiling, and a warm line
 * of light hidden along the top of a lower ceiling hung inside the real one.
 *
 * Where it all goes, and what stands on the floor, is in venues.ts. The seats
 * are bolted down. The bench, the plants, the rope, the case of short films and
 * the chest are not: each is one object with its origin on the floor, and
 * nothing of it is part of the building. See `movable`.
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

/** What cloth hangs from, seen from above: how long it is, and for a place along it where that is and which way out is. */
type Track = { readonly long: number; at(s: number, spot: THREE.Vector2, out: THREE.Vector2): void };

const straight = (from: number, to: number, z: number): Track => ({
  long: to - from,
  at(s, spot, out) {
    spot.set(from + s, z);
    out.set(0, 1);
  },
});

/** Out from the wall at `x0`, round a corner of `r`, and along to `x1`. */
const cornered = (x0: number, x1: number, z: number, r: number): Track => {
  const side = z - r;
  const bend = (r * Math.PI) / 2;
  return {
    long: side + bend + x1 - x0 - r,
    at(s, spot, out) {
      const a = THREE.MathUtils.clamp((s - side) / r, 0, Math.PI / 2);
      out.set(-Math.cos(a), Math.sin(a));
      spot.set(x0 + r + out.x * r + Math.max(0, s - side - bend), side + out.y * r - Math.max(0, side - s));
    },
  };
};

type Hanging = {
  /** from one fold to the next, near enough, and how deep one is */
  pitch: number;
  deep: number;
  seed: number;
  cuts?: readonly [number, number];
  /** long enough to reach the floor and break on it */
  breaks?: boolean;
  /** how far in front of its track it is sewn */
  proud?: number;
  /** only this much of the way down it, nought to one: a trimming, which has to fold as what it is sewn to does */
  only?: readonly [number, number];
};

/**
 * Cloth hung in folds. Each is round and broad at the front and pinched
 * behind; no two are one width or one depth, and none ends up under quite
 * where it started. What reaches the floor breaks on it.
 */
function hung(track: Track, height: number, { pitch, deep, seed, cuts = [16, 24], breaks = false, proud = 0, only = [0, 1] }: Hanging): THREE.BufferGeometry {
  const { smoothstep } = THREE.MathUtils;
  const folds = Math.max(2, Math.round(track.long / pitch));
  const edges = [0];
  for (let i = 0; i < folds; i++) edges.push(edges[i]! + 0.66 + 0.68 * lump(i * 1.7 + seed));
  const scale = track.long / edges[folds]!;
  const [spot, out] = [new THREE.Vector2(), new THREE.Vector2()];
  return draped(folds * cuts[0], cuts[1], (u, v, p, uv) => {
    const along = u * folds;
    const i = Math.min(folds - 1, Math.floor(along));
    const f = along - i;
    const wide = (edges[i + 1]! - edges[i]!) * scale;
    const down = breaks ? 1 - (1 - v) ** 1.7 : THREE.MathUtils.lerp(...only, v);
    const open = Math.sin(f * Math.PI);
    const loose = (wander(along * 0.8 + down * 1.4, seed + 1) - 0.5) * pitch * 0.5 * down;
    const s = edges[i]! * scale + wide * (f - (0.5 * Math.sin(f * Math.PI * 2)) / (Math.PI * 2)) + loose * Math.sin(u * Math.PI) ** 0.3;
    const lying = breaks ? smoothstep(down, 0.965, 1) : 0;
    const depth = deep * (0.7 + 0.6 * lump(i * 2.3 + seed + 9)) * (0.74 + 0.26 * down) * (0.9 + 0.2 * wander(along + down * 2.2, seed + 2));
    const z = proud + depth * open ** 1.35 + lying * lying * 5 * open;
    track.at(THREE.MathUtils.clamp(s, 0, track.long), spot, out);
    p.set(spot.x + out.x * z, height * (0.5 - down) + lying * 1.6 * wander(along * 1.6, seed + 4), spot.y + out.y * z);
    uv.set(s * 1.7, -down * height);
    return (0.34 + 0.66 * smoothstep(open, 0.02, 0.8)) * (0.45 + 0.55 * brushed(s * 0.8, down * height * 0.3, seed + 5));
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
const RAFT = { x0: -600, x1: 600, z0: -1060, z1: 360, lip: 262, under: 226 } as const;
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
  // lamps run low, and a coat of cream on the plaster they shine at: warmer than anything on the walls
  return { emissive: new THREE.Color(p.light).multiply(new THREE.Color("#ffcf9c")), emissiveMap: map, emissiveIntensity: 0.5 };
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
 * once, in browns and a bottle green. A stride and a half to a repeat and no flower brighter than the next,
 * so across a room it is a floor and not a row of dots. Drawn as dyed wool
 * rather than as lines, and a little uneven the way a floor that has been
 * walked on is.
 */
export function axminster(p: Palette): THREE.Texture {
  const n = 1536;
  const across = 3;
  const cell = n / across;
  const texture = drawn(n, n, (ctx) => {
    const [ground, under, umber, ochre, gold, straw, leaf, moss] = [p.floor, "#15110d", "#4d3b22", "#6d5230", "#77592e", "#907648", "#2b4838", "#49603f"];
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
        [0.24, 1, 96, leaf, moss], [0.3, -1, 112, umber, ochre], [0.44, 1, 74, gold, straw],
        [0.56, 1, 74, gold, straw], [0.7, -1, 112, umber, ochre], [0.76, 1, 96, leaf, moss],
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
          placed(50, 0, 0.1, 1, () => frond(150, 30, 64, "#3a2e1f"));
          placed(96, 16, -0.7, 1, () => frond(80, 20, 34, "#3a2e1f"));
          placed(70, 2, 0.12, 1, () => frond(110, 8, 52, "#201a13"));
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
              dot(46, 0, 11, ochre);
              dot(46, 0, 4, gold);
            });
          });
        ring(5, 34, 0.32, 0, umber);
        ring(5, 20, 0.34, 0.5, ochre);
        dot(0, 0, 6, straw);
      });
      placed(x, y, open ? 0 : 0.3, 1, () => {
        for (let k = 0; k < 8; k++) placed(0, 0, (k * Math.PI) / 4 + 0.39, k & 1 ? 1 : -1, () => placed(44, 0, 0, 1, () => sprig(58, 15, 12, k & 1 ? moss : leaf, moss)));
        ring(8, 88, 0.29, 0, open ? umber : ochre);
        ring(8, 64, 0.26, 0.5, open ? ochre : umber);
        ring(6, 40, 0.3, 0, gold);
        dot(0, 0, 13, under);
        // the one thread of it there is
        dot(0, 0, 9, "#6a3022");
        for (let k = 0; k < 6; k++) dot(Math.cos((k * Math.PI) / 3) * 16, Math.sin((k * Math.PI) / 3) * 16, 3, straw);
      });
    });
    /* Woven, a tuft at a time. Each is one colour, whatever it falls on, and
       stands four millimetres from the next with the dark of the backing
       between them; it leans, so it is bright on one side; no two took the
       dye alike, and feet have been over all of them. */
    const from = ctx.getImageData(0, 0, n, n);
    const to = ctx.createImageData(n, n);
    let seed = 7;
    const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const TUFT = 4;
    const across_ = n / TUFT;
    const step = 16;
    const wide = n / step;
    const worn = Float32Array.from({ length: wide * wide }, (_, i) => {
      const [u, v] = [((i % wide) / wide) * Math.PI * 2, (Math.floor(i / wide) / wide) * Math.PI * 2];
      return 0.05 * Math.sin(u + 2 * v + 1) + 0.045 * Math.sin(3 * u - v) + 0.04 * Math.sin(2 * u + 5 * v + 2) + 0.03 * Math.sin(7 * u + 3 * v);
    });
    for (let row = 0; row < across_; row++)
      for (let column = 0; column < across_; column++) {
        const [cx, cy] = [column * TUFT + (row & 1 ? TUFT / 2 : 0), row * TUFT];
        // it takes its colour from where the pattern was when it was set, give or take a thread
        const [sx, sy] = [(cx + Math.round((r() - 0.5) * 3) + n) % n, (cy + Math.round((r() - 0.5) * 3) + n) % n];
        const read = (sy * n + sx) * 4;
        const dye = 1 + worn[Math.floor(cy / step) * wide + (Math.floor(cx / step) % wide)]! + (r() - 0.5) * 0.34;
        const [ox, oy] = [(r() - 0.5) * 1.1, (r() - 0.5) * 1.1];
        for (let y = 0; y < TUFT; y++)
          for (let x = 0; x < TUFT; x++) {
            const [dx, dy] = [(x - 1.5 - ox) / 2, (y - 1.5 - oy) / 2];
            const round = 1.24 - 0.42 * (dx * dx + dy * dy) - 0.1 * dy;
            const write = ((((cy + y) % n) * n + ((cx + x) % n)) * 4);
            for (let c = 0; c < 3; c++) to.data[write + c] = from.data[read + c]! * dye * round;
            to.data[write + 3] = 255;
          }
      }
    ctx.putImageData(to, 0, 0);
  });
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.setScalar(1 / 1.6);
  /* From across the room it is one dark brown, as a carpet is: each
     smaller copy of it is a little nearer to its own average. Left to
     itself the far half was a fine noise that changed with every step. */
  const sizes: HTMLCanvasElement[] = [texture.image as HTMLCanvasElement];
  const small = (size: number, from: HTMLCanvasElement) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(from, 0, 0, size, size);
    return canvas;
  };
  for (let size = n >> 1; size >= 1; size >>= 1) sizes.push(small(size, sizes[sizes.length - 1]!));
  const average = sizes[sizes.length - 1]!;
  texture.mipmaps = sizes.map((canvas, level) => {
    const faded = level ? small(canvas.width, canvas) : canvas;
    const ctx = faded.getContext("2d")!;
    ctx.globalAlpha = [0, 0.1, 0.22, 0.38, 0.55, 0.72, 0.88][level] ?? 1;
    if (level) ctx.drawImage(average, 0, 0, faded.width, faded.height);
    return faded;
  });
  texture.generateMipmaps = false;
  texture.anisotropy = 6;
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
  5: [768, 0, 128, 128],
  c: [896, 0, 128, 128],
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
    // ochre and not red: there is one red in here, and it is on what changed somebody
    bill(1, "#b07c30", () => {
      ctx.fillStyle = "#f4e3b8";
      ctx.beginPath();
      ctx.moveTo(600, 70);
      ctx.lineTo(0, 330);
      ctx.lineTo(0, 560);
      ctx.fill();
      ctx.fillStyle = "#1a0f0c";
      ctx.fillRect(520, 36, 80, 68);
      say(["one more,", "then bed."], 44, 706, 104, "#1a0f0c");
      say(["the late show. every night, somehow."], 46, 876, 27, "#1a0f0c", "mono", 500);
    });
    bill(2, "#e6d6b4", () => {
      for (let row = 0; row < 4; row++)
        for (let k = 0; k < 5; k++) {
          ctx.fillStyle = row === 1 && k === 2 ? "#d9942e" : "#5f2620";
          ctx.beginPath();
          ctx.roundRect(52 + k * 102, 60 + row * 112, 86, 92, [38, 38, 12, 12]);
          ctx.fill();
        }
      say(["keep the", "middle seat for", "someone you", "like."], 46, 610, 76, "#231714");
    });
    bill(3, "#17130f", () => {
      for (let k = 6; k > 0; k--) disc(300, 292, k * 40, k % 2 ? "#17130f" : ["#b8862f", "#c9a25a", "#7d4a26"][k / 2 - 1]!);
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

/** The shade something `w` by `d` keeps the floor under it in, reaching `soft` past its edges and `much` of the way to black. */
function shadow(w: number, d: number, soft: number, much: number): THREE.BufferGeometry {
  const [RINGS, TURNS] = [6, 5];
  const round = 4 * (TURNS + 1);
  const [spots, dark, index]: [number[], number[], number[]] = [[0, 0, 0], [0, 0, 0, much], []];
  for (let ring = 0; ring <= RINGS; ring++) {
    const far = ring / RINGS;
    for (const [i, [sx, sz]] of ([[1, 1], [-1, 1], [-1, -1], [1, -1]] as const).entries())
      for (let turn = 0; turn <= TURNS; turn++) {
        const angle = (Math.PI / 2) * (i + turn / TURNS);
        spots.push((sx * w) / 2 + Math.cos(angle) * far * soft, 0, (sz * d) / 2 + Math.sin(angle) * far * soft);
        dark.push(0, 0, 0, much * (1 - far) ** 1.7);
      }
    for (let i = 0; i < round; i++) {
      const [a, b, next] = [1 + (ring - 1) * round, 1 + ring * round, (i + 1) % round];
      if (ring === 0) index.push(0, b + next, b + i);
      else index.push(a + i, b + next, b + i, a + i, a + next, b + next);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(spots, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(dark, 4));
  geometry.setIndex(index);
  return geometry;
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

/** How many times as tall as it is wide one leaf of the photographed veneer is, opened out with its neighbour. */
const LEAF = 6.4;

/**
 * One pair of leaves off a walnut log, opened like a book: the whole width of a
 * door. The photograph is of six pairs side by side, and laid as it came the
 * same flame marched across every door four times. One of them is cut out and
 * made the size it would be; what the photograph is too small to have in it at
 * that size, the pores, is drawn in.
 */
function flitch(scans: Scans): THREE.Texture | null {
  const image = scans.surface("veneer")?.colour.image as ImageBitmap | undefined;
  if (!image) return null;
  const big = image.width > 512;
  const [w, h] = big ? [512, 2048] : [256, 1024];
  const px = image.width / 1024;
  const texture = drawn(w, h, (ctx) => {
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image, 331 * px, 0, 159 * px, image.height, 0, 0, w, h);
    const print = ctx.getImageData(0, 0, w, h);
    const { data } = print;
    // the fibre: every one its own shade, and no longer than a finger
    for (let x = 0; x < w; x++) {
      const start = lump(x) * 90;
      for (let y = 0; y < h; y++) {
        const at = (y * w + x) * 4;
        const k = 0.93 + 0.14 * wander((y + start) * 0.02, x * 0.73);
        for (let c = 0; c < 3; c++) data[at + c] = data[at + c]! * k;
      }
    }
    ctx.putImageData(print, 0, 0);
    ctx.fillStyle = "#2a130b";
    for (let k = 0; k < (big ? 15_000 : 4000); k++) {
      ctx.globalAlpha = 0.08 + 0.26 * lump(k + 0.3);
      ctx.fillRect(lump(k) * w, lump(k + 0.6) * h, 1, 3 + lump(k + 0.9) * 15);
    }
    ctx.globalAlpha = 1;
  });
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

/** Veneer laid on something: `wide` is how much of it one pair of leaves covers, and `from` how far up the log it was cut. */
function veneered<T extends THREE.BufferGeometry>(geometry: T, wide: number, from = 0, aside = 0): T {
  const [position, normal] = [geometry.getAttribute("position"), geometry.getAttribute("normal")];
  const uv = geometry.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) {
    const across = Math.abs(normal.getX(i)) > 0.7 ? position.getZ(i) : position.getX(i);
    uv.setXY(i, (across + aside) / wide + 0.5, position.getY(i) / (wide * LEAF) + from);
  }
  return geometry;
}

/* ---------- all of it ---------- */

export function fitCinema({ scene, world, palette: p, scans, keep, timber, metal: brass }: Site): Fitted {
  // where the world has it, which is not always where the building put it
  const spot = (key: string) => world.things.find((s) => s.key === key);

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
  const seatVelvet = velvet("#18261f", "#50786a", 0.35, { sheenRoughness: 0.5 });
  const curtainVelvet = velvet("#192620", "#4a7062", 0.4, { ...hanging, sheenRoughness: 0.6 });
  const braid = keep(new THREE.MeshStandardMaterial({ map: keep(fringe()), roughness: 0.75, vertexColors: true, ...hanging }));
  /* French polished, a good while ago. Polish is flat, and one thing all over,
     so only the figure is the photograph's: there is next to nothing in the rest
     of it but the squares it was packed in, and a lamp near it shows them. */
  const leaf = flitch(scans);
  if (leaf) keep(leaf);
  // rubbed back to satin: with a gloss on it the wall behind the seats had the screen in it, cut off in a line at its foot
  const polish = { roughness: 0.6, roughnessMap: null, normalMap: null, aoMap: null, ...(leaf && { map: leaf }) } as const;
  const shell = keep(finished(scans, "veneer", { colour: "#543622", extra: polish }));
  const stick = keep(finished(scans, "oak", { colour: "#46301f", rough: 1.25, relief: 0.5, scale: 0.7, extra: { specularIntensity: 0.3 } }));
  // brass that has been polished every week for years, and pushed every night
  const plate = keep(new THREE.MeshStandardMaterial({ color: "#b59b62", metalness: 1, roughness: 1, roughnessMap: keep(handled()) }));
  const tarnished = keep(new THREE.MeshStandardMaterial({ color: "#54462a", metalness: 1, roughness: 0.55 }));
  const iron = keep(new THREE.MeshStandardMaterial({ color: "#2b2623", roughness: 0.55, metalness: 0.35 }));
  const plaster = keep(finished(scans, "plaster", { colour: "#c9b798", relief: 0.45 }));
  // leaf, not metal: it was laid on plaster, and shines like it
  const gilt = keep(new THREE.MeshStandardMaterial({ color: "#a98d55", metalness: 0.85, roughness: 0.62 }));
  const dark = keep(new THREE.MeshStandardMaterial({ color: "#171310", roughness: 0.9 }));
  const plates = keep(new THREE.MeshStandardMaterial({ map: keep(engraved()), roughness: 0.34, metalness: 0.9 }));
  const bills = keep(posters());
  const card = keep(new THREE.MeshStandardMaterial({ map: bills, roughness: 0.7, side: THREE.DoubleSide }));
  const lens = keep(lightSource(p.light, 5));
  // what a case is framed in: the same metal, dusted and not polished, and no smears big enough to read as a pattern
  const bronze = keep(new THREE.MeshStandardMaterial({ color: "#957947", metalness: 1, roughness: 0.4 }));
  // black cloth on the border of the screen: it gives nothing back, so the picture has an edge
  const masking = keep(new THREE.MeshPhysicalMaterial({ color: "#0c0b0a", roughness: 1, specularIntensity: 0.05 }));
  // what a travelling case is made of, and what comes in it
  const fibre = keep(finished(scans, "linen", { colour: "#26211d", rough: 0.75, scale: 0.7 }));
  const zinc = keep(new THREE.MeshStandardMaterial({ color: "#8b8780", metalness: 0.9, roughness: 0.48 }));
  const tin = keep(new THREE.MeshStandardMaterial({ color: "#7d7a72", metalness: 0.92, roughness: 1, roughnessMap: plate.roughnessMap }));
  const hide = keep(new THREE.MeshPhysicalMaterial({ color: "#4a2814", roughness: 0.6, clearcoat: 0.2, clearcoatRoughness: 0.5 }));
  const stencil = keep(
    new THREE.MeshStandardMaterial({
      map: keep(
        drawn(512, 128, (ctx) => {
          ctx.clearRect(0, 0, 512, 128);
          ctx.fillStyle = "#cfc4a8";
          ctx.font = `600 62px ${face("mono")}`;
          ctx.textBaseline = "middle";
          ctx.letterSpacing = "6px";
          ctx.fillText("reels 1-4", 12, 44, 480);
          ctx.font = `600 36px ${face("mono")}`;
          ctx.fillText("this side up, please", 14, 100, 480);
          // the bridges in the card, and where the paint has rubbed off since
          ctx.globalCompositeOperation = "destination-out";
          for (let k = 0; k < 420; k++) {
            ctx.globalAlpha = 0.25 + 0.6 * lump(k + 11);
            ctx.fillRect(lump(k) * 512, lump(k + 0.5) * 128, 1 + lump(k + 3) * 7, 1 + lump(k + 7) * 3);
          }
        }),
      ),
      transparent: true,
      roughness: 0.9,
      depthWrite: false,
    }),
  );
  // the ones by the floor: low enough to look at
  const glimmer = keep(
    lightSource("#ffb877", 0.62, {
      emissiveMap: keep(
        drawn(128, 40, (ctx) => {
          const glow = ctx.createRadialGradient(64, 16, 3, 64, 20, 66);
          for (const [k, v] of [[0, "#fff4e0"], [0.25, "#e0b98a"], [0.6, "#8a5d38"], [1, "#3d2414"]] as const) glow.addColorStop(k, v);
          ctx.fillStyle = glow;
          ctx.fillRect(0, 0, 128, 40);
        }),
      ),
    }),
  );

  // paper: a ticket, and under it on the same sheet the label off a can
  const stub = keep(
    new THREE.MeshStandardMaterial({
      map: keep(
        drawn(256, 224, (ctx) => {
          ctx.fillStyle = "#d9b27c";
          ctx.fillRect(0, 0, 256, 128);
          ctx.fillStyle = "#cfc6ad";
          ctx.fillRect(0, 128, 256, 96);
          ctx.strokeStyle = ctx.fillStyle = "#5a2a1c";
          ctx.lineWidth = 3;
          ctx.strokeRect(12, 12, 232, 104);
          ctx.textAlign = "center";
          ctx.font = `700 40px ${face("spine")}`;
          ctx.fillText("admit one", 128, 62);
          ctx.font = `500 22px ${face("mono")}`;
          ctx.fillText("no 004417", 128, 96);
          // typed, and then somebody has added to it by hand
          ctx.fillStyle = "#2a2420";
          ctx.fillText("shorts, reel 4", 118, 162);
          ctx.font = `italic 400 26px ${face("serif")}`;
          ctx.fillText("rewound", 150, 200);
          ctx.fillRect(18, 172, 220, 1.5);
        }),
      ),
      roughness: 0.85,
      side: THREE.DoubleSide,
    }),
  );
  const PAPER = { w: 256, h: 224 } as const;

  /* Everything fixed is cut a piece at a time and hung as one: a mesh for each
     material, whatever it is part of. */
  let heap = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const fix = (material: THREE.Material, geometry: THREE.BufferGeometry, ...places: THREE.Matrix4[]) => {
    const piece = geometry.index ? geometry.toNonIndexed() : geometry;
    if (piece !== geometry) geometry.dispose();
    if (material.vertexColors && !piece.hasAttribute("color")) shaded(piece, new Float32Array(piece.getAttribute("position").count).fill(1));
    if (!material.vertexColors) piece.deleteAttribute("color");
    const pieces = heap.get(material) ?? [];
    heap.set(material, pieces);
    places.forEach((place, i) => pieces.push((i === places.length - 1 ? piece : piece.clone()).applyMatrix4(place)));
  };
  const flat = new Set<THREE.Material>();
  /** everything cut so far, hung in one place */
  const join = (into: THREE.Object3D) => {
    for (const [material, pieces] of heap) {
      const mesh = put(mergeGeometries(pieces), material);
      if (flat.has(material)) mesh.castShadow = false;
      if (material === gloom) mesh.layers.set(PAINTED);
      into.add(mesh);
      for (const piece of pieces) piece.dispose();
    }
  };
  /**
   * Something that can be picked up and stood somewhere else. Inside `make` it
   * is cut and placed as if it stood in the middle of the floor facing you, the
   * floor being nought; what it is made of is joined up by itself, and goes
   * where it goes.
   */
  const movable = (key: string, make: (into: THREE.Group, stood: Thing) => void) => {
    const stood = spot(key);
    if (!stood) return;
    const thing = new THREE.Group();
    thing.position.set(stood.x, FLOOR, stood.z);
    thing.rotation.y = (stood.rot * Math.PI) / 180;
    thing.userData["movable"] = key;
    const building = heap;
    heap = new Map();
    make(thing, stood);
    join(thing);
    heap = building;
    scene.add(thing);
  };
  /* The dark under a thing goes with the thing. What is bolted down has its own
     painted into the carpet; under the rest it is a patch of nothing but shade,
     darkest where it stands and gone a hand or two out. */
  const gloom = passesLight(keep(new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })));
  flat.add(gloom);
  const under = (w: number, d: number, soft: number, much: number, x = 0, z = 0) => fix(gloom, shadow(w, d, soft, much), at(x, 0.5, z));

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
  /** the doors, a little left of the aisle as you come in: `along` is measured the way you face that wall */
  // along is measured with your back to it, so it runs the other way from x
  const DOOR = { ...world.door!, along: -world.door!.x };
  dado(WALLS.front, -G.roomX, DOOR.along - DOOR.width / 2 - 26);
  dado(WALLS.front, DOOR.along + DOOR.width / 2 + 26, G.roomX);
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
  // `along` a side wall is measured from the middle of the room: turned back into z here
  sconce(WALLS.back, -118);
  sconce(WALLS.left, midZ + 1290);
  sconce(WALLS.left, midZ - 24);
  sconce(WALLS.right, -1020 - midZ);
  sconce(WALLS.right, -470 - midZ);
  sconce(WALLS.right, 596 - midZ, 900);
  sconce(WALLS.front, -160);
  sconce(WALLS.front, 330);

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
    const strip = (w: number, h: number, d: number, dx: number, y: number, dz: number, ease = 2.4) =>
      fix(plaster, slab(w, h, d, { ease, grain: w > d ? "x" : "z" }), at(x + dx, RAFT.under + y, z + dz));
    for (const s of [-1, 1]) {
      strip(field.border, 12, field.d, s * (field.w - field.border) / 2, 6, 0, 3);
      // skimmed over where they meet: one flat border, and no line across it
      strip(inner.w + 5, 12, field.border, 0, 6.05, s * (field.d - field.border) / 2, 0.2);
    }
    const [columns, rows] = [3, 4];
    const bay = { w: inner.w / columns, d: inner.d / rows };
    for (let i = 1; i < columns; i++) strip(30, 9, inner.d + 16, (i - columns / 2) * bay.w, 7.5, 0, 0.9);
    // the cross pieces come down to the same skim, or there is a hairline over every crossing
    for (let i = 1; i < rows; i++) strip(inner.w + 16, 9, 30, 0, 7.55, (i - rows / 2) * bay.d, 0.9);
    /** What is left open between two beams, one way: a bay against the border has half a beam fewer to give up. */
    const open = (n: number, of: number, size: number) => {
      const [from, to] = [(n - of / 2) * size + (n ? 15 : 0), (n + 1 - of / 2) * size - (n < of - 1 ? 15 : 0)];
      return [(from + to) / 2, to - from] as const;
    };
    // a gilt bead inside each, all in one piece, and a finer one inside that
    for (let i = 0; i < columns; i++)
      for (let k = 0; k < rows; k++) {
        const [[dx, w], [dz, d]] = [open(i, columns, bay.w), open(k, rows, bay.d)];
        // its outer edge is run into the plaster: left on show it was a line too fine to draw, and glittered
        fix(gilt, framed(w, d, 3, 11, 5, 2).rotateX(Math.PI / 2), at(x + dx, RAFT.under + 9.6, z + dz));
        fix(gilt, framed(w - 21, d - 21, 0, 4.4, 3.4, 1.4).rotateX(Math.PI / 2), at(x + dx, RAFT.under + 10.6, z + dz));
      }
    // a bowl of opal glass in every other one over the aisle: most of its light goes up, and the ceiling gives it back.
    // none over the seats, where it would hang in the way of the picture
    for (const k of [1, 3]) bowl(x + open(0, columns, bay.w)[0], z + open(k, rows, bay.d)[0], RAFT.under + 10);
    // the lip that keeps the lamps out of sight
    for (const s of [-1, 1]) {
      fix(plaster, slab(6, RAFT.lip - RAFT.under - 30, long, { ease: 1.5, grain: "z" }), at(x + s * (wide / 2 - 3), (RAFT.lip + RAFT.under + 30) / 2, z));
      fix(plaster, slab(wide - 12, RAFT.lip - RAFT.under - 30, 6, { ease: 1.5, grain: "x" }), at(x, (RAFT.lip + RAFT.under + 30) / 2 - 0.2, z + s * (long / 2 - 3)));
    }
  }
  /** a small light let into the hung ceiling: a brass ring with a lens in it */
  const recessed = (x: number, z: number) => {
    fix(brass, turned([[15, -1], [17, -3.4], [21, -4], [24, -2.2], [22, -0.4], [15, 0]], 28), at(x, RAFT.under, z));
    fix(lens, new THREE.CircleGeometry(15.6, 32).rotateX(Math.PI / 2), at(x, RAFT.under - 0.8, z));
  };
  const downlight = (x: number, z: number, candela: number, to: readonly [number, number], angle: number) => {
    recessed(x, z);
    const lamp = coneLamp({ colour: p.light, candela, at: new THREE.Vector3(x, RAFT.under - 7, z), to: new THREE.Vector3(to[0], FLOOR, to[1]), size: 15, angle, soft: 0.75, map: 2048 });
    scene.add(lamp, lamp.target);
  };
  /* The seats have one of their own, turned down; the other is over the case
     of short films, and lights the end of the aisle on its way. */
  downlight(490, -330, 300_000, [490, -560], 0.95);
  downlight(-30, -930, 420_000, [-70, -1190], 0.62);
  // and one over the aisle as you come in, on nothing but carpet, so with no shadow to throw
  {
    recessed(-196, 190);
    const lamp = new THREE.SpotLight(new THREE.Color(p.light), 260_000, 900, 0.86, 1, 2);
    lamp.position.set(-196, RAFT.under - 7, 190);
    lamp.target.position.set(-196, FLOOR, 60);
    scene.add(lamp, lamp.target);
  }

  /* ---------- lit cases ----------
     The canon is up the way what is showing is up outside a picture house: in
     shallow cases let into walnut, a brass frame round each and a lamp in its
     head, pale inside. The boards are where world.ts stands the pieces. */
  const lining = keep(
    new THREE.MeshStandardMaterial({
      color: "#a8977a",
      roughness: 0.95,
      emissive: new THREE.Color(p.light),
      // the strip in the head of it, going down the back: bright under the lamp and gone by the shelf
      emissiveMap: keep(
        drawn(8, 128, (ctx) => {
          const down = ctx.createLinearGradient(0, 0, 0, 128);
          for (const [k, v] of [[0, 1], [0.08, 0.92], [0.3, 0.5], [0.65, 0.2], [1, 0.09]] as const) down.addColorStop(k, `rgb(${255 * v},${238 * v},${214 * v})`);
          ctx.fillStyle = down;
          ctx.fillRect(0, 0, 8, 128);
        }),
      ),
      emissiveIntensity: 0.42,
    }),
  );
  const MOUTH = 75;
  const BACK = 6;
  const vitrine = (unit: Unit) => {
    const from = at(unit.fx, up(unit.fy), unit.fz, (unit.rot * Math.PI) / 180);
    const place = (x: number, y: number, z: number, tip = 0) => from.clone().multiply(at(x, y, z, 0, tip));
    const { width: w, height: h, rows } = unit;
    const tier = h / rows;
    const deep = MOUTH - BACK;
    const wall = -30; // the wall is this far behind its middle
    // inside: a pale back, cheeks to match, and a strip lamp over each row
    for (let r = 0; r < rows; r++) {
      const top = h / 2 - tier * r;
      fix(lining, new THREE.PlaneGeometry(w, tier), place(0, top - tier / 2, BACK));
      for (const s of [-1, 1]) fix(lining, new THREE.PlaneGeometry(deep, tier).rotateY((-s * Math.PI) / 2), place(s * (w / 2 - 4), top - tier / 2, BACK + deep / 2));
      // the tube is up behind the nosing: what you see is what it lights
      fix(strip, rod(2.4, w - 26, 10).rotateZ(Math.PI / 2), place(0, top - (r ? 9.4 : 9), MOUTH - 8));
      if (r) fix(timber, slab(w - 8, 12, deep, { ease: 1, grain: "x" }), place(0, top, BACK + deep / 2 - 1));
      fix(bronze, slab(w - 8, 20, 3, { ease: 1.3, grain: "x" }), place(0, top - 3.4, r ? MOUTH : MOUTH - 2.4));
    }
    for (const s of [-1, 1]) fix(timber, slab(w, 16, deep, { ease: 1, grain: "x" }), place(0, (s * h) / 2, BACK + deep / 2 - 1));
    // round it: brass, then walnut
    const EDGE = 11;
    const round = 30;
    fix(bronze, framed(w, h, EDGE, 6, 11, 3.6), place(0, 0, MOUTH + 1));
    fix(tarnished, framed(w - 14, h - 14, 0, 2.4, 4, 1), place(0, 0, MOUTH - 1));
    const [ow, oh] = [w + EDGE * 2, h + EDGE * 2];
    const front = MOUTH + 3;
    for (const s of [-1, 1]) {
      fix(timber, slab(round, oh, front - wall, { ease: 4, grain: "y" }), place(s * (ow / 2 + round / 2 - 1), 0, (front + wall) / 2));
      fix(timber, slab(5, oh - 8, 3, { ease: 1.2, grain: "y" }), place(s * (ow / 2 + round / 2 - 1), 0, front + 0.8));
    }
    const full = ow + round * 2 - 2;
    fix(timber, slab(full, 22, front - wall, { ease: 4, grain: "x" }), place(0, oh / 2 + 10, (front + wall) / 2));
    fix(timber, slab(full + 12, 7, front - wall + 8, { ease: 3, grain: "x" }), place(0, oh / 2 + 24, (front + wall) / 2 + 4));
    // and under it, panelled to the floor, where its name goes
    const foot = G.floorY - unit.fy - h / 2 - EDGE;
    const under = -oh / 2 - foot / 2;
    const face = 83;
    fix(timber, slab(full, 8, face - wall + 8, { ease: 3, grain: "x" }), place(0, -oh / 2 - 3, (face + wall) / 2 + 4));
    fix(timber, slab(full - 6, foot - 5, face - wall, { ease: 2, grain: "x" }), place(0, under - 2.5, (face + wall) / 2));
    fix(timber, slab(full + 2, 20, 6, { ease: 2.4, grain: "x" }), place(0, -oh / 2 - foot + 10, face + 1.6));
    // where there is height for them, two cupboard doors below the name
    const door = foot - 116;
    if (door > 40) {
      const wide = (full - 40) / 2;
      const middle = -oh / 2 - foot + 26 + door / 2;
      for (const s of [-1, 1]) {
        fix(timber, framed(wide - 6, door - 2, 0, 17, 5, 1.6), place((s * wide) / 2, middle, face + 1.6));
        fix(timber, slab(wide - 52, door - 48, 4, { ease: 1.8, grain: "x" }), place((s * wide) / 2, middle, face + 0.8));
        fix(brass, new THREE.SphereGeometry(4.6, 14, 10), place(s * 14, middle + door * 0.18, face + 8));
      }
    }
  };
  const strip = keep(lightSource("#ffcf9a", 1.7));

  /* What lights the fronts of them is out in the room: brass cans hung from the
     ceiling. Two far enough off to reach the top row and the bottom alike, and
     one between them turned down at the bottom row, which is further away. They
     used to hang close in and be aimed at the foot, and the names along the top,
     which are what anybody reads first, were the darkest thing in the case. */
  const can = (pivot: THREE.Vector3, to: THREE.Vector3, roof: number, candela: number, angle: number, shadow: boolean) => {
    const aim = to.clone().sub(pivot).normalize();
    const turn = new THREE.Matrix4().compose(pivot, new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), aim), new THREE.Vector3(0.8, 0.8, 0.8));
    fix(plate, turned([[12.4, -14], [13, -18.4], [14.8, -18], [14.8, -16], [14, -14], [14, 15], [12, 21], [6, 24.6], [0, 25]], 28), turn);
    fix(strip, new THREE.CircleGeometry(12, 24).rotateX(Math.PI / 2), turn.clone().multiply(at(0, -13, 0)));
    fix(brass, rod(2, roof - pivot.y, 10), at(pivot.x, (pivot.y + roof) / 2, pivot.z));
    fix(brass, turned([[0, -4], [9, -3.6], [11, -1.4], [11, 0], [0, 0]], 24), at(pivot.x, roof, pivot.z));
    const lit = pivot.clone().addScaledVector(aim, 24);
    const lamp = shadow
      ? coneLamp({ colour: p.light, candela, at: lit, to, size: 13, angle, soft: 1, map: 2048 })
      : new THREE.SpotLight(new THREE.Color(p.light), candela, 0, angle, 1, 2);
    lamp.position.copy(lit);
    lamp.target.position.copy(to);
    scene.add(lamp, lamp.target);
  };
  /** a place in front of something on a wall, from its middle */
  const before = (face: Pick<Face, "fx" | "fz" | "rot">, x: number, y: number, z: number) => new THREE.Vector3(x, 0, z).applyMatrix4(at(face.fx, 0, face.fz, (face.rot * Math.PI) / 180)).setY(y);
  const washers = (unit: Unit) => {
    const { width: w } = unit;
    const wide = w > 480;
    // a narrow one can do with one can, and less of a run at it, which keeps that clear of the bowl over the aisle
    const [middle, off, high] = [up(unit.fy), MOUTH + (wide ? 560 : 440), RAFT.under - 42];
    for (const [i, k] of (wide ? [-0.27, 0.27] : [0]).entries()) can(before(unit, k * w, high, off), before(unit, k * w * 0.92, middle - 110, MOUTH), RAFT.under, wide ? 330_000 : 300_000, 0.95, i === 0);
    if (wide) can(before(unit, 0, high, off), before(unit, 0, middle - 500, MOUTH), RAFT.under, 125_000, 0.6, false);
  };
  for (const unit of world.units) {
    if (unit.furniture !== "shelf") continue;
    vitrine(unit);
    washers(unit);
  }
  // the noticeboard has brass round it too, and a small one of the same
  {
    const { fx, fy, fz, rot, width: w, height: h } = world.board;
    fix(plate, framed(w, h, 8, 5, 13, 2.6), at(fx, up(fy), fz, (rot * Math.PI) / 180).multiply(at(0, 0, 2)));
    can(before(world.board, 0, ROOF - 44, 195), before(world.board, 0, up(fy) - h * 0.46, 5), ROOF, 90_000, 0.62, false);
    // a drawing pin has a head on it. where they are printed is in boardTexture
    for (const [px, py] of [[120, 95], [520, 85]] as const)
      fix(brass, turned([[0, 3.6], [2.4, 3.2], [4.4, 1.6], [5.2, 0]], 20).rotateX(Math.PI / 2), at(fx, up(fy), fz, (rot * Math.PI) / 180).multiply(at((px / 640 - 0.5) * (w - 18), (0.5 - py / 470) * (h - 18), 5.3)));
  }

  /* ---------- the short films ----------
     A travelling case, the kind prints went round the country in: black fibre
     over ply, steel at every corner, a strap to do it up with. The lid is off
     it. The cans that came in it are on the end of the stage. */
  movable("crate", (_, { width: across, depth: along_ }) => {
    const unit = world.units.find((u) => u.furniture === "crate")!;
    under(across, along_, 52, 0.75);
    const from = at(0, G.floorY - unit.fy, 0);
    const place = (x: number, y: number, z: number, tip = 0, turn = 0) => from.clone().multiply(at(x, y, z, turn, tip));
    const { width: w, height: h } = unit;
    const deep = 104;
    // its floor is a false one: what is in it stands high enough for all that is said on it to be read over the front
    const raised = G.floorY - unit.fy - h / 2;
    const [wide, foot] = [w + 22, -h / 2 - raised];
    const tall = h - 34 + raised;
    const lip = raised + 21;
    const board = (bw: number, bh: number, bd: number, x: number, y: number, z: number) => fix(fibre, slab(bw, bh, bd, { ease: 2.2 }), place(x, y, z));
    board(wide, tall, 8, 0, foot + tall / 2, -deep / 2);
    board(wide, lip, 8, 0, foot + lip / 2, deep / 2);
    // the lid stands open behind, and what is in it is written on a card held off that by two steel arms
    board(wide - 20, h + 50 - 60, 7, 0, 55, -deep / 2 + 9);
    for (const s of [-1, 1]) {
      fix(zinc, slab(8, 3, 74, { ease: 0.8 }), place(s * (Math.min(w - 30, 300) / 2 - 12), h / 2 + 24, -9));
      fix(zinc, slab(13, h - 14, 2, { ease: 0.7 }), place(s * (wide / 2 - 17), 55, -deep / 2 + 13.4));
    }
    board(wide - 8, 9, deep - 6, 0, -h / 2 + 1, 0);
    // its sides come down from the back to the front in one slope
    const cheek = new THREE.Shape().moveTo(-deep / 2, 0).lineTo(deep / 2, 0).lineTo(deep / 2, lip).lineTo(-deep / 2 + 26, tall).lineTo(-deep / 2, tall).closePath();
    for (const s of [-1, 1]) fix(fibre, sawn(cheek, 8, 2).rotateY(-Math.PI / 2), place(s * (wide / 2 - 4), foot, 0));
    // angle steel along what gets knocked, and a rivet every hand's breadth
    const rivet = (x: number, y: number, z: number, turn = 0) => fix(zinc, new THREE.SphereGeometry(2.3, 10, 6).scale(1, 1, 0.5), place(x, y, z, 0, turn));
    const strap = (bw: number, bh: number, x: number, y: number, z: number) => fix(zinc, slab(bw, bh, 2, { ease: 0.7 }), place(x, y, z));
    const face = deep / 2 + 4.6;
    strap(wide + 2, 13, 0, foot + 7, face);
    strap(wide + 2, 11, 0, foot + lip - 5, face);
    for (const s of [-1, 1]) {
      strap(15, lip, s * (wide / 2 - 6.6), foot + lip / 2, face + 0.5);
      fix(zinc, slab(2, lip, 15, { ease: 0.7 }), place(s * (wide / 2 + 0.8), foot + lip / 2, deep / 2 - 3));
      fix(zinc, slab(2, tall, 13, { ease: 0.7 }), place(s * (wide / 2 + 0.8), foot + tall / 2, -deep / 2 + 3));
      fix(zinc, slab(2, 12, deep, { ease: 0.7 }), place(s * (wide / 2 + 0.6), foot + 6.5, 0));
      for (const y of [12, lip - 12]) rivet(s * (wide / 2 - 6.6), foot + y, face + 1.8);
    }
    const along = Math.max(2, Math.round(wide / 58));
    for (let i = 1; i < along; i++) for (const y of [7, lip - 5]) rivet((i / along - 0.5) * wide, foot + y, face + 1.2);
    // stencilled on, through card, a long time ago
    fix(stencil, print(112, 28, [0, 0, 512, 128], { w: 512, h: 128 }), place(-wide / 2 + 92, foot + lip / 2, deep / 2 + 4.3));
    // a leather strap over the front, and its buckle
    fix(hide, slab(17, lip + 1, 3, { ease: 1.2 }), place(wide / 2 - 62, foot + lip / 2 + 0.5, face + 1.4, 0));
    fix(plate, framed(18, 14, 3, 1, 3, 1), place(wide / 2 - 62, foot + lip * 0.6, face + 3.6));
  });

  /* ---------- the carpet ----------
     The same roses from wall to wall, but not the same carpet: walked pale and
     flat from the doors down the aisle, still dark under the seats and along
     the skirting where no foot goes, and darker again where anything stands. */
  {
    const shell_ = scene.children.filter((o): o is THREE.Mesh => (o as THREE.Mesh).geometry?.type === "PlaneGeometry");
    const bare = shell_.find((m) => m.rotation.x < -1)!;
    const [columns, lines] = [120, 132];
    const { x0, x1, z0, z1 } = { x0: -G.roomX, x1: G.roomX, z0: G.backZ, z1: G.frontZ };
    const laid = new THREE.PlaneGeometry(x1 - x0, z1 - z0, columns, lines);
    const position = laid.getAttribute("position");
    const uv = laid.getAttribute("uv") as THREE.BufferAttribute;
    const colour = new Float32Array(position.count * 3);
    const smooth = THREE.MathUtils.smoothstep;
    // the way people go: in at the doors, along the aisle to the programme, across to the screen, and into the back row
    const trail: readonly (readonly [number, number, number, number])[] = [
      [-560, 760, -330, 330], [-330, 330, -190, -300], [-190, -300, -430, -900], [-430, -900, -560, -1250],
      [-250, -500, 60, -960], [60, -960, 640, -1120], [-330, 330, 420, 260], [-560, -700, -860, -640], [420, 260, 820, 170],
    ];
    const from = (x: number, z: number) => {
      let near = Infinity;
      for (const [ax, az, bx, bz] of trail) {
        const t = THREE.MathUtils.clamp(((x - ax) * (bx - ax) + (z - az) * (bz - az)) / ((bx - ax) ** 2 + (bz - az) ** 2), 0, 1);
        near = Math.min(near, Math.hypot(x - ax - (bx - ax) * t, z - az - (bz - az) * t));
      }
      return near;
    };
    /** what is bolted to it, how far its shade spreads, and how dark it is underneath */
    const stands = world.things
      .filter((s) => s.built && s.key !== "board")
      .map((s) => {
        if (s.key.startsWith("row")) return { ...s, soft: 74, much: 0.62 };
        const shelf = world.units.some((u) => u.key === s.key);
        return { ...s, width: s.width + (shelf ? 90 : 0), depth: s.depth + (shelf ? 22 : 0), soft: 58, much: 0.74 };
      });
    const shade = (x: number, z: number) => {
      let left = 1;
      for (const s of stands) {
        const t = (s.rot * Math.PI) / 180;
        const [dx, dz] = [x - s.x, z - s.z];
        const [u, v] = [dx * Math.cos(t) - dz * Math.sin(t), dx * Math.sin(t) + dz * Math.cos(t)];
        const out = Math.hypot(Math.max(0, Math.abs(u) - s.width / 2), Math.max(0, Math.abs(v) - s.depth / 2));
        left *= 1 - s.much * (1 - Math.min(1, out / s.soft)) ** 1.7;
      }
      return left;
    };
    for (let i = 0; i < position.count; i++) {
      const [x, z] = [position.getX(i), (z0 + z1) / 2 - position.getY(i)];
      uv.setXY(i, (x - x0) / METRE, (z1 - z) / METRE);
      const trod = smooth(105 + 95 * wander(x * 0.011 + z * 0.007, 21) - from(x, z), 0, 130);
      const edge = Math.min(G.roomX - Math.abs(x), z - z0, z1 - z);
      const stain = 0.86 + 0.28 * wander(x * 0.006 + wander(z * 0.008, 22) * 2, 23) * wander(z * 0.005 + wander(x * 0.007, 24) * 2, 25) + 0.1 * wander(x * 0.031 + z * 0.027, 26);
      const k = stain * 0.92 * (0.7 + 0.3 * smooth(edge, 6, 120)) * shade(x, z);
      // what comes off on it is the grey of the street, so where it is worn it is paler and less brown
      colour.set([k * (1.62 + 1.2 * trod), k * (1.6 + 1.5 * trod), k * (1.56 + 1.75 * trod)], i * 3);
    }
    laid.setAttribute("color", new THREE.BufferAttribute(colour, 3));
    bare.geometry.dispose();
    bare.geometry = laid;
  }

  /* ---------- the seats ---------- */
  const PITCH = 110;
  const COUNT = 5;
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
      // no two from the same height up the tree
      [shell, veneered(veneer, w + 4, (seed * 0.381) % 1).translate(0, h / 2 - 8, -9).applyMatrix4(LEAN)],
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

  /** the ones left down, as if somebody has only just got up */
  const LEFT_DOWN = { "row-a": [1], "row-b": [2, 3], "row-c": [0] } as const;
  for (const [n, [letter, key]] of ([["a", "row-a"], ["b", "row-b"], ["c", "row-c"]] as const).entries()) {
    const { x, z, rot } = spot(key)!;
    const row = at(x, FLOOR, z, (rot * Math.PI) / 180);
    const put_ = (dx: number, dy: number, dz: number, turn = 0) => row.clone().multiply(at(dx, dy, dz, turn));
    for (let i = 0; i < COUNT; i++) {
      const across = (i - (COUNT - 1) / 2) * PITCH;
      const down = (LEFT_DOWN[key] as readonly number[]).includes(i);
      const seed = i * 7 + n * 100;
      // and one of them left the programme behind
      if (key === "row-b" && i === 3) fix(card, leaflet(3), put_(across, 0, 0).multiply(HINGE).multiply(at(0, 0, 0, 0, -0.05)).multiply(at(-9, 25, 40, 0.5)));
      for (const [material, piece] of [...back(seed), ...cushion(!down, seed + 3)]) {
        // and no two of the rest from the same stretch of cloth, or board
        const uv = piece.getAttribute("uv") as THREE.BufferAttribute;
        if (material !== shell) for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) + i * 0.31 + n * 0.17, uv.getY(k) + i * 0.23 + n * 0.11);
        fix(material, piece, put_(across, 0, 0));
      }
      const number = String(i + 1) as "1" | "2" | "3" | "4" | "5";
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
        if (put_(way, 0, 0).elements[12]! < x) {
          const low = put_(out + way * 6.5, 25, 6, (way * Math.PI) / 2);
          // a brass plate with a hooded slot in it, and behind the slot a lens nobody has cleaned lately. the hood is
          // painted, and slopes: bright metal laid flat was a white bar as far off as you could see it
          fix(plate, slab(38, 22, 2.4, { ease: 1 }), low.clone().multiply(at(0, 0, 1.4)));
          fix(glimmer, new THREE.PlaneGeometry(26, 7.5), low.clone().multiply(at(0, -2.6, 2.8)));
          fix(dark, slab(30, 1.8, 9, { ease: 0.8 }), low.clone().multiply(at(0, 1.4, 5.6, 0, 0.62)));
          for (const t of [-1, 1]) fix(dark, slab(1.8, 8.4, 5, { ease: 0.7 }), low.clone().multiply(at(t * 14.4, -2.4, 4.4)));
          for (const t of [-1, 1]) fix(brass, new THREE.SphereGeometry(1.3, 8, 6).scale(1, 1, 0.5), low.clone().multiply(at(t * 16.4, 7.6, 2.7)));
          const pool = new THREE.SpotLight(new THREE.Color("#ffbf80"), 11_000, 240, 1.25, 1, 2);
          pool.position.setFromMatrixPosition(low.clone().multiply(at(0, -2, 6)));
          pool.target.position.setFromMatrixPosition(low.clone().multiply(at(0, -24, 30)));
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

  /* ---------- the screen ----------
     Matte white cloth laced into a black border, on a low stage, in a mouth
     of velvet: folds to the boards either side of it, a gathered heading
     above, and shaded lamps along the edge of the stage to light the cloth
     from its feet. What is on it is thrown from the other end of the room. */
  {
    const { set } = world;
    const { width: w, height: h, foot } = set.picture;
    const wall = WALLS.back;
    const S = (x: number, y: number, out: number, tip = 0) => on(wall, set.x + x, y, out, tip);
    const half = set.length / 2;
    const middle = foot + h / 2;
    const STAGE = 38;
    // nothing behind it but painted board
    fix(dark, slab(half * 2 - 4, TALL - 8, 4), S(0, TALL / 2, 24));
    // the border: cloth so black it has no surface, so the picture has an edge and the wall has not
    fix(masking, framed(w, h, 46, 1.5, 7, 1.2), S(0, middle, HUNG + 2.6));
    const inner = w / 2 + 16;
    const [head, hem] = [TALL - 38, foot + h + 5];
    /* The drapes stop short of the walls either side. The one on the right used
       to hang through the rail and the panelling, and come out again below it. */
    const edge = half - 14;
    for (const [from, to, seed] of [[-edge, -inner, 3], [inner, edge, 12]] as const) {
      fix(curtainVelvet, hung(straight(from, to, 0), head - STAGE - 0.6, { pitch: 27, deep: 19, seed, breaks: true }), S(0, (head + STAGE + 0.6) / 2, HUNG + 32));
      fix(gloom, shadow(to - from - 6, 20, 15, 0.8), S((from + to) / 2, STAGE + 0.5, HUNG + 46));
    }
    /* The heading: one length of cloth from the wall, round the corner of a box
       and along to the other wall, and a fringe sewn all the way along its hem.
       The box is what the room's own cornice turns out round, and its underside
       is boarded over: you can stand here and look up into it. */
    const front = 124;
    const [left, right] = [-half + 3, G.roomX - set.x];
    const rail = cornered(left, right - 1, front, 13);
    const [cloth, fall] = [{ pitch: 25, deep: 9, seed: 5 }, head - hem + 6];
    const heading = S(0, head + 4 - fall / 2, 0);
    fix(curtainVelvet, hung(rail, fall, { ...cloth, cuts: [14, 6] }), heading);
    // seventeen of fringe, the last third of it below the cloth
    const trimmed = [1 - 11 / fall, 1 + 6 / fall] as const;
    const braided = hung(rail, fall, { ...cloth, cuts: [14, 2], proud: 1.3, only: trimmed });
    {
      const uv = braided.getAttribute("uv") as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * METRE) / 1.7 / 18, 1 - ((-uv.getY(i) * METRE) / fall - trimmed[0]) / (trimmed[1] - trimmed[0]));
      // gold thread, and too shallow to be dark in its folds
      fix(braid, shaded(braided, new Float32Array(uv.count).fill(1)), heading);
    }
    for (const [tall, d, y] of [[15, 34, TALL - 7.5], [13, 23, TALL - 21.5], [11, 13, TALL - 33.5]] as const)
      fix(timber, slab(right - left + d, tall, front + d, { ease: 3, grain: "x" }), S((right + left - d) / 2, y + 0.6, (front + d) / 2));
    fix(dark, slab(right - left - 10, 3, front - 12, { ease: 0.5 }), S((right + left) / 2, hem + 20, (front - 12) / 2));

    // the stage: boards along it, a rounded nosing, panels under that
    const deep = set.depth;
    for (let i = 0; i < 5; i++) fix(stick, slab(half * 2 - 2, 6, deep / 5 - 0.8, { ease: 0.9, grain: "x" }), S(0, STAGE - 3 - (i % 2) * 0.3, (i + 0.5) * (deep / 5) - 2));
    fix(timber, slab(half * 2 + 6, 8, 12, { ease: 3.8, grain: "x" }), S(0, STAGE - 3.4, deep - 2));
    fix(timber, slab(half * 2, STAGE - 8, 8, { grain: "x" }), S(0, (STAGE - 8) / 2, deep - 7));
    fix(timber, slab(half * 2 + 2, 9, 6, { ease: 2.4, grain: "x" }), S(0, 4.5, deep - 1));
    for (let i = 0; i < 8; i++) fix(timber, slab(108, 13, 4, { ease: 1.8, grain: "x" }), S((i - 3.5) * 133, 19.5, deep - 2.4));

    /* The cans the short films came in, on the end of the stage the case is
       nearest, between one footlight and the next: the top one put down in a
       hurry, and one stood on its edge against the rest. */
    const heapOf = -half + 107;
    // from the rim down and in, and up: a profile taken the other way about is turned inside out
    const can = (x: number, y: number, z: number, turn: number) => {
      const where = S(heapOf + x, STAGE + y, deep - 41 + z).multiply(at(0, 0, 0, turn));
      fix(tin, turned([[0, 0], [33.4, 0], [34.2, 0.6], [34.2, 4], [35, 4.4], [35, 7], [34.6, 8.8], [33, 9.6], [29.5, 9.6], [28, 8.4], [11, 8.4], [10, 9], [0, 9]], 52), where);
      fix(stub, print(25, 9.4, [0, 128, 256, 96], PAPER).rotateX(-Math.PI / 2), where.clone().multiply(at(2, 9.3, 18, 0.12)));
    };
    for (const [k, [x, z, turn]] of ([[0, 0, 0.3], [2, -1.5, 1.4], [-1.5, 1, 2.2], [1, 2, 0.8], [6, -4, 0.2]] as const).entries()) can(x, k * 10.3, z, turn);

    /* Footlights: a shell of amber glass behind each bulb, its back to the seats
       and glowing through. The fans on the walls are the same shell, in opal. */
    const amber = keep(lightSource("#ffae62", 0.62, { emissiveMap: opal.emissiveMap, color: "#6b4c28", roughness: 0.35, side: THREE.DoubleSide }));
    flat.add(amber);
    const scallop = fan.clone().scale(0.4, 0.42, 0.62);
    const lamps = 9;
    for (let i = 0; i < lamps; i++) {
      const x = (i / (lamps - 1) - 0.5) * (half * 2 - 90);
      fix(amber, scallop.clone(), S(x, STAGE - 2.4, deep - 31, -0.16));
      fix(tarnished, slab(30, 3, 15, { ease: 1.2 }), S(x, STAGE + 1.2, deep - 26));
      fix(strip, new THREE.SphereGeometry(2.4, 10, 8), S(x, STAGE + 5.4, deep - 33.5));
      fix(gloom, shadow(26, 9, 9, 0.6), S(x, STAGE + 0.5, deep - 26));
    }
    scallop.dispose();
    for (const s of [-1, 1]) {
      // from between the two shells in front of it, and wide enough to have no edge anybody could find
      const lamp = new THREE.SpotLight(new THREE.Color("#ffc58a"), 46_000, 900, 1.35, 1, 2);
      lamp.position.setFromMatrixPosition(S(s * 436, STAGE + 12, deep - 14));
      lamp.target.position.setFromMatrixPosition(S(s * 452, 170, HUNG + 30));
      scene.add(lamp, lamp.target);
    }
  }

  /* ---------- the projection room ----------
     A walnut box on the wall behind the seats with a window in it, and the
     projector behind the glass looking over their heads at the screen. */
  const throat = new THREE.Vector3();
  {
    const place = spot("projection")!;
    const { width, depth } = place;
    const box: Wall = { x: place.x, z: G.frontZ, turn: Math.PI };
    const front: Wall = { ...box, z: box.z - depth };
    const port = { w: 168, h: 112, y: 362 };
    const thick = 9;
    /* Two leaves of veneer, each opened out as wide as half the wall, and the
       window cut through where they meet: above it, below it and either side the
       figure runs on. */
    const boards = (w: number, h: number, along: number, y: number) =>
      fix(shell, veneered(slab(w, h, thick, { ease: 0.05, grain: "y" }), width / 2, y / ((width / 2) * LEAF) + 0.3, along + width / 4), on(front, along, y, -thick / 2));
    boards(width, port.y - port.h / 2, 0, (port.y - port.h / 2) / 2);
    boards(width, TALL - port.y - port.h / 2, 0, (TALL + port.y + port.h / 2) / 2);
    for (const s of [-1, 1]) {
      const beside = (width - port.w) / 2;
      boards(beside, port.h, (s * (port.w + beside)) / 2, port.y);
      fix(shell, veneered(slab(thick, TALL, depth - thick, { ease: 1, grain: "y" }), depth, 0.1), on(box, s * (width / 2 - thick / 2), TALL / 2, (depth - thick) / 2));
      const beside_ = new THREE.Vector3().setFromMatrixPosition(on(box, s * (width / 2), 0, depth / 2));
      const placed: Wall = { x: beside_.x, z: beside_.z, turn: box.turn + (s * Math.PI) / 2 };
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
    fix(stick, slab(width - 30, 7, depth - 22, { grain: "x" }), on(box, 0, sill, depth / 2 - 6));
    const projector = scans.model("projector", 1.7);
    if (projector) {
      projector.applyMatrix4(on(box, -6, sill + 3.5, 52));
      scene.add(projector);
    }
    // its lens, running: a disc of light the size of a coin, too bright to look at
    throat.setFromMatrixPosition(on(box, -6, port.y - 29, 80));
    fix(lens, new THREE.CircleGeometry(3.4, 24), on(box, -6, port.y - 29, 80));
    // cans of film, stacked as they came out of it
    for (const [k, turn] of [0, 0.4, -0.3].entries())
      fix(plate, turned([[0, 0], [23, 0], [24, 0.6], [24, 5.6], [23.4, 6.4], [21.5, 6.6], [21, 6], [6, 6], [5, 5.4], [0, 5.4]], 44), on(box, 56 + turn * 5, sill + 3.6 + k * 6.9, 60 + turn * 4));
    fix(lens, new THREE.SphereGeometry(4.5, 16, 12), on(box, -4, port.y + port.h / 2 + 10, 92));
    fix(brass, turned([[11, 0], [12, 0], [11, 4], [3, 17], [0, 18]], 24), on(box, -4, port.y + port.h / 2 + 10, 92));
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
    const { along } = DOOR;
    for (const s of [-1, 1]) {
      const middle = along + (s * width) / 4;
      fix(shell, veneered(slab(width / 2 - 2, height, 8, { ease: 1.6, grain: "y" }), width / 2 - 2, 0.55), on(wall, middle, height / 2, 5));
      // a round window, and the foyer still lit on the other side of it
      const eye = on(wall, middle, 318, 9);
      fix(brass, new THREE.TorusGeometry(31, 4, 10, 40), eye);
      const pane = new THREE.Mesh(new THREE.CircleGeometry(30, 40), glow);
      pane.applyMatrix4(on(wall, middle, 318, 10));
      scene.add(pane);
      fix(plate, slab(width / 2 - 26, 46, 1.8, { ease: 0.8 }), on(wall, middle, 30, 9.8));
      fix(plate, slab(19, 72, 1.8, { ease: 0.8 }), on(wall, middle - s * (width / 4 - 17), 214, 9.8));
      // the frame, stepped back twice
      fix(timber, slab(16, height, 22, { ease: 3 }), on(wall, along + s * (width / 2 + 8), height / 2, 11));
      fix(timber, slab(14, height + 16, 13, { ease: 3 }), on(wall, along + s * (width / 2 + 21), (height + 16) / 2, 6.5));
    }
    fix(timber, slab(width + 32, 16, 22, { ease: 3 }), on(wall, along, height + 8.5, 11.2));
    fix(timber, slab(width + 56, 14, 13, { ease: 3 }), on(wall, along, height + 23, 6.6));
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
    fix(brass, slab(112, 36, 16, { ease: 2.4 }), on(wall, along, height + 58, 8));
    const lit = new THREE.Mesh(new THREE.PlaneGeometry(105, 30), keep(lightSource("#ffffff", 1.1, { emissiveMap: keep(sign), roughness: 0.3 })));
    lit.applyMatrix4(on(wall, along, height + 58, 16.6));
    scene.add(lit);
  }

  /* ---------- what is showing ---------- */
  {
    // behind glass
    const paper = keep(new THREE.MeshPhysicalMaterial({ map: bills, roughness: 0.75, clearcoat: 0.45, clearcoatRoughness: 0.2 }));
    const sheet = { w: POSTER_PX.w * POSTER.count, h: POSTER_PX.h };
    const hang = (wall: Wall, along: number, which: number) => {
      const { w, h } = POSTER;
      if (taken(wall, along, w / 2 + 12)) return;
      const y = 336;
      fix(paper, print(w, h, [which * POSTER_PX.w, 0, POSTER_PX.w, POSTER_PX.h], sheet), on(wall, along, y, 6.5));
      fix(brass, framed(w, h, 6, 1, 9, 1.8), on(wall, along, y, 5));
    };
    // half way between two lamps, whose shells are a good deal wider than what holds them up
    hang(WALLS.front, 1, 1);
    hang(WALLS.front, 169, 2);
    hang(WALLS.front, 884, 0);
    hang(WALLS.right, -745 - midZ, 3);
    hang(WALLS.left, midZ - 270, 4);
  }

  /* ---------- somewhere to wait ---------- */
  movable("bench", (_, { width, depth }) => {
    under(width - 30, depth - 24, 40, 0.6);
    const seat = pad(width - 4, 24, depth - 4, 10, [40, 5, 14], (q) => {
      const [u, v] = [q.x / (width / 2), q.z / (depth / 2)];
      if (q.y > 0) q.y += 5 * (1 - u ** 8) * (1 - v ** 4);
      return brushed(q.x, q.z, 61);
    });
    fix(seatVelvet, seat, at(0, 74, 0));
    fix(card, leaflet(0), at(76, 92, 4, 0.35));
    fix(card, leaflet(4), at(54, 93.6, -3, -0.2));
    fix(stick, slab(width - 14, 10, depth - 14, { ease: 2.4 }), at(0, 57, 0));
    for (const s of [-1, 1]) for (const t of [-1, 1]) fix(stick, rod(5.6, 54, 16), at(s * (width / 2 - 22), 27, t * (depth / 2 - 20)));
  });

  /* ---------- something green, in the two corners you do not walk through ---------- */
  // a leaf is one sheet with two sides to it. with only the top of it drawn, half of every one that hung over was missing
  const leafy = new Map<THREE.Material, THREE.Material>();
  for (const [key, turn, size] of [["palm-door", 0.7, 1.7], ["palm-side", 4.4, 1.45]] as const)
    movable(key, (into) => {
      const palm = scans.model("plant", size);
      if (!palm) return;
      palm.traverse((object) => {
        const mesh = object as THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
        if (!mesh.isMesh) return;
        const both = leafy.get(mesh.material) ?? keep(mesh.material.clone());
        both.side = THREE.DoubleSide;
        leafy.set(mesh.material, both);
        mesh.material = both;
      });
      under(44, 44, 46, 0.72);
      palm.applyMatrix4(at(0, 0, 0, turn));
      into.add(palm);
    });
  // the chest is the capsule, which every building has: only the dark under it is this one's
  movable("capsule", (_, { width, depth }) => under(width - 40, depth - 30, 52, 0.72));

  /* ---------- what gets dropped ----------
     Half a ticket by the rope, one kicked under the bench, one nobody will
     find until the seats are taken out. */
  {
    for (const [x, z, turn] of [[132, -268, 0.5], [-110, 640, -0.9], [214, -700, 2], [-30, -1080, 2.7]] as const) {
      const ticket = new THREE.PlaneGeometry(9.5, 4.8, 6, 1).rotateX(-Math.PI / 2);
      const position = ticket.getAttribute("position");
      const uv = ticket.getAttribute("uv") as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - (128 / PAPER.h) * (1 - uv.getY(i)));
      for (let i = 0; i < position.count; i++) position.setY(i, 0.5 + 0.9 * (position.getX(i) / 4.7) ** 2);
      ticket.computeVertexNormals();
      fix(stub, ticket, at(x, FLOOR, z, turn));
    }
  }

  /* ---------- a rope, in case there is ever a queue ---------- */
  movable("rope", (_, { width }) => {
    const posts = [-1, 0, 1].map((k) => k * (width / 2 - 22));
    for (const px of posts) {
      under(20, 20, 26, 0.6, px);
      fix(brass, turned([[0, 0], [21, 0], [22, 2], [19, 6], [8, 10], [4, 14], [0, 15]], 30), at(px, 0, 0));
      fix(brass, rod(3.6, 156, 18), at(px, 90, 0));
      fix(brass, turned([[0, 0], [6, 0], [6.6, 3], [4.6, 6], [7.4, 11], [7.6, 15], [5, 20], [0, 22]], 20), at(px, 162, 0));
    }
    for (let i = 0; i < posts.length - 1; i++) {
      const [a, b] = [posts[i]! + 11, posts[i + 1]! - 11];
      const hung = new THREE.CatmullRomCurve3(
        Array.from({ length: 13 }, (_, k) => {
          const t = k / 12;
          return new THREE.Vector3(a + (b - a) * t, 152 - 46 * (1 - (2 * t - 1) ** 2), 0);
        }),
      );
      const rope = new THREE.TubeGeometry(hung, 48, 5, 14);
      const uv = rope.getAttribute("uv") as THREE.BufferAttribute;
      for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * 1.2, uv.getY(k) * 0.17);
      fix(seatVelvet, rope, new THREE.Matrix4());
      for (const [t, s] of [[0, 1], [1, -1]] as const) {
        // a turned ferrule, closed at its end, drawn on over the rope; and a snap hook from that to a ring on the post
        const point = hung.getPointAt(t);
        const run = hung.getTangentAt(t).multiplyScalar(s);
        const along = new THREE.Matrix4().compose(point.addScaledVector(run, -5), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), run), new THREE.Vector3(1, 1, 1));
        fix(brass, turned([[0, 0], [2.4, 0.4], [3.4, 2.4], [5.8, 4.4], [6.1, 7], [6.1, 17], [6.5, 18], [6.5, 20], [5.4, 20.6]], 24), along);
        fix(brass, new THREE.TorusGeometry(3, 0.85, 8, 20).scale(1, 1.4, 1), along.clone().multiply(at(0, -3.4, 0, 0.6)));
        fix(brass, new THREE.TorusGeometry(3.2, 0.8, 8, 20).rotateX(Math.PI / 2), at(point.x - s * 4.4, point.y + 3.6, 0));
      }
    }
  });

  for (const lit of [lens, glimmer, opal, plates]) flat.add(lit);
  join(scene);
  fan.dispose();
  return { beam: throat };
}
