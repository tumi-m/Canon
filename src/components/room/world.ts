import type { Entry, Weight } from "@/lib/schema";

/**
 * The room, as data.
 *
 * Not a shop — somebody's den. Shelves against the walls, a record crate on the
 * floor, a CD wallet open on the coffee table, a shoebox of USB sticks, a rug,
 * lamps rather than strip lighting. The things a collection actually lives in.
 *
 * World space: +x right, -z further into the room, +y down. The camera sits at
 * y=0 (eye level); floor +290, ceiling -300. The rendered `.world` element
 * carries the inverse camera transform, so everything below is authored in
 * plain world coordinates.
 *
 * Positions are computed here and handed to the renderer, which builds meshes
 * from them. Keeping the model separate from the drawing is what let the whole
 * room move from CSS 3D to WebGL without touching a line of the layout, the
 * collision boxes, or their tests.
 */

export const G = {
  floorY: 290,
  ceilY: -300,
  roomX: 1050,
  backZ: -1560,
  frontZ: 760,
  spawnZ: 520,
  speed: 430,
  radius: 95,
} as const;

/**
 * What a shelf face is made of. Changes how a sleeve is drawn, not where.
 *
 * There were four kinds. A CD wallet and a shoebox of sticks were cut because
 * neither held a single canon entry — they were flavour, filled with anonymous
 * clutter, and they were the worst-looking objects in the room. Everything left
 * carries the product.
 */
export type Furniture = "shelf" | "crate" | "table";

/**
 * The slot each sleeve occupies, centre to centre once GAP is added.
 *
 * These are the *pitch* of the grid, not the size of the object drawn in it:
 * the renderer fills the whole slot including its gap, because cases on a
 * shelf touch. They used to float with thirty units of air around them, which
 * read as a display stand rather than a collection — and left a void wide
 * enough to stand in front of and see nothing at all.
 *
 * A unit copies these into its own `slot` — scaled down if its tier has
 * more pieces than its spot can hold at full size — and the renderer and the
 * tests read the unit's, so nobody carries a second copy of these numbers.
 */
const SLEEVE: Record<Furniture, { w: number; h: number; cols: number }> = {
  // a bookcase of standing cases: pitch 160 × 214, near enough a poster
  shelf: { w: 148, h: 214, cols: 5 },
  // a floor crate you flip through: square, the way a record sleeve is
  crate: { w: 168, h: 188, cols: 4 },
  // cases lying on the coffee table, the pile you keep going back to
  table: { w: 84, h: 118, cols: 3 },
};

export const GAP = 12;
const PAD = 16;
const BORDER = 8;

export type Aim = { readonly x: number; readonly y: number; readonly z: number };

export type Sleeve = Aim & {
  readonly key: string;
  readonly entry: number;
  readonly left: number;
  readonly top: number;
};

export type Unit = {
  readonly key: string;
  readonly label: string;
  /** what the sign under it files a new piece as */
  readonly accepts: Accepts;
  readonly furniture: Furniture;
  readonly fx: number;
  readonly fy: number;
  readonly fz: number;
  /** degrees about Y; 0 faces the front of the room */
  readonly rot: number;
  /** degrees about X; crates and wallets lie back or flat */
  readonly tilt: number;
  readonly width: number;
  readonly height: number;
  readonly rows: number;
  /**
   * The pitch each sleeve on this unit actually occupies. SLEEVE's numbers,
   * unless the tier had more pieces than the spot could hold at full size,
   * in which case every case on it is smaller by the same factor.
   */
  readonly slot: { readonly w: number; readonly h: number };
  readonly sleeves: readonly Sleeve[];
};

export type Box = { x0: number; x1: number; z0: number; z1: number };

/**
 * A hanging lamp. There used to be five of these and they were translucent
 * discs floating in mid-air — CSS 3D has no lights, so a disc pretending to be
 * one reads as a smudge. Two remain, each an actual object: a shade with a hot
 * underside. The light they appear to cast is painted into the walls, floor
 * and ceiling instead, which is the only place light can honestly live here.
 */
export type Lamp = { key: string; x: number; y: number; z: number };

/** What a shelf takes: its tier, and whether it is the played-to-death shelf. */
export type Accepts = { readonly weight: Weight; readonly highlighted: boolean };

export type Section = {
  readonly name: string;
  readonly entries: readonly number[];
  /** what its sign files a new piece under */
  readonly accepts: Accepts;
};

/**
 * The television and the sideboard it stands on, against the right-hand wall.
 * It lives in the model because it is furniture you can walk into — and
 * because it once stood somewhere nobody had checked, straight through the
 * shelf beside it.
 */
