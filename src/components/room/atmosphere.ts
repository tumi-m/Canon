import * as THREE from "three";
import { G, hash, type World } from "./world";

/**
 * The air in the room: dust in the lamplight, the moon's beam and the motes
 * turning in it, embers going up the chimney, steam off a mug, the lines of a
 * picture on a tube.
 *
 * None of it is solid, so none of it belongs to the path tracer — and none of
 * it should stop when the tracer takes over. It lives on a layer of its own
 * and is drawn after the frame, whichever frame that is, so a still that has
 * developed into a photograph still has steam rising off the mug in it.
 *
 * Drawn after the frame means drawn without the frame's depth buffer, so
 * every piece tests itself against the room's depth by hand. Done by hand it
 * can be done softly: a mote fades as it nears a surface instead of being
 * cut off by it, and the beam meets the floor without a seam.
 */

/** The layer the air is drawn on. Layer 0 is the room. */
export const AIR = 1;

/** world.ts is +y down; three.js is +y up. See scene.ts. */
const up = (worldY: number) => -worldY;

/** Where the home's warm and moving things are, in world space. */
export type HomeAnchors = {
  /** the base of the flames */
  readonly fire: THREE.Vector3;
  /** along the firebox's width, and out of it into the room */
  readonly fireAcross: THREE.Vector3;
  readonly fireOut: THREE.Vector3;
  /** world y of the lintel: where the chimney takes the embers */
  readonly fireTop: number;
  /** what the mug and the candles are standing on, if it can be moved: they are measured from it, and go where it goes */
  readonly on?: THREE.Object3D;
  /** the rim of the mug on the coffee table */
  readonly mug: THREE.Vector3;
  /** the wicks that are lit */
  readonly candles?: readonly THREE.Vector3[];
  /** the moon, where it shines, and the cone it shines in: outer and inner half-angles */
  readonly moon: THREE.Vector3;
  readonly moonAt: THREE.Vector3;
  readonly moonCone: readonly [number, number];
  /** the four corners of the window it shines through */
  readonly window: readonly THREE.Vector3[];
};

export type Air = {
  readonly group: THREE.Group;
  tick(t: number, dt: number): void;
  /**
   * The room's depth. The air is drawn over the finished frame and tested
   * against this by hand, which is what lets it fade into a wall it meets.
   */
  setDepth(depth: THREE.DepthTexture, width: number, height: number): void;
  /** the set's picture is on: lines roll down it */
  setScreen(on: boolean): void;
  dispose(): void;
};

