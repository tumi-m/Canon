import { z } from "zod";
import { ADDRESS_MAX, canonicalUrl } from "./links";

/**
 * Where somebody has put things.
 *
 * A room comes with its furniture where world.ts stands it, and its pieces on
 * the shelves their tier says. This is what has been moved since: only that,
 * so an empty arrangement is the room as it came. It is kept in this browser,
 * for one canon in one building. Everything that reads or writes it goes
 * through loadArrangement and saveArrangement, so that when there is somewhere
 * better to keep it, that is two functions and nothing else.
 *
 * Storage is input like any other, and can be stale, hand-edited or from an
 * older build. What is read here is only the right shape: whether a thing can
 * stand where it says depends on the room, and world.ts decides that.
 */

/**
 * Where a piece has been put: in the room's own measure (world.ts), +y down.
 * `y` is the middle of one hung on a wall, and what is underneath one that
 * stands. One standing on something names it in `on`, and then x, z and rot
 * are measured from that thing, so that when it is moved the piece goes too.
 */
export type Place = {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly rot: number;
  readonly mount: "stand" | "wall";
  readonly on?: string | undefined;
};

/** Where a piece of furniture has been stood, and the way it has been turned. */
export type Stood = { readonly x: number; readonly z: number; readonly rot: number };

export type Arrangement = {
  /** by the thing's own name in the room */
  readonly furniture: Readonly<Record<string, Stood>>;
  /** by pieceKey */
  readonly pieces: Readonly<Record<string, Place>>;
};

export const NOTHING_MOVED: Arrangement = { furniture: {}, pieces: {} };

/**
 * What a piece goes by here. A draft has its link as it was pasted, and the
 * entry it becomes has the one address there is for that thing, so it is by
 * that one that both are known. Otherwise a piece you had put on the mantel
 * went back to the shelf the moment you signed in.
 */
export function pieceKey(url: string): string {
  try {
    return canonicalUrl(url);
  } catch {
    return url;
  }
}

/**
 * And what each of them goes by, in a room where two have the one address:
 * something added to a canon that has it already is a piece of its own, and
 * is not to be moved about in the place of the one that was there. The first
 * is known by the address, and the second by that and a number. There is no
 * space in an address, so one is never taken for the other.
 */
export function pieceNames(urls: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return urls.map((url) => {
    const name = pieceKey(url);
    const nth = (seen.get(name) ?? 0) + 1;
    seen.set(name, nth);
    return nth === 1 ? name : `${name} ${nth}`;
  });
}
/** The same name, however the address in it was written. */
export const sameName = (name: string): string => {
  const nth = / \d+$/.exec(name)?.[0] ?? "";
  return pieceKey(name.slice(0, name.length - nth.length)) + nth;
};

/** The furthest anything can be, in the tallest building there is. world.ts has the walls; this only has to know what is nowhere at all. */
export const WALLS = { side: 1050, back: -1560, front: 760, roof: -900, floor: 290 } as const;

const across = z.number().min(-WALLS.side).max(WALLS.side);
const along = z.number().min(WALLS.back).max(WALLS.front);
// somebody who goes on turning a chair ends up at 725 degrees, and it is still a chair
const turned = z.number().transform((degrees) => degrees % 360);

const stoodSchema = z.object({ x: across, z: along, rot: turned });
const placeSchema = z.object({
  x: across,
  y: z.number().min(WALLS.roof).max(WALLS.floor),
  z: along,
  rot: turned,
  mount: z.enum(["stand", "wall"]),
  on: z.string().min(1).max(60).optional(),
});

/** Names and what goes with them, less any that cannot be read: one bad one does not cost you the rest. */
const each = <T>(one: z.ZodType<T>, most: number) =>
  z.unknown().transform((all): Readonly<Record<string, T>> => {
    if (typeof all !== "object" || all === null || Array.isArray(all)) return {};
    const kept: [string, T][] = [];
    for (const [name, value] of Object.entries(all)) {
      if (kept.length === most) break;
      const read = one.safeParse(value);
      if (read.success && name.length <= ADDRESS_MAX) kept.push([name, read.data]);
    }
    return Object.fromEntries(kept);
  });

export const arrangementSchema = z.object({ furniture: each(stoodSchema, 60), pieces: each(placeSchema, 200) });

const key = (handle: string, venue: string) => `canon:room:${handle}:${venue}`;
const isNothing = ({ furniture, pieces }: Arrangement) => !Object.keys(furniture).length && !Object.keys(pieces).length;

export function loadArrangement(handle: string, venue: string): Arrangement {
  try {
    const read = arrangementSchema.safeParse(JSON.parse(window.localStorage.getItem(key(handle, venue)) ?? "null"));
    return read.success && !isNothing(read.data) ? read.data : NOTHING_MOVED;
  } catch {
    // private mode, storage blocked, no window, or nothing anybody could read: then nothing has been moved
    return NOTHING_MOVED;
  }
}

/** False if this browser would not keep it, or not all of it. */
export function saveArrangement(handle: string, venue: string, arrangement: Arrangement): boolean {
  try {
    const { localStorage } = window;
    const kept = arrangementSchema.parse(arrangement);
    // a room put back as it came is one nobody has touched, and leaves nothing behind
    if (isNothing(kept)) localStorage.removeItem(key(handle, venue));
    else localStorage.setItem(key(handle, venue), JSON.stringify(kept));
    // there is only so much it takes, and what is left out is what was put down last
    const all = (one: Arrangement) => Object.keys(one.furniture).length + Object.keys(one.pieces).length;
    return all(kept) === all(arrangement);
  } catch {
    return false;
  }
}

/**
 * Hear about it when the same room is rearranged in another tab. There is one
 * room, and whichever of the two saved last used to put everything the other
 * had moved back where it was.
 */
export function onMovedElsewhere(handle: string, venue: string, tell: (now: Arrangement) => void): () => void {
  const heard = (e: StorageEvent) => {
    // no name is all of it at once
    if (e.key === null || e.key === key(handle, venue)) tell(loadArrangement(handle, venue));
  };
  window.addEventListener("storage", heard);
  return () => window.removeEventListener("storage", heard);
}
