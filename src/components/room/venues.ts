/**
 * Where you keep it.
 *
 * The same canon, the same shelves, the same walk — a different building. Each
 * venue is a palette, a light fitting and a vocabulary, not a second
 * implementation: the geometry in world.ts is shared, and scene.ts paints the
 * materials in the palette's colours and hangs the fitting it names. Adding
 * one is an entry below.
 *
 * They are not decoration for its own sake. A canon meant for your household
 * and a canon meant to outlast you want to *feel* different, and the four tiers
 * in the plan already say as much.
 */

import { G, type Plan, type Standing } from "./world";

export type VenueId = "den" | "library" | "vault" | "seedbank" | "cinema";

/**
 * The colours the 3D room is built from: what each thing averages out at in
 * white light, whatever it is made of. CSS tokens dress the HUD; these dress
 * the scene, and they are plain strings so the texture painter can hand them
 * straight to a 2D context.
 */
export type Palette = {
  readonly floor: string;
  readonly wall: string;
  readonly ceiling: string;
  readonly timber: string;
  readonly rugA: string;
  readonly rugB: string;
  /** the colour of the light, and of the glow around a lamp */
  readonly light: string;
  /** how much light has bounced, 0..1, until the room's own measurements arrive */
  readonly ambient: number;
};

/**
 * What the light hangs from. Five buildings with one pendant lamp between
 * them were five paint jobs on the same room; the fitting is most of what
 * says which building you are standing in.
 */
export type Fixture =
  /** a shade on a cord: the den */
  | "pendant"
  /** an iron ring of candle bulbs: the library */
  | "chandelier"
  /** a fluorescent tube along the ceiling: the vault */
  | "strip"
  /** a flat panel set into the ceiling: the seed bank */
  | "panel"
  /** a dim lamp on the wall, nothing hanging in your eyeline: the cinema */
  | "sconce";

export type Venue = {
  readonly id: VenueId;
  /** what the picker calls it */
  readonly name: string;
  /** one line, in the product's voice */
  readonly blurb: string;
  /** what the four weight tiers are called in this building */
  readonly shelves: readonly [string, string, string, string];
  /** what the walkable space itself is called, for the HUD */
  readonly noun: string;
  readonly palette: Palette;
  readonly fixture: Fixture;
  /** how long the shutter stays open: a dim room is looked at for longer */
  readonly exposure: number;
  /** a rug on the floor, or bare floor: concrete and rock take no rug */
  readonly rug: boolean;
  /** what you walk on: flagstones are laid in a house, and take a rug as well as boards do */
  readonly floor: "boards" | "flagstones" | "stone";
  /**
   * Lived in — a fireplace, a sofa, a window, the door you came in by — or a
   * bare building. A home is the point of the den and the library; a vault
   * with a sofa in it is not a vault.
   */
  readonly furnished: boolean;
  /** what a building nobody lives in has standing on its floor: you walk round it */
  readonly standing?: readonly Standing[];
  /** its own floor plan, where that is not the den's */
  readonly plan?: Plan;
};

