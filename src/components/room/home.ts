import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { G, type Furnishing, type World } from "./world";
import type { Palette } from "./venues";
import { rugTexture } from "./textures";
import { lightSource } from "./trace";
import { finished, put, rod, slab, turned } from "./joinery";
import { bareLamp, coneLamp } from "./light";
import { METRE, type Scans } from "./scans";
import type { HomeAnchors } from "./atmosphere";

/**
 * The furniture that makes the den a home: a chesterfield facing the set, a
 * leather chair turned to the fire, a coffee table, a lamp on a side table,
 * plants, a clock that is right, a window with the night in it, beams,
 * panelling, and the door you came in by. None of it holds the canon; all of
 * it is why the canon feels kept rather than displayed.
 *
 * Positions come from world.ts, which also owns the collision boxes, so what
 * you see and what you bump into are the same thing. The pieces themselves
 * are scans of real ones (scans.ts); one that never arrived stands under a
 * dust sheet, because there is still something there to walk into.
 */

/** world.ts is +y down; three.js is +y up. See scene.ts. */
const up = (worldY: number) => -worldY;
const FLOOR = up(G.floorY);
const TABLETOP = 119;

export type HomeParts = {
  /** the light the fire throws, a candle, curtains in a draught, the time */
  tick(t: number, dt: number): void;
  /** where the air's moving things come from: the fire, the cup, the moon */
  readonly anchors: HomeAnchors;
  /** drawn with the room but never traced: the glass in the window */
  readonly glass: THREE.Object3D;
};

type Keep = <T extends { dispose(): void }>(thing: T) => T;

/** Lit as the side of it that faces the room, whatever the light behind it is doing. */
function facing(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const normal = geometry.getAttribute("normal");
  for (let i = 0; i < normal.count; i++) normal.setXYZ(i, 0, 0, 1);
  return geometry;
}

/** A group standing on the floor at a furnishing's spot, turned to face its way. */
function standing(piece: Furnishing): THREE.Group {
  const group = new THREE.Group();
  group.position.set(piece.x, FLOOR, piece.z);
  group.rotation.y = (piece.rot * Math.PI) / 180;
  return group;
}

/** A cushion: full in the middle, pinched to its corners. */
function cushion(size: number, thick: number): THREE.BufferGeometry {
  const geometry = new THREE.PlaneGeometry(size, size, 18, 18);
  const front = geometry.getAttribute("position") as THREE.BufferAttribute;
  const uv = geometry.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < front.count; i++) {
    const x = (front.getX(i) / size) * 2;
    const y = (front.getY(i) / size) * 2;
    const plump = Math.pow((1 - x ** 4) * (1 - y ** 4), 0.42);
    // the edge draws in between the corners, the way a stuffed square does
    front.setXYZ(i, (front.getX(i) * (1 - 0.07 * (1 - y * y) * x * x)), front.getY(i) * (1 - 0.07 * (1 - x * x) * y * y), (plump * thick) / 2);
    uv.setXY(i, (uv.getX(i) * size) / METRE, (uv.getY(i) * size) / METRE);
  }
  const back = geometry.clone().rotateY(Math.PI);
  const both = mergeGeometries([geometry, back]);
  both.computeVertexNormals();
  return both;
}

