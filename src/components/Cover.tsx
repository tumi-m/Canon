import type { ReactNode } from "react";
import { dress } from "@/lib/cover";
import { figure } from "@/lib/figure";
import { typeset } from "@/lib/lettering";
import { formatMinutes } from "@/lib/runtime";
import { KIND_LABEL, WEIGHT_LABEL } from "@/lib/schema";
import type { Drawn } from "@/lib/spine";
import { thumbnailForEntry } from "@/lib/youtube";
import Thumb from "./Thumb";
import { cut, vars } from "./Spine";
import { boardOf } from "./cloth";
import styles from "./Cover.module.css";

/**
 * The front of a piece, wearing its band.
 *
 * The sleeve is theirs: the title, as large as it goes, and a picture. The
 * band is the owner's: a strip of paper round the whole thing, saying why, in
 * the colour of what it did to them. It overhangs the sleeve and turns the
 * corner on to the spine, whose thickness is the runtime here too. The spine
 * is in its own cloth and the front in another stock, so that the band is
 * never lost on what it goes round.
 *
 * Where everything goes is worked out in lib/cover.ts, for this and for the
 * cases in the room.
 *
 * The data-part names are for the shelf, which sets the pieces still on it as
 * plain text out of this same markup: one title, one why, two ways to be read.
 */
export default function Cover({
  piece,
  heading: Heading = "h3",
  href,
  thick = 0,
}: {
  piece: Drawn;
  heading?: "h2" | "h3" | "h4" | "p";
  /** makes the title a link, for a shelf to pull it by */
  href?: string;
  /** units, from the shelf it came off */
  thick?: number;
}) {
  const { entry, minutes, film, weight } = piece;
  const { work, why } = entry;
  const square = work.kind === "music";
  const photo = thumbnailForEntry(entry);
  const { inside, title, why: size, least, field, motif } = dress(piece, { high: square ? 100 : 125, photo: !!photo });
  const { said, set: whole } = title;
  const drawing = figure(piece, motif, { width: inside, height: field - 6 });

  const lines = whole ? (
    whole.lines.map((line, i) => (
      <span key={i} className={styles.line} style={cut(line)}>
        {/* the space is for whoever reads the heading as one line */}
        {i ? " " : ""}
        {line.text}
      </span>
    ))
  ) : (
    <span className={styles.plainTitle} dir="auto">
      {said}
    </span>
  );

  return (
    <div
      data-part="cover"
      className={`${styles.cover} ${boardOf(piece)} ${square ? styles.square : ""} ${film ? styles.film : ""}`}
      style={vars({
        "--t": Math.round(thick),
        "--why": size,
        "--title": title.size,
        "--leading": title.set?.leading ?? title.leading,
        "--rise": title.rise,
        "--least": least,
      })}
    >
      <div data-part="front" className={styles.front}>
        <Heading data-part="title" className={styles.title}>{href ? <a href={href}>{lines}</a> : lines}</Heading>
        <p data-part="facts" className={styles.facts}>
          <span className={minutes === null ? styles.untimed : styles.minutes}>
            {minutes === null ? "nobody has timed it" : formatMinutes(minutes)}
          </span>
          <span data-part="more" className={styles.more}>, {KIND_LABEL[work.kind]}</span>
          <span data-part="more" className={styles.weight}>{WEIGHT_LABEL[weight]}</span>
        </p>
        <div data-part="art" className={styles.art} aria-hidden="true">
          <svg
            className={styles.figure}
            viewBox={`0 0 ${drawing.width} ${drawing.height}`}
            preserveAspectRatio="xMinYMax meet"
            data-motif={motif}
          >
            {drawing.marks.map((mark, i) => (
              <path key={i} d={mark.d} fillRule="evenodd" className={mark.ink ? styles.second : undefined} />
            ))}
          </svg>
          {photo ? <Thumb src={photo} className={styles.photo} absentClass={styles.absent} /> : null}
        </div>
        <Band>{typeset(why)}</Band>
      </div>
    </div>
  );
}

/** The strip of paper on its own, for anything that wants to wear one. */
export function Band({ children }: { children: ReactNode }) {
  return (
    <div data-part="band" className={styles.band}>
      <p data-part="why" className={styles.why} dir="auto">
        {children}
      </p>
    </div>
  );
}

export { styles as coverStyles };
