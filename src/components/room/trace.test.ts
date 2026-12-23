import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { PathTracingSceneGenerator } from "three-gpu-pathtracer";
import { colourInFours, exposure } from "./trace";

/** a test strip: how bright the frame is at each place, and how bright the print is */
const strip = (frame: readonly number[], print: (light: number) => number) => frame.flatMap((light) => [light, print(light)]);
/** a room lit by one bulb: mostly dim, some of it bright, and the bulb */
const ROOM = [...Array.from({ length: 200 }, (_, i) => 0.02 + (i % 40) / 200), 9, 12];

describe("how long a print is given", () => {
  it("is no longer and no shorter when it is as bright as the frame already", () => {
    expect(exposure(strip(ROOM, (light) => light))).toBeCloseTo(1, 6);
  });

  it("brings one that is a quarter too dark back to within a twentieth of the frame", () => {
    const push = exposure(strip(ROOM, (light) => light * 0.75));
    expect(push * 0.75).toBeGreaterThan(0.95);
    expect(push * 0.75).toBeLessThanOrEqual(1.0001);
  });

  it("holds back one that is too bright", () => {
    const push = exposure(strip(ROOM, (light) => light * 1.2));
    expect(push * 1.2).toBeGreaterThan(0.9999);
    expect(push * 1.2).toBeLessThan(1.05);
  });

  it("is not settled by a bulb", () => {
    // the two brightest places in the room are half as bright again: the room is as it was
    expect(exposure(strip(ROOM, (light) => (light > 1 ? light * 1.5 : light)))).toBeGreaterThan(0.98);
  });

  it("only goes so far, whatever is wrong with the print", () => {
    expect(exposure(strip(ROOM, () => 0))).toBe(1.6);
    expect(exposure(strip(ROOM, () => 1000))).toBe(0.7);
    expect(exposure(strip(ROOM, () => NaN))).toBe(1);
    expect(exposure([])).toBe(1);
  });
});

describe("a room handed to the tracer", () => {
  const plain = () => new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial());
  const stained = (shade: number) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial({ vertexColors: true }));
    mesh.geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(12).fill(shade), 3));
    return mesh;
  };
  /** the colours at the corners of everything stained, as the tracer has them */
  const poured = (first: THREE.Mesh, last: THREE.Mesh) => {
    const room = new THREE.Scene().add(first, last);
    // the tracer goes by these, and three gives them out at random
    first.uuid = "0";
    last.uuid = "1";
    const undo = colourInFours(room);
    const tracer = new PathTracingSceneGenerator();
    tracer.setObjects(room);
    const colour = tracer.generate().geometry.getAttribute("color");
    undo();
    const from = first.material instanceof THREE.MeshStandardMaterial && first.material.vertexColors ? 0 : 4;
    return Array.from({ length: 4 }, (_, i) => colour.getX(from + i));
  };

  it("keeps the colour of its stone, whichever thing it is that the tracer comes to first", () => {
    for (const shade of poured(plain(), stained(0.5))) expect(shade).toBeCloseTo(0.5, 6);
    for (const shade of poured(stained(0.5), plain())) expect(shade).toBeCloseTo(0.5, 6);
  });

  it("is given back as it was, and what has not changed is not made again", () => {
    const wall = stained(0.5);
    const before = wall.geometry.getAttribute("color");
    colourInFours(wall)();
    expect(wall.geometry.getAttribute("color")).toBe(before);
    colourInFours(wall);
    const four = wall.geometry.getAttribute("color");
    wall.geometry.setAttribute("color", before);
    colourInFours(wall);
    expect(wall.geometry.getAttribute("color")).toBe(four);
    expect(four.itemSize).toBe(4);
  });
});
