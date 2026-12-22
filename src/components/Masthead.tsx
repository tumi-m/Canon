import type { ReactNode } from "react";
import type { Entry } from "@/lib/schema";
import AccountLink from "./AccountLink";
import Miniature from "./Miniature";
import Wordmark from "./Wordmark";
import styles from "./Masthead.module.css";

/**
 * The top board, the same on every page: whose shop this is, whose shelf you
 * are at, and everything that is a switch. The switches are the page's own —
 * pass them as children, as navs of plain links.
 */
export default function Masthead({
  handle,
  entries,
  children,
}: {
  handle?: string;
  /** with a handle, the whole canon again, as small as it goes */
  entries?: readonly Entry[];
  children?: ReactNode;
}) {
  return (
    <header className={styles.masthead} data-on="night">
      <div className={styles.whose}>
        <Wordmark />
        {handle ? <span className={styles.handle}>/{handle}</span> : null}
        {entries?.length ? <Miniature entries={entries} className={styles.miniature} /> : null}
      </div>
      {children}
      <AccountLink className={styles.account} />
    </header>
  );
}

/** The bottom board. The credit here is for the site; every piece that owes one carries its own. */
export function Footer() {
  return (
    <footer className={styles.footer} data-on="night">
      <Wordmark />
      <span>streaming data via JustWatch / TMDB</span>
    </footer>
  );
}
