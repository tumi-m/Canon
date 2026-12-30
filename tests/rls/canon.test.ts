import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BUILDINGS, furnishingSchema, ROOM_MAX, written, type Place } from "@/lib/arrange";
import type { Database } from "@/lib/database.types";
import { newLinkSchema } from "@/lib/drafts";
import { detailsFrom } from "@/lib/lookup";
import { AlreadyThere, arrange, change, changeSchema, furnish, openTo, putOn, readShelf, takeOff, TooMuch, type Client } from "@/lib/shelf";
import { ANON_KEY, newPerson, sessionFor, startStack, type Person, type Stack } from "../stack/supabase";
import { admin, as as inDatabaseAs, rowsAs } from "./db";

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
  // below the ports linux gives to whoever is calling out: psql has just had hundreds of those
  stack = await startStack({ port: 24331, database: "canon_shelf_test", server: process.env.RLS_DATABASE_URL!, postgrest: process.env.POSTGREST ?? "postgrest", opened: true });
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
      expect((await client.from("entries").select("title").eq("title", "piece secret")).data).toEqual([]);
      expect((await client.from("entries").select("title").eq("address", "https://example.com/secret")).data).toEqual([]);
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

describe("the list of works everybody shares", () => {
  /** What the database says to somebody who asks it themselves, and not through the app. */
  const ask = async (path: string, person?: Person) => {
    const token = person ? sessionFor(person).access_token : ANON_KEY;
    const answer = await fetch(`${stack.url}/rest/v1/${path}`, { headers: { Authorization: `Bearer ${token}` } });
    return { ok: answer.ok, said: (await answer.json()) as unknown };
  };
  const refused = { ok: false, said: { code: "42501", message: "permission denied for table works" } };

  it("is nobody's to read: not a column, not what postgres notes beside each row, not by way of a piece", async () => {
    const [keeper, passer] = [newPerson(stack.database, "keeps_it_open"), newPerson(stack.database, "passes_by")];
    const { id, work } = await putOn(as(keeper), keeper.id, link("on-the-list"));
    await openTo(as(keeper), keeper.id, true);
    for (const person of [undefined, passer, keeper]) {
      // xmin said whether an address was here before you were, and ctid says it as well
      for (const column of ["*", "id", "canonical_url", "external_ids", "xmin", "ctid"])
        expect(await ask(`works?select=${column}`, person), column).toMatchObject(refused);
      for (const way of ["entries_work_id_fkey", "entries_address_is_its_works"]) {
        expect(await ask(`entries?select=works!${way}(xmin)`, person), way).toMatchObject(refused);
        expect(await ask(`entries?select=id,works!${way}!inner()&works.canonical_url=eq.${work.url}`, person), way).toMatchObject(refused);
      }
      expect((await ask("entries?select=works(canonical_url)", person)).ok).toBe(false);
      // positive control: this one is on an open shelf, and says where it is itself
      expect(await ask(`entries?select=work_id,address&id=eq.${id}`, person)).toEqual({ ok: true, said: [{ work_id: work.id, address: work.url }] });
    }
  });
});

