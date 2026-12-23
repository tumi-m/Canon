import * as THREE from "three";

/**
 * A piece of furniture in somebody's arms.
 *
 * The room's shadows are drawn once and kept (scene.ts), because nothing that
 * throws one ever moved. While a thing is being carried it throws none: one
 * drawn every frame costs the whole room every frame, and one that was not
 * would lie on the floor where the thing used to be. It is lit a stop brighter
 * instead, which says it is up off the floor and in hand. The moment it is put
 * down everything is drawn again, once.
 *
 * The number of lamps in the room, and of shadows, never changes: that is
 * written into every shader there is, and changing it means waiting for all of
 * them to be built again.
 */
export type Arms = {
  /** what is being carried, or null. says whether that is a change */
  take(thing: THREE.Object3D | null): boolean;
  /** has it gone anywhere since this was last asked? */
  moved(): boolean;
  /** before a frame is drawn. `somewhere` is a buffer nobody is looking at yet */
  ready(somewhere: THREE.WebGLRenderTarget): void;
  /** the room has been photographed again for its reflections, or a cover has arrived */
  relit(): void;
  /** draw every shadow again */
  settle(): void;
  /**
   * The room is about to be photographed for its reflections, from one place in
   * the middle of it, and somebody may have stood the clock there: a picture
   * from the inside of a clock is black, and so then is the shine on
   * everything. Whatever is there is left out of the picture. Its shadow is
   * not, and nor is the light of its lamp.
   */
  aside(things: Iterable<THREE.Object3D>, eye: THREE.Vector3, somewhere: THREE.WebGLRenderTarget, photograph: () => void): void;
  /** a material that is going */
  forget(material: THREE.Material): void;
  dispose(): void;
};

/** How much more light there is on it. */
const STOP = 2;
/** How near the lens is in the way, and how far below it a thing can stop and not be. */
const NEAR = 60;
const BELOW = 20;

type Lamp = THREE.Light<THREE.LightShadow>;
type Lit = THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;

export function createArms(renderer: THREE.WebGLRenderer, scene: THREE.Scene): Arms {
  /** each material a stop brighter, made the first time it is picked up and kept: a sofa is moved more than once */
  const brighter = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  let held: { readonly thing: THREE.Object3D; readonly parts: readonly { mesh: Lit; material: THREE.MeshStandardMaterial; casts: boolean }[]; readonly lamps: readonly Lamp[] } | null = null;
  /** its own lamps have had their shadows drawn without the rest of the room */
  let alone = true;
  const was = new THREE.Matrix4();
  /** draws shadows and nothing else: it is a long way off, looking at nothing */
  const blind = new THREE.PerspectiveCamera(1, 1, 1, 2);
  blind.position.y = 1e6;

  const lampsUnder = (root: THREE.Object3D) => {
    const lamps: Lamp[] = [];
    root.traverse((o) => void ((o as THREE.Light).isLight && o.castShadow && lamps.push(o as Lamp)));
    return lamps;
  };

  /* The same shader as the one it is a copy of, or picking up a sofa would be
     a wait. three does not copy what a material has to say to its shader. */
  const lit = (material: THREE.MeshStandardMaterial) => {
    const copy = brighter.get(material) ?? material.clone();
    brighter.set(material, copy);
    // copied again each time: it may have changed since
    copy.copy(material);
    copy.color.multiplyScalar(STOP);
    const [from, to] = [material, copy] as (THREE.MeshStandardMaterial & { defines?: Record<string, string> })[];
    to!.defines = { ...from!.defines };
    copy.onBeforeCompile = material.onBeforeCompile;
    copy.customProgramCacheKey = material.customProgramCacheKey;
    copy.needsUpdate = true;
    return copy;
  };

  /** every shadow that is due, and no picture */
  const shade = (somewhere: THREE.WebGLRenderTarget) => {
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(somewhere);
    renderer.render(scene, blind);
    renderer.setRenderTarget(before);
  };

  const settle = () => {
    for (const lamp of lampsUnder(scene)) lamp.shadow.autoUpdate = !held?.lamps.includes(lamp);
    renderer.shadowMap.needsUpdate = true;
  };

  return {
    take(thing) {
      if ((held?.thing ?? null) === thing) return false;
      for (const { mesh, material, casts } of held?.parts ?? []) {
        mesh.material = material;
        mesh.castShadow = casts;
      }
      held = null;
      if (thing) {
        const parts: Lit[] = [];
        thing.traverse((o) => void ((o as Lit).isMesh && (o as Lit).material?.isMeshStandardMaterial && parts.push(o as Lit)));
        const lamps = lampsUnder(thing);
        held = { thing, lamps, parts: parts.map((mesh) => ({ mesh, material: mesh.material, casts: mesh.castShadow })) };
        for (const mesh of parts) {
          // a bulb is as bright as it is
          if (!mesh.material.userData["source"]) mesh.material = lit(mesh.material);
          mesh.castShadow = false;
        }
        alone = !lamps.length;
        thing.updateWorldMatrix(true, false);
        was.copy(thing.matrixWorld);
      }
      settle();
      return true;
    },
    moved() {
      if (!held) return false;
      held.thing.updateWorldMatrix(true, false);
      if (was.equals(held.thing.matrixWorld)) return false;
      was.copy(held.thing.matrixWorld);
      return true;
    },
    ready(somewhere) {
      if (!held?.lamps.length) return;
      /* A lamp goes on shining while it is carried, and what shapes its light is
         its own shade and the table under it: they are all the shadow it has,
         until it is put down and can see the room again. */
      if (!alone) {
        alone = true;
        const others: THREE.Object3D[] = [];
        scene.traverse((o) => void ((o as THREE.Mesh).isMesh && o.castShadow && others.push(o)));
        const every = lampsUnder(scene);
        for (const mesh of others) mesh.castShadow = false;
        for (const { mesh, casts } of held.parts) mesh.castShadow = casts;
        for (const lamp of every) lamp.shadow.autoUpdate = held.lamps.includes(lamp);
        renderer.shadowMap.needsUpdate = true;
        shade(somewhere);
        for (const { mesh } of held.parts) mesh.castShadow = false;
        for (const mesh of others) mesh.castShadow = true;
        settle();
      }
      for (const lamp of held.lamps) {
        lamp.updateWorldMatrix(true, false);
        lamp.shadow.updateMatrices(lamp);
      }
    },
    relit() {
      for (const [material, copy] of brighter) {
        const { envMap, map } = material as THREE.MeshStandardMaterial;
        Object.assign(copy, { envMap, map });
      }
    },
    settle,
    aside(things, eye, somewhere, photograph) {
      const out: THREE.Object3D[] = [];
      const box = new THREE.Box3();
      for (const thing of things) {
        box.setFromObject(thing).expandByVector(new THREE.Vector3(NEAR, BELOW, NEAR));
        if (!box.containsPoint(eye)) continue;
        // only what is drawn of it: take a lamp out of the room and every shader is built again
        thing.traverse((o) => void ((o as THREE.Mesh).isMesh && o.visible && out.push(o)));
      }
      // shadows are drawn with the first picture taken, so they are drawn now, while it is still there
      if (out.length) shade(somewhere);
      for (const mesh of out) mesh.visible = false;
      photograph();
      for (const mesh of out) mesh.visible = true;
    },
    forget(material) {
      brighter.get(material)?.dispose();
      brighter.delete(material);
    },
    dispose() {
      for (const copy of brighter.values()) copy.dispose();
      brighter.clear();
    },
  };
}
