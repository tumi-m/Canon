import * as THREE from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";
import type { WebGLPathTracer } from "three-gpu-pathtracer";
import { EXPAND } from "./light";

/**
 * The darkroom: stand still and the room develops.
 *
 * Moving, the room is rasterised — lights and shadows worked out the way a
 * game works them out, fast and approximate. Stand still for a moment and a
 * path tracer takes over: rays from the eye, bounced round the room off every
 * surface they hit, the light that comes back averaged over hundreds of
 * frames. Soft shadows, light that bleeds colour off the rug onto the
 * sofa, the fire actually lighting the room. It fades in over the raster
 * frame as it resolves, the way a print comes up in the tray, and the first
 * step you take puts the raster frame back.
 *
 * The tracer is a few hundred kilobytes and only some machines can carry
 * it, so it is fetched the first time it is wanted, not with the room.
 */

/**
 * Something that gives light rather than taking it: a bulb, a flame, a
 * screen, the night through the window. To the rasteriser it is drawn at full
 * strength and blooms. To the path tracer it is a surface that emits, and one
 * that shadow rays pass through — a bulb is a sphere round its light, and an
 * opaque sphere round a light is a light that has been put out.
 */
export function lightSource(
  colour: THREE.ColorRepresentation,
  strength: number,
  extra: THREE.MeshStandardMaterialParameters = {},
): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    color: 0x000000,
    emissive: new THREE.Color(colour),
    emissiveIntensity: strength,
    roughness: 1,
    metalness: 0,
    toneMapped: false,
    ...extra,
  });
  /* A bulb is the look of a lamp whose light is worked out separately. A
     picture — the night, the set — is the only account there is of the light
     it gives, so it is measured like any other lit surface. */
  if (!extra.emissiveMap) material.userData["source"] = true;
  return passesLight(material);
}

/** Let shadow rays through a material: a flame, a bulb, the glass of a window. */
export function passesLight<M extends THREE.Material>(material: M): M {
  // read by the path tracer per material; the rasteriser has its own per-mesh flag
  return Object.assign(material, { castShadow: false });
}

/** Where a frame comes from, when it does not only come from the rasteriser. */
export type FrameSource = {
  /** the picture so far, linear and unclamped, made from the raster frame it stands in for — or null if there is none yet */
  print(renderer: THREE.WebGLRenderer, raster: THREE.WebGLRenderTarget): THREE.Texture | null;
  /** how much of the frame is the traced image, 0 → 1 — the rest is raster */
  readonly cover: number;
};

export type DarkroomState = "loading" | "ready" | "developing" | "developed" | "failed";

export type Darkroom = FrameSource & {
  readonly state: DarkroomState;
  /** full passes over the frame so far */
  readonly samples: number;
  /**
   * Take over the frame. False until the tracer has arrived — the room
   * should go on rasterising until it says yes.
   */
  develop(dt: number): boolean;
  /** you moved, or something in the room did: back to the raster frame */
  stop(): void;
  dispose(): void;
};

/** Enough passes for a print with no grain left worth the power to remove. */
export const FULL_EXPOSURE = 240;
/** passes before it starts to show: with fewer, the light itself is still guesswork and the room would shimmer */
const FIRST_SHOW = 24;
/** seconds the print takes to come up over the raster frame */
const FADE = 1.4;

type Scene = {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  /** goes up whenever anything a still has to be retaken for changes */
  readonly version: number;
  /** what is drawn but never traced: the air is not a surface */
  readonly air: THREE.Object3D;
};

const fullScreen = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/**
 * The print: the tracer's light on the rasteriser's detail.
 *
 * A trace after a few dozen passes knows how light falls in the room and is
 * still covered in grain, and its textures all had to be cut down to fit in
 * one array. The raster frame under it is the other way about: sharp to the
 * pixel, its light a good guess. So the trace is not shown. What is worked out
 * from it is how much brighter it is than the raster frame, averaged over
 * neighbours that are the same surface — in a few passes, each reaching twice
 * as far as the last, so no pixel is skipped and the grain has nowhere to
 * hide — and the raster frame is lit by that. The lettering stays lettering.
 */
