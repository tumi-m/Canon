"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { furnishingSchema, type Building } from "@/lib/arrange";
import { newLinkSchema, type NewLink } from "@/lib/drafts";
import { lookUp, type LinkDetails } from "@/lib/lookup";
import { currentAccount } from "@/lib/profiles";
import { isOn } from "@/lib/keeping";
import { entrySchema } from "@/lib/schema";
import { AlreadyThere, arrange, change, changeSchema, furnish, openTo, putOn, readShelf, SaidSince, takeOff, TooMuch, type Client, type Kept } from "@/lib/shelf";
import { serverSupabase } from "@/lib/supabase/server";

/**
 * Keeping a canon: what its owner can do to it from the page.
 *
 * Each of these checks what it was sent, finds out who is asking, and leaves
 * whether they may to the database. A refusal somebody can do something about
 * comes back as a sentence; anything else is thrown, logged with the reason,
 * and shown as "that did not save" by whoever called.
 */
export type Outcome<T = null> = { ok: true; value: T } | Refusal;
/**
 * `signedOut` when it is not the thing that was refused but the person, who
 * only has to sign in again, and `somebodyElse` when it is somebody else who
 * is signed in and would have to sign out first; `now` when it was because the why had changed
 * since they read it, and this is what it says.
 */
export type Refusal = { ok: false; problem: string; signedOut?: true; somebodyElse?: true; now?: string };

const refuse = (problem: string): Refusal => ({ ok: false, problem });
const done: Outcome = { ok: true, value: null };

const SIGNED_OUT: Refusal = { ...refuse("you have been signed out. sign in again and it will still be here."), signedOut: true };
/* A tab goes on being one person's page when somebody else signs in beside it. What is asked for by a piece's id is that
   piece's or nobody's; what goes by who is signed in says whose page it was asked from, or it is done to somebody else's.
   It is theirs or it is not, so there is nothing about it to check but that. */
const SOMEBODY_ELSE: Refusal = { ...refuse("somebody else is signed in now. sign in as yourself again and it will still be here."), somebodyElse: true };
const NOT_THERE = "that piece is not on your shelf any more.";
const GONE = refuse(NOT_THERE);

type Keeper = { client: Client; id: string; handle: string };

/** Whoever is signed in and has a canon to keep. */
async function keeper(): Promise<Keeper | null> {
  const [client, account] = await Promise.all([serverSupabase(), currentAccount()]);
  return client && account?.profile ? { client, id: account.profile.id, handle: account.profile.handle } : null;
}

// said the way this says everything: what a schema calls it by itself is not for anybody to read
const id = z.uuid(NOT_THERE);

/** Ask a link what it is called. Anybody may ask about a youtube video; any other page, only when signed in. */
export async function details(url: string): Promise<LinkDetails | null> {
  const parsed = newLinkSchema.shape.url.safeParse(url);
  if (!parsed.success) return null;
  return lookUp(parsed.data, { anySite: (await currentAccount()) !== null });
}

export async function keep(handle: string, link: NewLink): Promise<Outcome<Kept>> {
  const parsed = newLinkSchema.safeParse(link);
  if (!parsed.success) return refuse(parsed.error.issues[0]?.message ?? "that is not something to put on a shelf.");
  const who = await keeper();
  if (!who) return SIGNED_OUT;
  if (who.handle !== handle) return SOMEBODY_ELSE;
  try {
    const kept = await putOn(who.client, who.id, parsed.data);
    revalidatePath(`/${who.handle}`);
    return { ok: true, value: kept };
  } catch (error) {
    if (error instanceof AlreadyThere) return refuse("that one is already on your shelf.");
    throw error;
  }
}

/** Change what `to` says about a piece and nothing else. `had` is the why it was written over. */
export async function edit(entry: string, to: z.input<typeof changeSchema>, had?: string): Promise<Outcome> {
  const parsed = z.object({ entry: id, to: changeSchema, had: entrySchema.shape.why.optional() }).safeParse({ entry, to, had });
  if (!parsed.success) return refuse(parsed.error.issues[0]?.message ?? "that cannot be saved.");
  const who = await keeper();
  if (!who) return SIGNED_OUT;
  try {
    const changed = await change(who.client, parsed.data.entry, parsed.data.to, parsed.data.had);
    revalidatePath(`/${who.handle}`);
    return changed ? done : GONE;
  } catch (error) {
    if (!(error instanceof SaidSince)) throw error;
    revalidatePath(`/${who.handle}`);
    return { ...refuse(`you have changed this somewhere else since. it says “${error.now}” there. save it again to have this instead.`), now: error.now };
  }
}

