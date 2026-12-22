import type { ReactNode } from "react";
import { anchorOf, isUnnamed } from "@/lib/keeping";
import type { Entry, Region } from "@/lib/schema";
import { formatMinutes, inWords, sayLife, sayTotal } from "@/lib/runtime";
import { atRest, hoursIn, layOut, MEASURE, NOMINAL, TALL, type Placed } from "@/lib/spine";
import { typeset, widthOf } from "@/lib/lettering";
import { clothOf } from "./cloth";
import Cover from "./Cover";
import Pull from "./Pull";
import { cut, LyingSpine, StandingSpine, THIN, vars } from "./Spine";
import Where from "./Where";
import styles from "./Shelf.module.css";

/** How long a lying spine may be on a phone, in the units --pu is a pixel count of. */
const PILE_LENGTH = 290;

export type ShelfProps<E extends Entry> = {
  /** its anchor, and what the ids of its parts are made from */
  id: string;
  name: string;
  /** in the order their owner keeps them in */
  entries: readonly E[];
  region: Region;
  /** units to the minute, standing up; from scaleFor(), over the whole canon */
  scale: number;
  /** and lying down; from pileScaleFor() */
  pile: number;
  /** units it has to itself, and over its first row at least: for shelves that share a board */
  measure?: number;
  high?: number;
  /** and what that is with no titles standing over it */
  bare?: number;
  heading?: "h2" | "h3";
  /** the piece that is off the shelf to begin with: a work id. otherwise the one its owner marked, or the first */
  rest?: string;
  /** say what the shelf comes to in evenings, beside its name */
  life?: boolean;
  /** false for a shelf that only shows what a shelf is: no name over it and no index under it, though both are still said */
  index?: boolean;
  /** units: the size its name is set at, at most, so that the names along one board are all one size */
  named?: number;
  /** the owner's tools for a piece: shown with it, once it is off the shelf */
  tools?: (entry: E) => ReactNode;
  /** something standing in the empty end of the shelf: a dashed slot, a way to add to it */
  vacancy?: ReactNode;
  /** something to say after the last why */
  after?: ReactNode;
};

/**
 * One shelf, drawn to scale.
 *
 * The spines are a picture of what is written underneath. Each piece is in
 * the page once, as a heading, its why and where to watch it: the one that is
 * off the shelf wears its cover and band, and the rest are set beside it as
 * an index. The spine and the title are both plain links to the piece, and
 * `:target` does the rest, so this all works before any javascript arrives
 * and if none ever does. Pull is what makes it smooth.
 */
export default function Shelf<E extends Entry>({
  id,
  name,
  entries,
  region,
  scale,
  pile,
  measure = MEASURE,
  high = 0,
  bare = 0,
  heading: Heading = "h2",
  rest,
  life = false,
  index = true,
  named,
  tools,
  vacancy,
  after,
}: ShelfProps<E>) {
  const shelf = layOut(entries, { scale, measure, high, bare });
  const out = rest ?? atRest(entries)?.work.id;
  const last = shelf.rows.at(-1);
  const total = sayTotal(shelf.total, shelf.untimed);
  const evenings = life ? sayLife(shelf.total, shelf.untimed) : null;
  // room for something at least this wide after the last piece, or it goes underneath instead
  const stands = vacancy && last && measure - last.long >= 300;
  // with no name written over it, its pieces are what the page has headings for
  const Title = !index ? "h2" : Heading === "h2" ? "h3" : "h4";

  return (
    <section
      className={`${styles.shelf} ${index ? "" : styles.shown}`}
      {...(index ? { "aria-labelledby": `${id}-name` } : { "aria-label": name })}
      style={vars({ "--down": last?.down ?? 0, "--titles": round(last?.titles ?? 0), "--boards": shelf.rows.length, "--pile": pile, "--share": measure })}
    >
      {index ? (
        <Named id={id} name={name} heading={Heading} {...(named ? { most: named } : {})}>
          {evenings ? (
            <>
              {total}. {evenings}
            </>
          ) : (
            <>
              {entries.length === 1 ? null : `${inWords(entries.length)} pieces, `}
              {total}.
            </>
          )}
        </Named>
      ) : null}

      <div className={styles.run}>
        <Boards shelf={shelf} />
        <Pull className={`${styles.books} ${entries.length === 1 ? styles.alone : ""}`} data-total={total}>
          {shelf.pieces.map((piece) => (
            <li
              key={piece.id}
              className={`${styles.piece} ${clothOf(piece)} ${piece.sliver ? styles.sliver : ""}`}
              data-rest={piece.id === out ? "" : undefined}
              style={vars({
                "--x": round(piece.x),
                "--t": round(piece.thick),
                "--row": piece.row,
                "--board": round(shelf.rows[piece.row]?.down ?? 0),
                "--titles": round(shelf.rows[piece.row]?.titles ?? 0),
                "--tall": round(piece.tall),
                "--m": piece.minutes ?? NOMINAL,
              })}
            >
              <Stood piece={piece} pile={pile} />
              <article id={anchorOf(piece.entry)} data-unnamed={isUnnamed(piece.entry) ? "" : undefined} className={styles.story}>
                <Cover piece={piece} heading={Title} href={`#${anchorOf(piece.entry)}`} thick={piece.thick} />
                <div className={styles.under}>
                  <Where work={piece.entry.work} region={region} />
                  {tools?.(piece.entry)}
                </div>
              </article>
            </li>
          ))}
          {vacancy ? (
            <li
              className={stands ? styles.vacancy : styles.after}
              style={vars({
                "--x": round((last?.long ?? 0) + 40),
                "--t": round(measure - (last?.long ?? 0) - 40),
                "--row": shelf.rows.length - 1,
                "--board": round(last?.down ?? 0),
                "--tall": TALL * 0.86,
              })}
            >
              {vacancy}
            </li>
          ) : null}
          {after ? <li className={styles.after}>{after}</li> : null}
        </Pull>
      </div>
    </section>
  );
}

