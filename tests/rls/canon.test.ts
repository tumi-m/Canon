import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/database.types";
import { newLinkSchema } from "@/lib/drafts";
import { detailsFrom } from "@/lib/lookup";
import { AlreadyThere, arrange, change, changeSchema, openTo, putOn, readShelf, takeOff, type Client } from "@/lib/shelf";
import { ANON_KEY, newPerson, sessionFor, startStack, type Person, type Stack } from "../stack/supabase";

/**
 * Keeping a canon, end to end on the server's side: the app's own functions,
 * through supabase-js and PostgREST, onto the real migrations with row level
 * security deciding. What a component does with the answers is e2e's to test.
 */
let stack: Stack;
const as = (person?: Person): Client =>
  createClient<Database>(stack.url, ANON_KEY, {
    auth: { persistSession: false },
    ...(person ? { global: { headers: { Authorization: `Bearer ${sessionFor(person).access_token}` } } } : {}),
  });
const link = (n: number | string, more: object = {}) =>
  newLinkSchema.parse({ url: `https://example.com/${n}`, title: `piece ${n}`, why: `because ${n}`, weight: 2, ...more });

beforeAll(async () => {
  stack = await startStack({ port: 54331, database: "canon_shelf_test", server: process.env.RLS_DATABASE_URL!, postgrest: process.env.POSTGREST ?? "postgrest" });
}, 30_000);
afterAll(() => stack?.stop());

