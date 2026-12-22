"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSyncExternalStore } from "react";
import { accountsEnabled, isSession } from "@/lib/supabase/env";

/** Is there a session cookie here? Not whether it is any good: that is for the server to say. */
export const hasSession = () => isSession(document.cookie.split(/;\s*/).map((pair) => pair.split("=")[0] ?? ""));
const unchanging = () => () => {};

/**
 * The way in, or back to your account, in the corner of the masthead.
 *
 * Decided in the browser from whether a session cookie is there, not asked
 * of the server: asking would make every canon page wait on the auth server
 * and stop being a static page. The cookie only chooses which link to show —
 * /account checks the session properly, and sends anyone it does not
 * believe to sign in.
 *
 * Not shown where it would lead back to the page it is on: signing in, or
 * claiming the handle an account has to have before there is one to go to.
 */
export default function AccountLink({ className }: { className?: string }) {
  const signedIn = useSyncExternalStore(unchanging, hasSession, () => null);
  const at = usePathname();
  if (!accountsEnabled() || signedIn === null || at === "/signin" || at === "/welcome") return null;
  return (
    <Link href={signedIn ? "/account" : "/signin"} className={className} aria-current={at === "/account" ? "page" : undefined}>
      {signedIn ? "your account" : "sign in"}
    </Link>
  );
}
