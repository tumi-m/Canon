import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "./database.types";
import { z } from "zod";
import { furnished, pieceKey, PLACE_MAX, ROOM_MAX, roomsFrom, written, type Building, type Furnishing, type Rooms } from "./arrange";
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
  /** how the rooms of it are arranged, if anything in them has been moved. the pieces in them go by their addresses */
  readonly rooms: Rooms | undefined;
};

const ENTRY = "id, work_id, address, title, kind, runtime, why, weight, highlighted, position" as const;
const COLUMNS = `id, audience, room, entries ( ${ENTRY}, place )` as const;

type Row = {
  id: string;
  work_id: string;
  address: string;
  title: string;
  kind: string;
  runtime: string | null;
  why: string;
  weight: number;
  highlighted: boolean;
  position: number;
};

function keptFrom(row: Row): Kept | null {
  const { work_id: id, address: url, kind, title, runtime } = row;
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
  const rows = [...(data.entries as (Row & { place: Json })[])].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
  const kept = rows.flatMap((row) => {
    const entry = keptFrom(row);
    return entry ? [{ entry, place: row.place }] : [];
  });
  return {
    id: data.id,
    open: data.audience === "everyone",
    entries: kept.map(({ entry }) => entry),
    rooms: roomsFrom(data.room, kept.map(({ entry, place }) => [pieceKey(entry.work.url), place])),
  };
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

/**
 * The row an address has in the shared catalogue, made if nobody keeps it yet.
 * Only the database can look: whether somebody does is not for anybody to ask.
 */
async function workFor(client: Client, url: string): Promise<string> {
  const { data, error } = await client.rpc("work_for", { url });
  if (error) throw new Error(`could not find it a place in the catalogue: ${error.message}`);
  return data;
}

export type Link = ReturnType<typeof newLinkSchema.parse>;
export class AlreadyThere extends Error {}

/** Put something at the end of the shelf. Throws AlreadyThere for a piece that is on it. */
export async function putOn(client: Client, ownerId: string, link: Link): Promise<Kept> {
  const url = canonicalUrl(link.url);
  const [shelfId, workId] = await Promise.all([shelfFor(client, ownerId), workFor(client, url)]);
  const last = await client.from("entries").select("position").eq("shelf_id", shelfId).order("position", { ascending: false }).limit(1).maybeSingle();
  if (last.error) throw new Error(`could not find the end of the shelf: ${last.error.message}`);
  const { data, error } = await client
    .from("entries")
    .insert({
      shelf_id: shelfId,
      work_id: workId,
      address: url,
      title: link.title,
      kind: kindOf(link),
      runtime: link.runtime || null,
      why: link.why,
      weight: link.weight,
      highlighted: link.highlighted,
      position: (last.data?.position ?? 0) + STEP,
    })
    .select(ENTRY)
    .single();
  if (error?.code === "23505") throw new AlreadyThere(link.title);
  if (error) throw new Error(`could not put it on the shelf: ${error.message}`);
  const kept = keptFrom(data);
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

/** Take something off the shelf. Its address stays in the catalogue: others may keep it too. */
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

/** There is more moved than the row it goes in can hold. */
export class TooMuch extends Error {}

/**
 * Keep what has been moved in the rooms, laid over whatever is kept by now.
 *
 * Each of the two columns can only be written whole, so it is only written if
 * it is still as it was read: `times` goes up with every change to it, and one
 * that says something else by then is read again. Two devices at once each
 * move what they moved, and neither puts back what the other did.
 *
 * Comes back with the buildings where not all of it counted.
 */
export async function furnish(client: Client, ownerId: string, moved: Furnishing): Promise<Building[]> {
  type Written = { error: { code?: string; message: string } | null; data: unknown[] | null; of: number };
  /** did all of them go in? */
  const done = (all: readonly Written[]): boolean => {
    const failed = all.find((one) => one.error)?.error;
    if (failed?.code === "23514") throw new TooMuch(failed.message);
    if (failed) throw new Error(`could not keep the rooms of ${ownerId}: ${failed.message}`);
    return all.every(({ data, of }) => data?.length === of);
  };
  const next = (value: object, times: string | null, most: number): Json => {
    // it only has to be another number than it was. a billion is as many as the database keeps, and then it starts again
    const now = { ...value, times: Number.isSafeInteger(Number(times)) && Number(times) < 1e9 ? Number(times) + 1 : 1 };
    if (written(now) > most) throw new TooMuch(`${written(now)} bytes, and ${most} is the most`);
    return now as Json;
  };
  for (let tries = 0; tries < 10; tries++) {
    const { data, error } = await client
      .from("shelves")
      .select("id, room, times:room->>times, entries ( id, place, times:place->>times )")
      .eq("owner_id", ownerId)
      .eq("slug", SLUG)
      .maybeSingle();
    if (error) throw new Error(`could not read the rooms of ${ownerId}: ${error.message}`);
    // there is no room without a shelf to come in from. said, and not taken for saved: the browser lets go of what is
    if (!data) throw new Error(`${ownerId} has no shelf to keep the rooms of`);
    const { room, places, late } = furnished(data.room, data.entries, moved);
    const times = new Map(data.entries.map((e) => [e.id, e.times]));
    // those that come to the same are asked for together: a room put back as it came is all of them, and all of them nowhere
    const alike = new Map<string, { was: string | null; place: Json; ids: string[] }>();
    for (const [i, { id, place }] of places.entries()) {
      const was = times.get(id) ?? null;
      const now = next(place, was, PLACE_MAX);
      // they go in the address of what is asked for, and there is only so much of that
      const as = JSON.stringify([Math.floor(i / 50), was, now]);
      alike.set(as, { was, place: now, ids: [...(alike.get(as)?.ids ?? []), id] });
    }
    const put = [...alike.values()].map(async ({ was, place, ids }) => ({
      ...(await client.from("entries").update({ place }).in("id", ids).filter("place->>times", was === null ? "is" : "eq", was).select("id")),
      of: ids.length,
    }));
    if (!done(await Promise.all(put))) continue;
    // the pieces first: a building is arranged when the room says so, and if this never gets there it has all still to be done
    if (!room) return late;
    const stood = client.from("shelves").update({ room: next(room, data.times, ROOM_MAX) }).eq("id", data.id).filter("room->>times", data.times === null ? "is" : "eq", data.times);
    if (done([{ ...(await stood.select("id")), of: 1 }])) return late;
  }
  throw new Error(`the rooms of ${ownerId} were being changed by somebody else the whole time`);
}