describe("keeping a canon", () => {
  it("puts things on in order, and reads them back as they were written", async () => {
    const ada = newPerson(stack.database, "ada_reads");
    const client = as(ada);
    expect(await readShelf(client, ada.id)).toBeNull();

    const first = await putOn(client, ada.id, link("h1", { runtime: "1hr 47m", weight: 3, highlighted: true }));
    await putOn(client, ada.id, newLinkSchema.parse({ url: "https://youtu.be/THjekE5p2aw?si=x", title: "second sky", why: "it is", weight: 1 }));
    const shelf = await readShelf(client, ada.id);
    expect(shelf?.entries.map((e) => e.work.title)).toEqual(["piece h1", "second sky"]);
    expect(shelf?.entries[0]).toEqual(first);
    expect(first).toMatchObject({ why: "because h1", weight: 3, highlighted: true, work: { runtime: "1hr 47m", url: "https://example.com/h1" } });
    expect(shelf?.entries[1]?.work).toMatchObject({ kind: "youtube", youtubeId: "THjekE5p2aw", url: "https://www.youtube.com/watch?v=THjekE5p2aw" });
  });

  it("keeps what a page is called when that is cut short in the middle of an emoji", async () => {
    const kim = newPerson(stack.database, "kim_cut_short");
    const { title } = detailsFrom(`<title>${"a".repeat(198)}🎬 and more</title>`, "https://example.com/cut")!;
    expect((await putOn(as(kim), kim.id, link("cut", { title }))).work.title).toBe(`${"a".repeat(198)}…`);
    // and one that was cut before, and has been on somebody's device since
    const old = await putOn(as(kim), kim.id, link("cut-before", { title: `jiro ${"🎬"[0]}…`, why: `it is ${"🎬"[0]}` }));
    expect([old.work.title, old.why]).toEqual(["jiro …", "it is"]);
  });

  it("says so when a piece is already there, however it was shared", async () => {
    const bo = newPerson(stack.database, "bo_twice");
    await putOn(as(bo), bo.id, link("same"));
    await expect(putOn(as(bo), bo.id, link("same?utm_source=friend#top"))).rejects.toBeInstanceOf(AlreadyThere);
  });

  it("keeps one row in the catalogue for a piece two people keep", async () => {
    const [one, two] = [newPerson(stack.database, "one_of_us"), newPerson(stack.database, "two_of_us")];
    const [a, b] = await Promise.all([putOn(as(one), one.id, link("shared")), putOn(as(two), two.id, link("shared"))]);
    expect(a.work.id).toBe(b.work.id);
    expect(a.id).not.toBe(b.id);
  });

  it("calls it what each of them calls it, whoever came first", async () => {
    const [first, second] = [newPerson(stack.database, "came_first"), newPerson(stack.database, "came_second")];
    const theirs = await putOn(as(first), first.id, link("a-song", { title: "the song from the funeral", kind: "music", runtime: "9h" }));
    const kept = await putOn(as(second), second.id, link("a-song", { title: "a song i like", kind: "film" }));
    expect(kept.work).toMatchObject({ id: theirs.work.id, title: "a song i like", kind: "film", runtime: "—" });
    // read back, by them and by anybody once it is open, it still is
    await openTo(as(second), second.id, true);
    for (const client of [as(second), as()]) expect((await readShelf(client, second.id))?.entries).toEqual([kept]);
    // and the one who came first is not told what to call it either
    expect((await readShelf(as(first), first.id))?.entries).toEqual([theirs]);
  });

  it("copes with the first two things arriving at once", async () => {
    const eve = newPerson(stack.database, "eve_at_once");
    await Promise.all([putOn(as(eve), eve.id, link("e1")), putOn(as(eve), eve.id, link("e2"))]);
    expect((await readShelf(as(eve), eve.id))?.entries).toHaveLength(2);
  });

  it("changes, reorders and takes off, only what is theirs", async () => {
    const [mine, theirs] = [newPerson(stack.database, "it_is_mine"), newPerson(stack.database, "not_theirs")];
    const client = as(mine);
    const kept = [];
    for (const n of ["a", "b", "c", "d"]) kept.push(await putOn(client, mine.id, link(n)));
    const ids = kept.map((k) => k.id);

    await arrange(client, mine.id, [ids[3]!, ids[0]!, ids[2]!, ids[1]!]);
    const titles = async () => (await readShelf(client, mine.id))?.entries.map((e) => e.work.title);
    expect(await titles()).toEqual(["piece d", "piece a", "piece c", "piece b"]);

    expect(await change(client, ids[0]!, { why: "said better", weight: 3, highlighted: false })).toBe(true);
    await openTo(client, mine.id, true);

    // a stranger may read it now, and still not touch it
    const stranger = as(theirs);
    expect((await readShelf(stranger, mine.id))?.entries.find((e) => e.id === ids[0])?.why).toBe("said better");
    expect(await change(stranger, ids[0]!, { why: "defaced", weight: 1, highlighted: false })).toBe(false);
    expect(await takeOff(stranger, ids[0]!)).toBe(false);
    await expect(arrange(stranger, mine.id, ids)).resolves.toEqual([]);
    expect(await titles()).toEqual(["piece d", "piece a", "piece c", "piece b"]);

    expect(await takeOff(client, ids[0]!)).toBe(true);
    expect(await titles()).toEqual(["piece d", "piece c", "piece b"]);
    // moved in a tab that did not know: the rest go where they were asked to, and it says which could not
    expect(await arrange(client, mine.id, [ids[1]!, ids[0]!, ids[3]!, ids[2]!])).toEqual([ids[0]]);
    expect(await titles()).toEqual(["piece b", "piece d", "piece c"]);
  });
});

