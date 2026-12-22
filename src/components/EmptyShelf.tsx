import type { ReactNode } from "react";
import controls from "./controls.module.css";
import styles from "./EmptyShelf.module.css";

/**
 * A shelf with nothing on it: the board, the ruler at nought, and a place
 * kept for the first piece. The card on the place is what to do about it.
 */
export default function EmptyShelf({
  says,
  card,
  under,
  children,
}: {
  /** at the top of the place, small */
  says: ReactNode;
  /** on the paper: a question, and the way to answer it */
  card: ReactNode;
  /** under the paper: what is true of it */
  under?: ReactNode;
  /** stands on the board beside it: a heading */
  children: ReactNode;
}) {
  return (
    <div className={styles.shelf}>
      <div className={styles.stands}>
        <div className={styles.beside}>{children}</div>
        <div className={`${controls.vacant} ${styles.place}`}>
          <div className={styles.says}>{says}</div>
          <div className={styles.card}>{card}</div>
          <div className={styles.under}>{under}</div>
        </div>
      </div>
      <div className={styles.board} aria-hidden="true">
        <span />
      </div>
    </div>
  );
}