export type TvSet = {
  /** centre of the sideboard's footprint */
  readonly x: number;
  readonly z: number;
  /** along the wall */
  readonly length: number;
  /** out from the wall */
  readonly depth: number;
  /** which way the picture faces, in degrees about Y */
  readonly rot: number;
};

/**
 * Something with a face you walk up to and look at: a shelf, the set, the
 * capsule. Enough to work out where to stand to see all of it.
 */
export type Face = Pick<Unit, "fx" | "fy" | "fz" | "rot" | "width" | "height"> & {
  readonly furniture?: Furniture;
};

/** A place in the room that is not a shelf, but that you might want to go to. */
export type Feature = Face & {
  readonly key: "set" | "capsule" | "board" | "fireplace";
  readonly label: string;
};

/**
 * A piece of furniture that is not holding the canon: what makes a room a
 * home. Its front faces (sin rot, cos rot), and its footprint is `width`
 * across that front and `depth` from front to back.
 */
export type Furnishing = {
  readonly key:
    | "fireplace"
    | "sofa"
    | "armchair"
    | "coffee-table"
    | "side-table"
    | "clock"
    | "console"
    | "plant-window"
    | "plant-sofa"
    // what a library has instead
    | "reading-table"
    | "carved-chair"
    | "globe"
    | "lectern"
    | "bust";
  readonly x: number;
  readonly z: number;
  readonly rot: number;
  readonly width: number;
  readonly depth: number;
};

/** Something else you can walk into: where its middle is, how it is turned, and its footprint. */
export type Standing = Omit<Furnishing, "key"> & { readonly key: string };

/** Where a shelf stands, and how much room it has there. */
export type Spot = {
  readonly furniture: Furniture;
  readonly x: number;
  /** its middle, +y down; a crate is stood on the floor whatever this says */
  readonly y: number;
  readonly z: number;
  readonly rot: number;
  readonly tilt: number;
  readonly maxWidth: number;
  readonly maxHeight?: number;
};

/**
 * A floor plan of a building's own. The walls are where they are for all of
 * them; what stands against which is not, or five buildings are one building
 * in five coats of paint. Anything left out is where it is in the den.
 */
export type Plan = {
  readonly spots?: {
    readonly changed?: Partial<Spot>;
    readonly played?: Partial<Spot>;
    readonly good?: Partial<Spot>;
    readonly odds?: Partial<Spot>;
  };
  readonly set?: Partial<TvSet>;
  readonly board?: Partial<Pick<Feature, "fx" | "fy" | "fz" | "rot" | "width" | "height">>;
  readonly capsule?: Partial<Pick<Feature, "fx" | "fz" | "rot">>;
  readonly lamps?: readonly Lamp[];
  /** for a home: its furniture, window, door and rugs */
  readonly home?: Home;
  /** where you find yourself on coming in, and which way you are looking */
  readonly start?: Partial<Pose>;
  /** how high the roof is, +y down like the rest, where it is higher than G.ceilY */
  readonly ceiling?: number;
};

/** The parts of a lived-in room that are architecture rather than furniture. */
export type Home = {
  readonly furniture: readonly Furnishing[];
  /** a window in the back wall: its centre across, its middle (+y down), its size */
  readonly window: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  /** the door in the front wall you came in by */
  readonly door: { readonly x: number; readonly width: number; readonly height: number };
  /** where the rugs lie */
  readonly rugs: readonly { x: number; z: number; width: number; depth: number }[];
};

/**
 * A place in the memory palace: one piece, somewhere you would remember it.
 * The pieces that changed you most leave the bookcase for the fireplace —
 * the first over the mantel, the next two standing on it.
 */
export type Locus = {
  readonly key: string;
  /** which entry hangs or stands here */
  readonly entry: number;
  /** its middle, +y down like everything here, and the way it faces */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly rot: number;
  readonly width: number;
  readonly height: number;
  /** hung flat on the wall, or standing on the mantel leaning back */
  readonly mount: "wall" | "stand";
  /** the place it belongs to, for the badge */
  readonly place: string;
};

