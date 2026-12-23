import type { CSSProperties } from "react";
import { cutAt, letter, linesIn, typeset, type Lettering, type Line } from "@/lib/lettering";
import { gildingOf, JOINT, LABEL, lettered, slipFor, SLIVER, type Drawn, type Placed } from "@/lib/spine";
import styles from "./Spine.module.css";

const FACE = { spine: styles.faceSpine, serif: styles.faceSerif, system: styles.faceSystem };

/** Custom properties, which react's own type does not know about. */
export const vars = (values: Record<`--${string}`, string | number | undefined>) => values as CSSProperties;

/** The width a line was opened or closed to, with the weight and the spacing that go with that, and its size among the rest. */
export function cut({ wdth, hang = 0, scale = 1, down = 0 }: Pick<Line, "wdth"> & Partial<Line>): CSSProperties {
  const size: CSSProperties = {
    ...(scale === 1 ? {} : { fontSize: `${scale}em` }),
    // it is said in ems of the whole, and css reads it in ems of this line
    ...(down ? { marginBlockStart: `${Math.round((down / scale) * 1000) / 1000}em` } : {}),
  };
  if (wdth === null) return size;
  const { wght, track } = cutAt(wdth);
  return {
    ...size,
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
        <i key={i} data-t={line.text} style={cut(line)} />
      ))}
    </span>
  );
}

/** The why, on a spine wide enough to carry it: its size, and what is kept clear either side. */
const WHY = { size: 22, from: 26, to: 96 };

/**
 * A spine, standing: its thickness is its runtime. Fills whatever box it is
 * put in; the box's size, and --u, are the shelf's business.
 */
export function StandingSpine({ piece }: { piece: Placed }) {
  const { thick, plain, film, label, entry } = piece;
  // two lines of the why at most. more of it than that is what the band is for
  const said = typeset(entry.why);
  const whyLines = thick > plain * 0.92 ? linesIn(said, (thick - WHY.from - WHY.to) / WHY.size, "serif") : 0;
  const why = whyLines > 0 && whyLines <= 2;
  const { set, flat, slip } = lettered(piece, thick, plain, why ? whyLines * 26 + 8 : 0);
  const { head, foot } = gildingOf(piece);

  return (
    <span
      className={`${styles.spine} ${flat ? styles.flat : ""} ${film && thick >= SLIVER ? styles.film : ""}`}
      data-weight={piece.weight}
      style={film ? vars({ "--head": head, "--foot": foot }) : undefined}
    >
      {set ? <Print set={set} className={`${flat ? styles.across : styles.up} ${slip ? styles.over : ""}`} /> : null}
      {label ? (
        <span className={`${styles.label} ${label.side === "left" ? styles.back : ""}`} style={{ ...vars({ "--at": label.at }), ...cut(LABEL) }}>
          {label.lines.map((line) => (
            <span key={line} data-t={line} />
          ))}
        </span>
      ) : null}
      {why ? <span className={styles.why} data-t={said} /> : null}
      {slip ? <span className={styles.slip} data-t={slipFor(piece)} /> : null}
    </span>
  );
}

/** Thinner than this, in pile units, and a lying spine cannot be lettered. */
export const THIN = 23;
/** Units the slip at the end of a lying one takes, by what it has to say. */
const slipLong = (slip: string) => Math.max(34, slip.length * 7.3 + 15);

/** What a lying spine has printed on it, if there is room for anything. `keep` is what else has to go on a brick, under the title. */
function printed(piece: Drawn, thick: number, long: number, keep = 0) {
  const { film, entry } = piece;
  const thin = thick < THIN;
  // a brick has room for the slip under the title; anything else has it at the end
  const brick = thick > 190;
  const end = slipLong(slipFor(piece));
  const set = thin
    ? null
    : letter(typeset(entry.work.title), {
        face: film ? "serif" : "spine",
        length: brick ? long - (film ? 76 : 32) : long - (film ? 40 + 16 : 14 + 9) - end,
        depth: brick ? thick - 66 - keep : thick - JOINT - 2 * Math.max(3.5, thick * (film ? 0.13 : 0.1)),
        min: 12,
        centred: !brick,
      });
  return { thin, brick, end, set };
}

/** Does a lying spine say the whole of its title, or does it need writing out beside it? */
export const saysItself = (piece: Drawn, thick: number, long: number): boolean => {
  const { set } = printed(piece, thick, long);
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
  long,
  why = false,
}: {
  piece: Drawn;
  /** units */
  thick: number;
  long: number;
  /** print it on a brick, as on a standing one: for a pile, where nothing is said beside it */
  why?: boolean;
}) {
  const { film } = piece;
  const said = typeset(piece.entry.why);
  const whyLines = why && thick > 190 ? linesIn(said, (long - 92) / 20, "serif") : 0;
  const says = whyLines > 0 && whyLines <= 3;
  const { thin, brick, end, set } = printed(piece, thick, long, says ? whyLines * 23.6 : 0);
  return (
    <span
      className={`${styles.spine} ${styles.lying} ${film && !thin ? styles.film : ""} ${brick ? styles.brick : ""}`}
      data-weight={piece.weight}
      style={vars({ "--long": Math.round(long * 100) / 100, "--thick": thick, "--end": Math.round(end) })}
    >
      {set && !set.cut ? <Print set={set} className={styles.along} /> : null}
      {says ? <span className={styles.why} data-t={said} /> : null}
      {thin ? null : <span className={styles.slip} data-t={slipFor(piece)} />}
    </span>
  );
}

/** How much of the length a lying spine takes in a pile: a tall book is a long one lying down. */
export const lengthOf = (piece: Pick<Drawn, "height">) => Math.min(1, piece.height / 1.06);
