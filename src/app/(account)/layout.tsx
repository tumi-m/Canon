import Masthead, { Footer } from "@/components/Masthead";
import styles from "./account.module.css";

/**
 * Signing in, claiming a handle, the account: the same shelf behind each. It
 * stays while a form is being answered, so that only what is on it changes.
 */
export default function AccountLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={styles.page}>
      <Masthead />
      <main className={styles.wall}>{children}</main>
      <div className={styles.board} aria-hidden="true">
        <span className={styles.nought}>0h</span>
      </div>
      <Footer />
    </div>
  );
}
