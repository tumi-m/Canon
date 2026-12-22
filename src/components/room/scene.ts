import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { FullScreenQuad, Pass } from "three/examples/jsm/postprocessing/Pass.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { isDraft } from "@/lib/drafts";
import type { Entry } from "@/lib/schema";
import { draw as spineOf } from "@/lib/spine";
import { channelsFrom, MISSING, posterForEntry, thumbnailForEntry } from "@/lib/youtube";
import { G, GAP, hash, lensFor, SET, type Accepts, type Unit, type World } from "./world";
import type { Palette, Venue } from "./venues";
import {
  boardTexture,
  signTexture,
  cardTexture,
  pictureTexture,
  printCover,
  type Printed,
  disposeTextures,
  plaqueTexture,
  rugTexture,
  screenTexture,
  stillTexture,
  wallpaperTexture,
} from "./textures";
import { buildHome, type HomeParts } from "./home";
import { lightSource, passesLight, type FrameSource } from "./trace";
import { FITOUTS } from "./fitout";
import { mirrors, satin } from "./vault";
import { axminster, coveLight } from "./cinema";
import { AIR, buildAir, type Air } from "./atmosphere";
import type { Quality } from "./pace";
import { bareLamp, coneLamp, createRoomLight, EXPAND, flatBounce, type RoomLight } from "./light";
import { finished, newBatch, put, rod, sheet, slab, turned } from "./joinery";
import { METRE, NO_SCANS, type Scans } from "./scans";

/**
 * The room, on the GPU.
 *
 * `world.ts` still owns the model — where the shelves are, what is on them,
 * what you can walk into. This turns that description into meshes and lights.
 *
 * The move off CSS 3D deletes a whole class of bug rather than working around
 * it. A real depth buffer means paint order is no longer a coin toss, so
 * nothing has to be nudged "proud" of anything. A real frustum means props
 * behind you cost nothing and cannot smear across the view, so the culling
 * pass and its hysteresis are gone. A real camera has a near plane you choose,
 * so pressing your nose to a wall is just a close-up.
 */

/** World units are large (eye height ≈ 290); keep the camera's range to suit. */
const NEAR = 4;
const FAR = 9000;

/**
 * world.ts measures +y **downward** — floor at +290, ceiling at −300, eye at 0
 * — because that is how a CSS transform reads. three.js measures +y upward.
 * Every vertical coordinate crosses that boundary through here, so the room is
 * not built upside down and the reticle is not aimed at a mirror of it.
 */
const up = (worldY: number) => -worldY;

export type Hit = {
  readonly kind: "sleeve" | "capsule" | "tv" | "sign";
  readonly key: string;
  readonly entry: number | null;
  readonly label: string;
  /** the shelf this sits on — or the set, or the capsule — for the "where you are" badge */
  readonly shelf: string | null;
  /** a sign: what a piece added from it is filed as */
  readonly accepts?: Accepts;
};

/** The set is off, or on a channel — with its artwork once that arrives. */
export type Screen =
  | { readonly on: false }
  | {
      readonly on: true;
      readonly channel: string;
      readonly title: string;
      readonly image: HTMLImageElement | null;
    };

export type Stage = {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  /** everything the reticle can land on */
  readonly targets: THREE.Object3D[];
  /** the air: dust, the beam, embers, steam — drawn over the frame, and never traced */
  readonly air: THREE.Object3D;
  /**
   * Goes up whenever something changes that a still of the room would have
   * to be taken again for: a case sliding off its shelf, the set changing
   * channel, a cover arriving. Ambient motion — dust, flicker — does not count.
   */
  readonly version: number;
  readonly quality: Quality;
  setQuality(quality: Quality): void;
  /** the light that has bounced: measured per building by scripts/room-light.mjs */
  readonly light: RoomLight;
  /** compile what the first frame needs, so the first frame does not wait for it */
  warm(): Promise<void>;
  /** draw a frame — from the rasteriser, or from `source` (the darkroom) if given */
  render(dt: number, source?: FrameSource): void;
  /** what the set in the room is showing: nothing, or a channel */
  setScreen(state: Screen): void;
  /** lift whatever the reticle is on, and drop whatever it left */
  highlight(object: THREE.Object3D | null): void;
  /**
   * Ask something of the room with every case where it lives. A held case
   * slides out from under the ray that is holding it: seen from the side, the
   * ray then passed behind it, let it go, and caught it again as it slid home.
   */
  atRest<T>(ask: () => T): T;
  resize(width: number, height: number, dpr: number): void;
  /**
   * Advance everything that moves on its own: dust in the lamplight, the
   * pendants, the capsule's glow, the set's flicker, and a case easing off
   * or back onto its shelf. `t` and `dt` are in seconds.
   */
  tick(t: number, dt: number): void;
  dispose(): void;
};

function meta(object: THREE.Object3D): Hit | undefined {
  return object.userData["hit"] as Hit | undefined;
}

export function hitOf(object: THREE.Object3D | null): Hit | null {
  let node: THREE.Object3D | null = object;
  while (node) {
    const found = meta(node);
    if (found) return found;
    node = node.parent;
  }
  return null;
}

/**
 * A case, a sign, a framed board: a slab, and a printed front laid on it as a
 * mesh of its own.
 *
 * Two meshes rather than one with two materials, because the path tracer
 * files materials by mesh: everything after a mesh with more than one
 * material was traced in somebody else's, and a sign's lettering came out
 * across the ceiling.
 */
function fronted(
  width: number,
  height: number,
  depth: number,
  sides: THREE.Material,
  front: THREE.Material,
  /** how much of the slab shows round the print */
  border = 1.5,
): { box: THREE.Mesh; face: THREE.Mesh } {
  const box = put(slab(width, height, depth, { ease: 1.4 }), sides);
  const face = put(new THREE.PlaneGeometry(width - border * 2, height - border * 2), front, 0, 0, depth / 2 + 0.25);
  face.castShadow = false;
  box.add(face);
  return { box, face };
}

/** Printed stock gives back rather less light than its colour on a screen: a lit cream is cream and not a lamp. */
const STOCK = new THREE.Color().setScalar(0.72);
/** How much of a surface's own shine is left to add to a print. */
const PRINT = 0.25;

/** a colour as the page writes it, painted on every corner of a shape */
function dyed(geometry: THREE.BufferGeometry, colour: string): THREE.BufferGeometry {
  const { r, g, b } = new THREE.Color(colour);
  const count = geometry.getAttribute("position").count;
  geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(Array.from({ length: count * 3 }, (_, i) => [r, g, b][i % 3]!)), 3));
  return geometry;
}

/**
 * A case with its band on. The band is a strip of paper with the case inside
 * it: it stands a little proud of the front, laps over both sides, and has an
 * edge that catches the light. Both fronts are cut from the one print.
 */
function banded(width: number, height: number, depth: number, { dyes, band }: Printed, sides: THREE.Material, front: THREE.Material): THREE.Mesh {
  const PAPER = 0.9;
  // the paper goes to the very edge: a hem of cloth round it is a red outline from across the room
  const [w, h] = [width - 0.3, height - 0.3];
  const from = h / 2 - band.from * h;
  const to = h / 2 - band.to * h;
  const box = put(
    mergeGeometries([
      dyed(slab(width, height, depth, { ease: 1.4 }), dyes.edge),
      dyed(slab(width + PAPER * 2, from - to, depth + PAPER * 2, { ease: 0.4 }).translate(0, (from + to) / 2, 0), dyes.band),
    ]),
    sides,
  );
  const strip = new THREE.PlaneGeometry(width + PAPER, from - to - 0.5);
  const uv = strip.getAttribute("uv");
  for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) > 0.5 ? 1 - band.from : 1 - band.to);
  const face = put(
    mergeGeometries([
      new THREE.PlaneGeometry(w, h).translate(0, 0, depth / 2 + 0.2),
      strip.translate(0, (from + to) / 2, depth / 2 + PAPER + 0.2),
    ]),
    front,
  );
  face.castShadow = false;
  box.add(face);
  return box;
}

