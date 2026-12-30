import { z } from "zod";
import { DRAFT_PREFIX, isDraft } from "./drafts";
import { ADDRESS_MAX, canonicalUrl } from "./links";
import type { Entry } from "./schema";

/**
 * Where somebody has put things.
 *
 * A room comes with its furniture where world.ts stands it, and its pieces on
 * the shelves their tier says. This is what has been moved since: only that,
 * so an empty arrangement is the room as it came, and each of a canon's
 * buildings has one. What an owner moves is kept with their canon (shelf.ts),
 * for whoever comes in. What anybody else moves is laid over that in their own
 * browser, and so is whatever an owner has moved that is not with their canon
 * yet, or could not be: a draft is only on this device, and so is its place.
 *
 * Both are input like any other. Storage can be stale, hand-edited or from an
 * older build, and anybody can write what they like in their own row by asking
 * the database for it. What is read here is only the right shape: whether a
 * thing can stand where it says depends on the room, and world.ts decides that.
 */

/** The buildings there are to arrange. What each of them is, venues.ts says. */
export const BUILDINGS = ["den", "library", "vault", "seedbank", "cinema"] as const;
export type Building = (typeof BUILDINGS)[number];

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
 * What is different, and nothing about anything else. Null is back where it
 * was before anybody moved it. A tab sends one of these and never the whole
 * room: it only knows where the rest was when it last looked.
 */
export type Moves = {
  readonly furniture: Readonly<Record<string, Stood | null>>;
  readonly pieces: Readonly<Record<string, Place | null>>;
};

type All<T> = Readonly<Record<string, T>>;
/** What was moved later goes last: of two that will not both go, that is the one world.ts puts back. */
const laid = <T>(under: All<T>, over: All<T>): All<T> =>
  Object.fromEntries([...Object.entries(under).filter(([name]) => !Object.hasOwn(over, name)), ...Object.entries(over)]);
const there = <T>(all: All<T | null>): All<T> => Object.fromEntries(Object.entries(all).filter((one): one is [string, T] => one[1] !== null));

/** One change and then another, as the one change they come to. */
export const both = (first: Moves, then: Moves): Moves => ({ furniture: laid(first.furniture, then.furniture), pieces: laid(first.pieces, then.pieces) });

/** An arrangement once these have been moved. */
export const after = (was: Arrangement, moves: Moves): Arrangement => {
  if (isNothing(moves)) return was;
  const { furniture, pieces } = both(was, moves);
  return { furniture: there(furniture), pieces: there(pieces) };
};

/** An eye cannot tell a tenth from the next one, in the room's measure or in degrees, and it is a third of the length to write. */
const tenth = (n: number) => Math.round(n * 10) / 10;
const same = (a: Stood | Place | null, b: Stood | Place | null): boolean => {
  if (!a || !b) return a === b;
  const [one, two]: Record<string, unknown>[] = [a, b];
  return ["x", "y", "z", "rot", "mount", "on"].every((of) => {
    const [is, was] = [one![of], two![of]];
    return is === was || (typeof is === "number" && typeof was === "number" && tenth(is) === tenth(was));
  });
};

/** What has to be moved to make one arrangement into the other. */
export function difference(was: Moves, now: Moves): Moves {
  const between = <T extends Stood | Place>(old: All<T | null>, is: All<T | null>): All<T | null> =>
    Object.fromEntries([
      ...Object.keys(old).flatMap((name) => (Object.hasOwn(is, name) ? [] : [[name, null] as const])),
      ...Object.entries(is).filter(([name, at]) => !same(Object.hasOwn(old, name) ? old[name]! : null, at)),
    ]);
  return { furniture: between(was.furniture, now.furniture), pieces: between(was.pieces, now.pieces) };
}

/** What is left to be moved once these have been: one that has been moved again since is still to go. */
export function less(all: Moves, done: Moves): Moves {
  const left = <T extends Stood | Place>(some: All<T | null>, gone: All<T | null>): All<T | null> =>
    Object.fromEntries(Object.entries(some).filter(([name, at]) => !(Object.hasOwn(gone, name) && same(gone[name]!, at))));
  return { furniture: left(all.furniture, done.furniture), pieces: left(all.pieces, done.pieces) };
}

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
// somebody who goes on turning a chair ends up at 725 degrees, and it is still a chair. what is left of a hair over a whole turn is nothing, and a number the database refuses
const turned = z.number().transform((degrees) => tenth(degrees % 360));

