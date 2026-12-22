import * as THREE from "three";
import type { Fitted, Site } from "./fitout";
import { put, slab } from "./joinery";
import { coneLamp } from "./light";
import { lightSource } from "./trace";
import { G } from "./world";

/** The seed bank: lit panels. */
export function fitSeedbank({ scene, world, palette, keep, metal }: Site): Fitted {
  const roof = -G.ceilY;
  const lit = keep(lightSource(palette.light, 5));
  for (const lamp of world.lamps) {
    // set into the ceiling: a lit face and the housing round it
    const housing = put(slab(290 + 26, 20, 290 + 26, { ease: 4 }), metal, lamp.x, roof - 10, lamp.z);
    housing.castShadow = false;
    const face = new THREE.Mesh(new THREE.PlaneGeometry(290, 290), lit);
    face.rotation.x = Math.PI / 2;
    face.position.set(lamp.x, roof - 20.5, lamp.z);
    const down = coneLamp({
      colour: palette.light,
      candela: 860_000,
      at: new THREE.Vector3(lamp.x, roof - 30, lamp.z),
      to: new THREE.Vector3(lamp.x, -G.floorY, lamp.z),
      size: 125,
      angle: 1.36,
      soft: 0.25,
      map: 2048,
    });
    scene.add(housing, face, down, down.target);
  }
  return {};
}