export type World = {
  readonly sections: readonly Section[];
  readonly units: readonly Unit[];
  readonly lamps: readonly Lamp[];
  readonly set: TvSet;
  readonly boxes: readonly Box[];
  readonly hatchZ: number;
  /** the capsule, standing on the floor against the back wall */
  readonly capsule: Feature;
  /** the set's screen, where you look when you look at it */
  readonly screen: Feature;
  /** the noticeboard by the door: where you pin something new to the shelves */
  readonly board: Feature;
  /** a furnished room's furniture, window and door; null for the bare buildings */
  readonly home: Home | null;
  /** pieces given a place of their own rather than a slot on a shelf */
  readonly loci: readonly Locus[];
  /** the fireplace, as somewhere to walk to; null in a bare building */
  readonly hearth: Feature | null;
  readonly bounds: { xMin: number; xMax: number; zMin: number; zMax: number };
  /** where you are when the door opens */
  readonly start: Pose;
  /** the roof, where this building's is not G.ceilY */
  readonly ceiling?: number;
};

export function hash(input: string): number {
  let h = 2166136261;
  for (const ch of input) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Warm, faded sleeve art — a collection that has been handled, not a catalogue. */
export function artFor(input: string): string {
  const h = hash(input);
  const hue = h % 360;
  return `linear-gradient(${(h >> 4) % 180}deg, hsl(${hue} 46% 38%), hsl(${(h >> 9) % 360} 38% 20%))`;
}

/**
 * Shelves, in the order you meet them walking in. The names are domestic
 * rather than retail — this is a room, and nothing in it is for sale.
 */
export const DEFAULT_SHELF_NAMES = [
  "the ones that changed me",
  "played to death",
  "the good shelf",
  "odds and ends",
] as const;

export function sectionsFor(
  entries: readonly Entry[],
  names: readonly string[] = DEFAULT_SHELF_NAMES,
): readonly Section[] {
  const byWeight = (w: number) => entries.flatMap((e, i) => (e.weight === w ? [i] : []));
  const picks = entries.flatMap((e, i) => (e.highlighted ? [i] : []));

  const all: Section[] = [
    { name: names[0] ?? DEFAULT_SHELF_NAMES[0], entries: byWeight(3), accepts: { weight: 3, highlighted: false } },
    { name: names[1] ?? DEFAULT_SHELF_NAMES[1], entries: picks, accepts: { weight: 3, highlighted: true } },
    { name: names[2] ?? DEFAULT_SHELF_NAMES[2], entries: byWeight(2), accepts: { weight: 2, highlighted: false } },
    { name: names[3] ?? DEFAULT_SHELF_NAMES[3], entries: byWeight(1), accepts: { weight: 1, highlighted: false } },
  ];
  const stocked = all.filter((s) => s.entries.length > 0);
  return stocked.length > 0
    ? stocked
    : [
        {
          name: "the shelf",
          entries: entries.map((_, i) => i),
          accepts: { weight: 3, highlighted: false },
        },
      ];
}

/**
 * A face of furniture holding sleeves.
 *
 * A face turned by θ about Y maps its local +x to world (cos θ, 0, −sin θ), so
 * one formula covers the back wall, both side walls and anything angled into
 * the room.
 */
function makeUnit(
  key: string,
  label: string,
  accepts: Accepts,
  furniture: Furniture,
  entries: readonly number[],
  at: { x: number; y: number; z: number; rot: number; tilt?: number },
  /** the room this spot has: how wide the unit may grow, and how tall */
  room: { maxWidth: number; maxHeight: number },
): Unit | null {
  const count = entries.length;
  if (count === 0) return null;

  const spec = SLEEVE[furniture];
  const frame = 2 * (PAD + BORDER);

  /* How big a case can be at a given number of columns, as a fraction of
     full size: whatever the width and the height of the spot both allow. */
  const fits = (cols: number) => {
    const rows = Math.ceil(count / cols);
    const across = (room.maxWidth - frame - (cols - 1) * GAP) / (cols * spec.w);
    const down = (room.maxHeight - frame - (rows - 1) * GAP) / (rows * spec.h);
    return Math.min(1, across, down);
  };

  /* The layout it has always had — one row until it outgrows spec.cols, then
     two — as long as that fits the spot at full size. A tier bigger than that
     used to keep adding rows until the bookcase went through the floor and the
     ceiling, or keep adding columns until it ran into the set beside it. Past
     that point, take whichever column count keeps the cases largest. */
  const preferred = Math.max(1, Math.min(spec.cols, count > spec.cols ? Math.ceil(count / 2) : count));
  let cols = preferred;
  if (fits(preferred) < 1) {
    for (let c = 1; c <= count; c++) if (fits(c) > fits(cols) + 1e-9) cols = c;
  }
  const scale = fits(cols);
  const slot = { w: spec.w * scale, h: spec.h * scale };
  const rows = Math.ceil(count / cols);
  const width = cols * slot.w + (cols - 1) * GAP + frame;
  const height = rows * slot.h + (rows - 1) * GAP + frame;

  const theta = (at.rot * Math.PI) / 180;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);

  /* On a bookcase a case stands on the board under it. The slots leave air all
     round, and a case in the middle of its slot hung a hand's breadth over the
     shelf. */
  const sits = (row: number) => -height / 2 + (height / rows) * (row + 1) - (row === rows - 1 ? 8 : 6) - (slot.h - 10) / 2;

  const sleeves: Sleeve[] = [];
  for (let i = 0; i < count; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const left = BORDER + PAD + col * (slot.w + GAP);
    const top = BORDER + PAD + row * (slot.h + GAP);
    const lx = left + slot.w / 2 - width / 2;
    const ly = furniture === "shelf" ? sits(row) : top + slot.h / 2 - height / 2;
    sleeves.push({
      key: `${key}-${i}`,
      entry: entries[i]!,
      left,
      top,
      x: at.x + lx * cos,
      y: at.y + ly,
      z: at.z - lx * sin,
    });
  }

  return {
    key,
    label,
    accepts,
    furniture,
    fx: at.x,
    fy: at.y,
    fz: at.z,
    rot: at.rot,
    tilt: at.tilt ?? 0,
    width,
    height,
    rows,
    slot,
    sleeves,
  };
}