const stoodSchema = z.object({ x: across, z: along, rot: turned });
const placeSchema = z.object({
  x: across,
  y: z.number().min(WALLS.roof).max(WALLS.floor),
  z: along,
  rot: turned,
  mount: z.enum(["stand", "wall"]),
  on: z.string().min(1).max(60).optional(),
});

/** What a thing in a room can be called. It is asked of what is read as well as of what is sent: one that got in here and could not go on held up all the rest. */
const THING = /^[a-z0-9-]{1,60}$/;
const isThing = (name: string) => THING.test(name);
const isPiece = (name: string) => name.length <= ADDRESS_MAX;

/** Names and what goes with them, less any that cannot be read: one bad one does not cost you the rest. */
const each = <T>(one: z.ZodType<T>, most: number, isName: (name: string) => boolean) =>
  z.unknown().transform((all): Readonly<Record<string, T>> => {
    if (typeof all !== "object" || all === null || Array.isArray(all)) return {};
    const kept: [string, T][] = [];
    for (const [name, value] of Object.entries(all)) {
      if (kept.length === most) break;
      const read = one.safeParse(value);
      if (read.success && isName(name)) kept.push([name, read.data]);
    }
    return Object.fromEntries(kept);
  });

/** The most there can be moved in one building, and how many times it can be asked for with no answer before the first of them is forgotten. Nothing it comes with has more than thirteen things in it. */
const MOST = { things: 60, pieces: 200, asked: 100 } as const;
const thingsSchema = each(stoodSchema, MOST.things, isThing);
export const arrangementSchema = z.object({ furniture: thingsSchema, pieces: each(placeSchema, MOST.pieces, isPiece) });

export const isNothing = ({ furniture, pieces }: Moves): boolean => !Object.keys(furniture).length && !Object.keys(pieces).length;

/* ---------- with the canon ---------- */

/** The most bytes a room and a place may be, as the database writes them out: the caps in the migration. */
export const ROOM_MAX = 16384;
export const PLACE_MAX = 2048;

/** How many that is. It puts a space after every colon and every comma. */
export function written(value: unknown): number {
  const spaces = (of: unknown): number => {
    if (typeof of !== "object" || of === null) return 0;
    const [inside, colons] = Array.isArray(of) ? [of, 0] : [Object.values(of), Object.keys(of).length];
    return colons + Math.max(0, inside.length - 1) + inside.reduce((sum: number, one) => sum + spaces(one), 0);
  };
  return new TextEncoder().encode(JSON.stringify(value)).length + spaces(value);
}

/** The buildings of one canon, as their owner has them. One that has been put back as it came is there, with nothing in it. */
export type Rooms = {
  readonly in: Readonly<Partial<Record<Building, Arrangement>>>;
  /** the one they last moved something in, or if that is all back where it came from, another that is not: where a visitor's door stands */
  readonly door?: Building | undefined;
};

const objectIn = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const own = (all: Readonly<Record<string, unknown>>, name: string): unknown => (Object.hasOwn(all, name) ? all[name] : undefined);

/**
 * The rooms, out of the two columns they are kept in: a shelf's `room` has the
 * furniture of each building, and which was the last, and an entry's `place`
 * where that piece stands in each. A building is arranged when the shelf says
 * so. Undefined if none of them is.
 */
export function roomsFrom(room: unknown, pieces: readonly (readonly [name: string, place: unknown])[]): Rooms | undefined {
  const all = objectIn(room);
  const arranged = BUILDINGS.filter((building) => Object.hasOwn(all, building));
  if (!arranged.length) return undefined;
  const rooms = new Map(
    arranged.map((building) => {
      const stood = pieces.flatMap(([name, place]) => {
        const at = own(objectIn(place), building);
        return at === undefined ? [] : [[name, at] as const];
      });
      return [building, arrangementSchema.parse({ furniture: all[building], pieces: Object.fromEntries(stood) })];
    }),
  );
  const some = arranged.filter((building) => !isNothing(rooms.get(building)!));
  const door = some.find((building) => building === own(all, "last")) ?? some[0];
  return { in: Object.fromEntries(rooms), ...(door ? { door } : {}) };
}

