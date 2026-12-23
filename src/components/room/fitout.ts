import type * as THREE from "three";
import type { Scans } from "./scans";
import type { Palette, VenueId } from "./venues";
import type { World } from "./world";
import type { HomeAnchors } from "./atmosphere";
import { fitCinema } from "./cinema";
import { fitLibrary } from "./library";
import { fitSeedbank } from "./seedbank";
import { fitVault } from "./vault";

/**
 * What makes a building that building.
 *
 * The four walls, the shelves, the set and the capsule are the same wherever
 * you keep a canon; scene.ts makes those. The den is then made of furniture
 * (home.ts). The rest are made of what they are for, and each has a file that
 * brings it: its lamps, and everything a person would
 * expect to find on walking in.
 *
 * What stands on the floor is declared in venues.ts as `standing`, so that what
 * you see and what you bump into are the same thing. Everything else keeps to
 * the walls and the ceiling.
 */
export type Site = {
  readonly scene: THREE.Scene;
  readonly world: World;
  readonly palette: Palette;
  readonly scans: Scans;
  /** hand over anything with a `dispose`, and it goes when the room does */
  keep<T extends { dispose(): void }>(thing: T): T;
  /** prefers-reduced-motion */
  readonly still: boolean;
  /** what the shelves are made of */
  readonly timber: THREE.Material;
  readonly metal: THREE.Material;
  /** a lit bulb, bright enough to bloom */
  readonly bulb: THREE.Material;
  readonly enamel: THREE.Material;
  /** the lit white inside of a shade */
  readonly inside: THREE.Material;
};

export type Fitted = {
  /** where a picture on a screen is thrown from, if it is thrown: the air between is lit */
  readonly beam?: THREE.Vector3;
  /** what moves, if anything does */
  tick?(t: number, dt: number): void;
  /** the bookcases are built into the building, and it has drawn them: scene.ts only stands the cases on their boards */
  readonly shelved?: boolean;
  /**
   * It has no television: it is handed the one scene.ts made, and hangs the
   * picture somewhere of its own. `picture` stays a child of `set`, which is
   * what is pressed, and what it shows when nobody is watching is its own to say:
   * it is told how many channels there are to say it about. `glow` is what the
   * picture throws back into the room while somebody is.
   */
  hangs?(set: THREE.Group, picture: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>, channels: number, glow: THREE.PointLight): void;
  /** its fire, its moonlight, and what is steaming, for the air */
  readonly anchors?: HomeAnchors;
  /** drawn with the air and never traced: the glass in a window */
  readonly glass?: THREE.Object3D;
};

export const FITOUTS: Partial<Record<VenueId, (site: Site) => Fitted>> = {
  vault: fitVault,
  seedbank: fitSeedbank,
  cinema: fitCinema,
  library: fitLibrary,
};
