"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { newLinkSchema, type NewLink } from "@/lib/drafts";
import { lookUp, type LinkDetails } from "@/lib/lookup";
import { currentAccount } from "@/lib/profiles";
import { entrySchema } from "@/lib/schema";
import { AlreadyThere, arrange, change, openTo, putOn, SaidSince, takeOff, type Client, type Kept } from "@/lib/shelf";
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
 * only has to sign in again; `now` when it was because the why had changed
 * since they read it, and this is what it says.
 */
export type Refusal = { ok: false; problem: string; signedOut?: true; now?: string };

const refuse = (problem: string): Refusal => ({ ok: false, problem });
const done: Outcome = { ok: true, value: null };

const SIGNED_OUT: Refusal = { ...refuse("you have been signed out. sign in again and it will still be here."), signedOut: true };
const GONE = refuse("that piece is not on your shelf any more.");

type Keeper = { client: Client; id: string; handle: string };

/** Whoever is signed in and has a canon to keep. */
async function keeper(): Promise<Keeper | null> {
  const [client, account] = await Promise.all([serverSupabase(), currentAccount()]);
  return client && account?.profile ? { client, id: account.profile.id, handle: account.profile.handle } : null;
}

const id = z.uuid();
/** Any of the three, and at least one of them. */
const changeSchema = entrySchema
  .pick({ why: true, weight: true, highlighted: true })
  .extend({ why: newLinkSchema.shape.why })
  .partial()
  .refine((to) => Object.keys(to).length > 0, "nothing about that is different.");

/** Ask a link what it is called. Anybody may ask about a youtube video; any other page, only when signed in. */
export async function details(url: string): Promise<LinkDetails | null> {
  const parsed = newLinkSchema.shape.url.safeParse(url);
  if (!parsed.success || url.length > 2048) return null;
  return lookUp(parsed.data, { anySite: (await currentAccount()) !== null });
}

export async function keep(link: NewLink): Promise<Outcome<Kept>> {
  const parsed = newLinkSchema.safeParse(link);
  if (!parsed.success) return refuse(parsed.error.issues[0]?.message ?? "that is not something to put on a shelf.");
  const who = await keeper();
  if (!who) return SIGNED_OUT;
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

/** Open the canon to anyone with the link, or close it again. */
export async function open(everyone: boolean): Promise<Outcome> {
  const parsed = z.boolean().safeParse(everyone);
  if (!parsed.success) return refuse("open or closed?");
  const who = await keeper();
  if (!who) return SIGNED_OUT;
  await openTo(who.client, who.id, parsed.data);
  revalidatePath(`/${who.handle}`);
  return done;
}

/**
 * Bring in what was kept on this device before there was an account. Each one
 * stands alone: a piece that is refused does not hold up the rest, and which
 * ones made it comes back, so only those are cleared from the device.
 */
export async function moveIn(links: NewLink[]): Promise<Outcome<{ index: number; kept: Kept | null }[]>> {
  const parsed = z.array(z.unknown()).max(200).safeParse(links);
  if (!parsed.success) return refuse("that is more than can be moved in one go.");
  const who = await keeper();
  if (!who) return SIGNED_OUT;
  const moved: { index: number; kept: Kept | null }[] = [];
  // one at a time: they go on the shelf in the order they were added
  for (const [index, link] of parsed.data.entries()) {
    const piece = newLinkSchema.safeParse(link);
    if (!piece.success) continue;
    try {
      moved.push({ index, kept: await putOn(who.client, who.id, piece.data) });
    } catch (error) {
      // it is on the shelf already, which is where it was going
      if (!(error instanceof AlreadyThere)) throw error;
      moved.push({ index, kept: null });
    }
  }
  revalidatePath(`/${who.handle}`);
  return { ok: true, value: moved };
}
