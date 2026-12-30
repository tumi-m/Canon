import { Fragment, type ReactNode } from "react";
import { anchorOf } from "@/lib/keeping";
import type { Entry, Region } from "@/lib/schema";
import { formatMinutes, inWords, sayTotal } from "@/lib/runtime";
import { draw, listScaleFor, spanOf, yardstick } from "@/lib/spine";
import { linesIn, typeset } from "@/lib/lettering";
import { clothOf } from "./cloth";
import { Named } from "./Shelf";
import { shelvesOf } from "./Shelves";
import { LyingSpine, saysItself, vars } from "./Spine";
import Where from "./Where";
import styles from "./CanonList.module.css";

/** How long a lying spine is, in units: the css makes that four tenths of the page, or on a phone all of it. */
const LENGTH = 400;
/** And what is left beside it for the why, less a little. */
const BESIDE = 560;

/** Beside a brick there is room to say it as loudly as it lasted: the largest size that is no taller than the piece. */
const loud = (why: string, thick: number) =>
  [64, 56, 48, 40, 34].find((size) => linesIn(why, BESIDE / size, "serif") * size * 1.04 <= thick - 62) ?? 28;

/**
 * The same shelves, to read down instead of along: every piece laid flat with
 * its title up, as thick as it is long, and beside it the whole of its why and
 * where to watch it. No pictures and no javascript.
 *
 * The slots are the ones Shelves has, so a page can hand the same things to
 * either.
 */
export default function CanonList<E extends Entry>({
  entries,
  region,
  tools,
  vacancy,
  between,
}: {
  entries: readonly E[];
  region: Region;
  /** the owner's tools for a piece */
  tools?: (entry: E) => ReactNode;
  /** a place kept for the next one, after the last */
  vacancy?: ReactNode;
  /** something that comes after the first shelf, and before the rest of them */
  between?: ReactNode;
}) {
  const stocked = shelvesOf(entries).filter((shelf) => shelf.entries.length > 0);
  const scale = listScaleFor(entries);
  return (
    <div className={styles.list}>
      {stocked.map((shelf, i) => {
        const pieces = shelf.entries.map(draw);
        const minutes = pieces.reduce((sum, p) => sum + (p.minutes ?? 0), 0);
        const untimed = pieces.filter((p) => p.minutes === null).length;
        return (
          <Fragment key={shelf.id}>
          <section className={styles.shelf} aria-labelledby={`${shelf.id}-name`} style={vars({ "--scale": scale })}>
            <div className={styles.head}>
              <Named id={shelf.id} name={shelf.name}>
                {pieces.length === 1 ? null : `${inWords(pieces.length)} pieces, `}
                {sayTotal(minutes, untimed)}.
              </Named>
              {i === 0 ? <Yardstick scale={scale} /> : null}
            </div>
            <ol className={styles.pile}>
              {pieces.map((piece) => (
                <li key={piece.id} data-piece={piece.id}>
                  <Item piece={piece} scale={scale} region={region}>
                    {tools?.(piece.entry)}
                  </Item>
                </li>
              ))}
            </ol>
          </section>
          {i === 0 ? between : null}
          </Fragment>
        );
      })}
      {vacancy ? <div className={styles.vacancy}>{vacancy}</div> : null}
    </div>
  );
}

function Item({
  piece,
  scale,
  region,
  children,
}: {
  piece: ReturnType<typeof draw>;
  scale: number;
  region: Region;
  children: ReactNode;
}) {
  const { work, why } = piece.entry;
  const thick = spanOf(piece) * scale;
  // too thin to letter, or too long a title for what there is: then it is written out, resting on the piece
  const written = !saysItself(piece, thick, LENGTH);
  const brick = thick > 190;
  const said = typeset(why);
  const time = piece.minutes === null ? "nobody has timed it" : formatMinutes(piece.minutes);
  return (
    <article
      id={anchorOf(piece.entry)}
      className={`${styles.item} ${clothOf(piece)} ${written ? styles.written : ""} ${brick ? styles.brick : ""}`}
      data-weight={piece.weight}
      style={vars({ "--thick": Math.round(thick * 100) / 100, "--long": LENGTH, "--why": brick ? loud(said, thick) : undefined })}
    >
      <h3 className={styles.title}>
        {/* the link is the title, and its reach is the whole of the piece */}
        <a href={work.url} target="_blank" rel="noopener noreferrer">
          <span className={written ? undefined : "sr-only"} dir="auto">
            {typeset(work.title)}
          </span>
        </a>{" "}
        <span className={written ? styles.time : "sr-only"}>{time}</span>
        <span className={styles.spine}>
          <LyingSpine piece={piece} thick={thick} long={LENGTH} />
        </span>
      </h3>
      <div className={styles.said}>
        <p className={styles.why} dir="auto">
          {said}
        </p>
        <Where work={work} region={region} />
        {children}
      </div>
    </article>
  );
}

/** How thick an hour is here, or whatever length is a sensible thing to judge by. */
function Yardstick({ scale }: { scale: number }) {
  const { minutes, said } = yardstick(scale);
  return (
    <p className={styles.yardstick} style={vars({ "--thick": minutes * scale })}>
      <span>{said} is this thick</span>
    </p>
  );
}
