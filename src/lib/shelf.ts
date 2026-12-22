import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import { z } from "zod";
import { kindOf, newLinkSchema } from "./drafts";
import { canonicalUrl, rearrange, STEP } from "./links";
import { entrySchema, weightSchema, type Entry } from "./schema";
import { videoIdFrom } from "./youtube";

/**
 * A canon, kept in the database.
 *
 * Every function here takes the client it runs as, and none of them checks
 * who is asking: row level security does, on every row, and an answer it
 * would not give simply is not in what comes back. What this file owns is
 * turning rows into a canon and back again.
 */
export type Client = SupabaseClient<Database>;

/** Something on somebody's shelf, with the row it is kept in. */
export type Kept = Entry & { readonly id: string };

/** The one shelf an account's canon lives on until there is a way to make more. */
const SLUG = "canon";

export type Shelf = {
  readonly id: string;
  /** may anybody holding the link see it, or only its owner and the people they let in? */
  readonly open: boolean;
  readonly entries: readonly Kept[];
};

const COLUMNS =
  "id, audience, entries ( id, why, weight, highlighted, position, works ( id, kind, title, canonical_url, runtime ) )" as const;

type Row = {
  id: string;
  why: string;
  weight: number;
  highlighted: boolean;
  position: number;
  works: { id: string; kind: string; title: string; canonical_url: string; runtime: string | null } | null;
};

function keptFrom(row: Row): Kept | null {
  if (!row.works) return null;
  const { id, kind, title, canonical_url: url, runtime } = row.works;
  const youtubeId = videoIdFrom(url);
  const entry = entrySchema.safeParse({
    work: { id, kind, title, url, runtime: runtime || "—", ...(youtubeId ? { youtubeId } : {}) },
    why: row.why,
    weight: row.weight,
    highlighted: row.highlighted,
  });
  if (!entry.success) {
    // the database's own checks should make this impossible; if they did not, say so
    console.error(`entry ${row.id} does not read as an entry:`, entry.error.issues[0]?.message);
    return null;
  }
  return { ...entry.data, id: row.id };
}

/** The shelf, as whoever `client` is signed in as may see it — or null if they may not, or there is none. */
export async function readShelf(client: Client, ownerId: string): Promise<Shelf | null> {
  const { data, error } = await client.from("shelves").select(COLUMNS).eq("owner_id", ownerId).eq("slug", SLUG).maybeSingle();
  if (error) throw new Error(`could not read the shelf of ${ownerId}: ${error.message}`);
  if (!data) return null;
  const rows = [...(data.entries as Row[])].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
  return { id: data.id, open: data.audience === "everyone", entries: rows.flatMap((row) => keptFrom(row) ?? []) };
}

/** The shelf to put something on, made the first time somebody puts something on it. */
async function shelfFor(client: Client, ownerId: string): Promise<string> {
  const find = () => client.from("shelves").select("id").eq("owner_id", ownerId).eq("slug", SLUG).maybeSingle();
  const found = await find();
  if (found.error) throw new Error(`could not find the shelf of ${ownerId}: ${found.error.message}`);
  if (found.data) return found.data.id;

  const profile = await client.from("profiles").select("default_audience").eq("id", ownerId).single();
  if (profile.error) throw new Error(`could not read the profile of ${ownerId}: ${profile.error.message}`);
  const made = await client
    .from("shelves")
    .insert({ owner_id: ownerId, name: "the canon", slug: SLUG, audience: profile.data.default_audience })
    .select("id")
    .single();
  if (!made.error) return made.data.id;
  // two tabs putting the first thing on at once: one of them made it
  const again = made.error.code === "23505" ? await find() : null;
  if (again?.data) return again.data.id;
  throw new Error(`could not make a shelf for ${ownerId}: ${made.error.message}`);
}

/** The row for a piece in the shared catalogue, added if nobody keeps it yet. */
async function workFor(client: Client, link: Link): Promise<string> {
  const url = canonicalUrl(link.url);
  const find = () => client.from("works").select("id").eq("canonical_url", url).maybeSingle();
  const found = await find();
  if (found.error) throw new Error(`could not look in the catalogue: ${found.error.message}`);
  if (found.data) return found.data.id;

  const made = await client
    .from("works")
    .insert({ kind: kindOf(link), title: link.title, canonical_url: url, runtime: link.runtime || null })
    .select("id")
    .single();
  if (!made.error) return made.data.id;
  const again = made.error.code === "23505" ? await find() : null;
  if (again?.data) return again.data.id;
  throw new Error(`could not add to the catalogue: ${made.error.message}`);
}

export type Link = ReturnType<typeof newLinkSchema.parse>;
export class AlreadyThere extends Error {}

