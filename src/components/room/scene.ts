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
import { G, GAP, hash, HUNG, isTakenUp, lensFor, lying, LYING, PILED, reach, SET, signOf, type Accepts, type Unit, type World } from "./world";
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
  slideTexture,
  stillTexture,
  wallpaperTexture,
} from "./textures";
import { buildHome, dressDen, layBoards, type HomeParts } from "./home";
import { lightSource, passesLight, type FrameSource } from "./trace";
import { FITOUTS } from "./fitout";
import { mirrors, satin } from "./vault";
import { axminster, coveLight } from "./cinema";
import { AIR, buildAir, type Air } from "./atmosphere";
import type { Quality } from "./pace";
import { coneLamp, createRoomLight, EXPAND, EYE, flatBounce, type RoomLight } from "./light";
import { finished, newBatch, PAINTED, put, rod, sheet, slab, turned, weld } from "./joinery";
import { METRE, NO_SCANS, type Scans } from "./scans";
import { onStand, onWall, type Bench, type Piece } from "./placed";
import { createArms } from "./carry";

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

/** Where a case is, in three's axes, and how large: what somebody holding it needs to know. */
export type Whereabouts = {
  readonly position: THREE.Vector3;
  readonly quaternion: THREE.Quaternion;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
};

/** The light on something held up in front of you: its colour, and where it comes from as you see it. */
export type HandLight = {
  readonly colour: THREE.Color;
  /** across to the right, up, and towards you: length one */
  readonly from: THREE.Vector3;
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
  /** draw out whatever is pointed at, and let whatever was go back */
  highlight(object: THREE.Object3D | null): void;
  /**
   * A piece is in somebody's hands, and where it was there is a gap. `coming`
   * back, it is still not there, but there is room for it again.
   */
  take(key: string | null, coming?: boolean): void;
  /**
   * Where a case is, or null if this room has no such case. Asked by the key
   * of the case and not by the piece: one that you keep going back to is on
   * two shelves, and is taken from the one you are standing at.
   */
  whereIs(key: string): Whereabouts | null;
  /** what the lamps would make of something held up in front of you */
  handLight(): HandLight;
  /**
   * Ask something of the room with every case where it lives. A held case
   * slides out from under the ray that is holding it: seen from the side, the
   * ray then passed behind it, let it go, and caught it again as it slid home.
   */
  atRest<T>(ask: () => T): T;
  /**
   * Everything that can be stood somewhere else, by what it is called: "sofa",
   * "crate", "rug-0". Each is one object with its origin on the floor under it
   * and everything of its own inside it, so moving it is setting its x, its z
   * and its turn. Then say `settled`.
   */
  readonly movables: ReadonlyMap<string, THREE.Object3D>;
  /**
   * Put everything where this world has it, and settle: the furniture, and the
   * pieces that are off their shelves. It has to be a world of the same pieces
   * as the room was built with, and the room has to have been built as it came,
   * with nothing moved: a piece that was already out has no place kept for it
   * on its shelf, and nothing to go back there.
   */
  arrange(world: World): void;
  /** what `arrange` has out of its place, by which entry it is */
  readonly pieces: ReadonlyMap<number, Piece>;
  /** something has moved, and is staying there: its shadow, what the varnish reflects and the stills are all of how it was */
  settled(): void;
  /**
   * What is in somebody's arms, or null once it is put down. It is a stop
   * brighter, its shadow is gone from where it was, and a lamp in it goes on
   * shining from wherever it has got to.
   */
  carry(thing: THREE.Object3D | null): void;
  /**
   * A piece out on its own: its case on a stand, or a print of it in a frame.
   * It is in the room from now on, at the origin until its `object` is put
   * somewhere, and its artwork arrives by itself. `hit` is what it says when
   * it is pointed at. `dispose` takes it out again.
   */
  bring(entry: Entry, mount: Piece["mount"], hit?: Hit): Piece;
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

/** How far a case comes out to meet you: a hand's breadth, seven and a half centimetres. */
const DRAWN = 0.075 * METRE;
/** How much more light there is out there than there was between its neighbours: most of a stop. All of one, and red is salmon. */
const STOP = 1.6;
/** How far past its edges the shadow it throws on them goes. */
const SHADE = 34;

type Shade = THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;

/** A case, or a print in a frame: everything about it that changes when somebody points at it. */
type Case = {
  readonly mesh: THREE.Mesh;
  readonly face: THREE.MeshStandardMaterial;
  readonly size: { readonly width: number; readonly height: number; readonly depth: number };
  /** where it lives. in a pile that is lower while one under it is out */
  readonly home: THREE.Vector3;
  /** which way it comes out, in its own shelf's axes. null for a print in a frame, which does not */
  readonly way: THREE.Vector3 | null;
  /** how far out it is, 0 to 1 */
  out: number;
  /** how high it is on its way to being: only a pile ever changes this. and how high it is with nothing taken */
  sits: number;
  readonly high: number;
  /** what draws its shadow on its neighbours, while it is out from between them */
  shade: Shade | null;
  /** everything lying on the same table */
  readonly pile?: readonly Case[];
};

/**
 * The shadow a case throws on its neighbours when it is out: a soft frame
 * round it, longer below than above, because the lamps are overhead. The
 * room's own shadows were drawn once, with every case at home.
 */
function shadeRound(width: number, height: number): THREE.BufferGeometry {
  const RINGS = 5;
  const TURNS = 5;
  const at: number[] = [];
  const dark: number[] = [];
  const index: number[] = [];
  const round = 4 * (TURNS + 1);
  for (let ring = 0; ring <= RINGS; ring++) {
    const far = ring / RINGS;
    const reach = far * SHADE;
    for (const [i, [sx, sy]] of ([[1, 1], [-1, 1], [-1, -1], [1, -1]] as const).entries())
      for (let turn = 0; turn <= TURNS; turn++) {
        const angle = (Math.PI / 2) * (i + turn / TURNS);
        // from just under the edge of the case, so that there is no line of light round it
        at.push(sx * (width / 2 - 2) + Math.cos(angle) * reach, sy * (height / 2 - 2) + Math.sin(angle) * reach * (sy < 0 ? 1.25 : 0.75), 0);
        dark.push(0, 0, 0, (1 - far) ** 2);
      }
    if (ring === 0) continue;
    for (let i = 0; i < round; i++) {
      const [a, b] = [(ring - 1) * round, ring * round];
      const next = (i + 1) % round;
      index.push(a + i, b + i, b + next, a + i, b + next, a + next);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(at, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(dark, 4));
  geometry.setIndex(index);
  return geometry;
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
    // its sign is nailed to a batten up the back of each front post: standing over the crate on nothing, it was a card in the air
    const held = Math.min(w - 30, 300) / 2 - 8;
    for (const s of [-1, 1]) cut(w / 2 - 5 - held, 108, 6.5, s * (held + w / 2 - 5) / 2, h / 2 - 12, depth / 2 - 12.6, 1.5);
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
  weld(group);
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
      this.camera.layers.enable(PAINTED);
      renderer.render(this.scene, this.camera);
      this.camera.layers.disable(PAINTED);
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
/** The same for a slide thrown on a white screen, and how bright the slide itself is. */
const SLIDE_GLOW = 230_000;
const SLIDE = 1.15;

/** What each building is cut from: photographed, and stained to the palette. */
function fabricOf(venue: Venue, scans: Scans, keep: <T extends { dispose(): void }>(thing: T) => T) {
  const p: Palette = venue.palette;
  type Make = Parameters<typeof finished>;
  const cut = (name: Make[1], colour: string, rest: Omit<Make[2], "colour"> = {}) => keep(finished(scans, name, { colour, ...rest }));
  /** the same stuff out of the light: the back of a bookcase */
  const dim = (colour: string, by: number) => `#${new THREE.Color(colour).multiplyScalar(by).getHexString()}`;
  /** nothing: for a building that makes its own shelves, and stands them where these would be */
  const gone = keep(passesLight(new THREE.MeshStandardMaterial({ visible: false, transparent: true, opacity: 0 })));
  switch (venue.id) {
    case "library":
      return {
        // where they are damp, sooty and trodden is in the vertex colours library.ts gives them
        floor: cut("flagstones", p.floor, { relief: 1.2, rough: 0.8, extra: { vertexColors: true } }),
        wall: cut("masonry", p.wall, { relief: 1.3, rough: 1.5, extra: { vertexColors: true } }),
        ceiling: cut("worn-timber", p.ceiling, { relief: 1.4, extra: { vertexColors: true } }),
        timber: cut("oak", p.timber, { rough: 0.85, relief: 1.3 }),
        back: cut("oak", dim(p.timber, 0.4), { rough: 1.2 }),
        crate: cut("worn-timber", "#8a6a48", { relief: 1.2 }),
      };
    case "vault": {
      const steel = satin(keep);
      return {
        floor: mirrors(cut("power-floated", p.floor, { relief: 0.35, rough: 0.42, extra: { ior: 1.75 } }), { floor: true }),
        wall: cut("board-marked", p.wall, { relief: 2 }),
        ceiling: cut("poured-wall", p.ceiling, { relief: 1.4 }),
        timber: steel(p.timber),
        back: steel(dim(p.timber, 0.45), { rough: 0.6 }),
        // nothing: the loose ones are in a steel trolley, and vault.ts stands it where a crate would be
        crate: keep(passesLight(new THREE.MeshStandardMaterial({ visible: false, transparent: true, opacity: 0 }))),
      };
    }
    case "seedbank": {
      return {
        // where it is dirty is in the vertex colours seedbank.ts gives it
        floor: cut("frosted-floor", p.floor, { rough: 0.7, extra: { vertexColors: true } }),
        // nothing: five flat sheets are no mountain, and rock.ts has made one
        wall: gone,
        ceiling: gone,
        // nor here: its shelves, its strongbox and the board's frame are steel, and seedbank.ts stands them where these would be
        timber: gone,
        back: gone,
        // a slatted crate somebody brought from home
        crate: cut("worn-timber", "#9a8266", { relief: 1.2 }),
      };
    }
    case "cinema":
      return {
        // how it is worn, and what stands on it, is in the vertex colours cinema.ts gives it
        floor: cut("carpet", p.floor, {
          pattern: keep(axminster(p)),
          relief: 0.9,
          // pile: soft where the light comes across it, and no shine at all
          extra: { specularIntensity: 0.1, sheen: 0.55, sheenRoughness: 0.75, sheenColor: new THREE.Color("#54483a"), vertexColors: true },
        }),
        // cloth has next to no gloss: any more and it goes pale by a lamp
        wall: cut("jacquard", p.wall, { relief: 1.4, rough: 1.3, extra: { specularIntensity: 0.12 } }),
        ceiling: cut("plaster", p.ceiling, { extra: coveLight(p, keep) }),
        timber: cut("oak", p.timber, { rough: 1, relief: 0.6, scale: 0.7, extra: { specularIntensity: 0.55 } }),
        // its shelves are lit cases with brass round them, and cinema.ts makes those
        cases: gone,
        back: gone,
        crate: gone,
      };
    default: {
      const paper = wallpaperTexture(p.wall);
      paper.repeat.setScalar(1 / 1.7);
      return {
        // what is under the boards, seen down the gaps between them: see layBoards
        floor: cut("boards", dim(p.floor, 0.04)),
        wall: cut("plaster", p.wall, { pattern: paper, relief: 0.8 }),
        ceiling: cut("plaster", p.ceiling),
        timber: cut("mahogany", p.timber, { rough: 1.25 }),
        back: cut("mahogany", dim(p.timber, 0.5), { rough: 1.6 }),
        crate: cut("worn-timber", "#8a6a48", { relief: 1.2 }),
      };
    }
  }
}

/**
 * Where a world has each thing that can be moved. A rug has not been turned
 * unless it says so.
 */
function standsIn(world: World): ReadonlyMap<string, { readonly x: number; readonly z: number; readonly rot: number }> {
  const { capsule, home, units, movable } = world as World & { readonly movable?: readonly { readonly key: string; readonly x: number; readonly z: number; readonly rot: number }[] };
  // one that says for itself what can be moved is taken at its word
  if (movable) return new Map(movable.map((thing) => [thing.key, thing]));
  return new Map([
    ...(home?.furniture ?? []).map(({ key, x, z, rot }) => [key as string, { x, z, rot }] as const),
    ...(home?.rugs ?? []).map((rug, i) => [`rug-${i}`, { rot: 0, ...rug }] as const),
    ...units.filter((u) => u.furniture === "crate").map((u) => ["crate", { x: u.fx, z: u.fz, rot: u.rot }] as const),
    ["capsule", { x: capsule.fx, z: capsule.fz, rot: capsule.rot }] as const,
  ]);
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
  /* Nothing that casts a shadow here moves by itself — the shelves are
     furniture, the lamps hang still. A bare lamp's shadow is a cube map, six
     extra renders of the whole scene every frame to redraw shadows identical
     to the last ones. They are drawn once, on the first frame, and kept until
     somebody picks something up or puts it down: see carry.ts. */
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
  const fabric = fabricOf(venue, scans, keep);
  const { floor: floorMat, wall: wallMat, ceiling: ceilMat, timber: timberMat, back: backMat, crate: crateMat } = fabric;
  const metal = keep(new THREE.MeshStandardMaterial({ color: venue.id === "cinema" ? "#c2a669" : world.home ? "#c1924c" : "#8d9298", roughness: 0.3, metalness: 1 }));
  const black = keep(new THREE.MeshStandardMaterial({ color: "#101112", roughness: 0.42 }));

  /* ---------- the shell ---------- */
  /** how high the roof is: +y down, like the rest of the plan */
  const ceilY = world.ceiling ?? G.ceilY;
  const deep = G.frontZ - G.backZ;
  const midZ = (G.frontZ + G.backZ) / 2;
  const floor = put(sheet(G.roomX * 2, deep), floorMat, 0, up(G.floorY), midZ);
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
  if (venue.id === "den") {
    scene.add(layBoards(scans, p.floor, keep));
    dressDen(scene, world, scans, keep);
  }

  // a furnished room lays its own rugs where its furniture is
  if (venue.rug && !world.home) {
    const pattern = keep(rugTexture(p.rugA, "#1f1a1c", 1.34, 9));
    pattern.repeat.set(METRE / 1340, METRE / 1000);
    pattern.offset.set(0.5, 0.5);
    const rugMat = keep(finished(scans, "carpet", { colour: p.rugA, pattern, relief: 1.4 }));
    scene.add(put(slab(1340, 5, 1000, { ease: 2, grain: "z", at: [0, 0, 0] }), rugMat, 0, up(G.floorY) + 2.5, -260));
  }

  const ceiling = put(sheet(G.roomX * 2, deep), ceilMat, 0, up(ceilY), midZ);
  ceiling.rotation.x = Math.PI / 2;
  scene.add(ceiling);

  const walls: THREE.Mesh[] = [];
  const wallH = G.floorY - ceilY;
  const wallY = up((G.floorY + ceilY) / 2);
  // `from` is where along the wall a piece of it starts, so the paper meets its neighbour's
  const addWall = (w: number, x: number, z: number, ry: number, h = wallH, y = wallY, from = 0) => {
    const wall = put(sheet(w, h, [from, y - h / 2]), wallMat, x, y, z);
    wall.rotation.y = ry;
    // walls cast shadows, so light from outside comes in only where the window is
    scene.add(wall);
    walls.push(wall);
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
    addWall(w.width, w.x, G.backZ, 0, top - ceilY, up((ceilY + top) / 2), x0);
    addWall(w.width, w.x, G.backZ, 0, G.floorY - bottom, up((bottom + G.floorY) / 2), x0);
  } else {
    addWall(G.roomX * 2, 0, G.backZ, 0);
  }
  addWall(G.roomX * 2, 0, G.frontZ, Math.PI);
  // a room fitted out by its own file may want its walls one at a time (the store in the ice reshapes them)
  if (venue.id === "den") weld(scene, walls);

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
    new THREE.MeshStandardMaterial({ color: "#efe6d4", emissive: new THREE.Color(p.light), emissiveIntensity: 0.5, roughness: 0.5, side: THREE.DoubleSide }),
  );
  inside.userData["source"] = true;
  const roof = up(ceilY);
  const floorAt = (x: number, z: number) => new THREE.Vector3(x, up(G.floorY), z);

  for (const lamp of venue.furnished ? world.lamps : []) {
    const drop = Math.abs(lamp.y - ceilY);
    const phase = (hash(lamp.key) % 628) / 100;

    if (venue.fixture === "pendant") {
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
      const down = coneLamp({ colour: p.light, candela: 470_000, at, to: floorAt(lamp.x, lamp.z), size: 20, angle: 1.4, soft: 0.6, map: 2048 });
      scene.add(down, down.target);
    }
  }

  /* ---------- the home around the shelves, where there is one ---------- */
  const homeParts: HomeParts | null = world.home && !FITOUTS[venue.id] ? buildHome(scene, world, p, scans, timberMat, keep, still) : null;
  /* Every building but the den is fitted out by a file of its own, lamps and
     all: see fitout.ts. */
  const fitted = FITOUTS[venue.id]?.({ scene, world, palette: p, scans, keep, still, timber: timberMat, metal, bulb: bulbMat, enamel, inside }) ?? null;

  /* ---------- shelves and sleeves ---------- */
  const targets: THREE.Object3D[] = [];
  /** what can be picked up and stood somewhere else: the ones built here first, and the rest once everything is */
  const movables = new Map<string, THREE.Object3D>();
  /** cases and framed pictures → the artwork we would like on each, once it arrives */
  const pending: { material: THREE.MeshStandardMaterial; entry: Entry; paint(image?: HTMLImageElement): THREE.Texture }[] = [];
  // a case's five sides are the cloth it is bound in, whichever that is
  const binding = keep(finished(scans, "linen", { colour: "#ffffff", rough: 1.1, extra: { vertexColors: true } }));
  // and the same cloth out in the light, for whichever one is pointed at
  const lit = keep(binding.clone());
  lit.color.multiplyScalar(STOP);
  /** every case in the room, by its key */
  const cases = new Map<string, Case>();
  /** and by what a ray lands on */
  const caseOf = new Map<THREE.Object3D, Case>();
  /* Two of these are enough: one for the case that is out, and one for the case
     that is on its way back in. They are here from the start, so that the first
     thing you point at does not wait for a shader. */
  const shades = [0, 1].map((): Shade => {
    const shade = new THREE.Mesh(new THREE.BufferGeometry(), keep(new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, opacity: 0 })));
    shade.layers.set(PAINTED);
    shade.visible = false;
    scene.add(shade);
    return shade;
  });
  const outlines = new Map<string, THREE.BufferGeometry>();
  const outlineOf = ({ width, height }: Case["size"]) => {
    const key = `${width.toFixed(1)}x${height.toFixed(1)}`;
    const made = outlines.get(key) ?? keep(shadeRound(width, height));
    outlines.set(key, made);
    return made;
  };
  // the lit cloth has to be on something for the room's light to find it
  const spare = new THREE.Mesh(shadeRound(1, 1), lit);
  spare.visible = false;
  scene.add(spare);
  const file = (key: string, one: Case) => {
    cases.set(key, one);
    caseOf.set(one.mesh, one);
  };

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

  /** the name board that stands up out of the crate, where there is one */
  let inCrate: THREE.Mesh | null = null;
  for (const unit of world.units) {
    const cased = ("cases" in fabric && fabric.cases) || null;
    const group = fitted?.shelved && unit.furniture === "shelf" ? new THREE.Group() : buildUnit(unit, { timber: cased ?? timberMat, back: backMat, crate: crateMat, metal: cased ?? metal });
    group.position.set(unit.fx, up(unit.fy), unit.fz);
    group.rotation.y = (unit.rot * Math.PI) / 180;
    group.rotation.x = up(unit.tilt * Math.PI) / 180;
    // the pile goes where its table goes. a crate can be picked up, so its origin is under it, on the floor
    const table = unit.furniture === "table" && scene.children.find((o) => ["coffee-table", "reading-table"].includes(o.userData["movable"]));
    if (table) table.attach(group);
    else if (unit.furniture === "crate") {
      const stood = new THREE.Group();
      stood.position.set(unit.fx, up(G.floorY), unit.fz);
      stood.rotation.y = group.rotation.y;
      movables.set("crate", stood);
      group.position.set(0, G.floorY - unit.fy, 0);
      group.rotation.y = 0;
      scene.add(stood.add(group));
    } else scene.add(group);

    /* The shelf's name board, and the place to add to it. A bookcase's is on
       the cupboard under it — there is no headroom above one — and a crate's
       stands up out of it, like a card pushed in among the records. */
    const crate = unit.furniture === "crate";
    const name = signOf(unit);
    /* A tall bookcase has no doors under it, only a hand's breadth of board
       between its moulding and its skirting, and the name on it is cut to fit
       that: at its full size its foot was behind the skirting. */
    const drop = G.floorY - unit.fy - unit.height / 2;
    const tight = unit.furniture === "shelf" && !fitted?.shelved && drop < 172;
    const cut = tight ? Math.min(1, Math.max(20, drop - 50) / name.height) : 1;
    const signFace = keep(new THREE.MeshPhysicalMaterial({ map: keep(signTexture(unit.label)), color: STOCK, specularIntensity: PRINT, roughness: 0.5, clearcoat: 1, clearcoatRoughness: 0.15 }));
    const { box: sign } = fronted(name.width * cut, name.height * cut, 7, metal, signFace, 0.8);
    // the pile's lies on the table in front of it
    const signDepth = depthOf(unit) / 2;
    sign.position.set(0, tight ? -unit.height / 2 - (drop - 3) / 2 : -name.down, crate ? signDepth - 6 : unit.furniture === "table" ? 4 : signDepth + PLINTH - 4);
    if (crate) inCrate = sign;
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
    const pile: Case[] = [];
    const pileUp = lying(unit.sleeves);
    const size = unit.furniture === "table" ? LYING : { w: slot.w + GAP - 3.4, h: slot.h - 10 };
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
        const { x, y, high, turn } = pileUp[unit.sleeves.indexOf(sleeve)]!;
        mesh.position.set(x, y, high);
        mesh.rotation.z = turn;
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
      const one: Case = {
        mesh,
        face: cover,
        size: { width: size.w, height: size.h, depth: 22 },
        home: mesh.position.clone(),
        /* Out of a bookcase towards you, up out of a crate, and off a pile
           whichever way you are standing: that one is worked out as you point. */
        way: crate ? new THREE.Vector3(0, 0.96, 0.28) : new THREE.Vector3(0, 0, 1),
        out: 0,
        sits: mesh.position.z,
        high: mesh.position.z,
        shade: null,
        ...(unit.furniture === "table" ? { pile } : {}),
      };
      if (unit.furniture === "table") pile.push(one);
      file(sleeve.key, one);
      group.add(mesh);
      targets.push(mesh);
      pending.push({ material: cover, entry, paint: print.paint });
    }
  }

  /* ---------- the set ----------
     A flat panel on two feet, on a long low cabinet, at the height you would
     sit and watch it. Or, where there is a projector, the light it throws: a
     slide while nobody is watching, on a white screen the building hangs. */
  const { set } = world;
  const { width: wide, height: high, foot } = set.picture;
  const channelCount = channelsFrom(entries).length;
  const standby = keep(
    set.projected
      ? slideTexture(
          channelCount
            ? [
                { text: "take a seat", size: 118, colour: "#1f0d08", font: "spine" },
                { text: `${channelCount} ${channelCount === 1 ? "channel" : "channels"} of this canon`, size: 34, colour: "#26160e", gap: 6 },
                { text: "press T to watch", size: 34, colour: "#26160e", gap: 30 },
              ]
            : [
                { text: "no picture", size: 112, colour: "#1f0d08", font: "spine" },
                { text: "nothing on this canon plays on a screen", size: 32, colour: "#26160e", gap: 14 },
              ],
        )
      : screenTexture(
          channelCount
            ? [
                { text: "the set", size: 64, colour: "#7fa892", font: "spine" },
                { text: `${channelCount} ${channelCount === 1 ? "channel" : "channels"} of ${entries.length ? "this canon" : "nothing"}`, size: 24, colour: "#56705f", gap: 14 },
                { text: "press T to watch", size: 24, colour: "#9fd4b8", gap: 26 },
              ]
            : [
                { text: "no signal", size: 64, colour: "#56705f", font: "spine" },
                { text: "nothing on this canon plays on a screen", size: 24, colour: "#3e5246", gap: 14 },
              ],
          false,
        ),
  );
  // the picture is light, not paint — behind glass that gives a little of the room back, or on matte white cloth
  const screenMat = keep(
    set.projected
      ? lightSource("#ffffff", SLIDE, { emissiveMap: standby, color: "#26241f", roughness: 1 })
      : lightSource("#ffffff", 1.15, { emissiveMap: standby, roughness: 0.12 }),
  );
  // lit by tubes, it shows you tubes, as much as a set lets anything show
  if (venue.fixture === "strip") mirrors(screenMat, { dull: 0.4 });
  const tv = new THREE.Group();
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(wide, high), screenMat);
  tv.add(screen);
  const TV_Y = up(G.floorY) + foot + high / 2;
  /** out from the wall the set stands against */
  const facing = new THREE.Vector3(0, 0, 1).applyAxisAngle(new THREE.Vector3(0, 1, 0), (set.rot * Math.PI) / 180);
  tv.position.set(set.x, TV_Y, set.z).addScaledVector(facing, set.projected ? HUNG - set.depth / 2 : 8);
  tv.rotation.y = (set.rot * Math.PI) / 180;
  tv.userData["hit"] = {
    kind: "tv", key: "__tv", entry: null, label: set.projected ? "the screen" : "the television", shelf: world.screen.label,
  } satisfies Hit;
  scene.add(tv);
  targets.push(tv);

  if (!set.projected) {
    screen.position.z = 6.8;
    tv.add(put(slab(wide + 14, high + 14, 13, { ease: 3 }), black));
    for (const s of [-1, 1]) {
      tv.add(put(slab(9, SET.foot + 4, 9, { ease: 2 }), black, s * wide * 0.36, -high / 2 - SET.foot / 2 - 5, 0));
      tv.add(put(slab(9, 4, 78, { ease: 1.6 }), black, s * wide * 0.36, -high / 2 - SET.foot + 1, 0));
    }
    // the standby light: the one sign a switched-off set is plugged in
    const led = new THREE.Mesh(new THREE.SphereGeometry(1.8, 10, 8), keep(lightSource("#ff3b2a", 6)));
    led.position.set(wide / 2 - 16, -high / 2 - 3, 7);
    tv.add(led);
    weld(tv);

    // and what it stands on
    const cabinet =
      scans.model("cabinet", [1.45, SET.sideboard / (0.68 * METRE), 1.6]) ??
      new THREE.Group().add(put(slab(set.length, SET.sideboard - 24, set.depth - 14, { ease: 3 }), timberMat, 0, SET.sideboard / 2 + 12, 0));
    cabinet.position.set(set.x, up(G.floorY), set.z).addScaledVector(facing, -6);
    cabinet.rotation.y = (set.rot * Math.PI) / 180;
    scene.add(cabinet);
  }

  // the screen is its own light source, the way a television actually is; one with a slide on it is never quite dark
  const glow = new THREE.PointLight(new THREE.Color("#9fd4ff"), 0, 3000, 2);
  glow.position.set(set.x, TV_Y, set.z).addScaledVector(facing, set.projected ? 330 : 150);
  const slideGlow = () => {
    // an arc behind clear film: whiter than any lamp in the house
    glow.color.set("#fbf1e2");
    glow.intensity = SLIDE_GLOW;
  };
  if (set.projected) slideGlow();
  scene.add(glow);

  /* ---------- the air ---------- */
  // a building older than flat panels hangs a screen of its own, in this one's place
  fitted?.hangs?.(tv, screen, channelCount, glow);
  tv.updateMatrixWorld(true);
  const air: Air = buildAir({
    world,
    // a vault has clean air
    light: new THREE.Color(p.light).multiplyScalar(venue.fixture === "strip" ? 0.3 : 1),
    camera,
    anchors: homeParts?.anchors ?? fitted?.anchors ?? null,
    screen: {
      // a hair in front of the glass
      position: screen.localToWorld(new THREE.Vector3(0, 0, 0.6)),
      quaternion: screen.getWorldQuaternion(new THREE.Quaternion()),
      width: wide,
      height: high,
    },
    beam: fitted?.beam ?? null,
    still,
  });
  const glass = homeParts?.glass ?? fitted?.glass;
  if (glass) air.group.add(glass);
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
  weld(panel);
  panel.userData["hit"] = {
    kind: "sign",
    key: "__board",
    entry: null,
    label: board.label,
    shelf: board.label,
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
  // the vault makes its own, and this one stood on inside it: never seen, but for a side of a strap that got out: see vault.ts
  else if (venue.id !== "vault") {
    capsule.add(put(slab(place.width, place.height - 8, 176, { ease: 6 }), timberMat, 0, place.height / 2 + 4, 0));
    for (const x of [-0.3, 0.3]) capsule.add(put(slab(22, place.height, 182, { ease: 4 }), metal, x * place.width, place.height / 2 + 4, 0));
  }
  // a card propped against its front, and the wax that says nobody has opened it
  const label = put(new THREE.PlaneGeometry(118, 74), keep(new THREE.MeshStandardMaterial({ map: keep(plaqueTexture()), roughness: 0.8, side: THREE.DoubleSide })), 78, 38, 106);
  label.rotation.x = -0.2;
  const wax = put(
    // on the corner, clear of what the card says
    turned([[0, 0], [10.4, 0], [11.4, 1.8], [9.7, 3.4], [7.6, 2.6], [0, 2.3]], 26),
    keep(new THREE.MeshPhysicalMaterial({ color: "#2c5644", roughness: 0.35, clearcoat: 0.8, clearcoatRoughness: 0.25 })),
    128, 11.6, 111.8,
  );
  wax.rotation.x = Math.PI / 2 - 0.2;
  wax.scale.set(1, 1, 0.94);
  capsule.add(label, wax);
  capsule.position.set(place.fx, up(G.floorY), place.fz);
  capsule.rotation.y = (place.rot * Math.PI) / 180;
  movables.set("capsule", capsule);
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
  const bench: Bench = { scans, keep, fine, banded, printed: { color: STOCK, specularIntensity: PRINT }, weaveAt, binding, walnut: moulding };
  for (const locus of world.loci) {
    const entry = entries[locus.entry];
    if (!entry || locus.put) continue;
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
      weld(group);
    }
    const paint = (image?: HTMLImageElement) => pictureTexture(spineOf(entry), { aspect: w / h, image, fine });
    // behind glass, but the kind with a tooth to it: in anything flatter the lamp across the room is one star, brighter than the picture
    const picture = keep(new THREE.MeshPhysicalMaterial({ map: paint(), color: STOCK, specularIntensity: PRINT, roughness: 0.7, clearcoat: 0.5, clearcoatRoughness: 0.32 }));
    const face = put(new THREE.PlaneGeometry(w, h), picture, 0, 0, hung ? 6 : 3.8);
    face.castShadow = false;
    face.userData["hit"] = {
      kind: "sleeve",
      key: `locus-${locus.key}`,
      entry: locus.entry,
      label: entry.work.title,
      shelf: locus.place,
    } satisfies Hit;
    /* it has no way out, so looking at it moves nothing: a print that slid out
       of its frame like a case off a shelf hung in the air in front of its own card */
    file(`locus-${locus.key}`, { mesh: face, face: picture, size: { width: w, height: h, depth: 0 }, home: face.position.clone(), way: null, out: 0, sits: face.position.z, high: face.position.z, shade: null });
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
      // stood in the rebate, clear of whatever is on the mantel, its foot behind the gilt
      card.position.set(w * 0.27, -h / 2 + cardW * 0.22, 9);
      card.rotation.set(-0.05, 0, 0.035);
    } else {
      card.position.set(w * 0.36, -h / 2 - 1, 15);
      card.rotation.set(-0.12, 0.1, -0.05);
    }
    group.add(card);
    scene.add(group);
  }

  /* ---------- what can be moved ----------
     The crate and the capsule, and whatever else in the room says it is
     something somebody could pick up. If two objects say they are the same
     thing, the second belongs to the first and goes with it: a building's own
     file can bolt what it likes to the capsule, or stand the crate on wheels. */
  const marked: THREE.Object3D[] = [];
  scene.traverse((object) => void (typeof object.userData["movable"] === "string" && marked.push(object)));
  for (const object of marked) {
    const key = object.userData["movable"] as string;
    const thing = movables.get(key);
    if (thing) thing.attach(object);
    else movables.set(key, object);
  }
  for (const [key, thing] of movables) thing.userData["movable"] = key;
  /* You can walk right round the crate, to where the back of its name board
     was a bar of blank brass. The brass is only a rim: behind the card is a
     board, with two ledges screwed across it to keep it flat, nailed to the
     battens at either end of it (buildUnit). It is cut last, or every plank
     after it would come from further along the tree. */
  if (inCrate) {
    const board: THREE.Mesh = inCrate;
    board.geometry.computeBoundingBox();
    const { x: width, y: height } = board.geometry.boundingBox!.getSize(new THREE.Vector3()).subScalar(6);
    const backing = new THREE.Group();
    backing.add(put(slab(width, height, 2, { ease: 0.6 }), crateMat, 0, 0, -3.9));
    for (const s of [-1, 1]) {
      backing.add(put(slab(15, height - 5, 4, { ease: 1 }), crateMat, s * width * 0.36, 0, -6.4));
      for (const t of [-1, 1]) backing.add(put(new THREE.SphereGeometry(1.9, 10, 6).scale(1, 1, 0.4), metal, s * width * 0.36, t * height * 0.27, -8.5));
    }
    weld(backing);
    board.add(backing);
  }
  // one rug on top of another lies on it, and not in it
  const RUGS_DEEP = 3.6;
  const stand = (to: World) => {
    const rugs: { x: number; z: number; dx: number; dz: number; lies: number }[] = [];
    for (const [key, { x, z, rot }] of standsIn(to)) {
      const thing = movables.get(key);
      if (!thing) continue;
      const rug = to.home?.rugs[Number(/^rug-(\d+)$/.exec(key)?.[1] ?? NaN)];
      const over = rug && { x, z, ...reach(rug.width, rug.depth, rot) };
      const lies = over ? Math.max(0, ...rugs.map((r) => (Math.abs(r.x - x) < r.dx + over.dx && Math.abs(r.z - z) < r.dz + over.dz ? r.lies + RUGS_DEEP : 0))) : 0;
      if (over) rugs.push({ ...over, lies });
      thing.position.set(x, up(G.floorY) + lies, z);
      thing.rotation.set(0, (rot * Math.PI) / 180, 0);
    }
  };

  stand(world);

  /* Everything is built: put it all in the room's light, and photograph the
     room for its own reflections. */
  light.light(scene);
  let photographed = false;

  let version = 0;
  const arms = keep(createArms(renderer, scene));
  const settled = () => {
    arms.settle();
    photographed = false;
    version++;
  };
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
  const dress = ({ material, entry, paint }: (typeof pending)[number], over: () => boolean) => {
    const show = (image: HTMLImageElement) => {
      if (over()) return;
      material.map?.dispose();
      material.map = paint(image);
      arms.relit();
      version++;
    };
    const src = thumbnailForEntry(entry);
    if (!src) return;
    awaited++;
    // a thumbnail that never arrives simply leaves the drawn cover in place
    void fetched(src).then(async (image) => {
      if (image) show(image);
      // the last of them: what a varnished shelf reflects has changed colour
      if (--awaited === 0 && quality > 0) photographed = false;
      // then the one worth standing in front of, where there is one
      const poster = image && !plain && !over() ? posterForEntry(entry) : null;
      const large = poster && (await fetched(poster));
      if (large) show(large);
    });
  };
  for (const one of pending) dress(one, () => disposed);

  /* ---------- pieces somebody put somewhere ---------- */
  const out = new Set<Piece>();
  let carried: THREE.Object3D | null = null;
  const bring: Stage["bring"] = (entry, mount, hit) => {
    const made = (mount === "wall" ? onWall : onStand)(bench, entry);
    const { object } = made;
    if (hit) object.userData["hit"] = hit;
    scene.add(object);
    light.light(object);
    targets.push(object);
    let taken = false;
    const piece: Piece = {
      ...made,
      dispose() {
        if (taken) return;
        taken = true;
        if (carried === object) arms.take((carried = null));
        out.delete(piece);
        targets.splice(targets.indexOf(object), 1);
        for (const material of made.own) {
          light.forget(material);
          arms.forget(material);
        }
        made.dispose();
        version++;
      },
    };
    out.add(piece);
    dress(made, () => disposed || taken);
    version++;
    return piece;
  };

  let lifted: Case | null = null;
  /** the piece that is in somebody's hands, and not here */
  let taken: Case | null = null;
  /** cases still on their way out or back */
  const moving = new Set<Case>();
  /** cases whose piece has been put somewhere else: there is a gap for each, kept for when it comes back */
  const away = new Set<Case>();
  /** where each piece is when nobody has moved it. one that changed you is in the pile as well as on its shelf */
  const homes = [...cases.values()];
  const isOf = (one: Case) => (one.mesh.userData["hit"] as Hit).entry!;
  let screenOn = false;

  /**
   * Whether a case can be seen, asked again whenever either answer may have
   * changed. What has been put somewhere else goes with its frame and its card;
   * what is in somebody's hands leaves them hanging there empty.
   */
  const show = (one: Case) => {
    const there = !away.has(one);
    if (!one.way) one.mesh.parent!.visible = there;
    one.mesh.visible = there && one !== taken;
  };

  /** which case that is, if it is one that comes out: the ray lands on its front, its sides or the air round it */
  const ownerOf = (object: THREE.Object3D | null): Case | null => {
    for (let node = object; node; node = node.parent) {
      const one = caseOf.get(node);
      if (one) return one;
    }
    return null;
  };

  /** is that one lying on this one, or on something that is? there can be a second pile beside the first */
  const liesOn = (that: Case, one: Case) => that.high > one.high && Math.abs(that.home.x - one.home.x) < 40;
  const eye = new THREE.Vector3();
  /** a case off a pile comes towards you, wherever round the table you are; the one on top is picked up a little as well */
  const towards = (one: Case) => {
    const { mesh, way, pile } = one;
    if (!way || !pile) return;
    mesh.parent!.worldToLocal(eye.copy(camera.position)).sub(mesh.position).setZ(0).normalize();
    way.copy(eye).setZ(pile.some((that) => !away.has(that) && liesOn(that, one)) ? 0 : 0.5);
  };

  /** put it where it has got to, lit as it would be there */
  const pose = (one: Case) => {
    const { mesh, face, home, way, out, shade } = one;
    mesh.position.copy(home);
    if (way) mesh.position.addScaledVector(way, out * DRAWN);
    face.color.copy(STOCK).multiplyScalar(1 + (STOP - 1) * out);
    if (mesh.material !== face) mesh.material = one === lifted ? lit : binding;
    if (!shade) return;
    // on the fronts of the ones either side, the furthest out of which is six units past this
    shade.position.copy(mesh.position).setZ(home.z + 11 + 7);
    shade.rotation.copy(mesh.rotation);
    shade.material.opacity = 0.62 * out;
    shade.visible = out > 0;
    if (out > 0) return;
    shade.removeFromParent();
    one.shade = null;
  };
  const settle = (one: Case, dt: number) => {
    const to = one === lifted ? 1 : 0;
    const { home, sits } = one;
    one.out = still ? to : approach(one.out, to, to ? 13 : 9, dt);
    home.z = still ? sits : approach(home.z, sits, 16, dt);
    const there = Math.abs(one.out - to) < 0.004 && Math.abs(home.z - sits) < 0.1;
    if (there) {
      one.out = to;
      home.z = sits;
    }
    pose(one);
    return there;
  };
  /** something to draw the shadow of a case with: a spare one, or that of whichever is nearest home */
  const shadeFor = (one: Case) => {
    // one off a pile is lying on the next, which is not beside it
    if (one.pile || !one.way || one.shade) return;
    const used = [...moving].filter((other) => other.shade);
    let shade = shades.find((s) => !used.some((other) => other.shade === s));
    if (!shade) {
      const nearest = used.reduce((a, b) => (a.out < b.out ? a : b));
      shade = nearest.shade!;
      nearest.shade = null;
    }
    shade.geometry = outlineOf(one.size);
    one.mesh.parent!.add(shade);
    one.shade = shade;
  };

  /** a pile with some of it gone comes down on what is left. `gone` is what is not on it now */
  const restack = (gone: (one: Case) => boolean) => {
    for (const one of cases.values()) {
      if (!one.pile) continue;
      const sits = one.high - PILED * one.pile.filter((that) => gone(that) && liesOn(one, that)).length;
      if (sits === one.sits) continue;
      one.sits = sits;
      moving.add(one);
    }
  };

  const pieces = new Map<number, Piece>();
  const lay = (to: World) => {
    const put = new Map(to.loci.filter((l) => l.put && entries[l.entry]).map((l) => [l.entry, l]));
    const keyOf = (object: THREE.Object3D) => (object.userData["hit"] as Hit).key;
    for (const [entry, piece] of pieces) {
      if (put.get(entry)?.mount === piece.mount) continue;
      const one = cases.get(keyOf(piece.object));
      if (one) {
        moving.delete(one);
        caseOf.delete(one.mesh);
        cases.delete(keyOf(piece.object));
      }
      piece.dispose();
      pieces.delete(entry);
    }
    for (const one of homes) {
      const frame = world.loci.find((l) => `locus-${l.key}` === keyOf(one.mesh));
      // nor is its frame there while it is in their hands, if they have hung something else in its place
      const there = !put.has(isOf(one)) && !(frame && isTakenUp(to, frame));
      if (there === !away.has(one)) continue;
      // what cannot be seen can still be pointed at, unless it is not asked about
      if (there) {
        away.delete(one);
        targets.push(one.mesh);
      } else {
        away.add(one);
        targets.splice(targets.indexOf(one.mesh), 1);
        if (lifted === one) lifted = null;
        moving.delete(one);
        one.shade?.removeFromParent();
        one.shade = null;
        one.out = 0;
        pose(one);
      }
      show(one);
    }
    restack((one) => away.has(one) || one === taken);
    for (const [entry, locus] of put) {
      const had = pieces.get(entry);
      const key = `locus-${locus.key}`;
      const piece = had ?? bring(entries[entry]!, locus.mount, { kind: "sleeve", key, entry, label: entries[entry]!.work.title, shelf: locus.place });
      pieces.set(entry, piece);
      const { object, print } = piece;
      // it can be taken in the hand like any other, and leaves its stand or its frame behind
      if (!had) file(key, { mesh: print, face: piece.material, size: piece.size, home: print.position.clone(), way: null, out: 0, sits: print.position.z, high: print.position.z, shade: null });
      scene.add(object);
      // hung by its middle, and stood on its foot
      object.position.set(locus.x, up(locus.y + (locus.mount === "stand" ? locus.height / 2 : 0)), locus.z);
      object.rotation.set(0, (locus.rot * Math.PI) / 180, 0);
      // and goes where the table goes
      if (locus.on) movables.get(locus.on)?.attach(object);
    }
    // the shadows are about to be drawn, once: nothing may still be on its way down when they are
    for (const one of moving) {
      if (one === lifted || one === taken) continue;
      one.home.z = one.sits;
      one.out = 0;
      pose(one);
      moving.delete(one);
    }
  };
  if (world.loci.some((l) => l.put)) lay(world);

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
    // its own smoothing is for that small scene too: at this size it left a grain down the side of anything seen edge on
    ao.updatePdMaterial({ depthPhi: 8, normalPhi: 3, lumaPhi: 10, radius: 9, radiusExponent: 1.5, rings: 3, samples: 16 });
    // only what is brighter than anything a lamp can light blooms: the lamps themselves
    // a tube's glow keeps close to it: spread as wide as a candle's, a strip in a hood fogged the shelf under it
    const tight = venue.fixture === "strip";
    const bloom = new UnrealBloomPass(new THREE.Vector2(w, h), tight ? 0.22 : 0.32, tight ? 0.25 : 0.7, 2.2);
    const output = new OutputPass();
    // the air goes after the occlusion, which would shade the beam, and before the bloom, which lights the embers
    for (const pass of [frame, ao, new AirPass(scene, camera), bloom, output]) composer.addPass(pass);
    composer.setPixelRatio(ratio);
    composer.setSize(width, height);
    chain = { composer, frame, ao, bloom, output };
    return chain;
  };

  const draw = (dt: number, source?: FrameSource) => {
    arms.ready(chainFor().frame.room);
    if (!photographed) {
      photographed = true;
      arms.aside([...movables.values(), ...[...out].map((piece) => piece.object)], EYE, chainFor().frame.room, () => light.photograph(scene));
      arms.relit();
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
        if (set.projected) slideGlow();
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
        glow.color.set("#9fd4ff");
        glow.intensity = GLOW;
        // film has no lines
        air.setScreen(!set.projected && !fitted?.hangs);
      }
      screenMat.needsUpdate = true;
    },
    highlight(object) {
      const next = ownerOf(object);
      const owner = next?.way && next !== taken ? next : null;
      if (lifted === owner) return;
      if (lifted) moving.add(lifted);
      lifted = owner;
      if (lifted) {
        towards(lifted);
        shadeFor(lifted);
        moving.add(lifted);
      }
      version++;
    },
    take(key, coming = false) {
      const next = key === null ? null : (cases.get(key) ?? null);
      const back = taken === next ? null : taken;
      taken = next;
      for (const one of cases.values()) show(one);
      if (next) {
        /* It stays as far out as it was when a hand closed on it: that is
           where it is put back to, and it is pushed home from there. */
        if (lifted === next) lifted = null;
        moving.delete(next);
        next.shade?.removeFromParent();
        next.shade = null;
      }
      if (back) {
        shadeFor(back);
        moving.add(back);
      }
      // whatever was on top of it comes down by one
      restack((one) => away.has(one) || (one === next && !coming));
      version++;
    },
    whereIs(key) {
      const one = cases.get(key);
      if (!one) return null;
      one.mesh.updateWorldMatrix(true, false);
      const position = new THREE.Vector3();
      const quaternion = new THREE.Quaternion();
      one.mesh.matrixWorld.decompose(position, quaternion, new THREE.Vector3());
      return { position, quaternion, ...one.size };
    },
    handLight() {
      // half a metre in front of your face, with its back to the room
      const at = new THREE.Vector3(0, 0, -0.5 * METRE).applyQuaternion(camera.quaternion).add(camera.position);
      const back = camera.quaternion.clone().invert();
      const colour = new THREE.Color(0, 0, 0);
      const from = new THREE.Vector3();
      const ray = new THREE.Vector3();
      const aim = new THREE.Vector3();
      scene.traverseVisible((object) => {
        const lamp = object as THREE.SpotLight & THREE.PointLight;
        if (!(lamp.isSpotLight || lamp.isPointLight) || lamp.intensity <= 0) return;
        lamp.getWorldPosition(ray).sub(at);
        const far = ray.length();
        ray.divideScalar(far);
        let much = lamp.intensity / (far * far + 2300);
        if (lamp.isSpotLight) {
          lamp.target.getWorldPosition(aim).sub(lamp.getWorldPosition(new THREE.Vector3())).normalize();
          much *= THREE.MathUtils.smoothstep(-aim.dot(ray), Math.cos(lamp.angle), Math.cos(lamp.angle * (1 - lamp.penumbra)));
        }
        ray.applyQuaternion(back);
        // what is behind it does not light its face, but a lamp nearly over it lights it along the top
        much *= Math.max(0, ray.z + 0.25);
        colour.add(lamp.color.clone().multiplyScalar(much));
        from.addScaledVector(ray, much);
      });
      if (from.lengthSq() < 1e-9) {
        from.set(-0.3, 0.8, 0.5);
        colour.set(p.light);
      }
      return { from: from.normalize(), colour: colour.multiplyScalar(1 / Math.max(colour.r, colour.g, colour.b, 1e-6)) };
    },
    atRest(ask) {
      const out = new Set(moving);
      if (lifted) out.add(lifted);
      if (taken) out.add(taken);
      const where = [...out].map(({ mesh, home }) => ({ mesh, home, was: mesh.position.clone() }));
      for (const { mesh, home } of where) {
        mesh.position.copy(home);
        mesh.updateWorldMatrix(false, true);
      }
      const answer = ask();
      for (const { mesh, was } of where) {
        mesh.position.copy(was);
        mesh.updateWorldMatrix(false, true);
      }
      return answer;
    },
    movables,
    arrange(to) {
      stand(to);
      lay(to);
      settled();
    },
    pieces,
    settled,
    carry(thing) {
      carried = thing;
      if (arms.take(thing)) version++;
      // a rug is carried over the others, and not under them
      if (thing && /^rug-/.test(String(thing.userData["movable"]))) thing.position.y = up(G.floorY) + RUGS_DEEP * (world.home?.rugs.length ?? 0);
      // put down: everything is as it will stay
      if (!thing) settled();
    },
    bring,
    tick(t, dt) {
      if (arms.moved()) version++;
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
      for (const piece of [...out]) piece.dispose();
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
