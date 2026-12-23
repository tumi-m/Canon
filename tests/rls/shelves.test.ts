import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { RESERVED } from "@/lib/account";
import { kindSchema } from "@/lib/schema";
import { admin, as, migrations, onDatabase, rowsAs, shim } from "./db";

/**
 * Row level security is the security boundary: these tests are the proof.
 *
 * Negative cases first, everywhere — the thing that matters is who gets zero
 * rows. Each block also has its positive control, so that a policy too strict
 * to let anyone in, or a role with no privileges at all, cannot pass for a
 * correct one.
 */

const url = inject("rlsUrl");

// people
const OWNER = "00000000-0000-4000-8000-00000000000a";
const INVITEE = "00000000-0000-4000-8000-00000000000b";
const STRANGER = "00000000-0000-4000-8000-00000000000c";
const MEMBER = "00000000-0000-4000-8000-00000000000d"; // in the owner's household
const OTHER = "00000000-0000-4000-8000-00000000000e"; // owns another household
const NEIGHBOUR = "00000000-0000-4000-8000-00000000000f"; // in the other household
const NEWCOMER = "00000000-0000-4000-8000-000000000010"; // signed up, no profile yet

const owner = { user: OWNER };
const invitee = { user: INVITEE };
const stranger = { user: STRANGER };
const member = { user: MEMBER };
const neighbour = { user: NEIGHBOUR };
const newcomer = { user: NEWCOMER };

const shelvesSeen = (who: Parameters<typeof rowsAs>[1]) =>
  rowsAs(url, who, "select name from shelves order by name").map(([name]) => name);

const entriesSeen = (who: Parameters<typeof rowsAs>[1]) =>
  rowsAs(url, who, "select distinct s.name from entries e join shelves s on s.id = e.shelf_id order by s.name").map(
    ([name]) => name,
  );

/** The shelves of the fixture whose one piece of their own somebody finds in a table, by its address. */
const foundBy = (who: Parameters<typeof rowsAs>[1], rows: "works" | "availability") => {
  const at = new Map(admin(url, "select id, canonical_url from works").map(([id, address]) => [id, address]));
  const ids = rowsAs(url, who, rows === "works" ? "select id from works" : "select work_id from availability");
  return ids.map(([id]) => at.get(id)!.replace("https://example.com/", "")).sort();
};

const rlsError = /row-level security/;

beforeAll(() => {
  admin(
    url,
    `
    insert into auth.users (id, email) values
      ('${OWNER}', 'owner@example.com'), ('${INVITEE}', 'invitee@example.com'),
      ('${STRANGER}', 'stranger@example.com'), ('${MEMBER}', 'member@example.com'),
      ('${OTHER}', 'other@example.com'), ('${NEIGHBOUR}', 'neighbour@example.com'),
      ('${NEWCOMER}', 'newcomer@example.com');
    insert into profiles (id, handle, display_name) values
      ('${OWNER}', 'owner', 'Owner'), ('${INVITEE}', 'invitee', 'Invitee'),
      ('${STRANGER}', 'stranger', 'Stranger'), ('${MEMBER}', 'member', 'Member'),
      ('${OTHER}', 'other', 'Other'), ('${NEIGHBOUR}', 'neighbour', 'Neighbour');
    insert into works (canonical_url) values
      ('https://example.com/a-film'),
      -- taken off the only shelf it was ever on
      ('https://example.com/on-no-shelf');
    insert into shelves (owner_id, name, slug, audience, opens_at) values
      ('${OWNER}', 'private', 'private', 'private', null),
      ('${OWNER}', 'invited', 'invited', 'invited', null),
      ('${OWNER}', 'household', 'household', 'household', null),
      ('${OWNER}', 'everyone', 'everyone', 'everyone', null),
      ('${OWNER}', 'sealed capsule', 'sealed', 'invited', now() + interval '1 year'),
      ('${OWNER}', 'opened capsule', 'opened', 'invited', now() - interval '1 day'),
      ('${OTHER}', 'their household', 'theirs', 'household', null);
    insert into invites (shelf_id, invitee_email, invitee_id)
      select id, 'invitee@example.com', '${INVITEE}' from shelves
      where name in ('invited', 'sealed capsule', 'opened capsule');
    insert into household_members (household_owner_id, member_id) values
      ('${OWNER}', '${MEMBER}'), ('${OTHER}', '${NEIGHBOUR}');
    insert into entries (shelf_id, work_id, title, kind, why)
      select s.id, w.id, 'a film', 'film', 'because it changed how I see things' from shelves s, works w
      where w.canonical_url = 'https://example.com/a-film';
    -- and on each shelf something that is on no other, which says by its address where it is
    insert into works (canonical_url) select 'https://example.com/only/' || slug from shelves;
    insert into entries (shelf_id, work_id, title, kind, why)
      select s.id, w.id, 'only on ' || s.slug, 'other', 'because' from shelves s
      join works w on w.canonical_url = 'https://example.com/only/' || s.slug;
    insert into availability (work_id, region, payload)
      select id, 'nz', '{}' from works where canonical_url like '%/only/%';
    insert into notes (entry_id, author_id, body)
      select e.id, '${OWNER}', 'a note' from entries e join shelves s on s.id = e.shelf_id
      where s.name in ('private', 'everyone') and e.title = 'a film';
    `,
  );
});