/** What a shelf is called and what it comes to, over it on the wall and over it in the list. */
export function Named({
  id,
  name,
  heading: Heading = "h2",
  most,
  children,
}: {
  id: string;
  name: string;
  heading?: "h2" | "h3";
  /** units */
  most?: number;
  children: ReactNode;
}) {
  return (
    <header className={`${styles.head} ${most ? styles.stacked : ""}`}>
      <Heading
        id={`${id}-name`}
        className={styles.name}
        style={{ ...cut({ wdth: 74 }), ...vars({ "--em": round(widthOf(name, 74)), ...(most ? { "--most": round(most) } : {}) }) }}
      >
        {name}
      </Heading>
      <p className={styles.sum}>{children}</p>
    </header>
  );
}

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * A piece's place on the shelf, and the piece in it. Drawn twice, standing
 * and lying down; the css shows the one the window has room for. A mouse or a
 * finger can take a piece off by this; a keyboard and a screen reader use the
 * title in the index, which goes to the same place and has a name.
 */
function Stood({ piece, pile }: { piece: Placed; pile: number }) {
  const span = piece.minutes ?? NOMINAL;
  const thin = span * pile < THIN;
  return (
    <a
      href={`#${anchorOf(piece.entry)}`}
      className={`${styles.slot} ${thin ? styles.thin : ""} ${piece.minutes === null ? styles.untimed : ""}`}
      tabIndex={-1}
      aria-hidden="true"
      title={piece.entry.work.title}
      style={vars({ "--before": round(piece.reach[0]), "--beyond": round(piece.reach[1]) })}
    >
      <span className={styles.standing}>
        <StandingSpine piece={piece} />
      </span>
      <span className={styles.lying}>
        <LyingSpine piece={piece} thick={span * pile} length={PILE_LENGTH} />
      </span>
      {thin ? (
        <span className={styles.note}>
          <span data-t={typeset(piece.entry.work.title)} />
          <span data-t={piece.minutes === null ? "?" : formatMinutes(piece.minutes)} />
        </span>
      ) : null}
      {hoursIn(piece, pile).map((hour) => (
        <span
          key={hour.label}
          // a thin piece has a line of the wall over it, for its title, and the hour can go there too
          className={`${styles.hour} ${thin || hour.side === "over" ? styles.over : ""}`}
          data-t={thin || hour.side ? hour.label : ""}
          style={vars({ "--at": round(hour.at) })}
        />
      ))}
    </a>
  );
}

/** The boards the pieces stand on, each with its ruler: hours, and under anything nobody timed, hatching. */
function Boards({ shelf }: { shelf: ReturnType<typeof layOut> }) {
  return (
    <div className={styles.boards} aria-hidden="true">
      {shelf.rows.map((row, i) => {
        const end = i === shelf.rows.length - 1;
        const total = sayTotal(shelf.total);
        const words = total.length * 10 + 14;
        // the figures stay one size as the shelf is drawn smaller, so they want more of it than they take here
        const label = (tick: { x: number; label: string }) => (tick.x + tick.label.length * 11 + 8 < clear ? tick.label : "");
        // the total goes after the last piece, or if the shelf is full, under it, and any hour it would run into goes unsaid
        const outside = shelf.measure - row.long >= words;
        const clear = end ? row.long - (outside ? 0 : words) : Infinity;
        return (
          <div key={i} className={styles.board} style={vars({ "--row": i, "--board": round(row.down), "--titles": round(row.titles) })}>
            {row.ticks
              .filter((tick) => tick.x < clear)
              .map((tick) => (
                <span
                  key={tick.label}
                  className={styles.tick}
                  data-t={label(tick)}
                  style={vars({ "--x": round(tick.x) })}
                />
              ))}
            {shelf.pieces
              .filter((p) => p.row === i && p.minutes === null)
              .map((p) => (
                <span key={p.id} className={styles.unmeasured} style={vars({ "--x": round(p.x), "--t": round(p.thick) })} />
              ))}
            {end && shelf.total ? (
              <span
                className={`${styles.end} ${outside ? styles.outside : ""}`}
                data-t={total}
                style={vars({ "--x": round(row.long) })}
              />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
