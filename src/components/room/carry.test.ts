import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createArms } from "./carry";
import { put } from "./joinery";
import { bareLamp } from "./light";

/** enough of a renderer to be asked for shadows, noting what would have thrown one each time it drew */
function room() {
  const scene = new THREE.Scene();
  const cloth = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.2, 0.3, 0.4) });
  const said = () => {};
  cloth.onBeforeCompile = said;
  Object.assign(cloth, { defines: { STANDARD: "", ROOM_LIGHT: "" } });
  const bulb = new THREE.MeshStandardMaterial();
  bulb.userData["source"] = true;

  const table = new THREE.Group();
  const top = put(new THREE.BoxGeometry(), cloth);
  const glow = new THREE.Mesh(new THREE.BoxGeometry(), bulb);
  const lamp = bareLamp({ colour: "#ffffff", candela: 1, at: new THREE.Vector3(0, 50, 0), size: 1 });
  table.add(top, glow, lamp);
  const wall = put(new THREE.BoxGeometry(), cloth);
  const fire = bareLamp({ colour: "#ffffff", candela: 1, at: new THREE.Vector3(), size: 1 });
  scene.add(table, wall, fire);

  const drawn: { threw: THREE.Object3D[]; redrew: THREE.Object3D[] }[] = [];
  const renderer = {
    shadowMap: { needsUpdate: false },
    getRenderTarget: () => null,
    setRenderTarget() {},
    render() {
      const threw: THREE.Object3D[] = [];
      const redrew: THREE.Object3D[] = [];
      scene.traverse((o) => {
        if ((o as THREE.Mesh).isMesh && o.castShadow) threw.push(o);
        if ((o as THREE.PointLight).isLight && (o as THREE.PointLight).shadow.autoUpdate) redrew.push(o);
      });
      drawn.push({ threw, redrew });
      this.shadowMap.needsUpdate = false;
    },
  };
  const arms = createArms(renderer as unknown as THREE.WebGLRenderer, scene);
  return { arms, renderer, drawn, scene, table, top, glow, lamp, wall, fire, cloth, bulb, somewhere: null as unknown as THREE.WebGLRenderTarget };
}

describe("something being carried", () => {
  it("is a stop brighter by the same shader, and leaves everything else of its stuff alone", () => {
    const { arms, table, top, glow, wall, cloth, bulb } = room();
    expect(arms.take(table)).toBe(true);
    expect(top.material).not.toBe(cloth);
    const held = top.material as THREE.MeshStandardMaterial & { defines: object };
    expect(held.color.r).toBeCloseTo(0.4);
    expect(held.onBeforeCompile).toBe(cloth.onBeforeCompile);
    expect(held.defines).toEqual((cloth as typeof held).defines);
    expect(glow.material).toBe(bulb);
    expect(wall.material).toBe(cloth);
    expect(cloth.color.r).toBeCloseTo(0.2);
  });

  it("throws no shadow until it is put down, and then is exactly as it was", () => {
    const { arms, renderer, table, top, glow, wall, cloth } = room();
    arms.take(table);
    expect([top.castShadow, wall.castShadow]).toEqual([false, true]);
    expect(renderer.shadowMap.needsUpdate).toBe(true);
    renderer.shadowMap.needsUpdate = false;
    expect(arms.take(table)).toBe(false);
    expect(arms.take(null)).toBe(true);
    expect([top.castShadow, glow.castShadow, wall.castShadow]).toEqual([true, false, true]);
    expect(top.material).toBe(cloth);
    expect(renderer.shadowMap.needsUpdate).toBe(true);
    expect(arms.take(null)).toBe(false);
  });

  it("keeps its lamp lit, shaped by its own table and by nothing it has been carried away from", () => {
    const { arms, drawn, somewhere, table, top, wall, lamp, fire } = room();
    arms.take(table);
    arms.ready(somewhere);
    arms.ready(somewhere);
    expect(drawn).toEqual([{ threw: [top], redrew: [lamp] }]);
    // and after that the rest of the room is drawn without it
    expect([top.castShadow, wall.castShadow]).toEqual([false, true]);
    expect([lamp.shadow.autoUpdate, fire.shadow.autoUpdate]).toEqual([false, true]);
    table.position.set(300, 0, -40);
    arms.ready(somewhere);
    expect(new THREE.Vector3().setFromMatrixPosition(lamp.shadow.matrix).toArray()).toEqual([-300, -50, 40]);
    arms.take(null);
    expect([lamp.shadow.autoUpdate, fire.shadow.autoUpdate]).toEqual([true, true]);
  });

  it("knows when it has gone somewhere", () => {
    const { arms, table } = room();
    expect(arms.moved()).toBe(false);
    arms.take(table);
    expect(arms.moved()).toBe(false);
    table.rotation.y = 0.3;
    expect(arms.moved()).toBe(true);
    expect(arms.moved()).toBe(false);
  });

  it("steps out of the way of the lens, with its shadow and its light left where they were", () => {
    const { arms, drawn, somewhere, table, top, wall } = room();
    const eye = new THREE.Vector3(500, 0.4, 0);
    const seen = () => [top.visible, wall.visible, table.visible];
    let during: boolean[] = [];
    const things = () => arms.aside([table, wall], eye, somewhere, () => void (during = seen()));
    things();
    expect(during).toEqual([true, true, true]);
    expect(drawn).toEqual([]);
    table.position.x = 500;
    table.updateMatrixWorld();
    things();
    // the table is still there, and its lamp with it: it is only the look of it that has gone
    expect(during).toEqual([false, true, true]);
    expect(drawn[0]!.threw).toEqual([top, wall]);
    expect(seen()).toEqual([true, true, true]);
  });

  it("lets go of the first thing when handed another", () => {
    const { arms, table, top, wall, cloth } = room();
    arms.take(table);
    arms.take(wall);
    expect(top.material).toBe(cloth);
    expect(wall.material).not.toBe(cloth);
    expect([top.castShadow, wall.castShadow]).toEqual([true, false]);
  });
});