/**
 * The living room: where everything stands so that nothing stands in
 * anything else, at every size of canon. The set is on the right-hand wall;
 * the sofa faces it with a coffee table between; the fireplace is on the
 * left-hand wall with an armchair turned to the fire; a window in the back
 * wall beside the bookcase; the door you came in by behind you.
 */
const LIVING_ROOM: Home = {
  furniture: [
    { key: "fireplace", x: -950, z: 0, rot: 90, width: 460, depth: 200 },
    { key: "armchair", x: -660, z: 300, rot: -135, width: 200, depth: 200 },
    { key: "sofa", x: 330, z: 70, rot: 90, width: 500, depth: 226 },
    { key: "coffee-table", x: 640, z: 70, rot: 90, width: 330, depth: 180 },
    { key: "side-table", x: 330, z: -300, rot: 90, width: 100, depth: 100 },
    { key: "clock", x: -1000, z: 340, rot: 90, width: 132, depth: 92 },
    { key: "console", x: -1003, z: -780, rot: 90, width: 300, depth: 92 },
    { key: "plant-window", x: 960, z: -1440, rot: 0, width: 110, depth: 110 },
    { key: "plant-sofa", x: 330, z: 450, rot: 0, width: 90, depth: 90 },
  ],
  window: { x: 770, y: -60, width: 380, height: 380 },
  door: { x: 0, width: 260, height: 470 },
  rugs: [
    { x: 560, z: 70, width: 760, depth: 720 },
    // clear of the hearth stone, whose edge is at -812
    { x: -640, z: -10, width: 300, depth: 440 },
    { x: -170, z: -760, width: 500, depth: 780 },
  ],
};

/** A chest with a lid, or in the bare buildings a strongbox the same size. */
const CAPSULE = { width: 330, height: 212 } as const;

/** The set: a picture about two metres across, its foot on the sideboard. */
export const SET = { width: 600, height: 338, sideboard: 168, foot: 14 } as const;

/** How far a footprint reaches along x and z once it is turned by rot. */
export function reach(width: number, depth: number, rot: number): { dx: number; dz: number } {
  const t = (rot * Math.PI) / 180;
  const c = Math.abs(Math.cos(t));
  const s = Math.abs(Math.sin(t));
  return { dx: (width / 2) * c + (depth / 2) * s, dz: (width / 2) * s + (depth / 2) * c };
}

