import * as THREE from "three";
import { isDraft } from "@/lib/drafts";
import type { Entry } from "@/lib/schema";
import { draw as spineOf } from "@/lib/spine";
import { thumbnailForEntry } from "@/lib/youtube";
import { finished, put, slab, turned, weld } from "./joinery";
import { METRE, type Scans } from "./scans";
import { cardTexture, pictureTexture, printCover, type Printed } from "./textures";

/**
 * A piece that is not on a shelf, because somebody put it where they wanted
 * it: its case on a small wooden stand, or a print of it in a slim frame on
 * the wall.
 *
 * Each is one object with its origin where it touches the room — the middle
 * of its foot, or the middle of its back — so putting it somewhere is setting
 * its position and which way it is turned, and nothing else. They are made one
 * at a time while the room is up, and what one leaves behind when it goes is
 * nothing.
 */
export type Piece = {
  readonly entry: Entry;
  readonly mount: "stand" | "wall";
  readonly object: THREE.Group;
  /** what its artwork is printed on: a drawn cover until `paint` is given the picture */
  readonly material: THREE.MeshStandardMaterial;
  /** the case itself, or the print itself, without what holds it up: what somebody takes in their hand */
  readonly print: THREE.Mesh;
  readonly size: { readonly width: number; readonly height: number; readonly depth: number };
  paint(image?: HTMLImageElement): THREE.Texture;
  /** what is made for it alone */
  readonly own: readonly THREE.Material[];
  /** all of that, and its shapes; nothing it shares with the rest of the room */
  dispose(): void;
};

/** What the room already has to hand, for making them the way it makes the rest. */
export type Bench = {
  readonly scans: Scans;
  readonly keep: <T extends { dispose(): void }>(thing: T) => T;
  /** how many pixels to print with: see printCover */
  readonly fine: number;
  /** a case with its band on, from the same print as the ones on the shelves */
  banded(width: number, height: number, depth: number, print: Printed, sides: THREE.Material, front: THREE.Material): THREE.Mesh;
  /** a print, lit and shining as the rest of them are */
  readonly printed: THREE.MeshPhysicalMaterialParameters;
  weaveAt(width: number, height: number): THREE.Texture | null;
  /** the cloth a case is bound in, and the walnut a frame is cut from */
  readonly binding: THREE.Material;
  readonly walnut: THREE.Material;
};

/** The case on a stand, and how far it leans back on it. With the stand it is 110 by 150 and 44 front to back, near enough. */
export const STOOD = { width: 104, height: 138, depth: 22, lean: 0.14 } as const;
/** What the case stands on: no deeper than it has to be, because a mantel is not deep. */
export const FOOT = { width: 82, depth: 44 } as const;
/** The print in a frame, moulding and all. */
export const HUNG = { width: 130, height: 180, depth: 12, moulding: 8 } as const;

/** Oak where the building has oak. Where it has not, the nearest thing to it that it does have, stained the same. */
const oaks = new WeakMap<Bench, THREE.Material>();
function oakOf(of: Bench): THREE.Material {
  const { scans, keep } = of;
  const made = oaks.get(of);
  if (made) return made;
  const wood = (["oak", "walnut", "veneer", "mahogany", "worn-timber"] as const).find((name) => scans.surface(name)) ?? "oak";
  const oak = keep(finished(scans, wood, { colour: "#8a5f38", rough: 0.72, relief: 0.8 }));
  oaks.set(of, oak);
  return oak;
}

/** What is only its own goes with it: its shapes, and whatever it is printed on. */
function gone(object: THREE.Object3D, own: readonly THREE.MeshStandardMaterial[]) {
  object.removeFromParent();
  object.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
  for (const material of own) {
    material.map?.dispose();
    material.dispose();
  }
}

/** Something turned, with its grain running up it and not once round it. */
function spindle(profile: readonly (readonly [number, number])[], radius: number, sides = 18): THREE.BufferGeometry {
  const geometry = turned(profile, sides);
  const uv = geometry.getAttribute("uv") as THREE.BufferAttribute;
  const long = profile[profile.length - 1]![1] - profile[0]![1];
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * Math.PI * 2 * radius) / METRE, (uv.getY(i) * long) / METRE);
  return geometry;
}

/**
 * On something level: the case, leaning back on two turned prongs, with its
 * foot behind a lip. The stand is the kind a plate is shown on.
 */