/** How deep the carcass is. A crate is a shallow box you flip through. */
const depthOf = (unit: Unit) => (unit.furniture === "crate" ? 74 : unit.furniture === "table" ? 24 : 150);

/** How far the cupboard under a bookcase stands out from it. */
const PLINTH = 16;

type Joinery = { timber: THREE.Material; back: THREE.Material; crate: THREE.Material; metal: THREE.Material };

/**
 * A bookcase, built the way one is: cheeks, a back, a shelf under every row, a
 * cornice, and a cupboard beneath it down to the floor. It used to stop where
 * its shelves did, and hung on the wall with nothing holding it.
 */
function buildUnit(unit: Unit, { timber, back, crate, metal }: Joinery): THREE.Group {
  const group = new THREE.Group();
  // the pile on the coffee table lies on the table itself: there is no carcass
  if (unit.furniture === "table") return group;
  const depth = depthOf(unit);
  const { width: w, height: h } = unit;
  const pieces: THREE.BufferGeometry[] = [];
  const cut = (pw: number, ph: number, pd: number, x: number, y: number, z: number, ease = 2) =>
    void pieces.push(slab(pw, ph, pd, { ease }).translate(x, y, z));

  if (unit.furniture === "crate") {
    // slats, with a gap between each, nailed to a post in every corner
    const slats = Math.max(3, Math.round(h / 62));
    const tall = h / slats - 7;
    for (let i = 0; i < slats; i++) {
      const y = -h / 2 + (i + 0.5) * (h / slats);
      for (const s of [-1, 1]) cut(9, tall, depth, s * (w / 2 + 3), y, 0, 1.5);
      cut(w, tall, 8, 0, y, -depth / 2, 1.5);
    }
    for (const s of [-1, 1]) for (const d of [-1, 1]) cut(12, h, 12, s * (w / 2 - 5), 0, d * (depth / 2 - 8), 1.5);
    cut(w, 9, depth, 0, -h / 2 + 4, 0, 1.5);
    cut(w + 14, 28, 9, 0, -h / 2 + 14, depth / 2, 1.5); // the lip that keeps the front row in
    group.add(put(mergeGeometries(pieces), crate));
    for (const g of pieces) g.dispose();
    return group;
  }

  const t = 16;
  for (const s of [-1, 1]) cut(t, h + t, depth, (s * w) / 2, 0, 0);
  cut(w, t, depth, 0, h / 2, 0);
  cut(w, t, depth, 0, -h / 2, 0);
  for (let r = 1; r < unit.rows; r++) cut(w - t, 12, depth - 8, 0, -h / 2 + (h / unit.rows) * r, 2);
  // the cornice: two steps out
  cut(w + t + 14, 9, depth + 12, 0, h / 2 + 12, 5, 3);
  cut(w + t + 30, 12, depth + 24, 0, h / 2 + 22, 10, 4);

  // the cupboard: how far it is from the shelves' foot to the floor
  const drop = G.floorY - unit.fy - h / 2;
  if (drop > 40) {
    const front = depth / 2 + PLINTH;
    const top = -h / 2 - 8;
    const foot = -h / 2 - drop;
    const tall = top - foot;
    cut(w + t + 26, 13, depth + PLINTH + 14, 0, top - 4, PLINTH / 2 + 4, 4);
    cut(w + t + 6, tall - 10, depth + PLINTH - 8, 0, foot + (tall - 10) / 2, PLINTH / 2 - 4);
    cut(w + t + 12, 22, 8, 0, foot + 11, front - 2);
    const doors = Math.max(2, Math.round(w / 165));
    const wide = (w + t) / doors;
    const lid = tall - 118; // the name board has the strip above the doors
    if (lid > 46) {
      for (let i = 0; i < doors; i++) {
        const x = -(w + t) / 2 + wide * (i + 0.5);
        const y = foot + 26 + lid / 2;
        for (const s of [-1, 1]) {
          cut(17, lid, 8, x + s * (wide / 2 - 11), y, front - 2);
          cut(wide - 6, 17, 8, x, y + s * (lid / 2 - 8.5), front - 2.2);
        }
        const knob = put(new THREE.SphereGeometry(5.5, 16, 12), metal, x + (i % 2 ? -1 : 1) * (wide / 2 - 11), y + lid * 0.12, front + 7);
        group.add(knob);
      }
    }
  }
  group.add(put(mergeGeometries(pieces), timber));
  for (const g of pieces) g.dispose();
  // one against a side wall is let into it: its back is in front of the panelling, not buried behind it
  group.add(put(sheet(w, h), back, 0, 0, unit.rot ? -10 : -depth / 2 + 4));
  return group;
}

/**
 * The first pass of every frame: the room, rasterised, or the darkroom's
 * print over it.
 *
 * The room is drawn once into a multisampled target of its own and copied
 * out, rather than into the composer's buffers. A multisampled buffer is
 * resolved and its samples thrown away after every draw into it, so a pass
 * that draws twice into one — a copy then a blend — gets back nothing from
 * the first draw on a GPU that takes the hint. The room's depth comes out of
 * the same draw, for the air to test itself against.
 */