export const VENUES: readonly Venue[] = [
  {
    id: "den",
    name: "the den",
    blurb: "floorboards, a rug, lamps. the room you actually watched them in.",
    shelves: ["the ones that changed me", "played to death", "the good shelf", "odds and ends"],
    noun: "room",
    palette: {
      floor: "#7f5533", wall: "#71907a", ceiling: "#e4dbc8", timber: "#5e3b26",
      rugA: "#7d3a24", rugB: "#6f4029", light: "#ffe6c4", ambient: 0.34,
    },
    fixture: "pendant",
    exposure: 1.9,
    rug: true,
    floor: "boards",
    furnished: true,
    // a step or two in: the shelf across the rug, the lamp at your elbow, the sofa going away on your right and the fire on your left
    plan: {
      start: { x: -20, z: 285, yaw: 1, pitch: -4 },
      // one over the open floor by the shelves, one over the table you sit round: neither is over the lamp, which has work of its own to do
      lamps: [
        { key: "pendant-a", x: -300, y: -232, z: -820 },
        { key: "pendant-b", x: 610, y: -232, z: 60 },
      ],
    },
  },
  {
    id: "library",
    name: "the castle library",
    blurb: "oak, stone and green shade. for a canon you expect to be read later.",
    shelves: ["the canon", "annotated", "the collection", "marginalia"],
    noun: "library",
    palette: {
      floor: "#94887a", wall: "#9a8f7c", ceiling: "#4d3828", timber: "#54402c",
      rugA: "#2c5a41", rugB: "#2d4c39", light: "#ffdcae", ambient: 0.26,
    },
    fixture: "chandelier",
    exposure: 1.75,
    rug: true,
    floor: "flagstones",
    furnished: true,
    /* A long room, twice as high as the others. Books on three walls, with
       the canon's own shelves let into them; the fire across from the good
       shelf; the window in the far corner, where the chest stands in the
       moonlight; and one table down the middle, to the right of the way in. */
    plan: {
      ceiling: -900,
      spots: {
        changed: { x: -190, maxWidth: 1000 },
        good: { x: G.roomX - 30, z: -760, maxWidth: 640 },
        odds: { furniture: "shelf", x: -(G.roomX - 30), y: -50, z: -60, rot: 90, tilt: 0, maxWidth: 480 },
        // at the near end of the table, where you can stand over it
        played: { x: 237, y: G.floorY - 138, z: -340 },
      },
      set: { x: G.roomX - 90, z: 70 },
      capsule: { fx: 745, fz: G.backZ + 124, rot: -7 },
      board: { fz: 606 },
      lamps: [
        { key: "hoop-a", x: -110, y: -350, z: -800 },
        { key: "hoop-b", x: 90, y: -350, z: 60 },
      ],
      home: {
        furniture: [
          { key: "fireplace", x: -950, z: -760, rot: 90, width: 460, depth: 200 },
          { key: "armchair", x: -640, z: -1050, rot: -30, width: 190, depth: 190 },
          // the table and the chairs pushed in to it
          { key: "reading-table", x: 215, z: -560, rot: 90, width: 640, depth: 250 },
          { key: "globe", x: 480, z: -1190, rot: 0, width: 110, depth: 110 },
          { key: "lectern", x: -770, z: -330, rot: 48, width: 100, depth: 90 },
          { key: "clock", x: -330, z: G.frontZ - 50, rot: 180, width: 132, depth: 92 },
          { key: "carved-chair", x: 330, z: G.frontZ - 80, rot: 180, width: 130, depth: 130 },
          { key: "bust", x: 960, z: 680, rot: -135, width: 90, depth: 90 },
        ],
        window: { x: 745, y: -245, width: 330, height: 630 },
        door: { x: 0, width: 230, height: 430 },
        rugs: [{ x: 60, z: -560, width: 800, depth: 1240 }],
      },
      start: { x: -44, z: 490, yaw: -3, pitch: -1 },
    },
  },
  {
    id: "vault",
    name: "the vault",
    blurb: "steel and concrete. nothing leaves, nothing fades, nobody wanders in.",
    shelves: ["sealed", "held", "deposited", "loose"],
    noun: "vault",
    palette: {
      floor: "#73736f", wall: "#a6a39d", ceiling: "#a6a39d", timber: "#b4b8ba",
      rugA: "#2c3136", rugB: "#33383d", light: "#f3f7ff", ambient: 0.42,
    },
    fixture: "strip",
    exposure: 1.4,
    rug: false,
    floor: "stone",
    furnished: false,
    standing: [
      // a steel desk and the stool drawn up to it
      { key: "desk", x: 425, z: -318, rot: 0, width: 398, depth: 262 },
    ],
  },
  {
    id: "seedbank",
    name: "the seed bank",
    blurb: "cold storage, cut into rock. kept for whoever needs it in a hundred years.",
    shelves: ["the seed stock", "duplicated", "catalogued", "samples"],
    noun: "bank",
    palette: {
      floor: "#5b5c58", wall: "#e4e8e9", ceiling: "#e4e8e9", timber: "#c9cecf",
      rugA: "#35454f", rugB: "#3c4e59", light: "#e9f2ff", ambient: 0.4,
    },
    fixture: "panel",
    exposure: 2,
    rug: false,
    floor: "stone",
    furnished: false,
    standing: [
      { key: "rack-left", x: -988, z: 90, rot: 90, width: 620, depth: 124 },
      { key: "rack-front", x: 690, z: 696, rot: 180, width: 680, depth: 124 },
      { key: "rack-back", x: 814, z: -1496, rot: 0, width: 446, depth: 124 },
      // what came in this week, still to be shelved
      { key: "pallet", x: 440, z: -430, rot: -14, width: 226, depth: 150 },
      { key: "hand-truck", x: -470, z: 688, rot: 172, width: 108, depth: 126 },
    ],
  },
  {
    id: "cinema",
    name: "the cinema",
    blurb: "one screen in the dark. everything else gets out of the way.",
    shelves: ["the programme", "held over", "the back catalogue", "shorts"],
    noun: "cinema",
    palette: {
      floor: "#321c1f", wall: "#641e22", ceiling: "#ab927b", timber: "#54331f",
      rugA: "#7a1f28", rugB: "#a03040", light: "#ffd8ae", ambient: 0.18,
    },
    fixture: "sconce",
    exposure: 1.9,
    // carpeted wall to wall
    rug: false,
    floor: "boards",
    furnished: false,
    standing: [
      // two short rows facing the set, near enough together that nobody walks between them
      { key: "row-a", x: 368, z: 70, rot: 90, width: 466, depth: 118 },
      { key: "row-b", x: 176, z: 70, rot: 90, width: 466, depth: 118 },
      // where the projector lives, across the room from what it points at
      { key: "projection", x: -990, z: 70, rot: 90, width: 420, depth: 120 },
      { key: "bench", x: 725, z: -1470, rot: 0, width: 250, depth: 92 },
      { key: "palm-back", x: 958, z: -1464, rot: 0, width: 130, depth: 130 },
      { key: "palm-front", x: 958, z: 664, rot: 0, width: 130, depth: 130 },
      { key: "rope", x: 400, z: 676, rot: 0, width: 440, depth: 44 },
    ],
  },
];

export const DEFAULT_VENUE: VenueId = "den";

export function venueById(id: string | undefined): Venue {
  return VENUES.find((v) => v.id === id) ?? VENUES[0]!;
}
