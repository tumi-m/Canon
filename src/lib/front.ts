import { getCanon } from "./canon";
import type { Entry, Profile } from "./schema";

/** Whose canon stands on the front page. A real one: there are no sample canons. */
const SHOWN = "tumelo";

/*
 * The order they stand in there, which is not the order he keeps them in. A
 * red one and then one that is not, all the way along. The five too thin to
 * letter each have something wide after them for their title to fly over, so
 * no more than two of those are ever one above the other; and the one that is
 * out stands straight over its sleeve.
 */
const ORDER = "senn gtav hl2 dogs comf btls fred mine jiro port jobs miya star mark case fish".split(" ");
const placeOf = (entry: Entry) => ORDER.indexOf(entry.work.id) + 1 || Infinity;

/** The piece that is off the shelf: the thinnest thing on it but one, and it changed him. */
export const OUT = "gtav";
export const LINE = ["the content", "that made you"] as const;

/** The canon on the front page, and on the card the front page unfurls as. */
export function shown(): Profile {
  const canon = getCanon(SHOWN);
  if (!canon) throw new Error(`the front page shows /${SHOWN}, and it is not in the seed`);
  return { ...canon, entries: [...canon.entries].sort((a, b) => placeOf(a) - placeOf(b)) };
}
