import type { Weight } from "@/lib/schema";
import type { Drawn } from "@/lib/spine";
import styles from "./cloth.module.css";

/** The class for what a piece did to you: which paper its band is. */
export const paperOf = (weight: Weight) => (weight === 3 ? styles.changed : weight === 2 ? styles.great : styles.solid);

/**
 * What the front board of a piece is printed on. Never what the spine is bound
 * in, and never near the colour of the band that goes round it: a red band is
 * the only red on a cover, and a cream one is not on cream. Otherwise it is
 * the piece's own, picked by its link and the same wherever it stands.
 */
export function boardOf({ cloth, film, weight, seed, entry }: Drawn): string | undefined {
  // brown paper all the way round, whatever it did to anybody
  if (cloth === "wrap") return styles.brown;
  if (film) return styles.leather;
  const { kind } = entry.work;
  if (kind === "music") return weight === 3 && seed & 256 ? styles.ink : styles.slate;
  if (kind === "article" && weight === 3) return styles.worn;
  const stocks = weight === 3 ? [styles.worn, styles.ink, styles.slate] : [styles.ink, styles.slate];
  return stocks[(seed >>> 9) % stocks.length];
}

/** The classes that colour everything drawn for one piece. */
export const clothOf = (piece: Pick<Drawn, "cloth" | "shade" | "film" | "weight">): string =>
  [
    styles.piece,
    styles[piece.cloth],
    styles[`shade${piece.shade}`],
    piece.film && piece.cloth === "red" ? styles.gilt : null,
    paperOf(piece.weight),
  ]
    .filter(Boolean)
    .join(" ");
