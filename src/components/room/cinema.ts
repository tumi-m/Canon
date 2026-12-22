import * as THREE from "three";
import type { Fitted, Site } from "./fitout";
import { put, slab } from "./joinery";
import { bareLamp } from "./light";
import { G } from "./world";

/** The cinema: sconces. */
export function fitCinema({ scene, world, palette, metal, enamel, inside, bulb }: Site): Fitted {
  for (const lamp of world.lamps) {
    // a sconce on the nearer side wall, throwing its light up and down it
    const s = lamp.x < 0 ? -1 : 1;
    const wall = s * G.roomX;
    const x = wall - s * 34;
    scene.add(put(slab(9, 104, 44, { ease: 3 }), metal, wall - s * 4.5, 80, lamp.z));
    const cup = put(new THREE.CylinderGeometry(27, 27, 82, 40, 1, true), enamel, x, 80, lamp.z);
    const lining = put(new THREE.CylinderGeometry(25.6, 25.6, 81, 40, 1, true), inside, x, 80, lamp.z);
    lining.castShadow = false;
    const globe = new THREE.Mesh(new THREE.SphereGeometry(13, 20, 14), bulb);
    globe.position.set(x, 80, lamp.z);
    const lit = bareLamp({ colour: palette.light, candela: 420_000, at: new THREE.Vector3(x, 80, lamp.z), size: 13 });
    lit.shadow.camera.near = 16;
    scene.add(cup, lining, globe, lit);
  }
  return {};
}