describe("the same piece, changed in two tabs", () => {
  it("changes what it is told to and leaves the rest as it is by now", async () => {
    const ann = newPerson(stack.database, "ann_two_tabs");
    const { id } = await putOn(as(ann), ann.id, link("two-tabs"));
    const now = async () => (await readShelf(as(ann), ann.id))?.entries[0];

    expect(await change(as(ann), id, { weight: 1, highlighted: false })).toBe(true);
    expect(await change(as(ann), id, { why: "only the words" })).toBe(true);
    expect(await now()).toMatchObject({ why: "only the words", weight: 1 });
  });

  it("does not take the mark off a piece that is only being said better", async () => {
    const cat = newPerson(stack.database, "cat_two_tabs");
    const { id } = await putOn(as(cat), cat.id, link("played-to-death", { weight: 3, highlighted: true }));
    // as the page sends it: only the words, checked by what checks it
    expect(await change(as(cat), id, changeSchema.parse({ why: "said better" }))).toBe(true);
    expect((await readShelf(as(cat), cat.id))?.entries[0]).toMatchObject({ why: "said better", weight: 3, highlighted: true });
    expect(await change(as(cat), id, changeSchema.parse({ weight: 2, highlighted: false }))).toBe(true);
    expect((await readShelf(as(cat), cat.id))?.entries[0]).toMatchObject({ why: "said better", weight: 2, highlighted: false });
    // and a change that changes nothing is not one
    expect(changeSchema.safeParse({}).error?.issues[0]?.message).toBe("nothing about that is different.");
  });

  it("does not write over a why nobody has read", async () => {
    const bob = newPerson(stack.database, "bob_two_tabs");
    const { id, why } = await putOn(as(bob), bob.id, link("read-first"));
    await change(as(bob), id, { why: "from the other tab" }, why);

    await expect(change(as(bob), id, { why: "from this one" }, why)).rejects.toMatchObject({ now: "from the other tab" });
    expect(await change(as(bob), id, { why: "from this one" }, "from the other tab")).toBe(true);
    // the paper is not the words: what they say is no reason not to change it
    expect(await change(as(bob), id, { weight: 1, highlighted: false }, why)).toBe(true);
    // and a stranger is told there is no such piece, not what it says
    const eve = newPerson(stack.database, "eve_two_tabs");
    expect(await change(as(eve), id, { why: "defaced" }, "a guess")).toBe(false);
  });
});

describe("an address", () => {
  it("fits, if it is as long as one may be", async () => {
    const dee = newPerson(stack.database, "dee_at_length");
    // letters no two of which are alike for long: ones that repeat are squeezed, and would fit at any length
    const letters = Array.from({ length: 4000 }, (_, i) => ((i * i * 7919 + i * 104729) % 36).toString(36)).join("");
    const long = "https://example.com/" + letters;
    const kept = await putOn(as(dee), dee.id, link("long", { url: long.slice(0, 2048) }));
    expect(kept.work.url).toHaveLength(2048);
    expect(newLinkSchema.safeParse({ url: long.slice(0, 2049), title: "t", why: "w", weight: 1 }).success).toBe(false);
  });
});

describe("who can see it", () => {
  it("is nobody but its owner until it is opened, and nobody again once it is closed", async () => {
    const [shy, passer] = [newPerson(stack.database, "shy_at_first"), newPerson(stack.database, "passer_by")];
    await putOn(as(shy), shy.id, link("secret"));
    expect(await readShelf(as(), shy.id)).toBeNull();
    expect(await readShelf(as(passer), shy.id)).toBeNull();
    // nor is what it is or where, to somebody who asks for that and not for the shelf
    for (const client of [as(), as(passer)]) {
      expect((await client.from("works").select("canonical_url").eq("canonical_url", "https://example.com/secret")).data).toEqual([]);
      expect((await client.from("entries").select("title").eq("title", "piece secret")).data).toEqual([]);
    }
    // positive control: it is there, for the person whose it is
    expect(await readShelf(as(shy), shy.id)).toMatchObject({ open: false, entries: [{ why: "because secret" }] });

    await openTo(as(shy), shy.id, true);
    expect((await readShelf(as(), shy.id))?.entries).toHaveLength(1);
    await openTo(as(shy), shy.id, false);
    expect(await readShelf(as(), shy.id)).toBeNull();
  });

  it("does not let anybody add to somebody else's shelf, or open it", async () => {
    const [host, guest] = [newPerson(stack.database, "the_host"), newPerson(stack.database, "the_guest")];
    await putOn(as(host), host.id, link("house"));
    await expect(putOn(as(guest), host.id, link("graffiti"))).rejects.toThrow();
    await expect(openTo(as(guest), host.id, true)).rejects.toThrow();
    expect(await readShelf(as(guest), host.id)).toBeNull();
    expect((await readShelf(as(host), host.id))?.entries).toHaveLength(1);
  });
});
