import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { METRE, type Scans, type SurfaceName } from "./scans";

/**
 * Making things out of photographed materials.
 *
 * Two habits do most of the work of not looking like a drawing. Everything is
 * cut to a real scale — a brick is a brick's length on a chimney and on a
 * hearth, because every piece carries its uvs in metres rather than nought to
 * one. And nothing has a perfectly sharp edge: a plank's arris is rounded by a
 * few millimetres, which is the part of it that catches the lamp.
 */

/**
 * For each photograph, how many metres of the real thing it covers, and the
 * colour it averages out at (scripts/room-assets.mjs brings them all to one
 * brightness, and prints these).
 */
const SURFACE: Record<SurfaceName, { readonly tile: number; readonly average: readonly [number, number, number] }> = {
  // boards and stone are laid a little larger than life: this is a big room
  boards: { tile: 2.4, average: [0.329, 0.196, 0.135] },
  flagstones: { tile: 2.6, average: [0.297, 0.205, 0.142] },
  "poured-wall": { tile: 2.71, average: [0.233, 0.22, 0.185] },
  "frosted-floor": { tile: 3, average: [0.219, 0.221, 0.209] },
  plaster: { tile: 1.6, average: [0.228, 0.219, 0.202] },
  // big squared blocks, five courses to the picture
  masonry: { tile: 2.2, average: [0.25, 0.216, 0.175] },
  "dressed-stone": { tile: 1.7, average: [0.247, 0.216, 0.183] },
  oak: { tile: 1.1, average: [0.29, 0.207, 0.143] },
  mahogany: { tile: 1.5, average: [0.386, 0.179, 0.14] },
  walnut: { tile: 0.9, average: [0.312, 0.201, 0.135] },
  "worn-timber": { tile: 1, average: [0.352, 0.19, 0.131] },
  brick: { tile: 1.35, average: [0.309, 0.199, 0.166] },
  slate: { tile: 1.6, average: [0.291, 0.201, 0.202] },
  bark: { tile: 0.6, average: [0.246, 0.218, 0.166] },
  carpet: { tile: 0.6, average: [0.234, 0.218, 0.196] },
  linen: { tile: 0.42, average: [0.22, 0.22, 0.22] },
  leather: { tile: 0.42, average: [0.313, 0.199, 0.154] },
  "board-marked": { tile: 1.8, average: [0.233, 0.218, 0.2] },
  "power-floated": { tile: 4, average: [0.224, 0.22, 0.211] },
  // woven at the size of a wall covering, not of a cushion
  jacquard: { tile: 1.25, average: [0.22, 0.22, 0.22] },
  velvet: { tile: 0.5, average: [0.22, 0.22, 0.22] },
  veneer: { tile: 1.35, average: [0.408, 0.174, 0.121] },
  "rock-face": { tile: 2.7, average: [0.236, 0.217, 0.203] },
};

export type Finish = {
  /** the colour it is, seen whole and in white light: the photograph supplies the variation round it */
  readonly colour: THREE.ColorRepresentation;
  /** use this picture for the colour, keeping the surface's relief and finish */
  readonly pattern?: THREE.Texture;
  /** how deep the relief reads: 1 is as photographed */
  readonly relief?: number;
  /** scales the photographed roughness: under 1 is polished */
  readonly rough?: number;
  readonly metal?: number;
  /** how large it is cut, against life: under 1 for the fine stuff that goes on small things */
  readonly scale?: number;
  readonly extra?: THREE.MeshPhysicalMaterialParameters;
};

/** A material cut from a photographed surface, for geometry whose uvs are in metres. */
export function finished(scans: Scans, name: SurfaceName, f: Finish): THREE.MeshStandardMaterial {
  const surface = scans.surface(name);
  const physical = f.extra && Object.keys(f.extra).some((k) => /^(sheen|clearcoat|specular|ior)/.test(k));
  const Material = physical ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
  const colour = new THREE.Color(f.pattern ? "#ffffff" : f.colour);
  if (!surface) {
    // the photograph never arrived: paint
    return new Material({
      map: f.pattern ?? null,
      color: colour,
      roughness: Math.min(1, 0.8 * (f.rough ?? 1)),
      metalness: f.metal ?? 0,
      ...f.extra,
    });
  }
  const { tile, average } = SURFACE[name];
  for (const map of [surface.colour, surface.relief, surface.finish]) map.repeat.setScalar(1 / (tile * (f.scale ?? 1)));
  if (!f.pattern) colour.setRGB(colour.r / average[0], colour.g / average[1], colour.b / average[2]);
  const depth = f.relief ?? 1;
  return new Material({
    map: f.pattern ?? surface.colour,
    color: colour,
    normalMap: surface.relief,
    normalScale: new THREE.Vector2(depth, depth),
    aoMap: surface.finish,
    roughnessMap: surface.finish,
    roughness: f.rough ?? 1,
    metalnessMap: f.metal === undefined ? null : surface.finish,
    metalness: f.metal ?? 0,
    ...f.extra,
  });
}

type Axis = "x" | "y" | "z";
const AXES = ["x", "y", "z"] as const;

/** Where in the tree a plank was cut from: no two are the same stretch of grain. */
let cut = 0;
/** Start the saw from the same end every time a room is built, so it is the same room. */
export const newBatch = () => void (cut = 0);

