import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import type { VenueId } from "./venues";

/**
 * Real things, scanned.
 *
 * The furniture and the surfaces in the room are photogrammetry and
 * photographed materials from Poly Haven, given away under CC0 — see
 * scripts/room-assets.mjs for which, and what was done to them. They used to
 * be boxes painted by a 2d canvas, and no amount of light makes a box with a
 * drawing of wood on it look like a sideboard.
 *
 * A thing that does not arrive is left out, and a surface that does not is
 * plain paint: the room opens either way, and never waits longer than PATIENCE.
 */

export type ModelName =
  | "lounge-chair"
  | "coffee-table"
  | "cabinet"
  | "tall-clock"
  | "gilt-frame"
  | "plant"
  | "succulent"
  | "books"
  | "console"
  | "boombox"
  | "candelabra"
  | "cup-and-saucer"
  | "teapot"
  | "side-table"
  | "chest"
  | "ukulele"
  | "basket"
  | "steel-desk"
  | "steel-stool"
  | "security-camera"
  | "extinguisher"
  | "wall-clock"
  | "carton"
  | "hand-truck"
  | "fan"
  | "caged-lamp"
  | "projector"
  | "bust"
  | "reading-chair"
  | "fireside-chair"
  | "carved-chair"
  | "magnifying-glass"
  | "goblet"
  | "shield"
  | "sword";

export type SurfaceName =
  | "boards"
  | "flagstones"
  | "poured-wall"
  | "frosted-floor"
  | "plaster"
  | "masonry"
  | "dressed-stone"
  | "oak"
  | "mahogany"
  | "walnut"
  | "worn-timber"
  | "brick"
  | "slate"
  | "bark"
  | "carpet"
  | "linen"
  | "leather"
  | "jacquard"
  | "board-marked"
  | "power-floated"
  | "shotcrete"
  | "velvet"
  | "veneer";

export type Wanted = {
  readonly models: readonly ModelName[];
  readonly surfaces: readonly SurfaceName[];
  /** the moonlit field outside the window */
  /** what is outside the window, by the name of its picture */
  readonly night: "night" | "heath" | false;
};

/** A photographed surface: its colour, its relief, and its finish (occlusion, roughness, metal). */
export type Surface = {
  readonly colour: THREE.Texture;
  readonly relief: THREE.Texture;
  readonly finish: THREE.Texture;
};

/** What each building is made of, so nothing is fetched for a room that is not in it. */
export function wantedFor(venue: VenueId): Wanted {
  const home: readonly ModelName[] = [
    "lounge-chair", "coffee-table", "cabinet", "tall-clock", "gilt-frame", "plant", "succulent",
    "books", "console", "boombox", "candelabra", "cup-and-saucer", "teapot", "side-table", "chest", "ukulele", "basket",
  ];
  const fireside: readonly SurfaceName[] = ["mahogany", "walnut", "worn-timber", "brick", "slate", "bark", "carpet", "linen", "leather"];
  switch (venue) {
    case "den":
      return { models: home, surfaces: ["boards", "plaster", ...fireside], night: "night" };
    case "library":
      return {
        models: [
          "tall-clock", "gilt-frame", "candelabra", "chest", "basket", "bust", "reading-chair", "fireside-chair",
          "carved-chair", "magnifying-glass", "goblet", "shield", "sword",
        ],
        surfaces: ["flagstones", "masonry", "dressed-stone", "oak", "walnut", "worn-timber", "bark", "carpet", "linen"],
        night: "heath",
      };
    case "vault":
      return {
        models: ["steel-desk", "steel-stool", "security-camera", "extinguisher", "wall-clock"],
        surfaces: ["power-floated", "board-marked", "poured-wall", "worn-timber", "linen"],
        night: false,
      };
    case "seedbank":
      return {
        models: ["carton", "hand-truck", "fan", "caged-lamp"],
        surfaces: ["shotcrete", "frosted-floor", "poured-wall", "plaster", "worn-timber", "linen"],
        night: false,
      };
    case "cinema":
      return { models: ["cabinet", "chest", "projector", "plant"], surfaces: ["carpet", "jacquard", "velvet", "plaster", "mahogany", "veneer", "linen"], night: false };
  }
}