/** Those a visitor has any use for. */
export function arrangedOf(rooms: Rooms | undefined): Rooms | undefined {
  const some = Object.entries(rooms?.in ?? {}).filter(([, one]) => !isNothing(one));
  return some.length ? { ...rooms, in: Object.fromEntries(some) } : undefined;
}

const rounded = <T extends Stood | Place>(at: T): T => Object.fromEntries(Object.entries(at).map(([of, n]) => [of, typeof n === "number" ? tenth(n) : n])) as T;
const atMost = (most: number) => (all: object) => Object.keys(all).length <= most;

const sentSchema = z.object({
  furniture: z.record(z.string().regex(THING), stoodSchema.transform(rounded).nullable()).refine(atMost(MOST.things)),
  pieces: z.record(z.uuid(), placeSchema.transform(rounded).nullable()).refine(atMost(MOST.pieces)),
});

/**
 * What an owner's page sends when something has been moved: in which
 * buildings, a thing by its name and a piece by its entry. `last` is the one
 * they are in. `first` goes with what was moved in this browser before it
 * could be kept anywhere else, and only counts where nothing else has been.
 * `over` and `asked` go with what is asked for again: see asking.
 */
export const furnishingSchema = z.object({
  in: z.partialRecord(z.enum(BUILDINGS), sentSchema.extend({ first: z.literal(true).optional(), over: sentSchema.optional(), asked: z.array(sentSchema).max(MOST.asked).optional() })),
  last: z.enum(BUILDINGS).optional(),
});
export type Furnishing = z.output<typeof furnishingSchema>;

/**
 * Those, laid over what is kept by now: the room if it is to be another, and
 * the place of every piece whose place is. What nobody could read is left out,
 * and whatever else there was stays as it is. In a building that is `late` not
 * all of it counted, and something is not how it was asked for: it was only to
 * count where there was nothing, or has been moved from somewhere else since.
 */
export function furnished(
  room: unknown,
  entries: readonly { readonly id: string; readonly place: unknown }[],
  { in: moved, last }: Furnishing,
): { readonly room: object | null; readonly places: readonly { readonly id: string; readonly place: object }[]; readonly late: Building[] } {
  const was = objectIn(room);
  const stands = entries.map(({ id, place }) => {
    const all = objectIn(place);
    return [
      id,
      new Map<Building, Place>(
        BUILDINGS.flatMap((building) => {
          const at = placeSchema.safeParse(own(all, building));
          return at.success ? [[building, at.data] as const] : [];
        }),
      ),
    ] as const;
  });
  const next: Partial<Record<Building, All<Stood>>> = {};
  const told: [Building, Moves][] = [];
  const late: Building[] = [];
  let changed = false;
  for (const building of BUILDINGS) {
    const known = Object.hasOwn(was, building);
    const things = thingsSchema.parse(own(was, building));
    if (known) next[building] = things;
    const asked = moved[building];
    if (!asked) continue;
    const kept: Arrangement = { furniture: things, pieces: Object.fromEntries(stands.flatMap(([id, at]) => (at.has(building) ? [[id, at.get(building)!]] : []))) };
    const to: Moves = !asked.first ? stillToGo(asked, kept) : known ? NOTHING_MOVED : asked;
    if (!isNothing(difference(after(kept, to), after(kept, asked)))) late.push(building);
    if (isNothing(to)) continue;
    told.push([building, to]);
    next[building] = after(kept, { furniture: to.furniture, pieces: {} }).furniture;
    changed ||= !known || !isNothing(difference({ furniture: things, pieces: {} }, { furniture: next[building], pieces: {} }));
  }
  const before = BUILDINGS.find((building) => building === own(was, "last"));
  const now = told.some(([building]) => building === last) ? last : (before ?? told[0]?.[0]);
  const places = stands.flatMap(([id, stood]) => {
    let other = false;
    for (const [building, { pieces }] of told) {
      const to = own(pieces, id) as Place | null | undefined;
      if (to === undefined || same(stood.get(building) ?? null, to)) continue;
      other = true;
      if (to) stood.set(building, to);
      else stood.delete(building);
    }
    return other ? [{ id, place: Object.fromEntries(stood) }] : [];
  });
  return { room: changed || (now !== undefined && now !== before) ? { ...next, ...(now ? { last: now } : {}) } : null, places, late };
}

