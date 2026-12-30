import { difference, pieceKey, pieceNames, sameName, type Arrangement, type Place, type Stood } from "@/lib/arrange";
import { isDraft } from "@/lib/drafts";
import type { Entry } from "@/lib/schema";
import { G, into, outOf, reach, type Accepts, type Locus, type Thing, type Unit, type World } from "./world";

/**
 * Moving things about, as somebody does it: what it comes to when they point
 * somewhere with something in their arms, and what the arrangement is after.
 *
 * world.ts knows what will stand where. This knows about shelves, which are
 * not a place like the others: which one is being pointed at, where along it,
 * and what putting a piece there says. Nothing here draws anything.
 */

/* ---------- the arrangement, with one thing different ---------- */

const but = <T>(all: Readonly<Record<string, T>>, key: string): Record<string, T> => Object.fromEntries(Object.entries(all).filter(([name]) => name !== key));

/** This thing stood here now. It goes last: of two that will not both go, it is the one put down later that goes back. */
export const standing = (was: Arrangement, key: string, { x, z, rot }: Stood): Arrangement => ({ ...was, furniture: { ...but(was.furniture, key), [key]: { x, z, rot } } });

/** This piece in a place of its own. It goes by the name pieceNames has for it. */
export const placing = (was: Arrangement, name: string, place: Place): Arrangement => ({ ...was, pieces: { ...but(was.pieces, name), [name]: place } });

/** This piece on its shelf again. */
export const shelving = (was: Arrangement, name: string): Arrangement => ({ ...was, pieces: but(was.pieces, name) });

export const isAsItCame = ({ furniture, pieces }: Arrangement): boolean => !Object.keys(furniture).length && !Object.keys(pieces).length;

/**
 * What they have moved themselves, of all that has been: for a visitor, the
 * rest is where the owner has it, and `bare` is how that is.
 */
export function theirsOf(now: Arrangement, bare: Arrangement): Arrangement {
  const { furniture, pieces } = difference(bare, now);
  const mine = <T>(all: Readonly<Record<string, T>>, moved: object) => Object.fromEntries(Object.entries(all).filter(([name]) => Object.hasOwn(moved, name)));
  return { furniture: mine(now.furniture, furniture), pieces: mine(now.pieces, pieces) };
}

/**
 * The arrangement, once whatever of theirs there turned out to be no room for
 * is back where it was before they moved it. `went` is what there was room for.
 */
export function backWhereItWas(now: Arrangement, went: Arrangement, bare: Arrangement): Arrangement {
  const theirs = theirsOf(now, bare);
  const left = <T>(all: Readonly<Record<string, T>>, moved: object, stood: object, before: Readonly<Record<string, T>>) =>
    Object.fromEntries(
      Object.entries(all).flatMap(([name, at]) => {
        if (!Object.hasOwn(moved, name) || Object.hasOwn(stood, name)) return [[name, at]];
        return Object.hasOwn(before, name) ? [[name, before[name]!]] : [];
      }),
    );
  return {
    furniture: left(now.furniture, theirs.furniture, went.furniture, bare.furniture),
    pieces: left(now.pieces, theirs.pieces, went.pieces, bare.pieces),
  };
}

const namesOf = (entries: readonly Entry[]) => pieceNames(entries.map((e) => e.work.url));

/**
 * Is anything in the room where they moved it, and so is there something to
 * put back? What is kept may be about a piece that has been taken off the
 * shelf, or a crate there is none of today, or not make any sense.
 */
export function movedHere({ things, loci, arrangement }: World, entries: readonly Entry[], now: Arrangement, bare: Arrangement): boolean {
  const isHere = (key: string) => things.some((t) => t.key === key);
  if (isAsItCame(bare)) return loci.some((l) => l.put) || Object.keys(arrangement.furniture).some(isHere);
  const { furniture, pieces } = difference(bare, backWhereItWas(now, arrangement, bare));
  const names = new Set(namesOf(entries));
  return Object.keys(furniture).some(isHere) || Object.keys(pieces).some((name) => names.has(sameName(name)));
}

