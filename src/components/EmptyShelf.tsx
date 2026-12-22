import type { ReactNode } from "react";
import { Band } from "./Cover";
import { paperOf } from "./cloth";
import controls from "./controls.module.css";
import styles from "./EmptyShelf.module.css";

/**
 * A shelf with nothing on it: the board, the ruler at nought, and a place
 * kept for the first piece, which has its band on already.
 */
export default function EmptyShelf({
  id,
  says,
  band,
  action,
  children,
}: {
  id?: string;
  /** at the top of the place, small */
  says: ReactNode;
  /** on the band */
  band: string;
  action?: ReactNode;
  /** stands on the board beside it: a heading */
  children: ReactNode;
}) {
  return (
    <div className={styles.shelf}>
      <div className={styles.stands}>
        <div className={styles.beside}>{children}</div>
        <div id={id} className={`${controls.vacant} ${styles.place}`}>
          <p className={styles.says}>{says}</p>
          <div className={`${styles.band} ${paperOf(2)}`}>
            <Band>{band}</Band>
          </div>
          <div className={styles.action}>{action}</div>
        </div>
      </div>
      <div className={styles.board} aria-hidden="true">
        <span />
      </div>
    </div>
  );
}
