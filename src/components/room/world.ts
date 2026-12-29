import { NOTHING_MOVED, pieceNames, sameName, type Arrangement, type Place, type Stood } from "@/lib/arrange";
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

/** A case on the table is its own size, not the size of a grid slot. */
export const LYING = { w: 80, h: 104 } as const;
/** The pitch of a pile: a case with its band round it, and the air it lets in under the next. */
export const PILED = 24;
/** Past four you cannot look down on the top one: they start another pile beside it. */
const PILE = 4;
/** How far each of two piles is from the middle of them. */
const APART = 46;
/** A case in a pile: how far across and away from its middle, how high up its own middle is, and which way it was dropped. */
export type Lying = { readonly x: number; readonly y: number; readonly high: number; readonly turn: number };

/**
 * The played-to-death pile is a pile, not a grid: each case dropped on the
 * last, a little askew, the top one the one you went back to.
 */
export function lying(sleeves: readonly Pick<Sleeve, "key">[]): readonly Lying[] {
  const piles = sleeves.length > PILE ? 2 : 1;
  return sleeves.map(({ key }, nth) => {
    const i = Math.floor(nth / piles);
    const aside = piles === 1 ? 0 : nth % 2 ? APART : -APART;
    return {
      x: aside + Math.sin(i * 2.1) * (10 / piles),
      y: Math.cos(i * 1.7) * 8,
      high: PILED / 2 + i * PILED,
      turn: (((hash(key) % 31) - 15) / piles) * (Math.PI / 180),
    };
  });
}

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
  /** the picture itself: its size, and how far off the floor its bottom edge is */
  readonly picture: { readonly width: number; readonly height: number; readonly foot: number };
  /** thrown on a white screen from across the room, where there is no set to stand on a sideboard */
  readonly projected?: boolean;
};

/**
 * Something with a face you walk up to and look at: a shelf, the set, the
 * capsule. Enough to work out where to stand to see all of it.
 */
export type Face = Pick<Unit, "fx" | "fy" | "fz" | "rot" | "width" | "height"> & {
  readonly key?: string;
  readonly furniture?: Furniture;
} & Partial<Pick<Unit, "slot" | "sleeves">>;

/**
 * The card with a shelf's name on it: how big, and how far under the middle of
 * the shelf its own middle is. On a crate it stands up out of the top, and
 * before a pile it lies clear of the longest corner of anything in it. The
 * renderer hangs it by this and `viewpointFor` stands you where you can read
 * it, so that the two cannot disagree.
 */
export function signOf(unit: Pick<Unit, "furniture" | "width" | "height">): { readonly width: number; readonly height: number; readonly down: number } {
  const crate = unit.furniture === "crate";
  const width = Math.min(unit.width - 30, crate ? 300 : 480);
  return { width, height: width * (150 / 1024), down: crate ? -unit.height / 2 - 24 : unit.furniture === "table" ? LYING.h / 2 + 26 : unit.height / 2 + 56 };
}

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
  /** what stands on the floor here in place of a wooden crate: what to call it, how much wider it is than its stock, and how deep */
  readonly casing?: {
    readonly label: string;
    readonly wider: number;
    readonly depth: number;
    /** how high its stock is held off the floor, so that what is in front of it hides none of it */
    readonly raised?: number;
  };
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
  /** the way in, where that is not in the middle of the wall behind you. a home says so itself */
  readonly door?: Home["door"];
  /**
   * What is built on to the walls. You cannot get close enough to walk into any
   * of it, but a thing being pushed back against that wall would, and so would a
   * picture being hung on it. What a wall is lined with from the floor up has a
   * key that begins with `boxes`.
   */
  readonly fixed?: readonly (Standing & Pick<Thing, "label" | "height" | "from">)[];
  /** the flat faces of walls that are not the four outside ones, each part of something in `standing` */
  readonly walls?: readonly Wall[];
  /** a round hole through one of those walls, at its narrowest: wider at your eyes than it is at your feet, which is all that `standing` knows of it */
  readonly hole?: Hole;
};

/** Its middle, +y down like the rest, and how far it is from there to the edge. */
export type Hole = { readonly x: number; readonly y: number; readonly r: number };

/** A flat upright face a picture could hang on: a place on it, the way it faces, and how far it runs either side of that place. */
export type Wall = Stood & {
  readonly half: number;
  readonly low: number;
  /** the thing it is a face of, if it is not one of the four outside walls */
  readonly of?: string;
};

/** The parts of a lived-in room that are architecture rather than furniture. */
export type Home = {
  readonly furniture: readonly Furnishing[];
  /** a window in the back wall: its centre across, its middle (+y down), its size */
  readonly window: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  /** the door in the front wall you came in by */
  readonly door: { readonly x: number; readonly width: number; readonly height: number };
  /** where the rugs lie, and how one that has been moved is turned */
  readonly rugs: readonly { x: number; z: number; width: number; depth: number; rot?: number }[];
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
  /** somebody put it here: the case on a stand, or in a slim frame, and not one of the gilt ones the room came with */
  readonly put?: true;
  /** the thing it stands on, by its key, if that is not the floor. x, y, z and rot are still the room's */
  readonly on?: string;
};

/** The part of a thing that is level, how high off the floor, and where it is from the thing's own middle. */
export type Top = { readonly high: number; readonly x: number; readonly z: number; readonly width: number; readonly depth: number };

/** Anything standing in the room: its footprint, turned by rot, and how far up it goes. */
export type Thing = Stood & {
  readonly key: string;
  readonly label: string;
  readonly width: number;
  readonly depth: number;
  readonly height: number;
  /** how far off the floor it starts, for what hangs */
  readonly from?: number;
  /** it lies on the floor, and things stand on it */
  readonly flat?: true;
  /** part of the building, or bolted to it */
  readonly built?: true;
  /** where a piece can be stood on it, if one can */
  readonly top?: Top;
  /** the shelves (by unit key) and the pieces (by locus key) that go where it goes */
  readonly carries: readonly string[];
  /** what of it you walk into */
  readonly boxes: readonly Box[];
  /** as big as it can come to be, for what gets wider and taller with every piece that is put on it */
  readonly grows?: { readonly width: number; readonly height: number };
};
/** Something you can pick up and stand somewhere else. */
export type Movable = Thing & { readonly built?: undefined };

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
  /** the way in, where this building has said: see Plan */
  readonly door?: Home["door"];
  /** the walls that are inside the four outside ones, where there are any */
  readonly walls?: readonly Wall[];
  /** and the round hole in one of them, if that is how you get through it */
  readonly hole?: Hole;
  /** everything on the floor and what is built in, where it is now */
  readonly things: readonly Thing[];
  /** the ones of those you can move */
  readonly movable: readonly Movable[];
  /**
   * As much of the arrangement as there was room for. Make the next one out of
   * this and not out of what was read back: a thing that was refused its place
   * would otherwise go there by itself the day the way was clear.
   */
  readonly arrangement: Arrangement;
  /**
   * What cannot be got to or seen as the room stands, by key. Nothing, in any
   * building as it comes. But a shelf that has had forty more pieces put on it
   * is looked at from further off, and there may be a chair there by now: that
   * is not a reason to refuse everything else in the room a new place.
   */
  readonly already: ReadonlyMap<string, Shut["how"]>;
};

/** The room before anybody touched it. */
type AsItCame = Omit<World, "things" | "movable" | "arrangement" | "already">;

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
/** and how far it is from front to back */
const CHEST = 180;

/** The set: a picture about two metres across, its foot on the sideboard. */
export const SET = { width: 600, height: 338, sideboard: 168, foot: 14 } as const;

/** How far off its wall a projection screen hangs. */
export const HUNG = 34;

/** How far a footprint reaches along x and z once it is turned by rot. */
export function reach(width: number, depth: number, rot: number): { dx: number; dz: number } {
  const t = (rot * Math.PI) / 180;
  const c = Math.abs(Math.cos(t));
  const s = Math.abs(Math.sin(t));
  return { dx: (width / 2) * c + (depth / 2) * s, dz: (width / 2) * s + (depth / 2) * c };
}

/** Does the capsule stand further in than the back wall lets you walk? Nearly every building has it up against that, and then it needs no footprint. */
const outInTheRoom = (capsule: Feature): boolean => capsule.fz > G.backZ + 240;

const tall = (y: number) => 2 * Math.min(y - G.ceilY, G.floorY - y) - 8;
/**
 * Where each shelf lives. The first section gets the tall bookcase on the
 * back wall — the one you walk in facing — and the rest fill the room in the
 * order you meet them.
 */

function spotsIn(furnished: boolean, plan: Plan): (a: Accepts) => Spot {
  /* Each spot says how much room it has. The back wall stops short of the
     capsule standing in its corner; the right-hand wall stops short of the
     set; a crate is waist height at most. A bookcase's height is whatever
     the room leaves between its middle and the nearer of floor and ceiling. */
  const spots: Record<"changed" | "played" | "good" | "odds", Spot> = {
    changed: { furniture: "shelf", x: 0, y: -50, z: G.backZ + 80, rot: 0, tilt: 0, maxWidth: 1000, ...plan.spots?.changed },
    /* In a home the coffee table holds the played-to-death pile, its origin on
       the tabletop, 119 up. It is at the near end, where you stand over it: from
       a table's length away a cover lying down is a line. */
    played: furnished
      ? { furniture: "table", x: 640, y: G.floorY - 119, z: 138, rot: 0, tilt: 90, maxWidth: 140, maxHeight: 290, ...plan.spots?.played }
      : { furniture: "shelf", x: -(G.roomX - 30), y: -50, z: -760, rot: 90, tilt: 0, maxWidth: 1000, ...plan.spots?.played },
    good: { furniture: "shelf", x: G.roomX - 30, y: -50, z: -760, rot: -90, tilt: 0, maxWidth: 690, ...plan.spots?.good },
    // in a home, out of the line between the door and the fire
    odds: { furniture: "crate", x: furnished ? -560 : -430, y: 150, z: furnished ? -480 : -120, rot: 20, tilt: 0, maxWidth: 520, ...plan.spots?.odds },
  };

  /* Which shelf goes where is decided by what it is, not by where it falls in
     the list. By position, a canon with no played-to-death pieces put "the
     good shelf" wherever the played-to-death shelf would have gone. */
  return (a) => (a.highlighted ? spots.played : a.weight === 3 ? spots.changed : a.weight === 2 ? spots.good : spots.odds);
}
/** and how wide and how tall what goes there can be, however many are put on it */
const mostAt = (spot: Spot) => ({ width: spot.maxWidth, height: spot.maxHeight ?? (spot.furniture === "crate" ? 320 : tall(spot.y)) });