export function onStand(of: Bench, entry: Entry): Piece {
  const { width: w, height: h, depth: d, lean } = STOOD;
  const oak = oakOf(of);
  const object = new THREE.Group();

  // two boards, the upper one a finger smaller all round, on four little turned feet, which come out of the lathe a hair longer than they were drawn
  const TOP = 14;
  const [across, deep] = [FOOT.width, FOOT.depth];
  object.add(put(slab(across, 5, deep, { ease: 2 }), oak, 0, 6.5, 0), put(slab(across - 6, 5.4, deep - 4, { ease: 2.2 }), oak, 0, TOP - 2.7, 0));
  for (const x of [-1, 1]) for (const z of [-1, 1]) object.add(put(spindle([[0, 0], [4.6, 0], [6, 1.8], [5.4, 3.6], [4, 4.6], [0, 4.6]], 5), oak, x * (across / 2 - 9), 0.15, z * (deep / 2 - 8)));

  /* Where the case stands: its foot is flat on the board along its back edge,
     and everything about it is measured up the lean from there. */
  const up = new THREE.Vector3(0, Math.cos(lean), -Math.sin(lean));
  const out = new THREE.Vector3(0, Math.sin(lean), Math.cos(lean));
  const heel = new THREE.Vector3(0, TOP, -7);
  object.add(put(slab(across - 6, 10, 4.6, { ease: 2 }), oak, 0, TOP + 2.4, heel.z + 1 + d * Math.cos(lean) + 2.4));
  for (const x of [-25, 25]) {
    const prong = put(spindle([[0, 0], [4, 0], [4.4, 5], [3, 9], [3.2, 13], [4.3, 26], [3.4, 52], [2.9, 66], [4, 69], [4, 71.5], [2.6, 74], [3.6, 79], [2.6, 84], [0, 85.5]], 4), oak);
    prong.position.copy(heel).addScaledVector(out, -4.5).addScaledVector(up, -2.5).setX(x);
    prong.rotation.x = -lean;
    object.add(prong);
  }
  weld(object);

  const print = printCover(spineOf(entry), { high: (100 * h) / w, photo: !!thumbnailForEntry(entry), draft: isDraft(entry), fine: of.fine });
  const material = new THREE.MeshPhysicalMaterial({
    ...of.printed,
    map: print.paint(),
    roughness: 0.62,
    normalMap: of.weaveAt(w, h),
    normalScale: new THREE.Vector2(0.35, 0.35),
  });
  const box = of.banded(w, h, d, print, of.binding, material);
  box.position.copy(heel).addScaledVector(out, d / 2 + 1).addScaledVector(up, h / 2);
  box.rotation.x = -lean;
  object.add(box);

  return { entry, mount: "stand", object, material, print: box, size: { width: w, height: h, depth: d }, paint: print.paint, own: [material], dispose: () => gone(object, [material]) };
}

/** On a wall: a print of it behind glass in a slim walnut frame, with its why on a card tucked into the corner. */
export function onWall(of: Bench, entry: Entry): Piece {
  const { width, height, depth, moulding: m } = HUNG;
  const [w, h] = [width - m * 2, height - m * 2];
  const object = new THREE.Group();
  for (const s of [-1, 1]) {
    // it stands a hair off the wall, as anything on a nail does
    object.add(put(slab(m, height, depth - 1, { ease: 2.2 }), of.walnut, s * (width / 2 - m / 2), 0, depth / 2 + 0.5));
    object.add(put(slab(w + 2, m, depth - 1.2, { ease: 2.2 }), of.walnut, 0, s * (height / 2 - m / 2), depth / 2 + 0.4));
    // and steps down to the glass
    object.add(put(slab(2.4, h, 6, { ease: 0.8 }), of.walnut, s * (w / 2 - 1), 0, 6));
    object.add(put(slab(w - 3, 2.4, 6, { ease: 0.8 }), of.walnut, 0, s * (h / 2 - 1), 5.9));
  }
  // the board behind the print: what throws the shadow of the middle of it
  object.add(put(slab(w + 2, h + 2, 3, { ease: 0.5 }), of.walnut, 0, 0, 2.4));
  weld(object);

  const paint = (image?: HTMLImageElement) => pictureTexture(spineOf(entry), { aspect: w / h, image, fine: of.fine });
  const material = new THREE.MeshPhysicalMaterial({ ...of.printed, map: paint(), roughness: 0.7, clearcoat: 0.7, clearcoatRoughness: 0.04 });
  const face = put(new THREE.PlaneGeometry(w, h), material, 0, 0, 5.2);
  face.castShadow = false;
  object.add(face);

  const why = new THREE.MeshStandardMaterial({ map: cardTexture(entry.why), roughness: 0.85, side: THREE.DoubleSide });
  const wide = 54;
  const card = put(new THREE.PlaneGeometry(wide, wide * 0.625), why, w / 2 - wide / 2 - 1.5, -h / 2 + wide * 0.27, 8.6);
  card.rotation.set(-0.05, 0, 0.035);
  object.add(card);

  return { entry, mount: "wall", object, material, print: face, size: { width: w, height: h, depth: 0 }, paint, own: [material, why], dispose: () => gone(object, [material, why]) };
}