describe("a piece many people keep on shelves that are closed", () => {
  const MANY = 400;
  const known = { url: "https://example.com/everybody-has-it", title: "everybody has it", room: '{"den": {"sofa": {"x": 1}}}', place: '{"den": {"x": 1}}' };
  const unknown = { url: "https://example.com/nobody-has-this", title: "nobody has this" };
  let popular: Person;

  beforeAll(async () => {
    // the closed ones first: a search for one that may be seen has all of them to get past
    admin(
      stack.database,
      `insert into auth.users (id, email) select gen_random_uuid(), 'many_' || n || '@example.com' from generate_series(1, ${MANY}) n;
       insert into profiles (id, handle, display_name) select id, split_part(email, '@', 1), 'one of many' from auth.users where email like 'many\\_%';
       insert into shelves (owner_id, name, slug, audience, room) select id, 'the canon', 'canon', 'invited', '${known.room}' from profiles where handle like 'many\\_%';
       insert into entries (shelf_id, work_id, address, title, kind, runtime, why, place)
         select s.id, work_for('${known.url}'), '${known.url}', '${known.title}', 'film', '1hr 47m', 'because everybody does', '${known.place}'
         from shelves s join profiles p on p.id = s.owner_id where p.handle like 'many\\_%';`,
    );
    popular = newPerson(stack.database, "has_it_too");
    await putOn(as(popular), popular.id, link("everybody-has-it", known));
    await openTo(as(popular), popular.id, true);
    admin(stack.database, "analyze");
  });

  it("is not counted by a guess at how many are called that, are there, have that said of them, or stand there", async () => {
    const asked = async (column: "title" | "address" | "why", value: string) =>
      (await as().from("entries").select("id", { count: "planned", head: true }).eq(column, value)).count;
    const planned = (where: string, rows = "entries") =>
      (JSON.parse(rowsAs(stack.database, "anon", `explain (format json) select 1 from ${rows} where ${where}`).join("\n")) as [{ Plan: { "Plan Rows": number } }])[0].Plan["Plan Rows"];

    // positive control: a guess does follow what is common, where postgres has noted what is
    const called = async (name: string) => (await as().from("profiles").select("id", { count: "planned", head: true }).eq("display_name", name)).count;
    expect(await called("one of many")).toBeGreaterThan((await called("nobody at all"))!);
    expect(planned("display_name = 'one of many'", "profiles")).toBeGreaterThan(planned("display_name = 'nobody at all'", "profiles"));

    expect(await asked("title", known.title)).toBe(await asked("title", unknown.title));
    expect(await asked("address", known.url)).toBe(await asked("address", unknown.url));
    expect(await asked("why", "because everybody does")).toBe(await asked("why", "because nobody does"));
    for (const [has, hasNot] of [
      [`title = '${known.title}'`, `title = '${unknown.title}'`],
      ["title like 'every%'", "title like 'nobod%'"],
      [`address = '${known.url}'`, `address = '${unknown.url}'`],
      ["kind = 'film'", "kind = 'tv'"],
      ["runtime = '1hr 47m'", "runtime = '9hr 59m'"],
      ["weight = 2", "weight = 1"],
      [`place = '${known.place}'`, `place = '{"den": {"x": 2}}'`],
      [`place @> '${known.place}'`, `place @> '{"den": {"x": 2}}'`],
      [`place < '${known.place}'`, `place < '{}'`],
    ] as const)
      expect(planned(has), has).toBe(planned(hasNot));
    for (const how of ["=", "@>", "<"]) expect(planned(`room ${how} '${known.room}'`, "shelves"), how).toBe(planned(`room ${how} '{"den": {"sofa": {"x": 2}}}'`, "shelves"));
  });

  it("nor is anything else that is not everybody's to read: what a capsule says, what is called what, who is asked in", async () => {
    const says = "open this when the baby comes";
    admin(
      stack.database,
      `insert into shelves (owner_id, name, slug, audience, opens_at, capsule_message)
         select id, 'for my sister', 'capsule', 'invited', '2099-01-01', '${says}' from profiles where handle like 'many\\_%';
       insert into invites (shelf_id, invitee_email, invitee_id) select id, 'sister@example.com', '${popular.id}' from shelves where slug = 'capsule' and capsule_message = '${says}';
       insert into household_members (household_owner_id, member_id) select id, '${popular.id}' from profiles where handle like 'many\\_%';
       insert into notes (entry_id, author_id, body) select e.id, s.owner_id, '${says}' from entries e join shelves s on s.id = e.shelf_id join profiles p on p.id = s.owner_id where p.handle like 'many\\_%';
       analyze;`,
    );
    const guess = async (path: string) => (await fetch(`${stack.url}/rest/v1/${path}`, { headers: { apikey: ANON_KEY, prefer: "count=planned", range: "0-0" } })).headers.get("content-range");
    for (const [has, hasNot] of [
      [`shelves?capsule_message=eq.${encodeURIComponent(says)}`, "shelves?capsule_message=eq.nothing"],
      ["shelves?capsule_message=gte.o", "shelves?capsule_message=gte.p"],
      ["shelves?name=eq.for%20my%20sister", "shelves?name=eq.nothing"],
      ["shelves?slug=eq.capsule", "shelves?slug=eq.nothing"],
      ["shelves?audience=eq.invited", "shelves?audience=eq.household"],
      ["shelves?opens_at=eq.2099-01-01", "shelves?opens_at=eq.2098-01-01"],
      [`notes?body=eq.${encodeURIComponent(says)}`, "notes?body=eq.nothing"],
      [`invites?invitee_id=eq.${popular.id}`, "invites?invitee_id=eq.00000000-0000-0000-0000-000000000000"],
      ["invites?invitee_email=eq.sister@example.com", "invites?invitee_email=eq.nobody@example.com"],
      [`household_members?member_id=eq.${popular.id}`, "household_members?member_id=eq.00000000-0000-0000-0000-000000000000"],
    ] as const)
      expect(await guess(has), has).toBe(await guess(hasNot));
  });

  it("because postgres keeps no notes on any table that has something hidden in it, whatever is added to one", () => {
    const noted = `select c.relname || '.' || a.attname from pg_attribute a join pg_class c on c.oid = a.attrelid
      where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname not in ('profiles', 'works')
        and a.attnum > 0 and not a.attisdropped and a.attstattarget is distinct from 0 order by 1`;
    expect(admin(stack.database, noted)).toEqual([]);
    expect(admin(stack.database, "select distinct tablename from pg_stats where schemaname = 'public' order by 1")).toEqual([["profiles"], ["works"]]);
  });

  it("is not told by how the numbers of the changes go up, either", () => {
    // asked from inside the same change: the numbers are the whole server's, and somebody else may be using them up as well
    const usesOne = (url: string) =>
      rowsAs(stack.database, { user: popular.id }, `select count(*) from work_for('${url}'); select pg_current_xact_id_if_assigned() is not null`).at(-1);
    expect(usesOne(known.url)).toEqual(["t"]);
    expect(usesOne("https://example.com/nobody-had-this-until-now")).toEqual(["t"]);
  });

  it("is not gone through to read an open one that has it", async () => {
    const alone = newPerson(stack.database, "has_its_own");
    await putOn(as(alone), alone.id, link("only-here"));
    await openTo(as(alone), alone.id, true);

    /** How many rows postgres goes through for the app to read somebody's shelf: what it did, for whatever the app asks of it. */
    const goneThrough = async (person: Person) => {
      type Step = { "Relation Name"?: string; "Actual Rows": number; "Actual Loops": number; "Rows Removed by Filter"?: number; Plans?: Step[] };
      const rows = (step: Step): number =>
        (step["Relation Name"] ? (step["Actual Rows"] + (step["Rows Removed by Filter"] ?? 0)) * step["Actual Loops"] : 0) +
        (step.Plans ?? []).reduce((sum, next) => sum + rows(next), 0);
      let through = 0;
      const watched = createClient<Database>(stack.url, ANON_KEY, {
        auth: { persistSession: false },
        global: {
          fetch: async (to, how) => {
            const headers = new Headers(how?.headers);
            headers.set("accept", "application/vnd.pgrst.plan+json; options=analyze");
            const [{ Plan }] = (await (await fetch(to, { ...how, headers })).json()) as [{ Plan: Step }];
            through += rows(Plan);
            return fetch(to, how);
          },
        },
      });
      expect((await readShelf(watched, person.id))?.entries).toHaveLength(1);
      return through;
    };
    // the shelf, the piece, and the shelf again for the piece: a few, and as many whoever else has it
    const itsOwn = await goneThrough(alone);
    expect(itsOwn).toBeGreaterThan(1);
    expect(itsOwn).toBeLessThan(10);
    expect(await goneThrough(popular)).toBe(itsOwn);
    // nor however many shelves there are: somewhere past a few hundred it used to be quicker to look at all of them first
    admin(
      stack.database,
      `create temp table more as select gen_random_uuid() id, n from generate_series(1, 2000) n;
       insert into auth.users (id) select id from more;
       insert into profiles (id, handle, display_name) select id, 'crowd_' || n, 'one of a crowd' from more;
       insert into shelves (owner_id, name, slug, audience) select id, 'the canon', 'canon', 'private' from more;
       insert into entries (shelf_id, work_id, address, title, kind, why, weight, position)
         select s.id, w.id, w.canonical_url, 'it', 'film', 'w', 2, n from more join shelves s on s.owner_id = more.id join lateral (select * from works order by id limit 20) w on true;
       analyze;`,
    );
    expect(await goneThrough(alone)).toBe(itsOwn);
    expect(await goneThrough(popular)).toBe(itsOwn);
  });
});