export async function remove(entry: string): Promise<Outcome> {
  const parsed = id.safeParse(entry);
  if (!parsed.success) return GONE;
  const who = await keeper();
  if (!who) return SIGNED_OUT;
  // already gone is what was asked for
  await takeOff(who.client, parsed.data);
  revalidatePath(`/${who.handle}`);
  return done;
}

/** Comes back with any of them that are not on the shelf any more. */
export async function reorder(entries: string[]): Promise<Outcome<string[]>> {
  const parsed = z.array(id).max(2000).safeParse(entries);
  if (!parsed.success) return refuse("that order did not make sense.");
  const who = await keeper();
  if (!who) return SIGNED_OUT;
  const gone = await arrange(who.client, who.id, parsed.data);
  revalidatePath(`/${who.handle}`);
  return { ok: true, value: gone };
}

/**
 * Keep what has been moved in the rooms of it: that and nothing else, laid over whatever is kept by now. Comes back with
 * the buildings where something had been moved from somewhere else, and is not how it was asked for.
 */
export async function furnishRooms(handle: string, moved: z.input<typeof furnishingSchema>): Promise<Outcome<Building[]>> {
  const parsed = furnishingSchema.safeParse(moved);
  if (!parsed.success) return refuse("that is not somewhere anything can stand.");
  const who = await keeper();
  if (!who) return SIGNED_OUT;
  if (who.handle !== handle) return SOMEBODY_ELSE;
  try {
    const late = await furnish(who.client, who.id, parsed.data);
    revalidatePath(`/${who.handle}`);
    return { ok: true, value: late };
  } catch (error) {
    if (error instanceof TooMuch) return refuse("that is more than there is room for. put something back where it came from first.");
    throw error;
  }
}

/** Open the canon to anyone with the link, or close it again. */
export async function open(handle: string, everyone: boolean): Promise<Outcome> {
  const parsed = z.boolean().safeParse(everyone);
  if (!parsed.success) return refuse("open or closed?");
  const who = await keeper();
  if (!who) return SIGNED_OUT;
  if (who.handle !== handle) return SOMEBODY_ELSE;
  await openTo(who.client, who.id, parsed.data);
  revalidatePath(`/${who.handle}`);
  return done;
}

/**
 * Bring in what was kept on this device before there was an account. Each one
 * stands alone: a piece that is refused does not hold up the rest, and which
 * ones made it comes back, with what the shelf says about each, so only what is
 * on it word for word is cleared from the device.
 */
export async function moveIn(handle: string, links: NewLink[]): Promise<Outcome<{ index: number; kept: Kept | null }[]>> {
  const parsed = z.array(z.unknown()).max(200).safeParse(links);
  if (!parsed.success) return refuse("that is more than can be moved in one go.");
  const who = await keeper();
  if (!who) return SIGNED_OUT;
  if (who.handle !== handle) return SOMEBODY_ELSE;
  const moved: { index: number; kept: Kept | null }[] = [];
  // one at a time: they go on the shelf in the order they were added
  for (const [index, link] of parsed.data.entries()) {
    const piece = newLinkSchema.safeParse(link);
    if (!piece.success) continue;
    try {
      moved.push({ index, kept: await putOn(who.client, who.id, piece.data) });
    } catch (error) {
      const lost = (why: unknown) =>
        console.error(`piece ${index + 1} of ${parsed.data.length} would not move in to /${who.handle}:`, why);
      if (!(error instanceof AlreadyThere)) {
        // thrown from here it took every piece after this one down with it, and nobody could tell which it was
        lost(error);
        continue;
      }
      // it is on the shelf already, which is where it was going. what it says there may not be what this one says,
      // and only the shelf knows: the page can be old, and an earlier one of these may have put it on
      try {
        const there = isOn((await readShelf(who.client, who.id))?.entries ?? [], piece.data.url);
        moved.push({ index, kept: there ?? null });
      } catch (unread) {
        lost(unread);
      }
    }
  }
  revalidatePath(`/${who.handle}`);
  return { ok: true, value: moved };
}
