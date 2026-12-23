import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { slab } from "./joinery";
import { bounceTexture, flatBounce, PROBES, PROBE_COUNT } from "./light";
import { METRE, wantedFor } from "./scans";
import { VENUES } from "./venues";

const ROOM = join(process.cwd(), "public/room");
const wanted = VENUES.map((v) => ({ id: v.id, ...wantedFor(v.id) }));

describe("what the room is built from", () => {
  it.each(wanted)("ships every scan $id asks for", ({ models, surfaces, night }) => {
    for (const name of models) expect(existsSync(join(ROOM, "models", `${name}.glb`)), name).toBe(true);
    for (const name of surfaces) {
      for (const map of ["", "-relief", "-finish"]) {
        expect(existsSync(join(ROOM, "surfaces", `${name}${map}.webp`)), name + map).toBe(true);
      }
    }
    if (night) expect(existsSync(join(ROOM, `${night}.webp`)), night).toBe(true);
  });

  it("ships nothing no room asks for", () => {
    const models = new Set<string>(wanted.flatMap((w) => w.models));
    const surfaces = new Set<string>(wanted.flatMap((w) => w.surfaces));
    expect(readdirSync(join(ROOM, "models")).filter((f) => !models.has(f.replace(".glb", "")))).toEqual([]);
    expect(
      readdirSync(join(ROOM, "surfaces")).filter((f) => !surfaces.has(f.replace(/(-relief|-finish)?\.webp$/, ""))),
    ).toEqual([]);
  });

  it("asks nobody to wait for more than eight megabytes", () => {
    const size = (path: string) => statSync(join(ROOM, path)).size;
    for (const { id, models, surfaces } of wanted) {
      const total =
        models.reduce((sum, name) => sum + size(`models/${name}.glb`), 0) +
        surfaces.reduce((sum, n) => sum + ["", "-relief", "-finish"].reduce((s, map) => s + size(`surfaces/${n}${map}.webp`), 0), 0);
      expect(total, id).toBeLessThan(8 * 1024 * 1024);
    }
  });
});

describe("the bounced light", () => {
  /* measured for the grid the shader reads: a different grid is every number in
     the wrong place, and a room lit by its own ceiling from underneath */
  it.each(VENUES.map((v) => v.id))("has been measured in %s", (id) => {
    expect(statSync(join(ROOM, "light", `${id}.bin`)).size).toBe(PROBE_COUNT * 12 * 2);
  });

  it("packs twelve numbers a point into the three layers the shader unpacks", () => {
    const probes = new Float32Array(PROBE_COUNT * 12);
    const point = 137;
    for (let k = 0; k < 12; k++) probes[point * 12 + k] = k + 1;
    const texture = bounceTexture(probes);
    expect(texture.image).toMatchObject({ width: PROBES.x, height: PROBES.y, depth: PROBES.z * 3 });
    const data = texture.image.data as unknown as Uint16Array;
    const read = [0, 1, 2].flatMap((layer) =>
      [0, 1, 2, 3].map((c) => THREE.DataUtils.fromHalfFloat(data[(layer * PROBE_COUNT + point) * 4 + c]!)),
    );
    expect(read).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it("stands in for a measurement with light from above", () => {
    const probes = flatBounce(new THREE.Color(1, 1, 1), new THREE.Color(0.2, 0.2, 0.2), 1);
    const toward = (y: number) => probes[0]! + probes[6]! * y;
    expect(toward(1)).toBeGreaterThan(toward(-1));
    expect(toward(-1)).toBeGreaterThan(0);
  });
});

describe("joinery", () => {
  it("cuts a board's grain along its length, in metres", () => {
    const board = slab(2 * METRE, 20, 40, { ease: 1, at: [0, 0, 0] });
    const position = board.getAttribute("position");
    const uv = board.getAttribute("uv");
    // the long run of a board is v, the way the photographs' grain runs
    let low = Infinity;
    let high = -Infinity;
    for (let i = 0; i < position.count; i++) {
      low = Math.min(low, uv.getY(i));
      high = Math.max(high, uv.getY(i));
    }
    expect(high - low).toBeCloseTo(2, 1);
  });
});