describe("where things stand in the rooms of it", () => {
  const sofa = { x: 100.5, z: -40, rot: 270 };
  const chair = { x: -300, z: 12.3, rot: 15 };
  const floor: Place = { x: 10, y: 290, z: -20.1, rot: 5, mount: "stand" };
  const wall: Place = { x: -1046, y: -40, z: -700.5, rot: 90, mount: "wall" };
  const at = (n: number | string) => `https://example.com/${n}`;
  /** as the page sends it, and as the action reads it */
  const move = (client: Client, who: Person, moved: object, last?: string) => furnish(client, who.id, furnishingSchema.parse({ in: moved, ...(last ? { last } : {}) }));
  const only = (more: object) => ({ furniture: {}, pieces: {}, ...more });
  /** somebody, and what has been asked for as them */
  const counted = (person?: Person) => {
    const asked: string[] = [];
    const client: Client = createClient<Database>(stack.url, ANON_KEY, {
      auth: { persistSession: false },
      global: {
        headers: person ? { Authorization: `Bearer ${sessionFor(person).access_token}` } : {},
        fetch: (to, how) => (asked.push(`${how?.method} ${new URL(String(to)).pathname.split("/").at(-1)}`), fetch(to, how)),
      },
    });
    return { client, asked };
  };

  it("is kept with it, for whoever may see it and for nobody else", async () => {
    const [ivy, passer] = [newPerson(stack.database, "ivy_arranges"), newPerson(stack.database, "ivys_passer")];
    const { id } = await putOn(as(ivy), ivy.id, link("ivy"));
    // a canon nobody has arranged says nothing about it
    expect((await readShelf(as(ivy), ivy.id))?.rooms).toBeUndefined();
    await move(as(ivy), ivy, { library: only({ furniture: { clock: chair } }) }, "library");
    await move(as(ivy), ivy, { den: only({ furniture: { sofa }, pieces: { [id]: floor } }) }, "den");
    const rooms = { door: "den", in: { den: { furniture: { sofa }, pieces: { [at("ivy")]: floor } }, library: { furniture: { clock: chair }, pieces: {} } } };
    expect((await readShelf(as(ivy), ivy.id))?.rooms).toEqual(rooms);

    for (const client of [as(), as(passer)]) {
      expect(await readShelf(client, ivy.id)).toBeNull();
      // nor to somebody who asks for that, and not for the shelf
      expect((await client.from("shelves").select("room").eq("owner_id", ivy.id)).data).toEqual([]);
      expect((await client.from("entries").select("place").eq("id", id)).data).toEqual([]);
      expect((await client.from("shelves").select("id").not("room->den", "is", null)).data).toEqual([]);
    }
    await openTo(as(ivy), ivy.id, true);
    for (const client of [as(), as(passer)]) expect((await readShelf(client, ivy.id))?.rooms).toEqual(rooms);
    // seen is not owned
    await move(as(passer), ivy, { den: only({ furniture: { sofa: null }, pieces: { [id]: null } }) }).catch(() => {});
    expect((await as(passer).from("shelves").update({ room: {} }).eq("owner_id", ivy.id).select("id")).data).toEqual([]);
    expect((await as(passer).from("entries").update({ place: {} }).eq("id", id).select("id")).data).toEqual([]);
    expect((await readShelf(as(), ivy.id))?.rooms).toEqual(rooms);
    await openTo(as(ivy), ivy.id, false);
    expect(await readShelf(as(), ivy.id)).toBeNull();
  });

  it("is asked for along with everything on it and where each of those is, once", async () => {
    const abe = newPerson(stack.database, "abe_asks_once");
    const pasted = newLinkSchema.parse({ url: "https://youtu.be/THjekE5p2aw?si=who-sent-it", title: "second sky", why: "it is", weight: 3 });
    const kept = [await putOn(as(abe), abe.id, pasted), await putOn(as(abe), abe.id, link("abe"))] as const;
    await move(as(abe), abe, { den: only({ furniture: { sofa }, pieces: { [kept[0].id]: wall, [kept[1].id]: floor } }) }, "den");
    await openTo(as(abe), abe.id, true);
    for (const person of [abe, undefined]) {
      const { client, asked } = counted(person);
      // each at the one address there is for it, and stood under that name
      expect(await readShelf(client, abe.id)).toMatchObject({
        entries: kept,
        rooms: { door: "den", in: { den: { furniture: { sofa }, pieces: { "https://www.youtube.com/watch?v=THjekE5p2aw": wall, [at("abe")]: floor } } } },
      });
      expect(asked).toEqual(["GET shelves"]);
    }
  });

  it("two devices at once each move what they moved, and put back nothing the other did", async () => {
    const max = newPerson(stack.database, "max_two_devices");
    const client = as(max);
    const kept = await Promise.all(["m1", "m2", "m3"].map((n) => putOn(client, max.id, link(n))));
    const [one, two, three] = kept.map((k) => k.id) as [string, string, string];
    await Promise.all([
      move(client, max, { den: only({ furniture: { sofa } }) }, "den"),
      move(client, max, { den: only({ furniture: { armchair: chair } }) }, "den"),
      move(client, max, { den: only({ pieces: { [one]: floor } }) }, "den"),
      // the same piece, in another building
      move(client, max, { vault: only({ pieces: { [one]: wall } }) }, "vault"),
      move(client, max, { library: only({ furniture: { clock: chair } }) }, "library"),
      move(client, max, { den: only({ pieces: { [two]: wall, [three]: { ...floor, on: "sofa" } } }) }, "den"),
    ]);
    const rooms = (await readShelf(client, max.id))!.rooms!;
    expect(rooms.in).toEqual({
      den: { furniture: { sofa, armchair: chair }, pieces: { [at("m1")]: floor, [at("m2")]: wall, [at("m3")]: { ...floor, on: "sofa" } } },
      library: { furniture: { clock: chair }, pieces: {} },
      vault: { furniture: {}, pieces: { [at("m1")]: wall } },
    });
    // and what is put back is put back, whatever else has been moved since it was read
    await Promise.all([
      move(client, max, { den: only({ furniture: { sofa: null }, pieces: { [one]: null } }) }, "den"),
      move(client, max, { den: only({ furniture: { armchair: sofa } }) }, "den"),
    ]);
    expect((await readShelf(client, max.id))!.rooms!.in).toMatchObject({ den: { furniture: { armchair: sofa }, pieces: { [at("m2")]: wall } }, vault: { pieces: { [at("m1")]: wall } } });
    expect(Object.keys((await readShelf(client, max.id))!.rooms!.in.den!.furniture)).toEqual(["armchair"]);
  });

  it("what was in a browser from before goes up where nothing is kept, and never over anything that is", async () => {
    const lou = newPerson(stack.database, "lou_before");
    const { id } = await putOn(as(lou), lou.id, link("lou"));
    const before = { furniture: { sofa }, pieces: { [id]: floor }, first: true };
    expect(await move(as(lou), lou, { library: only({ furniture: { clock: chair } }) }, "library")).toEqual([]);
    // and says which of them that was
    expect(await move(as(lou), lou, { den: before, library: { furniture: { clock: null, globe: sofa }, pieces: {}, first: true } })).toEqual(["library"]);
    const rooms = (await readShelf(as(lou), lou.id))?.rooms;
    expect(rooms).toEqual({ door: "library", in: { den: { furniture: { sofa }, pieces: { [at("lou")]: floor } }, library: { furniture: { clock: chair }, pieces: {} } } });
    // asked for again, because nobody heard that it got there, it is not said to be otherwise than it was sent
    expect(await move(as(lou), lou, { den: before })).toEqual([]);
    // it has all been put back since, which is a way of having it too
    await move(as(lou), lou, { den: only({ furniture: { sofa: null }, pieces: { [id]: null } }) }, "den");
    expect(await move(as(lou), lou, { den: before })).toEqual(["den"]);
    expect((await readShelf(as(lou), lou.id))?.rooms?.in.den).toEqual({ furniture: {}, pieces: {} });
  });

  it("what is asked for again does not go over what has been moved from somewhere else since, and that is said", async () => {
    const kit = newPerson(stack.database, "kit_twice");
    const client = as(kit);
    const { id } = await putOn(client, kit.id, link("kit"));
    const there = async () => (await readShelf(client, kit.id))?.rooms?.in.den;
    const first = only({ furniture: { sofa }, pieces: { [id]: floor } });
    await move(client, kit, { den: first }, "den");
    // moved again before there was an answer to that, and nobody heard. it is still from here
    const then = only({ furniture: { sofa: chair }, pieces: { [id]: wall } });
    const again = { ...then, over: only({ furniture: { sofa: null }, pieces: { [id]: null } }), asked: [first, then] };
    expect(await move(client, kit, { den: again }, "den")).toEqual([]);
    expect(await there()).toEqual({ furniture: { sofa: chair }, pieces: { [at("kit")]: wall } });
    // and this is from another device
    await move(client, kit, { den: only({ furniture: { sofa: { ...sofa, x: 7 } }, pieces: { [id]: { ...floor, x: 7 } } }) }, "den");
    expect(await move(client, kit, { den: again }, "den")).toEqual(["den"]);
    expect(await there()).toEqual({ furniture: { sofa: { ...sofa, x: 7 } }, pieces: { [at("kit")]: { ...floor, x: 7 } } });
  });

  it("is not written once for every piece when a whole room is put back", async () => {
    const wes = newPerson(stack.database, "wes_puts_back");
    const kept: { id: string }[] = [];
    for (const n of ["w1", "w2", "w3", "w4", "w5", "w6"]) kept.push(await putOn(as(wes), wes.id, link(n)));
    const places = Object.fromEntries(kept.map(({ id }, i) => [id, { ...floor, x: i * 10 }]));
    await move(as(wes), wes, { den: only({ furniture: { sofa }, pieces: places }) }, "den");
    // one of them has been moved more often than the others, and is still one of them
    await move(as(wes), wes, { den: only({ pieces: { [kept[0]!.id]: wall } }) }, "den");
    const { client, asked } = counted(wes);
    await move(client, wes, { den: only({ furniture: { sofa: null }, pieces: Object.fromEntries(kept.map(({ id }) => [id, null])) }) }, "den");
    expect(asked.sort()).toEqual(["GET shelves", "PATCH entries", "PATCH entries", "PATCH shelves"]);
    expect((await readShelf(as(wes), wes.id))?.rooms?.in.den).toEqual({ furniture: {}, pieces: {} });
  });

  it("goes with a piece that is taken off, and stays with one that is only said better", async () => {
    const una = newPerson(stack.database, "una_takes_off");
    const [one, two] = [await putOn(as(una), una.id, link("u1")), await putOn(as(una), una.id, link("u2"))];
    await move(as(una), una, { den: only({ pieces: { [one.id]: floor, [two.id]: wall } }) }, "den");
    await change(as(una), two.id, { why: "said better" });
    await takeOff(as(una), one.id);
    await putOn(as(una), una.id, link("u1"));
    expect((await readShelf(as(una), una.id))?.rooms?.in.den?.pieces).toEqual({ [at("u2")]: wall });
    // and what is moved after it has gone is moved nowhere, without a fuss
    await move(as(una), una, { den: only({ pieces: { [one.id]: floor } }) }, "den");
    expect((await readShelf(as(una), una.id))?.rooms?.in.den?.pieces).toEqual({ [at("u2")]: wall });
  });

  it("is with it again once it has been put back, at the address its work has and nobody else's piece any different", async () => {
    const [ned, too] = [newPerson(stack.database, "ned_puts_back"), newPerson(stack.database, "ned_has_too")];
    const rows = (who: Person) =>
      admin(
        stack.database,
        `select e.id, e.address, e.address = w.canonical_url, e.work_id, e.place->'den' from entries e
         join works w on w.id = e.work_id join shelves s on s.id = e.shelf_id where s.owner_id = '${who.id}'`,
      ).map(([id, address, its, work, den]) => ({ id, address, its, work, den: den ? (JSON.parse(den) as Place) : null }));
    const theirs = await putOn(as(too), too.id, link("ned"));
    await move(as(too), too, { den: only({ pieces: { [theirs.id]: wall } }) }, "den");
    const first = await putOn(as(ned), ned.id, link("ned?utm_source=friend"));
    await move(as(ned), ned, { den: only({ pieces: { [first.id]: floor } }) }, "den");
    const was = { address: at("ned"), its: "t", work: theirs.work.id, den: floor };
    expect(rows(ned)).toEqual([{ id: first.id, ...was }]);
    await takeOff(as(ned), first.id);
    expect(rows(ned)).toEqual([]);
    // as the page does it: the link is the address it had
    const again = await putOn(as(ned), ned.id, link("ned", { url: first.work.url }));
    await move(as(ned), ned, { den: only({ pieces: { [again.id]: floor } }) });
    expect(rows(ned)).toEqual([{ id: again.id, ...was }]);
    expect(rows(too)).toEqual([{ id: theirs.id, ...was, den: wall }]);
  });

  it("counts what it writes as the database does, and says so when it is more than there is room for", async () => {
    const pat = newPerson(stack.database, "pat_has_everything");
    await putOn(as(pat), pat.id, link("pat"));
    const many = (long: number) => ({ furniture: Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`${"thing-".repeat(9).slice(0, long)}${i}`, { x: -1049.9, z: -1559.9, rot: 359.9 }])), pieces: {} });
    // sixty things in all five of them is more than any room has
    await move(as(pat), pat, Object.fromEntries(BUILDINGS.map((b) => [b, many(3)])), "den");
    const [[bytes, text]] = admin(stack.database, `select octet_length(room::text), room from shelves where owner_id = '${pat.id}'`) as [[string, string]];
    expect(written(JSON.parse(text))).toBe(Number(bytes));
    expect(Number(bytes)).toBeLessThanOrEqual(ROOM_MAX);
    const had = await readShelf(as(pat), pat.id);
    await expect(move(as(pat), pat, Object.fromEntries(BUILDINGS.map((b) => [b, many(40)])), "den")).rejects.toBeInstanceOf(TooMuch);
    expect(await readShelf(as(pat), pat.id)).toEqual(had);
  });

  it("whatever somebody writes in their own row by hand, there is a room, and the next thing they move goes in it", async () => {
    const zed = newPerson(stack.database, "zed_by_hand");
    const { id } = await putOn(as(zed), zed.id, link("zed"));
    for (const [room, place] of [
      [{ den: "words for your screen", last: "den" }, { den: 7 }],
      [{ den: { sofa: { x: 1e9, z: 0, rot: 0 }, "<b>boo</b>": { x: 0, z: 0 } }, attic: { sofa }, last: "attic", times: "never" }, { den: { ...floor, y: -1e9 }, times: "" }],
      [{ den: [], library: null, times: 1.5 }, { den: { ...floor, on: "x".repeat(900) }, times: { of: "day" } }],
      [{ times: -0.0, last: ["den"], den: { constructor: { x: 0, z: 0, rot: 0 } } }, { times: null }],
      // what is kept as it is may not be once it has been read and counted on: a hair over a whole turn, and as many times as there can be
      [{ den: { armchair: { x: 0, z: 0, rot: 360.0000001 } }, times: 1e9 }, { library: { ...floor, rot: -720.0000001 }, times: 1e9 }],
    ] as const) {
      const wrote = await as(zed).from("shelves").update({ room: room as object as Record<string, never> }).eq("owner_id", zed.id).select("id");
      expect(wrote.data).toHaveLength(1);
      expect((await as(zed).from("entries").update({ place: place as object as Record<string, never> }).eq("id", id).select("id")).data).toHaveLength(1);
      const rooms = (await readShelf(as(zed), zed.id))?.rooms;
      expect(JSON.stringify(rooms ?? {})).not.toMatch(/words|boo|attic|xxx|e\+/);
      expect(rooms?.in.den?.pieces ?? {}).toEqual({});
      await move(as(zed), zed, { den: only({ furniture: { sofa }, pieces: { [id]: floor } }) }, "den");
      expect((await readShelf(as(zed), zed.id))?.rooms).toMatchObject({ door: "den", in: { den: { furniture: { sofa }, pieces: { [at("zed")]: floor } } } });
    }
  });

  it("a number that takes two letters to send and a book to write out is not kept anywhere", async () => {
    const yan = newPerson(stack.database, "yan_big_numbers");
    const { id } = await putOn(as(yan), yan.id, link("yan"));
    const send = async (path: string, column: string, value: string) => {
      const answer = await fetch(`${stack.url}/rest/v1/${path}`, { method: "PATCH", body: `{"${column}": ${value}}`, headers: { apikey: ANON_KEY, authorization: `Bearer ${sessionFor(yan).access_token}`, "content-type": "application/json", prefer: "return=representation" } });
      return { status: answer.status, said: (await answer.json()) as unknown };
    };
    for (const [path, column] of [[`shelves?owner_id=eq.${yan.id}`, "room"], [`entries?id=eq.${id}`, "place"], [`profiles?id=eq.${yan.id}`, "theme"]] as const) {
      for (const n of ["1e131071", "-1e131071", "1e-16000"]) expect(await send(path, column, `{"a": [${n}]}`), `${column} ${n}`).toMatchObject({ status: 400, said: { code: "23514" } });
      // positive control: one that is only a number is
      expect(await send(path, column, '{"a": [-1049.9, 0, 0.1]}'), column).toMatchObject({ status: 200, said: [{ [column]: { a: [-1049.9, 0, 0.1] } }] });
      expect(await send(path, column, "[]"), column).toMatchObject({ status: 400, said: { code: "23514" } });
    }
    // it is the number that is refused and not how long it comes to: there is a length here that anything is under
    const fits = (value: string) => rowsAs(stack.database, { user: yan.id }, `select fits('${value}', 1000000)`)[0]![0];
    expect(["1e131071", "-1e131071", "1e-16000", "-1e-16000", "0e-16383"].map((n) => fits(`{"a": [${n}]}`))).toEqual(["f", "f", "f", "f", "f"]);
    expect(fits('{"a": [[-5, 3], [0, 5], [5, -413.7]]}')).toBe("t");
    expect(fits('{"a": [-1049.9, 0, 0.1]}')).toBe("t");
    // a long list of nothing is put down for its size, and not gone through first: that takes longer than anybody has
    const noughts = `set local statement_timeout = '5s'; update shelves set room = jsonb_build_object('a', (select jsonb_agg(0) from generate_series(1, 400000))) where owner_id = '${yan.id}'`;
    expect(inDatabaseAs(stack.database, { user: yan.id }, noughts)).toEqual({ ok: false, error: expect.stringMatching(/shelves_room_check/) });
    // nor is it for whoever asks to say that there is room for it
    const all = `set local statement_timeout = '5s'; select fits((select jsonb_agg(0) from generate_series(1, 400000)), 500000000)`;
    expect(rowsAs(stack.database, { user: yan.id }, all)).toEqual([["f"]]);
    // and nobody who has not signed in may ask
    const asked = await fetch(`${stack.url}/rest/v1/rpc/fits`, { method: "POST", body: '{"value": {}, "most": 9}', headers: { apikey: ANON_KEY, "content-type": "application/json" } });
    expect(await asked.json()).toMatchObject({ code: "42501" });
  });
});
