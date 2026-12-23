import { kindOf, type NewLink } from "./drafts";
import { canonicalUrl } from "./links";
import { formatMinutes, inWords, toMinutes } from "./runtime";
import { KIND_LABEL, WEIGHT_LABEL, type Entry, type Weight } from "./schema";
import type { Kept, Link } from "./shelf";
import { layOut, MEASURE, scaleFor, spanOf } from "./spine";
import { videoIdFrom } from "./youtube";

/**
 * What a shelf looks like once a change its owner has just made is true.
 *
 * The page shows the answer straight away and asks the server afterwards. For
 * a moment both are true at once — the server's shelf already has the piece
 * the page is still adding to it — so every change here can be made twice and
 * come out the same. Pieces go by the id of the work rather than of the entry:
 * taken off and put back, it is a new entry for the same work.
 */
export type Said = { readonly why: string; readonly weight: Weight; readonly highlighted: boolean };
/** Only what of it was changed. Which paper and the mark on it are one choice, and go together. */
export type Changed = { readonly why?: string; readonly weight?: Weight; readonly highlighted?: boolean };
export type Change =
  | { readonly do: "add"; readonly entry: Kept }
  | { readonly do: "say"; readonly work: string; readonly to: Changed }
  | { readonly do: "take off"; readonly work: string }
  | { readonly do: "give up"; readonly id: string }
  | { readonly do: "order"; readonly works: readonly string[] };

export function after(entries: readonly Kept[], change: Change): readonly Kept[] {
  switch (change.do) {
    case "add":
      return isOn(entries, change.entry.work.url) ? entries : [...entries, change.entry];
    case "say":
      return entries.map((e) => (e.work.id === change.work ? { ...e, ...change.to } : e));
    case "take off":
      return entries.filter((e) => e.work.id !== change.work);
    case "give up":
      // by the id it came with, which nothing else has had: another with the same link goes by the same name, and stays
      return entries.filter((e) => e.id !== change.id);
    case "order": {
      // what the order does not mention goes after everything it does, as it will in the database
      const at = new Map(change.works.map((id, i) => [id, i]));
      return [...entries].sort((a, b) => (at.get(a.work.id) ?? Infinity) - (at.get(b.work.id) ?? Infinity) || 0);
    }
  }
}

/**
 * What somebody changed about a piece, given how it was when they began. What
 * they left alone is left out: in another tab it may be something else by now,
 * and saying it again would put it back.
 */
export const changedFrom = (was: Said, to: Said): Changed => ({
  ...(to.why.trim() === was.why ? {} : { why: to.why }),
  ...(to.weight === was.weight && to.highlighted === was.highlighted ? {} : { weight: to.weight, highlighted: to.highlighted }),
});

/** Is this on the shelf already, however the link to it is written? */
export function isOn<E extends Entry>(entries: readonly E[], url: string): E | undefined {
  let wanted: string;
  try {
    wanted = canonicalUrl(url);
  } catch {
    return undefined;
  }
  return entries.find((e) => canonicalUrl(e.work.url) === wanted);
}

/** The ids are not the database's until it has answered, and say so. */
const PENDING = "new-";
export const isPending = (entry: Pick<Kept, "id">): boolean => entry.id.startsWith(PENDING);

/**
 * A piece on its owner's page. One added a moment ago goes on being known by
 * the name it arrived under, which nobody else has ever heard of, so what it
 * goes by in an address is kept beside it: null until the database has said.
 */
export type Held = Kept & {
  readonly anchor?: string | null;
  /** the draft it still is on this device, while that is being moved in */
  readonly draft?: string;
};
type Anchored = { readonly work: Pick<Entry["work"], "id">; readonly anchor?: string | null };
/** What an address points at it by. */
export const anchorOf = ({ work, anchor }: Anchored): string => anchor ?? work.id;
/** Is that no use to anybody yet? Written down now, it would be a link to some other piece, or to none. */
export const isUnnamed = ({ anchor }: Anchored): boolean => anchor === null;