/** The room as it comes: buildWorld, further down, is this with everything where it has been put since. */
function asItCame(
  entries: readonly Entry[],
  shelfNames: readonly string[] | undefined,
  furnished: boolean,
  standing: readonly Standing[],
  plan: Plan,
): AsItCame {
  const sections = sectionsFor(entries, shelfNames);
  const units: Unit[] = [];
  const boxes: Box[] = [];

  const spotFor = spotsIn(furnished, plan);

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
    const most = mostAt(spot);
    const unit = makeUnit(`s${i}`, section.name, section.accepts, spot.furniture, section.entries, spot, { maxWidth: most.width, maxHeight: most.height });
    if (!unit) return;
    if (unit.furniture === "crate") {
      // a crate stands on the floor. its height is not known until its stock is
      // laid out, so it is only here that we know where its feet go.
      const seated = { ...unit, fy: G.floorY - unit.height / 2 - (spot.casing?.raised ?? 0) };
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

  const set: TvSet = {
    x: G.roomX - 90,
    z: 70,
    length: 640,
    depth: 170,
    rot: -90,
    picture: { width: SET.width, height: SET.height, foot: SET.sideboard + SET.foot },
    ...plan.set,
  };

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

  const capsule: Feature = {
    key: "capsule",
    label: "the capsule",
    fx: -690,
    // standing on the floor: +y is down, so its middle is half its height up
    fy: G.floorY - CAPSULE.height / 2,
    fz: G.backZ + 160,
    rot: 18,
    ...CAPSULE,
    ...plan.capsule,
  };
  if (outInTheRoom(capsule)) {
    const { dx, dz } = reach(capsule.width, CHEST, capsule.rot);
    boxes.push({ x0: capsule.fx - dx - 20, x1: capsule.fx + dx + 20, z0: capsule.fz - dz - 20, z1: capsule.fz + dz + 20 });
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
    capsule,
    screen: {
      key: "set",
      label: "the set",
      fx: set.x,
      fy: G.floorY - (set.picture.foot + set.picture.height / 2),
      fz: set.z,
      rot: set.rot,
      width: set.picture.width + 40,
      height: set.picture.height + 40,
    },
    bounds: {
      xMin: -G.roomX + G.radius,
      xMax: G.roomX - G.radius,
      zMin: G.backZ + 240,
      zMax: G.frontZ - G.radius,
    },
    start: { x: 0, z: G.spawnZ, yaw: 0, pitch: 0, ...plan.start },
    ...(plan.ceiling === undefined ? {} : { ceiling: plan.ceiling }),
    ...(plan.door === undefined ? {} : { door: plan.door }),
    ...(plan.walls === undefined ? {} : { walls: plan.walls }),
    ...(plan.hole === undefined ? {} : { hole: plan.hole }),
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
 * into the other, and the nearest place is somewhere outside both. Told where
 * you came in, it is also somewhere you can get back there from: a sofa put
 * down across a corner with you in it leaves you on the outside of it.
 */
export function standAt(x: number, z: number, boxes: readonly Box[], bounds: World["bounds"], start?: { x: number; z: number }): [number, number] {
  const slid = collide(x, z, boxes, bounds);
  const open = { boxes, bounds, start: start! };
  const free = (px: number, pz: number) => clearAt(px, pz, boxes, bounds) && (!start || groundOf(open)(px, pz) || groundOf(open, "squeezed")(px, pz));
  if (free(slid[0], slid[1])) return slid;
  for (let out = 20; out < 2000; out += 20) {
    for (let i = 0; i < 16; i++) {
      const turn = (i * Math.PI) / 8;
      const [px, pz] = [x + Math.cos(turn) * out, z + Math.sin(turn) * out];
      if (free(px, pz)) return [px, pz];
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

/** how far to the side something can be and still be what you are looking at, in degrees */
const ASIDE = 42;
/**
 * Which of these you are standing at: the nearest that you are facing and that
 * is within reach. It used to be the nearest and no more than that, and with
 * your back to the bookcase the room said you were at the crate behind you.
 */
export function nearestUnit<T extends Face>(units: readonly T[], cam: Camera, reach = Infinity): T | undefined {
  let best: T | undefined;
  let bestDist = reach;
  const [ahead, right] = turnOf(cam.yaw);
  for (const unit of units) {
    const at = { x: unit.fx, z: unit.fz, rot: unit.rot };
    const half = unit.width / 2;
    const { x: along, z: out } = into(at, cam.x, cam.z);
    const near = outOf(at, Math.max(-half, Math.min(half, along)), 0);
    const [dx, dz] = [near.x - cam.x, near.z - cam.z];
    const d = Math.hypot(dx, dz);
    // the nearest of it is in front of you, or you are looking along it at some more of it
    const look = into({ x: 0, z: 0, rot: unit.rot }, right, -ahead);
    const met = along + (look.x * out) / -look.z;
    const facing = d < 1 || dx * right - dz * ahead > d * Math.cos((ASIDE * Math.PI) / 180) || (look.z < -0.4 && out > 0 && Math.abs(met) <= half);
    if (facing && d < bestDist) {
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

type Round = { readonly out: number; readonly round: number };
/**
 * The nearest to square on that will do, from as far off as `back` or not much
 * nearer: a crate has its name standing up over it, and from any nearer that is
 * off the top. If there is nowhere like that, then from no nearer than takes all
 * of it in; and if there is nowhere like that either, the furthest off there is.
 * Asked on every frame of something being carried, so not in small steps.
 */
function roundTo(does: (at: Round) => boolean, least: number, back: number): Round | null {
  let next: Round | null = null;
  for (const [from, to] of [[back, back - 40], [back - 40, least], [least, OVER]] as const) {
    // any further round than this and it is the end of it you are looking at
    for (let turn = 0; turn <= 56; turn += 7) {
      for (const side of turn ? [1, -1] : [1]) {
        const round = (side * turn * Math.PI) / 180;
        for (let out = from; out >= Math.max(next ? next.out + 1 : 0, to); out -= 20) {
          if (!does({ out, round })) continue;
          next = { out, round };
          break;
        }
        if (next && to !== OVER) return next;
      }
    }
  }
  return next;
}

/** As far back as you are ever stood to look at something you might want to take. */
const ARM = 830;
/** And no nearer than this to the middle of what you are looking down on. */
const OVER = 120;

/**
 * Somewhere well on to a case, as near as there is to `down` under the middle of
 * a shelf: how far along from the middle, and how far under it. Of what lies in
 * a pile on a table it is the top one, or the last of the top ones: the middle
 * of the pile is the side of one near the bottom.
 */
function caseNear(unit: Face, down: number): { aside: number; down: number } {
  const { slot, sleeves, furniture } = unit;
  if (!slot || !sleeves) return { aside: 0, down };
  if (furniture === "table") {
    const top = lying(sleeves).at(-1);
    return top ? { aside: sleeves.length > PILE ? Math.sign(top.x) * APART : 0, down: -top.high - PILED / 2 } : { aside: 0, down };
  }
  const within = (at: number, reach: number, from: number) => Math.min(from + reach, Math.max(from - reach, at));
  let best = { aside: 0, down, off: Infinity };
  for (const sleeve of sleeves) {
    const [x, y] = [within(0, slot.w * 0.3, sleeve.left + slot.w / 2 - unit.width / 2), within(down, slot.h * 0.36, sleeve.y - unit.fy)];
    const off = Math.hypot(x, y - down);
    if (off < best.off) best = { aside: x, down: y, off };
  }
  return best;
}

/**
 * Where to stand to take in a whole shelf, and which way to face it.
 *
 * A face turned by θ about Y looks out along (sin θ, cos θ), so the spot is
 * straight out from its middle, as far back as it takes for the whole face
 * to fit the view — which depends on the screen's shape. A fixed distance
 * worked on a wide monitor and left a phone held upright looking at two
 * cases of a bookcase. The furniture has the last word: where there is nowhere
 * to stand at that distance you stand a little to one side, or failing that
 * further off, looking over whatever is in the way. The facing is worked out from wherever that leaves you, so the shelf
 * is centred even if the ideal spot was out of reach.
 *
 * What you cannot look over is a wall. The trolley in the vault stands with its
 * front to one, and as far back from it as you would like to be is the next
 * room: the list walked you out there and stood you facing the steel of the
 * door. So you go round it until there is nothing of the building in between.
 *
 * You are looking at one of the cases on it, not at the middle of it. The middle
 * of a shelf with two rows is the board between them, and the middle of one with
 * an even number across is the gap: you arrived with nothing to take, and the
 * name of the shelf under the bottom of the picture. So it is the shelf and its
 * name that have to fit, and the case nearest the middle of that is dead ahead.
 *
 * Yaw follows the camera's convention: forward is (sin yaw, −cos yaw).
 */
export function viewpointFor(
  unit: Face,
  /** given where you come in as well, it never stands you in a gap there is no way into: nor, once there, out of. given what is in it, never behind a wall */
  world: Pick<World, "boxes" | "bounds"> & Partial<Pick<World, "start" | "things">>,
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
  const named = unit.furniture === "shelf" ? signOf({ ...unit, furniture: "shelf" }) : null;
  // from the top of the shelf to the bottom of its name
  const tall = named ? unit.height / 2 + named.down + named.height / 2 : unit.height;
  // no lower than level, though: look down at a bookcase and every upright in it leans
  const { aside, down } = caseNear(unit, named ? Math.min((tall - unit.height) / 2, Math.max(0, -unit.fy)) : 0);
  const whole = Math.max((unit.width / 2 + Math.abs(aside)) / tanH, tall / 2 / tanV);
  const fit = Math.min(ARM, whole * margin);
  // a crate is shallow and you look down into it; a bookcase is deep
  const back = fit + (unit.furniture === "crate" ? 40 : 75);
  const [ax, ay, az] = [unit.fx + Math.cos(theta) * aside, unit.fy + down, unit.fz - Math.sin(theta) * aside];
  const spot = (out: number, round = 0) => [ax + Math.sin(theta + round) * out, az + Math.cos(theta + round) * out] as const;
  const ground = world.start && groundOf({ ...world, start: world.start });
  const stands = (x: number, z: number) => clearAt(x, z, world.boxes, world.bounds) && (!ground || ground(x, z));
  const free = (out: number) => stands(...spot(out));
  // nearer, as long as it all still fits: in front of the seats beats looking over them
  // a face is counted with a little air round it; a name needs some, or it is under the buttons along the bottom
  const least = named ? whole * 1.08 + 75 : whole * 0.94;
  let near = back;
  // what lies on a table is looked down on, from as near the edge of it as you can stand: from any further off a cover is a line
  const flat = liesFlat(unit);
  if (flat) for (near = OVER; near < back && !free(near); ) near += 4;
  else while (near > least && !free(near)) near -= 4;
  let [x, z] = flat || near > least ? spot(near) : collide(...spot(back), world.boxes, world.bounds);
  /* A table where you would have stood: a few steps round it is better than the
     far side of it, looking at the shelf over the lamps. */
  for (let swing = 0; named && near <= least && swing <= 27; swing += 3) {
    const found = [1, -1].flatMap((side) => {
      const round = (side * swing * Math.PI) / 180;
      // the near end of it comes towards you as you go
      const enough = least + (Math.sin(Math.abs(round)) * unit.width) / 2;
      for (let out = back; out === back || out > enough; out -= 8) if (stands(...spot(out, round))) return [spot(out, round)];
      return [];
    })[0];
    if (!found) continue;
    [x, z] = found;
    break;
  }
  for (let out = back; !stands(x, z); out += 20) {
    // nowhere along the line of it: then the nearest place there is
    if (out > back + 1600) {
      [x, z] = standAt(...spot(back), world.boxes, world.bounds, world.start);
      break;
    }
    [x, z] = spot(out);
  }
  const walls = world.things?.filter((thing) => thing.built && thing.height > EYES) ?? [];
  if (walls.length && hidden(walls, unit, { x, z }, 0)) {
    const found = roundTo(({ out, round }) => {
      const [px, pz] = spot(out, round);
      return stands(px, pz) && !hidden(walls, unit, { x: px, z: pz }, 0);
    }, least, back);
    if (found) [x, z] = spot(found.out, found.round);
  }
  const dx = ax - x;
  const dz = az - z;
  const yaw = (Math.atan2(dx, -dz) * 180) / Math.PI;
  // +y is down in this model, and a positive pitch looks up
  let pitch = (Math.atan2(-ay, Math.hypot(dx, dz)) * 180) / Math.PI;
  /* Where there was not the room to stand far enough off, in an aisle, you look
     a hair lower than the case, and its name is off the bottom edge. */
  if (named) {
    const foot = Math.atan2(-unit.fy - named.down - named.height / 2, Math.hypot(dx, dz) - 85) + Math.atan(tanV * 0.88);
    pitch = Math.min(pitch, Math.max(pitch - 1, (foot * 180) / Math.PI));
  }
  return { x, z, yaw, pitch: Math.max(-42, Math.min(42, pitch)) };
}

/* ====================================================================
   Moving things about

   Everything above is the room as it comes. From here on is what somebody
   has done to it since: what can be moved, whether it can stand where they
   want it, and where a piece goes that is not on its shelf. The rule under
   all of it is that a room can be arranged badly but not broken. From where
   you come in you can always walk to every shelf, the set, the capsule and
   the noticeboard, and see them when you get there.
   ==================================================================== */

type Point = { readonly x: number; readonly z: number };
/** A footprint: across its front, back to front, and the way that front is turned. */
type Rect = Stood & { readonly width: number; readonly depth: number };

const turnOf = (rot: number) => {
  const t = (rot * Math.PI) / 180;
  return [Math.cos(t), Math.sin(t)] as const;
};
/** A place measured from the middle of a thing, in the room. */
export function outOf(thing: Stood, x: number, z: number): Point {
  const [cos, sin] = turnOf(thing.rot);
  return { x: thing.x + x * cos + z * sin, z: thing.z - x * sin + z * cos };
}
/** And the other way about. */
export function into(thing: Stood, x: number, z: number): Point {
  const [cos, sin] = turnOf(thing.rot);
  const [dx, dz] = [x - thing.x, z - thing.z];
  return { x: dx * cos - dz * sin, z: dx * sin + dz * cos };
}

/** Is one standing in the other? Pushed up against it is not in it. */
function overlaps(a: Rect, b: Rect): boolean {
  const [dx, dz] = [b.x - a.x, b.z - a.z];
  if (Math.hypot(dx, dz) >= (Math.hypot(a.width, a.depth) + Math.hypot(b.width, b.depth)) / 2) return false;
  const [[ac, as], [bc, bs]] = [turnOf(a.rot), turnOf(b.rot)];
  for (const [x, z] of [[ac, -as], [as, ac], [bc, -bs], [bs, bc]] as const) {
    const half =
      Math.abs(ac * x - as * z) * a.width + Math.abs(as * x + ac * z) * a.depth + Math.abs(bc * x - bs * z) * b.width + Math.abs(bs * x + bc * z) * b.depth;
    if (Math.abs(dx * x + dz * z) > half / 2 - 1) return false;
  }
  return true;
}

/** Is all of it inside the four walls? Not a number is nowhere, and so not inside anything. */
function indoors(r: Rect): boolean {
  const { dx, dz } = reach(r.width, r.depth, r.rot);
  return r.x - dx >= -G.roomX - 0.5 && r.x + dx <= G.roomX + 0.5 && r.z - dz >= G.backZ - 0.5 && r.z + dz <= G.frontZ + 0.5;
}

/* ---------- where you can walk ---------- */

/**
 * Everywhere you can walk to from where you come in, asked of a place.
 *
 * The floor in squares fifteen across, and a flood from the door. A square is
 * a good deal smaller than the least of the furniture with you beside it, so
 * two corners that are both clear have a clear step between them, and nothing
 * is ever called reachable that is not. The other way about it is strict: you
 * go through with a hand's breadth to spare, because a gap that is only just
 * as wide as you are is one you could spend all evening trying to line up with.
 */
const CAREFUL = { pace: 15, spare: 6 } as const;
/** The same by somebody who squeezes: to tell whether you, who are standing there, could have got there. */
const SQUEEZED = { pace: 5, spare: 0 } as const;
type Ground = (x: number, z: number) => boolean;
const grounds = { careful: new WeakMap<readonly Box[], Ground>(), squeezed: new WeakMap<readonly Box[], Ground>() };

function groundOf({ boxes, bounds, start }: { boxes: readonly Box[]; bounds: World["bounds"]; start: Point }, how: keyof typeof grounds = "careful"): Ground {
  const known = grounds[how].get(boxes);
  if (known) return known;
  const { pace, spare } = how === "careful" ? CAREFUL : SQUEEZED;
  const r = G.radius + spare;
  // laid out from where you come in, so that you come in on a corner of it, with a row to spare all round that nobody can stand on
  const x0 = start.x - (Math.floor((start.x - bounds.xMin) / pace) + 1) * pace;
  const z0 = start.z - (Math.floor((start.z - bounds.zMin) / pace) + 1) * pace;
  const across = Math.floor((bounds.xMax - x0) / pace) + 2;
  const down = Math.floor((bounds.zMax - z0) / pace) + 2;
  /** 0 not been to, 1 in the furniture or the wall, 2 been to */
  const floor = new Uint8Array(across * down);
  floor.fill(1, 0, across).fill(1, across * (down - 1));
  for (let j = 1; j < down; j++) floor[j * across - 1] = floor[j * across] = 1;
  for (const b of boxes) {
    const from = Math.max(0, Math.floor((b.x0 - r - x0) / pace) + 1);
    const to = Math.min(across, Math.ceil((b.x1 + r - x0) / pace));
    const last = Math.min(down, Math.ceil((b.z1 + r - z0) / pace));
    if (to > from) for (let j = Math.max(0, Math.floor((b.z0 - r - z0) / pace) + 1); j < last; j++) floor.fill(1, j * across + from, j * across + to);
  }
  // a run at a time along each row: the floor is mostly open, and a square at a time is four questions about every square
  const next = [Math.round((start.z - z0) / pace) * across + Math.round((start.x - x0) / pace)];
  while (next.length) {
    let at = next.pop()!;
    if (floor[at] !== 0) continue;
    while (floor[at - 1] === 0) at--;
    for (let first = true; floor[at] === 0; at++, first = false) {
      floor[at] = 2;
      // only where a run begins above or below: the rest of it is found from there
      if (floor[at - across] === 0 && (first || floor[at - across - 1] !== 0)) next.push(at - across);
      if (floor[at + across] === 0 && (first || floor[at + across - 1] !== 0)) next.push(at + across);
    }
  }
  const ground: Ground = (x, z) => {
    const [i, j] = [Math.floor((x - x0) / pace), Math.floor((z - z0) / pace)];
    // from right up against something the nearest of it can be two squares off
    for (let b = Math.max(0, j - 1); b < Math.min(down, j + 3); b++) {
      for (let a = Math.max(0, i - 1); a < Math.min(across, i + 3); a++) {
        if (floor[b * across + a] !== 2) continue;
        const [px, pz] = [x0 + a * pace, z0 + b * pace];
        if (!boxes.some((box) => through(x, z, px, pz, box, G.radius))) return true;
      }
    }
    return false;
  };
  grounds[how].set(boxes, ground);
  return ground;
}

/* ---------- what there is ---------- */

/** All the way up. */
const UP = 2000;

/**
 * What each thing is called, how tall it is, and the level part of it. Heights
 * are of what is drawn, with whatever is kept on it. Anything not here, or
 * said to be built, stays where the building put it.
 */
const KNOWN: Readonly<Record<string, Pick<Thing, "label" | "height" | "built" | "top">>> = {
  sofa: { label: "the sofa", height: 150 },
  armchair: { label: "the armchair", height: 240 },
  "coffee-table": { label: "the coffee table", height: 124, top: { high: 119, x: 0, z: 0, width: 330, depth: 176 } },
  // its lamp takes up all there is of the top
  "side-table": { label: "the lamp table", height: 305 },
  console: { label: "the wireless and its table", height: 262, top: { high: 164, x: 0, z: -6, width: 296, depth: 86 } },
  clock: { label: "the tall clock", height: 460 },
  "plant-window": { label: "the plant", height: 296 },
  "plant-sofa": { label: "the plant", height: 190 },
  "reading-table": { label: "the reading table", height: 213, top: { high: 138, x: 0, z: 0, width: 640, depth: 172 } },
  "carved-chair": { label: "the carved chair", height: 432 },
  globe: { label: "the globe", height: 190 },
  lectern: { label: "the lectern", height: 235 },
  bust: { label: "the bust", height: 300 },
  // it stands behind the stool drawn up to it
  desk: { label: "the desk", height: 232, top: { high: 158, x: 0, z: -36, width: 396, depth: 188 } },
  chair: { label: "the green chair", height: 194 },
  pallet: { label: "the pallet", height: 171 },
  "hand-truck": { label: "the hand truck", height: 254 },
  // three treads and a rail to hold: the top one is as wide as a stand is
  steps: { label: "the steps", height: 253, top: { high: 137, x: 0, z: -40, width: 98, depth: 80 } },
  // its seat is not as wide as a stand is
  stool: { label: "the stool", height: 91 },
  // bolted to the floor, the way seats in a picture house are
  "row-a": { label: "the front row", height: 178, built: true },
  "row-b": { label: "the middle row", height: 178, built: true },
  "row-c": { label: "the back row", height: 178, built: true },
  // somebody has left two leaflets at the one end of it
  bench: { label: "the bench", height: 95, top: { high: 90, x: -46, z: 0, width: 150, depth: 80 } },
  "palm-door": { label: "the plant", height: 243 },
  "palm-side": { label: "the plant", height: 243 },
  rope: { label: "the rope", height: 184 },
  // the mantel, in front of the chimney breast
  fireplace: { label: "the fireplace", height: UP, built: true, top: { high: 225, x: 0, z: 23, width: 490, depth: 102 } },
  projection: { label: "the projection room", height: UP, built: true },
  "rack-left": { label: "the rack", height: 512, built: true },
  "rack-middle": { label: "the rack", height: 512, built: true },
  "rack-right": { label: "the rack", height: 512, built: true },
  "rack-front": { label: "the rack", height: 512, built: true },
  "rack-back": { label: "the rack", height: 512, built: true },
  "wall-left": { label: "the wall", height: UP, built: true },
  "wall-right": { label: "the wall", height: UP, built: true },
  "round-door": { label: "the round door", height: 494, built: true },
  block: { label: "a wall of boxes", height: 580, built: true },
};

/**
 * The library has books to the cornice on three walls, either side of the fire
 * and between the canon's own shelves. You cannot get close enough to walk into
 * them, so nothing else on the plan needs them; a clock being pushed back
 * against that wall does.
 */
const BOOKS: readonly Rect[] = [
  { x: -G.roomX + 53, z: -29, rot: 90, width: 898, depth: 106 },
  { x: -G.roomX + 53, z: -1252, rot: 90, width: 420, depth: 106 },
  { x: -202, z: G.backZ + 53, rot: 0, width: 1520, depth: 106 },
  { x: G.roomX - 53, z: -422, rot: -90, width: 1976, depth: 106 },
];

/** Everything on the floor and what is built in, where it came. In the order asItCame put its boxes down. */
function thingsIn(came: AsItCame, standing: readonly Standing[], plan: Plan): Thing[] {
  const box = came.boxes.values();
  const next = () => [box.next().value!];
  const things: Thing[] = [];
  const spotFor = spotsIn(came.home !== null, plan);
  for (const u of came.units) {
    if (u.furniture === "table") continue;
    const at = { x: u.fx, z: u.fz, rot: u.rot };
    const most = mostAt(spotFor(u.accepts));
    if (u.furniture === "crate") {
      // with its lip, and its sign standing up out of it
      const { label, wider, depth, raised = 0 } = plan.spots?.odds?.casing ?? { label: "the crate", wider: 14, depth: 84 };
      const grows = { width: most.width + wider, height: most.height + raised + 46 };
      things.push({ ...at, key: "crate", label, width: u.width + wider, depth, height: u.height + raised + 46, grows, carries: [u.key], boxes: next() });
    } else {
      const label = came.home ? "a bookcase" : "a set of shelves";
      const high = (height: number) => G.floorY - u.fy + height / 2 + 28;
      things.push({ ...at, key: u.key, label, width: u.width, depth: 150, height: high(u.height), grows: { width: most.width, height: high(most.height) }, built: true, carries: [], boxes: next() });
    }
  }
  const { board, set, capsule } = came;
  things.push(
    {
      key: "board", label: board.label, x: board.fx, z: board.fz, rot: board.rot, width: board.width, depth: 24,
      from: G.floorY - board.fy - board.height / 2, height: G.floorY - board.fy + board.height / 2, built: true, carries: [], boxes: next(),
    },
    // the cabinet, and the set on it
    { key: "set", label: "the set", x: set.x, z: set.z, rot: set.rot, width: set.length, depth: set.depth, height: 535, built: true, carries: [], boxes: next() },
  );
  const floor: readonly Standing[] = came.home?.furniture ?? standing;
  for (const { key, x, z, rot, width, depth } of floor) {
    const pile = came.units.find((u) => u.furniture === "table" && KNOWN[key]?.top && holds({ x, z, rot, width, depth }, u.fx, u.fz));
    const known = KNOWN[key] ?? { label: `the ${key.replace(/-/g, " ")}`, height: 240, built: true as const };
    things.push({ ...known, key, x, z, rot, width, depth, carries: pile ? [pile.key] : [], boxes: next() });
  }
  things.push({
    key: "capsule", label: capsule.label, x: capsule.fx, z: capsule.fz, rot: capsule.rot, width: capsule.width, depth: CHEST, height: capsule.height,
    top: { high: capsule.height, x: 0, z: 0, width: capsule.width, depth: 176 },
    carries: [],
    // the wall behind it keeps you off it, until it is moved
    boxes: outInTheRoom(capsule) ? next() : [],
  });
  came.home?.rugs.forEach(({ x, z, width, depth, rot = 0 }, i) => {
    things.push({ key: `rug-${i}`, label: "the rug", x, z, rot, width, depth, height: 5, flat: true, carries: [], boxes: [] });
  });
  if (came.home?.furniture.some((f) => f.key === "reading-table")) {
    BOOKS.forEach((at, i) => things.push({ ...at, key: `books-${i}`, label: "a wall of books", height: UP, built: true, carries: [], boxes: [] }));
  }
  for (const one of plan.fixed ?? []) things.push({ ...one, built: true, carries: [], boxes: [] });
  return things;
}

function holds(r: Rect, x: number, z: number, spare = 0): boolean {
  const p = into(r, x, z);
  return Math.abs(p.x) <= r.width / 2 + spare && Math.abs(p.z) <= r.depth / 2 + spare;
}

/**
 * What you walk into of something that has been moved. Boxes lie square to the
 * room, and one round a sofa put down cornerwise is three times the size of
 * the sofa: so it is cut along its length, and each length has its own.
 */
function footing(thing: Pick<Rect, "width" | "depth">, at: Stood): Box[] {
  const [cos, sin] = turnOf(at.rot);
  const askew = Math.abs(2 * sin * cos) > 0.1;
  const cuts = askew ? Math.max(1, Math.min(6, Math.round(thing.width / thing.depth))) : 1;
  const { dx, dz } = reach(thing.width / cuts, thing.depth, at.rot);
  return Array.from({ length: cuts }, (_, i) => {
    const along = ((i + 0.5) / cuts - 0.5) * thing.width;
    const [x, z] = [at.x + along * cos, at.z - along * sin];
    return { x0: x - dx - 20, x1: x + dx + 20, z0: z - dz - 20, z1: z + dz + 20 };
  });
}

/**
 * Things first and then the pieces standing about on the floor, which you walk
 * round like anything else. Always in the one order, and not the one they were
 * put down in: collide pushes you out of each in turn, so where you end up is
 * a matter of which came first, and a room has to give the same answer when it
 * is asked about as it does when it is built.
 */
const boxesOf = (things: readonly Thing[], loci: readonly Locus[]): Box[] => [
  ...things.flatMap((t) => t.boxes),
  ...loci
    .filter((l) => l.put && l.mount === "stand" && !l.on)
    .sort((a, b) => a.entry - b.entry)
    .map((l) => {
      const { dx, dz } = reach(OUT.stand.width, OUT.stand.depth, l.rot);
      return { x0: l.x - dx - 10, x1: l.x + dx + 10, z0: l.z - dz - 10, z1: l.z + dz + 10 };
    }),
];

/** The room with one thing stood somewhere else in it, and what belongs to it gone with it. */
function withMoved(world: World, key: string, to: Stood): World {
  const was = world.things.find((t) => t.key === key)!;
  const at = { x: to.x, z: to.z, rot: to.rot };
  const now: Thing = { ...was, ...at, boxes: was.flat ? [] : footing(was, at) };
  const things = world.things.map((t) => (t === was ? now : t));
  // rounded, a long way below anything you could see, so that it is in the one place however many stops it made on the way there
  const settled = (n: number) => Math.round(n * 1e6) / 1e6;
  const gone = (x: number, z: number) => {
    const from = into(was, x, z);
    const at = outOf(now, from.x, from.z);
    return { x: settled(at.x), z: settled(at.z) };
  };
  const loci = world.loci.map((l) => (l.on === key ? { ...l, ...gone(l.x, l.z), rot: l.rot + at.rot - was.rot } : l));
  const units = world.units.map((u) => {
    if (!was.carries.includes(u.key)) return u;
    const { x, z } = gone(u.fx, u.fz);
    const rot = u.rot + at.rot - was.rot;
    const [cos, sin] = turnOf(rot);
    const sleeves = u.sleeves.map((s) => {
      const along = s.left + u.slot.w / 2 - u.width / 2;
      return { ...s, x: x + along * cos, z: z - along * sin };
    });
    return { ...u, fx: x, fz: z, rot, sleeves };
  });
  const { home } = world;
  return {
    ...world,
    things,
    movable: things.filter(canMove),
    units,
    loci,
    boxes: was.flat ? world.boxes : boxesOf(things, loci),
    capsule: key === "capsule" ? { ...world.capsule, fx: at.x, fz: at.z, rot: at.rot } : world.capsule,
    home: home && {
      ...home,
      furniture: home.furniture.map((f) => (f.key === key ? { ...f, ...at } : f)),
      rugs: home.rugs.map((r, i) => (`rug-${i}` === key ? { ...r, ...at } : r)),
    },
  };
}

/**
 * The room with every shelf in it as full as it could be.
 *
 * A crate with one thing in it is half as wide as a crate with two. Something
 * stood right beside it was told that was fine, and was thrown back the next
 * time anything was added. So whatever is put down is kept clear of these as
 * well as of the ones there are.
 */
function grown(world: World): World {
  if (!world.things.some((t) => t.grows)) return world;
  const things = world.things.map((t): Thing => {
    if (!t.grows) return t;
    const { width, height } = { width: Math.max(t.width, t.grows.width), height: Math.max(t.height, t.grows.height) };
    // you walk into a bookcase where the wall is already. a crate is out on the floor
    return { ...t, width, height, boxes: t.built ? t.boxes : footing({ width, depth: t.depth }, t) };
  });
  return { ...world, things, movable: things.filter(canMove), boxes: boxesOf(things, world.loci) };
}
const toGrow = (label: string) => `${label.replace(/^a (bookcase|set of shelves)$/, "the $1")} needs room to grow`;

/** what a wall is lined with: books in one building, deposit boxes in another */
const isBooks = (thing: Thing) => /^(books|boxes)-/.test(thing.key);
const canMove = (thing: Thing): thing is Movable => !thing.built;

/* ---------- whether it can stand there ---------- */

export type Fits = { readonly ok: true } | { readonly ok: false; readonly why: string };

const NOWHERE = "that is nowhere in the room";
const somewhere = ({ x, z, rot }: Stood) => Number.isFinite(x) && Number.isFinite(z) && Number.isFinite(rot);
/** "the armchair is there", and "there is a bookcase there" of a thing that is one of several */
const there = (label: string) => (label.startsWith("a ") ? `there is ${label} there` : `${label} ${/ and /.test(label) ? "are" : "is"} there`);
/** do they reach the same height off the floor anywhere? */
const level = (a: { from?: number; height: number }, b: { from?: number; height: number }) => (a.from ?? 0) < b.height && (b.from ?? 0) < a.height;

/** Where the door swings, and you with it. The bare buildings do not say how wide theirs is; this is the widest. */
const DOOR = { x: 0, width: 284, height: 446 } as const;
const doorway = (world: World): Rect => {
  const door = world.home?.door ?? world.door ?? DOOR;
  return { x: door.x, z: G.frontZ - 95, rot: 0, width: door.width + 20, depth: 190 };
};

/** Something standing or hanging in the room, by what of it could be in the way: the frame round a picture is bigger than the picture. */
const bulk = (l: Locus): Rect & { from: number; height: number } => {
  const spare = l.put ? 8 : 30;
  const [middle, half] = [G.floorY - l.y, (l.height + spare) / 2];
  return { x: l.x, z: l.z, rot: l.rot, width: l.width + spare, depth: l.mount === "wall" ? OUT.wall.depth : OUT.stand.depth, from: middle - half, height: middle + half };
};

/** Would somebody standing here be standing in it? */
const crowds = (boxes: readonly Box[], { x, z }: Point) => {
  const r = G.radius + CAREFUL.spare;
  return boxes.some((b) => x > b.x0 - r && x < b.x1 + r && z > b.z0 - r && z < b.z1 + r);
};

/** Why this thing cannot be where it is, or null if it can. The cheap questions, which settle nearly all of them. */
function inTheWay(world: World, thing: Thing): string | null {
  if (!somewhere(thing)) return NOWHERE;
  if (!indoors(thing)) return "there is a wall there";
  if (thing.flat) {
    // a rug goes under anything but a hearth stone
    const fire = world.things.find((t) => t.key === "fireplace");
    return fire && overlaps(thing, fire) ? there(fire.label) : null;
  }
  if (overlaps(thing, doorway(world))) return "that is across the door";
  if (crowds(thing.boxes, world.start)) return "that is where you come in";
  for (const other of world.things) if (other.key !== thing.key && !other.flat && level(thing, other) && overlaps(thing, other)) return there(other.label);
  for (const l of world.loci) {
    // what stands on it goes with it, and stands higher than it does: under a picture, say
    if (l.on === thing.key ? wontGo(world, l) !== null : level(thing, bulk(l)) && overlaps(thing, bulk(l))) return "there is a piece there";
  }
  return null;
}

/** Stood any further off than this and it is something across the room, not something you have come to look at. Nothing is, in any building as it comes. */
const REACH = 1250;
/** A picture thrown across the room is meant to be looked at from across the room: over the backs of the seats, on a phone. */
const reachOf = (world: World, face: Face & { readonly key: string }) => (world.set.projected && face.key === world.screen.key ? 1500 : REACH);
/** How high your eyes are. */
const EYES = G.floorY;
/** A wide screen, a tablet either way up and a phone: the nearest and the furthest you are ever stood from anything, and between. */
const SCREENS = [16 / 9, 4 / 3, 3 / 4, 390 / 844] as const;
type Shut = { readonly key: string; readonly how: "no way there" | "out of sight"; readonly why: string };

/**
 * The first thing you came for that you can no longer walk up to and see, if
 * there is one. Being able to see it once you are there can be left out: that
 * is a matter for whoever is putting something down, and not a reason to undo
 * what they did yesterday.
 */
function shutOff(world: World, see = true, already = world.already): Shut | null {
  const ground = groundOf(world);
  for (const face of [...world.units, ...(world.hearth ? [world.hearth] : []), world.screen, world.capsule, world.board]) {
    const was = already.get(face.key);
    if (was === "no way there") continue;
    if (!closeTo(world, face)) return { key: face.key, how: "no way there", why: `nobody could get to ${face.label}` };
    const [cos, sin] = turnOf(face.rot);
    for (const aspect of SCREENS) {
      const at = viewpointFor(face, world, aspect);
      const [dx, dz] = [at.x - face.fx, at.z - face.fz];
      const off = Math.hypot(dx, dz);
      const before = liesFlat(face) || dx * sin + dz * cos >= off / 2;
      if (off > reachOf(world, face) || !before || !clearAt(at.x, at.z, world.boxes, world.bounds) || !ground(at.x, at.z)) return { key: face.key, how: "no way there", why: `nobody could get to ${face.label}` };
      if (see && was !== "out of sight" && hidden(world.things, face, at)) return { key: face.key, how: "out of sight", why: `it would hide ${face.label}` };
    }
  }
  return null;
}

/** the pile can be looked down on from any side of it; anything else has a front */
const liesFlat = (face: Face) => face.furniture === "table";

/**
 * Can you go right up to it? Where you are stood to look at a big bookcase is
 * most of the way across the room from it, and there is no harm in the view
 * from there with the capsule laid across between: but the whole of that end
 * of the room, with the bookcase in it, is somewhere nobody can go.
 */
function closeTo(world: World, face: Face): boolean {
  const ground = groundOf(world);
  for (let out = 120; out <= 440; out += 40) {
    for (const aside of liesFlat(face) ? [0, 45, 90, 135, 180, 225, 270, 315] : [0, 20, -20, 40, -40, 60, -60]) {
      const [cos, sin] = turnOf(face.rot + aside);
      const [x, z] = [face.fx + sin * out, face.fz + cos * out];
      if (clearAt(x, z, world.boxes, world.bounds) && ground(x, z)) return true;
    }
  }
  return false;
}

/** The room, knowing what it has shut off already. */
function owning(world: Omit<World, "already">): World {
  const already = new Map<string, Shut["how"]>();
  const room = { ...world, already };
  for (let shut = shutOff(room); shut; shut = shutOff(room)) already.set(shut.key, shut.how);
  return room;
}

/** Is any of this tall enough, and standing between you and it? Looked for at five places across it, and `spare` of them that are not the middle can be behind something. */
function hidden(things: readonly Thing[], face: Face, from: Point, spare = 1): boolean {
  const middle = G.floorY - face.fy;
  // half of it one way, as a place in the room
  const [cos, sin] = turnOf(face.rot);
  const [halfX, halfZ] = [(face.width / 2) * cos, (face.width / 2) * -sin];
  const end = { x: face.fx + halfX, z: face.fz + halfZ };
  // everything you see of it is in here, and nearly everything in the room is not
  const [x0, x1] = [Math.min(from.x, face.fx - Math.abs(halfX)), Math.max(from.x, face.fx + Math.abs(halfX))];
  const [z0, z1] = [Math.min(from.z, face.fz - Math.abs(halfZ)), Math.max(from.z, face.fz + Math.abs(halfZ))];
  const lost = new Set<number>();
  for (const thing of things) {
    if (thing.flat || thing.height <= Math.min(middle, EYES) || thing.key === face.key || (face.key !== undefined && thing.carries.includes(face.key))) continue;
    const far = Math.hypot(thing.width, thing.depth) / 2;
    if (thing.x + far < x0 || thing.x - far > x1 || thing.z + far < z0 || thing.z - far > z1) continue;
    // not the books on the walls, or the boxes, or anything else that what you came for is let into: that is behind it, or round it
    if (isBooks(thing) || (thing.built && holds(thing, face.fx, face.fz))) continue;
    const [you, centre, edge] = [into(thing, from.x, from.z), into(thing, face.fx, face.fz), into(thing, end.x, end.z)];
    for (const across of [0, -0.8, -0.4, 0.4, 0.8]) {
      if (!lost.has(across) && blocks(thing, you, { x: centre.x + (edge.x - centre.x) * across, z: centre.z + (edge.z - centre.z) * across }, middle)) lost.add(across);
    }
  }
  return lost.has(0) || lost.size > spare;
}

/** How far along the line from one place to another it goes into this, and comes out again. Both measured from the thing. */
function crossing({ width, depth }: Pick<Rect, "width" | "depth">, a: Point, b: Point): readonly [number, number] | null {
  let [enters, leaves] = [0, 1];
  for (const [start, end, half] of [[a.x, b.x, width / 2], [a.z, b.z, depth / 2]] as const) {
    if (Math.abs(end - start) < 1e-9) {
      if (Math.abs(start) >= half) return null;
      continue;
    }
    const [one, two] = [(-half - start) / (end - start), (half - start) / (end - start)];
    enters = Math.max(enters, Math.min(one, two));
    leaves = Math.min(leaves, Math.max(one, two));
    if (enters >= leaves) return null;
  }
  return [enters, leaves];
}

/** Does the line from your eyes to a place `high` off the floor go through this? Both measured from the thing. */
function blocks(thing: Thing, a: Point, b: Point, high: number): boolean {
  const met = crossing(thing, a, b);
  if (!met) return false;
  const [enters, leaves] = met;
  const at = (along: number) => EYES + (high - EYES) * along;
  return Math.min(at(enters), at(leaves)) < thing.height && Math.max(at(enters), at(leaves)) > (thing.from ?? 0);
}

/** How much of a thing goes up past your eyes: all of a wall, and of a fireplace the chimney behind the mantel. */
const upright = (thing: Thing): Rect | null => {
  if (!thing.built || thing.flat || thing.from || thing.height <= EYES || thing.key === "set") return null;
  if (!thing.top) return thing;
  const depth = thing.depth / 2 + thing.top.z - thing.top.depth / 2;
  return { ...outOf(thing, 0, (depth - thing.depth) / 2), rot: thing.rot, width: thing.width, depth };
};

/**
 * Is there a wall between your eyes and the place you are pointing at? All that
 * was ever asked about the dot was which of the things you can take was under
 * it, and with the steel of the round door filling the picture it offered you a
 * record from the next room. Asking it of everything that is drawn takes longer
 * than a frame does, and where the walls are is on the plan: so it is asked of
 * that. Both places are in the scene's axes, +y UP, as in placeAt.
 */
export function behindWall({ things, hole }: Pick<World, "things" | "hole">, eye: Point3, at: Point3): boolean {
  const high = (along: number) => eye.y + (at.y - eye.y) * along;
  const open = (along: number) => hole !== undefined && Math.hypot(eye.x + (at.x - eye.x) * along - hole.x, high(along) + hole.y) < hole.r;
  return things.some((thing) => {
    const wall = upright(thing);
    // what it is let into, or hung on, is not in front of it
    if (!wall || holds(wall, at.x, at.z, 40)) return false;
    const met = crossing(wall, into(wall, eye.x, eye.z), into(wall, at.x, at.z));
    // over the top of it, or through the hole in it
    return met !== null && Math.min(...met.map(high)) < thing.height - G.floorY && !met.every(open);
  });
}

/** Would this leave you on the wrong side of it? Being stood in the middle of it is another matter: standAt sees to that. */
const shutIn = (next: World, { x, z }: Point): boolean =>
  clearAt(x, z, next.boxes, next.bounds) && !groundOf(next)(x, z) && !groundOf(next, "squeezed")(x, z);

/**
 * Can this thing be stood there? Quick enough to ask on every frame of carrying
 * it about. `you` is where you are standing, if you are: it will not let you
 * put a sofa down across the only way out of a corner with yourself in it.
 */
export function fits(world: World, key: string, to: Stood, you?: Point): Fits {
  const why = whyItCannot(world, key, to, you);
  return why === null ? { ok: true } : { ok: false, why };
}

function whyItCannot(world: World, key: string, to: Stood, you?: Point): string | null {
  if (!world.movable.some((m) => m.key === key)) return "that does not move";
  if (!somewhere(to)) return NOWHERE;
  const next = withMoved(world, key, to);
  const thing = next.things.find((t) => t.key === key)!;
  const why = inTheWay(next, thing);
  if (why !== null || thing.flat) return why;
  const full = grown(next);
  const then = full.things.find((t) => t.key === key)!;
  if (then.grows && inTheWay(full, then) !== null) return toGrow(then.label);
  const beside = full.things.find((t) => t.grows && t !== then && level(then, t) && overlaps(then, t));
  if (beside) return toGrow(beside.label);
  return shutOff(next)?.why ?? (you && shutIn(next, you) ? "that would shut you in" : null);
}

/* ---------- the walls ---------- */

const MIDDLE = (G.frontZ + G.backZ) / 2;
/** no lower than this off the floor, which clears a chair rail and what stands under it */
const LOW = 165;
const WALLED: readonly Wall[] = [
  { x: -G.roomX, z: MIDDLE, rot: 90, half: (G.frontZ - G.backZ) / 2, low: LOW },
  { x: G.roomX, z: MIDDLE, rot: -90, half: (G.frontZ - G.backZ) / 2, low: LOW },
  { x: 0, z: G.backZ, rot: 0, half: G.roomX, low: LOW },
  { x: 0, z: G.frontZ, rot: 180, half: G.roomX, low: LOW },
];
/** the four walls, any there are inside those, and the chimney breast over the mantel */
const wallsOf = ({ hearth, walls = [] }: World): readonly Wall[] => [
  ...(hearth ? [{ x: hearth.fx, z: hearth.fz, rot: hearth.rot, half: hearth.width / 2 + 30, low: 235, of: "fireplace" }] : []),
  ...walls,
  ...WALLED,
];

/**
 * The nearest place for it with its back to a wall, turned to face the room, if
 * there is a wall within reach of it; otherwise where it was, or as near to that
 * as the walls allow.
 */
export function sidle(world: World, key: string, to: Stood): Stood {
  const thing = world.movable.find((m) => m.key === key);
  if (!thing || !somewhere(to)) return to;
  let best: { gap: number; at: Stood } | null = null;
  for (const wall of thing.flat ? [] : [...(world.walls ?? []), ...WALLED]) {
    const { x: along, z: out } = into(wall, to.x, to.z);
    // one inside the room has a far side and two ends, and is only a wall to what is in front of it
    if (wall.of && (out < 0 || Math.abs(along) > wall.half)) continue;
    // where the wall is lined with books, it is the books it goes up against
    const lined = world.things.reduce((most, t) => {
      if (!isBooks(t) || t.rot !== wall.rot) return most;
      const on = into(wall, t.x, t.z);
      // on this wall, and not on another that faces the same way
      return Math.abs(on.z - t.depth / 2) < 20 && Math.abs(on.x - along) < (t.width + thing.width) / 2 ? Math.max(most, t.depth) : most;
    }, 0);
    const gap = out - lined - thing.depth / 2;
    if (gap <= 60 && (!best || gap < best.gap)) best = { gap, at: { ...outOf(wall, along, lined + thing.depth / 2 + 2), rot: wall.rot } };
  }
  const at = best?.at ?? to;
  const { dx, dz } = reach(thing.width, thing.depth, at.rot);
  const x = Math.max(-G.roomX + dx, Math.min(G.roomX - dx, at.x));
  const z = Math.max(G.backZ + dz, Math.min(G.frontZ - dz, at.z));
  return x === to.x && z === to.z && at.rot === to.rot ? to : { x, z, rot: at.rot };
}

/* ---------- a piece in a place of its own ---------- */

/**
 * How big a piece is once it is off its shelf: a case on a stand, stand and
 * all, or one in a frame. Bigger than it was, because it is on its own now and
 * is looked at from across the room.
 */
export const OUT = {
  stand: { width: 110, height: 150, depth: 44 },
  wall: { width: 130, height: 180, depth: 12 },
} as const;
/** the stand is not as wide as the case on it */
const FOOT = 80;
/** how far out from the plaster a wall can come and still be the wall: panelling, a rail, rock nobody has dressed */
const PROUD = 40;

/** The piece where its place says it is, or null if that is on something there is none of here. */
function putDown(world: World, entry: number, place: Place): Locus | null {
  const size = OUT[place.mount];
  const on = place.on === undefined ? null : world.things.find((t) => t.key === place.on);
  if (on === undefined) return null;
  const at = on ? { ...outOf(on, place.x, place.z), rot: on.rot + place.rot } : { x: place.x, z: place.z, rot: place.rot };
  return {
    key: `put-${entry}`,
    entry,
    ...at,
    y: place.mount === "wall" ? place.y : place.y - size.height / 2,
    width: size.width,
    height: size.height,
    mount: place.mount,
    place: on?.label ?? "where it was put",
    put: true,
    ...(on ? { on: on.key } : {}),
  };
}

/** Has something else been put where this one goes, or in front of it? */
export const isTakenUp = (world: World, home: Locus): boolean => world.loci.some((l) => {
  if (l.entry === home.entry) return false;
  const [mine, its] = [bulk(home), bulk(l)];
  // what hangs there hangs off the wall by whatever was pointed at, and is in front of what is behind it however far that is
  const behind = home.mount === "wall" && l.mount === "wall" && Math.abs(home.rot - l.rot) < 1 ? PROUD * 2 : 0;
  return level(mine, its) && overlaps({ ...mine, depth: mine.depth + behind }, its);
});

/** Why a piece cannot be where it is, or null. Whether you could still get past it is asked separately. */
function wontGo(world: World, piece: Locus): string | null {
  if (!somewhere(piece) || !Number.isFinite(piece.y)) return NOWHERE;
  const why = piece.mount === "wall" ? wontHang(world, piece) : piece.on ? wontStand(world, piece, piece.on) : wontStandOnFloor(world, piece);
  return why ?? (isTakenUp(world, piece) ? "there is a piece there already" : null);
}

/** what is under one that stands, off the floor */
const foot = (piece: Locus) => G.floorY - piece.y - piece.height / 2;

function wontStandOnFloor(world: World, piece: Locus): string | null {
  if (Math.abs(foot(piece)) > 1) return "there is nothing there to stand it on";
  const mine = bulk(piece);
  if (!indoors({ ...mine, width: piece.width })) return "there is a wall there";
  if (overlaps(mine, doorway(world))) return "that is across the door";
  if (crowds(boxesOf([], [piece]), world.start)) return "that is where you come in";
  const other = world.things.find((t) => !t.flat && level(mine, t) && overlaps(mine, t));
  return other ? there(other.label) : null;
}

function wontStand(world: World, piece: Locus, on: string): string | null {
  const thing = world.things.find((t) => t.key === on)!;
  if (on === "set") return "it would be in front of the picture";
  if (!thing.top) return `it would not stand up on ${thing.label}`;
  const { top } = thing;
  if (Math.abs(foot(piece) - top.high) > 14) return "there is nothing there to stand it on";
  const at = into(thing, piece.x, piece.z);
  const { dx, dz } = reach(FOOT, OUT.stand.depth, piece.rot - thing.rot);
  if (Math.abs(at.x - top.x) + dx > top.width / 2 + 5 || Math.abs(at.z - top.z) + dz > top.depth / 2 + 5) return `there is no room for it on ${thing.label}`;
  // the pile on it is pieces too; the cups are only cups
  const pile = world.units.find((u) => thing.carries.includes(u.key) && u.sleeves.length);
  if (pile) {
    const wide = pile.sleeves.length > PILE ? 190 : 100;
    if (overlaps(bulk(piece), { x: pile.fx, z: pile.fz, rot: pile.rot, width: wide, depth: 124 })) return "the pile is there";
  }
  return null;
}

function wontHang(world: World, piece: Locus): string | null {
  const wall = wallsOf(world).find((w) => {
    const { x, z } = into(w, piece.x, piece.z);
    return Math.abs(piece.rot - w.rot) < 1 && z > -1 && z < PROUD + 5 && Math.abs(x) + piece.width / 2 <= w.half + 1;
  });
  if (!wall) return "there is no wall there to hang it on";
  const mine = bulk(piece);
  if (G.floorY - piece.y - piece.height / 2 < wall.low - 1) return "that is too low to hang it";
  if (piece.y - piece.height / 2 < (world.ceiling ?? G.ceilY) + 25) return "that is too high to hang it";
  if (wall.z === G.backZ && world.home) {
    // the window, and the curtains drawn back either side of it
    const { window: win } = world.home;
    if (Math.abs(piece.x - win.x) < (win.width + mine.width) / 2 + 175 && mine.from < G.floorY - win.y + win.height / 2 + 60) return "the window is there";
  }
  if (wall.z === G.frontZ) {
    const door = world.home?.door ?? world.door ?? DOOR;
    if (Math.abs(piece.x - door.x) < (door.width + mine.width) / 2 + 36 && mine.from < door.height + 60) return "the door is there";
  }
  const other = world.things.find((t) => !t.flat && t.key !== wall.of && level(mine, t) && overlaps(mine, t));
  return other ? there(other.label) : null;
}

/** The room with these pieces off their shelves, and off the mantel. A shelf keeps the gap: it does not close up behind them. */
function without(world: World, gone: ReadonlySet<number>): World {
  const loci = world.loci.filter((l) => !gone.has(l.entry));
  return {
    ...world,
    units: world.units.map((u) => (u.sleeves.some((s) => gone.has(s.entry)) ? { ...u, sleeves: u.sleeves.filter((s) => !gone.has(s.entry)) } : u)),
    loci,
    boxes: loci.length === world.loci.length ? world.boxes : boxesOf(world.things, loci),
  };
}
const withPieces = (world: World, loci: readonly Locus[]): World => ({ ...world, loci, boxes: boxesOf(world.things, loci) });

export type Put = { readonly ok: true; readonly place: Place } | { readonly ok: false; readonly why: string };
type Point3 = Point & { readonly y: number };

/**
 * Where a piece goes when you point at something and let go.
 *
 * `point` is where the ray met it, `normal` the way the surface faces there and
 * `eye` where you were looking from, all three in the scene's axes, +y UP, just
 * as a raycaster and a camera have them. What comes back is a Place, which is
 * in this file's, +y down. `moving` is the entry of the piece in your hands,
 * so that it is not in its own way where it was before.
 *
 * On anything level it stands, turned to face you. On a wall it hangs at the
 * height you pointed at. Near an edge it is brought in from the edge, near the
 * floor of a wall it is brought up. A shelf is not a place in this sense: what
 * is put on one is filed there, and that is for whoever knows whose it is.
 */
export function placeAt(world: World, point: Point3, normal: Point3, eye: Point3, moving?: number): Put {
  const no = (why: string): Put => ({ ok: false, why });
  if (![point, normal, eye].every((p) => [p.x, p.y, p.z].every(Number.isFinite))) return no(NOWHERE);
  const long = Math.hypot(normal.x, normal.y, normal.z);
  const faces = long > 0 ? normal.y / long : 0;
  const room = moving === undefined ? world : without(world, new Set([moving]));
  // the ceiling, or the underneath of the lid of a teapot
  if (faces < -0.4) {
    const high = point.y + G.floorY;
    const on = room.things.some((t) => !t.flat && high > (t.from ?? 0) && high < t.height + 20 && holds(t, point.x, point.z, 8));
    return no(on ? "there is something there already" : "nothing would stay up there");
  }
  const aim = faces > 0.86 ? stoodAt(room, point, eye) : faces < 0.35 ? hungAt(room, point, normal, eye) : "it would slide off that";
  if (typeof aim === "string") return no(aim);
  const place: Place = { ...aim, x: tenth(aim.x), y: tenth(aim.y), z: tenth(aim.z), rot: tenth(aim.rot) };
  const piece = putDown(room, moving ?? -1, place)!;
  const why = wontGo(room, piece);
  if (why !== null) return no(why);
  const mine = bulk(piece);
  const beside = place.on ? undefined : grown(room).things.find((t) => t.grows && level(mine, t) && overlaps(mine, t));
  if (beside) return no(toGrow(beside.label));
  if (place.mount === "stand" && !place.on) {
    const next = withPieces(room, [...room.loci, piece]);
    if (crowds(boxesOf([], [piece]), eye)) return no("you are standing there");
    const shut = shutOff(next)?.why ?? (shutIn(next, eye) ? "that would shut you in" : null);
    if (shut !== null) return no(shut);
  }
  return { ok: true, place };
}
const tenth = (n: number) => Math.round(n * 10) / 10;

/** Which way it is turned to face you, stood there. */
const facing = (point: Point3, eye: Point3) => (Math.atan2(eye.x - point.x, eye.z - point.z) * 180) / Math.PI;

function stoodAt(world: World, point: Point3, eye: Point3): Place | string {
  const rot = facing(point, eye);
  const high = point.y + G.floorY;
  const thing = high > 14 ? world.things.find((t) => !t.flat && high > (t.from ?? 0) && high < t.height + 20 && holds(t, point.x, point.z, 8)) : null;
  if (thing === undefined) return "there is nothing there to stand it on";
  if (thing === null) {
    const { dx, dz } = reach(OUT.stand.width, OUT.stand.depth, rot);
    const x = Math.max(-G.roomX + dx + 6, Math.min(G.roomX - dx - 6, point.x));
    const z = Math.max(G.backZ + dz + 6, Math.min(G.frontZ - dz - 6, point.z));
    return { x, y: G.floorY, z, rot, mount: "stand" };
  }
  return stoodOn(thing, point, eye);
}

function stoodOn(thing: Thing, point: Point3, eye: Point3): Place | string {
  const [on, rot, high] = [thing.key, facing(point, eye), point.y + G.floorY];
  const at = into(thing, point.x, point.z);
  // -180 to 180, from the way the thing faces
  const turned = ((((rot - thing.rot) % 360) + 540) % 360) - 180;
  const { top } = thing;
  if (!top || on === "set") return { x: at.x, y: -point.y, z: at.z, rot: turned, mount: "stand", on };
  if (high < top.high - 14) return "there is no room for it under there";
  if (high > top.high + 14) return "there is something there already";
  // facing you if there is the depth for it, and squarer to the edge if there is not
  const square = Math.round(turned / 90) * 90;
  for (const much of [1, 0.66, 0.33, 0]) {
    const own = square + (turned - square) * much;
    const { dx, dz } = reach(FOOT, OUT.stand.depth, own);
    const [spareX, spareZ] = [top.width / 2 - dx, top.depth / 2 - dz];
    if (spareX < 0 || spareZ < 0) continue;
    const x = Math.max(top.x - spareX, Math.min(top.x + spareX, at.x));
    const z = Math.max(top.z - spareZ, Math.min(top.z + spareZ, at.z));
    return { x, y: -point.y, z, rot: own, mount: "stand", on };
  }
  return `there is no room for it on ${thing.label}`;
}

function hungAt(world: World, point: Point3, normal: Point3, eye: Point3): Place | string {
  for (const wall of wallsOf(world)) {
    const [cos, sin] = turnOf(wall.rot);
    const { x, z: out } = into(wall, point.x, point.z);
    // rock is not flat, and what faces you of it is only roughly the way the wall does
    if ((normal.x * sin + normal.z * cos) / Math.hypot(normal.x, normal.z) < 0.8 || out < -PROUD * 1.5 || out > PROUD || Math.abs(x) > wall.half + 1) continue;
    const most = wall.half - OUT.wall.width / 2 - 6;
    const at = outOf(wall, Math.max(-most, Math.min(most, x)), Math.max(0, out) + 4);
    const [highest, lowest] = [(world.ceiling ?? G.ceilY) + 30 + OUT.wall.height / 2, G.floorY - wall.low - OUT.wall.height / 2];
    return { ...at, y: Math.max(highest, Math.min(lowest, -point.y)), rot: wall.rot, mount: "wall" };
  }
  const high = point.y + G.floorY;
  const thing = world.things.find((t) => !t.flat && high > (t.from ?? 0) && high < t.height + 20 && holds(t, point.x, point.z, 12));
  /* From across the room a mantel is a line, and what is under it is the biggest thing on that wall: somebody pointing at
     it with a book in their hands means the mantel. */
  if (thing?.key === "fireplace" && thing.top) return stoodOn(thing, { ...point, y: thing.top.high - G.floorY }, eye);
  return thing ? `there is no hanging it on ${thing.label}` : "there is no wall there to hang it on";
}

/* ---------- the room as it is ---------- */

type Named<T> = readonly (readonly [string, T])[];

/**
 * The room, with everything where it has been put.
 *
 * What it is told is not taken on trust: it was kept in a browser, and since
 * then the building may have been given another chimney, or the shelf beside
 * the sofa forty more pieces. A thing that will not go is where it came, and a
 * piece that will not is on its shelf. With nothing moved the room is exactly
 * the room as it comes.
 */
export function buildWorld(
  entries: readonly Entry[],
  shelfNames?: readonly string[],
  /** a home with furniture in it, or one of the buildings nobody lives in */
  furnished = true,
  /** what else stands on the floor in those: rows of seats, a rack */
  standing: readonly Standing[] = [],
  /** where this building puts things, where that is not where the den puts them */
  plan: Plan = {},
  /** what somebody has moved since */
  arrangement: Arrangement = NOTHING_MOVED,
  /**
   * The piece in somebody's hands, by which of the entries it is. Until they
   * let go of it, it is nowhere: not where it was put, and not where it came
   * from either, because something else may have been hung there since.
   */
  lifted: number | null = null,
): World {
  const came = asItCame(entries, shelfNames, furnished, standing, plan);
  const things = thingsIn(came, standing, plan);
  const whole = owning({ ...came, things, movable: things.filter(canMove), arrangement: NOTHING_MOVED });
  const home = lifted === null ? whole : without(whole, new Set([lifted]));

  // what is not in the room today is remembered, in case it is tomorrow: a crate that is empty, a piece not read back yet
  const elsewhere = Object.entries(arrangement.furniture).filter(([key]) => !things.some((t) => t.key === key));
  const moves = Object.entries(arrangement.furniture).filter(([key, to]) => {
    const was = home.movable.find((m) => m.key === key);
    return was && somewhere(to) && !(was.x === to.x && was.z === to.z && was.rot === to.rot);
  });
  const away = new Map(Object.entries(arrangement.pieces).map((one) => [sameName(one[0]), one]));
  /** which entry each is */
  const which = new Map<string, number>();
  if (away.size) {
    pieceNames(entries.map((entry) => entry.work.url)).forEach((name, i) => {
      const found = away.get(name);
      if (!found) return;
      if (i === lifted) away.delete(name);
      else which.set(found[0], i);
    });
  }
  // in the order they were put down, so that of two in one spot it is the second that goes back
  const pieces = [...away.values()].filter(([name]) => which.has(name));
  const absent = [...away.values()].filter(([name]) => !which.has(name));
  if (!moves.length && !pieces.length && !elsewhere.length && !absent.length) return home;

  /* All of it at once, first: it was let in together, two things that have
     changed places are each in the other's way until both have gone, and it is
     nearly always right. Only if it is not is it gone through for what is wrong. */
  let [room, kept, out]: [World, Named<Stood>, Named<Place>] = [rearranged(home, moves), moves, pieces];
  let down = putOut(room, pieces, which);
  if (moves.some(([key]) => stuck(room, key)) || down.refused.length || walledOff(down.room)) {
    [room, kept] = whatGoes(home, moves);
    [down, out] = whatStays(room, pieces, which);
  }
  return owning({ ...down.room, arrangement: { furniture: Object.fromEntries<Stood>([...kept, ...elsewhere]), pieces: Object.fromEntries<Place>([...out, ...absent]) } });
}

/**
 * What of an arrangement there turned out to be no room for, by what it is
 * called: a shelf wants the place by now, or the building is not what it was.
 * What is not in this room at all has not been put back, and is not said to be.
 * `titleOf` has what to call a piece, by the name it goes by in an arrangement.
 */
export function noRoomFor(asked: Arrangement, { arrangement, things }: World, titleOf: (name: string) => string): string[] {
  const furniture = Object.keys(asked.furniture).flatMap((key) => {
    const thing = key in arrangement.furniture ? undefined : things.find((t) => t.key === key && !t.built);
    // told to go where it is already is not a place it was refused
    const { x, z, rot } = asked.furniture[key]!;
    return !thing || (thing.x === x && thing.z === z && thing.rot === rot) ? [] : [thing.label];
  });
  const pieces = Object.keys(asked.pieces).filter((name) => !(sameName(name) in arrangement.pieces || name in arrangement.pieces));
  return [...furniture, ...(pieces.length > 2 ? [`${pieces.length} pieces`] : pieces.map((name) => `“${titleOf(name)}”`))];
}

const rearranged = (home: World, moves: Named<Stood>) => moves.reduce((room, [key, to]) => withMoved(room, key, to), home);
const walledOff = (room: World) => shutOff(room, false) !== null;
const stuck = (room: World, key: string) => inTheWay(room, room.things.find((t) => t.key === key)!) !== null;

/** As much of the furniture as will go where it is wanted. The last to have been put there is the first to go back. */
function whatGoes(home: World, moves: Named<Stood>): [World, Named<Stood>] {
  let left = moves;
  while (left.length) {
    const room = rearranged(home, left);
    const last = [...left].reverse();
    const but = (one: Named<Stood>[number]) => left.filter((m) => m !== one);
    const back = last.find(([key]) => stuck(room, key)) ?? (walledOff(room) ? (last.find((one) => !walledOff(rearranged(home, but(one)))) ?? last[0]!) : null);
    if (!back) return [room, left];
    left = but(back);
  }
  return [home, left];
}

/** The pieces off their shelves and in their places, and which of them would not go. */
function putOut(room: World, pieces: Named<Place>, which: ReadonlyMap<string, number>): { room: World; refused: readonly string[] } {
  const bare = without(room, new Set(pieces.map(([name]) => which.get(name)!)));
  const loci = [...bare.loci];
  const refused: string[] = [];
  for (const [name, place] of pieces) {
    const piece = putDown(room, which.get(name)!, place);
    if (piece && wontGo({ ...bare, loci }, piece) === null) loci.push(piece);
    else refused.push(name);
  }
  return { refused, room: pieces.length ? withPieces(bare, loci) : room };
}

/** As many of the pieces as will go where they are wanted. */
function whatStays(room: World, pieces: Named<Place>, which: ReadonlyMap<string, number>): [ReturnType<typeof putOut>, Named<Place>] {
  // more than once round: one that goes back to the mantel may find something standing there now
  const settle = (left: Named<Place>): [ReturnType<typeof putOut>, Named<Place>] => {
    const down = putOut(room, left, which);
    return down.refused.length ? settle(left.filter(([name]) => !down.refused.includes(name))) : [down, left];
  };
  const all = settle(pieces);
  if (!walledOff(all[0].room)) return all;
  // a shelf has been walled off with them: the ones on the floor go down again one at a time
  const onFloor = ([, place]: Named<Place>[number]) => place.mount === "stand" && place.on === undefined;
  let so = settle(all[1].filter((one) => !onFloor(one)));
  for (const one of all[1].filter(onFloor)) {
    const now = settle([...so[1], one]);
    if (now[1].length > so[1].length && !walledOff(now[0].room)) so = now;
  }
  return so;
}