class FramePass extends Pass {
  source: FrameSource | null = null;
  readonly room: THREE.WebGLRenderTarget;
  private readonly mix = new FullScreenQuad(
    new THREE.ShaderMaterial({
      uniforms: { raster: { value: null }, print: { value: null }, cover: { value: 0 } },
      depthTest: false,
      depthWrite: false,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D raster;
        uniform sampler2D print;
        uniform float cover;
        varying vec2 vUv;
        ${EXPAND}
        void main() {
          vec3 room = expand(texture2D(raster, vUv).rgb);
          vec3 traced = cover > 0.0 ? texture2D(print, vUv).rgb : room;
          gl_FragColor = vec4(mix(room, traced, cover), 1.0);
        }
      `,
    }),
  );
  constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.Camera,
    private readonly light: RoomLight,
  ) {
    super();
    this.needsSwap = false;
    this.room = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    this.room.depthTexture = new THREE.DepthTexture(1, 1);
  }
  override setSize(width: number, height: number) {
    this.room.setSize(width, height);
  }
  override render(renderer: THREE.WebGLRenderer, _write: THREE.WebGLRenderTarget, read: THREE.WebGLRenderTarget) {
    const cover = this.source?.cover ?? 0;
    const uniforms = (this.mix.material as THREE.ShaderMaterial).uniforms;
    /* Under a print that covers the frame the raster frame is not drawn at
       all. Its depth stays good: nothing moves while a still develops. */
    if (cover < 1) {
      renderer.setRenderTarget(this.room);
      renderer.clear();
      this.light.film(true);
      renderer.render(this.scene, this.camera);
      this.light.film(false);
    }
    uniforms["raster"]!.value = this.room.texture;
    uniforms["print"]!.value = cover > 0 ? (this.source?.print(renderer, this.room) ?? null) : null;
    uniforms["cover"]!.value = uniforms["print"]!.value ? cover : 0;
    renderer.setRenderTarget(read);
    this.mix.render(renderer);
  }
  override dispose() {
    this.room.depthTexture?.dispose();
    this.room.dispose();
    this.mix.material.dispose();
    this.mix.dispose();
  }
}

/** The air, over whatever frame came first, tested against the room's depth by hand. */
class AirPass extends Pass {
  constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.Camera,
  ) {
    super();
    this.needsSwap = false;
  }
  override render(renderer: THREE.WebGLRenderer, _write: THREE.WebGLRenderTarget, read: THREE.WebGLRenderTarget) {
    const background = this.scene.background;
    const clear = renderer.autoClear;
    this.camera.layers.set(AIR);
    this.scene.background = null;
    renderer.autoClear = false;
    renderer.setRenderTarget(read);
    renderer.render(this.scene, this.camera);
    renderer.autoClear = clear;
    this.scene.background = background;
    this.camera.layers.set(0);
  }
}

/** Everything asked of the card so far has been done, or it is not going to be. */
async function drawn(gl: WebGL2RenderingContext) {
  const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!fence) return;
  gl.flush();
  const from = performance.now();
  while (performance.now() - from < 60_000) {
    // TIMEOUT_EXPIRED is the only answer that means not yet
    if (gl.clientWaitSync(fence, 0, 0) !== gl.TIMEOUT_EXPIRED) break;
    await new Promise((later) => setTimeout(later, 40));
  }
  gl.deleteSync(fence);
}

/** The set's own light, in candela at this room's scale. */
const GLOW = 420_000;

/** What each building is cut from: photographed, and stained to the palette. */
function fabricOf(venue: Venue, scans: Scans, keep: <T extends { dispose(): void }>(thing: T) => T) {
  const p: Palette = venue.palette;
  type Make = Parameters<typeof finished>;
  const cut = (name: Make[1], colour: string, rest: Omit<Make[2], "colour"> = {}) => keep(finished(scans, name, { colour, ...rest }));
  /** the same stuff out of the light: the back of a bookcase */
  const dim = (colour: string, by: number) => `#${new THREE.Color(colour).multiplyScalar(by).getHexString()}`;
  switch (venue.id) {
    case "library":
      return {
        floor: cut("flagstones", p.floor, { relief: 1.2, rough: 0.8 }),
        wall: cut("masonry", p.wall, { relief: 1.2, rough: 1.5 }),
        ceiling: cut("plaster", p.ceiling),
        timber: cut("walnut", p.timber, { rough: 0.6 }),
        back: cut("walnut", dim(p.timber, 0.5), { rough: 0.7 }),
        crate: cut("worn-timber", "#8a6a48", { relief: 1.2 }),
      };
    case "vault": {
      const steel = satin(keep);
      return {
        floor: mirrors(cut("power-floated", p.floor, { relief: 0.35, rough: 0.52, extra: { ior: 1.75 } }), { floor: true }),
        wall: cut("board-marked", p.wall, { relief: 2 }),
        ceiling: cut("poured-wall", p.ceiling, { relief: 1.4 }),
        timber: steel(p.timber),
        back: steel(dim(p.timber, 0.45), { rough: 0.6 }),
        crate: cut("worn-timber", "#a08058", { relief: 1.2 }),
      };
    }
    case "seedbank": {
      const gone = keep(passesLight(new THREE.MeshStandardMaterial({ visible: false, transparent: true, opacity: 0 })));
      // where the rock is frosted and where the floor is dirty is in the vertex colours seedbank.ts gives them
      return {
        floor: cut("frosted-floor", p.floor, { rough: 0.7, extra: { vertexColors: true } }),
        wall: cut("shotcrete", p.wall, { relief: 0.95, extra: { vertexColors: true } }),
        ceiling: cut("shotcrete", p.ceiling, { relief: 0.95, extra: { vertexColors: true } }),
        // nothing: its shelves, its strongbox and the board's frame are steel, and seedbank.ts stands them where these would be
        timber: gone,
        back: gone,
        // a slatted crate somebody brought from home
        crate: cut("worn-timber", "#9a8266", { relief: 1.2 }),
      };
    }
    case "cinema":
      return {
        floor: cut("carpet", p.floor, { pattern: keep(axminster(p)), relief: 1.4, extra: { specularIntensity: 0.3 } }),
        // cloth has next to no gloss: any more and oxblood goes pink by a lamp
        wall: cut("jacquard", p.wall, { relief: 1.4, rough: 1.3, extra: { specularIntensity: 0.12 } }),
        ceiling: cut("plaster", p.ceiling, { extra: coveLight(p, keep) }),
        timber: cut("mahogany", p.timber, { rough: 1.35, relief: 0.6, extra: { specularIntensity: 0.55 } }),
        back: cut("mahogany", dim(p.timber, 0.5), { rough: 2 }),
        crate: cut("mahogany", p.timber, { rough: 2 }),
      };
    default: {
      const paper = wallpaperTexture(p.wall);
      paper.repeat.setScalar(1 / 1.7);
      return {
        floor: cut("boards", p.floor, { rough: 0.72 }),
        wall: cut("plaster", p.wall, { pattern: paper, relief: 0.8 }),
        ceiling: cut("plaster", p.ceiling),
        timber: cut("mahogany", p.timber, { rough: 1.25 }),
        back: cut("mahogany", dim(p.timber, 0.5), { rough: 1.6 }),
        crate: cut("worn-timber", "#8a6a48", { relief: 1.2 }),
      };
    }
  }
}

/** Ease a value toward a target at a rate that does not depend on frame rate. */
const approach = (from: number, to: number, rate: number, dt: number) =>
  to + (from - to) * Math.exp(-rate * dt);

export function buildStage(
  canvas: HTMLCanvasElement,
  world: World,
  venue: Venue,
  entries: readonly Entry[],
  /** prefers-reduced-motion: nothing moves unless you move it */
  still = false,
  /** the scanned furniture and photographed surfaces, if they have arrived */
  scans: Scans = NO_SCANS,
  /** the light measured in this building, or null to make do with an even one */
  bounce: ArrayLike<number> | null = null,
  /** a phone or a software rasteriser: smaller pictures on everything */
  plain = false,
): Stage {
  const p = venue.palette;
  // covers get picked up and read; pictures get walked up to
  const fine = plain ? 1 : 1.6;
  newBatch();

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  /* Nothing that casts a shadow here ever moves — the shelves are furniture,
     the lamps hang still. A bare lamp's shadow is a cube map, six extra
     renders of the whole scene every frame to redraw shadows identical to the
     last ones. They are drawn once, on the first frame, and kept. */
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  // AgX, printed: see light.ts
  renderer.toneMapping = THREE.CustomToneMapping;
  renderer.toneMappingExposure = venue.exposure;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);

  const camera = new THREE.PerspectiveCamera(lensFor(16 / 9), 16 / 9, NEAR, FAR);

  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    disposables.push(thing);
    return thing;
  };
  const light = keep(createRoomLight(renderer, bounce ?? flatBounce(new THREE.Color(p.light), new THREE.Color(p.floor), p.ambient * 5)));

  /* ---------- what the building is made of ---------- */
  const { floor: floorMat, wall: wallMat, ceiling: ceilMat, timber: timberMat, back: backMat, crate: crateMat } = fabricOf(venue, scans, keep);
  const metal = keep(new THREE.MeshStandardMaterial({ color: venue.id === "cinema" ? "#c2a669" : world.home ? "#c1924c" : "#8d9298", roughness: 0.3, metalness: 1 }));
  const black = keep(new THREE.MeshStandardMaterial({ color: "#101112", roughness: 0.42 }));

  /* ---------- the shell ---------- */
  const deep = G.frontZ - G.backZ;
  const midZ = (G.frontZ + G.backZ) / 2;
  const floor = put(sheet(G.roomX * 2, deep), floorMat, 0, up(G.floorY), midZ);
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);