/* ---------- in this browser ---------- */

/**
 * There are two places for it. In `room` is what is moved by somebody who has
 * nowhere else to keep it, and in `waiting` what an owner has moved that has
 * still to go to their canon. In one place, what somebody did in here while
 * nobody was signed in was sent to the canon as the owner's.
 */
const key = (of: "room" | "waiting", handle: string, building: string) => `canon:${of}:${handle}:${building}`;

const movesSchema = z.object({ furniture: each(stoodSchema.nullable(), MOST.things, isThing), pieces: each(placeSchema.nullable(), MOST.pieces, isPiece) });

/** What an owner has moved, and has still to go to their canon. */
export type Waiting = Moves & {
  /** when they last moved any of it */
  readonly since?: number | undefined;
  /** it was moved in here before it could be kept anywhere else, or by somebody who was not signed in, and only counts where nothing else has been */
  readonly first?: true | undefined;
  /** how each of those was with the canon when it was moved, null if it was where it came */
  readonly over?: Moves | undefined;
  /** what has been asked for since there was an answer, each time only what had not been before. nobody may have heard that any of it got there */
  readonly asked?: readonly Moves[] | undefined;
};
const waitingSchema = movesSchema.extend({
  since: z.number().min(0).optional().catch(undefined),
  first: z.literal(true).optional().catch(undefined),
  over: movesSchema.optional().catch(undefined),
  asked: z.array(movesSchema).optional().catch(undefined),
});

function read<T extends Moves>(schema: z.ZodType<T>, text: string | null): T | Arrangement {
  try {
    const said = schema.safeParse(JSON.parse(text ?? "null"));
    return said.success && !isNothing(said.data) ? said.data : NOTHING_MOVED;
  } catch {
    return NOTHING_MOVED;
  }
}

function load<T extends Moves>(schema: z.ZodType<T>, at: string): T | Arrangement {
  try {
    return read(schema, window.localStorage.getItem(at));
  } catch {
    // private mode, storage blocked, or no window: then nothing has been moved
    return NOTHING_MOVED;
  }
}

/** False if this browser would not keep it, or not all of it. */
function save<T extends Moves>(schema: z.ZodType<T>, at: string, moves: T): boolean {
  try {
    const { localStorage } = window;
    const kept = schema.parse(moves);
    // a room put back as it came is one nobody has touched, and leaves nothing behind
    if (isNothing(kept)) localStorage.removeItem(at);
    else localStorage.setItem(at, JSON.stringify(kept));
    // there is only so much it takes, and what is left out is what was put down last
    const all = (one: Moves) => Object.keys(one.furniture).length + Object.keys(one.pieces).length;
    return all(kept) === all(moves);
  } catch {
    return false;
  }
}

/** What has been moved in this browser by somebody who only has this browser, over what there is without it. */
export const loadMoves = (handle: string, building: string): Moves => load(movesSchema, key("room", handle, building));
export const saveMoves = (handle: string, building: string, moves: Moves): boolean => save(movesSchema, key("room", handle, building), moves);

/** The room as it is for them. `theirs` is how its owner has it. */
export const loadArrangement = (handle: string, building: string, theirs = NOTHING_MOVED): Arrangement => after(theirs, loadMoves(handle, building));

/** Only what is not as its owner has it: when they move something else, that is moved in here as well. */
export const saveArrangement = (handle: string, building: string, arrangement: Arrangement, theirs = NOTHING_MOVED): boolean =>
  saveMoves(handle, building, difference(theirs, arrangement));

/** And what an owner has moved that is not with their canon yet. */
export const loadWaiting = (handle: string, building: string): Waiting => load<Waiting>(waitingSchema, key("waiting", handle, building));
export const saveWaiting = (handle: string, building: string, waiting: Waiting): boolean => save<Waiting>(waitingSchema, key("waiting", handle, building), waiting);

