import { clothOf } from "@/components/cloth";
import { shelvesOf } from "@/components/Shelves";
import { StandingSpine, vars } from "@/components/Spine";
import { sayTotal } from "@/lib/runtime";
import type { Entry } from "@/lib/schema";
import { draw, layOut, scaleFor, spanOf, TALL } from "@/lib/spine";
import styles from "./account.module.css";

/** Units across the column. A shelf unit is a good deal smaller here than it is at home. */
const ACROSS = 1000;

/** All of it, shelf after shelf, on the one board: the spines and the ruler of the canon itself, only smaller. */
export default function Kept({ entries }: { entries: readonly Entry[] }) {
  const inOrder = shelvesOf(entries).flatMap((shelf) => shelf.entries);
  const span = inOrder.reduce((sum, entry) => sum + spanOf(draw(entry)), 0);
  const scale = Math.min(scaleFor([inOrder], ACROSS), ACROSS / span);
  const { pieces, rows, total, untimed } = layOut(inOrder, { scale, measure: ACROSS });
  const { long, ticks } = rows[0] ?? { long: 0, ticks: [] };
  const said = sayTotal(total);
  // after the last of them if there is board left, and if not, under it
  const words = said.length * 13 + 20;
  const outside = ACROSS - long >= words;
  const clear = outside ? long : long - words;
  return (
    <div
      className={styles.kept}
      role="img"
      aria-label={`${pieces.length === 1 ? "one piece" : `${pieces.length} pieces`} on your shelf, ${sayTotal(total, untimed)}`}
    >
      {pieces.map((piece) => (
        <span
          key={piece.id}
          className={`${styles.spine} ${clothOf(piece)}`}
          style={vars({ "--x": piece.x, "--t": piece.thick, "--tall": piece.height * TALL })}
        >
          {/* there is no wall over it for a title to stand on */}
          <StandingSpine piece={{ ...piece, tall: piece.height * TALL, label: null }} />
        </span>
      ))}
      <span className={styles.ruler}>
        {ticks
          .filter((tick) => tick.x < clear)
          .map((tick) => (
            <span key={tick.label} className={styles.tick} style={vars({ "--x": tick.x })}>
              {tick.x + tick.label.length * 13 + 16 < clear ? tick.label : ""}
            </span>
          ))}
        {total ? (
          <span className={`${styles.tick} ${styles.end} ${outside ? "" : styles.inside}`} style={vars({ "--x": long })}>
            {said}
          </span>
        ) : null}
      </span>
    </div>
  );
}
