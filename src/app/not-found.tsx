import type { Metadata } from "next";
import Link from "next/link";
import { RESERVED } from "@/lib/account";
import { accountsEnabled } from "@/lib/supabase/env";
import Lines from "@/components/Lines";
import Masthead, { Footer } from "@/components/Masthead";
import Asked from "./Asked";
import styles from "./not-found.module.css";

export const metadata: Metadata = { title: "canon. — not found" };

/** The shelf that would be here, if somebody had claimed the address. */
export default function NotFound() {
  return (
    <div className={styles.page}>
      <Masthead />
      <main>
        <Asked accounts={accountsEnabled()} reserved={[...RESERVED]}>
          <div className={styles.said}>
            <Lines as="h1" of={["nobody lives", "here yet."]} em={4.72} />
          </div>
        </Asked>
        <p className={styles.back}>
          every canon has an address. tumelo’s is <Link href="/tumelo">/tumelo</Link>. or go <Link href="/">back to the front</Link>.
        </p>
      </main>
      <Footer />
    </div>
  );
}
