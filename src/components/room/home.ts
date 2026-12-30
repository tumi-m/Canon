import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { G, type Furnishing, type World } from "./world";
import type { Palette } from "./venues";
import { herbariumTexture, rugTexture, SHEETS } from "./textures";
import { lightSource } from "./trace";
import { finished, put, rod, slab, turned, weld } from "./joinery";
import { bareLamp, coneLamp } from "./light";
import { METRE, type Scans } from "./scans";
import { buildChesterfield, SOFA } from "./chesterfield";
import type { HomeAnchors } from "./atmosphere";
import { billet, buildHearth, MOUTH } from "./hearth";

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
 *
 * Whatever somebody might want somewhere else is one object, with everything
 * that goes with it inside: its cushions, its cups, the light of its lamp.
 * `userData.movable` says which, and scene.ts moves them (world.ts knows where
 * to). Nothing of theirs may be put in the scene itself, or it stays behind.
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

/** The same, for something that can be picked up and stood somewhere else. */
function movable(piece: Furnishing): THREE.Group {
  const group = standing(piece);
  group.userData["movable"] = piece.key;
  return group;
}

/** A cushion: full in the middle, pinched to its corners. */
function cushion(size: number, thick: number): THREE.BufferGeometry {
  const geometry = new THREE.PlaneGeometry(size, size, 26, 26);
  const front = geometry.getAttribute("position") as THREE.BufferAttribute;
  const uv = geometry.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < front.count; i++) {
    const x = (front.getX(i) / size) * 2;
    const y = (front.getY(i) / size) * 2;
    const plump = Math.pow((1 - x ** 4) * (1 - y ** 4), 0.42);
    // the edge draws in between the corners, the way a stuffed square does, and the corners themselves are turned, not sharp
    const corner = 1 - 0.13 * (x * y) ** 4;
    // somebody leant on it: a hollow in the middle, and creases running from it to the seams
    const leant = Math.exp(-(x * x + (y + 0.15) ** 2) * 3.2);
    const crease = Math.sin(Math.atan2(y + 0.15, x) * 7 + 1) * leant * (x * x + y * y) * 0.22;
    front.setXYZ(i, front.getX(i) * (1 - 0.07 * (1 - y * y) * x * x) * corner, front.getY(i) * (1 - 0.07 * (1 - x * x) * y * y) * corner, (thick / 2) * (0.06 + plump * (1 - 0.2 * leant + crease)));
    uv.setXY(i, (uv.getX(i) * size) / METRE, (uv.getY(i) * size) / METRE);
  }
  const back = geometry.clone().rotateY(Math.PI);
  // welted where the two halves are sewn
  const seam = Array.from({ length: 64 }, (_, i) => {
    const side = Math.floor(i / 16);
    const t = ((i % 16) / 16) * 2 - 1;
    const [x, y] = [[t, -1], [1, t], [-t, 1], [-1, -t]][side] as [number, number];
    const corner = 1 - 0.13 * (x * y) ** 4;
    return new THREE.Vector3(((x * size) / 2) * (1 - 0.07 * (1 - y * y) * x * x) * corner, ((y * size) / 2) * (1 - 0.07 * (1 - x * x) * y * y) * corner, 0);
  });
  const piping = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(seam, true), 128, 1.3, 7, true);
  const cord = piping.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < cord.count; i++) cord.setXY(i, (cord.getX(i) * size * 4) / METRE, cord.getY(i) * 0.05);
  const both = mergeGeometries([geometry, back, piping]);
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
  // a beam's far side meets the ceiling, so a shadow cast by that side starts a finger's breadth late and lets a bright thread through
  beamWood.shadowSide = THREE.FrontSide;
  const darkWood = keep(finished(scans, "walnut", { colour: "#4c3223", rough: 0.75 }));
  const brass = keep(new THREE.MeshStandardMaterial({ color: "#c1924c", roughness: 0.3, metalness: 1 }));
  const iron = keep(new THREE.MeshStandardMaterial({ color: "#1d1b1a", roughness: 0.62, metalness: 0.85 }));
  const curtainCloth = keep(finished(scans, "linen", { colour: "#a98452", relief: 1.6, extra: { side: THREE.DoubleSide, vertexColors: true } }));
  const oatmeal = keep(finished(scans, "linen", { colour: "#d6c6a6", relief: 1.8, extra: { side: THREE.DoubleSide } }));
  const mustard = keep(finished(scans, "linen", { colour: "#b98a34", relief: 1.8, extra: { side: THREE.DoubleSide } }));
  const blanket = keep(finished(scans, "linen", { colour: "#b9a37c", relief: 2.2, extra: { side: THREE.DoubleSide, vertexColors: true } }));
  const glaze = keep(new THREE.MeshPhysicalMaterial({ color: "#24483f", roughness: 0.45, clearcoat: 1, clearcoatRoughness: 0.08 }));
  const bark = keep(finished(scans, "bark", { colour: "#7b6853", relief: 1.5 }));

  /** a scan at a furnishing's spot, or a sheet over the shape of one */
  const furnish = (key: Furnishing["key"], model: THREE.Group | null, height: number) => {
    const spot = piece(key);
    const group = movable(spot);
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
  const seat = piece("sofa");
  const sofa = furnish("sofa", buildChesterfield(scans, keep, seat.width, seat.depth, blanket), 150);
  /* Two cushions against the arm by the lamp, set in the corner of it: standing
     on the seat, leaning on the back, and pushed down where a head has been. */
  const thrown = put(cushion(84, 34), oatmeal, 158, SOFA.seat + 33, -34);
  thrown.rotation.set(-0.3, -0.5, 0.12);
  const second = put(cushion(74, 30), mustard, 124, SOFA.seat + 27, -10);
  second.rotation.set(-0.5, -0.22, -0.2);
  sofa.add(thrown, second);

  /* ---------- the armchair, turned to the fire ---------- */
  furnish("armchair", scans.model("lounge-chair", 1.2), 120);

  /* ---------- the coffee table, and what is on it ----------
     The far end: tea. The near end is left for the pile of cases that lives
     there, and for whoever is standing over it; the candelabrum is behind the
     pile, where it lights the top cover and is not in front of it. */
  const table = furnish("coffee-table", scans.model("coffee-table", [1.2, TABLETOP / (0.525 * METRE), 1]), TABLETOP);
  // the scan's own top is one flat brown: this is four boards of walnut let into the frame, end to end with the sofa
  const boarded = keep(finished(scans, "walnut", { colour: "#5b3a24", rough: 0.55, relief: 1.6 }));
  const PLANK = 37;
  for (let i = 0; i < 4; i++) {
    table.add(put(slab(296, 4, PLANK - 0.7, { ease: 0.7, grain: "x", at: [i * 610, 0, i * 230] }), boarded, 0, TABLETOP - 1.8, (i - 1.5) * PLANK));
  }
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
  const branch = { x: 34, z: -52, turn: 0.5 };
  onTable(scans.model("candelabra", 1.3), branch.x, branch.z, branch.turn);
  const candles = new THREE.Group();
  candles.position.set(branch.x, TABLETOP, branch.z);
  candles.rotation.y = branch.turn;
  /* The flames are air, like the fire's: atmosphere.ts draws them. What is here
     is the wick each of them stands on, bent over and burnt, and the light. */
  const wick = keep(new THREE.MeshStandardMaterial({ color: "#0d0a08", roughness: 1 }));
  const WICKS = [[-0.1063, 0.3639, 0.5], [0, 0.3794, -0.3], [0.1073, 0.3623, 0.2]] as const;
  for (const [x, y, bend] of WICKS) {
    const w = new THREE.Mesh(rod(0.45, 5.5, 6), wick);
    w.position.set(x * METRE * 1.3, y * METRE * 1.3 + 2, 0);
    w.rotation.z = bend;
    candles.add(w);
  }
  weld(candles);
  const candlelight = new THREE.PointLight(new THREE.Color("#ffb45c"), 26_000, 700, 2);
  candlelight.position.set(0, 0.42 * METRE * 1.3, 0);
  candles.add(candlelight);
  if (scans.model("candelabra")) table.add(candles);

  /* ---------- the side table and its lamp ---------- */
  const side = furnish("side-table", scans.model("side-table", 1.12), 150);
  const sideTop = 0.761 * METRE * 1.12;
  const base = put(turned([[0, 0], [19, 0], [21, 3], [17, 7], [25, 22], [27, 36], [19, 52], [8, 62], [6, 70], [0, 70]]), glaze, 0, sideTop, 0);
  side.add(base, put(rod(2.4, 34, 10), brass, 0, sideTop + 84, 0));
  /* The shade is cloth with a bulb behind it: brightest level with the bulb,
     falling away to its hems, and brightest again straight between you and the
     bulb, where the light comes through without being turned. It stands in the
     bulb's light, so what gets out goes up and down in two cones, and the
     ceiling, the floor and the wall behind each get the pool they should. */
  const shade = keep(
    finished(scans, "linen", {
      colour: "#d9c6a2",
      relief: 2.4,
      extra: { emissive: new THREE.Color("#ffb566"), emissiveMap: keep(shadeGlow()), emissiveIntensity: 1.05, side: THREE.DoubleSide },
    }),
  );
  shade.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <emissivemap_fragment>",
      /* glsl */ `#include <emissivemap_fragment>
      float straight = abs( dot( normalize( vViewPosition ), normalize( vNormal ) ) );
      // and thread by thread: more comes between them than through them
      totalEmissiveRadiance *= mix( 0.3, 1.0, straight * straight ) * mix( 0.45, 1.25, clamp( diffuseColor.g * 1.5, 0.0, 1.0 ) );`,
    );
  };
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
  weld(side);
  // a pool of warm light low in the room: the light a home is actually lit by
  /* The rim of the shade is 55 from the bulb. Told so exactly, a place on the
     ceiling had to be well into the edge of its shadow before it noticed, and
     the pool of light up there was cut out with scissors: so it looks nearer. */
  const lamp = bareLamp({ colour: "#ffc585", candela: 620_000, at: new THREE.Vector3(0, bulbY, 0), size: 11, map: 1024, clear: 34 });
  lamp.shadow.camera.near = 12;
  side.add(lamp);
  // and what comes through the cloth: a tenth of it, and it throws no shadow anybody could find the edge of
  const through = new THREE.PointLight(new THREE.Color("#ffab5e"), 85_000, 900, 2);
  through.position.copy(lamp.position);
  side.add(through);

  /* ---------- the fireplace ---------- */
  const fireSpot = piece("fireplace");
  const fire = standing(fireSpot);
  const fw = fireSpot.width;
  const back = -fireSpot.depth / 2;
  const roomH = G.floorY - G.ceilY;
  const breastW = fw + 60;
  const { group: burning, glowing } = buildHearth({ scans, keep, timber, iron, brass, width: fw, back, height: roomH });
  fire.add(burning);
  const log = (r: number, length: number, x: number, y: number, z: number, turn: number, lean: number, seed: number) => {
    const m = put(billet(r, length, seed), bark, x, y, z);
    // along x, then swung round the upright, then tipped
    m.rotation.set(lean, turn, Math.PI / 2, "YXZ");
    fire.add(m);
  };
  // more wood, waiting in a basket on the hearth
  const basket = scans.model("basket", [1.35, 1.8, 1.2]);
  if (basket) {
    basket.position.set(fw / 2 - 26, 13, back + 178);
    basket.rotation.y = 0.12;
    fire.add(basket);
    log(9, 74, fw / 2 - 26, 30, back + 164, 0.1, 0.05, 11);
    log(10, 70, fw / 2 - 24, 31, back + 186, -0.12, 0.08, 12);
    log(8.5, 76, fw / 2 - 28, 47, back + 175, 0.22, 0.02, 13);
  }
  /* The flames themselves are not furniture: they are drawn in the air
     (atmosphere.ts), so they go on burning over a traced still. */
  weld(fire);
  scene.add(fire);
  fire.updateMatrixWorld(true);
  /* It burns in the hearth, not in front of it: the ash, the stone and the
     floor have the fire's light, the face of the chimney has the lamps'.
     A wood fire is about 1850 degrees, a good deal redder than any bulb. */
  const fireLight = bareLamp({ colour: "#ff8a2b", candela: 860_000, at: fire.localToWorld(new THREE.Vector3(0, 96, back + 92)), size: 30, spread: 225 });
  fireLight.shadow.camera.near = 6;
  scene.add(fireLight);

  /* ---------- picture lights ----------
     The fire is under the shelf and lights nothing above it. What is over the
     mantel has a brass lamp of its own, on two arms out from the chimney; and
     so has the noticeboard, which is in the corner furthest from every lamp. */
  /* The white inside is a hair's breadth behind the brass, and round the edge of
     the hood, where the brass is side on to you, a pixel could not say which was
     nearer: a white dot here and there. So the white always counts as further. */
  const lining = keep(new THREE.MeshStandardMaterial({ color: "#efe2c8", emissive: new THREE.Color("#ffca8c"), emissiveIntensity: 1.1, roughness: 0.6, side: THREE.BackSide, polygonOffset: true, polygonOffsetFactor: 8, polygonOffsetUnits: 600 }));
  const filament = keep(lightSource("#ffd9a8", 7));
  /* The brass of everything else in here, paler for being up where it has only
     brick and firelight to be the colour of. A round thing this near the ceiling
     has all of it, one end to the other, inside a pixel, and whichever bit of it
     the pixel landed on was a line of dashes along the hood. So a pixel asks as
     far to each side as the brass turns inside it. */
  const polished = keep(new THREE.MeshStandardMaterial({ color: "#dcba6c", roughness: 0.28, metalness: 1, envMapIntensity: 1.8 }));
  polished.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <lights_fragment_maps>",
      THREE.ShaderChunk.lights_fragment_maps.replace(
        "radiance += getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );",
        /* glsl */ `
			float turns = clamp( 0.6 * length( fwidth( geometryNormal ) ), 0.03, 0.5 );
			for ( int i = - 3; i < 4; i ++ ) radiance += getIBLRadiance( geometryViewDir, normalize( geometryNormal + vec3( 0.0, turns * float( i ) / 3.0, 0.0 ) ), material.roughness ) / 7.0;`,
      ),
    );
  };
  /**
   * A hood turned on its length and sawn down the middle, so its two ends are
   * part of it and there is no seam for a light to get out of. `on` is flat
   * against a wall `off` behind it, its middle at the middle of the picture;
   * `clear` is how far over the picture the hood is.
   */
  const pictureLight = (on: THREE.Object3D, off: number, rose: number, picture: { height: number }, long: number, clear: number, candela: number) => {
    const top = picture.height / 2 + clear;
    const lit = new THREE.Group();
    const [R, OUT] = [11, 52];
    /* Its open side looks down and in at the picture: the front lip comes down
       past the lamp, or standing at the picture you would have that in your eyes. */
    const LIP = THREE.MathUtils.degToRad(-46);
    /** from one end of it to the other, how far out it is: an end like a coin worn round, a bead where that is let on, and straight between */
    const outline = (r: number, bead: number, end: number) => {
      const from: (readonly [number, number])[] = [];
      for (let i = 0; i <= 8; i++) from.push([r * Math.sin((i / 8) * (Math.PI / 2)), 3.4 * (1 - Math.cos((i / 8) * (Math.PI / 2)))]);
      for (let i = 0; i <= 6; i++) from.push([r + bead * Math.sin((i / 6) * Math.PI), 3.9 + 1.2 * (1 - Math.cos((i / 6) * Math.PI))]);
      from.push([r, 6.8], [r, 8]);
      const half = from.map(([a, y]) => new THREE.Vector2(a, y - end));
      return [...half, ...half.map((at) => new THREE.Vector2(at.x, -at.y)).reverse()];
    };
    const half = (r: number, bead: number, end: number) => new THREE.LatheGeometry(outline(r, bead, end), 40, -LIP - Math.PI, Math.PI).rotateZ(-Math.PI / 2);
    lit.add(put(half(R, 0.9, long / 2), polished, 0, top, OUT));
    const inside = put(half(R - 1, 0, long / 2 - 1), lining, 0, top, OUT);
    inside.castShadow = false;
    lit.add(inside);
    // the edge of the brass is rolled over a wire, all the way round, and the white stops at it
    const edge = outline(R - 0.5, 0.9, long / 2 - 0.4).slice(1, -1);
    const round = [LIP, LIP + Math.PI].flatMap((a, i) => (i ? [...edge].reverse() : edge).map((at) => new THREE.Vector3(at.y, at.x * Math.sin(a), at.x * Math.cos(a))));
    lit.add(put(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(round, true), Math.round(long * 2.4), 1.15, 12, true), polished, 0, top, OUT));
    // two arms out of the wall, each through a rose, up behind the hood and over into the top of it
    for (const s of [-1, 1]) {
      const x = s * long * 0.3;
      lit.add(put(turned([[0, 0], [7, 0], [7.6, 1.2], [6.2, 2.8], [4.2, 3.6], [3, 6], [0, 6.4]], 28).rotateX(Math.PI / 2), polished, x, top - 20, rose));
      const arm = [[-20, -off], [-20, Math.max(rose + 7, 6)], [-14, 23], [-1, 31], [9.5, 37], [14, 42.8], [9.8, 48.4]].map(([y, z]) => new THREE.Vector3(0, y, z));
      lit.add(put(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(arm), 48, 1.6, 12), polished, x, top, 0));
      lit.add(put(turned([[0, -2.2], [2.6, -2.2], [3.4, -0.6], [3.4, 0.6], [2.6, 2], [0, 2.2]], 20).rotateX(-0.34), polished, x, top + 11, OUT - 3.9));
    }
    const wire = new THREE.Mesh(rod(2.2, long - 18, 12).rotateZ(Math.PI / 2), filament);
    wire.position.set(0, top + 4, OUT - 1.5);
    lit.add(wire);
    // in a holder at each end, up inside the hood where you have to go and look
    for (const s of [-1, 1]) lit.add(put(slab(3, 4.8, 4.8, { ease: 0.9 }), polished, s * (long / 2 - 7.8), top + 4.6, OUT - 2));
    weld(lit);
    on.add(lit);
    on.updateWorldMatrix(true, false);
    // as wide as the hood is long: no single point of it to throw a shadow from. just under the lip, or it burns a star on the brass
    const washed = new THREE.SpotLight(new THREE.Color("#ffd3a0"), candela, 620, 1.12, 0.9, 2);
    on.localToWorld(washed.position.set(0, top - 12, 58));
    on.localToWorld(washed.target.position.set(0, -picture.height * 0.55, 6));
    scene.add(washed, washed.target);
  };
  const over = world.loci.find((l) => l.mount === "wall");
  if (over) {
    const at = new THREE.Group();
    fire.worldToLocal(at.position.set(over.x, up(over.y), over.z));
    fire.add(at);
    // a beam comes into the chimney a hand's breadth to one side of the middle, and lower than you would like: this stops short of it, and hangs under it
    pictureLight(at, 5, 6, over, 78, 48, 170_000);
  }
  const { board } = world;
  const pinned = new THREE.Group();
  pinned.position.set(board.fx, up(board.fy), board.fz);
  pinned.rotation.y = (board.rot * Math.PI) / 180;
  scene.add(pinned);
  // close over it: the picture rail is a hand's breadth above, and its plate is screwed on under that
  pictureLight(pinned, 12, -12, board, 150, 42, 105_000);

  /* ---------- plants ---------- */
  furnish("plant-window", scans.model("plant", 1.95), 90);
  // the same plant with its other side to you: it is turned in its place, whichever way its place is turned
  furnish("plant-sofa", scans.model("plant", 1.25), 60).children[0]!.rotation.y = 2.1;

  /* ---------- the window, with the night in it ----------
     A field under a moon, wrapped round outside the way the world is, so the
     view through the window slides as you walk past it. */
  const win = home.window;
  const wy = up(win.y);
  const wz = G.backZ;
  // the last of the dusk, seen from a lamplit room: a good deal darker than the wall round it, and not black
  const outside = keep(lightSource("#b9c8e6", scans.night ? 0.34 : 0.05, scans.night ? { emissiveMap: scans.night } : { emissive: new THREE.Color("#6f86c0") }));
  outside.fog = false;
  /* The picture runs 150° round and from 60° up to 25° down. It is hung low, as
     it would be from the top of a rise: from across the room the sky is in the
     upper panes and the trees in the lower, and the moon is there to be found
     when you go up to the glass. */
  const round = THREE.MathUtils.degToRad(150);
  const dome = new THREE.SphereGeometry(2600, 40, 24, 0, round, THREE.MathUtils.degToRad(30), THREE.MathUtils.degToRad(85));
  dome.scale(-1, 1, 1).rotateY(-Math.PI / 2 - round / 2);
  const night = new THREE.Mesh(dome, outside);
  night.position.set(win.x, wy, wz - 40);
  night.rotation.set(THREE.MathUtils.degToRad(-7), THREE.MathUtils.degToRad(-21), 0, "YXZ");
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
    bar(8, win.height, reveal, win.x + s * (win.width / 2 - 4), wy, wz - reveal / 2);
    (s > 0 ? bar : casing)(win.width, 8, reveal, win.x, wy + s * (win.height / 2 - 4), wz - reveal / 2);
    // the architrave, on the room side
    bar(26, win.height + 52, 10, win.x + s * (win.width / 2 + 11), wy, wz + 5);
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
  // the sill: as far as the curtains, and not through them
  fix(slab(win.width + 22, 13, 74, { ease: 2.6 }), timber, win.x, wy - win.height / 2 - 6, wz + 20);
  /* Glass, by its reflections and nothing else: at night a window gives the
     room back to you, faintly, over the top of the view. A reflection is the
     room again on the other side of the glass, so that is what this is: each
     lamp stands out there as far behind the pane as it is in front of it, and
     slides against the trees the way it should when you walk. Twice, a finger
     apart, because a pane has two faces. */
  const ghosts: { again: THREE.Object3D; off: number }[] = [];
  const glass = new THREE.Group();
  glass.name = "the glass in the window";
  const mirrored = new THREE.Group();
  mirrored.scale.z = -1;
  mirrored.position.z = 2 * sash;
  const ghost = (colour: string, much: number, map?: THREE.Texture | null) =>
    keep(new THREE.MeshBasicMaterial({ color: new THREE.Color(colour).multiplyScalar(much), map: map ?? null, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
  const clothGhost = ghost("#ffb566", 0.075, shade.emissiveMap);
  // a bulb under a white shade, twenty feet off and out of focus
  const bulbGhost = ghost(p.light, 0.11, keep(softSpot()));
  for (const [off, dim] of [[0, 1], [5, 0.45]] as const) {
    const again = new THREE.Mesh(shadeShape, dim === 1 ? clothGhost : keep(Object.assign(clothGhost.clone(), { color: clothGhost.color.clone().multiplyScalar(dim) })));
    ghosts.push({ again, off });
    mirrored.add(again);
    for (const l of world.lamps) {
      const lit = new THREE.Mesh(new THREE.PlaneGeometry(170, 78), bulbGhost);
      lit.position.set(l.x + off, up(l.y) - 24 + off * 0.4, l.z);
      lit.lookAt(win.x, lit.position.y, 2 * sash - wz);
      mirrored.add(lit);
    }
  }
  glass.add(mirrored);
  /** the lamp in the glass is wherever the lamp is */
  const reflect = () => {
    for (const { again, off } of ghosts) drum.getWorldPosition(again.position).add(new THREE.Vector3(off, off * 0.4, 0));
  };
  reflect();
  // and the pane itself, which is never quite clean
  const pane = new THREE.Mesh(new THREE.PlaneGeometry(win.width - 40, win.height - 40), ghost("#c08a58", 0.0045));
  pane.position.set(win.x, wy, sash + 1);
  glass.add(pane);

  // something growing on the sill
  const succulent = scans.model("succulent", 1.4);
  if (succulent) {
    succulent.position.set(win.x - 96, wy - win.height / 2 + 1, wz + 26);
    scene.add(succulent);
  }

  /* Curtains on a pole: gathered at the rings, falling open to the floor. The
     window is hard up in the corner, so the one on the right is pushed all the
     way back against the wall, and the pole goes into a socket there. */
  const rodY = up(G.ceilY) - 13;
  const poleFrom = win.x - win.width / 2 - 182;
  const pole = put(rod(4.5, G.roomX - poleFrom, 14), brass, (G.roomX + poleFrom) / 2, rodY, wz + 42);
  pole.rotation.z = Math.PI / 2;
  const socket = put(rod(11, 5, 24), brass, G.roomX - 2.5, rodY, wz + 42);
  socket.rotation.z = Math.PI / 2;
  const rail = [pole, socket, put(new THREE.SphereGeometry(10, 20, 14), brass, poleFrom, rodY, wz + 42)];
  const curtains: { geometry: THREE.BufferGeometry; rest: Float32Array; phase: number }[] = [];
  const corner = win.x + win.width / 2 + 16;
  for (const { s, width, folds, at } of [
    { s: -1, width: 156, folds: 8, at: win.x - win.width / 2 - 94 },
    { s: 1, width: G.roomX - 6 - corner, folds: 5, at: (corner + G.roomX - 6) / 2 },
  ]) {
    const height = rodY - FLOOR - 9;
    const geometry = new THREE.PlaneGeometry(width, height, folds * 14, 26);
    const pos = geometry.getAttribute("position") as THREE.BufferAttribute;
    const uv = geometry.getAttribute("uv") as THREE.BufferAttribute;
    const shade = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const across = pos.getX(i) / width + 0.5;
      const fall = 0.5 - pos.getY(i) / height; // 0 at the rod, 1 at the hem
      /* Pinched in pleats at the top, and let go: the folds wander as they fall,
         some of them running out and the rest opening to make up for it. */
      const loose = THREE.MathUtils.smoothstep(fall, 0.02, 0.45);
      const phase = across * folds * Math.PI * 2 + Math.sin(across * 9 + s) * 0.7 + loose * (Math.sin(fall * 3.1 + across * 5) * 0.75 + Math.sin(across * 13 + s * 3) * 0.6);
      const deep = 6 + 8 * loose * (0.75 + 0.45 * Math.sin(across * 17 + s * 2) + 0.2 * Math.sin(across * 6 + fall * 4));
      // round where it bellies out, and tight where it turns back
      const wave = Math.sin(phase);
      pos.setZ(i, (wave > 0 ? wave ** 0.8 : -((-wave) ** 1.25)) * deep + Math.sin(phase * 2 + 1) * 1.4 * loose);
      pos.setX(i, pos.getX(i) * (0.92 + 0.08 * fall) + Math.cos(phase) * 3 * loose);
      // the hem is let down unevenly, and nearly touches
      if (fall === 1) pos.setY(i, pos.getY(i) + 2.4 * Math.sin(across * 11 + s) - 1);
      uv.setXY(i, (uv.getX(i) * width * 2.1) / METRE, (uv.getY(i) * height) / METRE);
      // deep in a fold there is less light than a lamp across the room would have you think
      const hidden = 0.62 + 0.38 * THREE.MathUtils.smoothstep(wave, -1, 0.3);
      shade.set([hidden, hidden * 0.985, hidden * 0.96], i * 3);
    }
    geometry.setAttribute("color", new THREE.BufferAttribute(shade, 3));
    geometry.computeVertexNormals();
    scene.add(put(geometry, curtainCloth, at, rodY - 9 - height / 2, wz + 42));
    curtains.push({ geometry, rest: (pos.array as Float32Array).slice(), phase: s });
    // a ring to every pleat
    for (let i = 0; i < folds; i++) {
      const ring = put(new THREE.TorusGeometry(7.4, 1.1, 6, 20), brass, at + ((i + 0.5) / folds - 0.5) * width * 0.92, rodY - 2.4, wz + 42);
      ring.rotation.y = Math.PI / 2 - 0.12;
      rail.push(ring);
    }
  }
  scene.add(...rail);
  weld(scene, rail);

  /* Moonlight, coming in through the glass. The light is outside, behind the
     back wall; the wall is built round the window and casts a shadow, so what
     reaches the floor is the shape of the window, bars and all. */
  const moonFrom = new THREE.Vector3(win.x + 358, wy + 634, wz - 909);
  const moonAt = new THREE.Vector3(win.x - 197, FLOOR, wz + 501);
  const moon = coneLamp({ colour: "#b4c6e4", candela: 2_600_000, at: moonFrom, to: moonAt, size: 14, angle: 0.25, soft: 0.25, map: 2048, clear: 800 });
  scene.add(moon, moon.target);

  /* ---------- beams, panelling, the door ---------- */
  /** A beam is a good deal longer than the photograph of one. The grain is drawn
      out along it, and climbs across it as it goes, the way it does in a tree
      that grew on a slope: by the time the picture comes round again, that part
      of it has gone off the edge. */
  const beam = (length: number, deep: number, wide: number, x: number, z: number, turn = 0) => {
    const hewn = slab(length, deep, wide, { ease: 4, grain: "x" });
    const at = hewn.getAttribute("position");
    const uv = hewn.getAttribute("uv") as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) {
      const along = at.getX(i) / METRE;
      uv.setXY(i, uv.getX(i) + along * 0.11, uv.getY(i) - along * (1 - 1 / 2.7));
    }
    fix(hewn, beamWood, x, up(G.ceilY) - deep / 2, z, turn);
  };
  const BEAMS = [-1150, -540, 70, 600];
  /* A bookcase goes up to the ceiling, and a beam that got to the wall behind it
     went in through the front, over the top of the books. Where there is a case
     in the way the beam stops short, and is let into another that runs along in
     front of the case from one whole beam to the next: a trimmer, which is what
     a carpenter does round a chimney. */
  const inTheWay = world.units.filter((u) => u.furniture === "shelf" && u.rot === -90);
  const cut = (z: number) => inTheWay.some((u) => Math.abs(z - u.fz) < u.width / 2 + 23 + 29);
  const face = G.roomX - 30 - 75 - 2;
  for (const z of BEAMS) {
    const to = cut(z) ? face - 30 : G.roomX;
    beam(to + G.roomX, 40, 58, (to - G.roomX) / 2, z);
  }
  if (BEAMS.some(cut)) {
    const from = Math.max(G.backZ, ...BEAMS.filter((z) => !cut(z) && z < inTheWay[0]!.fz));
    const to = Math.min(G.frontZ, ...BEAMS.filter((z) => !cut(z) && z > inTheWay[0]!.fz));
    beam(to - from, 40, 46, face - 23, (from + to) / 2, Math.PI / 2);
  }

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
  const panel = (length: number, x: number, z: number, turn: number, opening?: { from: number; to: number }, topped = true) => {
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
    const count = Math.max(1, Math.round(length / 138));
    for (let i = 0; i <= count; i++) {
      const along = -length / 2 + (length * i) / count;
      on(slab(19, 94, 8), Math.max(-length / 2 + 9.5, Math.min(length / 2 - 9.5, along)), 78, 4);
    }
    // cornice: over a window the moon is behind it, and none of it is lit from there
    if (!topped) return;
    const cornice = slab(length, 26, 14, { ease: 5 });
    on(opening ? facing(cornice) : cornice, 0, roomH - 13, 7);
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
  for (const s of [-1, 1]) panel(beside, door.x + s * (door.width / 2 + 24 + beside / 2), G.frontZ, Math.PI, undefined, false);
  // the panelling stops for the door, and the cornice goes on over the top of it
  fix(slab(G.roomX * 2, 26, 14, { ease: 5 }), timber, 0, FLOOR + roomH - 13, G.frontZ - 7, Math.PI);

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
  /* From the left: the wireless, the books, and the lamp to see them by
     (dressDen). There is a hand's breadth between each: the books used to go
     right through the shade. */
  const radio = scans.model("boombox", 1);
  if (radio) {
    radio.position.set(-64, consoleTop, 2);
    radio.rotation.y = 0.16;
    long.add(radio);
  }
  const reading = scans.model("books", 1);
  if (reading) {
    // scanned from its left-hand end
    reading.position.set(16, consoleTop, -8);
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
  const binding = keep(finished(scans, "linen", { colour: "#3a2018", relief: 2.4 }));
  const warp = keep(finished(scans, "linen", { colour: "#b8a27c", relief: 2 }));
  home.rugs.forEach((r, i) => {
    const pattern = keep(rugTexture(i === 0 ? p.rugA : p.rugB, i === 0 ? "#1d2c3a" : "#3a2a20", r.width / r.depth, 40 + i));
    pattern.repeat.set(METRE / r.width, METRE / r.depth);
    pattern.offset.set(0.5, 0.5);
    const wool = keep(finished(scans, "carpet", { colour: p.rugA, pattern, relief: 1.5 }));
    const rug = layRug(r.width, r.depth, 40 + i, { wool, binding, warp });
    rug.position.y = i * 0.4;
    // nobody has ever put a rug down square
    rug.rotation.y = [0.006, -0.014, 0.017][i % 3]!;
    const spread = new THREE.Group().add(rug);
    spread.position.set(r.x, FLOOR, r.z);
    spread.userData["movable"] = `rug-${i}`;
    scene.add(spread);
  });

  candles.updateMatrix();
  const anchors: HomeAnchors = {
    fire: fire.localToWorld(new THREE.Vector3(0, 30, back + 72)),
    fireAcross: new THREE.Vector3(1, 0, 0).applyQuaternion(fire.quaternion),
    fireOut: new THREE.Vector3(0, 0, 1).applyQuaternion(fire.quaternion),
    fireTop: FLOOR + MOUTH.h,
    on: table,
    mug: new THREE.Vector3(cup.x, TABLETOP + 17, cup.z),
    candles: scans.model("candelabra")
      ? WICKS.map(([x, y]) => new THREE.Vector3(x * METRE * 1.3, y * METRE * 1.3 + 3.4, 0).applyMatrix4(candles.matrix))
      : [],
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
      reflect();
      if (still) return;
      // a fire never burns the same way twice: sums of unrelated sines
      const flicker = Math.sin(t * 9.1) * 0.5 + Math.sin(t * 13.7 + 1.3) * 0.3 + Math.sin(t * 4.3) * 0.2;
      fireLight.intensity = fireBase * (0.84 + 0.16 * flicker);
      glowing.emissiveIntensity = 1.1 + 0.25 * Math.sin(t * 2.3) + 0.15 * flicker;
      candlelight.intensity = 26_000 * (0.95 + 0.05 * Math.sin(t * 7.3) * Math.sin(t * 2.9));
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

/**
 * What is on the den's walls that is not the canon: pressed plants in frames
 * hung from the picture rail, a lamp by the wireless to see them by, and by the
 * door a rail of pegs with what you took off when you came in. None of it says
 * anything. It is there because a wall with nothing on it is a wall nobody has
 * lived with.
 */
export function dressDen(scene: THREE.Scene, world: World, scans: Scans, keep: Keep): void {
  /* The bounced light is measured at points an arm's length apart, and the side
     of a sofa nobody's lamp reaches falls between them: it came out as black as
     a hole. This is the last of it, the light that has been round the room twice. */
  scene.add(new THREE.HemisphereLight(new THREE.Color("#ffcf9e"), new THREE.Color("#c98a58"), 0.17));
  const batches = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const add = (geometry: THREE.BufferGeometry, material: THREE.Material, matrix?: THREE.Matrix4) => {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry;
    if (matrix) flat.applyMatrix4(matrix);
    const pieces = batches.get(material);
    if (pieces) pieces.push(flat);
    else batches.set(material, [flat]);
  };
  const brass = keep(new THREE.MeshStandardMaterial({ color: "#b0863f", roughness: 0.36, metalness: 1 }));
  const wood = keep(finished(scans, "walnut", { colour: "#3a2417", rough: 0.6 }));
  const mount = keep(new THREE.MeshStandardMaterial({ color: "#d8cbaf", roughness: 0.95 }));
  const paper = keep(new THREE.MeshPhysicalMaterial({ map: keep(herbariumTexture()), roughness: 0.8, clearcoat: 0.5, clearcoatRoughness: 0.05 }));

  /** where on a wall: along it, up from the floor, and out from it */
  const wall = (x: number, z: number, turn: number) => (along: number, y: number, out: number, roll = 0) =>
    new THREE.Matrix4().makeRotationY(turn).setPosition(x, FLOOR, z).multiply(new THREE.Matrix4().makeTranslation(along, y, out)).multiply(new THREE.Matrix4().makeRotationZ(roll));
  const RAIL = 470;
  const hang = (on: ReturnType<typeof wall>, along: number, y: number, w: number, h: number, sheetNo: number, roll: number) => {
    const at = (dx: number, dy: number, out: number) => on(along, y, 0, roll).multiply(new THREE.Matrix4().makeTranslation(dx, dy, out));
    const thick = 6;
    for (const s of [-1, 1]) {
      add(slab(thick, h + thick * 2, 7, { ease: 1.6 }), wood, at(s * (w / 2 + thick / 2), 0, 6));
      add(slab(w + 1, thick, 7, { ease: 1.6 }), wood, at(0, s * (h / 2 + thick / 2), 6));
      // the cord, up to a hook on the rail
      const from = new THREE.Vector3(s * w * 0.36, h / 2 + 4, 4);
      const to = new THREE.Vector3(0, RAIL - y - 2, 8);
      const cord = rod(0.55, from.distanceTo(to), 5).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.clone().sub(from).normalize()));
      add(cord.translate((from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2), mount, at(0, 0, 0));
    }
    add(new THREE.PlaneGeometry(w, h), mount, at(0, 0, 5));
    const [pw, ph] = [w * 0.76, h * 0.8];
    const print = new THREE.PlaneGeometry(pw, ph);
    const uv = print.getAttribute("uv") as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setX(i, (sheetNo + uv.getX(i)) / SHEETS);
    add(print, paper, at(0, h * 0.015, 5.6));
    add(new THREE.TorusGeometry(2.4, 0.7, 6, 12), brass, on(along, RAIL + 2, 10));
  };
  const left = wall(-G.roomX, 0, Math.PI / 2);
  for (const [z, y, w, h, n, roll] of [[-782, 346, 122, 158, 0, 0.004], [-936, 336, 88, 114, 2, -0.009], [-634, 352, 88, 114, 1, 0.007], [-1068, 350, 72, 94, 4, 0.005]] as const) hang(left, -z, y, w, h, n, roll);
  const behind = wall(0, G.frontZ, Math.PI);
  for (const [x, y, w, h, n, roll] of [[470, 340, 108, 140, 3, -0.006], [622, 348, 84, 110, 1, 0.01]] as const) hang(behind, -x, y, w, h, n, roll);

  /* ---------- the lamp by the wireless ----------
     It stands on the console, and says so: see movable. */
  const lampAt = new THREE.Vector3(114, 164, 3);
  const beside = movable(world.home!.furniture.find((f) => f.key === "console")!);
  beside.add(put(turned([[0, 0], [15, 0], [15.5, 2], [8, 4.5], [3.4, 9], [3, 18], [5.2, 23], [3, 28], [2.4, 46], [0, 47]], 28), brass, lampAt.x, lampAt.y, lampAt.z));
  const small = keep(
    finished(scans, "linen", { colour: "#b98f5a", relief: 2, extra: { emissive: new THREE.Color("#ff9c46"), emissiveMap: keep(shadeGlow()), emissiveIntensity: 0.85, side: THREE.DoubleSide } }),
  );
  const cone = new THREE.CylinderGeometry(15, 28, 32, 36, 1, true);
  const coneUv = cone.getAttribute("uv") as THREE.BufferAttribute;
  small.emissiveMap!.repeat.set(METRE / 140, METRE / 32);
  for (let i = 0; i < coneUv.count; i++) coneUv.setXY(i, (coneUv.getX(i) * 140) / METRE, (coneUv.getY(i) * 32) / METRE);
  const cap = put(cone, small, lampAt.x, lampAt.y + 58, lampAt.z);
  cap.castShadow = cap.receiveShadow = false;
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(4.5, 14, 10), keep(lightSource("#ffcf96", 8)));
  bulb.position.set(lampAt.x, lampAt.y + 56, lampAt.z);
  const glow = new THREE.PointLight(new THREE.Color("#ffb468"), 78_000, 900, 2);
  glow.position.copy(bulb.position).add(new THREE.Vector3(0, 0, 14));
  beside.add(cap, bulb, glow);
  scene.add(beside);

  /* ---------- by the door ----------
     A bracket with the same small shade on it, to find your hat by. */
  const sconce = new THREE.Vector3(-240, FLOOR + 408, G.frontZ - 34);
  const swan = new THREE.CatmullRomCurve3([[0, -22, 33], [0, -20, 18], [0, -34, 8], [0, -44, 2], [0, -34, -1], [0, -16, 0]].map(([x, y, z]) => new THREE.Vector3(x, y, z)));
  const bracket = new THREE.Matrix4().makeTranslation(sconce.x, sconce.y, sconce.z);
  add(new THREE.TubeGeometry(swan, 36, 1.7, 9), brass, bracket);
  add(turned([[0, 0], [9, 0], [9, 1.4], [4, 3], [0, 3.6]], 24).rotateX(-Math.PI / 2).translate(0, -22, 33.6), brass, bracket);
  const shaded = put(cone.clone(), small, sconce.x, sconce.y, sconce.z);
  shaded.castShadow = shaded.receiveShadow = false;
  const second = new THREE.Mesh(bulb.geometry, bulb.material);
  second.position.set(sconce.x, sconce.y - 2, sconce.z);
  const porch = new THREE.PointLight(new THREE.Color("#ffb468"), 60_000, 760, 2);
  porch.position.set(sconce.x, sconce.y, sconce.z - 16);
  scene.add(shaded, second, porch);

  const pegs = (x: number) => behind(-x, 0, 0);
  const PEG = 356;
  add(slab(300, 22, 6, { ease: 2 }), wood, behind(330, PEG, 3));
  const hooks = [-120, -60, 0, 60, 120];
  for (const x of hooks) {
    const hook = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([[0, 4, 5], [0, -4, 9], [0, -7, 17], [0, 0, 22], [0, 7, 22]].map(([a, b, c]) => new THREE.Vector3(a, b, c))), 16, 1.5, 8);
    add(hook, brass, behind(330 + x, PEG, 0));
    add(new THREE.SphereGeometry(2.7, 12, 8), brass, behind(330 + x, PEG + 8, 22));
  }
  // a felt hat, hung by its crown
  const felt = keep(finished(scans, "linen", { colour: "#4a4238", relief: 0.7, rough: 1.2, extra: { side: THREE.DoubleSide } }));
  const hat = turned([[37, 2.5], [31, 0], [22, 0.6], [18.6, 2], [18, 12], [16.4, 22], [12, 26], [5, 24.4], [0, 24]], 44);
  const brim = hat.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < brim.count; i++) {
    const [x, y, z] = [brim.getX(i), brim.getY(i), brim.getZ(i)];
    const out = Math.hypot(x, z);
    // longer than it is wide, turned up at the back, pinched at the front of the crown
    brim.setXYZ(i, x * (y > 14 ? 0.84 : 0.93), y + (out > 20 ? ((z / 37) ** 2) * 5 - (x / 37) ** 2 * 3 : 0), z * 1.08);
  }
  hat.computeVertexNormals();
  add(hat, felt, behind(330 + 60, PEG - 12, 12).multiply(new THREE.Matrix4().makeRotationX(1.32)).multiply(new THREE.Matrix4().makeRotationY(0.3)));
  // a scarf, thrown over a peg: one end longer than the other
  const knit = keep(finished(scans, "linen", { colour: "#8f7a52", relief: 3, extra: { side: THREE.DoubleSide, vertexColors: true } }));
  for (const [dx, long, out] of [[-5, 172, 13], [6, 134, 20]] as const) {
    const end = new THREE.PlaneGeometry(26, long, 14, 40);
    const at = end.getAttribute("position") as THREE.BufferAttribute;
    const uv = end.getAttribute("uv") as THREE.BufferAttribute;
    const stripe = new Float32Array(at.count * 3);
    for (let i = 0; i < at.count; i++) {
      const [x, down] = [at.getX(i), 0.5 - at.getY(i) / long];
      const gathered = 0.42 + 0.58 * THREE.MathUtils.smoothstep(down, 0, 0.5);
      at.setXYZ(i, x * gathered + Math.sin(down * 5 + dx) * 2.4, at.getY(i) - long / 2, Math.sin(x * 0.42 + dx + down * 2) * (4.6 - 2.4 * down) - 6 * down + 3 * Math.exp(-down * 12));
      uv.setXY(i, x / METRE, (down * long) / METRE);
      const band = Math.floor((down * long) / 17) % 4 === 1;
      stripe.set(band ? [0.24, 0.34, 0.36] : [1, 1, 1], i * 3);
    }
    end.setAttribute("color", new THREE.BufferAttribute(stripe, 3));
    end.computeVertexNormals();
    add(end, knit, behind(330 - 60 + dx, PEG + 2, out));
  }
  // and an umbrella, still furled
  const cloth = keep(finished(scans, "linen", { colour: "#17181b", relief: 1, rough: 0.8 }));
  const furled = new THREE.CylinderGeometry(6.2, 2, 118, 40, 24);
  const gores = furled.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < gores.count; i++) {
    const [x, y, z] = [gores.getX(i), gores.getY(i), gores.getZ(i)];
    const k = 1 + 0.2 * Math.sin(Math.atan2(z, x) * 8 + y * 0.03) - (Math.abs(y - 18) < 3 ? 0.22 : 0);
    gores.setXYZ(i, x * k, y, z * k);
  }
  furled.computeVertexNormals();
  const slung = behind(330 - 120, PEG, 21, 0.03);
  add(furled.translate(1, -122, 0), cloth, slung);
  add(rod(1, 14, 8).translate(1, -186, 0), brass, slung);
  const crook = [[-11, -14], [-10, -5], [-5, 3], [1, 5], [7, 1], [9, -8], [6, -22], [1, -46], [1, -66]] as const;
  add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(crook.map(([x, y]) => new THREE.Vector3(x + 1, y, 0))), 40, 2.3, 10), wood, slung);
  // the switch: brass, with one dolly, rubbed bright by a hundred years of coming in
  add(slab(17, 26, 1.6, { ease: 0.7 }), brass, behind(-182, 214, 1));
  add(turned([[4.4, 0], [4.2, 1.6], [2, 2.4], [1.5, 8], [2.2, 11], [0, 12]], 16).rotateX(1.2), brass, behind(-182, 214, 1.6));
  // and a mat, which has had boots on it
  const coir = keep(finished(scans, "carpet", { colour: "#4d3a24", relief: 3.4 }));
  add(slab(176, 6, 98, { ease: 2.4 }), coir, pegs(4).multiply(new THREE.Matrix4().makeTranslation(0, 4, 84)).multiply(new THREE.Matrix4().makeRotationY(0.02)));

  for (const [material, pieces] of batches) {
    scene.add(put(mergeGeometries(pieces)!, material));
    pieces.forEach((g) => g.dispose());
  }
}

