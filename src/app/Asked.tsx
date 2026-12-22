"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSyncExternalStore, type ReactNode } from "react";
import EmptyShelf from "@/components/EmptyShelf";
import { vars } from "@/components/Spine";
import controls from "@/components/controls.module.css";
import styles from "./not-found.module.css";

const never = () => () => {};

/**
 * The shelf that would be here, with the address somebody asked for on the
 * place that is kept for it, and what to do about that.
 *
 * The page is made before anybody asks for anything, so only the browser
 * knows what was asked; until it says, and if it never does, this is a shelf
 * nobody has started, which is as true. An address that could not be a canon's
 * is not repeated back, and nor is one that nobody can have.
 */
export default function Asked({ accounts, reserved, children }: { accounts: boolean; reserved: readonly string[]; children: ReactNode }) {
  const path = usePathname();
  const here = useSyncExternalStore(never, () => true, () => false);
  const name = here ? /^\/(\w{3,20})\/?$/.exec(path)?.[1]?.toLowerCase() : undefined;
  const handle = name && !reserved.includes(name) ? name : undefined;
  const claims = accounts && handle !== undefined;
  return (
    <EmptyShelf
      says={
        handle ? (
          <span className={styles.typed} style={vars({ "--letters": handle.length + 1 })}>
            /{handle}
          </span>
        ) : (
          "an empty place."
        )
      }
      card={
        <div className={styles.card}>
          <p>
            {handle ? "nobody has it. " : "nothing is kept at this address."}
            {claims ? <span>it could be yours.</span> : null}
          </p>
          {claims ? (
            // by way of signing in, if they have not, with the name already written in
            <Link href={`/signin?next=${encodeURIComponent(`/welcome?handle=${handle}`)}`} className={`${controls.press} ${controls.main}`}>
              take it
            </Link>
          ) : (
            <Link href="/#yours" className={`${controls.press} ${controls.main}`}>
              start a shelf
            </Link>
          )}
        </div>
      }
      under={claims ? null : accounts ? "a shelf can start in this browser, and be given an address later." : "addresses are not being given out yet. a shelf can start in this browser without one."}
    >
      {children}
    </EmptyShelf>
  );
}
