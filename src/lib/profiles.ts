import { cookies, headers } from "next/headers";
import type { User } from "@supabase/supabase-js";
import type { Profile } from "./schema";
import { handleSchema } from "./schema";
import { isReserved } from "./account";
import { arrangedOf, type Rooms } from "./arrange";
import { getCanon } from "./canon";
import type { ProfileRecord } from "./database.types";
import { readShelf, type Kept } from "./shelf";
import { isSession } from "./supabase/env";
import { publicSupabase, serverSupabase } from "./supabase/server";

/**
 * Accounts, from the server's side: who is signed in, and the canon behind a
 * handle that belongs to an account rather than to the seed data.
 */

export type Account = {
  readonly user: User;
  /** null until they have claimed a handle */
  readonly profile: ProfileRecord | null;
};

/** Who is signed in, checked with the auth server — not just read off a cookie. */
export async function currentAccount(): Promise<Account | null> {
  const supabase = await serverSupabase();
  if (!supabase) return null;
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const { data: profile, error } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
  if (error) throw new Error(`could not read the profile for ${user.id}: ${error.message}`);
  return { user, profile };
}

/** A canon, and whether the person looking at it is the person it belongs to. */
export type AccountCanon = Omit<Profile, "entries"> & {
  readonly entries: readonly Kept[];
  /** how its owner has the rooms of it, if they have moved anything in them */
  readonly rooms?: Rooms | undefined;
  /** the owner's side of it — null for everybody else */
  readonly own: { readonly open: boolean } | null;
};

/**
 * The canon at a handle that belongs to an account, as the person asking may
 * see it. Which rows come back is row level security's decision, not this
 * function's: a shelf that is not open to them is simply not there, and the
 * page says the canon is closed rather than that it is empty.
 *
 * Only a visitor with a session costs a question to the auth server; for
 * everybody else this is one or two reads as nobody in particular.
 *
 * A handle nobody may claim has nobody's canon at it. The form refuses one, and
 * so does the database if it is the site's own; it has not heard of the canons
 * in canon.ts, and gives one of those to anybody who asks it directly.
 */
export async function accountCanon(handle: string, { asVisitor = true } = {}): Promise<AccountCanon | null> {
  const parsed = handleSchema.safeParse(handle.toLowerCase());
  if (!parsed.success || isReserved(parsed.data)) return null;
  const supabase = (asVisitor && (await hasSession()) ? await serverSupabase() : null) ?? publicSupabase();
  if (!supabase) return null;
  const { data, error } = await supabase.from("profiles").select("*").eq("handle", parsed.data).maybeSingle();
  // a database that cannot be reached is an outage, not a missing page
  if (error) throw new Error(`could not look up /${parsed.data}: ${error.message}`);
  if (!data) return null;

  const [shelf, viewer] = await Promise.all([
    readShelf(supabase, data.id),
    asVisitor && (await hasSession()) ? supabase.auth.getUser().then((r) => r.data.user) : null,
  ]);
  const isTheirs = viewer?.id === data.id;
  return {
    handle: data.handle,
    displayName: data.display_name,
    bio: data.bio,
    region: data.region,
    audience: shelf?.open ? "everyone" : data.default_audience,
    entries: shelf?.entries ?? [],
    // that a room has been put back as it came is for its owner's page to know
    rooms: isTheirs ? shelf?.rooms : arrangedOf(shelf?.rooms),
    own: isTheirs ? { open: shelf?.open ?? data.default_audience === "everyone" } : null,
  };
}

/** Handles somebody was at when they were last asked about, and until when that is taken as read. */
const met = new Map<string, number>();
const TAKEN_AS_READ = 5 * 60_000;

/**
 * Is there nobody at this address? It is asked before the page is, by the
 * middleware, because a page that finds nobody can only send an empty one and
 * leave the browser to fill it in.
 *
 * Whose shelf it is and what is on it stay the page's business, so this is one
 * read of one column, and somebody who was there a moment ago is not looked up
 * again. If they have gone since, or the database does not answer, the page is
 * where that comes out.
 */
export async function isNobodys(address: string): Promise<boolean> {
  if (getCanon(address)) return false;
  const parsed = handleSchema.safeParse(address.toLowerCase());
  if (!parsed.success || isReserved(parsed.data)) return true;
  const supabase = publicSupabase();
  if (!supabase) return true;
  if ((met.get(parsed.data) ?? 0) > Date.now()) return false;
  const { data, error } = await supabase
    .from("profiles")
    .select("handle")
    .eq("handle", parsed.data)
    .abortSignal(AbortSignal.timeout(2_000))
    .maybeSingle();
  if (error) return false;
  if (!data) return true;
  if (met.size > 1_000) met.clear();
  met.set(parsed.data, Date.now() + TAKEN_AS_READ);
  return false;
}

/** Is there a session cookie at all? Not whether it is any good: only whether it is worth asking. */
async function hasSession(): Promise<boolean> {
  return isSession((await cookies()).getAll().map(({ name }) => name));
}

/**
 * Where this site is being served from, for the address a provider sends
 * people back to. NEXT_PUBLIC_SITE_URL pins it when set; otherwise it is the
 * host the request came in on, which Supabase still checks against the
 * redirect URLs allowed in the project's auth settings.
 */
export async function siteOrigin(): Promise<string> {
  const pinned = process.env.NEXT_PUBLIC_SITE_URL;
  if (pinned) return pinned.replace(/\/+$/, "");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const local = /^(localhost|127\.0\.0\.1)(:|$)/.test(host);
  const proto = h.get("x-forwarded-proto") ?? (local ? "http" : "https");
  return `${proto}://${host}`;
}

/** The country Vercel says the request came from, when it says. */
export async function visitorCountry(): Promise<string | null> {
  const h = await headers();
  return h.get("x-vercel-ip-country");
}