export function buildWorld(
  entries: readonly Entry[],
  shelfNames?: readonly string[],
  /** a home with furniture in it, or one of the buildings nobody lives in */
  furnished = true,
  /** what else stands on the floor in those: rows of seats, a rack */
  standing: readonly Standing[] = [],
  /** where this building puts things, where that is not where the den puts them */
  plan: Plan = {},
): World {
  const sections = sectionsFor(entries, shelfNames);
  const units: Unit[] = [];
  const boxes: Box[] = [];

  /**
   * Where each shelf lives. The first section gets the tall bookcase on the
   * back wall — the one you walk in facing — and the rest fill the room in the
   * order you meet them.
   */
  /* Each spot says how much room it has. The back wall stops short of the
     capsule standing in its corner; the right-hand wall stops short of the
     set; a crate is waist height at most. A bookcase's height is whatever
     the room leaves between its middle and the nearer of floor and ceiling. */
  const tall = (y: number) => 2 * Math.min(y - G.ceilY, G.floorY - y) - 8;
  const spots: Record<"changed" | "played" | "good" | "odds", Spot> = {
    changed: { furniture: "shelf", x: 0, y: -50, z: G.backZ + 80, rot: 0, tilt: 0, maxWidth: 1000, ...plan.spots?.changed },
    /* In a home the coffee table holds the played-to-death pile, its origin on
       the tabletop, 119 up. */
    played: furnished
      ? { furniture: "table", x: 630, y: G.floorY - 119, z: 30, rot: 0, tilt: 90, maxWidth: 140, maxHeight: 290, ...plan.spots?.played }
      : { furniture: "shelf", x: -(G.roomX - 30), y: -50, z: -760, rot: 90, tilt: 0, maxWidth: 1000, ...plan.spots?.played },
    good: { furniture: "shelf", x: G.roomX - 30, y: -50, z: -760, rot: -90, tilt: 0, maxWidth: 690, ...plan.spots?.good },
    // in a home, out of the line between the door and the fire
    odds: { furniture: "crate", x: furnished ? -560 : -430, y: 150, z: furnished ? -480 : -120, rot: 20, tilt: 0, maxWidth: 520, ...plan.spots?.odds },
  };

  /* Which shelf goes where is decided by what it is, not by where it falls in
     the list. By position, a canon with no played-to-death pieces put "the
     good shelf" wherever the played-to-death shelf would have gone. */
  const spotFor = (a: Accepts) => (a.highlighted ? spots.played : a.weight === 3 ? spots.changed : a.weight === 2 ? spots.good : spots.odds);

  /* The memory palace. In a home, the pieces that changed you most leave
     the bookcase for the fireplace: the first hangs over the mantel, the next
     two stand on it. The rest of the tier stays on the bookcase. */
  const loci: Locus[] = [];
  const living = plan.home ?? LIVING_ROOM;
  const hearth = furnished ? living.furniture.find((f) => f.key === "fireplace")! : null;
  let shelved = sections;
  if (hearth) {
    const changed = sections.find((sec) => sec.accepts.weight === 3 && !sec.accepts.highlighted);
    if (changed && changed.entries.length) {
      const face = hearth.x - hearth.depth / 2 + 72; // the chimney breast's face
      const mantelTop = G.floorY - 225;
      const spotsOnHearth = [
        { key: "over-mantel", x: face + 4, y: mantelTop - 166, z: hearth.z, width: 258, height: 172, mount: "wall" as const },
        { key: "mantel-left", x: face + 46, y: mantelTop - 62, z: hearth.z - 178, width: 78, height: 88, mount: "stand" as const },
        { key: "mantel-right", x: face + 46, y: mantelTop - 62, z: hearth.z + 178, width: 78, height: 88, mount: "stand" as const },
      ];
      changed.entries.slice(0, spotsOnHearth.length).forEach((entry, i) => {
        const at = spotsOnHearth[i]!;
        loci.push({ ...at, entry, rot: hearth.rot, place: "the fireplace" });
      });
      const rest = changed.entries.slice(spotsOnHearth.length);
      shelved = sections.map((sec) => (sec === changed ? { ...sec, entries: rest } : sec));
    }
  }

  shelved.forEach((section, i) => {
    const spot = spotFor(section.accepts);
    const unit = makeUnit(`s${i}`, section.name, section.accepts, spot.furniture, section.entries, spot, {
      maxWidth: spot.maxWidth,
      maxHeight: spot.maxHeight ?? (spot.furniture === "crate" ? 320 : tall(spot.y)),
    });
    if (!unit) return;
    if (unit.furniture === "crate") {
      // a crate stands on the floor. its height is not known until its stock is
      // laid out, so it is only here that we know where its feet go.
      const seated = { ...unit, fy: G.floorY - unit.height / 2 };
      const drop = seated.fy - unit.fy;
      units.push({
        ...seated,
        sleeves: unit.sleeves.map((sleeve) => ({ ...sleeve, y: sleeve.y + drop })),
      });
      return;
    }
    units.push(unit);
  });

  // the only things you can walk into are the things holding the canon
  for (const unit of units) {
    // the coffee table already has a footprint; the pile on it adds none
    if (unit.furniture === "table") continue;
    const along = unit.width / 2;
    const theta = (unit.rot * Math.PI) / 180;
    const dx = Math.abs(Math.cos(theta)) * along + 60;
    const dz = Math.abs(Math.sin(theta)) * along + 60;
    boxes.push({
      x0: unit.fx - dx,
      x1: unit.fx + dx,
      z0: unit.fz - dz,
      z1: unit.fz + dz,
    });
  }

  const set: TvSet = { x: G.roomX - 90, z: 70, length: 640, depth: 170, rot: -90, ...plan.set };

  /* The noticeboard hangs on the wall by the door, where a house keeps the
     things it means to get round to. It used to stand on an easel in the
     middle of the floor, which is not where anybody keeps one. */
  const board: Feature = {
    key: "board",
    label: "the noticeboard",
    fx: -G.roomX + 12,
    fy: G.floorY - 330,
    fz: 590,
    rot: 90,
    width: 260,
    height: 190,
    ...plan.board,
  };
  {
    const t = (board.rot * Math.PI) / 180;
    const dx = Math.abs(Math.cos(t)) * (board.width / 2) + 30;
    const dz = Math.abs(Math.sin(t)) * (board.width / 2) + 30;
    boxes.push({ x0: board.fx - dx, x1: board.fx + dx, z0: board.fz - dz, z1: board.fz + dz });
  }
  const cabinet = reach(set.length, set.depth, set.rot);
  boxes.push({ x0: set.x - cabinet.dx, x1: set.x + cabinet.dx, z0: set.z - cabinet.dz, z1: set.z + cabinet.dz });

  const home = furnished ? living : null;
  for (const piece of home?.furniture ?? standing) {
    const { dx, dz } = reach(piece.width, piece.depth, piece.rot);
    boxes.push({ x0: piece.x - dx - 20, x1: piece.x + dx + 20, z0: piece.z - dz - 20, z1: piece.z + dz + 20 });
  }

  /* hung high and away from where you come in: a pendant at eye level, a
     stride from the door, is a lamp in your face rather than a lit room */
  const lamps: readonly Lamp[] = plan.lamps ?? [
    { key: "pendant-a", x: -300, y: -232, z: -820 },
    { key: "pendant-b", x: 340, y: -232, z: -260 },
  ];

  return {
    sections,
    units,
    lamps,
    set,
    boxes,
    hatchZ: G.backZ + 60,
    board,
    home,
    loci,
    hearth: hearth
      ? {
          key: "fireplace",
          label: "the fireplace",
          fx: hearth.x - hearth.depth / 2 + 72,
          fy: G.floorY - 300,
          fz: hearth.z,
          rot: hearth.rot,
          width: hearth.width,
          height: 420,
        }
      : null,
    capsule: {
      key: "capsule",
      label: "the capsule",
      fx: -690,
      // standing on the floor: +y is down, so its middle is half its height up
      fy: G.floorY - CAPSULE.height / 2,
      fz: G.backZ + 160,
      rot: 18,
      ...CAPSULE,
      ...plan.capsule,
    },
    screen: {
      key: "set",
      label: "the set",
      fx: set.x,
      fy: G.floorY - (SET.sideboard + SET.foot + SET.height / 2),
      fz: set.z,
      rot: set.rot,
      width: SET.width + 40,
      height: SET.height + 40,
    },
    bounds: {
      xMin: -G.roomX + G.radius,
      xMax: G.roomX - G.radius,
      zMin: G.backZ + 240,
      zMax: G.frontZ - G.radius,
    },
    start: { x: 0, z: G.spawnZ, yaw: 0, pitch: 0, ...plan.start },
    ...(plan.ceiling === undefined ? {} : { ceiling: plan.ceiling }),
  };
}