/* What is waiting is written down by which piece it is, and not by what that is
   called in the room. A draft goes by its address in there for as long as the
   shelf has nothing with the same one, and it may turn out that it has: then
   that is what the address means, and where the draft stood was sent to the
   canon as the place of a piece this page had never read. So a draft goes by its
   own id, which is nobody's address, and whatever is on the shelf by its
   address. `list` is what the room is built with, the shelf and then the drafts. */
type InRoom = readonly (Entry & { readonly draft?: string | undefined })[];
const writtenAs = (list: InRoom): ReadonlyMap<string, string> =>
  new Map(pieceNames(list.map((e) => e.work.url)).map((name, i) => [name, list[i]!.draft ?? (isDraft(list[i]!) ? list[i]!.work.id : name)]));

/** Is this what the place of a draft is written down under? */
export const isDrafts = (name: string): boolean => name.startsWith(DRAFT_PREFIX);

/** An arrangement as the room has it, by what each piece is written down as. */
export const asWritten = <T extends Moves>(moves: T, list: InRoom): T => {
  const keys = writtenAs(list);
  return { ...moves, pieces: Object.fromEntries(Object.entries(moves.pieces).map(([name, place]) => [keys.get(name) ?? name, place])) };
};

/** And back again. What is about something that has gone from the shelf is not about the draft that has its address now. */
export const asInRoom = (arrangement: Arrangement, list: InRoom): Arrangement => {
  const keys = writtenAs(list);
  const names = new Map([...keys].map(([name, as]) => [as, name]));
  const pieces = Object.entries(arrangement.pieces).flatMap(([as, place]) => (names.has(as) ? [[names.get(as)!, place] as const] : keys.has(as) ? [] : [[as, place] as const]));
  return { ...arrangement, pieces: Object.fromEntries(pieces) };
};

const pick = <T>(all: All<T>, isOne: (name: string) => boolean): All<T> => Object.fromEntries(Object.entries(all).filter(([name]) => isOne(name)));
/** Only what is about these: of both kinds, the ones `isOne` says yes to. */
const only = (all: Moves, isOne: (of: "furniture" | "pieces", name: string) => boolean): Moves => ({
  furniture: pick(all.furniture, (name) => isOne("furniture", name)),
  pieces: pick(all.pieces, (name) => isOne("pieces", name)),
});

/** How each of these is there: null if it is where it came. */
const how = (all: Moves, there: Moves): Moves => {
  const each = (of: "furniture" | "pieces") => Object.fromEntries(Object.keys(all[of]).map((name) => [name, own(there[of], name) ?? null]));
  return { furniture: each("furniture"), pieces: each("pieces") } as Moves;
};

/** One more thing moved, by `moves`, at `since`. `kept` is how the canon has the room, as far as this page knows. */
export function waitFor(all: Waiting, moves: Moves, kept: Arrangement, since: number): Waiting {
  // one that was waiting already is over what it was over, and one that was only to count where there was nothing is over nothing
  const before = all.first ? how(all, NOTHING_MOVED) : only(all.over ?? NOTHING_MOVED, (of, name) => Object.hasOwn(all[of], name));
  return { ...both(all, moves), since, over: both(how(moves, kept), before), asked: all.asked };
}

/**
 * What goes with these when they are asked for, and what there is to remember
 * of having asked. One that has not been asked for before has only just been
 * moved, and goes over whatever there is. One that has may have been waiting
 * since yesterday on a page nobody closed: it only goes over what it was
 * over, or over anything else that was asked for from here, and if it is not
 * known what it was over, that was nothing.
 */
export function asking(all: Waiting, moves: Moves): { readonly over: Moves; readonly asked: readonly Moves[] } {
  const asked = all.asked ?? [];
  const news = asked.reduce((left, one) => less(left, one), moves);
  return {
    over: how(only(moves, (of, name) => !Object.hasOwn(news[of], name)), all.over ?? NOTHING_MOVED),
    asked: isNothing(news) ? asked : [...asked, { furniture: news.furniture, pieces: news.pieces }].slice(-MOST.asked),
  };
}

/**
 * What is left waiting once there has been an answer about these. One that has
 * been moved again since is over that by now. If some of it was `late`, and
 * the canon has something else there, that is not known of any one of them: it
 * is over what it was over, or over what was asked for, whichever is there.
 */
