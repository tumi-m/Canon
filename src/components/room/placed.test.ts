import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import { getCanon } from "@/lib/canon";
import { HUNG, onStand, onWall, STOOD, type Bench } from "./placed";
import { NO_SCANS } from "./scans";

// there is nothing here to draw on, and what is drawn is not what is being asked
vi.mock("./textures", () => {
  const paint = () => new THREE.Texture();
  return { cardTexture: paint, pictureTexture: paint, printCover: () => ({ paint, dyes: [], band: 0 }) };
});
vi.mock("./joinery", async (real) => ({ ...(await real<typeof import("./joinery")>()), finished: () => new THREE.MeshStandardMaterial() }));

const entry = getCanon("tumelo")!.entries[0]!;
const kept: { dispose(): void }[] = [];
const bench: Bench = {
  scans: NO_SCANS,
  keep: (thing) => (kept.push(thing), thing),
  fine: 1,
  banded: (width, height, depth, _print, sides, front) => new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), sides).add(new THREE.Mesh(new THREE.PlaneGeometry(width, height), front)) as THREE.Mesh,
  printed: {},
  weaveAt: () => null,
  binding: new THREE.MeshStandardMaterial(),
  walnut: new THREE.MeshStandardMaterial(),
};
const extent = (object: THREE.Object3D) => {
  object.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(object, true);
  return { min: box.min, max: box.max, size: box.getSize(new THREE.Vector3()) };
};
const meshes = (object: THREE.Object3D) => {
  const all: THREE.Mesh[] = [];
  object.traverse((o) => void ((o as THREE.Mesh).isMesh && all.push(o as THREE.Mesh)));
  return all;
};

describe("a piece on a stand", () => {
  const { object } = onStand(bench, entry);
  const { min, max, size } = extent(object);

  it("touches what it stands on with its foot, and nothing of it goes through", () => {
    expect(min.y).toBeCloseTo(0, 1);
    expect(Math.abs(min.x + max.x)).toBeLessThan(0.5);
  });

  it("is the size the room keeps for it", () => {
    expect(size.x).toBeLessThanOrEqual(110);
    expect(Math.abs(size.y - 150)).toBeLessThan(6);
    // it can lean a little further back than its foot goes, and no more than that
    expect(max.z).toBeLessThanOrEqual(22.5);
    expect(min.z).toBeGreaterThan(-31);
  });

  it("leans back, and faces the way it is turned", () => {
    const front = meshes(object).find((m) => m.geometry.type === "PlaneGeometry")!;
    const out = new THREE.Vector3(0, 0, 1).transformDirection(front.matrixWorld);
    expect(out.z).toBeGreaterThan(0.95);
    expect(Math.asin(out.y)).toBeCloseTo(STOOD.lean, 5);
  });
});

describe("a piece on a wall", () => {
  const { object } = onWall(bench, entry);
  const { min, max } = extent(object);

  it("hangs by the middle of its back, with none of it in the wall", () => {
    expect(min.z).toBeGreaterThanOrEqual(0);
    expect(max.z).toBeLessThan(HUNG.depth + 1);
    expect(max.x).toBeCloseTo(HUNG.width / 2, 1);
    expect(min.x).toBeCloseTo(-HUNG.width / 2, 1);
    expect(max.y).toBeCloseTo(HUNG.height / 2, 1);
    expect(min.y).toBeCloseTo(-HUNG.height / 2, 1);
  });
});

describe("taking one away again", () => {
  it.each([["stand", onStand], ["wall", onWall]] as const)("leaves nothing of a piece on a %s, and everything it shared", (_, make) => {
    const room = new THREE.Scene();
    const piece = make(bench, entry);
    room.add(piece.object);
    const gone = new Set<unknown>();
    const shapes = meshes(piece.object).map((m) => m.geometry);
    const shared = [bench.binding, bench.walnut, ...(kept as unknown as THREE.Material[])];
    const own = piece.own as readonly THREE.MeshStandardMaterial[];
    for (const thing of [...shapes, ...own, ...own.map((m) => m.map!), ...shared]) thing.addEventListener("dispose", () => gone.add(thing));
    piece.dispose();
    expect(room.children).toEqual([]);
    for (const thing of [...shapes, ...own, ...own.map((m) => m.map!)]) expect(gone.has(thing)).toBe(true);
    for (const thing of shared) expect(gone.has(thing)).toBe(false);
  });

  it("stains the oak once, however many stands there are", () => {
    const before = kept.length;
    onStand(bench, entry);
    onStand(bench, entry);
    expect(kept.length).toBe(before);
  });
});
