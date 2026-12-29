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

import type { Building } from "@/lib/arrange";
import { G, type Plan, type Standing } from "./world";

export type VenueId = Building;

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
    blurb: "a lit fire, a deep sofa, dusk in the window. the room you actually watched them in.",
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
      // the pressed plants, each up to the rail it hangs from; and by the door the pegs, and the lamp to find your hat by
      fixed: [
        { key: "plants-a", label: "a picture", x: -G.roomX + 6, z: -782, rot: 90, width: 136, depth: 12, from: 260, height: 470 },
        { key: "plants-b", label: "a picture", x: -G.roomX + 6, z: -936, rot: 90, width: 102, depth: 12, from: 272, height: 470 },
        { key: "plants-c", label: "a picture", x: -G.roomX + 6, z: -634, rot: 90, width: 102, depth: 12, from: 288, height: 470 },
        { key: "plants-d", label: "a picture", x: -G.roomX + 6, z: -1068, rot: 90, width: 86, depth: 12, from: 296, height: 470 },
        { key: "plants-e", label: "a picture", x: 470, z: G.frontZ - 6, rot: 180, width: 122, depth: 12, from: 263, height: 470 },
        { key: "plants-f", label: "a picture", x: 622, z: G.frontZ - 6, rot: 180, width: 98, depth: 12, from: 286, height: 470 },
        { key: "pegs", label: "a rail of pegs", x: -330, z: G.frontZ - 20, rot: 180, width: 300, depth: 40, from: 165, height: 386 },
        { key: "lamp-door", label: "the lamp", x: -240, z: G.frontZ - 32, rot: 180, width: 60, depth: 64, from: 354, height: 434 },
      ],
    },
  },
  {
    id: "library",
    name: "the castle library",
    blurb: "books to the ceiling, a stone hearth, candles. for a canon you expect to be read later.",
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
      // the hangings either side of the door, rod and all, the shield over it, the candles, and what the noticeboard is read by
      fixed: [
        { key: "hanging-left", label: "the tapestry", x: -690, z: G.frontZ - 16, rot: 180, width: 470, depth: 32, from: 104, height: 690 },
        { key: "hanging-right", label: "the tapestry", x: 660, z: G.frontZ - 16, rot: 180, width: 400, depth: 32, from: 124, height: 670 },
        { key: "arms", label: "the shield", x: 0, z: G.frontZ - 24, rot: 180, width: 310, depth: 48, from: 570, height: 836 },
        { key: "candles-left", label: "the candle bracket", x: -219, z: G.frontZ - 30, rot: 180, width: 70, depth: 60, from: 268, height: 412 },
        { key: "candles-right", label: "the candle bracket", x: 219, z: G.frontZ - 30, rot: 180, width: 70, depth: 60, from: 268, height: 412 },
        { key: "lamp-board", label: "the light over the noticeboard", x: -G.roomX + 46, z: 606, rot: 90, width: 44, depth: 92, from: 430, height: 520 },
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
      floor: "#4d4f4b", wall: "#a6a39d", ceiling: "#96938d", timber: "#b4b8ba",
      rugA: "#2c3136", rugB: "#33383d", light: "#edf6f4", ambient: 0.42,
    },
    fixture: "strip",
    exposure: 1.5,
    rug: false,
    floor: "stone",
    furnished: false,
    standing: [
      // the wall between the two rooms, either side of the hole in it, and the door that shuts it standing open
      { key: "wall-left", x: -600, z: -160, rot: 0, width: 900, depth: 120 },
      { key: "wall-right", x: 600, z: -160, rot: 0, width: 900, depth: 120 },
      { key: "round-door", x: -462, z: 200, rot: 62, width: 504, depth: 150 },
      // the block of boxes the canon's own case is let into
      { key: "block", x: 0, z: -1008, rot: 0, width: 946, depth: 294 },
      // a steel desk and the stool drawn up to it
      { key: "desk", x: 426, z: -452, rot: 0, width: 398, depth: 262 },
      // somewhere to wait while they fetch your box, and what the boxes are fetched on
      { key: "chair", x: 610, z: 17, rot: -16, width: 122, depth: 122 },
      { key: "hand-truck", x: 850, z: -344, rot: 203, width: 108, depth: 126 },
    ],
    /* Two rooms. You are let in to the first; through a round hole in the wall
       is the strongroom, with the canon's own case in the middle of it where
       you see it from outside, and the others let into the walls of boxes. */
    plan: {
      ceiling: -380,
      spots: {
        changed: { x: 0, z: -950, maxWidth: 780 },
        played: { z: -746, maxWidth: 700 },
        good: { z: -746, maxWidth: 690 },
        // on a trolley, with the rail you push it by at one end
        odds: { x: -430, z: -470, rot: 24, maxWidth: 440, casing: { label: "the trolley", wider: 82, depth: 108 } },
      },
      set: { x: G.roomX - 90, z: 296 },
      capsule: { fx: -756, fz: G.backZ + 184, rot: 16 },
      board: { fz: 610 },
      start: { x: -34, z: 640, yaw: 0, pitch: 1 },
      // in the first room, either side of the round door
      walls: [
        { x: -715, z: -100, rot: 0, half: 335, low: 165, of: "wall-left" },
        { x: 685, z: -100, rot: 0, half: 365, low: 165, of: "wall-right" },
      ],
      hole: { x: 0, y: 36, r: 236 },
      fixed: [
        // deposit boxes: three walls of the strongroom and both sides of the way out of it, and the old ones by the door
        { key: "boxes-left", label: "a wall of boxes", x: -G.roomX + 24, z: -874, rot: 90, width: 1300, depth: 48, height: 580 },
        { key: "boxes-right", label: "a wall of boxes", x: G.roomX - 24, z: -874, rot: -90, width: 1300, depth: 48, height: 580 },
        { key: "boxes-back", label: "a wall of boxes", x: 0, z: G.backZ + 24, rot: 0, width: 2020, depth: 48, height: 580 },
        { key: "boxes-by-left", label: "a wall of boxes", x: -643, z: -234, rot: 180, width: 694, depth: 48, height: 580 },
        { key: "boxes-by-right", label: "a wall of boxes", x: 643, z: -234, rot: 180, width: 694, depth: 48, height: 580 },
        { key: "boxes-front", label: "a wall of boxes", x: 650, z: G.frontZ - 24, rot: 180, width: 566, depth: 48, height: 580 },
        { key: "keys", label: "the key cupboard", x: -681, z: G.frontZ - 10, rot: 180, width: 480, depth: 20, from: 200, height: 384 },
        { key: "lamp-left", label: "the lamp", x: -204, z: G.frontZ - 22, rot: 180, width: 58, depth: 44, from: 360, height: 670 },
        { key: "lamp-right", label: "the lamp", x: 204, z: G.frontZ - 22, rot: 180, width: 58, depth: 44, from: 360, height: 670 },
        { key: "lamp-board", label: "the light over the noticeboard", x: -G.roomX + 26, z: 610, rot: 90, width: 140, depth: 52, from: 440, height: 476 },
        { key: "extinguisher", label: "the fire extinguisher", x: G.roomX - 20, z: 708, rot: -90, width: 46, depth: 40, from: 90, height: 206 },
        { key: "projector", label: "the projector", x: -G.roomX + 42, z: 420, rot: 90, width: 88, depth: 84, from: 480, height: 612 },
        // where what runs along under the ceiling goes through a wall, and where some of it comes down one
        { key: "duct", label: "the duct", x: -735, z: -88, rot: 0, width: 96, depth: 24, from: 560, height: 670 },
        { key: "duct-front", label: "the duct", x: -735, z: G.frontZ - 12, rot: 180, width: 96, depth: 24, from: 560, height: 670 },
        { key: "pipes", label: "the pipes", x: 790, z: -88, rot: 0, width: 210, depth: 24, from: 586, height: 670 },
        { key: "conduit", label: "a pipe", x: G.roomX - 9, z: -52, rot: -90, width: 40, depth: 18, from: 86, height: 630 },
        { key: "conduit-front", label: "a pipe", x: G.roomX - 9, z: 650, rot: -90, width: 40, depth: 18, from: 280, height: 630 },
      ],
    },
  },
  {
    id: "seedbank",
    name: "the seed bank",
    blurb: "cold storage, cut into rock. kept for whoever needs it in a hundred years.",
    shelves: ["the seed stock", "duplicated", "catalogued", "samples"],
    noun: "bank",
    palette: {
      floor: "#84888a", wall: "#f1f4f5", ceiling: "#f1f4f5", timber: "#c9cecf",
      rugA: "#35454f", rugB: "#3c4e59", light: "#dfecff", ambient: 0.4,
    },
    fixture: "panel",
    exposure: 2,
    rug: false,
    floor: "stone",
    furnished: false,
    standing: [
      // the near end of the right-hand row, and the rows against the rock either side
      { key: "rack-middle", x: 492, z: 12, rot: -90, width: 280, depth: 124 },
      { key: "rack-left", x: -988, z: -355, rot: 90, width: 860, depth: 124 },
      { key: "rack-right", x: 988, z: -390, rot: -90, width: 870, depth: 124 },
      // what came in this week, still to be shelved, and what it was brought in on
      { key: "pallet", x: -775, z: 372, rot: 12, width: 226, depth: 150 },
      { key: "hand-truck", x: -800, z: 690, rot: 172, width: 108, depth: 126 },
      // for the top shelf, left at the end of the row it was last wanted in
      { key: "steps", x: -470, z: 152, rot: 6, width: 116, depth: 178 },
      // for whoever is on shift, to sit at the set
      { key: "stool", x: 610, z: 470, rot: 20, width: 94, depth: 94 },
    ],
    /* One long aisle down the middle with the canon across the end of it, its
       other shelves let into the rows either side, and an aisle behind each
       row. The set is by the door, where whoever is on shift sits. */
    plan: {
      ceiling: -690,
      spots: {
        changed: { z: -1320 },
        played: { x: -470, z: -300, maxWidth: 500 },
        good: { x: 470, z: -490, maxWidth: 560 },
        odds: { x: 610, z: -1042, rot: -52, maxWidth: 370 },
      },
      set: { z: 430 },
      board: { fx: -470, fz: G.frontZ - 14, rot: 180 },
      capsule: { fx: -560, fz: -1062, rot: 40 },
      // all by the door: what tells you how cold it is, the hats, and what has to be reached in a hurry
      fixed: [
        { key: "gauge", label: "the dial", x: 470, z: G.frontZ - 20, rot: 180, width: 214, depth: 40, from: 184, height: 436 },
        { key: "gauge-pipe", label: "a pipe", x: 408, z: G.frontZ - 10, rot: 180, width: 24, depth: 20, from: 436, height: 900 },
        { key: "hats", label: "a rail of hats", x: 700, z: G.frontZ - 20, rot: 180, width: 196, depth: 40, from: 326, height: 398 },
        { key: "duct", label: "the duct", x: 0, z: G.frontZ - 42, rot: 180, width: 240, depth: 84, from: 600, height: 870 },
        { key: "switch", label: "a pipe", x: -246, z: G.frontZ - 12, rot: 180, width: 32, depth: 24, from: 190, height: 800 },
        { key: "extinguisher", label: "the fire extinguisher", x: 270, z: G.frontZ - 25, rot: 180, width: 46, depth: 50, from: 66, height: 224 },
      ],
      start: { x: -34, z: 440, yaw: 0, pitch: -1 },
    },
  },
  {
    id: "cinema",
    name: "the cinema",
    blurb: "the lights at half, a slide on the screen, and what is worth showing in lit cases beside it.",
    shelves: ["the programme", "held over", "the back catalogue", "shorts"],
    noun: "cinema",
    palette: {
      floor: "#2b241c", wall: "#5c5039", ceiling: "#ab977d", timber: "#4d3724",
      rugA: "#2f4a3c", rugB: "#5c5039", light: "#ffd8ae", ambient: 0.18,
    },
    fixture: "sconce",
    exposure: 1.9,
    // carpeted wall to wall
    rug: false,
    floor: "boards",
    furnished: false,
    /* Built round what it is for. The screen fills the right of the far wall,
       three rows of seats look at it, and it is lit from a window in the wall
       behind them. The programme is up beside it at the end of the aisle,
       which is what you are walking down when you come in. */
    plan: {
      spots: {
        changed: { x: -542, y: -35, z: -1530, maxWidth: 876, maxHeight: 446 },
        played: { x: -1020, y: -35, z: -600, maxWidth: 900, maxHeight: 446 },
        good: { x: 1020, y: -35, z: 150, maxWidth: 640, maxHeight: 446 },
        // in the corner of your eye, between the two: a travelling case of short films
        odds: { x: -66, z: -1190, rot: 12, maxWidth: 480, casing: { label: "the case of short films", wider: 26, depth: 116, raised: 44 } },
      },
      set: { x: 500, z: -1475, length: 1080, depth: 170, rot: 0, projected: true, picture: { width: 740, height: 416, foot: 88 } },
      // out from the wall, in the way like any other trunk
      capsule: { fx: -884, fz: 190, rot: 74 },
      // off to one side: the aisle runs from it to the programme
      door: { x: -560, width: 284, height: 446 },
      // the lamps on their posts, and what is showing
      fixed: [
        ...[-1290, 24].map((z, i) => ({ key: `lamp-left-${i}`, label: "the lamp", x: -G.roomX + 30, z, rot: 90, width: 100, depth: 60, from: 170, height: 600 })),
        ...[-1020, -470, 596].map((z, i) => ({ key: `lamp-right-${i}`, label: "the lamp", x: G.roomX - 30, z, rot: -90, width: 100, depth: 60, from: 170, height: 600 })),
        ...[160, -330].map((x, i) => ({ key: `lamp-front-${i}`, label: "the lamp", x, z: G.frontZ - 30, rot: 180, width: 100, depth: 60, from: 170, height: 600 })),
        ...[-1, -169, -884].map((x, i) => ({ key: `poster-front-${i}`, label: "a poster", x, z: G.frontZ - 6, rot: 180, width: 142, depth: 12, from: 228, height: 444 })),
        { key: "poster-right", label: "a poster", x: G.roomX - 6, z: -745, rot: -90, width: 142, depth: 12, from: 228, height: 444 },
        { key: "poster-left", label: "a poster", x: -G.roomX + 6, z: 270, rot: 90, width: 142, depth: 12, from: 228, height: 444 },
      ],
      start: { x: -60, z: 30, yaw: -4, pitch: -2 },
    },
    standing: [
      // three short rows facing the screen, near enough together that nobody walks between them
      { key: "row-a", x: 490, z: -760, rot: 180, width: 576, depth: 118 },
      { key: "row-b", x: 490, z: -570, rot: 180, width: 576, depth: 118 },
      { key: "row-c", x: 490, z: -380, rot: 180, width: 576, depth: 118 },
      // and a rope behind the last of them
      { key: "rope", x: 490, z: -215, rot: 0, width: 576, depth: 44 },
      // where the projector lives, across the room from what it points at
      { key: "projection", x: 500, z: 700, rot: 180, width: 420, depth: 120 },
      { key: "bench", x: -40, z: 706, rot: 180, width: 250, depth: 92 },
      { key: "palm-door", x: -302, z: 684, rot: 0, width: 130, depth: 130 },
      { key: "palm-side", x: 960, z: 684, rot: 0, width: 130, depth: 130 },
    ],
  },
];

export const DEFAULT_VENUE: VenueId = "den";

export function venueById(id: string | undefined): Venue {
  return VENUES.find((v) => v.id === id) ?? VENUES[0]!;
}