describe("every table", () => {
  it("has row level security switched on — checked in the catalogue, not by reading the migration", () => {
    const off = admin(
      url,
      `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`,
    );
    expect(off).toEqual([]);
    const tables = admin(url, `select count(*) from pg_tables where schemaname = 'public'`);
    expect(tables).toEqual([["8"]]);
  });
});

describe("who sees which shelf", () => {
  it("an anonymous visitor sees only what is open to everyone", () => {
    expect(shelvesSeen("anon")).toEqual(["everyone"]);
  });

  it("a stranger gets zero rows from a private shelf, an invited one, or a household's", () => {
    expect(shelvesSeen(stranger)).toEqual(["everyone"]);
  });

  it("an invitee gets zero rows from a capsule before its date — not a blurred teaser, nothing", () => {
    const seen = shelvesSeen(invitee);
    expect(seen).not.toContain("sealed capsule");
    expect(seen).not.toContain("private");
    expect(seen).not.toContain("household");
    // the positive control: the shelves they were invited to, and the capsule once it opens
    expect(seen).toEqual(["everyone", "invited", "opened capsule"]);
  });

  it("a household member gets zero rows from another household's shelf", () => {
    expect(shelvesSeen(member)).toEqual(["everyone", "household"]);
    expect(shelvesSeen(neighbour)).toEqual(["everyone", "their household"]);
  });

  it("the owner sees every shelf of their own, the sealed capsule included", () => {
    expect(shelvesSeen(owner)).toEqual([
      "everyone",
      "household",
      "invited",
      "opened capsule",
      "private",
      "sealed capsule",
    ]);
  });
});

describe("what is on them", () => {
  it("an anonymous visitor gets zero entries from any shelf not open to everyone", () => {
    expect(entriesSeen("anon")).toEqual(["everyone"]);
  });

  it("a stranger gets zero entries from shelves they were not let into", () => {
    expect(entriesSeen(stranger)).toEqual(["everyone"]);
  });

  it("an invitee gets zero entries from a sealed capsule, and the opened one's are theirs", () => {
    expect(entriesSeen(invitee)).toEqual(["everyone", "invited", "opened capsule"]);
  });

  it("notes follow their shelf", () => {
    const notes = (who: Parameters<typeof rowsAs>[1]) =>
      rowsAs(
        url,
        who,
        `select s.name from notes n join entries e on e.id = n.entry_id join shelves s on s.id = e.shelf_id order by s.name`,
      ).map(([name]) => name);
    expect(notes(stranger)).toEqual(["everyone"]);
    expect(notes(owner)).toEqual(["everyone", "private"]);
  });

  it("who is invited, and who lives in a household, is nobody else's business", () => {
    expect(rowsAs(url, stranger, "select 1 from invites")).toEqual([]);
    expect(rowsAs(url, stranger, "select 1 from household_members")).toEqual([]);
    expect(rowsAs(url, "anon", "select 1 from invites")).toEqual([]);
    // positive controls: your own invitations, your own household, your own guest list
    expect(rowsAs(url, invitee, "select count(*) from invites")).toEqual([["3"]]);
    expect(rowsAs(url, member, "select count(*) from household_members")).toEqual([["1"]]);
    expect(rowsAs(url, owner, "select count(*) from invites")).toEqual([["3"]]);
  });
});