export function without(all: Waiting, done: Moves, late = false): Waiting {
  const left = less(all, done);
  const over = late ? (all.over ?? NOTHING_MOVED) : both(all.over ?? NOTHING_MOVED, done);
  return { ...left, since: all.since, over: only(over, (of, name) => Object.hasOwn(left[of], name)), ...(late ? { asked: all.asked } : {}) };
}

/**
 * What of it is still to go, over what is kept by now: not what has been
 * moved from somewhere else in the meantime. That was done later, and a move
 * that had waited here since yesterday went over it.
 */
export function stillToGo(all: Waiting, kept: Arrangement): Waiting {
  const isAs = (was: Moves, of: "furniture" | "pieces", name: string) => Object.hasOwn(was[of], name) && same(was[of][name]!, (own(kept[of], name) as Stood | Place | undefined) ?? null);
  const { over = NOTHING_MOVED as Moves, asked = [] } = all;
  return { ...all, ...only(all, (of, name) => !Object.hasOwn(over[of], name) || [over, ...asked].some((was) => isAs(was, of, name))) };
}

/** The place of one piece, written down as another's, or as nobody's: what was a draft is on the shelf, or the other way about. */
export function placeGoesTo(all: Waiting, from: string, to: string | null): Waiting {
  if (!Object.hasOwn(all.pieces, from)) return all;
  const rest = only(all, (_, name) => name !== from && name !== to);
  return { ...all, ...rest, ...(to === null ? {} : { pieces: { ...rest.pieces, [to]: all.pieces[from]! } }), over: only(all.over ?? NOTHING_MOVED, (_, name) => name !== from && name !== to) };
}

/**
 * Hear about it when the same room is rearranged in another tab. There is one
 * room, and whichever of the two saved last used to put everything the other
 * had moved back where it was.
 */
function onChanged(at: string, tell: (was: string | null) => void): () => void {
  const heard = (e: StorageEvent) => {
    // no name is all of it at once
    if (e.key === null || e.key === at) tell(e.oldValue);
  };
  window.addEventListener("storage", heard);
  return () => window.removeEventListener("storage", heard);
}
export const onMovedElsewhere = (handle: string, building: string, tell: (now: Moves) => void) =>
  onChanged(key("room", handle, building), () => tell(loadMoves(handle, building)));
/** The same for what is waiting, and what was. */
export const onWaitingElsewhere = (handle: string, building: string, tell: (now: Waiting, was: Waiting) => void) =>
  onChanged(key("waiting", handle, building), (was) => tell(loadWaiting(handle, building), read<Waiting>(waitingSchema, was)));

/**
 * Where what is moved in a room is kept, for whoever is in it. The room asks
 * for no more than this, and does not have to know which of the two it is.
 */
export type Keeps = {
  /** a building before they moved anything: as it comes, or for a visitor as its owner has it */
  readonly bare: (building: Building) => Arrangement;
  /** and as it is now */
  readonly load: (building: Building) => Arrangement;
  /** how it is to be, and how it was. false if it could not be kept, or not all of it */
  readonly save: (building: Building, now: Arrangement, was: Arrangement) => boolean;
  /**
   * Two with one link are told apart by which of them comes first, so one of
   * them can be called something else when the list changes; and where that is
   * what it is written down by, it is written down again. Not where it is
   * written down by which piece it is: `load` knows what they are all called.
   */
  readonly renamed?: (building: Building, now: Arrangement) => void;
  /** hear about it when it may have been changed from somewhere else */
  readonly onElsewhere: (building: Building, tell: (now: Arrangement) => void) => () => void;
};

/** In this browser: everybody but the owner, and the owner too where there is nowhere better. */
export function inThisBrowser(handle: string, rooms?: Rooms): Keeps {
  const bare = (building: Building) => rooms?.in[building] ?? NOTHING_MOVED;
  const load = (building: Building) => loadArrangement(handle, building, bare(building));
  return {
    bare,
    load,
    save: (building, now) => saveArrangement(handle, building, now, bare(building)),
    renamed: (building, now) => void saveArrangement(handle, building, now, bare(building)),
    onElsewhere: (building, tell) => onMovedElsewhere(handle, building, () => tell(load(building))),
  };
}