/**
 * A plank, a post, a slab: a box with its edges eased and its grain running
 * along its length. Every photographed timber has its grain up the picture.
 */
export function slab(
  w: number,
  h: number,
  d: number,
  {
    ease = 2.2,
    grain,
    at,
  }: {
    /** how far its edges are rounded over */
    ease?: number;
    grain?: Axis;
    /** where it will stand, if its pattern has to line up with its neighbours': brickwork, a rug */
    at?: readonly [number, number, number];
  } = {},
): THREE.BufferGeometry {
  const size = { x: w, y: h, z: d };
  const radius = Math.min(ease, w / 2.2, h / 2.2, d / 2.2);
  const geometry = new RoundedBoxGeometry(w, h, d, radius > 6 ? 4 : 1, radius);
  const along = grain ?? AXES.reduce((a, b) => (size[b] > size[a] ? b : a));
  const position = geometry.getAttribute("position");
  const uv = geometry.getAttribute("uv") as THREE.BufferAttribute;
  const perSide = position.count / 6; // +x, −x, +y, −y, +z, −z
  cut++;
  const [du, dv] = at ? [0, 0] : [(cut * 0.618) % 1, (cut * 0.755) % 1];
  const [ax, ay, az] = at ?? [0, 0, 0];
  for (let i = 0; i < position.count; i++) {
    const facing = AXES[Math.floor(i / perSide / 2)]!;
    const [a, b] = AXES.filter((axis) => axis !== facing) as [Axis, Axis];
    // on the end grain there is no length to follow: any two axes will do
    const v = along === facing ? b : along;
    const u = v === a ? b : a;
    const read = { x: position.getX(i) + ax, y: position.getY(i) + ay, z: position.getZ(i) + az };
    uv.setXY(i, read[u] / METRE + du, read[v] / METRE + dv);
  }
  return geometry;
}

/** A flat stretch of wall or floor, its uvs in metres from `from`, so neighbours line up. */
export function sheet(w: number, h: number, from: [number, number] = [0, 0]): THREE.PlaneGeometry {
  const geometry = new THREE.PlaneGeometry(w, h);
  const uv = geometry.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (from[0] + uv.getX(i) * w) / METRE, (from[1] + uv.getY(i) * h) / METRE);
  return geometry;
}

/** Something turned on a lathe: pairs of radius and height, from the bottom up. */
export function turned(profile: readonly (readonly [number, number])[], sides = 40): THREE.LatheGeometry {
  // a curve through the points, not a cone between each pair
  const curve = new THREE.SplineCurve(profile.map(([r, y]) => new THREE.Vector2(r, y)));
  return new THREE.LatheGeometry(curve.getPoints(profile.length * 5).map((p) => new THREE.Vector2(Math.max(0, p.x), p.y)), sides);
}

/** A round thing — a log, a rod — with its uvs in metres and its bark running along it. */
export function rod(radius: number, length: number, sides = 16, taper = 1): THREE.CylinderGeometry {
  const geometry = new THREE.CylinderGeometry(radius * taper, radius, length, sides);
  const uv = geometry.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * radius * Math.PI * 2) / METRE, (uv.getY(i) * length) / METRE);
  return geometry;
}

/**
 * The layer for shade that is painted on: drawn in the picture and nowhere
 * else, not when it is asked how far away things are, or what they reflect.
 */
export const PAINTED = 2;

/** Placed, and in the light like everything else. */
export function put(geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Pieces fixed to one another for good, in the same material, become one piece.
 *
 * Everything solid is drawn twice a frame, once for its depth, so four strips
 * of a picture frame are eight drawings and one frame is two. Only what will
 * never move again may go in: a piece that is pressed (it carries `userData`)
 * or has something hanging from it is left as it was.
 */
export function weld(into: THREE.Object3D, pieces: readonly THREE.Object3D[] = into.children): void {
  const alike = new Map<string, THREE.Mesh<THREE.BufferGeometry, THREE.Material>[]>();
  for (const piece of pieces) {
    const mesh = piece as THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
    if (!mesh.isMesh || mesh.children.length || Array.isArray(mesh.material) || Object.keys(mesh.userData).length) continue;
    const key = [mesh.material.uuid, mesh.castShadow, mesh.receiveShadow, mesh.renderOrder, Object.keys(mesh.geometry.attributes).sort()].join();
    alike.set(key, [...(alike.get(key) ?? []), mesh]);
  }
  into.updateWorldMatrix(true, false);
  const home = into.matrixWorld.clone().invert();
  for (const meshes of alike.values()) {
    const [first] = meshes;
    if (!first || meshes.length < 2) continue;
    const moved = meshes.map((mesh) => {
      mesh.updateWorldMatrix(true, false);
      const flat = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
      return flat.applyMatrix4(mesh.matrixWorld.clone().premultiply(home));
    });
    const whole = put(mergeGeometries(moved)!, first.material);
    [whole.castShadow, whole.receiveShadow, whole.renderOrder] = [first.castShadow, first.receiveShadow, first.renderOrder];
    for (const geometry of moved) geometry.dispose();
    for (const mesh of meshes) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
    }
    into.add(whole);
  }
}