/** A piece on its way to the shelf, as it will look once it is there. */
export function arriving(link: Link, n: number): Held {
  const url = canonicalUrl(link.url);
  const youtubeId = videoIdFrom(url);
  return {
    id: `${PENDING}${n}`,
    work: {
      id: `${PENDING}${n}`,
      kind: kindOf(link),
      title: link.title,
      url,
      ...(youtubeId ? { youtubeId } : {}),
      runtime: link.runtime || "—",
    },
    why: link.why,
    weight: link.weight,
    highlighted: link.highlighted,
    anchor: null,
  };
}

/** The other way about: what would have to be sent to put this on a shelf. */
export const linkFrom = ({ work, why, weight, highlighted }: Entry): NewLink => ({
  url: work.url,
  title: work.title,
  kind: work.kind,
  // a dash is how a piece says that nobody has said, and what cannot be read says no more than that
  ...(toMinutes(work.runtime) ? { runtime: work.runtime } : {}),
  why,
  weight,
  highlighted,
});

/** Units to the minute for a shelf somebody is starting, largest first; what one piece may take of it; and the place kept after the last. */
const STARTING = [12, 8, 5, 3.4, 2.4, 1.7, 1.2, 0.8, 0.5, 0.35, 0.25] as const;
const FIRST = 300;
export const NEXT = 340;

/**
 * How large to draw a shelf that is being started, all of it on one board
 * whatever each piece did to anybody. The first thing on it is a book and not
 * a wall, there is room for another beside the last, and only when it no
 * longer goes on one board does it go on to the next. `room` is false when
 * somebody has filled it to the end.
 */
export function startingScale(entries: readonly Entry[]): { readonly scale: number; readonly room: boolean } {
  const longest = Math.max(1, ...entries.map((e) => spanOf({ minutes: toMinutes(e.work.runtime) || null })));
  const most = Math.max(1, Math.min(6, Math.ceil(entries.length / 12)));
  const fits = (scale: number) => {
    const { rows } = layOut(entries, { scale });
    return rows.length <= most && MEASURE - (rows.at(-1)?.long ?? 0) >= NEXT;
  };
  const scale = STARTING.find((s) => longest * s <= FIRST && fits(s)) ?? STARTING.find((s) => longest * s <= MEASURE - NEXT && fits(s));
  return scale ? { scale, room: true } : { scale: scaleFor([entries]), room: false };
}

/** Where a piece is among the ones on its own shelf. */
export function placeOf(entries: readonly Entry[], work: string): { at: number; of: number } | null {
  const piece = entries.find((e) => e.work.id === work);
  if (!piece) return null;
  const shelf = entries.filter((e) => e.weight === piece.weight);
  return { at: shelf.indexOf(piece), of: shelf.length };
}

/**
 * The whole canon in order, once a piece has been moved to be the `to`th on
 * its own shelf. The shelves share one order in the database, so the piece
 * goes directly beside its new neighbour and nothing on another shelf moves.
 */
export function moved(entries: readonly Entry[], work: string, to: number): string[] {
  const all = entries.map((e) => e.work.id);
  const piece = entries.find((e) => e.work.id === work);
  if (!piece) return all;
  const rest = entries.filter((e) => e !== piece);
  const mates = rest.filter((e) => e.weight === piece.weight);
  const last = mates.at(-1);
  const { at: from, of } = placeOf(entries, work)!;
  if (!last || from === Math.min(Math.max(0, to), of - 1)) return all;
  const before = mates[Math.max(0, to)];
  const at = before ? rest.indexOf(before) : rest.indexOf(last) + 1;
  return [...rest.slice(0, at), piece, ...rest.slice(at)].map((e) => e.work.id);
}

/**
 * How many of its tier go before a piece that has been put down in front of
 * `before`, or at the end. The first few that changed you are over the fire
 * and not on the shelf: something put on the shelf has to come after them, or
 * it would be over the fire by the time you looked up.
 */
export function placeInTier(entries: readonly Entry[], piece: Entry, weight: Entry["weight"], before: Entry | null, overTheFire: number): number {
  const others = entries.filter((e) => e !== piece && e.weight === weight);
  const at = before ? others.indexOf(before) : -1;
  return Math.max(at < 0 ? others.length : at, weight === 3 ? Math.min(overTheFire, others.length) : 0);
}