export function buildHome(
  scene: THREE.Scene,
  world: World,
  p: Palette,
  scans: Scans,
  timber: THREE.Material,
  keep: Keep,
  still: boolean,
): HomeParts {
  const home = world.home!;
  const piece = (key: Furnishing["key"]) => home.furniture.find((f) => f.key === key)!;

  /* ---------- materials ---------- */
  const beamWood = keep(finished(scans, "worn-timber", { colour: "#6d4d34", relief: 1.3 }));
  const darkWood = keep(finished(scans, "walnut", { colour: "#4c3223", rough: 0.75 }));
  const brass = keep(new THREE.MeshStandardMaterial({ color: "#c1924c", roughness: 0.3, metalness: 1 }));
  const iron = keep(new THREE.MeshStandardMaterial({ color: "#1d1b1a", roughness: 0.62, metalness: 0.85 }));
  const curtainCloth = keep(finished(scans, "linen", { colour: "#a98452", relief: 1.6, extra: { side: THREE.DoubleSide } }));
  const oatmeal = keep(finished(scans, "linen", { colour: "#d6c6a6", relief: 1.8, extra: { side: THREE.DoubleSide } }));
  const mustard = keep(finished(scans, "linen", { colour: "#b98a34", relief: 1.8, extra: { side: THREE.DoubleSide } }));
  const glaze = keep(new THREE.MeshPhysicalMaterial({ color: "#24483f", roughness: 0.45, clearcoat: 1, clearcoatRoughness: 0.08 }));
  const brick = keep(finished(scans, "brick", { colour: "#97604e", relief: 1.4 }));
  const sooty = keep(finished(scans, "brick", { colour: "#1a1412", relief: 1.4 }));
  const slate = keep(finished(scans, "slate", { colour: "#57514f", rough: 4.6 }));
  const bark = keep(finished(scans, "bark", { colour: "#7b6853", relief: 1.5 }));
  const char = keep(finished(scans, "bark", { colour: "#0e0a08", relief: 2 }));
  // burnt through: blacker than any colour can be written
  char.color.multiplyScalar(0.3);
  sooty.color.multiplyScalar(0.22);
  // a flame is where the light comes from: shadow rays go through it
  const flame = keep(lightSource("#ffcf7d", 6));

  /** a scan at a furnishing's spot, or a sheet over the shape of one */
  const furnish = (key: Furnishing["key"], model: THREE.Group | null, height: number) => {
    const spot = piece(key);
    const group = standing(spot);
    group.add(model ?? put(slab(spot.width * 0.9, height, spot.depth * 0.9, { ease: 24 }), oatmeal, 0, height / 2, 0));
    scene.add(group);
    return group;
  };
  /** joinery fixed to the building: cut a piece at a time, hung as one */
  const fixed = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const fix = (geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number, turn = 0) => {
    geometry.rotateY(turn).translate(x, y, z);
    const pieces = fixed.get(material);
    if (pieces) pieces.push(geometry);
    else fixed.set(material, [geometry]);
  };

  /* ---------- the sofa, facing the set ---------- */
  const sofa = furnish("sofa", scans.model("sofa", 1.45), 150);
  const thrown = put(cushion(92, 40), oatmeal, 168, 152, -22);
  thrown.rotation.set(-0.42, -0.35, 0.1);
  const second = put(cushion(80, 36), mustard, 118, 146, 4);
  second.rotation.set(-0.62, -0.1, -0.24);
  sofa.add(thrown, second);

  /* ---------- the armchair, turned to the fire ---------- */
  furnish("armchair", scans.model("lounge-chair", 1.2), 120);

  /* ---------- the coffee table, and what is on it ----------
     The near end: tea. The far end: a candelabrum. The middle is left for
     the pile of cases that lives there. */
  const table = furnish("coffee-table", scans.model("coffee-table", [1.2, TABLETOP / (0.525 * METRE), 1]), TABLETOP);
  const onTable = (model: THREE.Group | null, x: number, z: number, turn: number) => {
    if (!model) return;
    model.position.set(x, TABLETOP, z);
    model.rotation.y = turn;
    table.add(model);
  };
  const cup = { x: 118, z: 44 };
  // both were scanned a little off their own middles
  onTable(scans.model("cup-and-saucer", 1.5), cup.x, cup.z, 0.6);
  const pot = scans.model("teapot", 1.35);
  pot?.children.forEach((c) => c.position.set(0.348, 0, -0.03));
  onTable(pot, 128, -34, 0.9);
  onTable(scans.model("candelabra", 1.3), -128, -6, 0.5);
  const candles = new THREE.Group();
  candles.position.set(-128, TABLETOP, -6);
  candles.rotation.y = 0.5;
  // one tongue, turned from its base: narrow, full a third of the way up, drawn to nothing
  const tongue = turned([[0, 0], [2.1, 2.2], [2.5, 5], [1.3, 10], [0, 15]], 10);
  for (const [x, y] of [[-0.1063, 0.3639], [0, 0.3794], [0.1073, 0.3623]] as const) {
    const f = new THREE.Mesh(tongue, flame);
    f.position.set(x * METRE * 1.3, y * METRE * 1.3 + 1.5, 0);
    candles.add(f);
  }
  if (scans.model("candelabra")) table.add(candles);

  /* ---------- the side table and its lamp ---------- */
  const side = furnish("side-table", scans.model("side-table", 1.12), 150);
  const sideTop = 0.761 * METRE * 1.12;
  const base = put(turned([[0, 0], [19, 0], [21, 3], [17, 7], [25, 22], [27, 36], [19, 52], [8, 62], [6, 70], [0, 70]]), glaze, 0, sideTop, 0);
  side.add(base, put(rod(2.4, 34, 10), brass, 0, sideTop + 84, 0));
  /* The shade is cloth with a bulb behind it: brightest level with the bulb,
     falling away to its hems. It stands in the bulb's light, so what gets out
     goes up and down, and the wall behind gets the two arcs it should. */
  const shade = keep(
    finished(scans, "linen", {
      colour: "#e6d8bb",
      relief: 2,
      extra: { emissive: new THREE.Color("#ffc988"), emissiveMap: keep(shadeGlow()), emissiveIntensity: 1.15, side: THREE.DoubleSide },
    }),
  );
  const shadeShape = new THREE.CylinderGeometry(37, 54, 66, 48, 1, true);
  const shadeUv = shadeShape.getAttribute("uv") as THREE.BufferAttribute;
  shade.emissiveMap!.repeat.set(METRE / 286, METRE / 66);
  for (let i = 0; i < shadeUv.count; i++) shadeUv.setXY(i, (shadeUv.getX(i) * 286) / METRE, (shadeUv.getY(i) * 66) / METRE);
  const bulbY = sideTop + 112;
  const drum = put(shadeShape, shade, 0, bulbY + 4, 0);
  // a sheet of cloth seen by a lamp edge-on shades itself in stripes; it glows, so it can do without
  drum.receiveShadow = false;
  side.add(drum);
  for (const [r, y] of [[37, 37], [54, -29]] as const) {
    const hem = put(new THREE.TorusGeometry(r, 1.1, 6, 48), brass, 0, bulbY + y, 0);
    hem.rotation.x = Math.PI / 2;
    side.add(hem);
  }
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(8, 16, 12), keep(lightSource(p.light, 9)));
  bulb.position.set(0, bulbY, 0);
  side.add(bulb);
  side.updateMatrixWorld(true);
  // a pool of warm light low in the room: the light a home is actually lit by
  const lamp = bareLamp({ colour: "#ffd29a", candela: 270_000, at: side.localToWorld(new THREE.Vector3(0, bulbY, 0)), size: 11, map: 512 });
  lamp.shadow.camera.near = 12;
  scene.add(lamp);

  /* ---------- the fireplace ---------- */
  const fireSpot = piece("fireplace");
  const fire = standing(fireSpot);
  const fw = fireSpot.width;
  const back = -fireSpot.depth / 2;
  const roomH = G.floorY - G.ceilY;
  const breastW = fw + 60;
  const mouth = { w: 236, h: 178 };
  /** a block of brickwork, its courses in step with every other block's */
  const lay = (w: number, h: number, d: number, x: number, y: number, z: number, material: THREE.Material = brick) =>
    fire.add(put(slab(w, h, d, { ease: 1.2, grain: "y", at: [x, y, z] }), material, x, y, z));
  const pier = (breastW - mouth.w) / 2;
  for (const s of [-1, 1]) lay(pier, roomH, 70, s * (mouth.w / 2 + pier / 2), roomH / 2, back + 35);
  lay(mouth.w, roomH - mouth.h, 70, 0, mouth.h + (roomH - mouth.h) / 2, back + 35);
  for (const s of [-1, 1]) lay(112, 212, 46, s * (mouth.w / 2 + 56), 106, back + 93);
  lay(mouth.w, 212 - mouth.h, 46, 0, mouth.h + (212 - mouth.h) / 2, back + 93);
  // the firebox: brick that has been burnt black for a hundred winters
  lay(mouth.w, mouth.h, 4, 0, mouth.h / 2, back + 3, sooty);
  for (const s of [-1, 1]) lay(3, mouth.h, 112, s * (mouth.w / 2 - 1), mouth.h / 2, back + 57, sooty);
  lay(mouth.w, 3, 112, 0, mouth.h - 1, back + 57, sooty);
  // the mantel: a thick shelf on two mouldings
  const mantel = (w: number, h: number, d: number, y: number) =>
    fire.add(put(slab(w, h, d, { ease: 3 }), timber, 0, y, back + 116 + (d - 46) / 2 - 23));
  mantel(fw - 4, 9, 62, 200);
  mantel(fw + 10, 10, 80, 207);
  mantel(fw + 34, 15, 104, 217.5);
  // the hearth stone
  fire.add(put(slab(fw + 20, 13, 176, { ease: 3 }), slate, 0, 6.5, back + 150));
  // the grate, the logs on it, and what is left of the last ones
  for (const x of [-72, -36, 0, 36, 72]) fire.add(put(slab(5, 5, 78, { ease: 1 }), iron, x, 30, back + 74));
  for (const x of [-78, 78]) {
    fire.add(put(slab(6, 46, 6, { ease: 1.5 }), iron, x, 34, back + 112), put(slab(6, 24, 6, { ease: 1.5 }), iron, x, 20, back + 38));
    fire.add(put(new THREE.SphereGeometry(6.5, 16, 12), brass, x, 62, back + 112));
  }
  const log = (r: number, length: number, x: number, y: number, z: number, turn: number, lean: number, material: THREE.Material) => {
    const m = put(rod(r, length, 14, 0.92), material, x, y, z);
    // along x, then swung round the upright, then tipped
    m.rotation.set(lean, turn, Math.PI / 2, "YXZ");
    fire.add(m);
  };
  log(13, 150, 4, 46, back + 56, 0.04, 0.03, char);
  log(12, 138, -6, 46, back + 92, -0.06, 0.02, char);
  log(10.5, 118, 2, 67, back + 74, 0.36, 0.05, char);
  // embers, under and between: what the flames in the air are standing on
  const emberShapes: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 42; i++) {
    const ember = new THREE.IcosahedronGeometry(3 + ((i * 7) % 5), 0);
    ember.rotateX(i * 1.7).rotateY(i * 2.3).scale(1.4, 0.7, 1);
    ember.translate(Math.sin(i * 2.399) * 74 * Math.sqrt(i / 42), 35 + ((i * 5) % 6), back + 74 + Math.cos(i * 2.399) * 26 * Math.sqrt(i / 42));
    emberShapes.push(ember);
  }
  const embers = keep(lightSource("#ff3f0c", 3.2));
  fire.add(new THREE.Mesh(mergeGeometries(emberShapes), embers));
  // more wood, waiting in a basket on the hearth
  const basket = scans.model("basket", [1.35, 1.8, 1.2]);
  if (basket) {
    basket.position.set(fw / 2 - 26, 13, back + 178);
    basket.rotation.y = 0.12;
    fire.add(basket);
    log(9, 74, fw / 2 - 26, 30, back + 164, 0.1, 0.05, bark);
    log(10, 70, fw / 2 - 24, 31, back + 186, -0.12, 0.08, bark);
    log(8.5, 76, fw / 2 - 28, 47, back + 175, 0.22, 0.02, bark);
  }
  /* The flames themselves are not furniture: they are drawn in the air
     (atmosphere.ts), so they go on burning over a traced still. */
  scene.add(fire);
  fire.updateMatrixWorld(true);
  const fireLight = bareLamp({ colour: "#ff9c52", candela: 480_000, at: fire.localToWorld(new THREE.Vector3(0, 84, back + 126)), size: 34 });
  fireLight.shadow.camera.near = 6;
  scene.add(fireLight);

  /* ---------- plants ---------- */
  furnish("plant-window", scans.model("plant", 1.95), 90);
  const leafy = furnish("plant-sofa", scans.model("plant", 1.25), 60);
  leafy.rotation.y = 2.1;

  /* ---------- the window, with the night in it ----------
     A field under a moon, wrapped round outside the way the world is, so the
     view through the window slides as you walk past it. */
  const win = home.window;
  const wy = up(win.y);
  const wz = G.backZ;
  // lit by the moon alone, and seen from a lamplit room: nearly nothing
  const outside = keep(lightSource("#8fa6cc", scans.night ? 0.12 : 0.04, scans.night ? { emissiveMap: scans.night } : { emissive: new THREE.Color("#6f86c0") }));
  outside.fog = false;
  // the picture runs 150° round and from 60° up to 25° down; the moon is 41° up in it and 33° up here
  const round = THREE.MathUtils.degToRad(150);
  const dome = new THREE.SphereGeometry(2600, 40, 24, 0, round, THREE.MathUtils.degToRad(30), THREE.MathUtils.degToRad(85));
  dome.scale(-1, 1, 1).rotateY(-Math.PI / 2 - round / 2);
  const night = new THREE.Mesh(dome, outside);
  night.position.set(win.x, wy, wz - 40);
  night.rotation.set(THREE.MathUtils.degToRad(8), THREE.MathUtils.degToRad(-21), 0, "YXZ");
  scene.add(night);

  const reveal = 46; // how thick the wall is
  const casing = (w: number, h: number, d: number, x: number, y: number, z: number) => fix(slab(w, h, d, { ease: 0.5 }), timber, x, y, z);
  /* A bar between two panes is lit as the side of it you can see. The moon is
     behind it, on its top edge, and from in here that is a line a fraction of a
     pixel thick and forty times brighter than the bar: a row of sparks. */
  const bar = (w: number, h: number, d: number, x: number, y: number, z: number) => {
    fix(facing(slab(w, h, d, { ease: 0.5 })), timber, x, y, z);
  };
  for (const s of [-1, 1]) {
    casing(8, win.height, reveal, win.x + s * (win.width / 2 - 4), wy, wz - reveal / 2);
    (s > 0 ? bar : casing)(win.width, 8, reveal, win.x, wy + s * (win.height / 2 - 4), wz - reveal / 2);
    // the architrave, on the room side
    casing(26, win.height + 52, 10, win.x + s * (win.width / 2 + 11), wy, wz + 5);
  }
  casing(win.width + 60, 28, 12, win.x, wy + win.height / 2 + 12, wz + 6);
  // the sashes: a frame, and bars between six panes
  const sash = wz - 26;
  for (const s of [-1, 1]) {
    bar(16, win.height - 16, 14, win.x + s * (win.width / 2 - 16), wy, sash);
    bar(win.width - 32, 18, 14, win.x, wy + s * (win.height / 2 - 17), sash);
  }
  bar(12, win.height - 40, 16, win.x, wy, sash);
  for (const s of [-1, 1]) bar(win.width - 40, 7, 11, win.x, wy + s * (win.height / 6), sash);
  // the sill
  casing(win.width + 84, 13, 74, win.x, wy - win.height / 2 - 6, wz + 20);
  /* Glass, by its reflections and nothing else: at night a window gives the
     room back to you, faintly, over the top of the view. */
  const glass = new THREE.Mesh(
    new THREE.PlaneGeometry(win.width - 40, win.height - 40),
    keep(new THREE.MeshStandardMaterial({ color: 0x000000, roughness: 0.04, metalness: 0, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })),
  );
  glass.position.set(win.x, wy, sash + 1);

  // something growing on the sill
  const succulent = scans.model("succulent", 1.4);
  if (succulent) {
    succulent.position.set(win.x - 96, wy - win.height / 2 + 1, wz + 26);
    scene.add(succulent);
  }

  // curtains on a rod: gathered at the rings, falling open to the floor
  const rodY = wy + win.height / 2 + 52;
  const pole = put(rod(5, win.width + 350, 14), brass, win.x, rodY, wz + 42);
  pole.rotation.z = Math.PI / 2;
  scene.add(pole);
  for (const s of [-1, 1]) {
    const finial = put(new THREE.SphereGeometry(10, 20, 14), brass, win.x + s * (win.width / 2 + 180), rodY, wz + 42);
    scene.add(finial);
  }
  const curtains: { geometry: THREE.BufferGeometry; rest: Float32Array; phase: number }[] = [];
  for (const s of [-1, 1]) {
    const height = rodY - FLOOR - 6;
    const width = 156;
    const folds = 8;
    const geometry = new THREE.PlaneGeometry(width, height, folds * 14, 18);
    const pos = geometry.getAttribute("position") as THREE.BufferAttribute;
    const uv = geometry.getAttribute("uv") as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const across = pos.getX(i) / width + 0.5;
      const fall = 0.5 - pos.getY(i) / height; // 0 at the rod, 1 at the hem
      // folds wander as they fall, and no two are the same depth
      const phase = across * folds * Math.PI * 2 + Math.sin(across * 9 + s) * 0.7 + Math.sin(fall * 3.1 + across * 5) * 0.55;
      const deep = 8 + 7 * fall + 3 * Math.sin(across * 17 + s * 2);
      pos.setZ(i, Math.sin(phase) * deep + Math.sin(phase * 2 + 1) * 1.6);
      pos.setX(i, pos.getX(i) * (0.9 + 0.12 * fall) + Math.cos(phase) * 3.4);
      uv.setXY(i, (uv.getX(i) * width * 2.1) / METRE, (uv.getY(i) * height) / METRE);
    }
    geometry.computeVertexNormals();
    const curtain = put(geometry, curtainCloth, win.x + s * (win.width / 2 + 92), rodY - height / 2, wz + 42);
    scene.add(curtain);
    curtains.push({ geometry, rest: (pos.array as Float32Array).slice(), phase: s });
  }

  /* Moonlight, coming in through the glass. The light is outside, behind the
     back wall; the wall is built round the window and casts a shadow, so what
     reaches the floor is the shape of the window, bars and all. */
  const moonFrom = new THREE.Vector3(win.x + 358, wy + 634, wz - 909);
  const moonAt = new THREE.Vector3(win.x - 197, FLOOR, wz + 501);
  const moon = coneLamp({ colour: "#b4c6e4", candela: 2_600_000, at: moonFrom, to: moonAt, size: 14, angle: 0.25, soft: 0.25, map: 2048, clear: 800 });
  scene.add(moon, moon.target);

  /* ---------- beams, panelling, the door ---------- */
  for (const z of [-1150, -540, 70, 600]) fix(slab(G.roomX * 2, 40, 58, { ease: 4 }), beamWood, 0, up(G.ceilY) - 20, z);

  /* ---------- a brass spot or two for each bookcase ----------
     The shades over the middle of the room stop short of the shelves: the light
     came as far as the bottom of a cover and left its name in the dark. These
     are clamped to the beams, a stride out from the books, which is far enough
     to light a whole case and not only the top of it. */
  const reflector = keep(lightSource("#ffe9cf", 7));
  const spot = (x: number, z: number, to: THREE.Vector3, candela: number) => {
    const under = up(G.ceilY) - 40;
    const from = new THREE.Vector3(x, under - 27, z);
    const aim = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), to.clone().sub(from).normalize());
    const head = (geometry: THREE.BufferGeometry) => {
      geometry.applyQuaternion(aim);
      return geometry;
    };
    fix(rod(15, 4, 24), brass, x, under - 2, z);
    fix(rod(2.6, 22, 12), brass, x, under - 13, z);
    fix(new THREE.SphereGeometry(5, 16, 12), brass, x, under - 24, z);
    // the hood: closed behind, open in front, and thick enough to have a rim
    fix(head(turned([[0, 12], [7, 11.4], [11, 7], [12.6, -4], [15.6, -23], [16.6, -24], [15.4, -24.4], [12, -8], [0, -3]], 32)), brass, from.x, from.y, from.z);
    fix(head(new THREE.CircleGeometry(12.4, 28).rotateX(Math.PI / 2).translate(0, -14, 0)), reflector, from.x, from.y, from.z);
    // no shadow of its own: nothing stands between it and the books it is for
    const light = new THREE.SpotLight(new THREE.Color("#ffe9cf"), candela, 1100, 0.86, 1, 2);
    light.position.copy(to).sub(from).setLength(16).add(from);
    light.target.position.copy(to);
    scene.add(light, light.target);
  };
  for (const unit of world.units) {
    if (unit.furniture !== "shelf") continue;
    // the face of the case, a little under its middle: what is above that is nearer the lamp
    const on = (along: number, out: number) => new THREE.Vector3(along, 0, out).applyAxisAngle(new THREE.Vector3(0, 1, 0), (unit.rot * Math.PI) / 180).add(new THREE.Vector3(unit.fx, up(unit.fy) - unit.height * 0.1, unit.fz));
    // on the wall ahead one beam runs along the case; on the side walls two cross in front of it
    if (unit.rot === 0) for (const s of [-0.27, 0.27]) spot(unit.fx + s * unit.width, -1150, on(s * 0.85 * unit.width, 60), 190_000);
    else for (const z of [-1150, -540]) spot(on(0, 390).x, z, on(0, 60).setZ(unit.fz + Math.sign(z - unit.fz) * unit.width * 0.2), 230_000);
  }

  /** panelling along a wall: rails, and stiles between recessed boards. `at` is the wall's middle. */
  const panel = (length: number, x: number, z: number, turn: number, opening?: { from: number; to: number }) => {
    const cos = Math.cos(turn);
    const sin = Math.sin(turn);
    // along the wall, and out from it
    const on = (geometry: THREE.BufferGeometry, along: number, y: number, out: number, material = timber) =>
      fix(geometry, material, x + along * cos + out * sin, FLOOR + y, z - along * sin + out * cos, turn);
    on(slab(length, 150, 3, { ease: 0.5, grain: "y" }), 0, 75, 1.5);
    on(slab(length, 30, 13), 0, 15, 6.5); // skirting
    on(slab(length, 5, 9), 0, 32, 4.5);
    on(slab(length, 20, 8), 0, 134, 4); // top rail
    on(slab(length, 11, 19, { ease: 3 }), 0, 150, 9.5); // chair rail
    // picture rail: up to a window and on from the other side of it, not across the glass
    for (const [from, to] of opening ? [[-length / 2, opening.from], [opening.to, length / 2]] as const : [[-length / 2, length / 2]] as const) {
      on(slab(to - from, 9, 11, { ease: 3 }), (from + to) / 2, 470, 5.5);
    }
    // cornice: over a window the moon is behind it, and none of it is lit from there
    const cornice = slab(length, 26, 14, { ease: 5 });
    on(opening ? facing(cornice) : cornice, 0, roomH - 13, 7);
    const count = Math.max(1, Math.round(length / 138));
    for (let i = 0; i <= count; i++) {
      const along = -length / 2 + (length * i) / count;
      on(slab(19, 94, 8), Math.max(-length / 2 + 9.5, Math.min(length / 2 - 9.5, along)), 78, 4);
    }
  };
  const deep = G.frontZ - G.backZ;
  const midZ = (G.frontZ + G.backZ) / 2;
  // the long wall, either side of the chimney breast
  const breast = { from: fireSpot.z - breastW / 2, to: fireSpot.z + breastW / 2 };
  panel(breast.from - G.backZ, -G.roomX, (G.backZ + breast.from) / 2, Math.PI / 2);
  panel(G.frontZ - breast.to, -G.roomX, (breast.to + G.frontZ) / 2, Math.PI / 2);
  panel(deep, G.roomX, midZ, -Math.PI / 2);
  panel(G.roomX * 2, 0, G.backZ, 0, { from: win.x - win.width / 2 - 20, to: win.x + win.width / 2 + 20 });
  const door = home.door;
  const beside = G.roomX - (door.width / 2 + 24);
  for (const s of [-1, 1]) panel(beside, door.x + s * (door.width / 2 + 24 + beside / 2), G.frontZ, Math.PI);

  /* The door you came in by: four panels, sunk into a frame. */
  const dz = G.frontZ - 4;
  const leaf = (w: number, h: number, d: number, x: number, y: number, out: number, ease = 1.6) =>
    fix(slab(w, h, d, { ease, grain: h > w ? "y" : "x" }), darkWood, door.x + x, FLOOR + y, dz - out);
  leaf(door.width, door.height, 6, 0, door.height / 2, 0);
  for (const x of [-door.width / 2 + 19, 0, door.width / 2 - 19]) leaf(38, door.height, 9, x, door.height / 2, 6);
  for (const [y, h] of [[27, 54], [200, 44], [door.height - 22, 44]] as const) leaf(door.width, h, 9, 0, y, 6.2);
  for (const s of [-1, 1]) {
    fix(slab(24, door.height + 24, 18, { ease: 3 }), timber, door.x + s * (door.width / 2 + 12), FLOOR + (door.height + 24) / 2, dz - 6);
  }
  fix(slab(door.width + 72, 28, 22, { ease: 4 }), timber, door.x, FLOOR + door.height + 14, dz - 8);
  const knob = put(turned([[0, 0], [15, 0], [15, 2], [5, 4], [4, 12], [10, 17], [11, 23], [7, 29], [0, 30]], 24), brass, door.x + door.width / 2 - 20, FLOOR + 200, dz - 10);
  knob.rotation.x = -Math.PI / 2;
  scene.add(knob);

  for (const [material, pieces] of fixed) {
    scene.add(put(mergeGeometries(pieces), material));
    for (const g of pieces) g.dispose();
  }

  /* ---------- the clock, telling the real time ----------
     It was scanned at 7:34. Each hand is hung from the middle of the dial and
     turned from where it was found. */
  const clock = furnish("clock", scans.model("tall-clock", [1.12, 1.16, 1.12]), 380);
  const hands: { arm: THREE.Group; found: number; turns(now: Date): number }[] = [];
  for (const [name, found, turns] of [
    ["HourHand", 226, (d: Date) => ((d.getHours() % 12) + d.getMinutes() / 60) / 12],
    ["MinuteHand", 205.2, (d: Date) => (d.getMinutes() + d.getSeconds() / 60) / 60],
  ] as const) {
    const hand = clock.children[0]?.children.find((c) => c.name.endsWith(name));
    if (!hand?.parent) continue;
    const arm = new THREE.Group();
    arm.position.set(0, 1.791, 0);
    hand.parent.add(arm);
    hand.position.set(0, -1.791, 0);
    arm.add(hand);
    hands.push({ arm, found, turns });
  }
  const tell = () => {
    const now = new Date();
    for (const { arm, found, turns } of hands) arm.rotation.z = THREE.MathUtils.degToRad(found - turns(now) * 360);
  };
  tell();

  /* ---------- the console on the long wall: a radio, and something to read ---------- */
  const consoleTop = 164;
  const long = furnish("console", scans.model("console", [1.06, consoleTop / (0.949 * METRE), 0.82]), consoleTop);
  const radio = scans.model("boombox", 1.15);
  if (radio) {
    radio.position.set(-52, consoleTop, 2);
    radio.rotation.y = 0.16;
    long.add(radio);
  }
  const reading = scans.model("books", 1.35);
  if (reading) {
    // scanned from its left-hand end
    reading.position.set(44, consoleTop, -8);
    reading.rotation.y = -0.1;
    long.add(reading);
  }

  /* ---------- a ukulele, for when the film is over ---------- */
  const uke = scans.model("ukulele", 1.5);
  if (uke) {
    uke.position.set(win.x - win.width / 2 - 224, FLOOR + 1, wz + 52);
    uke.rotation.set(-0.2, 0.35, 0.06);
    scene.add(uke);
  }

  /* ---------- rugs ---------- */
  home.rugs.forEach((r, i) => {
    const pattern = keep(rugTexture(i === 0 ? p.rugA : p.rugB, i === 0 ? "#1d2c3a" : "#3a2a20", r.width / r.depth, 40 + i));
    pattern.repeat.set(METRE / r.width, METRE / r.depth);
    pattern.offset.set(0.5, 0.5);
    const rug = put(
      slab(r.width, 5, r.depth, { ease: 2, grain: "z", at: [0, 0, 0] }),
      keep(finished(scans, "carpet", { colour: p.rugA, pattern, relief: 1.5 })),
      r.x,
      FLOOR + 2.5 + i * 0.5,
      r.z,
    );
    scene.add(rug);
  });

  table.updateMatrixWorld(true);
  const anchors: HomeAnchors = {
    fire: fire.localToWorld(new THREE.Vector3(0, 44, back + 76)),
    fireAcross: new THREE.Vector3(1, 0, 0).applyQuaternion(fire.quaternion),
    fireOut: new THREE.Vector3(0, 0, 1).applyQuaternion(fire.quaternion),
    fireTop: FLOOR + mouth.h,
    mug: table.localToWorld(new THREE.Vector3(cup.x, TABLETOP + 20, cup.z)),
    moon: moonFrom,
    moonAt,
    moonCone: [moon.angle, moon.angle * (1 - moon.penumbra)],
    // corner to corner round the glass: top left, top right, bottom right, bottom left
    window: [
      new THREE.Vector3(win.x - win.width / 2, wy + win.height / 2, wz),
      new THREE.Vector3(win.x + win.width / 2, wy + win.height / 2, wz),
      new THREE.Vector3(win.x + win.width / 2, wy - win.height / 2, wz),
      new THREE.Vector3(win.x - win.width / 2, wy - win.height / 2, wz),
    ],
  };

  const fireBase = fireLight.intensity;
  return {
    anchors,
    glass,
    tick(t) {
      tell();
      if (still) return;
      // a fire never burns the same way twice: sums of unrelated sines
      const flicker = Math.sin(t * 9.1) * 0.5 + Math.sin(t * 13.7 + 1.3) * 0.3 + Math.sin(t * 4.3) * 0.2;
      fireLight.intensity = fireBase * (0.84 + 0.16 * flicker);
      embers.emissiveIntensity = 3.2 + 0.9 * Math.sin(t * 2.3) + 0.4 * flicker;
      candles.children.forEach((f, i) => f.scale.set(1, 1 + Math.sin(t * 11 + i * 2) * 0.1 + Math.sin(t * 3.1 + i) * 0.08, 1));
      // the curtains move a little, as if the window does not quite shut
      for (const c of curtains) {
        const pos = c.geometry.getAttribute("position") as THREE.BufferAttribute;
        const arr = pos.array as Float32Array;
        for (let i = 0; i < pos.count; i++) {
          const y = c.rest[i * 3 + 1]!;
          const sway = Math.max(0, -y) * 0.03 * Math.sin(t * 0.9 + c.phase + y * 0.01);
          arr[i * 3 + 2] = c.rest[i * 3 + 2]! + sway;
        }
        pos.needsUpdate = true;
      }
    },
  };
}

/** How brightly a lampshade glows, hem to hem: most where the bulb is. */
function shadeGlow(): THREE.Texture {
  const rows = 64;
  const data = new Uint8Array(rows * 4);
  for (let i = 0; i < rows; i++) {
    const from = (i / (rows - 1) - 0.44) / 0.34;
    const v = 255 * (0.28 + 0.72 * Math.exp(-from * from));
    data.set([v, v * 0.94, v * 0.84, 255], i * 4);
  }
  const texture = new THREE.DataTexture(data, 1, rows);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}
