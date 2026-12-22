import { getCanon } from "./canon";
import type { Entry, Profile } from "./schema";
import { MEASURE } from "./spine";

/** Whose canon stands on the front page. A real one: there are no sample canons. */
const SHOWN = "tumelo";

/*
 * The order they stand in there, which is not the order he keeps them in. The
 * four too thin to letter have their titles standing on the wall above them,
 * and each has a place where the wall is clear: two in the gap between the
 * headline and what is beside it, one under that, and one past the end of it.
 * No two pieces side by side are bound alike.
 */
const ORDER = "port senn mine hl2 btls case jiro mark comf miya fred gtav star dogs jobs fish".split(" ");
const placeOf = (entry: Entry) => ORDER.indexOf(entry.work.id) + 1 || Infinity;

/** The piece that is off the shelf: the thinnest thing on it but one, and it changed him. */
export const OUT = "gtav";
export const LINE = ["the content", "that made you"] as const;

/** Where what is beside the headline starts and ends, of the width of the window: page.module.css has the same. */
export const LEDE = [0.735, 0.96] as const;
/** Does a piece stand under it? */
export const isUnderLede = ({ x, thick }: { x: number; thick: number }) => {
  const middle = (x + thick / 2) / MEASURE;
  return middle > LEDE[0] && middle < LEDE[1];
};

/** The canon on the front page, and on the card the front page unfurls as. */
export function shown(): Profile {
  const canon = getCanon(SHOWN);
  if (!canon) throw new Error(`the front page shows /${SHOWN}, and it is not in the seed`);
  return { ...canon, entries: [...canon.entries].sort((a, b) => placeOf(a) - placeOf(b)) };
}
