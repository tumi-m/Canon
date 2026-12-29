"use client";

import { useKeeping } from "./useKeeping";
import controls from "./controls.module.css";
import styles from "./Keeping.module.css";

/**
 * Who can see this, as a sentence with one thing to press; and, once there is
 * a shelf to add to, the way to add to it. Nothing for anybody but the owner.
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
              <b>anyone with the link</b> can see this.{entries.length ? " they find the room as you leave it." : ""}
            </>
          ) : (
            <>
              <b>only people you invite</b> can see this. inviting people comes next; until then that means only you.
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