/** A soft round dot. */
function dotSprite(): THREE.Texture {
  const size = 64;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  if (ctx) {
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.35, "rgba(255,255,255,0.45)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  return new THREE.CanvasTexture(c);
}

/** The test against the room's depth, shared by everything in the air. */
const depthTest = /* glsl */ `
  uniform sampler2D roomDepth;
  uniform vec2 resolution;
  uniform float cameraNear;
  uniform float cameraFar;
  float viewZ(float depth) {
    float z = depth * 2.0 - 1.0;
    return 2.0 * cameraNear * cameraFar / (cameraFar + cameraNear - z * (cameraFar - cameraNear));
  }
  /** 1 well in front of the room, 0 behind it, and soft over \`soft\` units between */
  float inFront(float distance, float soft) {
    float room = viewZ(texture2D(roomDepth, gl_FragCoord.xy / resolution).x);
    return clamp((room - distance) / soft, 0.0, 1.0);
  }
`;

/** additive, premultiplied: what a glow does to whatever is behind it */
const glowBlending = {
  blending: THREE.CustomBlending,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneFactor,
  blendEquation: THREE.AddEquation,
} as const;

type Shared = Record<string, THREE.IUniform>;

function particleMaterial(shared: Shared, sprite: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared, map: { value: sprite } },
    ...glowBlending,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      attribute float size;
      attribute vec4 tint;
      uniform float pointScale;
      varying vec4 vTint;
      varying float vDistance;
      void main() {
        vec4 view = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * view;
        // the same attenuation as three's own points: size in world units at the view's scale
        float across = size * pointScale / -view.z;
        gl_PointSize = clamp(across, 3.0, 40.0);
        // too small to be drawn round is not a hard white dot: it is a soft one, and fainter
        float faint = min(1.0, across / 3.0);
        // a mote on the end of your nose is a blur across the room: it goes before it gets there
        vTint = vec4(tint.rgb, tint.a * faint * faint * smoothstep(120.0, 320.0, -view.z));
        vDistance = -view.z;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D map;
      varying vec4 vTint;
      varying float vDistance;
      ${depthTest}
      void main() {
        float a = texture2D(map, gl_PointCoord).a * vTint.a * inFront(vDistance, 30.0);
        if (a < 0.002) discard;
        gl_FragColor = vec4(vTint.rgb * a, a);
      }
    `,
  });
}

/** A cloud of points the tick moves about: position, size and tint per point. */
function cloud(count: number, material: THREE.ShaderMaterial) {
  const positions = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const tints = new Float32Array(count * 4);
  const geometry = new THREE.BufferGeometry();
  const position = new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage);
  const size = new THREE.BufferAttribute(sizes, 1).setUsage(THREE.DynamicDrawUsage);
  const tint = new THREE.BufferAttribute(tints, 4).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute("position", position);
  geometry.setAttribute("size", size);
  geometry.setAttribute("tint", tint);
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.layers.set(AIR);
  return {
    points,
    positions,
    sizes,
    tints,
    flush() {
      position.needsUpdate = true;
      size.needsUpdate = true;
      tint.needsUpdate = true;
    },
  };
}

/** Deterministic, so the room's air is the same air every visit. */
function seeded(seed: number) {
  let n = seed >>> 0;
  return () => {
    n = (n * 1664525 + 1013904223) >>> 0;
    return n / 0xffffffff;
  };
}

export function buildAir(options: {
  world: World;
  light: THREE.Color;
  camera: THREE.PerspectiveCamera;
  anchors: HomeAnchors | null;
  /** where the set's screen is: its centre, its facing, its size */
  screen: { position: THREE.Vector3; quaternion: THREE.Quaternion; width: number; height: number };
  /** the lens a picture is thrown from, where one is */
  beam?: THREE.Vector3 | null;
  still: boolean;
}): Air {
  const { world, light, camera, anchors, screen, beam: lens, still } = options;
  const group = new THREE.Group();
  group.name = "the air";
  const disposables: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    disposables.push(thing);
    return thing;
  };
  const sprite = keep(dotSprite());
  const shared: Shared = {
    roomDepth: { value: null },
    resolution: { value: new THREE.Vector2(1, 1) },
    cameraNear: { value: camera.near },
    cameraFar: { value: camera.far },
    pointScale: { value: 360 },
    time: { value: 0 },
  };
  const material = (m: THREE.ShaderMaterial) => {
    // tested by hand: see setDepth
    m.depthTest = false;
    return keep(m);
  };
  const random = seeded(0x9e3779b9);
  const ticks: ((t: number, dt: number) => void)[] = [];

  /* ---------- dust in the lamplight ----------
     A few motes, and only where a lamp lights them: in the cone under a
     shade. Dust over a dark corner is a dead pixel, and in a building that is
     kept clean there is none to see. */
  if (anchors) {
    const MOTES = 70;
    const dust = cloud(MOTES, material(particleMaterial(shared, sprite)));
    const rest = new Float32Array(MOTES * 3);
    const drift = new Float32Array(MOTES * 4);
    for (let i = 0; i < MOTES; i++) {
      const lamp = world.lamps[i % Math.max(1, world.lamps.length)] ?? { x: 0, y: G.ceilY + 70, z: 0 };
      const below = 60 + random() * 300;
      const [turn, out] = [random() * Math.PI * 2, Math.sqrt(random()) * Math.min(200, 50 + below)];
      rest[i * 3] = lamp.x + Math.cos(turn) * out;
      rest[i * 3 + 1] = up(lamp.y) - below;
      rest[i * 3 + 2] = lamp.z + Math.sin(turn) * out;
      drift[i * 4] = random() * Math.PI * 2;
      drift[i * 4 + 1] = 0.12 + random() * 0.3;
      drift[i * 4 + 2] = 18 + random() * 40;
      // how fast it catches the light and loses it again
      drift[i * 4 + 3] = 0.4 + random() * 1.2;
      dust.sizes[i] = 0.8 + random() ** 3 * 0.9;
    }
    dust.positions.set(rest);
    const place = (t: number) => {
      for (let i = 0; i < MOTES; i++) {
        const phase = drift[i * 4]!;
        const a = t * drift[i * 4 + 1]! + phase;
        const reach = drift[i * 4 + 2]!;
        dust.positions[i * 3] = rest[i * 3]! + Math.sin(a) * reach;
        dust.positions[i * 3 + 1] = rest[i * 3 + 1]! + Math.sin(a * 0.7 + phase) * reach * 0.6;
        dust.positions[i * 3 + 2] = rest[i * 3 + 2]! + Math.cos(a * 0.9) * reach;
        // a mote turning catches the light and loses it
        const glint = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * drift[i * 4 + 3]! + phase * 3));
        dust.tints[i * 4] = light.r * 0.9;
        dust.tints[i * 4 + 1] = light.g * 0.9;
        dust.tints[i * 4 + 2] = light.b * 0.9;
        dust.tints[i * 4 + 3] = 0.26 * glint;
      }
      dust.flush();
    };
    place(0);
    group.add(dust.points);
    ticks.push((t) => place(t));
  }

  /* ---------- lines on the tube ----------
     The set in the room shows its picture through scanlines, with a bright
     band rolling slowly down it — the set the big screen is drawn as. */
  const lines = new THREE.Mesh(
    new THREE.PlaneGeometry(screen.width, screen.height),
    material(
      new THREE.ShaderMaterial({
        uniforms: { ...shared, rows: { value: 150 } },
        // multiply what is there: lines are darker, the band a touch brighter
        blending: THREE.CustomBlending,
        blendSrc: THREE.ZeroFactor,
        blendDst: THREE.SrcColorFactor,
        blendEquation: THREE.AddEquation,
        transparent: true,
        depthWrite: false,
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          varying float vDistance;
          void main() {
            vUv = uv;
            vec4 view = modelViewMatrix * vec4(position, 1.0);
            vDistance = -view.z;
            gl_Position = projectionMatrix * view;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float time;
          uniform float rows;
          varying vec2 vUv;
          varying float vDistance;
          ${depthTest}
          void main() {
            // from across the room there are more lines than pixels: they fade to their average, or they crawl
            float cycles = vUv.y * rows;
            float line = mix(0.5 + 0.5 * sin(cycles * 6.2831853), 0.5, smoothstep(0.25, 0.5, fwidth(cycles)));
            float band = smoothstep(0.12, 0.0, abs(fract(vUv.y + time * 0.11) - 0.5));
            float shade = 1.0 - 0.22 * line + 0.1 * band;
            // only where the screen is the nearest thing: a hand of 8 units for the glass
            float seen = inFront(vDistance - 8.0, 2.0);
            gl_FragColor = vec4(vec3(mix(1.0, shade, seen)), 1.0);
          }
        `,
      }),
    ),
  );
  lines.position.copy(screen.position);
  lines.quaternion.copy(screen.quaternion);
  lines.layers.set(AIR);
  lines.visible = false;
  group.add(lines);

  if (lens) {
    /* ---------- the projector's beam ----------
       The pyramid of lit air between a lens and the four corners of a screen.
       Each pixel that looks through it walks its line of sight from where that
       goes in to where it comes out, and adds up what is lit: thickest near the
       lens, where the light has not spread yet, and in blades, because what is
       bright on the screen is bright all the way to it. Smoke is never even,
       and what little there is in here turns over slowly. */
    const corner = (x: number, y: number) =>
      new THREE.Vector3((x * screen.width) / 2, (y * screen.height) / 2, 0).applyQuaternion(screen.quaternion).add(screen.position);
    const [bl, br, tr, tl] = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)] as const;
    const hull = new THREE.BufferGeometry().setFromPoints([lens, bl, br, tr, tl]);
    const heart = screen.position.clone().lerp(lens, 0.3);
    const points = [lens, bl, br, tr, tl];
    const facing = new THREE.Triangle();
    hull.setIndex(
      [[0, 1, 2], [0, 2, 3], [0, 3, 4], [0, 4, 1], [1, 2, 3], [1, 3, 4]].flatMap(([i, j, k]) => {
        facing.set(points[i!]!, points[j!]!, points[k!]!);
        const out = facing.getNormal(new THREE.Vector3()).dot(facing.getMidpoint(new THREE.Vector3()).sub(heart));
        return out > 0 ? [i!, j!, k!] : [i!, k!, j!];
      }),
    );
    const forward = screen.position.clone().sub(lens);
    const right = br.clone().sub(bl).multiplyScalar(0.5);
    const upward = tl.clone().sub(bl).multiplyScalar(0.5);
    const beam = new THREE.Mesh(
      hull,
      material(
        new THREE.ShaderMaterial({
          uniforms: {
            ...shared,
            colour: { value: light.clone() },
            lens: { value: lens },
            // a point in the beam is so far along it, and so far across it: these turn one into the other
            toBeam: { value: new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeBasis(right, upward, forward).invert()) },
          },
          ...glowBlending,
          transparent: true,
          depthWrite: false,
          side: THREE.BackSide,
          vertexShader: /* glsl */ `
            varying vec3 vWorld;
            varying float vDistance;
            void main() {
              vec4 world = modelMatrix * vec4(position, 1.0);
              vWorld = world.xyz;
              vec4 view = viewMatrix * world;
              vDistance = -view.z;
              gl_Position = projectionMatrix * view;
            }
          `,
          fragmentShader: /* glsl */ `
            uniform vec3 colour;
            uniform vec3 lens;
            uniform mat3 toBeam;
            uniform float time;
            varying vec3 vWorld;
            varying float vDistance;
            ${depthTest}
            float speck(vec3 p) {
              return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453);
            }
            float smoke(vec3 p) {
              vec3 i = floor(p);
              vec3 f = p - i;
              f = f * f * (3.0 - 2.0 * f);
              vec2 e = vec2(0.0, 1.0);
              return mix(
                mix(mix(speck(i), speck(i + e.yxx), f.x), mix(speck(i + e.xyx), speck(i + e.yyx), f.x), f.y),
                mix(mix(speck(i + e.xxy), speck(i + e.yxy), f.x), mix(speck(i + e.xyy), speck(i + e.yyy), f.x), f.y),
                f.z);
            }
            float lit(vec3 at, vec3 ray) {
              vec3 b = toBeam * (at - lens);
              if (b.z < 0.002 || b.z > 1.0) return 0.0;
              vec2 q = b.xy / b.z;
              // the edge of it is only ever a guess: what is lit near it lights what is not
              float edge = smoothstep(1.0, 0.55, abs(q.x)) * smoothstep(1.0, 0.5, abs(q.y));
              // the words on the slide are dark, and so is the air behind them
              float blades = 0.6 + 0.55 * smoke(vec3(q * vec2(7.0, 5.0), time * 0.05)) + 0.25 * smoke(vec3(q * vec2(19.0, 13.0), 4.0));
              float drift = 0.55 + 0.9 * smoke(at * 0.0085 + vec3(time * 0.03, time * -0.02, 0.0));
              /* Smoke throws most of its light on the way it was going, and
                 little of it back. Look towards the lens and the beam is all
                 there; look the way it is going, at the picture, and there is
                 next to nothing between you and it. */
              float back = dot(ray, normalize(at - lens));
              float thrown = 0.6 * pow(1.1225 / (1.1225 + 0.7 * back), 1.5);
              return edge * blades * drift * thrown / (0.11 + b.z * b.z);
            }
            void main() {
              vec3 ray = normalize(vWorld - cameraPosition);
              float stop = distance(vWorld, cameraPosition);
              float room = viewZ(texture2D(roomDepth, gl_FragCoord.xy / resolution).x);
              stop = min(stop, stop * room / vDistance);
              /* where the sight goes in: the nearest of the four slanting sides it
                 crosses on its way to where it comes out */
              vec3 o = toBeam * (cameraPosition - lens);
              vec3 d = toBeam * ray;
              float start = 0.0;
              vec4 at0 = vec4(o.x - o.z, -o.x - o.z, o.y - o.z, -o.y - o.z);
              vec4 rate = vec4(d.x - d.z, -d.x - d.z, d.y - d.z, -d.y - d.z);
              for (int i = 0; i < 4; i++) if (at0[i] > 0.0 && rate[i] < 0.0) start = max(start, -at0[i] / rate[i]);
              if (start >= stop) discard;
              float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
              const int STEPS = 14;
              float pace = (stop - start) / float(STEPS);
              float sum = 0.0;
              for (int i = 0; i < STEPS; i++) sum += lit(cameraPosition + ray * (start + (float(i) + grain) * pace), ray);
              // from inside it is all round you, and what the eye has got used to it stops seeing
              float inside = o.z > 0.0 && o.z < 1.0 ? smoothstep(1.15, 0.7, max(abs(o.x), abs(o.y)) / o.z) : 0.0;
              float a = sum * pace * 0.0000125 * (1.0 - 0.85 * inside);
              gl_FragColor = vec4(colour * a, a);
            }
          `,
        }),
      ),
    );
    beam.layers.set(AIR);
    beam.frustumCulled = false;
    group.add(beam);
  }

  if (anchors) {
    /* ---------- the moon's beam ----------
       The volume the moonlight fills between the window and the floor: the
       window's four corners, carried away from the moon until they reach the
       boards. Each pixel that looks through it walks along its line of sight
       and adds up the lit air on the way — asking, at every step, whether the
       moon can see that point past the frame and the glazing bars — so the
       bars hang in the air as blades of shadow, and there is no edge to see. */
    const floor = up(G.floorY) + 1;
    const far = anchors.window.map((corner) => {
      const run = corner.clone().sub(anchors.moon);
      const t = (floor - anchors.moon.y) / run.y;
      return anchors.moon.clone().add(run.multiplyScalar(t));
    });
    const [tl, , br, bl] = anchors.window as [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];
    const hull = new THREE.BufferGeometry().setFromPoints([...anchors.window, ...far]);
    // six sides, each wound to face outward from the middle: only the far ones are drawn, so the beam is added once
    const corners8 = [...anchors.window, ...far];
    const heart = corners8.reduce((sum, v) => sum.add(v), new THREE.Vector3()).divideScalar(8);
    const facing = new THREE.Triangle();
    hull.setIndex(
      [[0, 1, 2], [0, 2, 3], [4, 6, 5], [4, 7, 6], [0, 4, 5], [0, 5, 1], [1, 5, 6], [1, 6, 2], [2, 6, 7], [2, 7, 3], [3, 7, 4], [3, 4, 0]].flatMap(
        ([i, j, k]) => {
          facing.set(corners8[i!]!, corners8[j!]!, corners8[k!]!);
          const out = facing.getNormal(new THREE.Vector3()).dot(facing.getMidpoint(new THREE.Vector3()).sub(heart));
          return out > 0 ? [i!, j!, k!] : [i!, k!, j!];
        },
      ),
    );
    const beam = new THREE.Mesh(
      hull,
      material(
        new THREE.ShaderMaterial({
          uniforms: {
            ...shared,
            colour: { value: new THREE.Color("#a9bcd6") },
            moon: { value: anchors.moon },
            corner: { value: bl },
            across: { value: br.clone().sub(bl) },
            upward: { value: tl.clone().sub(bl) },
          },
          ...glowBlending,
          transparent: true,
          depthWrite: false,
          side: THREE.BackSide,
          vertexShader: /* glsl */ `
            varying vec3 vWorld;
            varying float vDistance;
            void main() {
              vec4 world = modelMatrix * vec4(position, 1.0);
              vWorld = world.xyz;
              vec4 view = viewMatrix * world;
              vDistance = -view.z;
              gl_Position = projectionMatrix * view;
            }
          `,
          fragmentShader: /* glsl */ `
            uniform vec3 colour;
            uniform vec3 moon;
            uniform vec3 corner;
            uniform vec3 across;
            uniform vec3 upward;
            uniform float time;
            varying vec3 vWorld;
            varying float vDistance;
            ${depthTest}
            /** how much of the moon this point can see: 0 behind a bar, soft at its edges */
            float seen(vec3 at) {
              vec3 ray = at - moon;
              // where the line from the moon crosses the window
              float t = (corner.z - moon.z) / ray.z;
              if (t > 1.0) return 0.0;
              vec3 hit = moon + ray * t - corner;
              float u = hit.x / across.x;
              float v = hit.y / upward.y;
              // a shadow's edge spreads the further it has come
              float soft = 0.012 + 0.05 * (1.0 - t);
              float pane = smoothstep(0.03, 0.03 + soft * 2.0, u) * smoothstep(0.97, 0.97 - soft * 2.0, u);
              pane *= smoothstep(0.05, 0.05 + soft * 2.0, v) * smoothstep(0.95, 0.95 - soft * 2.0, v);
              pane *= 1.0 - (1.0 - smoothstep(0.016, 0.016 + soft, abs(u - 0.5))) * 0.006 / (0.012 + soft * 0.35);
              pane *= 1.0 - (1.0 - smoothstep(0.01, 0.01 + soft, abs(abs(v - 0.5) - 0.1667))) * 0.004 / (0.008 + soft * 0.35);
              return pane;
            }
            void main() {
              vec3 ray = normalize(vWorld - cameraPosition);
              float stop = distance(vWorld, cameraPosition);
              float room = viewZ(texture2D(roomDepth, gl_FragCoord.xy / resolution).x);
              stop = min(stop, stop * room / vDistance);
              float start = max(0.0, stop - 1500.0);
              float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
              float lit = 0.0;
              const int STEPS = 36;
              float pace = (stop - start) / float(STEPS);
              for (int i = 0; i < STEPS; i++) {
                vec3 at = cameraPosition + ray * (start + (float(i) + grain) * pace);
                lit += seen(at);
              }
              float a = lit * pace * 0.000026 * (0.92 + 0.08 * sin(time * 0.4));
              gl_FragColor = vec4(colour * a, a);
            }
          `,
        }),
      ),
    );
    beam.layers.set(AIR);
    beam.frustumCulled = false;
    group.add(beam);

    /* ---------- motes in the beam ---------- */
    const MOON_MOTES = 50;
    const motes = cloud(MOON_MOTES, material(particleMaterial(shared, sprite)));
    const seat = new Float32Array(MOON_MOTES * 5);
    const corner = (u: number, v: number, list: readonly THREE.Vector3[]) =>
      list[0]!.clone()
        .lerp(list[1]!, u)
        .lerp(list[3]!.clone().lerp(list[2]!, u), v);
    for (let i = 0; i < MOON_MOTES; i++) {
      seat[i * 5] = random();
      seat[i * 5 + 1] = random();
      // most of them near the glass, where the beam is bright
      seat[i * 5 + 2] = random() ** 1.6 * 0.85;
      seat[i * 5 + 3] = random() * Math.PI * 2;
      seat[i * 5 + 4] = 0.05 + random() * 0.12;
      motes.sizes[i] = 0.8 + random() * 0.8;
    }
    const moonlight = new THREE.Color("#ccd6e8");
    const axis = anchors.moonAt.clone().sub(anchors.moon).normalize();
    const cosOuter = Math.cos(anchors.moonCone[0]);
    const cosInner = Math.cos(anchors.moonCone[1]);
    const scratch = new THREE.Vector3();
    const placeMotes = (t: number) => {
      for (let i = 0; i < MOON_MOTES; i++) {
        const phase = seat[i * 5 + 3]!;
        const speed = seat[i * 5 + 4]!;
        const u = (seat[i * 5]! + Math.sin(t * speed + phase) * 0.08 + 1) % 1;
        const v = (seat[i * 5 + 1]! + Math.cos(t * speed * 0.7 + phase) * 0.08 + 1) % 1;
        const s = seat[i * 5 + 2]!;
        const p = corner(u, v, anchors.window).lerp(corner(u, v, far), s);
        motes.positions[i * 3] = p.x;
        motes.positions[i * 3 + 1] = p.y + Math.sin(t * 0.3 + phase) * 6;
        motes.positions[i * 3 + 2] = p.z;
        // in the beam they glint; at its edges, and out of the moon's cone, they go out
        const toward = scratch.copy(p).sub(anchors.moon).normalize().dot(axis);
        const inCone = THREE.MathUtils.smoothstep(toward, cosOuter, cosInner);
        const inside = Math.min(u, 1 - u, v, 1 - v) * 6 * inCone;
        const glint = 0.5 + 0.5 * Math.sin(t * (0.6 + speed * 6) + phase * 5);
        const a = Math.min(1, inside) * (1 - s) * (0.25 + 0.75 * glint) * 0.5;
        motes.tints[i * 4] = moonlight.r;
        motes.tints[i * 4 + 1] = moonlight.g;
        motes.tints[i * 4 + 2] = moonlight.b;
        motes.tints[i * 4 + 3] = a;
      }
      motes.flush();
    };
    placeMotes(0);
    group.add(motes.points);
    ticks.push((t) => placeMotes(t));

    /* ---------- the fire ----------
       A tongue of flame at a time, each standing in a gap between the logs
       (hearth.ts lays them) and turned to face you, so the log in front hides
       its root. Close to the wood there is hardly any flame to see, only hot
       gas; above that it is a sheet with a hard bright edge, and it tears off
       in licks at the top. A flame hides what is behind it about as well as
       orange cellophane: it is laid over the room, not only added to it, or it
       goes to white fog against a hearth that is already lit. They are the
       picture of the fire; its light is a real light in the room. */
    const tongues: readonly (readonly [number, number, number, number, number, number])[] = [
      // across the grate, out from its middle, up from it, height, width, seed. The furthest first: they are laid over each other
      [-54, -36, 26, 96, 84, 0.13],
      [38, -38, 26, 122, 96, 0.71],
      [-10, -36, 28, 146, 108, 0.37],
      [70, -30, 22, 78, 66, 0.55],
      [-30, -30, 30, 118, 74, 0.05],
      [-66, -2, 22, 66, 56, 0.91],
      [-24, 0, 26, 104, 82, 0.22],
      [18, 2, 26, 128, 92, 0.84],
      [54, 4, 22, 84, 64, 0.47],
      [-38, 10, 44, 58, 52, 0.63],
      [34, 14, 46, 54, 50, 0.29],
      [2, 12, 48, 66, 56, 0.42],
      [-60, 36, 2, 36, 40, 0.77],
      [-18, 38, 2, 28, 44, 0.33],
      [12, 38, 0, 32, 42, 0.09],
      [52, 37, 2, 40, 38, 0.58],
    ];
    const centres: number[] = [];
    const corners: number[] = [];
    const extents: number[] = [];
    const seeds: number[] = [];
    const index: number[] = [];
    tongues.forEach(([across, out, rise, height, width, seed], i) => {
      const centre = anchors.fire.clone().addScaledVector(anchors.fireAcross, across).addScaledVector(anchors.fireOut, out);
      for (const [cx, cy] of [[-0.5, 0], [0.5, 0], [0.5, 1], [-0.5, 1]] as const) {
        centres.push(centre.x, centre.y + rise, centre.z);
        corners.push(cx, cy);
        // half as wide again as the flame, for it to lean about in
        extents.push(width * 1.6, height * 1.15);
        seeds.push(seed);
      }
      index.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
    });
    const fireGeometry = new THREE.BufferGeometry();
    // three wants a position to draw from; the shader builds the real one
    fireGeometry.setAttribute("position", new THREE.Float32BufferAttribute(centres, 3));
    fireGeometry.setAttribute("centre", new THREE.Float32BufferAttribute(centres, 3));
    fireGeometry.setAttribute("corner", new THREE.Float32BufferAttribute(corners, 2));
    fireGeometry.setAttribute("extent", new THREE.Float32BufferAttribute(extents, 2));
    fireGeometry.setAttribute("seed", new THREE.Float32BufferAttribute(seeds, 1));
    fireGeometry.setIndex(index);
    const flames = new THREE.Mesh(
      fireGeometry,
      material(
        new THREE.ShaderMaterial({
          uniforms: { ...shared },
          // what it gives, and how much of what is behind it still comes through
          blending: THREE.CustomBlending,
          blendSrc: THREE.OneFactor,
          blendDst: THREE.OneMinusSrcAlphaFactor,
          blendEquation: THREE.AddEquation,
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          vertexShader: /* glsl */ `
            attribute vec3 centre;
            attribute vec2 corner;
            attribute vec2 extent;
            attribute float seed;
            varying vec2 vUv;
            varying float vSeed;
            varying float vTall;
            varying float vDistance;
            void main() {
              // turned about the upright to face the eye: a flame has no back
              vec3 toEye = cameraPosition - centre;
              toEye.y = 0.0;
              vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), normalize(toEye + vec3(1e-4, 0.0, 0.0))));
              vec3 world = centre + right * corner.x * extent.x + vec3(0.0, corner.y * extent.y, 0.0);
              vUv = vec2(corner.x * 2.0, corner.y);
              vSeed = seed;
              vTall = extent.y / 110.0;
              vec4 view = viewMatrix * vec4(world, 1.0);
              vDistance = -view.z;
              gl_Position = projectionMatrix * view;
            }
          `,
          fragmentShader: /* glsl */ `
            uniform float time;
            varying vec2 vUv;
            varying float vSeed;
            varying float vTall;
            varying float vDistance;
            ${depthTest}
            float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
            float noise(vec2 p) {
              vec2 i = floor(p);
              vec2 f = fract(p);
              f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
              return mix(
                mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
                mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
                f.y
              );
            }
            float fbm(vec2 p) {
              return noise(p) * 0.55 + noise(p * 2.07 + 3.1) * 0.29 + noise(p * 4.3 + 7.7) * 0.16;
            }
            void main() {
              float own = vSeed * 61.0;
              float t = time * (0.9 + vSeed * 0.35) + own;
              float y = vUv.y * 1.08;
              // it flares and drops back, each in its own time
              float reach = 0.62 + 0.42 * noise(vec2(t * 0.9, own)) + 0.12 * noise(vec2(t * 3.1, own + 4.0));
              float up = y / reach;
              // rising air pulls it about, more the higher it has got; a wave runs up it
              float sway = (noise(vec2(own + 1.0, y * 1.3 * vTall - t * 1.15)) - 0.5) * 1.15 * y
                         + (noise(vec2(own + 9.0, y * 3.4 * vTall - t * 2.4)) - 0.5) * 0.42 * y;
              float x = vUv.x + sway;
              // narrow where it leaves the wood, full a quarter of the way up, drawn out to a point
              float wide = 0.58 * pow(clamp(up * 2.6 + 0.12, 0.0, 1.0), 0.6) * pow(max(0.0, 1.0 - up), 0.72);
              // its sides are pulled into folds that climb
              float folds = fbm(vec2(x * 2.6 + own, y * 1.7 * vTall - t * 2.0));
              float d = 1.0 - abs(x) / max(wide, 0.001) + (folds - 0.5) * (0.7 + 2.0 * up);
              // and near the top it comes to pieces
              d -= smoothstep(0.55, 1.05, up) * (0.4 + 1.2 * noise(vec2(x * 4.0 + own, y * 3.0 - t * 2.6)));
              float body = smoothstep(0.0, 0.16, d);
              float heart = smoothstep(0.12, 0.95, d);
              // filaments: a flame is a folded sheet, brighter where you look along it
              float fold = fbm(vec2(x * 5.2 + folds * 1.6 + own, y * 1.1 * vTall - t * 1.6));
              float sheet = 0.34 + 1.1 * smoothstep(0.3, 0.7, fold);
              /* Its colours are the ones that photograph as fire on this film,
                 which bleaches whatever is bright: a red that is nearly out at
                 the edge and the tip, orange through the body of it, and yellow
                 only where you look along the sheet. */
              float hot = clamp(heart * sheet * (1.15 - 0.55 * smoothstep(0.3, 1.0, up)), 0.0, 1.0);
              vec3 c = mix(vec3(0.2, 0.014, 0.0), vec3(0.6, 0.072, 0.0), smoothstep(0.0, 0.42, hot));
              c = mix(c, vec3(1.2, 0.33, 0.0), smoothstep(0.4, 0.95, hot));
              // hardly there where it leaves the wood
              float root = smoothstep(0.04, 0.42, up);
              float cover = body * (0.2 + 0.72 * hot) * root;
              float bright = cover * (0.85 + 0.3 * sheet);
              float seen = inFront(vDistance, 5.0) * smoothstep(1.0, 0.86, abs(vUv.x)) * smoothstep(1.0, 0.9, vUv.y);
              gl_FragColor = vec4(c * bright * seen, cover * seen);
            }
          `,
        }),
      ),
    );
    flames.layers.set(AIR);
    flames.frustumCulled = false;
    group.add(flames);

    /* ---------- embers ----------
       Lifted off the logs, going up into the chimney, a few of them
       wandering out over the hearth before they go out. */
    const EMBERS = 40;
    const embers = cloud(EMBERS, material(particleMaterial(shared, sprite)));
    const life = new Float32Array(EMBERS * 4);
    const rise = anchors.fireTop - anchors.fire.y;
    const spawn = (i: number, age: number) => {
      life[i * 4] = age;
      life[i * 4 + 1] = (random() - 0.5) * 120; // across the grate
      life[i * 4 + 2] = 1.4 + random() * 1.8; // seconds it lives
      life[i * 4 + 3] = random() < 0.2 ? 30 + random() * 60 : random() * 14; // how far out it strays
      embers.sizes[i] = 1.6 + random() * 1.6;
    };
    for (let i = 0; i < EMBERS; i++) spawn(i, random());
    const hot = new THREE.Color("#ffd27a");
    const cool = new THREE.Color("#ff5a1c");
    const glow = new THREE.Color();
    const at = new THREE.Vector3();
    const placeEmbers = (t: number, dt: number) => {
      for (let i = 0; i < EMBERS; i++) {
        let age = life[i * 4]! + dt / life[i * 4 + 2]!;
        if (age >= 1) {
          spawn(i, 0);
          age = 0;
        }
        life[i * 4] = age;
        const across = life[i * 4 + 1]! + Math.sin(t * 3 + i) * 8 * age;
        at.copy(anchors.fire)
          .addScaledVector(anchors.fireAcross, across)
          .addScaledVector(anchors.fireOut, life[i * 4 + 3]! * age);
        at.y += rise * (age * 1.15) ** 0.85;
        embers.positions[i * 3] = at.x;
        embers.positions[i * 3 + 1] = at.y;
        embers.positions[i * 3 + 2] = at.z;
        // white-yellow off the wood, cooling to red as it climbs
        glow.copy(hot).lerp(cool, age);
        const flare = Math.min(1, age * 10) * (1 - age) ** 1.5 * (0.7 + 0.3 * Math.sin(t * 20 + i * 7));
        // brighter than white: an ember is a light, and blooms like one
        embers.tints[i * 4] = glow.r * 3.5;
        embers.tints[i * 4 + 1] = glow.g * 3.5;
        embers.tints[i * 4 + 2] = glow.b * 3.5;
        embers.tints[i * 4 + 3] = flare;
      }
      embers.flush();
    };
    placeEmbers(0, 0);
    group.add(embers.points);
    ticks.push(placeEmbers);

    /* ---------- small upright things: a wisp of steam, a candle ----------
       Each a card turned to face you about the upright, drawn by its shader. */
    const upright = /* glsl */ `
      attribute vec3 centre;
      attribute vec2 corner;
      attribute vec2 extent;
      attribute float seed;
      varying vec2 vUv;
      varying float vSeed;
      varying float vDistance;
      void main() {
        vec3 foot = (modelMatrix * vec4(centre, 1.0)).xyz;
        vec3 toEye = cameraPosition - foot;
        toEye.y = 0.0;
        vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), normalize(toEye + vec3(1e-4, 0.0, 0.0))));
        vec3 world = foot + right * corner.x * extent.x + vec3(0.0, corner.y * extent.y, 0.0);
        vUv = vec2(corner.x * 2.0, corner.y);
        vSeed = seed;
        vec4 view = viewMatrix * vec4(world, 1.0);
        vDistance = -view.z;
        gl_Position = projectionMatrix * view;
      }
    `;
    const cards = (at: readonly THREE.Vector3[], width: number, height: number, fragmentShader: string) => {
      const geometry = new THREE.BufferGeometry();
      const each = <T,>(of: (v: THREE.Vector3, i: number) => T[]) => at.flatMap((v, i) => [0, 1, 2, 3].flatMap(() => of(v, i)));
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(each((v) => v.toArray()), 3));
      geometry.setAttribute("centre", new THREE.Float32BufferAttribute(each((v) => v.toArray()), 3));
      geometry.setAttribute("corner", new THREE.Float32BufferAttribute(at.flatMap(() => [-0.5, 0, 0.5, 0, 0.5, 1, -0.5, 1]), 2));
      geometry.setAttribute("extent", new THREE.Float32BufferAttribute(each((_, i) => [width, height * (1 - 0.09 * (i % 3))]), 2));
      geometry.setAttribute("seed", new THREE.Float32BufferAttribute(each((_, i) => [i * 2.37 + 0.4]), 1));
      geometry.setIndex(at.flatMap((_, i) => [0, 1, 2, 0, 2, 3].map((k) => i * 4 + k)));
      const mesh = new THREE.Mesh(
        geometry,
        material(
          new THREE.ShaderMaterial({
            uniforms: { ...shared, light: { value: light } },
            blending: THREE.CustomBlending,
            blendSrc: THREE.OneFactor,
            blendDst: THREE.OneMinusSrcAlphaFactor,
            blendEquation: THREE.AddEquation,
            transparent: true,
            depthWrite: false,
            side: THREE.DoubleSide,
            vertexShader: upright,
            fragmentShader,
          }),
        ),
      );
      mesh.layers.set(AIR);
      mesh.frustumCulled = false;
      // asked as it is drawn: whatever they stand on may be in somebody's arms
      const { on } = anchors;
      if (on) mesh.onBeforeRender = () => void mesh.matrixWorld.copy(on.matrixWorld);
      group.add(mesh);
    };
    const shapes = /* glsl */ `
      uniform float time;
      uniform vec3 light;
      varying vec2 vUv;
      varying float vSeed;
      varying float vDistance;
      ${depthTest}
    `;
    /* One thread of steam, no taller than two cups, that curls as it goes and is
       gone before it gets anywhere: you see it only against something dark. */
    cards([anchors.mug], 26, 44, /* glsl */ `
      ${shapes}
      void main() {
        float y = vUv.y;
        float t = time * 0.55;
        float bend = (sin(y * 5.0 - t * 2.1) * 0.22 + sin(y * 9.0 - t * 3.3 + 1.0) * 0.1) * y + sin(t * 0.7) * 0.12 * y;
        float wide = 0.05 + 0.2 * y;
        float d = (vUv.x - bend) / wide;
        // rolled at the edges: a sheet of vapour seen side on is brightest where it turns
        float thread = exp(-d * d * 1.4) * (0.55 + 0.45 * smoothstep(0.1, 0.9, abs(d)));
        float a = thread * smoothstep(0.0, 0.12, y) * pow(1.0 - y, 1.4) * (0.7 + 0.3 * sin(y * 7.0 - t * 4.0));
        a *= 0.085 * inFront(vDistance, 6.0);
        gl_FragColor = vec4(light * a * 0.8, a * 0.5);
      }
    `);
    /* A candle: blue where the wax is burning off, nothing much round the wick,
       then a clear yellow leaf with a soft tip. It leans, and it breathes. */
    if (anchors.candles?.length) {
      cards(anchors.candles, 15, 19, /* glsl */ `
        ${shapes}
        void main() {
          float t = time;
          float lively = 1.0 + 0.07 * sin(t * 5.3 + vSeed * 9.0) + 0.05 * sin(t * 11.7 + vSeed * 5.0);
          float y = vUv.y * 1.18 / lively;
          float lean = (0.1 * sin(t * 1.7 + vSeed * 6.0) + 0.16 * sin(vSeed * 4.0)) * y * y;
          float x = vUv.x - lean;
          float wide = 0.36 * pow(clamp(y * 3.4 + 0.1, 0.0, 1.0), 0.55) * pow(max(0.0, 1.0 - y), 0.62);
          float d = 1.0 - abs(x) / max(wide, 0.001);
          float body = smoothstep(0.0, 0.42, d);
          // the wick stands in a hollow of dark gas
          float hollow = 1.0 - 0.72 * exp(-pow(x / 0.11, 2.0) - pow((y - 0.16) / 0.13, 2.0));
          float rise = smoothstep(0.12, 0.5, y);
          vec3 c = mix(vec3(0.9, 0.3, 0.02), vec3(4.6, 2.5, 0.75), smoothstep(0.1, 0.8, d) * rise * (1.0 - 0.45 * smoothstep(0.6, 1.0, y)));
          c = mix(vec3(0.03, 0.09, 0.42), c, smoothstep(0.05, 0.3, y));
          float cover = body * hollow * mix(0.35, 0.92, rise) * smoothstep(1.0, 0.8, y);
          // and the air round it glows
          float halo = 0.09 * exp(-dot(vec2(x * 1.5, (y - 0.45) * 1.7), vec2(x * 1.5, (y - 0.45) * 1.7)) * 5.0) * smoothstep(1.0, 0.6, abs(vUv.x)) * smoothstep(1.0, 0.8, vUv.y);
          float seen = inFront(vDistance, 1.5);
          gl_FragColor = vec4((c * cover + vec3(1.0, 0.42, 0.1) * halo) * seen, cover * seen);
        }
      `);
    }
  }

  // a seed from the room's own furniture, so two canons do not share one draught
  const offset = (hash(world.units.map((u) => u.key).join()) % 1000) / 10;

  return {
    group,
    tick(t, dt) {
      if (still) return;
      shared["time"]!.value = t + offset;
      for (const tick of ticks) tick(t + offset, dt);
    },
    setDepth(depth, width, height) {
      shared["roomDepth"]!.value = depth;
      (shared["resolution"]!.value as THREE.Vector2).set(width, height);
      // three's points scale: half the drawing buffer's height
      shared["pointScale"]!.value = height / 2;
      shared["cameraNear"]!.value = camera.near;
      shared["cameraFar"]!.value = camera.far;
    },
    setScreen(on) {
      lines.visible = on;
    },
    dispose() {
      for (const thing of disposables) thing.dispose();
      group.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
      });
    },
  };
}