/** A light with no edge to it. */
function softSpot(): THREE.Texture {
  const size = 48;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const r = Math.hypot((x + 0.5) / size - 0.5, (y + 0.5) / size - 0.5) * 2;
      const v = 255 * Math.max(0, 0.75 * Math.exp(-r * r * 26) + 0.25 * Math.exp(-r * r * 6) - 0.002);
      data.set([v, v, v, 255], (y * size + x) * 4);
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/**
 * A rug: flat, but a woven thing and not a board. It lifts a little where it has
 * been walked into, its long sides are bound over with plain wool, and at its
 * ends the warp comes out of it and is knotted off.
 */
export function layRug(width: number, depth: number, seed: number, of: { wool: THREE.Material; binding: THREE.Material; warp: THREE.Material }): THREE.Group {
  const rug = new THREE.Group();
  const rise = (x: number, z: number) => 3 + 0.8 * Math.sin(x * 0.013 + seed) * Math.sin(z * 0.017 + seed * 2) + 0.45 * Math.sin(x * 0.041 + z * 0.03 + seed);
  const top = new THREE.PlaneGeometry(width, depth, 44, 44).rotateX(-Math.PI / 2);
  const position = top.getAttribute("position") as THREE.BufferAttribute;
  const uv = top.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < position.count; i++) {
    const [x, z] = [position.getX(i), position.getZ(i)];
    position.setY(i, rise(x, z));
    uv.setXY(i, x / METRE, -z / METRE);
  }
  top.computeVertexNormals();
  rug.add(put(top, of.wool));
  const bound: THREE.BufferGeometry[] = [];
  for (const s of [-1, 1]) {
    const edge = Array.from({ length: 30 }, (_, i) => {
      const z = -depth / 2 + (depth * i) / 29;
      return new THREE.Vector3((s * width) / 2 + 0.5 * Math.sin(i * 1.7 + seed), rise((s * width) / 2, z) - 1.4, z);
    });
    bound.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(edge), 60, 1.9, 8));
  }
  for (const s of [-1, 1]) {
    const edge = Array.from({ length: 24 }, (_, i) => {
      const x = -width / 2 + (width * i) / 23;
      return new THREE.Vector3(x, rise(x, (s * depth) / 2) - 1.8, (s * depth) / 2);
    });
    bound.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(edge), 48, 1.5, 6));
  }
  for (const g of bound) {
    const u = g.getAttribute("uv") as THREE.BufferAttribute;
    for (let i = 0; i < u.count; i++) u.setXY(i, (u.getX(i) * depth) / METRE, u.getY(i) * 0.07);
  }
  rug.add(put(mergeGeometries(bound)!, of.binding));
  bound.forEach((g) => g.dispose());
  /* Tassels lie where the last foot left them. Each is a ribbon two threads
     wide: from standing height that is all a tassel is. */
  const [points, normals, uvs, index]: [number[], number[], number[], number[]] = [[], [], [], []];
  const many = Math.round(width / 3.6);
  for (const s of [-1, 1]) {
    for (let i = 0; i < many; i++) {
      const roll = Math.sin(i * 12.9898 + s * 78.233 + seed) * 43758.5453;
      const [a, b] = [roll - Math.floor(roll), roll * 7.13 - Math.floor(roll * 7.13)];
      const x = -width / 2 + (width * (i + 0.5)) / many;
      // neighbours lean the same way: they were kicked together
      const lean = 5 * Math.sin(i * 0.31 + seed) + (a - 0.5) * 5;
      const long = 11 + b * 5;
      const base = points.length / 3;
      for (const [t, w, y] of [[0, 1.2, 1.7], [0.45, 1, 1], [1, 1.5, 0.5]] as const) {
        for (const side of [-1, 1]) {
          points.push(x + lean * t * t + side * w, y + a * 0.5, s * (depth / 2 + long * t));
          normals.push(side * 0.5, 0.86, 0);
          uvs.push((x + side * w) / METRE, (long * t) / METRE + b);
        }
      }
      for (let k = 0; k < 2; k++) {
        const q = base + k * 2;
        index.push(...(s > 0 ? [q, q + 2, q + 1, q + 1, q + 2, q + 3] : [q, q + 1, q + 2, q + 1, q + 3, q + 2]));
      }
    }
  }
  const fringe = new THREE.BufferGeometry();
  fringe.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  fringe.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  fringe.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  fringe.setIndex(index);
  rug.add(put(fringe, of.warp));
  return rug;
}