/* ---------- which piece is which, when the list of them has changed ---------- */

/**
 * Where a piece is in the list as it is now, or -1 if it has gone from it.
 *
 * Things come and go while somebody has one of them in their hands: another
 * tab takes one off, the server answers, what would not save turns up as a
 * draft. A place in the list says nothing about which piece it is by then. It
 * goes by its own id; and if nothing has that any more, it is whatever has
 * turned up since with the same address.
 */
export function indexNow(now: readonly Entry[], before: readonly Entry[], { work }: Entry): number {
  const same = now.findIndex((e) => e.work.id === work.id);
  if (same >= 0) return same;
  const known = new Set(before.map((e) => e.work.id));
  return now.findIndex((e) => !known.has(e.work.id) && pieceKey(e.work.url) === pieceKey(work.url));
}

/**
 * The same arrangement, by what each piece is called now. Only two with the
 * one address are ever called something else: one more of them, or one fewer,
 * and what stood on the mantel was the other.
 */
export function renamed(was: Arrangement, before: readonly Entry[], now: readonly Entry[]): Arrangement {
  const [old, names] = [namesOf(before), namesOf(now)];
  const called = new Map<string, string>();
  old.forEach((name, i) => {
    if (!(name in was.pieces)) return;
    const at = indexNow(now, before, before[i]!);
    if (at >= 0 && names[at] !== name) called.set(name, names[at]!);
  });
  if (!called.size) return was;
  const taken = new Set(called.values());
  // one that is not in the list any more does not get to keep a name that somebody else has now
  return { ...was, pieces: Object.fromEntries(Object.entries(was.pieces).flatMap(([name, place]) => (called.has(name) ? [[called.get(name)!, place]] : taken.has(name) ? [] : [[name, place]]))) };
}

/**
 * The case a piece is in now, by its key, given what the place it was taken
 * from is called: one that you keep going back to has two. A key is only good
 * for as long as the list is the one it was made from.
 */
export function caseNow(world: World, came: World, entry: number, place: string | null): string | null {
  const put = world.loci.find((l) => l.put && l.entry === entry);
  if (put) return `locus-${put.key}`;
  const homes = homesOf(came, entry);
  return (homes.find((home) => (home.shelf?.label ?? home.locus?.place) === place) ?? homes[0])?.key ?? null;
}

/* ---------- furniture ---------- */

/** As near to there as the four walls let it be, turned the way it is turned. */
export function withinWalls(thing: Pick<Thing, "width" | "depth">, to: Stood): Stood {
  const { dx, dz } = reach(thing.width, thing.depth, to.rot);
  return {
    x: Math.max(-G.roomX + dx, Math.min(G.roomX - dx, to.x)),
    z: Math.max(G.backZ + dz, Math.min(G.frontZ - dz, to.z)),
    rot: to.rot,
  };
}

/** How much of it there is between its middle and whoever is that way from it. */
export function halfWay(thing: Pick<Thing, "width" | "depth">, rot: number, x: number, z: number): number {
  const long = Math.hypot(x, z) || 1;
  const from = into({ x: 0, z: 0, rot }, x / long, z / long);
  // the far corner of it, seen along that line: never less than there is
  return (Math.abs(from.x) * thing.width + Math.abs(from.z) * thing.depth) / 2;
}

/** Would it be put down round your ankles? */
export function onYou(thing: Pick<Thing, "width" | "depth"> & { readonly flat?: true }, to: Stood, you: { readonly x: number; readonly z: number }): boolean {
  if (thing.flat) return false;
  const at = into(to, you.x, you.z);
  return Math.abs(at.x) < thing.width / 2 + G.radius && Math.abs(at.z) < thing.depth / 2 + G.radius;
}

/* ---------- where a piece came from ---------- */