const PASSES = 4;
/** what the test strip is read in: enough of the picture to say how bright all of it is */
const STRIP = { width: 48, height: 30 } as const;
/** as far as a print may be pushed or held back. Past that something is wrong with it that more light would not mend */
const PUSH = { least: 0.7, most: 1.6 } as const;

/**
 * How long to leave the print under the lamp, from a test strip: pairs, how
 * bright the raster frame is at a place and how bright the print is there.
 *
 * Not every lamp in the room asks for a shadow — one that hangs where nobody
 * could tell shines through what is in front of it, and in the tracer nothing
 * does. So a print is a little darker than the frame it comes up over, and the
 * room dimmed because you had stood still in it. A photographer would give it a
 * little longer. What it is matched to is the average of how many stops apart
 * they are: by the plain average one bulb would settle it for the whole room.
 */
export function exposure(strip: ArrayLike<number>): number {
  // black is black in both: it says nothing about either
  const dark = 0.004;
  let apart = 0;
  for (let i = 0; i + 1 < strip.length; i += 2) apart += Math.log((strip[i]! + dark) / (strip[i + 1]! + dark));
  const push = Math.exp(apart / Math.max(1, Math.floor(strip.length / 2)));
  return Number.isFinite(push) ? Math.min(PUSH.most, Math.max(PUSH.least, push)) : 1;
}

/** colours painted on corners → the same in fours, kept so that what has not changed is not baked again */
const inFours = new WeakMap<object, { four: THREE.BufferAttribute; version: number }>();

/**
 * Puts every colour painted on a corner in four numbers, and gives back what
 * undoes it.
 *
 * The tracer pours the whole room into one buffer, made to fit whatever it
 * comes to first, in an order that is different every visit. If that has no
 * colours of its own the buffer is made for red, green, blue and alpha, and
 * anything with only the three went in as nothing at all: black. That is the
 * flagstones and all the dressed stone in the library, the rock and the floor
 * of the seed bank — most of what light bounces off. The rasteriser, which
 * would build every shader again for a fourth number, never sees it.
 */
export function colourInFours(scene: THREE.Object3D): () => void {
  const were = new Map<THREE.BufferGeometry, THREE.BufferAttribute | THREE.InterleavedBufferAttribute>();
  scene.traverse((object) => {
    const { geometry } = object as THREE.Mesh;
    const three = geometry?.getAttribute("color");
    if (!three || were.has(geometry) || (three.itemSize === 4 && three.array instanceof Float32Array)) return;
    const version = "version" in three ? three.version : three.data.version;
    let known = inFours.get(three);
    if (!known || known.version !== version) {
      const four = new THREE.BufferAttribute(new Float32Array(three.count * 4), 4);
      for (let i = 0; i < three.count; i++) four.setXYZW(i, three.getX(i), three.getY(i), three.getZ(i), three.itemSize === 4 ? three.getW(i) : 1);
      four.version = version;
      inFours.set(three, (known = { four, version }));
    }
    were.set(geometry, three);
    geometry.setAttribute("color", known.four);
  });
  return () => were.forEach((three, geometry) => geometry.setAttribute("color", three));
}