describe("what a piece is and where it can be watched", () => {
  // the shelf it is on decides for every table there is, and not only for the one that says why
  describe.each([
    ["a private shelf", "private"],
    ["a shelf they are not invited to", "invited"],
    ["the shelf of a household they are not in", "household"],
    ["a sealed capsule", "sealed"],
  ])("on %s", (_, slug) => {
    const work = () => admin(url, `select id from works where canonical_url = 'https://example.com/only/${slug}'`)[0]![0];

    it.each([["signed out", "anon"], ["signed in as somebody else", stranger]] as const)("is zero rows to somebody %s", (_, who) => {
      expect(rowsAs(url, who, `select * from works where id = '${work()}'`)).toEqual([]);
      expect(rowsAs(url, who, `select * from works where canonical_url like '%/only/${slug}'`)).toEqual([]);
      expect(rowsAs(url, who, `select * from availability where work_id = '${work()}'`)).toEqual([]);
      expect(rowsAs(url, who, `select * from entries where work_id = '${work()}'`)).toEqual([]);
      // positive control: whoever put it there gets it, from all three
      for (const rows of ["works where id", "availability where work_id", "entries where work_id"])
        expect(rowsAs(url, owner, `select 1 from ${rows} = '${work()}'`), rows).toHaveLength(1);
    });
  });

  it("on a shelf open to everyone, is there for everyone", () => {
    for (const who of ["anon", stranger] as const) {
      expect(foundBy(who, "works")).toEqual(["a-film", "only/everyone"]);
      expect(foundBy(who, "availability")).toEqual(["only/everyone"]);
    }
  });

  it("is there for who is let in, and no more of it than they are let in to", () => {
    // the capsule is addressed to them, and is not theirs until its date
    expect(foundBy(invitee, "works")).toEqual(["a-film", "only/everyone", "only/invited", "only/opened"]);
    expect(foundBy(invitee, "availability")).toEqual(["only/everyone", "only/invited", "only/opened"]);
    expect(foundBy(member, "works")).toEqual(["a-film", "only/everyone", "only/household"]);
    expect(foundBy(neighbour, "works")).toEqual(["a-film", "only/everyone", "only/theirs"]);
    // and what is on no shelf at all is nobody's, the owner of all of these included
    expect(foundBy(owner, "works")).toEqual(
      ["a-film", ...["everyone", "household", "invited", "opened", "private", "sealed"].map((slug) => `only/${slug}`)],
    );
  });
});

describe("writes", () => {
  it("nobody can put something on somebody else's shelf", () => {
    const result = as(
      url,
      stranger,
      `insert into entries (shelf_id, work_id, title, kind, why)
       select s.id, w.id, 'mine now', 'other', 'mine now' from shelves s, works w where s.name = 'everyone'`,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(rlsError);
  });

  it("a shelf you can see is not a shelf you can change", () => {
    expect(rowsAs(url, stranger, "update shelves set name = 'mine' where name = 'everyone' returning id")).toEqual([]);
    expect(rowsAs(url, stranger, "delete from entries returning id")).toEqual([]);
    // positive control: the owner can
    expect(rowsAs(url, owner, "update shelves set name = 'renamed' where name = 'everyone' returning name")).toEqual([
      ["renamed"],
    ]);
  });

  it("nobody can make or change a profile that is not theirs", () => {
    const forged = as(url, stranger, `insert into profiles (id, handle, display_name) values ('${NEWCOMER}', 'forged', 'Forged')`);
    expect(forged.ok).toBe(false);
    if (!forged.ok) expect(forged.error).toMatch(rlsError);
    expect(rowsAs(url, stranger, `update profiles set display_name = 'mine' where id = '${OWNER}' returning id`)).toEqual([]);
    expect(as(url, "anon", `insert into profiles (id, handle, display_name) values ('${NEWCOMER}', 'anon', 'Anon')`).ok).toBe(
      false,
    );
  });

  it("a newcomer can claim a handle for themselves, and only themselves", () => {
    expect(
      rowsAs(url, newcomer, `insert into profiles (id, handle, display_name) values ('${NEWCOMER}', 'newcomer', 'New') returning handle`),
    ).toEqual([["newcomer"]]);
    expect(rowsAs(url, owner, `update profiles set bio = 'hello' where id = '${OWNER}' returning bio`)).toEqual([["hello"]]);
  });

  it("a profile is readable by anyone holding the link — a handle has to resolve", () => {
    expect(rowsAs(url, "anon", "select handle from profiles where handle = 'owner'")).toEqual([["owner"]]);
  });

  it("nobody writes in the catalogue, or in where things can be watched, by hand", () => {
    const work = admin(url, "select id from works where canonical_url like '%/only/everyone'")[0]![0];
    for (const who of ["anon", stranger, owner] as const) {
      for (const insert of [
        "works (canonical_url) values ('https://example.com/x')",
        `availability (work_id, region, payload) values ('${work}', 'gb', '{}')`,
      ]) {
        const result = as(url, who, `insert into ${insert}`);
        expect(result.ok, insert).toBe(false);
        if (!result.ok) expect(result.error).toMatch(rlsError);
      }
      // seen is not owned: this one is on an open shelf, and one of these three put it there
      expect(rowsAs(url, who, `update works set canonical_url = 'https://example.com/elsewhere' where id = '${work}' returning id`)).toEqual([]);
      expect(rowsAs(url, who, `delete from works where id = '${work}' returning id`)).toEqual([]);
    }
  });

  it("an address goes in through work_for, and is one work whoever asks", () => {
    const refused = as(url, "anon", "select work_for('https://example.com/x')");
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error).toMatch(/permission denied for function/);

    // made the first time and found the second
    const [[first], [second]] = rowsAs(url, stranger, "select work_for('https://example.com/x');\nselect work_for('https://example.com/x')") as [[string], [string]];
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(second).toBe(first);
    // one somebody keeps in private is found the same way, and nothing about it says that they do
    const theirs = admin(url, "select id from works where canonical_url like '%/only/private'")[0]![0];
    expect(rowsAs(url, stranger, "select work_for('https://example.com/only/private')")).toEqual([[theirs]]);
    expect(rowsAs(url, stranger, `select work_for('https://example.com/only/private');\nselect * from works where id = '${theirs}'`)).toEqual([[theirs]]);
  });
});

