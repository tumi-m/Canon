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
const foundBy = (who: Parameters<typeof rowsAs>[1], rows: "entries" | "availability") => {
  const at = new Map(admin(url, "select id, canonical_url from works").map(([id, address]) => [id, address]));
  const found =
    rows === "entries"
      ? rowsAs(url, who, "select distinct address from entries").map(([address]) => address)
      : rowsAs(url, who, "select work_id from availability").map(([id]) => at.get(id));
  return found.map((address) => address!.replace("https://example.com/", "")).sort();
};

const rlsError = /row-level security/;
const notTheirs = { ok: false, error: expect.stringMatching(/permission denied for table works/) };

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
    insert into entries (shelf_id, work_id, address, title, kind, why)
      select s.id, w.id, w.canonical_url, 'a film', 'film', 'because it changed how I see things' from shelves s, works w
      where w.canonical_url = 'https://example.com/a-film';
    -- and on each shelf something that is on no other, which says by its address where it is
    insert into works (canonical_url) select 'https://example.com/only/' || slug from shelves;
    insert into entries (shelf_id, work_id, address, title, kind, why)
      select s.id, w.id, w.canonical_url, 'only on ' || s.slug, 'other', 'because' from shelves s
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
      expect(rowsAs(url, who, `select * from availability where work_id = '${work()}'`)).toEqual([]);
      expect(rowsAs(url, who, `select * from entries where work_id = '${work()}'`)).toEqual([]);
      expect(rowsAs(url, who, `select * from entries where address like '%/only/${slug}'`)).toEqual([]);
      // positive control: whoever put it there gets it, from both
      for (const rows of ["availability where work_id", "entries where work_id"])
        expect(rowsAs(url, owner, `select 1 from ${rows} = '${work()}'`), rows).toHaveLength(1);
    });
  });

  it("on a shelf open to everyone, is there for everyone", () => {
    for (const who of ["anon", stranger] as const) {
      expect(foundBy(who, "entries")).toEqual(["a-film", "only/everyone"]);
      expect(foundBy(who, "availability")).toEqual(["only/everyone"]);
    }
  });

  it("is there for who is let in, and no more of it than they are let in to", () => {
    // the capsule is addressed to them, and is not theirs until its date
    expect(foundBy(invitee, "entries")).toEqual(["a-film", "only/everyone", "only/invited", "only/opened"]);
    expect(foundBy(invitee, "availability")).toEqual(["only/everyone", "only/invited", "only/opened"]);
    expect(foundBy(member, "entries")).toEqual(["a-film", "only/everyone", "only/household"]);
    expect(foundBy(neighbour, "entries")).toEqual(["a-film", "only/everyone", "only/theirs"]);
    // and what is on no shelf at all is nobody's, the owner of all of these included
    expect(foundBy(owner, "entries")).toEqual(
      ["a-film", ...["everyone", "household", "invited", "opened", "private", "sealed"].map((slug) => `only/${slug}`)],
    );
  });

  it("is not told by the list of works, which nobody may read any of, whoever they are and whatever is theirs", () => {
    for (const who of ["anon", stranger, invitee, owner] as const) {
      // the last two are what postgres notes beside each row, and say which came first
      for (const what of ["*", "1", "count(*)", "id", "canonical_url", "external_ids", "xmin", "ctid"])
        expect(as(url, who, `select ${what} from works`), what).toEqual(notTheirs);
      expect(as(url, who, "select w.canonical_url from entries e join works w on w.id = e.work_id")).toEqual(notTheirs);
      expect(as(url, who, "select 1 from entries e where exists (select 1 from works w where w.id = e.work_id)")).toEqual(notTheirs);
    }
    // positive control: there is something in it
    expect(admin(url, "select count(*) from works")).toEqual([["9"]]);
  });
});