/** Slide out of any furniture you have walked into. */
export function collide(
  x: number,
  z: number,
  boxes: readonly Box[],
  bounds: World["bounds"],
): [number, number] {
  const r = G.radius;
  let nx = Math.max(bounds.xMin, Math.min(bounds.xMax, x));
  let nz = Math.max(bounds.zMin, Math.min(bounds.zMax, z));
  for (const b of boxes) {
    if (nx > b.x0 - r && nx < b.x1 + r && nz > b.z0 - r && nz < b.z1 + r) {
      const left = nx - (b.x0 - r);
      const right = b.x1 + r - nx;
      const front = nz - (b.z0 - r);
      const back = b.z1 + r - nz;
      const least = Math.min(left, right, front, back);
      if (least === left) nx = b.x0 - r;
      else if (least === right) nx = b.x1 + r;
      else if (least === front) nz = b.z0 - r;
      else nz = b.z1 + r;
    }
  }
  return [nx, nz];
}

/** Is this somewhere a person fits: inside the walls, and in none of the furniture? */
export function clearAt(x: number, z: number, boxes: readonly Box[], bounds: World["bounds"]): boolean {
  const r = G.radius;
  if (x < bounds.xMin || x > bounds.xMax || z < bounds.zMin || z > bounds.zMax) return false;
  return !boxes.some((b) => x > b.x0 - r && x < b.x1 + r && z > b.z0 - r && z < b.z1 + r);
}