/** The place a piece has when nobody has moved it: the case on its shelf, or its frame over the fire. */
export type Home = { readonly key: string; readonly shelf: Unit | null; readonly locus: Locus | null };

/** All of them. a piece you keep going back to is on its shelf and in the pile as well */
const homesOf = (came: World, entry: number): Home[] => [
  ...came.units.flatMap((shelf) => shelf.sleeves.flatMap((s) => (s.entry === entry ? [{ key: s.key, shelf, locus: null }] : []))),
  ...came.loci.flatMap((locus) => (locus.entry === entry ? [{ key: `locus-${locus.key}`, shelf: null, locus }] : [])),
];

/** `from` is the one it was taken from, if that is one of them. */
export function homeOf(came: World, entry: number, from?: string): Home | null {
  const homes = homesOf(came, entry);
  return homes.find((home) => home.key === from) ?? homes[0] ?? null;
}

/** It is to be seen in more than one place, and there is only one of it: moved, it goes from all of them. */
export const isInTwo = (came: World, entry: number): boolean => homesOf(came, entry).length > 1;

/* ---------- shelves ---------- */

type Point3 = { readonly x: number; readonly y: number; readonly z: number };

/** A place along a shelf: before the `at`th of what is on it when nothing has been moved. */
export type Slot = { readonly unit: Unit; readonly at: number };

/** how far in front of a shelf still is the shelf, and how far past the ends of it */
const DEEP = 100;
const SPARE = 14;

/**
 * Which shelf that is a place on, if it is one, and between which of its
 * cases. The place is in the scene's axes, +y UP, as the raycaster has it.
 *
 * `came` is the room with nothing moved: a shelf keeps a gap for a piece that
 * is somewhere else, and the gaps are counted as well.
 */
export function slotAt(world: World, came: World, point: Point3): Slot | null {
  const down = -point.y;
  for (const unit of world.units) {
    const whole = came.units.find((u) => u.key === unit.key);
    if (!whole) continue;
    const { x, z } = into({ x: unit.fx, z: unit.fz, rot: unit.rot }, point.x, point.z);
    const y = down - unit.fy;
    if (unit.furniture === "table") {
      // a pile, or two side by side: whatever is put on it goes on the top
      const wide = whole.sleeves.length > 8 ? 95 : 52;
      if (Math.abs(x) <= wide && Math.abs(z) <= 64 && y < 12 && y > -30 - whole.sleeves.length * 26) return { unit, at: whole.sleeves.length };
      continue;
    }
    const crate = unit.furniture === "crate";
    if (Math.abs(x) > unit.width / 2 + SPARE || Math.abs(z) > (crate ? 70 : DEEP)) continue;
    // a crate you point down into, and its card stands up out of it
    if (y < -unit.height / 2 - (crate ? 60 : SPARE) || y > unit.height / 2 + (crate ? 40 : SPARE)) continue;
    return { unit, at: between(whole, x, y) };
  }
  return null;
}

/**
 * A shelf pointed at by its name. The board is over the shelf, or on the front
 * of it, and it was a wall you could not hang things on, and the first thing
 * that anybody who had pressed it to add something was told. A piece that
 * lives there goes back to its place, and anything else goes on at the end.
 */
export function slotNamed(world: World, came: World, label: string, entry: number | null): Slot | null {
  const unit = world.units.find((u) => u.label === label);
  const whole = came.units.find((u) => u.key === unit?.key);
  if (!unit || !whole) return null;
  const mine = whole.sleeves.findIndex((s) => s.entry === entry);
  return { unit, at: mine < 0 ? whole.sleeves.length : mine };
}

/** The nearest row, and then how many of it are to the left of there. */
function between(unit: Unit, x: number, y: number): number {
  const { sleeves, slot, width, height } = unit;
  const middle = (s: Unit["sleeves"][number]) => s.top + slot.h / 2 - height / 2;
  let row = sleeves[0];
  for (const s of sleeves) if (Math.abs(middle(s) - y) < Math.abs(middle(row!) - y)) row = s;
  if (!row) return 0;
  const first = sleeves.findIndex((s) => s.top === row!.top);
  return first + sleeves.filter((s) => s.top === row!.top && s.left + slot.w / 2 - width / 2 < x).length;
}

