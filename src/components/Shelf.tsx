import type { ReactNode } from "react";
import { anchorOf, isUnnamed } from "@/lib/keeping";
import type { Entry, Region } from "@/lib/schema";
import { inWords, sayLife, sayTotal } from "@/lib/runtime";
import { atRest, foldedTo, hoursIn, LABEL, layOut, MEASURE, NOMINAL, slipFor, TALL, tieAt, type Placed } from "@/lib/spine";
import { typeset, widthOf } from "@/lib/lettering";
import { clothOf } from "./cloth";
import Cover from "./Cover";
import Pull from "./Pull";
import { cut, lengthOf, LyingSpine, saysItself, StandingSpine, vars } from "./Spine";
import Where from "./Where";
import styles from "./Shelf.module.css";

/** How long a lying spine may be on a phone, in the units --pu is a pixel count of: from the margin to just short of the ruler. */
const PILE_LENGTH = 312;
/** What is written on the wall over one with no room on it: the size, how long a line of it may be, and what each takes down the pile. */
const NOTE = { size: 14.5, wdth: 80, long: PILE_LENGTH - 46, over: 9, line: 17 };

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
  /** units: how wide the sleeve of the piece that is out is */
  covers?: number;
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
  covers,
  tools,
  vacancy,
  after,
}: ShelfProps<E>) {
  const shelf = layOut(entries, { scale, measure, high, bare });
  const out = rest ?? atRest(entries)?.work.id;
  const last = shelf.rows.at(-1);
  const sum = sumOf(shelf);
  // half a total, sticking out from under the length of the piece pointed at, was another total
  const overSum = (piece: Placed) => {
    const { from, to } = saidAt(piece, measure);
    return piece.row === shelf.rows.length - 1 && from < sum.at[1] && to > sum.at[0];
  };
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
      style={vars({ "--down": last?.down ?? 0, "--titles": round(last?.titles ?? 0), "--boards": shelf.rows.length, "--pieces": entries.length, "--pile": pile, "--share": measure, "--covers": covers })}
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
          {shelf.pieces.map((piece, i) => (
            <li
              key={piece.id}
              className={`${styles.piece} ${clothOf(piece)} ${piece.sliver ? styles.sliver : ""}`}
              data-rest={piece.id === out ? "" : undefined}
              data-over={overSum(piece) ? "" : undefined}
              style={vars({
                "--x": round(piece.x),
                "--t": round(piece.thick),
                "--row": piece.row,
                "--nth": i,
                "--board": round(shelf.rows[piece.row]?.down ?? 0),
                "--titles": round(shelf.rows[piece.row]?.titles ?? 0),
                "--tall": round(piece.tall),
                "--plain": round(piece.plain),
                "--lift": round(piece.lift),
                "--mid": round(tieAt(piece, shelf.rows[piece.row]?.ticks ?? [], covers ? covers - 26 : undefined)),
                "--m": piece.minutes ?? NOMINAL,
              })}
            >
              <Stood piece={piece} pile={pile} measure={measure} over={noteFor(shelf.pieces[i + 1], pile) ? 0 : i < shelf.pieces.length - 1 ? 20 : 0} />
              {/* from the gap it left to the sleeve it is in */}
              <span className={`${styles.tie} ${piece.row < shelf.rows.length - 1 ? styles.far : ""}`} aria-hidden="true" />
              <article id={anchorOf(piece.entry)} data-unnamed={isUnnamed(piece.entry) ? "" : undefined} className={styles.story}>
                <Cover piece={piece} heading={Title} href={`#${anchorOf(piece.entry)}`} thick={piece.thick} />
                <div className={styles.under}>
                  <Where work={piece.entry.work} region={region} />
                  {tools ? <div className={styles.tools}>{tools(piece.entry)}</div> : null}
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
                "--nth": entries.length,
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

/** The title of a piece with no room for it on its spine, lying down: written on the wall over it, all of it, in as many lines as that takes. */
function noteFor(piece: Placed | undefined, pile: number): string[] | null {
  if (!piece || saysItself(piece, (piece.minutes ?? NOMINAL) * pile, PILE_LENGTH * lengthOf(piece))) return null;
  return foldedTo(typeset(piece.entry.work.title), NOTE.long / NOTE.size, NOTE.wdth);
}

/**
 * A piece's place on the shelf, and the piece in it. Drawn twice, standing
 * and lying down; the css shows the one the window has room for. A mouse or a
 * finger can take a piece off by this; a keyboard and a screen reader use the
 * title in the index, which goes to the same place and has a name.
 */
function Stood({
  piece,
  pile,
  measure,
  over,
}: {
  piece: Placed;
  pile: number;
  measure: number;
  /** pile units of the ruler there are after it, before the ruler is broken */
  over: number;
}) {
  const { label } = piece;
  const span = piece.minutes ?? NOMINAL;
  const note = noteFor(piece, pile);
  const slip = slipFor(piece);
  const { side } = saidAt(piece, measure);
  const says = side ? styles[side] : "";
  return (
    <a
      href={`#${anchorOf(piece.entry)}`}
      className={`${styles.slot} ${note ? styles.noted : ""} ${piece.minutes === null ? styles.untimed : ""}`}
      tabIndex={-1}
      aria-hidden="true"
      title={piece.entry.work.title}
      style={vars({
        "--before": round(piece.reach[0]),
        "--beyond": round(piece.reach[1]),
        "--note": note ? NOTE.over + note.length * NOTE.line : 0,
      })}
    >
      <span className={styles.standing}>
        <StandingSpine piece={piece} />
      </span>
      {/* the title is part of what can be pressed. this stays where it is while the title goes up with its piece, or it would slip out from under the pointer */}
      {label ? (
        <span
          className={`${styles.flag} ${label.side === "left" ? styles.back : ""}`}
          style={vars({ "--at": round(label.at), "--long": round(label.long), "--high": LABEL.high + (label.lines.length - 1) * LABEL.leading })}
        />
      ) : null}
      <span className={styles.lying}>
        <LyingSpine piece={piece} thick={span * pile} long={PILE_LENGTH * lengthOf(piece)} why />
      </span>
      {note ? (
        <span className={styles.note}>
          <span style={cut(NOTE)}>
            {note.map((line) => (
              <span key={line} data-t={line} />
            ))}
          </span>
          <span data-t={slip} />
        </span>
      ) : null}
      {hoursIn(piece, pile, over).map((hour) => (
        <span key={hour.label} className={styles.hour} data-t={hour.said ? hour.label : ""} style={vars({ "--at": round(hour.at) })} />
      ))}
      <span className={`${styles.mark} ${says}`} data-t={slip} />
    </a>
  );
}

/** Where on the ruler its length is said when it is pointed at: in its own length of it, or if that is too short, beside it. */
function saidAt(piece: Placed, measure: number): { side?: "beside" | "behind"; from: number; to: number } {
  const [from, to] = [piece.x, piece.x + piece.thick];
  const wide = slipFor(piece).length * 7.6 + 10;
  if (piece.thick >= wide) return { from, to };
  return to + wide < measure ? { side: "beside", from, to: to + wide } : { side: "behind", from: from - wide, to };
}

/** Where the total is written: after the last piece, or if the shelf is full, under the end of it. */
function sumOf(shelf: ReturnType<typeof layOut>) {
  const long = shelf.rows[shelf.rows.length - 1]?.long ?? 0;
  const words = sayTotal(shelf.total).length * 7.5 + 12;
  const outside = shelf.measure - long >= words;
  return { words, outside, at: outside ? ([long, long + words] as const) : ([long - words, long] as const) };
}

/** The boards the pieces stand on, each with its ruler: hours, and under anything nobody timed, hatching. */
function Boards({ shelf }: { shelf: ReturnType<typeof layOut> }) {
  const { words, outside } = sumOf(shelf);
  return (
    <div className={styles.boards} aria-hidden="true">
      {shelf.rows.map((row, i) => {
        const end = i === shelf.rows.length - 1;
        const untimed = shelf.pieces.filter((p) => p.row === i && p.minutes === null);
        const clear = end && shelf.total ? row.long - (outside ? 0 : words) : shelf.measure + 8;
        return (
          <div key={i} className={styles.board} style={vars({ "--row": i, "--board": round(row.down), "--titles": round(row.titles) })}>
            {/* every division is there, always. it is only a figure that is left off, where the total would run into it, or it into the margin */}
            {row.ticks.map((tick) => {
              const ends = tick.x + tick.label.length * 7.5 + 14;
              const said = tick.label && ends < clear && !untimed.some((p) => p.x + p.thick > tick.x && p.x < ends);
              // the figures stay one size as the shelf is drawn smaller, down to six tenths of what it is here
              const tight = end && tick.x + (ends - tick.x) * 1.7 > row.long - (outside ? 0 : words * 1.7);
              return (
                <span
                  key={tick.x}
                  className={`${styles.tick} ${said ? (tight ? styles.tight : "") : tick.label && tick.x < clear ? styles.unsaid : styles.small}`}
                  data-t={said ? tick.label : ""}
                  style={vars({ "--x": round(tick.x) })}
                />
              );
            })}
            {untimed.map((p) => (
              <span key={p.id} className={styles.unmeasured} style={vars({ "--x": round(p.x), "--t": round(p.thick) })} />
            ))}
            {end && shelf.total ? (
              <span
                className={`${styles.end} ${outside ? styles.outside : ""}`}
                data-t={sayTotal(shelf.total)}
                style={vars({ "--x": round(row.long) })}
              />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