  // a furnished room lays its own rugs where its furniture is
  if (venue.rug && !world.home) {
    const pattern = keep(rugTexture(p.rugA, "#1f1a1c", 1.34, 9));
    pattern.repeat.set(METRE / 1340, METRE / 1000);
    pattern.offset.set(0.5, 0.5);
    const rugMat = keep(finished(scans, "carpet", { colour: p.rugA, pattern, relief: 1.4 }));
    scene.add(put(slab(1340, 5, 1000, { ease: 2, grain: "z", at: [0, 0, 0] }), rugMat, 0, up(G.floorY) + 2.5, -260));
  }

  const ceiling = put(sheet(G.roomX * 2, deep), ceilMat, 0, up(G.ceilY), midZ);
  ceiling.rotation.x = Math.PI / 2;
  scene.add(ceiling);

  const wallH = G.floorY - G.ceilY;
  const wallY = up((G.floorY + G.ceilY) / 2);
  // `from` is where along the wall a piece of it starts, so the paper meets its neighbour's
  const addWall = (w: number, x: number, z: number, ry: number, h = wallH, y = wallY, from = 0) => {
    const wall = put(sheet(w, h, [from, y - h / 2]), wallMat, x, y, z);
    wall.rotation.y = ry;
    // walls cast shadows, so light from outside comes in only where the window is
    scene.add(wall);
  };
  addWall(deep, -G.roomX, midZ, Math.PI / 2);
  addWall(deep, G.roomX, midZ, -Math.PI / 2);
  if (world.home) {
    // the back wall, built round the window: left of it, right of it, above, below
    const w = world.home.window;
    const x0 = w.x - w.width / 2;
    const x1 = w.x + w.width / 2;
    const top = w.y - w.height / 2; // +y down: the window's top edge
    const bottom = w.y + w.height / 2;
    addWall(x0 + G.roomX, (-G.roomX + x0) / 2, G.backZ, 0, wallH, wallY, -G.roomX);
    addWall(G.roomX - x1, (x1 + G.roomX) / 2, G.backZ, 0, wallH, wallY, x1);
    addWall(w.width, w.x, G.backZ, 0, top - G.ceilY, up((G.ceilY + top) / 2), x0);
    addWall(w.width, w.x, G.backZ, 0, G.floorY - bottom, up((bottom + G.floorY) / 2), x0);
  } else {
    addWall(G.roomX * 2, 0, G.backZ, 0);
  }
  addWall(G.roomX * 2, 0, G.frontZ, Math.PI);

  /* ---------- the light fittings ----------
     One light per lamp position whatever the building, with the fitting the
     building would actually have: an enamel shade on a cord, an iron ring of
     candle bulbs, a fluorescent tube, a panel in the ceiling, a lamp on the
     wall. There is no light in the room that does not come from one of them,
     the fire, the window or the set: what fills the shadows is what bounced. */
  const pendants: { group: THREE.Group; phase: number }[] = [];
  // bright enough to bloom: a bulb is the brightest thing in the room
  const bulbMat = keep(lightSource(p.light, 10));
  const ironMat = keep(new THREE.MeshStandardMaterial({ color: "#1b1816", roughness: 0.55, metalness: 0.9 }));
  const enamel = keep(
    new THREE.MeshPhysicalMaterial({ color: "#16302a", roughness: 0.4, clearcoat: 1, clearcoatRoughness: 0.12, side: THREE.DoubleSide }),
  );
  // the inside of a shade is white, and lit from a hand's breadth away
  const inside = keep(
    new THREE.MeshStandardMaterial({ color: "#efe6d4", emissive: new THREE.Color(p.light), emissiveIntensity: 0.9, roughness: 0.5, side: THREE.DoubleSide }),
  );
  inside.userData["source"] = true;
  const roof = up(G.ceilY);
  const floorAt = (x: number, z: number) => new THREE.Vector3(x, up(G.floorY), z);

