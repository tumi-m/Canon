"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { accountsEnabled, isSession } from "@/lib/supabase/env";

const hasSession = () => isSession(document.cookie.split(/;\s*/).map((pair) => pair.split("=")[0] ?? ""));
const unchanging = () => () => {};

/**
 * The way in, or back to your account, in the corner of the masthead.
 *
 * Decided in the browser from whether a session cookie is there, not asked
 * of the server: asking would make every canon page wait on the auth server
 * and stop being a static page. The cookie only chooses which link to show —
 * /account checks the session properly, and sends anyone it does not
 * believe to sign in.
 */
export default function AccountLink({ className }: { className?: string }) {
  const signedIn = useSyncExternalStore(unchanging, hasSession, () => null);
  if (!accountsEnabled() || signedIn === null) return null;
  return (
    <Link href={signedIn ? "/account" : "/signin"} className={className}>
      {signedIn ? "your account" : "sign in"}
    </Link>
  );
}