/** Rows of whole boards across the photographed floor: how far down it each seam is. */
const SEAMS = Array.from({ length: 12 }, (_, i) => 0.0355 + i * 0.0773);

/**
 * A floor somebody nailed down a hundred years ago: wide boards of whatever
 * width came off the saw, gaps between them that have opened with the seasons,
 * no two at quite the same height, each cut from its own length of the
 * photograph. It has been walked on ever since. Where people walk, from the
 * door to the fire and along the shelves, the varnish is polished and gone
 * pale; under the walls, where nobody does, it is dull and dark.
 */
export function layBoards(scans: Scans, colour: string, keep: Keep): THREE.Mesh {
  const wood = keep(finished(scans, "boards", { colour, rough: 1, relief: 1.25, extra: { vertexColors: true } }));
  // how polished it is travels in the colour's fourth number, which nothing opaque has a use for
  wood.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\n\troughnessFactor = clamp( roughnessFactor * vColor.a, 0.16, 1.0 );");
  };
  let n = 90210;
  const roll = () => (n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 4294967296;
  const walks: readonly (readonly [number, number])[][] = [
    [[0, 760], [-60, 420], [-300, 170], [-690, 60]],
    [[-60, 420], [40, 0], [0, -700], [0, -1330]],
    [[0, -1280], [-640, -1200]],
    [[60, -500], [430, -640], [740, -760]],
    [[-690, 60], [-780, -400], [-900, -760]],
  ];
  /** 1 in the middle of a way people go, 0 off it */
  const walked = (x: number, z: number) => {
    let near = Infinity;
    for (const way of walks) {
      for (let i = 1; i < way.length; i++) {
        const [[ax, az], [bx, bz]] = [way[i - 1]!, way[i]!];
        const t = THREE.MathUtils.clamp(((x - ax) * (bx - ax) + (z - az) * (bz - az)) / ((bx - ax) ** 2 + (bz - az) ** 2), 0, 1);
        near = Math.min(near, Math.hypot(x - ax - (bx - ax) * t, z - az - (bz - az) * t));
      }
    }
    return Math.exp(-((near / 105) ** 2));
  };
  const [points, uvs, colours, index]: [number[], number[], number[], number[]] = [[], [], [], []];
  const TILE = 2.4;
  let x0 = -G.roomX;
  while (x0 < G.roomX) {
    const w = Math.min([27, 34, 30, 41, 37, 47][Math.floor(roll() * 6)]! + roll() * 3, G.roomX - x0);
    let z0 = G.backZ - roll() * 300;
    while (z0 < G.frontZ) {
      const long = 300 + roll() * 420;
      const from = Math.max(z0, G.backZ);
      const to = Math.min(z0 + long, G.frontZ);
      z0 += long;
      if (to - from < 4) continue;
      const row = Math.floor(roll() * SEAMS.length);
      const [flipU, flipV, shift] = [roll() < 0.5 ? -1 : 1, roll() < 0.5, roll() * TILE];
      const y = 0.7 + roll() * 0.9;
      // this board against its neighbours: how dark, how red, how it has cupped
      const tone = 0.74 + roll() * 0.46;
      const cast = (roll() - 0.5) * 0.12;
      const cup = (roll() - 0.3) * 0.7;
      const gap = 0.35 + roll() * 0.55;
      const steps = Math.max(2, Math.round((to - from) / 48));
      const base = points.length / 3;
      const cross = [[0, -1.5, 1], [1.5, 0, 0.35], [w * 0.5, cup, 0], [w - 1.5, 0, 0.35], [w - gap, -1.5, 1]] as const;
      // its ends are knocked down over the last finger's width, not the last pace
      const stops = [from, from + 1.8, ...Array.from({ length: steps - 1 }, (_, i) => from + ((to - from) * (i + 1)) / steps), to - gap - 1.8, to - gap];
      for (const [s, z] of stops.entries()) {
        const end = s === 0 || s === stops.length - 1;
        for (const [cx, cy, dirt] of cross) {
          const x = x0 + cx;
          points.push(x, y + cy - (end ? 1.1 : 0), z);
          const across = 0.012 + (cx / w) * 0.053;
          const v = 1 - (SEAMS[row]! + (flipV ? 0.0773 - across : across));
          uvs.push(flipU * (z / METRE) + shift, v * TILE);
          const patchy = Math.sin(x * 0.019 + Math.sin(z * 0.013) * 2) * Math.sin(z * 0.017 + 1.3);
          const way = walked(x + 26 * patchy, z);
          const wall = Math.min(x + G.roomX, G.roomX - x, z - G.backZ, G.frontZ - z);
          const grime = 0.5 * Math.exp(-((wall / 26) ** 2)) + 0.14 * (1 - THREE.MathUtils.smoothstep(wall, 20, 130));
          const v3 = tone * (1 - 0.72 * dirt) * (1 - grime) * (0.88 + 0.26 * way + 0.05 * patchy) * (end ? 0.6 : 1);
          colours.push(v3 * (1 + cast), v3 * (1 + way * 0.05), v3 * (1 - cast + way * 0.1), 1.42 - 0.62 * way + 0.2 * patchy + 0.5 * grime + dirt * 0.4);
        }
      }
      for (let s = 0; s < stops.length - 1; s++) {
        for (let c = 0; c < 4; c++) {
          const at = base + s * 5 + c;
          index.push(at, at + 5, at + 1, at + 1, at + 5, at + 6);
        }
      }
    }
    x0 += w;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colours, 4));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  const floor = put(geometry, wood, 0, FLOOR, 0);
  // it lies on the ground: there is nothing under it for its shadow to fall on
  floor.castShadow = false;
  return floor;
}