  for (const lamp of venue.furnished ? world.lamps : []) {
    const drop = Math.abs(lamp.y - G.ceilY);
    const phase = (hash(lamp.key) % 628) / 100;

    if (venue.fixture === "pendant" || venue.fixture === "chandelier") {
      /* It hangs from a pivot at the ceiling rose, so it can sway the way a
         hanging fitting does in a draught. Only the fitting moves: the light
         stays put, because its shadows are drawn once and a light that
         wandered away from them would give the game away. */
      const fitting = new THREE.Group();
      fitting.position.set(lamp.x, roof, lamp.z);
      scene.add(fitting);
      pendants.push({ group: fitting, phase });
      // the rose is screwed to the ceiling; it is what hangs from it that sways
      scene.add(put(turned([[0, -12], [7, -11], [19, -5], [20, 0], [0, 0]], 28), ironMat, lamp.x, roof, lamp.z));

      if (venue.fixture === "pendant") {
        const hang = -drop - 34;
        const profile = [[92, 0], [88, 7], [62, 34], [30, 52], [17, 62], [15, 78], [0, 80]] as const;
        const shade = put(turned(profile, 48), enamel, 0, hang, 0);
        const lining = put(turned(profile.slice(0, 5).map(([r, y]) => [r - 1.4, y - 0.8] as const), 48), inside, 0, hang, 0);
        lining.castShadow = false;
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(17, 24, 16), bulbMat);
        bulb.position.set(0, hang + 17, 0);
        const cord = put(rod(1.8, drop - 46, 8), ironMat, 0, -(drop - 46) / 2, 0);
        fitting.add(shade, lining, bulb, cord);
        // the lamp by the sofa is right under this one, and drew a dark disc round it on the ceiling as wide as a table
        for (const part of [shade, bulb, cord]) part.castShadow = false;
        const at = new THREE.Vector3(lamp.x, roof + hang + 14, lamp.z);
        const down = coneLamp({ colour: p.light, candela: 760_000, at, to: floorAt(lamp.x, lamp.z), size: 20, angle: 1.4, soft: 0.6, map: 2048 });
        scene.add(down, down.target);
      } else {
        // an iron hoop on four chains, a candle bulb at each of eight points
        const hang = drop + 62;
        const radius = 124;
        for (const [r, y, thick] of [[radius, 0, 5], [radius, 13, 2.4], [30, 0, 3]] as const) {
          const hoop = put(new THREE.TorusGeometry(r, thick, 10, 56), ironMat, 0, -hang + y, 0);
          hoop.rotation.x = Math.PI / 2;
          fitting.add(hoop);
        }
        const candle = turned([[0, 0], [5.5, 0], [5.5, 30], [0, 31]], 14);
        const wax = keep(new THREE.MeshPhysicalMaterial({ color: "#efe3c6", roughness: 0.5, clearcoat: 0.3 }));
        const flame = turned([[0, 0], [3.6, 5], [4.6, 11], [2.4, 20], [0, 28]], 14);
        const dish = turned([[0, 0], [10, 1], [14, 5], [13, 6], [0, 3]], 20);
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2;
          const x = Math.cos(a) * radius;
          const z = Math.sin(a) * radius;
          const lit = new THREE.Mesh(flame, bulbMat);
          lit.position.set(x, -hang + 38, z);
          fitting.add(put(dish, ironMat, x, -hang + 4, z), put(candle, wax, x, -hang + 7, z), lit);
          if (i % 2 === 0) {
            // spokes to the middle, and a chain from the rose to every other candle.
            // oriented in the fitting's own space: lookAt would read a world
            // matrix nobody has worked out yet
            const spoke = put(rod(2.2, radius - 30, 8), ironMat, Math.cos(a) * (radius + 30) * 0.5, -hang, Math.sin(a) * (radius + 30) * 0.5);
            spoke.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(Math.cos(a), 0, Math.sin(a)));
            const run = new THREE.Vector3(x, -hang + 13, z);
            const chain = put(rod(1.8, run.length(), 8), ironMat);
            chain.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), run.clone().normalize());
            chain.position.copy(run.multiplyScalar(0.5));
            fitting.add(spoke, chain);
          }
        }
        const at = new THREE.Vector3(lamp.x, roof - hang + 50, lamp.z);
        // candles have no shade: they light the ceiling over them and the walls to the top
        for (const part of fitting.children) part.castShadow = false;
        scene.add(bareLamp({ colour: p.light, candela: 420_000, at, size: 62 }));
      }
    }
  }

  /* ---------- the home around the shelves, where there is one ---------- */
  const homeParts: HomeParts | null = world.home ? buildHome(scene, world, p, scans, timberMat, keep, still) : null;
  /* The buildings nobody lives in are each fitted out by a file of their own,
     lamps and all: see fitout.ts. */
  const fitted = FITOUTS[venue.id]?.({ scene, world, palette: p, scans, keep, still, timber: timberMat, metal, bulb: bulbMat, enamel, inside }) ?? null;

  /* ---------- shelves and sleeves ---------- */
  const targets: THREE.Object3D[] = [];
  /** cases and framed pictures → the artwork we would like on each, once it arrives */
  const pending: { material: THREE.MeshStandardMaterial; entry: Entry; paint(image?: HTMLImageElement): THREE.Texture }[] = [];
  // a case's five sides are the cloth it is bound in, whichever that is
  const binding = keep(finished(scans, "linen", { colour: "#ffffff", rough: 1.1, extra: { vertexColors: true } }));

  /* A cover is printed cloth: the picture is the page's, the weave under it is
     the binding's, at the size a weave is. */
  const linen = scans.surface("linen")?.relief ?? null;
  const weaves = new Map<string, THREE.Texture>();
  const weaveAt = (w: number, h: number) => {
    if (!linen) return null;
    const key = `${Math.round(w)}x${Math.round(h)}`;
    const cut = weaves.get(key) ?? keep(linen.clone());
    cut.repeat.set(w / (0.3 * METRE), h / (0.3 * METRE));
    weaves.set(key, cut);
    return cut;
  };

  for (const unit of world.units) {
    const group = buildUnit(unit, { timber: timberMat, back: backMat, crate: crateMat, metal });
    group.position.set(unit.fx, up(unit.fy), unit.fz);
    group.rotation.y = (unit.rot * Math.PI) / 180;
    group.rotation.x = up(unit.tilt * Math.PI) / 180;
    scene.add(group);

    /* The shelf's name board, and the place to add to it. A bookcase's is on
       the cupboard under it — there is no headroom above one — and a crate's
       stands up out of it, like a card pushed in among the records. */
    const crate = unit.furniture === "crate";
    const signW = Math.min(unit.width - 30, crate ? 300 : 480);
    const signFace = keep(new THREE.MeshPhysicalMaterial({ map: keep(signTexture(unit.label)), color: STOCK, specularIntensity: PRINT, roughness: 0.5, clearcoat: 1, clearcoatRoughness: 0.15 }));
    const { box: sign } = fronted(signW, signW * (150 / 1024), 7, metal, signFace, 0.8);
    const signDepth = depthOf(unit) / 2;
    sign.position.set(0, crate ? unit.height / 2 + 24 : -unit.height / 2 - 56, crate ? signDepth - 6 : signDepth + PLINTH - 4);
    sign.userData["hit"] = {
      kind: "sign",
      key: `sign-${unit.key}`,
      entry: null,
      label: `add to ${unit.label}`,
      shelf: unit.label,
      accepts: unit.accepts,
    } satisfies Hit;
    group.add(sign);
    targets.push(sign);

    const slot = unit.slot;
    /* A case all but fills its slot and its gap, less the width of a line of
       dark between it and the next. What you can aim at fills them both: the
       reticle is a real ray, and a real ray goes between two things that do
       not meet. Height keeps a few units back for the shelf board. */
    // a case on the coffee table is its own size, not the size of a grid slot
    const size = unit.furniture === "table" ? { w: 80, h: 104 } : { w: slot.w + GAP - 3.4, h: slot.h - 10 };
    for (const sleeve of unit.sleeves) {
      const entry = entries[sleeve.entry];
      if (!entry) continue;
      const print = printCover(spineOf(entry), {
        high: (100 * size.h) / size.w,
        photo: !!thumbnailForEntry(entry),
        draft: isDraft(entry),
        fine,
      });
      const cover = keep(
        // an ink's colour is what it looks like with its own faint shine on it, so most of the shine is in the map already:
        // given all of it again, red is salmon and black is grey
        new THREE.MeshPhysicalMaterial({ map: print.paint(), color: STOCK, specularIntensity: PRINT, roughness: 0.62, normalMap: weaveAt(size.w, size.h), normalScale: new THREE.Vector2(0.35, 0.35) }),
      );
      const mesh = banded(size.w, size.h, 22, print, binding, cover);
      // local offsets inside the unit, from the same numbers world.ts reports
      /* Stood in its carcass, not in front of it: a case is 22 deep, so its
         front proudmost face sits just inside the mouth of whatever holds it.
         A fixed 74 was a shelf's number, and left the crate's records hanging
         in the air half a case clear of the box. */
      const stand = depthOf(unit) / 2 - 22;
      if (unit.furniture === "table") {
        /* The played-to-death pile is a pile, not a grid: each case dropped on
           the last, a little askew, the top one the one you went back to. */
        const i = unit.sleeves.indexOf(sleeve);
        const turn = ((hash(sleeve.key) % 31) - 15) * (Math.PI / 180);
        mesh.position.set(Math.sin(i * 2.1) * 10, Math.cos(i * 1.7) * 8, 11 + i * 22.5);
        mesh.rotation.z = turn;
        mesh.userData["lift"] = 16;
      } else {
        // put back by hand: none of them is quite in line, or quite square
        const [a, b, c] = [hash(`${sleeve.key} in`), hash(`${sleeve.key} turn`), hash(`${sleeve.key} lean`)].map((n) => (n % 101) / 50 - 1) as [number, number, number];
        mesh.position.set(sleeve.left + slot.w / 2 - unit.width / 2, up(sleeve.y - unit.fy), stand + a * 3);
        mesh.rotation.set(-0.006 + c * 0.01, b * 0.018, c * 0.0035);
        // in a crate they lean back against the ones behind, and the crate itself stands square on the floor
        if (crate) {
          mesh.position.z -= 6;
          mesh.rotation.x -= 0.1;
        }
        const reach = new THREE.Mesh(new THREE.PlaneGeometry(slot.w + GAP, slot.h), cover);
        reach.visible = false;
        mesh.add(reach);
      }
      mesh.userData["hit"] = {
        kind: "sleeve",
        key: sleeve.key,
        entry: sleeve.entry,
        label: entry.work.title,
        shelf: unit.label,
      } satisfies Hit;
      mesh.userData["rest"] = mesh.position.z;
      group.add(mesh);
      targets.push(mesh);
      pending.push({ material: cover, entry, paint: print.paint });
    }
  }

  /* ---------- the set ----------
     A flat panel on two feet, on a long low cabinet, at the height you would
     sit and watch it. */
  const channelCount = channelsFrom(entries).length;
  const standby = keep(
    screenTexture(
      channelCount
        ? [
            { text: "the set", size: 64, colour: "#7fa892", font: "spine" },
            { text: `${channelCount} channels of ${entries.length ? "this canon" : "nothing"}`, size: 24, colour: "#56705f", gap: 14 },
            { text: "press T to watch", size: 24, colour: "#9fd4b8", gap: 26 },
          ]
        : [
            { text: "no signal", size: 64, colour: "#56705f", font: "spine" },
            { text: "nothing on this canon plays on a screen", size: 24, colour: "#3e5246", gap: 14 },
          ],
      false,
    ),
  );
  // the picture is light, not paint — behind glass that gives a little of the room back
  const screenMat = keep(lightSource("#ffffff", 1.15, { emissiveMap: standby, roughness: 0.12 }));
  // lit by tubes, it shows you tubes, as much as a set lets anything show
  if (venue.fixture === "strip") mirrors(screenMat, { dull: 0.4 });
  const { set } = world;
  const tv = new THREE.Group();
  tv.add(put(slab(SET.width + 14, SET.height + 14, 13, { ease: 3 }), black));
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(SET.width, SET.height), screenMat);
  screen.position.z = 6.8;
  tv.add(screen);
  for (const s of [-1, 1]) {
    tv.add(put(slab(9, SET.foot + 4, 9, { ease: 2 }), black, s * SET.width * 0.36, -SET.height / 2 - SET.foot / 2 - 5, 0));
    tv.add(put(slab(9, 4, 78, { ease: 1.6 }), black, s * SET.width * 0.36, -SET.height / 2 - SET.foot + 1, 0));
  }
  // the standby light: the one sign a switched-off set is plugged in
  const led = new THREE.Mesh(new THREE.SphereGeometry(1.8, 10, 8), keep(lightSource("#ff3b2a", 6)));
  led.position.set(SET.width / 2 - 16, -SET.height / 2 - 3, 7);
  tv.add(led);
  const TV_Y = up(G.floorY) + SET.sideboard + SET.foot + SET.height / 2;
  /** out from the wall the set stands against */
  const facing = new THREE.Vector3(0, 0, 1).applyAxisAngle(new THREE.Vector3(0, 1, 0), (set.rot * Math.PI) / 180);
  tv.position.set(set.x, TV_Y, set.z).addScaledVector(facing, 8);
  tv.rotation.y = (set.rot * Math.PI) / 180;
  tv.userData["hit"] = {
    kind: "tv", key: "__tv", entry: null, label: "the television", shelf: world.screen.label,
  } satisfies Hit;
  scene.add(tv);
  targets.push(tv);

  // and what it stands on
  const cabinet =
    scans.model("cabinet", [1.45, SET.sideboard / (0.68 * METRE), 1.6]) ??
    new THREE.Group().add(put(slab(set.length, SET.sideboard - 24, set.depth - 14, { ease: 3 }), timberMat, 0, SET.sideboard / 2 + 12, 0));
  cabinet.position.set(set.x, up(G.floorY), set.z).addScaledVector(facing, -6);
  cabinet.rotation.y = (set.rot * Math.PI) / 180;
  scene.add(cabinet);

  // the screen is its own light source, the way a television actually is
  const glow = new THREE.PointLight(new THREE.Color("#9fd4ff"), 0, 3000, 2);
  glow.position.set(set.x, TV_Y, set.z).addScaledVector(facing, 150);
  scene.add(glow);

  /* ---------- the air ---------- */
  tv.updateMatrixWorld(true);
  const air: Air = buildAir({
    world,
    // a vault has clean air
    light: new THREE.Color(p.light).multiplyScalar(venue.fixture === "strip" ? 0.3 : 1),
    camera,
    anchors: homeParts?.anchors ?? null,
    screen: {
      // a hair in front of the glass
      position: screen.localToWorld(new THREE.Vector3(0, 0, 0.6)),
      quaternion: screen.getWorldQuaternion(new THREE.Quaternion()),
      width: SET.width,
      height: SET.height,
    },
    still,
  });
  if (homeParts) air.group.add(homeParts.glass);
  scene.add(air.group);
  disposables.push(air);

  /* ---------- the noticeboard ---------- */
  const { board } = world;
  const boardGroup = new THREE.Group();
  boardGroup.position.set(board.fx, up(board.fy), board.fz);
  boardGroup.rotation.y = (board.rot * Math.PI) / 180;
  const boardFace = keep(new THREE.MeshStandardMaterial({ map: keep(boardTexture()), roughness: 0.92 }));
  const { box: panel } = fronted(board.width, board.height, 10, timberMat, boardFace, 9);
  for (const s of [-1, 1]) {
    panel.add(put(slab(13, board.height + 6, 9, { ease: 2.4 }), timberMat, s * (board.width / 2 - 3.5), 0, 5));
    panel.add(put(slab(board.width - 6, 13, 9, { ease: 2.4 }), timberMat, 0, s * (board.height / 2 - 3.5), 4.8));
  }
  panel.userData["hit"] = {
    kind: "sign",
    key: "__board",
    entry: null,
    label: board.label,
    shelf: board.label,
    accepts: { weight: 3, highlighted: false },
  } satisfies Hit;
  boardGroup.add(panel);
  scene.add(boardGroup);
  targets.push(panel);

  /* ---------- the capsule ----------
     A chest with iron bands standing on the floor, or in the bare buildings a
     steel strongbox, and a label on it with a seal. It used to be a pale slab
     hanging in the air, and nobody would have guessed it was anything. */
  const { capsule: place } = world;
  const capsule = new THREE.Group();
  const chest = scans.model("chest", 1.9);
  /** it breathes, faintly: the one thing in the room that is waiting */
  const breathing: THREE.MeshStandardMaterial[] = [];
  chest?.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    const own = keep((mesh.material as THREE.MeshStandardMaterial).clone());
    own.emissive.set(p.light);
    own.emissiveMap = own.map;
    // said here and not only as it breathes: with motion turned down it never did, and shone like a lantern
    own.emissiveIntensity = 0.05;
    mesh.material = own;
    breathing.push(own);
  });
  if (chest) capsule.add(chest);
  else {
    capsule.add(put(slab(place.width, place.height - 8, 176, { ease: 6 }), timberMat, 0, place.height / 2 + 4, 0));
    for (const x of [-0.3, 0.3]) capsule.add(put(slab(22, place.height, 182, { ease: 4 }), metal, x * place.width, place.height / 2 + 4, 0));
  }
  // a card propped against its front, and the wax that says nobody has opened it
  const label = put(new THREE.PlaneGeometry(118, 74), keep(new THREE.MeshStandardMaterial({ map: keep(plaqueTexture()), roughness: 0.8, side: THREE.DoubleSide })), 78, 38, 106);
  label.rotation.x = -0.2;
  const wax = put(
    turned([[0, 0], [15, 0], [16.5, 2.4], [14, 4.6], [11, 3.6], [0, 3.2]], 26),
    keep(new THREE.MeshPhysicalMaterial({ color: "#2c5644", roughness: 0.35, clearcoat: 0.8, clearcoatRoughness: 0.25 })),
    114, 16, 111,
  );
  wax.rotation.x = Math.PI / 2 - 0.2;
  wax.scale.set(1, 1, 0.94);
  capsule.add(label, wax);
  capsule.position.set(place.fx, up(G.floorY), place.fz);
  capsule.rotation.y = (place.rot * Math.PI) / 180;
  capsule.userData["hit"] = {
    kind: "capsule",
    key: "__capsule",
    entry: null,
    label: "the capsule",
    shelf: place.label,
  } satisfies Hit;
  scene.add(capsule);
  targets.push(capsule);

  /* ---------- the memory palace: pieces in places of their own ----------
     The pieces that changed you most, framed: one over the mantel, two
     standing on it, each with its why written on a card beside it. */
  const moulding = keep(finished(scans, "walnut", { colour: "#3c281c", rough: 0.6 }));
  const mount = keep(new THREE.MeshStandardMaterial({ color: "#ece4d2", roughness: 0.95 }));
  for (const locus of world.loci) {
    const entry = entries[locus.entry];
    if (!entry) continue;
    const { width: w, height: h } = locus;
    const group = new THREE.Group();
    group.position.set(locus.x, up(locus.y), locus.z);
    group.rotation.y = (locus.rot * Math.PI) / 180;
    // standing frames lean back a little against the breast, the way they do
    const hung = locus.mount === "wall";
    if (!hung) group.rotation.x = -0.1;
    // the opening of the gilt frame is 0.387 by 0.493 of a metre, a little off its middle, and it hangs on its side
    const gilt = hung ? scans.model("gilt-frame", [h / (0.387 * METRE), w / (0.493 * METRE), 2]) : null;
    if (gilt) {
      gilt.rotation.z = Math.PI / 2;
      gilt.position.set(-0.0095 * METRE * gilt.scale.y / METRE, 0.0055 * gilt.scale.x, -4);
      group.add(gilt);
    } else {
      const thick = hung ? 20 : 9;
      const mat = hung ? 0 : 9;
      group.add(put(slab(w + thick, h + thick, 5, { ease: 1 }), mount, 0, 0, 0));
      for (const s of [-1, 1]) {
        group.add(put(slab(thick, h + thick * 2 + mat * 2, 12, { ease: 2.4 }), moulding, s * (w / 2 + thick / 2 + mat - 1), 0, 2));
        group.add(put(slab(w + thick * 2 + mat * 2, thick, 12, { ease: 2.4 }), moulding, 0, s * (h / 2 + thick / 2 + mat - 1), 1.9));
      }
      if (mat) group.add(put(new THREE.PlaneGeometry(w + mat * 2, h + mat * 2), mount, 0, 0, 3.2));
    }
    const paint = (image?: HTMLImageElement) => pictureTexture(spineOf(entry), { aspect: w / h, image, fine });
    // behind glass
    const picture = keep(new THREE.MeshPhysicalMaterial({ map: paint(), color: STOCK, specularIntensity: PRINT, roughness: 0.7, clearcoat: 0.7, clearcoatRoughness: 0.04 }));
    const face = put(new THREE.PlaneGeometry(w, h), picture, 0, 0, hung ? 6 : 3.8);
    face.castShadow = false;
    face.userData["hit"] = {
      kind: "sleeve",
      key: `locus-${locus.key}`,
      entry: locus.entry,
      label: entry.work.title,
      shelf: locus.place,
    } satisfies Hit;
    /* no resting place, so looking at it lifts nothing: a print that slid out
       of its frame like a case off a shelf hung in the air in front of its own card */
    group.add(face);
    targets.push(face);
    pending.push({ material: picture, entry, paint });

    // the why, in ink, on a card: tucked in the corner of a hung frame,
    // propped in front of a standing one
    const cardW = hung ? 112 : 58;
    const card = put(
      new THREE.PlaneGeometry(cardW, cardW * 0.625),
      keep(new THREE.MeshStandardMaterial({ map: keep(cardTexture(entry.why)), roughness: 0.85, side: THREE.DoubleSide })),
    );
    if (hung) {
      card.position.set(w / 2 - cardW * 0.2, -h / 2 + 4, 30);
      card.rotation.set(-0.06, 0, -0.08);
    } else {
      card.position.set(w * 0.36, -h / 2 - 1, 15);
      card.rotation.set(-0.12, 0.1, -0.05);
    }
    group.add(card);
    scene.add(group);
  }

  /* Everything is built: put it all in the room's light, and photograph the
     room for its own reflections. */
  light.light(scene);
  let photographed = false;

  let version = 0;
  let quality: Quality = 0;

  /* ---------- artwork, once it loads ---------- */
  /* Artwork arrives whenever the network gets round to it — sometimes after
     this room has been torn down for a different building. A late arrival
     then painted a texture onto a disposed material and leaked it. */
  let disposed = false;
  const loading: HTMLImageElement[] = [];
  let awaited = 0;
  /** ask for a picture, and say whether it turned up */
  const fetched = (src: string) =>
    new Promise<HTMLImageElement | null>((done) => {
      const image = new Image();
      loading.push(image);
      image.crossOrigin = "anonymous";
      image.onload = () => done(image.naturalWidth > MISSING ? image : null);
      image.onerror = () => done(null);
      image.src = src;
    });
  for (const { material, entry, paint } of pending) {
    const show = (image: HTMLImageElement) => {
      if (disposed) return;
      material.map?.dispose();
      material.map = paint(image);
      version++;
    };
    const src = thumbnailForEntry(entry);
    if (!src) continue;
    awaited++;
    // a thumbnail that never arrives simply leaves the drawn cover in place
    void fetched(src).then(async (image) => {
      if (image) show(image);
      // the last of them: what a varnished shelf reflects has changed colour
      if (--awaited === 0 && quality > 0) photographed = false;
      // then the one worth standing in front of, where there is one
      const poster = image && !plain && !disposed ? posterForEntry(entry) : null;
      const large = poster && (await fetched(poster));
      if (large) show(large);
    });
  }

  let lifted: THREE.Object3D | null = null;
  /** cases still easing off or back onto their shelf */
  const moving = new Set<THREE.Object3D>();
  let screenOn = false;

  /** where a case wants to be: out and a touch larger if held, home if not */
  const settle = (object: THREE.Object3D, dt: number) => {
    const rest = object.userData["rest"] as number;
    const held = object === lifted;
    // a case slides out of a bookcase; one on a pile only lifts a little off it
    const z = held ? rest + ((object.userData["lift"] as number | undefined) ?? 46) : rest;
    const k = held ? 1.06 : 1;
    if (still) {
      object.position.z = z;
      object.scale.setScalar(k);
      return true;
    }
    object.position.z = approach(object.position.z, z, 14, dt);
    object.scale.setScalar(approach(object.scale.x, k, 14, dt));
    return Math.abs(object.position.z - z) < 0.2 && Math.abs(object.scale.x - k) < 0.001;
  };

  /* ---------- the picture: what happens after the scene is drawn ----------
     Every machine goes this way; a slow one leaves the extras out. Everything
     up to the last pass is linear and unclamped, so a bulb can be many times
     brighter than white and spill over its edges the way it does in a lens,
     and tone mapping happens once, at the very end. */
  let size = { width: 1, height: 1, ratio: 1 };
  type Chain = {
    composer: EffectComposer;
    frame: FramePass;
    ao: GTAOPass;
    bloom: UnrealBloomPass;
    output: OutputPass;
  };
  let chain: Chain | null = null;
  const chainFor = (): Chain => {
    if (chain) return chain;
    const { width, height, ratio } = size;
    const w = Math.max(1, Math.round(width * ratio));
    const h = Math.max(1, Math.round(height * ratio));
    // the frame pass multisamples the room; everything after it works on plain, unclamped buffers
    const target = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType });
    const composer = new EffectComposer(renderer, target);
    const frame = new FramePass(scene, camera, light);
    const ao = new GTAOPass(scene, camera, w, h);
    /* In this world's units — a room two thousand across, a case a hundred
       and fifty tall. The defaults are for a scene a few units wide and
       would occlude nothing but the pores of the wood. */
    ao.updateGtaoMaterial({ radius: 46, distanceExponent: 1.5, thickness: 30, scale: 1, samples: 12 });
    // only what is brighter than anything a lamp can light blooms: the lamps themselves
    const bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.32, 0.7, 2.2);
    const output = new OutputPass();
    // the air goes after the occlusion, which would shade the beam, and before the bloom, which lights the embers
    for (const pass of [frame, ao, new AirPass(scene, camera), bloom, output]) composer.addPass(pass);
    composer.setPixelRatio(ratio);
    composer.setSize(width, height);
    chain = { composer, frame, ao, bloom, output };
    return chain;
  };

  const draw = (dt: number, source?: FrameSource) => {
    if (!photographed) {
      photographed = true;
      light.photograph(scene);
    }
    const c = chainFor();
    const room = c.frame.room;
    air.setDepth(room.depthTexture!, room.width, room.height);
    c.frame.source = source ?? null;
    /* A traced frame has real occlusion in it. The screen-space guess
       fades out under it as it comes up, rather than darkening every
       corner twice. */
    const cover = source?.cover ?? 0;
    c.ao.enabled = quality >= 2 && cover < 1;
    c.ao.blendIntensity = 0.75 * (1 - cover);
    c.bloom.enabled = quality >= 1 || !!source;
    c.composer.render(dt);
  };

  return {
    scene,
    camera,
    renderer,
    targets,
    air: air.group,
    get version() {
      return version;
    },
    get quality() {
      return quality;
    },
    light,
    setQuality(next) {
      quality = next;
      light.setTaps([16, 24, 32][next]!);
    },
    async warm() {
      // compiled for the buffer they will be drawn into: a program for one is not a program for the other
      renderer.setRenderTarget(chainFor().frame.room);
      // asked for and waited for by hand: three's own waiting goes on after the room has gone, and throws
      const waiting = [...renderer.compile(scene, camera)];
      renderer.setRenderTarget(null);
      const compiling = (material: THREE.Material) => {
        const { currentProgram } = renderer.properties.get(material) as { currentProgram?: { isReady(): boolean } };
        return !!currentProgram && !currentProgram.isReady();
      };
      for (const late = performance.now() + 12_000; !disposed && performance.now() < late && waiting.some(compiling); )
        await new Promise((next) => setTimeout(next, 10));
      if (disposed) return;
      /* And drawn once, where nobody can see. A card puts off half the work of
         a shader until it is first used: the curtain went up on a picture that
         took ten more seconds to arrive. */
      draw(0);
      await drawn(renderer.getContext() as WebGL2RenderingContext);
    },
    render: draw,
    setScreen(state) {
      version++;
      if (screenMat.emissiveMap !== standby) screenMat.emissiveMap?.dispose();
      if (!state.on) {
        screenOn = false;
        screenMat.emissiveMap = standby;
        glow.intensity = 0;
        air.setScreen(false);
      } else {
        screenOn = true;
        // the artwork if it arrived; otherwise the channel, set in type — a
        // deleted video or a blocked cdn should not leave a switched-on set dark
        screenMat.emissiveMap = state.image
          ? stillTexture(state.image)
          : screenTexture(
              [
                { text: state.channel, size: 30, colour: "#6fe8a9" },
                { text: state.title, size: 56, colour: "#d8f3e4", gap: 18, font: "spine" },
              ],
              true,
            );
        screenMat.emissiveMap.colorSpace = THREE.SRGBColorSpace;
        glow.intensity = GLOW;
        air.setScreen(true);
      }
      screenMat.needsUpdate = true;
    },
    highlight(object) {
      // the ray lands on a case's front or its sides; it is the case that comes off the shelf
      let owner = object;
      while (owner && typeof owner.userData["rest"] !== "number") owner = owner.parent;
      if (lifted === owner) return;
      if (lifted) moving.add(lifted);
      lifted = owner;
      if (lifted) moving.add(lifted);
      version++;
    },
    atRest(ask) {
      const out = [...(lifted ? [lifted] : []), ...moving].filter((object, i, all) => all.indexOf(object) === i);
      const where = out.map((object) => ({ object, z: object.position.z, scale: object.scale.x }));
      for (const { object } of where) {
        object.position.z = object.userData["rest"] as number;
        object.scale.setScalar(1);
        object.updateWorldMatrix(false, true);
      }
      const answer = ask();
      for (const { object, z, scale } of where) {
        object.position.z = z;
        object.scale.setScalar(scale);
        object.updateWorldMatrix(false, true);
      }
      return answer;
    },
    tick(t, dt) {
      homeParts?.tick(t, dt);
      fitted?.tick?.(t, dt);
      air.tick(t, dt);
      if (moving.size) version++;
      for (const object of moving) if (settle(object, dt)) moving.delete(object);
      if (still) return;

      for (const { group, phase } of pendants) {
        group.rotation.z = Math.sin(t * 0.55 + phase) * 0.035;
        group.rotation.x = Math.cos(t * 0.41 + phase * 1.3) * 0.028;
      }

      const breath = 0.02 + 0.06 * (0.5 + 0.5 * Math.sin(t * 1.1));
      for (const m of breathing) m.emissiveIntensity = breath;

      // a picture changing on a screen changes the light it throws
      if (screenOn) {
        const shimmer = Math.sin(t * 7.3) * 0.5 + Math.sin(t * 13.1 + 1.7) * 0.3 + Math.sin(t * 2.1) * 0.2;
        glow.intensity = GLOW * (0.86 + 0.14 * shimmer);
      }
    },
    resize(width, height, dpr) {
      size = { width, height, ratio: dpr };
      camera.aspect = width / height;
      camera.fov = lensFor(camera.aspect);
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(dpr);
      renderer.setSize(width, height, false);
      if (chain) {
        chain.composer.setPixelRatio(dpr);
        chain.composer.setSize(width, height);
      }
    },
    dispose() {
      disposed = true;
      if (screenMat.emissiveMap !== standby) screenMat.emissiveMap?.dispose();
      for (const image of loading) image.onload = null;
      for (const thing of disposables) thing.dispose();
      for (const { material } of pending) material.map?.dispose();
      scene.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        // a lamp's shadow map goes with the lamp, and with nothing else: it is the largest thing in here
        if ((object as THREE.Light).isLight) (object as THREE.Light).dispose();
      });
      disposeTextures();
      if (chain) {
        chain.frame.dispose();
        chain.ao.dispose();
        chain.bloom.dispose();
        chain.output.dispose();
        chain.composer.dispose();
      }
      /* The next building draws on this same canvas, with a renderer that
         believes nothing has been touched. Whatever this one left switched on
         — blending, after the air — would still be on when the next one drew
         its shadow maps, and every shadow came out as no shadow. */
      renderer.resetState();
      renderer.dispose();
    },
  };
}