describe("the database's own limits", () => {
  // the third place the caps are enforced, and the only one that cannot be skipped
  const attempt = (sql: string) => as(url, owner, sql);

  it("a handle is 3–20 of a–z, 0–9 and _, and unique whatever its case", () => {
    const claim = (handle: string) =>
      as(url, newcomer, `insert into profiles (id, handle, display_name) values ('${NEWCOMER}', '${handle}', 'N')`);
    expect(claim("ab").ok).toBe(false);
    expect(claim("tu mi").ok).toBe(false);
    expect(claim("a".repeat(21)).ok).toBe(false);
    const taken = claim("OWNER");
    expect(taken.ok).toBe(false);
    if (!taken.ok) expect(taken.error).toMatch(/duplicate key/);
    expect(claim("fresh_1").ok).toBe(true);
  });

  it("a handle that is the site's own is nobody's, whatever its case", () => {
    const claim = (handle: string) => as(url, owner, `update profiles set handle = '${handle}' where id = '${OWNER}'`);
    // the shorter ones are refused for being short
    for (const handle of [...RESERVED].filter((handle) => handle.length >= 3)) {
      const refused = claim(handle);
      expect(refused.ok, handle).toBe(false);
      if (!refused.ok) expect(refused.error, handle).toMatch(/profiles_handle_not_ours/);
    }
    expect(claim("SUPPORT").ok).toBe(false);
    expect(claim("supporter").ok).toBe(true);
  });

  it("an address is one on the web, and at most the 2,048 bytes an index can hold", () => {
    const add = (address: string) => attempt(`select work_for(${address})`);
    for (const address of ["'javascript:alert(1)'", "'ftp://example.com/x'", "'example.com/x'", "''", "E'x\\nhttps://example.com/x'"])
      expect(add(address).ok, address).toBe(false);
    expect(add("'https://example.com/' || repeat('a', 2029)").ok).toBe(false);
    expect(add("'https://example.com/' || repeat('a', 2028)").ok).toBe(true);
    // each of these is three
    expect(add("'https://example.com/' || repeat('长', 1000)").ok).toBe(false);
  });

  it("a title is 1 to 200 characters, a length at most 20, and a kind one there is a word for", () => {
    const say = (column: string, value: string) => attempt(`update entries set ${column} = ${value}`);
    expect(say("title", "''").ok).toBe(false);
    expect(say("title", "null").ok).toBe(false);
    expect(say("title", "repeat('长', 201)").ok).toBe(false);
    expect(say("title", "repeat('长', 200)").ok).toBe(true);
    expect(say("runtime", "repeat('9', 21)").ok).toBe(false);
    expect(say("runtime", "repeat('9', 20)").ok).toBe(true);
    expect(say("runtime", "null").ok).toBe(true);
    expect(say("kind", "'anything'").ok).toBe(false);
    for (const kind of kindSchema.options) expect(say("kind", `'${kind}'`).ok, kind).toBe(true);
  });

  it("a why is at most 200 characters, and a note at most 300", () => {
    const why = (n: number) =>
      attempt(`update entries set why = '${"w".repeat(n)}' where shelf_id = (select id from shelves where name = 'private')`);
    expect(why(201).ok).toBe(false);
    expect(why(200).ok).toBe(true);
    const note = (n: number) => attempt(`update notes set body = '${"n".repeat(n)}'`);
    expect(note(301).ok).toBe(false);
    expect(note(300).ok).toBe(true);
  });
});