/**
 * The nearest place to stand. Sliding out of the furniture is nearly always
 * enough; between two pieces too close to stand between, each only pushes you
 * into the other, and the nearest place is somewhere outside both.
 */
export function standAt(x: number, z: number, boxes: readonly Box[], bounds: World["bounds"]): [number, number] {
  const slid = collide(x, z, boxes, bounds);
  if (clearAt(slid[0], slid[1], boxes, bounds)) return slid;
  for (let out = 20; out < 2000; out += 20) {
    for (let i = 0; i < 16; i++) {
      const turn = (i * Math.PI) / 8;
      const [px, pz] = [x + Math.cos(turn) * out, z + Math.sin(turn) * out];
      if (clearAt(px, pz, boxes, bounds)) return [px, pz];
    }
  }
  return slid;
}

/** Does the straight walk from one place to another go through a box? */
function through(ax: number, az: number, bx: number, bz: number, b: Box, r: number): boolean {
  let from = 0;
  let to = 1;
  for (const [start, step, low, high] of [
    [ax, bx - ax, b.x0 - r, b.x1 + r],
    [az, bz - az, b.z0 - r, b.z1 + r],
  ] as const) {
    if (Math.abs(step) < 1e-9) {
      if (start <= low || start >= high) return false;
      continue;
    }
    const [one, two] = [(low - start) / step, (high - start) / step];
    from = Math.max(from, Math.min(one, two));
    to = Math.min(to, Math.max(one, two));
    if (from >= to) return false;
  }
  return true;
}

/**
 * The way from here to there on foot: round the furniture, by its corners.
 * The first point is where you are and the last is where you are going; if
 * nothing gets there, those two are all there is.
 */
export function routeTo(
  from: { x: number; z: number },
  to: { x: number; z: number },
  boxes: readonly Box[],
  bounds: World["bounds"],
): { x: number; z: number }[] {
  // a hair inside the reach of the furniture, so brushing past a corner counts as past it
  const clear = (a: { x: number; z: number }, b: { x: number; z: number }) =>
    !boxes.some((box) => through(a.x, a.z, b.x, b.z, box, G.radius - 0.5));
  if (clear(from, to)) return [from, to];
  const r = G.radius + 1;
  const spots = [
    from,
    to,
    ...boxes
      .flatMap((b) => [
        { x: b.x0 - r, z: b.z0 - r },
        { x: b.x1 + r, z: b.z0 - r },
        { x: b.x0 - r, z: b.z1 + r },
        { x: b.x1 + r, z: b.z1 + r },
      ])
      .filter((p) => clearAt(p.x, p.z, boxes, bounds)),
  ];
  // the shortest way through them: a room has a few dozen corners, so the plain method will do
  const far = spots.map(() => Infinity);
  const back = spots.map(() => -1);
  const left = new Set(spots.keys());
  far[0] = 0;
  while (left.size) {
    let at = -1;
    for (const i of left) if (at < 0 || far[i]! < far[at]!) at = i;
    if (at === 1 || far[at] === Infinity) break;
    left.delete(at);
    for (const i of left) {
      const [a, b] = [spots[at]!, spots[i]!];
      const length = far[at]! + Math.hypot(b.x - a.x, b.z - a.z);
      if (length < far[i]! && clear(a, b)) {
        far[i] = length;
        back[i] = at;
      }
    }
  }
  if (far[1] === Infinity) return [from, to];
  const way = [];
  for (let i = 1; i >= 0; i = back[i]!) way.unshift(spots[i]!);
  return way;
}

/** Where you are `along` a walk, 0 at its start and 1 at its end. */
export function alongWay(way: readonly { x: number; z: number }[], along: number): { x: number; z: number } {
  const legs = way.slice(1).map((p, i) => Math.hypot(p.x - way[i]!.x, p.z - way[i]!.z));
  let left = legs.reduce((sum, leg) => sum + leg, 0) * along;
  for (const [i, leg] of legs.entries()) {
    if (left <= leg && leg > 0) {
      const [a, b] = [way[i]!, way[i + 1]!];
      return { x: a.x + ((b.x - a.x) * left) / leg, z: a.z + ((b.z - a.z) * left) / leg };
    }
    left -= leg;
  }
  return way[way.length - 1]!;
}

