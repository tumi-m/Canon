import type { ReactNode } from "react";
import { figure, motifFor } from "@/lib/figure";
import { isCovered, letter, linesIn, typeset } from "@/lib/lettering";
import { formatMinutes } from "@/lib/runtime";
import { KIND_LABEL, WEIGHT_LABEL } from "@/lib/schema";
import type { Drawn } from "@/lib/spine";
import { thumbnailForEntry } from "@/lib/youtube";
import Thumb from "./Thumb";
import { cut, vars } from "./Spine";
import { boardOf } from "./cloth";
import styles from "./Cover.module.css";

/* Everything on a cover is measured in hundredths of its width, down from the top:
   the title, the picture, the band, and how long it is at the foot. */
const SLEEVE = { side: 7, title: 11, foot: 10.5 };
/** A film has a gilt frame to stay inside of. */
const FRAMED = { side: 10, title: 15, foot: 15 };
/** clear of the why, over it and under it */
const ROUND = 8.6;

/** The sizes a why is set in, and how much of one the largest that may be used on it will take. */
const WHYS = [12.4, 11.2, 10.2, 9.4, 8.8, 8.2, 7.6, 7, 6.6] as const;
const loudest = (why: string) =>
  why.length <= 40 ? 12.4 : why.length <= 66 ? 10.2 : why.length <= 100 ? 8.8 : why.length <= 145 ? 7.6 : 6.6;

/** A title of more than this many letters is read, not looked at, and leaves the loudest voice to the why. */
const SHORT = 24;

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
  const { entry, minutes, film, weight, seed } = piece;
  const { work, why } = entry;
  const said = typeset(work.title);
  const square = work.kind === "music";
  const high = square ? 100 : 125;
  const { side, title: over, foot } = film ? FRAMED : SLEEVE;
  const inside = 100 - 2 * side;
  const photo = thumbnailForEntry(entry);

  // a square sleeve has a fifth less of everything, the why included
  const top = loudest(why) * (square ? 0.84 : 1);
  const deep = (size: number) => linesIn(why, inside / size, "serif") * size * 1.04 + ROUND;
  /** what the picture may not be less than: most of a frame of film, when there is one */
  const least = photo ? (square ? 36 : 44) : film ? 24 : 18;

  // a cover never cuts its own title: if it will not fit as lettering it is set as text, and wraps
  const set = isCovered(said)
    ? letter(said, {
        face: film ? "serif" : "spine",
        length: inside,
        // with no photograph the title is the picture, and has what the band and a small figure leave
        depth: photo ? (square ? 17 : 22) : high - foot - deep(top) - over - least,
        lines: photo ? 3 : 4,
        max: photo ? (said.length > SHORT ? 9.6 : 12) : said.length > SHORT ? (film ? 13 : top * 0.98) : film ? 44 : 34,
        min: 4.4,
      })
    : null;
  const whole = set && !set.cut && set.lines.map((l) => l.text).join(" ") === said.replace(/\s+/g, " ").trim() ? set : null;
  const smaller = said.length <= 60 ? 6.4 : said.length <= 120 ? 5.2 : 4.4;
  const title = over + (whole ? (whole.lines.length * whole.leading - whole.rise) * whole.size : linesIn(said, inside / smaller, "spine") * smaller * 1.02);

  // the picture is not cut down for a long why: the why comes down a size
  const room = high - foot - title - least;
  const size = WHYS.map((s) => (square ? s * 0.84 : s)).find((s) => s <= top + 0.01 && deep(s) <= room) ?? Math.min(top, 6.6);
  const field = Math.max(least, Math.round(high - foot - title - deep(size)));
  const motif = motifFor({ kind: work.kind, seed, minutes });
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
        "--title": whole?.size ?? smaller,
        "--leading": whole?.leading ?? 1.02,
        "--rise": whole?.rise ?? 0.08,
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
