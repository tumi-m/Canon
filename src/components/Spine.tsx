import type { CSSProperties } from "react";
import { cutAt, letter, linesIn, typeset, type Lettering, type Line } from "@/lib/lettering";
import { formatMinutes } from "@/lib/runtime";
import { LABEL, LEAST, type Drawn, type Placed } from "@/lib/spine";
import styles from "./Spine.module.css";

const FACE = { spine: styles.faceSpine, serif: styles.faceSerif, system: styles.faceSystem };

/** Custom properties, which react's own type does not know about. */
export const vars = (values: Record<`--${string}`, string | number | undefined>) => values as CSSProperties;

/** The width a line was opened or closed to, with the weight and the spacing that go with that. */
export function cut({ wdth, hang = 0 }: Pick<Line, "wdth"> & Partial<Pick<Line, "hang">>): CSSProperties {
  if (wdth === null) return {};
  const { wght, track } = cutAt(wdth);
  return {
    fontStretch: `${wdth}%`,
    fontWeight: wght,
    letterSpacing: track ? `${track}em` : undefined,
    marginInlineStart: hang ? `${-hang}em` : undefined,
  };
}

/**
 * Lettering, printed. The words are put there by the css, from an attribute:
 * this is a picture of the title, and the title itself is always written out
 * nearby for reading, finding, copying and speaking.
 */
function Print({ set, className }: { set: Lettering; className: string | undefined }) {
  return (
    <span
      className={`${styles.print} ${FACE[set.face]} ${className}`}
      style={vars({ "--size": set.size, "--leading": set.leading, "--nudge": set.nudge, "--rise": set.rise })}
    >
      {set.lines.map((line, i) => (
        <i
          key={i}
          dir="auto"
          data-t={line.text}
          style={cut(line)}
        />
      ))}
    </span>
  );
}

/** What the slip says: how long, or that nobody knows. */
const slipFor = (piece: Pick<Drawn, "minutes">) => (piece.minutes === null ? "?" : formatMinutes(piece.minutes));

/** Units the slip at the foot takes, and the title keeps clear of. */
const SLIP = 27;
/** The why, on a spine wide enough to carry it: its size, and what is kept clear either side. */
const WHY = { size: 22, from: 26, to: 96 };
/** Films have gilt rules at head and tail instead. */
const RULES = 46;

/**
 * A spine, standing: its thickness is its runtime. Fills whatever box it is
 * put in; the box's size, and --u, are the shelf's business.
 */
export function StandingSpine({ piece }: { piece: Placed }) {
  const { thick, tall, film, sliver, label, entry } = piece;
  const slip = slipFor(piece);
  const title = typeset(entry.work.title);
  // wide enough to read across, like a box set
  const flat = thick > tall * 0.92;
  const room = thick >= slip.length * 8.4 + 8;

  // two lines of the why at most. more of it than that is what the band is for
  const said = typeset(entry.why);
  const whyLines = flat ? linesIn(said, (thick - WHY.from - WHY.to) / WHY.size, "serif") : 0;
  const why = whyLines > 0 && whyLines <= 2;

  let set: Lettering | null = null;
  if (flat) {
    const rules = film ? 2 * RULES - 26 : 0;
    set = letter(title, { face: film ? "serif" : "spine", length: thick - 52, depth: tall - 72 - rules - (why ? whyLines * 26 + 8 : 0), min: LEAST });
  }
  else if (!sliver) {
    set = letter(title, {
      face: film ? "serif" : "spine",
      length: film ? tall - 2 * RULES - 14 : tall - 28 - (room ? SLIP : 0),
      depth: thick - 2 * Math.max(2.5, thick * (film ? 0.15 : 0.11)),
      lines: thick < 60 ? 1 : 4,
      min: LEAST,
    });
  }

  return (
    <span className={`${styles.spine} ${flat ? styles.flat : ""} ${film ? styles.film : ""}`} data-weight={piece.weight}>
      {set ? <Print set={set} className={flat ? styles.across : styles.up} /> : null}
      {label ? (
        <span
          className={styles.label}
          dir="auto"
          data-t={title}
          style={{ ...vars({ "--at": label.at, "--aside": label.aside, "--long": label.long, "--size": LABEL.size }), ...cut(LABEL) }}
        />
      ) : null}
      {why ? <span className={styles.why} data-t={said} /> : null}
      {room ? <span className={styles.slip} data-t={slip} /> : null}
    </span>
  );
}

/** Thinner than this, in pile units, and a lying spine cannot be lettered. */
export const THIN = 20;

/** What a lying spine has printed on it, if there is room for anything. */
function lettered(piece: Drawn, thick: number, length: number) {
  const { film, entry } = piece;
  const long = length * lengthOf(piece);
  const thin = thick < THIN;
  // a brick has room for the slip under the title; anything else has it at the end
  const brick = thick > 190;
  const set = thin
    ? null
    : letter(typeset(entry.work.title), {
        face: film ? "serif" : "spine",
        length: brick ? long - (film ? 76 : 28) : long - (film ? 40 : 14) - 72,
        depth: brick ? thick - 74 : thick - 2 * Math.max(3, thick * 0.13),
        min: 13,
      });
  return { long, thin, brick, set };
}

/** Does a lying spine say the whole of its title, or does it need writing out beside it? */
export const saysItself = (piece: Drawn, thick: number, length: number): boolean => {
  const { set } = lettered(piece, thick, length);
  return set !== null && !set.cut;
};

/**
 * The same spine on its side: as long as it is told to be, and as thick as
 * the piece is. For a shelf on a phone, and for the list. Draw it inside
 * something that sets --pu, the pixels in a unit.
 */
export function LyingSpine({
  piece,
  thick,
  length,
}: {
  piece: Drawn;
  /** units */
  thick: number;
  /** units, before the piece's own height is taken into account */
  length: number;
}) {
  const { film } = piece;
  const { long, thin, brick, set } = lettered(piece, thick, length);
  return (
    <span
      className={`${styles.spine} ${styles.lying} ${film ? styles.film : ""} ${brick ? styles.brick : ""}`}
      data-weight={piece.weight}
      style={vars({ "--long": long, "--thick": thick })}
    >
      {set ? <Print set={set} className={styles.along} /> : null}
      {thin ? null : <span className={styles.slip} data-t={slipFor(piece)} />}
    </span>
  );
}

/** How much of the length a lying spine takes: a tall book is a long one lying down. */
export const lengthOf = (piece: Pick<Drawn, "height">) => Math.min(1, piece.height / 1.06);