export type Camera = { x: number; z: number; yaw: number; pitch: number };

/** Which shelf you are standing closest to — what the room calls itself. */
export function nearestUnit(units: readonly Unit[], cam: Camera): Unit | undefined {
  let best: Unit | undefined;
  let bestDist = Infinity;
  for (const unit of units) {
    const d = Math.hypot(unit.fx - cam.x, unit.fz - cam.z);
    if (d < bestDist) {
      bestDist = d;
      best = unit;
    }
  }
  return best;
}

/** Where you are standing and which way you are looking, in degrees. */
export type Pose = { x: number; z: number; yaw: number; pitch: number };

/**
 * How tall the view is, in degrees, for a screen of this shape.
 *
 * Held across: on a wide screen a fixed height of view took in a hundred
 * degrees from side to side, which pulls whatever is near the edges out of
 * shape and pushes the shelf you came for to the far end of a corridor. A
 * phone held upright gets all the height there is before the ceiling bends.
 */
export function lensFor(aspect: number): number {
  const across = 76;
  const tall = (Math.atan(Math.tan((across * Math.PI) / 360) / Math.max(0.1, aspect)) * 360) / Math.PI;
  return Math.max(42, Math.min(72, tall));
}

/** As far back as you are ever stood to look at something you might want to take. */
const ARM = 830;

/**
 * Where to stand to take in a whole shelf, and which way to face it.
 *
 * A face turned by θ about Y looks out along (sin θ, cos θ), so the spot is
 * straight out from its middle, as far back as it takes for the whole face
 * to fit the view — which depends on the screen's shape. A fixed distance
 * worked on a wide monitor and left a phone held upright looking at two
 * cases of a bookcase. The furniture has the last word: where there is nowhere
 * to stand at that distance you stand further off, looking over whatever is in
 * the way. The facing is worked out from wherever that leaves you, so the shelf
 * is centred even if the ideal spot was out of reach.
 *
 * Yaw follows the camera's convention: forward is (sin yaw, −cos yaw).
 */
export function viewpointFor(
  unit: Face,
  world: Pick<World, "boxes" | "bounds">,
  /** the view's width over its height */
  aspect = 16 / 9,
  /** the camera's vertical field of view, in degrees */
  fov = lensFor(aspect),
): Pose {
  const theta = (unit.rot * Math.PI) / 180;
  const tanV = Math.tan((fov * Math.PI) / 360);
  const tanH = tanV * aspect;
  // room to spare: the hud takes a strip off the top and bottom of the view
  const margin = 1.38;
  /* But never out of reach of it. A phone held upright would have to stand at
     the far wall to fit a bookcase in, and there, picking a shelf from the list
     took you nowhere and left you nothing to take: closer, it is three cases
     and a thumb to look along the rest. */
  const whole = Math.max(unit.width / 2 / tanH, unit.height / 2 / tanV);
  const fit = Math.min(ARM, whole * margin);
  // a crate is shallow and you look down into it; a bookcase is deep
  const back = fit + (unit.furniture === "crate" ? 40 : 75);
  const spot = (out: number) => [unit.fx + Math.sin(theta) * out, unit.fz + Math.cos(theta) * out] as const;
  const free = (out: number) => clearAt(...spot(out), world.boxes, world.bounds);
  // nearer, as long as it all still fits: in front of the seats beats looking over them
  const least = whole * 0.94; // a face is counted with a little air round it
  let near = back;
  while (near > least && !free(near)) near -= 4;
  let [x, z] = near > least ? spot(near) : collide(...spot(back), world.boxes, world.bounds);
  for (let out = back; !clearAt(x, z, world.boxes, world.bounds); out += 20) {
    // nowhere along the line of it: then the nearest place there is
    if (out > back + 1600) {
      [x, z] = standAt(...spot(back), world.boxes, world.bounds);
      break;
    }
    [x, z] = spot(out);
  }
  const dx = unit.fx - x;
  const dz = unit.fz - z;
  const yaw = (Math.atan2(dx, -dz) * 180) / Math.PI;
  // +y is down in this model, and a positive pitch looks up
  const pitch = (Math.atan2(-unit.fy, Math.hypot(dx, dz)) * 180) / Math.PI;
  return { x, z, yaw, pitch: Math.max(-42, Math.min(42, pitch)) };
}