export type Scans = {
  /** a copy to place, standing on its own origin, `size` times life — or null if it never came */
  model(name: ModelName, size?: number | readonly [number, number, number]): THREE.Group | null;
  surface(name: SurfaceName): Surface | null;
  readonly night: THREE.Texture | null;
  dispose(): void;
};

/** World units to a metre. The eye is at 290, which is about a metre sixty. */
export const METRE = 181;

/** How long the curtain waits for anything at all before opening on what there is. */
export const PATIENCE = 20_000;

const inTime = <T,>(work: Promise<T>, signal: AbortSignal): Promise<T | null> =>
  new Promise((resolve) => {
    const give = () => resolve(null);
    if (signal.aborted) return give();
    signal.addEventListener("abort", give, { once: true });
    work.then(resolve, give);
  });

/** Fetched once more if the first try fails: one dropped packet is not a room without a sofa. */
async function bytes(url: string, signal: AbortSignal): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, { signal });
      if (!response.ok) throw new Error(`${response.status} ${url}`);
      return response;
    } catch (error) {
      if (attempt || signal.aborted) throw error;
    }
  }
}

async function picture(url: string, signal: AbortSignal, small: boolean): Promise<THREE.Texture> {
  const blob = await (await bytes(url, signal)).blob();
  // three flips images itself for a canvas but cannot for a bitmap: it is flipped as it is decoded
  const options: ImageBitmapOptions = { imageOrientation: "flipY", premultiplyAlpha: "none", colorSpaceConversion: "none" };
  let bitmap = await createImageBitmap(blob, options);
  if (small && bitmap.width > 512) {
    const half = await createImageBitmap(bitmap, { resizeWidth: bitmap.width / 2, resizeHeight: bitmap.height / 2, resizeQuality: "high" });
    bitmap.close();
    bitmap = half;
  }
  const texture = new THREE.Texture(bitmap);
  texture.flipY = false;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/** Halve a model's pictures: a phone has a quarter of the memory and a tenth of the screen. */
async function halve(texture: THREE.Texture) {
  const image = texture.image as ImageBitmap | undefined;
  if (!image || image.width <= 512) return;
  texture.image = await createImageBitmap(image, { resizeWidth: image.width / 2, resizeHeight: image.height / 2, resizeQuality: "high" });
  texture.needsUpdate = true;
  image.close?.();
}

/**
 * The models are packed to travel: positions as whole numbers in a box of
 * their own, attributes interleaved. The path tracer bakes every mesh into one
 * buffer where it stands, and a whole number has nowhere to put the answer —
 * so they are unpacked on arrival, into metres.
 */
function unpacked(mesh: THREE.Mesh): THREE.BufferGeometry {
  const packed = mesh.geometry;
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(packed.getIndex());
  for (const [name, size] of [["position", 3], ["normal", 3], ["uv", 2]] as const) {
    const from = packed.getAttribute(name);
    if (!from) continue;
    const to = new Float32Array(from.count * size);
    for (let i = 0; i < from.count; i++) {
      to[i * size] = from.getX(i);
      to[i * size + 1] = from.getY(i);
      if (size === 3) to[i * size + 2] = from.getZ(i);
    }
    geometry.setAttribute(name, new THREE.BufferAttribute(to, size));
  }
  return geometry.applyMatrix4(mesh.matrixWorld);
}

const mapsOf = (material: THREE.Material) =>
  Object.values(material).filter((value): value is THREE.Texture => (value as THREE.Texture | null)?.isTexture === true);

export async function loadScans(
  wanted: Wanted,
  {
    small = false,
    sharpness = 8,
    onProgress,
    signal,
  }: {
    /** halve every picture: phones */
    small?: boolean;
    /** anisotropic filtering, for surfaces seen edge-on: most of a floor */
    sharpness?: number;
    onProgress?: (done: number, of: number) => void;
    signal?: AbortSignal;
  } = {},
): Promise<Scans> {
  // both reasons to stop, in one signal: AbortSignal.any is newer than some of the phones this runs on
  const stopping = new AbortController();
  const stop = stopping.signal;
  const halt = () => stopping.abort();
  const late = setTimeout(halt, PATIENCE);
  if (signal?.aborted) halt();
  signal?.addEventListener("abort", halt, { once: true });
  const of = wanted.models.length + wanted.surfaces.length + (wanted.night ? 1 : 0);
  let done = 0;
  const counted = async <T,>(work: Promise<T>): Promise<T | null> => {
    const result = await inTime(work, stop);
    onProgress?.(++done, of);
    return result;
  };

  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const models = new Map<ModelName, THREE.Group>();
  const surfaces = new Map<SurfaceName, Surface>();
  let night: THREE.Texture | null = null;

  await Promise.all([
    ...wanted.models.map(async (name) => {
      const group = await counted(
        (async () => {
          const data = await (await bytes(`/room/models/${name}.glb`, stop)).arrayBuffer();
          const { scene } = await loader.parseAsync(data, "");
          const maps = new Set<THREE.Texture>();
          const group = new THREE.Group();
          scene.updateMatrixWorld(true);
          scene.traverse((object) => {
            const scanned = object as THREE.Mesh;
            if (!scanned.isMesh) return;
            const mesh = new THREE.Mesh(unpacked(scanned), scanned.material);
            mesh.name = scanned.name;
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            group.add(mesh);
            for (const map of mapsOf(mesh.material as THREE.Material)) maps.add(map);
          });
          for (const map of maps) map.anisotropy = Math.min(4, sharpness);
          if (small) await Promise.all([...maps].map(halve));
          return group;
        })(),
      );
      if (group) models.set(name, group);
    }),
    ...wanted.surfaces.map(async (name) => {
      const maps = await counted(
        Promise.all(["", "-relief", "-finish"].map((kind) => picture(`/room/surfaces/${name}${kind}.webp`, stop, small))),
      );
      if (!maps) return;
      for (const map of maps) {
        map.wrapS = map.wrapT = THREE.RepeatWrapping;
        map.anisotropy = sharpness;
      }
      const [colour, relief, finish] = maps as [THREE.Texture, THREE.Texture, THREE.Texture];
      colour.colorSpace = THREE.SRGBColorSpace;
      surfaces.set(name, { colour, relief, finish });
    }),
    ...(wanted.night
      ? [
          counted(picture(`/room/${wanted.night}.webp`, stop, false)).then((texture) => {
            if (texture) texture.colorSpace = THREE.SRGBColorSpace;
            night = texture;
          }),
        ]
      : []),
  ]);
  clearTimeout(late);
  signal?.removeEventListener("abort", halt);

  return {
    model(name, size = 1) {
      const model = models.get(name)?.clone();
      if (!model) return null;
      const [x, y, z] = typeof size === "number" ? [size, size, size] : size;
      model.scale.set(x * METRE, y * METRE, z * METRE);
      return model;
    },
    surface: (name) => surfaces.get(name) ?? null,
    get night() {
      return night;
    },
    dispose() {
      for (const model of models.values()) {
        model.traverse((object) => {
          const mesh = object as THREE.Mesh;
          if (!mesh.isMesh) return;
          mesh.geometry.dispose();
          for (const map of mapsOf(mesh.material as THREE.Material)) map.dispose();
          (mesh.material as THREE.Material).dispose();
        });
      }
      for (const surface of surfaces.values()) for (const map of Object.values(surface)) map.dispose();
      night?.dispose();
    },
  };
}

/** No scans at all: what a room is built from before any arrive, and in tests. */
export const NO_SCANS: Scans = { model: () => null, surface: () => null, night: null, dispose() {} };