/** Put something at the end of the shelf. Throws AlreadyThere for a piece that is on it. */
export async function putOn(client: Client, ownerId: string, link: Link): Promise<Kept> {
  const [shelfId, workId] = await Promise.all([shelfFor(client, ownerId), workFor(client, link)]);
  const last = await client.from("entries").select("position").eq("shelf_id", shelfId).order("position", { ascending: false }).limit(1).maybeSingle();
  if (last.error) throw new Error(`could not find the end of the shelf: ${last.error.message}`);
  const { data, error } = await client
    .from("entries")
    .insert({
      shelf_id: shelfId,
      work_id: workId,
      why: link.why,
      weight: link.weight,
      highlighted: link.highlighted,
      position: (last.data?.position ?? 0) + STEP,
    })
    .select("id, why, weight, highlighted, position, works ( id, kind, title, canonical_url, runtime )")
    .single();
  if (error?.code === "23505") throw new AlreadyThere(link.title);
  if (error) throw new Error(`could not put it on the shelf: ${error.message}`);
  const kept = keptFrom(data as Row);
  if (!kept) throw new Error(`entry ${data.id} was saved but does not read back`);
  return kept;
}

/**
 * Any of the three, and at least one of them. A new piece is unmarked unless
 * it is said to be marked; here nothing said has to stay nothing said. With
 * that default left on, every better why took "played to death" off its piece.
 */
export const changeSchema = entrySchema
  .pick({ weight: true })
  .extend({ why: newLinkSchema.shape.why, highlighted: z.boolean() })
  .partial()
  .refine((to) => Object.keys(to).length > 0, "nothing about that is different.");
export type Change = z.output<typeof changeSchema>;
/** The why was not what whoever is changing it thought it was. `now` is what it says. */
export class SaidSince extends Error {
  constructor(readonly now: string) {
    super("the why has changed since it was read");
  }
}

/**
 * Say it better, or move it to another shelf, and leave alone whatever `to`
 * does not mention. False if there is no such piece of theirs. Given the why
 * they were looking at, it throws SaidSince rather than write over another.
 */
export async function change(client: Client, id: string, to: Change, had?: string): Promise<boolean> {
  if (to.why !== undefined && had !== undefined) {
    const now = await client.from("entries").select("why").eq("id", id).maybeSingle();
    if (now.error) throw new Error(`could not read entry ${id}: ${now.error.message}`);
    if (now.data && now.data.why !== had && now.data.why !== to.why) throw new SaidSince(now.data.why);
  }
  const { data, error } = await client
    .from("entries")
    .update({
      ...(to.why === undefined ? {} : { why: to.why }),
      ...(to.weight === undefined ? {} : { weight: weightSchema.parse(to.weight) }),
      ...(to.highlighted === undefined ? {} : { highlighted: to.highlighted }),
    })
    .eq("id", id)
    .select("id");
  if (error) throw new Error(`could not change entry ${id}: ${error.message}`);
  return data.length === 1;
}

/** Take something off the shelf. The piece stays in the catalogue: others may keep it too. */
export async function takeOff(client: Client, id: string): Promise<boolean> {
  const { data, error } = await client.from("entries").delete().eq("id", id).select("id");
  if (error) throw new Error(`could not remove entry ${id}: ${error.message}`);
  return data.length === 1;
}

/** Put the shelf in this order, rewriting as few rows as will do it. Comes back with any of them that are not on it. */
export async function arrange(client: Client, ownerId: string, ids: readonly string[]): Promise<string[]> {
  const shelfId = await shelfFor(client, ownerId);
  const { data, error } = await client.from("entries").select("id, position").eq("shelf_id", shelfId);
  if (error) throw new Error(`could not read the order of the shelf: ${error.message}`);
  const moves = rearrange(data, ids);
  const results = await Promise.all(
    moves.map(({ id, position }) => client.from("entries").update({ position }).eq("id", id).eq("shelf_id", shelfId)),
  );
  const failed = results.find((r) => r.error)?.error;
  if (failed) throw new Error(`could not reorder the shelf: ${failed.message}`);
  const there = new Set(data.map((row) => row.id));
  return ids.filter((id) => !there.has(id));
}

/**
 * Open the canon to anyone with the link, or close it again. Closed means
 * "the people i invite" rather than "only me", so that inviting somebody,
 * when that arrives, needs nothing undone first.
 */
export async function openTo(client: Client, ownerId: string, everyone: boolean): Promise<void> {
  const shelfId = await shelfFor(client, ownerId);
  const { error } = await client.from("shelves").update({ audience: everyone ? "everyone" : "invited" }).eq("id", shelfId);
  if (error) throw new Error(`could not change who can see the shelf: ${error.message}`);
}
