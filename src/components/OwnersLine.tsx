"use client";

import { useKeeping } from "./useKeeping";
import controls from "./controls.module.css";
import styles from "./Keeping.module.css";

/**
 * Who can see this, as a sentence with one thing to press; and, once there is
 * a shelf to add to, the way to add to it. Nothing for anybody but the owner.
 *
 * Closed is true of the shelf and not of the catalogue: what a piece is called
 * and its address are in `works`, which anybody may read, whoever keeps it.
 * It said "only you" and left that out. It can again once the database does.
 */
export default function OwnersLine() {
  const keeping = useKeeping();
  if (!keeping) return null;
  const { open, letIn, begin, entries } = keeping;
  return (
    <div className={styles.line}>
      <p>
        <span aria-live="polite">
          <span className={`${styles.window} ${open ? styles.lit : ""}`} aria-hidden="true" />
          {open ? (
            <>
              <b>anyone with the link</b> can see this.
            </>
          ) : (
            <>
              <b>only people you invite</b> can see this. inviting people comes next; until then that means only you. its titles and
              links go in a catalogue every canon shares, so put nothing secret in those.
            </>
          )}
        </span>{" "}
        <button type="button" className={controls.plain} onClick={() => letIn(!open)}>
          {open ? "close it" : "open it to anyone with the link"}
        </button>
      </p>
      {entries.length ? (
        <button type="button" className={controls.press} onClick={() => begin()}>
          <span className={controls.plus}>+</span> add a link
        </button>
      ) : null}
    </div>
  );
}