/**
 * How brightly a lampshade glows, hem to hem and round: most where the bulb
 * is, less where the wires of its frame run down inside it, and least along
 * the seam where the cloth is doubled.
 */
function shadeGlow(): THREE.Texture {
  const [across, rows] = [256, 64];
  const data = new Uint8Array(across * rows * 4);
  for (let y = 0; y < rows; y++) {
    const from = (y / (rows - 1) - 0.42) / 0.3;
    for (let x = 0; x < across; x++) {
      const u = x / across;
      const wire = Math.min(...[0.08, 0.25, 0.42, 0.58, 0.75, 0.92].map((w) => Math.abs(u - w)));
      const seam = Math.abs(u - 0.31) < 0.012 ? 0.6 : 1;
      const cloth = 0.94 + 0.06 * Math.sin(u * 40 + Math.sin(y * 0.3) * 2) * Math.sin(y * 0.23 + u * 9);
      const v = 255 * (0.2 + 0.8 * Math.exp(-from * from)) * (1 - 0.22 * Math.exp(-((wire / 0.007) ** 2))) * seam * cloth;
      // dimmer cloth is redder: it has been through more of it
      data.set([v, v * (0.8 + (0.16 * v) / 255), v * (0.6 + (0.3 * v) / 255), 255], (y * across + x) * 4);
    }
  }
  const texture = new THREE.DataTexture(data, across, rows);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}
