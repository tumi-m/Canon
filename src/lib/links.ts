import { videoIdFrom } from "./youtube";

/**
 * One address per thing.
 *
 * `works` holds a single row for each piece, shared by everyone who keeps
 * it, and its address is what says two people mean the same thing. So the
 * same video pasted from the share button, the phone app and the address bar
 * has to come out as one address, and a link must not carry the tracking of
 * whoever sent it.
 */

/** Query parameters that say who sent a link, not what it points at. */
const TRACKING = /^(utm_\w+|fbclid|gclid|dclid|msclkid|igshid|igsh|mc_cid|mc_eid|si|feature|ref|ref_src|ref_url|share|_hsenc|_hsmi|spm)$/i;

/* It is worked out for whatever is pasted, and for what is already kept, so it
   goes through an address once. Taking the parameters out one at a time, and
   looking for the slashes at the end from every slash, took seconds over one
   made for it, and the server waited. */
export function canonicalUrl(input: string): string {
  const url = new URL(input);
  const video = videoIdFrom(input);
  if (video) return `https://www.youtube.com/watch?v=${video}`;

  url.hash = "";
  url.username = "";
  url.password = "";
  if (url.protocol === "http:" && !url.port) url.protocol = "https:";
  const asks = new URLSearchParams([...url.searchParams].filter(([name]) => !TRACKING.test(name)));
  asks.sort();
  url.search = asks.toString();
  // a trailing slash on a path is the same page; on a bare host it is the path
  const path = url.pathname;
  let end = path.length;
  while (end > 1 && path[end - 1] === "/") end--;
  url.pathname = path.slice(0, end);
  return url.toString();
}

/**
 * The longest address that can be kept. The database keeps every address in
 * an index, and an index cannot hold a line of more than about 2,700 bytes:
 * one past that was refused there, as a failure nobody could explain.
 */
export const ADDRESS_MAX = 2048;

/**
 * Measured as it will be kept as well as typed: writing that is not plain
 * latin comes out up to nine times as long. The typed one goes first, so that
 * nothing is worked out about an address of a million letters.
 */
export function isTooLong(input: string): boolean {
  if (input.length > ADDRESS_MAX) return true;
  try {
    return canonicalUrl(input).length > ADDRESS_MAX;
  } catch {
    // not an address at all, which is somebody else's to say
    return false;
  }
}

/**
 * The address somebody meant by what they pasted: the link inside whatever a
 * share button wrote round it, or an address with its https:// left off.
 * Anything else comes back as it was, to be told what is wrong with it.
 */
export function addressIn(text: string): string {
  const said = text.trim();
  const inside = /https?:\/\/[^\s<>"]+/i.exec(said)?.[0];
  if (inside) return inside;
  return /^[\w-]+(\.[\w-]+)*\.[a-z]{2,}(:\d+)?([/?#]\S*)?$/i.test(said) ? `https://${said}` : said;
}

/** The gap left between neighbours, so moving one piece rewrites one row. */
export const STEP = 1024;

export type Placed = { readonly id: string; readonly position: number };

/**
 * The fewest rows to rewrite so that `current` reads in the order of `wanted`.
 *
 * Positions are whole numbers with gaps between them. The longest run already
 * in the right order stays where it is and everything else is slotted into
 * the gaps round it; only when a gap has been used up is the whole shelf
 * numbered afresh. Anything on the shelf that `wanted` does not mention —
 * added in another tab a moment ago — keeps its order after everything it does.
 */
export function rearrange(current: readonly Placed[], wanted: readonly string[]): Placed[] {
  const at = new Map(current.map((p) => [p.id, p.position]));
  const seen = new Set<string>();
  const order = wanted.filter((id) => at.has(id) && !seen.has(id) && seen.add(id));
  for (const p of [...current].sort((a, b) => a.position - b.position)) if (!seen.has(p.id)) order.push(p.id);

  const still = longestRise(order.map((id) => at.get(id)!));
  const next: Placed[] = [];
  let i = 0;
  while (i < order.length) {
    if (still.has(i)) {
      i++;
      continue;
    }
    // a run of pieces to be slotted between the last still one and the next
    let end = i;
    while (end < order.length && !still.has(end)) end++;
    const low = i > 0 ? at.get(order[i - 1]!)! : null;
    const high = end < order.length ? at.get(order[end]!)! : null;
    const count = end - i;
    const slots = between(low, high, count);
    if (!slots) return order.map((id, n) => ({ id, position: (n + 1) * STEP })).filter((p) => at.get(p.id) !== p.position);
    slots.forEach((position, n) => next.push({ id: order[i + n]!, position }));
    i = end;
  }
  return next;
}

/** `count` whole numbers strictly between two others, evenly spread, or null if there is no room. */
function between(low: number | null, high: number | null, count: number): number[] | null {
  if (low === null && high === null) return Array.from({ length: count }, (_, n) => (n + 1) * STEP);
  if (high === null) return Array.from({ length: count }, (_, n) => low! + (n + 1) * STEP);
  if (low === null) return Array.from({ length: count }, (_, n) => high - (count - n) * STEP);
  const gap = (high - low) / (count + 1);
  return gap < 1 ? null : Array.from({ length: count }, (_, n) => low + Math.floor(gap * (n + 1)));
}

/** The indexes of a longest strictly rising subsequence: what can stay put. */
function longestRise(values: readonly number[]): Set<number> {
  const tails: number[] = [];
  const before: number[] = [];
  values.forEach((value, i) => {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (values[tails[mid]!]! < value) lo = mid + 1;
      else hi = mid;
    }
    before[i] = lo > 0 ? tails[lo - 1]! : -1;
    tails[lo] = i;
  });
  const kept = new Set<number>();
  for (let i = tails.at(-1) ?? -1; i >= 0; i = before[i]!) kept.add(i);
  return kept;
}
