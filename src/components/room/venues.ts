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

import type { Standing } from "./world";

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
  /** what you walk on */
  readonly floor: "boards" | "stone";
  /**
   * Lived in — a fireplace, a sofa, a window, the door you came in by — or a
   * bare building. A home is the point of the den and the library; a vault
   * with a sofa in it is not a vault.
   */
  readonly furnished: boolean;
  /** what a building nobody lives in has standing on its floor: you walk round it */
  readonly standing?: readonly Standing[];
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
      rugA: "#8a2a1c", rugB: "#7a3424", light: "#ffe6c4", ambient: 0.34,
    },
    fixture: "pendant",
    exposure: 1.9,
    rug: true,
    floor: "boards",
    furnished: true,
  },
  {
    id: "library",
    name: "the castle library",
    blurb: "oak, stone and green shade. for a canon you expect to be read later.",
    shelves: ["the canon", "annotated", "the collection", "marginalia"],
    noun: "library",
    palette: {
      floor: "#94887a", wall: "#ada08a", ceiling: "#c9bb9f", timber: "#5e4330",
      rugA: "#2c5a41", rugB: "#2d4c39", light: "#ffd9a6", ambient: 0.26,
    },
    fixture: "chandelier",
    exposure: 1.75,
    rug: true,
    floor: "boards",
    furnished: true,
  },
  {
    id: "vault",
    name: "the vault",
    blurb: "steel and concrete. nothing leaves, nothing fades, nobody wanders in.",
    shelves: ["sealed", "held", "deposited", "loose"],
    noun: "vault",
    palette: {
      floor: "#8b8e90", wall: "#a2a7ab", ceiling: "#8f959a", timber: "#8d979f",
      rugA: "#2c3136", rugB: "#33383d", light: "#dcebff", ambient: 0.42,
    },
    fixture: "strip",
    exposure: 1,
    rug: false,
    floor: "stone",
    furnished: false,
  },
  {
    id: "seedbank",
    name: "the seed bank",
    blurb: "cold storage, cut into rock. kept for whoever needs it in a hundred years.",
    shelves: ["the seed stock", "duplicated", "catalogued", "samples"],
    noun: "bank",
    palette: {
      floor: "#a4b4bd", wall: "#c0d0d8", ceiling: "#b3c4cd", timber: "#c4d0d7",
      rugA: "#35454f", rugB: "#3c4e59", light: "#e6f4ff", ambient: 0.46,
    },
    fixture: "panel",
    exposure: 1,
    rug: false,
    floor: "stone",
    furnished: false,
  },
  {
    id: "cinema",
    name: "the cinema",
    blurb: "one screen in the dark. everything else gets out of the way.",
    shelves: ["the programme", "held over", "the back catalogue", "shorts"],
    noun: "cinema",
    palette: {
      floor: "#7a2a27", wall: "#7e2c31", ceiling: "#4a3836", timber: "#573628",
      rugA: "#7a1f28", rugB: "#a03040", light: "#ffd2a4", ambient: 0.18,
    },
    fixture: "sconce",
    exposure: 1,
    rug: true,
    floor: "boards",
    furnished: false,
  },
];

export const DEFAULT_VENUE: VenueId = "den";

export function venueById(id: string | undefined): Venue {
  return VENUES.find((v) => v.id === id) ?? VENUES[0]!;
}
