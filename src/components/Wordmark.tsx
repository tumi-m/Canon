import Link from "next/link";
import styles from "./Masthead.module.css";

/** canon. — in the same face as everything on its shelves. */
export default function Wordmark({ href = "/" }: { href?: string | null }) {
  return href ? (
    <Link href={href} className={styles.wordmark}>
      canon.
    </Link>
  ) : (
    <span className={styles.wordmark}>canon.</span>
  );
}
