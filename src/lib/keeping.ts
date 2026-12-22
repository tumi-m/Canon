import { kindOf, type NewLink } from "./drafts";
import { canonicalUrl } from "./links";
import { formatMinutes, toMinutes } from "./runtime";
import { KIND_LABEL, type Entry, type Weight } from "./schema";
import type { Kept, Link } from "./shelf";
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
  | { readonly do: "order"; readonly works: readonly string[] };

export function after(entries: readonly Kept[], change: Change): readonly Kept[] {
  switch (change.do) {
    case "add":
      return isOn(entries, change.entry.work.url) ? entries : [...entries, change.entry];
    case "say":
      return entries.map((e) => (e.work.id === change.work ? { ...e, ...change.to } : e));
    case "take off":
      return entries.filter((e) => e.work.id !== change.work);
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
export function isOn(entries: readonly Entry[], url: string): Entry | undefined {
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

/** A piece on its way to the shelf, as it will look once it is there. */
export function arriving(link: Link, n: number): Kept {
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
 * The catalogue is shared, and whoever put a piece in it first said what it
 * is. What of that is not what this person just said, in words, or null if
 * they agree: a length somebody typed is never swapped for another in silence.
 */
export function asKept(link: Link, { work }: Pick<Kept, "work">): string | null {
  const [said, kept] = [toMinutes(link.runtime ?? ""), toMinutes(work.runtime)];
  const differs = [
    work.title !== link.title ? `called “${work.title}”` : null,
    said && !kept ? `with no length, so your ${formatMinutes(said)} is not on it` : null,
    said && kept && said !== kept ? `${formatMinutes(kept)} long and not ${formatMinutes(said)}` : null,
    link.kind && work.kind !== kindOf(link) ? `down as ${KIND_LABEL[work.kind]}` : null,
  ].filter((words) => words !== null);
  return differs.length ? `it is on the shelf as somebody first added it here: ${differs.join(", ")}. that cannot be changed yet.` : null;
}