const printMaterial = () =>
  new THREE.ShaderMaterial({
    uniforms: {
      traced: { value: null },
      raster: { value: null },
      ratio: { value: null },
      /** which pass: 0 compares, then averages; the last lights the raster frame, and the one after that is the test strip for it */
      step: { value: 0 },
      push: { value: 1 },
    },
    depthTest: false,
    depthWrite: false,
    vertexShader: fullScreen,
    fragmentShader: /* glsl */ `
      uniform sampler2D traced;
      uniform sampler2D raster;
      uniform sampler2D ratio;
      uniform int step;
      uniform float push;
      varying vec2 vUv;
      ${EXPAND}
      float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
      vec3 frame(ivec2 p) { return expand(texelFetch(raster, p, 0).rgb); }
      void main() {
        ivec2 size = textureSize(raster, 0);
        ivec2 p = step > ${PASSES} ? ivec2(vUv * vec2(size)) : ivec2(gl_FragCoord.xy);
        vec3 here = frame(p);
        if (step >= ${PASSES}) {
          vec3 print = here * clamp(texelFetch(ratio, p, 0).rgb, 0.3, 3.0);
          gl_FragColor = step == ${PASSES} ? vec4(print * push, 1.0) : vec4(luma(here), luma(print), 0.0, 1.0);
          return;
        }
        float level = log(luma(here) + 0.01);
        int reach = 1 << step;
        vec3 sum = vec3(0.0);
        float weights = 0.0;
        for (int y = -2; y <= 2; y++) {
          for (int x = -2; x <= 2; x++) {
            ivec2 q = clamp(p + ivec2(x, y) * reach, ivec2(0), size - 1);
            vec3 r = frame(q);
            // a neighbour much brighter or darker than this is something else, or a letter
            float apart = (log(luma(r) + 0.01) - level) / 0.5;
            // the brighter it is the more its answer is worth: dividing by nearly nothing says nearly nothing
            float w = exp(-0.5 * apart * apart - float(x * x + y * y) / 5.0) * (luma(r) + 0.004);
            vec3 k;
            if (step == 0) {
              // a path that found a bulb by accident is one pixel a thousand times too bright
              vec3 t = min(texture2D(traced, (vec2(q) + 0.5) / vec2(size)).rgb, r * 6.0 + 0.1);
              k = (t + 0.004) / (r + 0.004);
            } else k = texelFetch(ratio, q, 0).rgb;
            sum += k * w;
            weights += w;
          }
        }
        gl_FragColor = vec4(sum / weights, 1.0);
      }
    `,
  });

type Disposable = { dispose?: () => void; isTexture?: boolean; renderTarget?: { dispose(): void }; tex?: { dispose(): void } };
type Traces = { material: THREE.ShaderMaterial; dispose(): void };

/**
 * The tracer's own dispose frees its frame buffers and leaves the scene it
 * was given on the GPU: the tree over every triangle, the array every
 * texture was copied into, the tables of materials and lights. Tens of
 * megabytes, left behind every time the room was rebuilt for another
 * building.
 */
function release(renderer: Traces | undefined) {
  if (!renderer) return;
  for (const { value } of Object.values(renderer.material.uniforms)) {
    const held = value as Disposable | null;
    if (!held || typeof held !== "object") continue;
    // a texture that is the face of a render target goes with its target
    if (held.isTexture && held.renderTarget) held.renderTarget.dispose();
    else held.dispose?.();
    held.tex?.dispose();
  }
  renderer.material.dispose();
  renderer.dispose();
}