/** What putting a piece on a shelf there would do. */
export type Filing =
  /** it is where it came from: nothing is said about it that was not said before */
  | { readonly does: "back" }
  /**
   * `before` is what it goes in front of, or null at the end of the shelf;
   * `says` is what it says about it, if that is new. `last` if that is not
   * where they pointed: what is only on this device goes on after the rest.
   */
  | { readonly does: "file"; readonly at: number; readonly before: number | null; readonly says: Accepts | null; readonly last?: true }
  | { readonly does: "refuse" };

/**
 * A shelf means something, so putting a piece on one is saying that about it,
 * and only the person whose piece it is can. Anybody else's goes back where it
 * came from and nowhere else.
 */
export function filing(
  { unit, at }: Slot,
  came: World,
  entries: readonly Entry[],
  piece: {
    readonly entry: Entry;
    /** which of the entries it is, or null if it has only just been added and is on no shelf yet */
    readonly index: number | null;
    /** theirs to say something about */
    readonly own: boolean;
    /** the shelf it was taken from, by its key, if it was on one */
    readonly from: string | null;
  },
): Filing {
  const whole = came.units.find((u) => u.key === unit.key);
  if (!whole) return { does: "refuse" };
  const mine = piece.index === null ? -1 : whole.sleeves.findIndex((s) => s.entry === piece.index);
  if (!piece.own) return mine >= 0 ? { does: "back" } : { does: "refuse" };
  /* It can only be where it could be kept. What is on this device goes on after
     what is in the canon, whichever of the two is being moved. */
  const others = whole.sleeves.filter((s) => s.entry !== piece.index);
  const kept = others.filter((s) => !isDraft(entries[s.entry]!)).length;
  // counted among the others, as if it was not there itself
  const wanted = at - (mine >= 0 && at > mine ? 1 : 0);
  const to = isDraft(piece.entry) ? Math.max(kept, wanted) : Math.min(kept, wanted);
  /* The pile is of things you go back to, whatever else they did to you: being
     put on it leaves the rest of what was said alone, and only being taken off
     it says that it is not one of them any more. */
  const pile = unit.accepts.highlighted;
  const offThePile = !pile && !!came.units.find((u) => u.key === piece.from)?.accepts.highlighted;
  const says: Accepts = { weight: pile ? piece.entry.weight : unit.accepts.weight, highlighted: pile || (piece.entry.highlighted && !offThePile) };
  const known = mine >= 0 && says.weight === piece.entry.weight && says.highlighted === piece.entry.highlighted;
  if (known && (pile || to === mine)) return { does: "back" };
  return { does: "file", at: to + (mine >= 0 && to >= mine ? 1 : 0), before: pile ? null : (others[to]?.entry ?? null), says: known ? null : says, ...(isDraft(piece.entry) && !pile && wanted < kept ? { last: true as const } : {}) };
}

/* ---------- the way it is said ---------- */

/** "the good shelf" as it is, and “odds and ends”, which is a name and not a thing, in quotes */
export const shelfWords = (label: string): string => (/^(the|a) /.test(label) ? label : `“${label}”`);

/** Where a piece has gone, for whoever is listening. */
export function whereItIs(world: World, place: Place): string {
  if (place.mount === "wall") return "on the wall";
  const on = place.on === undefined ? null : world.things.find((t) => t.key === place.on);
  if (!on) return "on the floor";
  return on.key === "fireplace" ? "on the mantel" : `on ${on.label}`;
}

/** A place in the room, however it was measured. */
export function inRoom(world: World, place: Place): Stood | null {
  if (place.on === undefined) return place;
  const on = world.things.find((t) => t.key === place.on);
  return on ? { ...outOf(on, place.x, place.z), rot: on.rot + place.rot } : null;
}
