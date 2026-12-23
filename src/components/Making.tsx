import { formatMinutes, toMinutes } from "@/lib/runtime";
import { typeset } from "@/lib/lettering";
import type { Entry } from "@/lib/schema";
import { draw, hoursIn, layOut, NOMINAL, SLIVER } from "@/lib/spine";
import { clothOf } from "./cloth";
import { lengthOf, LyingSpine, StandingSpine, THIN, vars } from "./Spine";
import styles from "./Making.module.css";

/** Units there are for it, standing and lying down, and how many of them go to a minute. */
const ACROSS = 360;
const DEEP = 88;
const STANDING = 1;
const LYING = 0.5;
/**
 * One scale for anything that fits. Whatever is longer than that takes all the
 * room there is, and it is the ruler that is drawn closer: it used to change
 * to a smaller scale as it was typed, and a day came out thinner than a film.
 */
const scaleIn = (room: number, scale: number, minutes: number) => Math.min(scale, room / minutes);
/** Units long a lying one is, less whatever its height takes off. */
const LONG = 300;

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * The spine somebody is making, beside the form it is being made with: brown
 * paper until it is timed, then as thick as it is long, in whatever it is
 * bound in, with a ruler under it. The same drawing, from the same numbers,
 * as the one that will be on the shelf.
 *
 * It is a picture of what is written in the form, and says nothing that the
 * form does not, so it is silent.
 */
export default function Making({ entry, lying = false }: { entry: Entry | null; lying?: boolean }) {
  if (lying) return entry ? <Lain entry={entry} /> : null;
  return (
    <div className={styles.standing} aria-hidden="true">
      {entry ? (
        <Stood entry={entry} />
      ) : (
        <>
          <div className={styles.wall}>
            <span className={styles.place}>as thick as it is long.</span>
          </div>
          <div className={styles.ledge}>
            <span className={styles.tick} data-t="0h" />
          </div>
        </>
      )}
    </div>
  );
}

function Stood({ entry }: { entry: Entry }) {
  const minutes = toMinutes(entry.work.runtime) || null;
  const { pieces, rows } = layOut([entry], { scale: scaleIn(ACROSS - 20, STANDING, minutes ?? NOMINAL), measure: ACROSS });
  const piece = pieces[0];
  if (!piece) return null;
  const { thick, tall, sliver } = piece;
  // its length is said at the end of it, inside if there is no board left to say it on
  const inside = ACROSS - thick < 90;
  return (
    <>
      <div className={styles.wall} style={vars({ "--t": round(thick), "--tall": round(tall) })}>
        {/* the piece is another one when it is another link, and comes down on to the board. otherwise it is this one, changing */}
        <span key={piece.seed} className={`${styles.piece} ${clothOf(piece)}`}>
          {/* a title with no room on its spine is over it, as it will be there */}
          {sliver && thick < SLIVER ? <span className={styles.over} data-t={typeset(entry.work.title)} /> : null}
          <StandingSpine piece={{ ...piece, label: null }} />
        </span>
        {minutes === null ? <span className={styles.aside}>brown paper, until it is timed.</span> : null}
      </div>
      <div className={styles.ledge} style={vars({ "--t": round(thick) })}>
        {minutes === null ? <span className={styles.unmeasured} /> : null}
        {rows[0]?.ticks
          .filter((tick) => tick.x < thick - (inside ? 90 : 0))
          .map((tick) => (
            <span
              key={tick.x}
              className={styles.tick}
              data-t={tick.x + tick.label.length * 8 + 8 < thick ? tick.label : ""}
              style={vars({ "--x": round(tick.x) })}
            />
          ))}
        {minutes === null ? null : <span className={`${styles.end} ${inside ? styles.inside : ""}`} data-t={formatMinutes(minutes)} />}
      </div>
    </>
  );
}

function Lain({ entry }: { entry: Entry }) {
  const minutes = toMinutes(entry.work.runtime) || null;
  const scale = scaleIn(DEEP, LYING, minutes ?? NOMINAL);
  const piece = draw(entry);
  const thick = (minutes ?? NOMINAL) * scale;
  return (
    <div className={styles.lying} style={vars({ "--t": round(thick) })} aria-hidden="true">
      {thick < THIN ? (
        <span className={styles.note}>
          <span data-t={typeset(entry.work.title)} />
          <span data-t={minutes === null ? "?" : formatMinutes(minutes)} />
        </span>
      ) : null}
      <span key={piece.seed} className={`${styles.laid} ${clothOf(piece)}`}>
        <LyingSpine piece={piece} thick={thick} long={LONG * lengthOf(piece)} />
      </span>
      <span className={`${styles.upright} ${minutes === null ? styles.hatched : ""}`}>
        {hoursIn({ minutes, from: 0 }, scale).map((hour) => (
          <span key={hour.at} className={styles.hour} data-t={hour.said ? hour.label : ""} style={vars({ "--at": round(hour.at * scale) })} />
        ))}
      </span>
    </div>
  );
}
