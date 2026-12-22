import type { Metadata } from "next";
import Link from "next/link";
import { accountsEnabled } from "@/lib/supabase/env";
import EmptyShelf from "@/components/EmptyShelf";
import Lines from "@/components/Lines";
import Masthead, { Footer } from "@/components/Masthead";
import controls from "@/components/controls.module.css";
import Asked from "./Asked";
import styles from "./not-found.module.css";

export const metadata: Metadata = { title: "canon. — not found" };

/** The shelf that would be here, if somebody had claimed the address. */
export default function NotFound() {
  return (
    <div className={styles.page}>
      <Masthead />
      <main>
        <EmptyShelf
          says={<Asked />}
          band="still empty."
          action={
            accountsEnabled() ? (
              <Link href="/signin" className={controls.press}>
                make it yours
              </Link>
            ) : null
          }
        >
          <div className={styles.said}>
            <Lines as="h1" of={["nobody has", "claimed that", "handle yet."]} em={5.6} />
          </div>
        </EmptyShelf>
        <p className={styles.back}>
          canons live at canon.so/&lt;handle&gt;. there is one at <Link href="/tumelo">canon.so/tumelo</Link>, or go{" "}
          <Link href="/">back to the front</Link>.
        </p>
      </main>
      <Footer />
    </div>
  );
}