describe("writes", () => {
  it("nobody can put something on somebody else's shelf", () => {
    const result = as(
      url,
      stranger,
      `insert into entries (shelf_id, work_id, address, title, kind, why)
       select s.id, work_for('https://example.com/mine'), 'https://example.com/mine', 'mine now', 'other', 'mine now' from shelves s where s.name = 'everyone'`,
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
      const result = as(url, who, `insert into availability (work_id, region, payload) values ('${work}', 'gb', '{}')`);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toMatch(rlsError);
      // seen is not owned: this one is on an open shelf, and one of these three put it there
      for (const write of [
        "insert into works (canonical_url) values ('https://example.com/x')",
        `update works set canonical_url = 'https://example.com/elsewhere' where id = '${work}'`,
        `delete from works where id = '${work}'`,
        "truncate works cascade",
      ])
        expect(as(url, who, write), write).toEqual(notTheirs);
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
    expect(as(url, stranger, `select work_for('https://example.com/only/private');\nselect * from works where id = '${theirs}'`)).toEqual(notTheirs);
  });

  it("a piece is where its work is, when it is put on and ever after", () => {
    const put = (work: string, address: string) =>
      as(
        url,
        owner,
        `insert into entries (shelf_id, work_id, address, title, kind, why)
         select id, ${work}, ${address}, 'a piece', 'other', 'because' from shelves where name = 'private' returning address`,
      );
    const notWhereItIs = { ok: false, error: expect.stringMatching(/entries_address_is_its_works/) };
    const [here, there] = ["'https://example.com/here'", "'https://example.com/there'"];
    // there is a work at the other address too, and it is still not this one's
    expect(rowsAs(url, owner, `select 1 from entries where address = 'https://example.com/a-film' limit 1`)).toHaveLength(1);
    for (const address of [there, "'https://example.com/a-film'", "'https://example.com/here/'", "'https://EXAMPLE.com/here'", "''"])
      expect(put(`work_for(${here})`, address), address).toEqual(notWhereItIs);
    expect(put(`work_for(${here})`, "null")).toMatchObject({ ok: false, error: expect.stringMatching(/null value in column "address"/) });

    const move = (to: string) => as(url, owner, `update entries set ${to} where title = 'only on private' returning address`);
    expect(move("address = 'https://example.com/a-film'")).toEqual(notWhereItIs);
    expect(move(`work_id = work_for(${there})`)).toEqual(notWhereItIs);
    // positive control: with the one its work has, both go through
    expect(put(`work_for(${here})`, here)).toEqual({ ok: true, rows: [["https://example.com/here"]] });
    expect(move(`work_id = work_for(${there}), address = ${there}`)).toEqual({ ok: true, rows: [["https://example.com/there"]] });
  });
});

describe("where things stand in it", () => {
  /* What is moved in a room is kept on the shelf, and where a piece has been put on the piece: so each of these says which
     shelf it is of, and whoever finds one has found something about that shelf. */
  beforeAll(() => {
    admin(
      url,
      `update shelves set room = jsonb_build_object('den', jsonb_build_object(slug, '{"x": 1, "z": 2, "rot": 3}'::jsonb));
       update entries e set place = jsonb_build_object('den', jsonb_build_object('on', s.slug)) from shelves s where s.id = e.shelf_id;`,
    );
  });
  const rooms = (who: Parameters<typeof rowsAs>[1]) => rowsAs(url, who, "select jsonb_object_keys(room->'den') from shelves order by 1").map(([of]) => of);
  const places = (who: Parameters<typeof rowsAs>[1]) => rowsAs(url, who, "select distinct place->'den'->>'on' from entries order by 1").map(([of]) => of);

  it.each([["signed out", "anon"], ["signed in as somebody else", stranger], ["with a household of their own", { user: OTHER }]] as const)(
    "somebody %s, who is on no list, gets no room and no place from a closed shelf",
    (_, who) => {
      const theirs = who === "anon" || who === stranger ? [] : ["theirs"];
      expect(rooms(who)).toEqual(["everyone", ...theirs]);
      expect(places(who)).toEqual(["everyone", ...theirs]);
      // nor by asking for one by what is in it, or whether there is such a thing
      for (const slug of ["private", "invited", "household", "sealed", "opened"]) {
        expect(rowsAs(url, who, `select 1 from shelves where room->'den' ? '${slug}'`), slug).toEqual([]);
        expect(rowsAs(url, who, `select 1 from entries where place @> '{"den": {"on": "${slug}"}}'`), slug).toEqual([]);
      }
    },
  );

  it("an invitee gets the ones they were invited to, and nothing of a capsule before its date", () => {
    expect(rooms(invitee)).toEqual(["everyone", "invited", "opened"]);
    expect(places(invitee)).toEqual(["everyone", "invited", "opened"]);
  });

  it("a household has its own, and not another's", () => {
    expect(rooms(member)).toEqual(["everyone", "household"]);
    expect(places(member)).toEqual(["everyone", "household"]);
    expect(rooms(neighbour)).toEqual(["everyone", "theirs"]);
    expect(places(neighbour)).toEqual(["everyone", "theirs"]);
  });

  it("whose it is gets all of it", () => {
    const all = ["everyone", "household", "invited", "opened", "private", "sealed"];
    expect(rooms(owner)).toEqual(all);
    expect(places(owner)).toEqual(all);
  });

  it("nobody moves anything in a room that is not theirs, however much of it they may see", () => {
    for (const who of ["anon", stranger, invitee, member, neighbour] as const) {
      const theirs = (table: string) => `update ${table} set ${table === "shelves" ? "room" : "place"} = '{"den": {}}'`;
      expect(rowsAs(url, who, `${theirs("shelves")} returning id`)).toEqual([]);
      expect(rowsAs(url, who, `${theirs("entries")} returning id`)).toEqual([]);
    }
    // positive control: whose it is does, in all six
    expect(rowsAs(url, owner, "update shelves set room = '{}' returning slug")).toHaveLength(6);
    expect(rowsAs(url, owner, "update entries set place = '{}' returning id")).toHaveLength(12);
  });

  it.each([
    ["a room", "shelves", "room", 16384],
    ["a place", "entries", "place", 2048],
  ] as const)("%s is an object, and no longer than it may be as it is written out", (_, table, column, most) => {
    const write = (value: string) => as(url, owner, `update ${table} set ${column} = ${value}`);
    for (const value of ["'[]'", "'\"den\"'", "'7'", "'null'", "null"]) {
      const refused = write(value);
      expect(refused.ok, value).toBe(false);
      if (!refused.ok) expect(refused.error, value).toMatch(new RegExp(value === "null" ? "not-null" : `${table}_${column}_check`));
    }
    // {"a": ""} is nine of them, and they are bytes: a letter that takes three is three
    const long = (letters: string) => write(`jsonb_build_object('a', ${letters})`);
    expect(long(`repeat('a', ${most - 9})`).ok).toBe(true);
    expect(long(`repeat('a', ${most - 8})`).ok).toBe(false);
    expect(long(`repeat('長', ${Math.floor((most - 9) / 3)})`).ok).toBe(true);
    expect(long(`repeat('長', ${Math.floor((most - 9) / 3) + 1})`).ok).toBe(false);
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

describe("what people kept before what it is called, and where it is, was on the piece itself", () => {
  // a database that has had one migration, with things in it, and then the second, with more, and the third, with more again, and then the rest
  const server = process.env.RLS_DATABASE_URL!;
  const name = `canon_rls_before_${process.pid}_${Date.now()}`;
  const before = onDatabase(server, name);

  beforeAll(() => {
    const [first, second, third, ...since] = migrations() as [string, string, string, ...string[]];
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
    admin(
      before,
      `
      -- both of them again, under names of their own, and one that only one of them has
      insert into entries (shelf_id, work_id, title, kind, why, position)
        select s.id, work_for('https://example.com/essay'), 'an essay, to ' || p.handle, 'article', 'because article', 2048
        from shelves s join profiles p on p.id = s.owner_id;
      insert into entries (shelf_id, work_id, title, kind, why, position)
        select id, work_for('https://example.com/' || repeat('é', 1014)), 'a long way off', 'youtube', 'because youtube', 3072
        from shelves where owner_id = '${STRANGER}';
      `,
    );
    admin(before, third);
    admin(
      before,
      `
      -- and one that had to say where it is itself, before it could say where it stands
      insert into entries (shelf_id, work_id, address, title, kind, why, position)
        select id, work_for('https://example.com/set'), 'https://example.com/set', 'a set', 'youtube', 'because youtube', 4096
        from shelves where owner_id = '${OWNER}';
      `,
    );
    for (const sql of since) admin(before, sql);
  });
  afterAll(() => {
    admin(server, `drop database if exists ${name} with (force)`);
  });

  const keptBy = (id: string) =>
    admin(
      before,
      `select e.title, e.kind, coalesce(e.runtime, 'not said'), e.why, e.weight, e.highlighted, e.position, e.address
       from entries e join shelves s on s.id = e.shelf_id where s.owner_id = '${id}' order by e.kind`,
    );

  it("is called what it was called, on every shelf it was on, and nothing else about it has changed", () => {
    const film = ["a film", "film", "1hr 47m", "because film", "3", "t", "1024", "https://example.com/film"];
    const essay = (to: string) => [`an essay, to ${to}`, "article", "not said", "because article", "2", "f", "2048", "https://example.com/essay"];
    expect(keptBy(OWNER)).toEqual([
      essay("owner"),
      film,
      // a length longer than one may be is not cut into another length. it is one nobody has said
      ["長".repeat(200), "tv", "not said", "because tv", "3", "t", "1024", "https://example.com/series"],
      ["a set", "youtube", "not said", "because youtube", "2", "f", "4096", "https://example.com/set"],
    ]);
    expect(keptBy(STRANGER)).toEqual([
      essay("stranger"),
      film,
      ["a song", "music", "not said", "because music", "3", "t", "1024", "https://example.com/song"],
      // the longest one may be, in letters of two bytes
      ["a long way off", "youtube", "not said", "because youtube", "2", "f", "3072", `https://example.com/${"é".repeat(1014)}`],
    ]);
    // one work still, whoever keeps it, and every piece where its work is
    expect(admin(before, "select count(*), count(distinct work_id) from entries")).toEqual([["8", "6"]]);
    expect(admin(before, "select 1 from entries e join works w on w.id = e.work_id where e.address <> w.canonical_url")).toEqual([]);
    // and nobody had moved any of it anywhere
    expect(admin(before, "select distinct room, place from shelves s join entries e on e.shelf_id = s.id")).toEqual([["{}", "{}"]]);
  });

  it("is seen by who can see the shelf, as anything put on since is", () => {
    const seen = (who: Parameters<typeof rowsAs>[1]) =>
      rowsAs(before, who, "select distinct address from entries").map(([address]) => address!.replace("https://example.com/", "")).sort();
    expect(seen("anon")).toEqual(["essay", "film", "series", "set"]);
    expect(seen(owner)).toEqual(["essay", "film", "series", "set"]);
    expect(seen(stranger)).toEqual(["essay", "film", "series", "set", "song", "é".repeat(1014)]);
    expect(as(before, stranger, "select canonical_url from works")).toEqual(notTheirs);
  });
});

describe("a room from before there was anywhere to keep where things stand in it", () => {
  const server = process.env.RLS_DATABASE_URL!;
  const name = `canon_rls_bare_${process.pid}_${Date.now()}`;
  const bare = onDatabase(server, name);

  // the first two, somebody with a shelf, and then everything since, in order
  beforeAll(() => {
    const [first, second, ...since] = migrations() as [string, string, ...string[]];
    expect(since.filter((sql) => /add column room/.test(sql))).toHaveLength(1);
    admin(server, `create database ${name}`);
    for (const sql of [shim(), first, second]) admin(bare, sql);
    admin(
      bare,
      `
      insert into auth.users (id) values ('${OWNER}');
      insert into profiles (id, handle, display_name) values ('${OWNER}', 'owner', 'Owner');
      insert into works (canonical_url) values ('https://example.com/film'), ('https://example.com/song');
      insert into shelves (owner_id, name, slug, audience) values ('${OWNER}', 'the canon', 'canon', 'everyone');
      insert into entries (shelf_id, work_id, title, kind, why) select s.id, w.id, 'a thing', 'other', 'because' from shelves s, works w;
      `,
    );
    for (const sql of since) admin(bare, sql);
  });
  afterAll(() => {
    admin(server, `drop database if exists ${name} with (force)`);
  });

  it("comes through with nothing moved in it, and so does everything on it", () => {
    for (const who of ["anon", owner] as const) {
      expect(rowsAs(bare, who, "select room from shelves")).toEqual([["{}"]]);
      expect(rowsAs(bare, who, "select title, place from entries")).toEqual([["a thing", "{}"], ["a thing", "{}"]]);
    }
  });
});

describe("a project where a table is nobody's until a migration says so", () => {
  const server = process.env.RLS_DATABASE_URL!;
  const name = `canon_closed_${process.pid}_${Date.now()}`;
  const closed = onDatabase(server, name);

  beforeAll(() => {
    admin(server, `create database ${name}`);
    for (const sql of [shim(false), ...migrations()]) admin(closed, sql);
    admin(closed, `insert into auth.users (id) values ('${OWNER}'), ('${STRANGER}')`);
  });
  afterAll(() => {
    admin(server, `drop database if exists ${name} with (force)`);
  });

  it("opens what the app asks for, and not a thing besides", () => {
    const may = `select r, c.relname, string_agg(p, ' ' order by p)
      from unnest(array['anon', 'authenticated']) r, pg_class c, unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) p
      where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'p', 'f') and has_table_privilege(r, c.oid, p) group by 1, 2 order by 1, 2`;
    expect(admin(closed, may)).toEqual([
      ["anon", "entries", "select"],
      ["anon", "profiles", "select"],
      ["anon", "shelves", "select"],
      ["authenticated", "entries", "delete insert select update"],
      ["authenticated", "profiles", "insert select update"],
      ["authenticated", "shelves", "insert select update"],
    ]);
    // by name: postgres lets anybody run a function, and supabase may stop doing that too
    const run = `select proname, grantee::regrole from pg_proc, aclexplode(proacl)
      where pronamespace = 'public'::regnamespace and grantee in ('anon'::regrole, 'authenticated'::regrole) order by 1, 2`;
    expect(admin(closed, run)).toEqual([["can_view_shelf", "anon"], ["can_view_shelf", "authenticated"], ["fits", "authenticated"], ["work_for", "authenticated"]]);
  });

  it("is enough to begin a canon, keep it, open it, and for anybody to come and see", () => {
    const begin = `insert into profiles (id, handle, display_name, theme) values ('${OWNER}', 'owner', 'Owner', '{"paper": 1}');
      insert into shelves (owner_id, name, slug, audience, room) values ('${OWNER}', 'the canon', 'canon', 'private', '{"times": 1}');
      insert into entries (shelf_id, work_id, address, title, kind, why, place) select id, work_for('https://example.com/film'), 'https://example.com/film', 'a film', 'film', 'because', '{"times": 1}' from shelves`;
    expect(rowsAs(closed, owner, `${begin}; update entries set why = 'just because' returning title, address; delete from entries returning why`)).toEqual([
      ["a film", "https://example.com/film"],
      ["just because"],
    ]);
    // for keeps this time, and closed: there for whoever it belongs to and nobody else
    admin(closed, `begin; set local role authenticated; set local request.jwt.claim.sub = '${OWNER}'; ${begin}; commit`);
    const kept = "select s.name, e.title from shelves s join entries e on e.shelf_id = s.id";
    for (const who of ["anon", stranger] as const) expect(rowsAs(closed, who, kept)).toEqual([]);
    expect(rowsAs(closed, owner, kept)).toEqual([["the canon", "a film"]]);
    admin(closed, `begin; set local role authenticated; set local request.jwt.claim.sub = '${OWNER}'; update shelves set audience = 'everyone'; commit`);
    for (const who of ["anon", stranger] as const) expect(rowsAs(closed, who, kept)).toEqual([["the canon", "a film"]]);
  });
});