describe("what people kept before what it is called was theirs to say", () => {
  // a database that has only had the first migration, with things in it, and then has the second
  const server = process.env.RLS_DATABASE_URL!;
  const name = `canon_rls_before_${process.pid}_${Date.now()}`;
  const before = onDatabase(server, name);

  beforeAll(() => {
    const [first, second] = migrations() as [string, string];
    admin(server, `create database ${name}`);
    admin(before, shim());
    admin(before, first);
    admin(
      before,
      `
      insert into auth.users (id) values ('${OWNER}'), ('${STRANGER}');
      insert into profiles (id, handle, display_name) values ('${OWNER}', 'owner', 'Owner'), ('${STRANGER}', 'stranger', 'Stranger');
      insert into works (kind, title, canonical_url, runtime) values
        ('film', 'a film', 'https://example.com/film', '1hr 47m'),
        ('music', 'a song', 'https://example.com/song', null),
        ('tv', '${"長".repeat(200)}', 'https://example.com/series', 'about eighty hours, all in'),
        ('other', 'left behind', 'https://example.com/on-no-shelf', '3m');
      insert into shelves (owner_id, name, slug, audience) values
        ('${OWNER}', 'the canon', 'canon', 'everyone'), ('${STRANGER}', 'the canon', 'canon', 'private');
      -- the film is on both of them
      insert into entries (shelf_id, work_id, why, weight, highlighted, position)
        select s.id, w.id, 'because ' || w.kind, 3, true, 1024 from shelves s, works w
        where (s.owner_id = '${OWNER}' and w.kind in ('film', 'tv')) or (s.owner_id = '${STRANGER}' and w.kind in ('film', 'music'));
      `,
    );
    admin(before, second);
  });
  afterAll(() => {
    admin(server, `drop database if exists ${name} with (force)`);
  });

  const keptBy = (id: string) =>
    admin(
      before,
      `select e.title, e.kind, coalesce(e.runtime, 'not said'), e.why, e.weight, e.highlighted, e.position, w.canonical_url
       from entries e join works w on w.id = e.work_id join shelves s on s.id = e.shelf_id where s.owner_id = '${id}' order by e.kind`,
    );

  it("is called what it was called, on every shelf it was on, and nothing else about it has changed", () => {
    const film = ["a film", "film", "1hr 47m", "because film", "3", "t", "1024", "https://example.com/film"];
    expect(keptBy(OWNER)).toEqual([
      film,
      // a length longer than one may be is not cut into another length. it is one nobody has said
      ["長".repeat(200), "tv", "not said", "because tv", "3", "t", "1024", "https://example.com/series"],
    ]);
    expect(keptBy(STRANGER)).toEqual([film, ["a song", "music", "not said", "because music", "3", "t", "1024", "https://example.com/song"]]);
    // one work still, whoever keeps it
    expect(admin(before, "select count(*), count(distinct work_id) from entries")).toEqual([["4", "3"]]);
  });

  it("is seen by who can see the shelf, as anything put on since is", () => {
    const seen = (who: Parameters<typeof rowsAs>[1]) =>
      rowsAs(before, who, "select canonical_url from works order by 1").map(([address]) => address!.replace("https://example.com/", ""));
    expect(seen("anon")).toEqual(["film", "series"]);
    expect(seen(owner)).toEqual(["film", "series"]);
    expect(seen(stranger)).toEqual(["film", "series", "song"]);
  });
});