export function createDarkroom(room: Scene, onChange: () => void): Darkroom {
  let tracer: WebGLPathTracer | null = null;
  let state: DarkroomState = "loading";
  let disposed = false;
  /** the room's version the tracer last took in, or -1 for none */
  let taken = -1;
  let developing = false;
  let cover = 0;
  const developer = new FullScreenQuad(printMaterial());
  // what the average is worked out in, back and forth, and what it is finally printed to
  const tray = () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  const clean = tray();
  const trays = [tray(), tray()] as const;
  const strip = new THREE.WebGLRenderTarget(STRIP.width, STRIP.height, { type: THREE.FloatType, depthBuffer: false });
  /** how long this print is given. Settled once, before anybody sees it: a print whose light went up and down as it came would be a lamp failing */
  let push: number | null = null;
  /** the pass count the print was made at: a finished one is not made again every frame */
  let cleaned = -1;
  const uniform = (name: string) => (developer.material as THREE.ShaderMaterial).uniforms[name]!;

  const set = (next: DarkroomState) => {
    if (state === next) return;
    state = next;
    onChange();
  };

  import("three-gpu-pathtracer")
    .then(({ WebGLPathTracer }) => {
      if (disposed) return;
      const t = new WebGLPathTracer(room.renderer);
      // the room decides when to develop and how to show it; the tracer only traces
      t.renderToCanvas = false;
      t.rasterizeScene = false;
      t.renderDelay = 0;
      t.minSamples = 0;
      t.dynamicLowRes = false;
      t.bounces = 5;
      /* transmissiveBounces stays at its default even though nothing here is
         glass. The tracer sizes its table of random numbers from the bounce
         counts, and with fewer, pixels reused the same numbers pass after
         pass: a maze of black that never filled in. */
      // glossy paths blur a little more with each bounce: far less noise for a sliver of sharpness
      t.filterGlossyFactor = 0.5;
      // every texture in the room goes into one array at this size
      t.textureSize.set(512, 512);
      const dense = (window.devicePixelRatio || 1) > 1.5;
      // a dense display is traced below its resolution, in more and smaller pieces a frame
      t.renderScale = dense ? 0.6 : 1;
      t.tiles.set(dense ? 3 : 2, dense ? 3 : 2);
      tracer = t;
      set("ready");
    })
    .catch(() => set("failed"));

  return {
    get state() {
      return state;
    },
    get samples() {
      return tracer?.samples ?? 0;
    },
    get cover() {
      return cover;
    },
    develop(dt) {
      if (!tracer || state === "failed") return false;
      if (!developing) {
        try {
          /* Taking the room in means baking every mesh into one buffer and
             building a tree over it. That is done once; after that only what
             moved is re-baked, and the tree is refitted rather than rebuilt. */
          if (taken !== room.version) {
            room.air.visible = false;
            const undo = colourInFours(room.scene);
            try {
              tracer.setScene(room.scene, room.camera);
            } finally {
              undo();
              room.air.visible = true;
            }
            taken = room.version;
          } else {
            tracer.updateCamera();
          }
        } catch {
          set("failed");
          return false;
        }
        developing = true;
        cover = 0;
        tracer.pausePathTracing = false;
        set("developing");
      }

      tracer.renderSample();
      if (tracer.samples >= FIRST_SHOW) cover = Math.min(1, cover + dt / FADE);
      if (tracer.samples >= FULL_EXPOSURE && !tracer.pausePathTracing) {
        // fully exposed: stop spending power on a picture that has stopped changing
        tracer.pausePathTracing = true;
        set("developed");
      }
      return true;
    },
    print(renderer, raster) {
      if (!tracer) return null;
      const traced = tracer.target;
      if (cleaned !== tracer.samples || clean.width !== raster.width || clean.height !== raster.height) {
        const before = renderer.getRenderTarget();
        for (const target of [clean, ...trays]) target.setSize(raster.width, raster.height);
        uniform("traced").value = traced.texture;
        uniform("raster").value = raster.texture;
        const pass = (step: number, from: THREE.WebGLRenderTarget | null, onto: THREE.WebGLRenderTarget) => {
          uniform("step").value = step;
          uniform("ratio").value = from?.texture ?? null;
          renderer.setRenderTarget(onto);
          developer.render(renderer);
        };
        for (let step = 0; step < PASSES; step++) pass(step, step ? trays[(step - 1) % 2]! : null, trays[step % 2]!);
        const lit = trays[(PASSES - 1) % 2]!;
        if (push === null) {
          pass(PASSES + 1, lit, strip);
          const read = new Float32Array(STRIP.width * STRIP.height * 4);
          renderer.readRenderTargetPixels(strip, 0, 0, STRIP.width, STRIP.height, read);
          push = exposure(read.filter((_, i) => i % 4 < 2));
          uniform("push").value = push;
        }
        pass(PASSES, lit, clean);
        renderer.setRenderTarget(before);
        cleaned = tracer.samples;
      }
      return clean.texture;
    },
    stop() {
      if (!developing) return;
      developing = false;
      cover = 0;
      cleaned = -1;
      push = null;
      tracer?.reset();
      if (state !== "failed") set("ready");
    },
    dispose() {
      disposed = true;
      if (tracer) {
        const inner = tracer as unknown as { _pathTracer?: Traces; _lowResPathTracer?: Traces };
        tracer.dispose();
        release(inner._pathTracer);
        release(inner._lowResPathTracer);
      }
      tracer = null;
      developer.dispose();
      developer.material.dispose();
      for (const target of [clean, ...trays, strip]) target.dispose();
    },
  };
}