/**
 * The whole canon in order, once a piece that was taken off is back on it.
 *
 * `then` is how the shelf was when it came off. It goes back beside whatever
 * was beside it, wherever that is by now: the others may have been moved in
 * the meantime, and putting one piece back is not undoing that.
 */
export function returned(entries: readonly Entry[], piece: Entry, then: readonly Entry[]): string[] {
  const { id } = piece.work;
  const all = entries.flatMap((e) => (e.work.id === id ? [] : e.work.id));
  const was = then.map((e) => e.work.id);
  const at = was.indexOf(id);
  // nothing else has changed, so neither has its place, among the other shelves as well as on its own
  if (all.join(" ") === was.filter((work) => work !== id).join(" ")) return was;
  const here = (e: Entry) => e.weight === piece.weight && all.includes(e.work.id);
  const before = then.slice(0, at).reverse().find(here);
  const next = then.slice(at + 1).find(here);
  const to = before ? all.indexOf(before.work.id) + 1 : next ? all.indexOf(next.work.id) : all.length;
  return [...all.slice(0, to), id, ...all.slice(to)];
}

/**
 * What somebody's shelf says already about a piece they are putting on it
 * again, where that is not what they have just said, in words, or null if they
 * agree: a length somebody typed is never swapped for another in silence.
 *
 * Solid and unmarked is also what a piece is if nobody says, and a draft does
 * not say which of the two it was. So it is taken as said: the draft stays, and
 * they are told, where the other way what they chose could be lost.
 */
export function asKept(link: Link, { work, why, weight, highlighted }: Pick<Kept, "work" | "why" | "weight" | "highlighted">): string | null {
  const [said, kept] = [toMinutes(link.runtime ?? ""), toMinutes(work.runtime)];
  const differs = [
    work.title !== link.title ? `called “${work.title}”` : null,
    said && !kept ? `with no length and not ${formatMinutes(said)}` : null,
    said && kept && said !== kept ? `${formatMinutes(kept)} long and not ${formatMinutes(said)}` : null,
    link.kind && work.kind !== kindOf(link) ? `down as ${KIND_LABEL[work.kind]}` : null,
    weight !== link.weight ? `in “${WEIGHT_LABEL[weight]}” paper and not “${WEIGHT_LABEL[link.weight]}”` : null,
    highlighted !== link.highlighted ? `${highlighted ? "" : "not "}marked as one you keep going back to` : null,
    why !== link.why ? `with other words: “${why}”` : null,
  ].filter((words) => words !== null);
  return differs.length ? `that one is on your shelf already, ${differs.join(", ")}` : null;
}

/**
 * What came of moving some drafts in, by where each was in what was sent:
 * which can go from the device now, and what to say about the ones that stay.
 *
 * A draft goes only when what was written in it is on the shelf. Something
 * that was there already is still there as it was, so a draft that said
 * something else about it used to be thrown away, and the person told that it
 * had been kept.
 */
export function movedIn(
  links: readonly Link[],
  came: readonly { readonly index: number; readonly kept: Kept | null }[],
): { made: number[]; stays: Map<number, string> } {
  const stays = new Map(links.map((_, i) => [i, "this one would not go on the shelf."]));
  const made: number[] = [];
  for (const { index, kept } of came) {
    const link = links[index];
    if (!link || !kept) continue;
    const other = asKept(link, kept);
    if (other) {
      stays.set(index, other);
      continue;
    }
    stays.delete(index);
    made.push(index);
  }
  return { made, stays };
}

/** And what to say about all of it, when `made` of the `of` there were are on the shelf. Nothing, if none are. */
export function sayMoved(made: number, of: number): string | null {
  if (!made) return null;
  const which = made < of ? `${inWords(made)} of them ${made === 1 ? "is" : "are"}` : of === 1 ? "it is" : of === 2 ? "both are" : `all ${inWords(of)} are`;
  return `${which} on the shelf.`;
}
