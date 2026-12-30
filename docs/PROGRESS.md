# PROGRESS

Durable memory between sessions. Read this and `docs/PLAN.md` before starting a
milestone; update it before finishing one.

---

## Where the build is

| Milestone | State |
|---|---|
| **M0 · Foundation** | ✅ done |
| **M1 · Schema & RLS** | 🟡 the six migrations are **approved**, and their row level security is **proved against a real Postgres** (`tests/rls/`, 79 tests, in CI). **Not applied to Supabase yet** — that is `npx supabase db push`, by hand, once a project exists; then generate `database.types.ts` |
| **M2 · Auth & profile** | 🟡 **built**: Google, Apple and email-link sign-in, claiming a handle, the account page, `/[handle]` resolving accounts. **Switched off until the Supabase keys are set** in Vercel and the providers configured (README → Accounts) |
| **M3 · Entries & the text view** | 🟡 **built**: adding, rewriting, reordering, moving, taking off and putting back, open or closed, moving drafts in, titles looked up from the link (and lengths where a page states one, which YouTube's answer does not), link previews. Proved end to end against a real Postgres. **Live when M2 is** — and the plan's own bar, a ten-piece canon in under five minutes with a stopwatch, has not been timed with a person |
| **M3.5 · YouTube** | ✅ id parsing, embeds, thumbnails, and the channel dial in the room |
| **M4 · Availability layer** | 🟡 the shape is built (per-region offers, a credit on every item, no synthesised deep links). **The data in it is a sample written by hand** and says so on every item; the live TMDB fetch and Redis cache are not built — **blocked**: needs `TMDB_API_KEY`. Nothing reads the `availability` table yet, and its policy is written the way that made an open shelf slow, asking every piece that is the same work in turn, so it wants putting right before anything does |
| **M5 · The room** | ✅ shipping — five buildings made of scanned furniture and photographed materials, each with a plan of its own, lit by their own lamps with measured bounced light, reflections and soft shadows; the memory palace over the mantel; the television on a 90s monitor; a path-traced still on request. **A link pasted in the room is a piece in your hands to put where you like, and the furniture can be moved about**: on your own canon it is kept with it and is how a visitor finds the room, and anywhere else it is kept in the browser it was done in. Loaded only when opened. **Not yet seen on a real graphics card** |
| **M6 · Audiences, invites, capsules** | 🟡 the database enforces all four audiences and the capsule's date; the page offers only the second and the last — closed, which is `invited` with nobody invited, or anyone with the link. Inviting by name, households and making a capsule have no interface |
| **M7 · Membership** | ⬜ not started — **blocked**: needs Stripe keys |
| **M8 · Regional archive** | ⬜ not started |
| **M9 · Launch hardening** | ⬜ not started |

## What shipped

**M0.** Next.js 15 App Router, TypeScript strict (plus `noUncheckedIndexedAccess`),
Tailwind v4, zod. Vitest for units, Playwright for e2e, GitHub Actions running
typecheck → lint → test → build → e2e. `.claude/settings.json` carries the
permissions and the typecheck hook from PLAN §5.

**The pages.** A canon is a shelf drawn to scale: a spine as thick as the
piece is long, on a board with a ruler. `/`, `/[handle]` (the wall and the
list), sign-in, account and link previews share that one drawing
(`src/lib/spine.ts`), lettered on the server, in daylight and lamplight. Works
with javascript off. README → Design has the rules.

**The room.** `src/components/room/`, mounted on demand. Everything it is
made of comes from Poly Haven under CC0 by way of `scripts/room-assets.mjs`;
its bounced light is measured by `scripts/room-light.mjs` and committed. README
→ The room says how it is lit and lists the traps.

**Accounts (M2), behind the Supabase keys.** Sign in with Google, Apple or an
email link; claim a handle, checked in the browser, on the server and by the
database; an account page to keep your name, line and region, and sign out;
`/[handle]` resolving an account's canon. Middleware keeps sessions alive and
leaves visitors without one alone. **The schema (M1)** is approved and its row
level security proved against a real Postgres in `tests/rls/`.

**Keeping a canon (M3).** `src/app/[handle]/actions.ts` → `src/lib/shelf.ts`
→ row level security. A canon is made with its first piece. The page shows a
change before it is saved and takes it back if it is not.

**The television.** Every embeddable entry is a channel you can surf from
inside the room (official iframe, muted start, a dial on the bottom board). Room sound is
synthesised, off by default, and ducks under the television.

## What is deliberately *not* built

Everything that needs a credential I do not have. There is no Stripe, and
nobody has asked TMDB anything: where to watch the example canon is a small
table written by hand, each answer says "an example, not looked up", and
JustWatch and TMDB are credited with none of it. Accounts stay switched off — no
sign-in link anywhere — until a real Supabase project's keys are set.

Specifically: no migration is applied to any Supabase project; no account
deletion (it needs the service-role key, which belongs in
`src/lib/supabase/admin.ts` only, and was not needed for anything else); no
payments; no notes on a piece, though the database has room for them.

**The audiences and the capsule are enforced by the database's row level
security, not by the app.** Nothing in `src/lib/` keeps anybody out of
anything, by design.

**The six migrations go together, and with the app as it is now.**
`0002_titles_on_entries.sql` puts what a piece is called, what it is and how
long it takes on `entries`, as each person says it. That leaves an address in
`works`, put there only through `work_for`. `0003_addresses_on_entries.sql` puts
a copy of it on `entries`, held to the work's by a foreign key, and nobody may
read `works` at all.
The second also has the limits only the app used to keep: a web address of
at most 2,048 bytes, a length of at most 20 characters, and the site's own
handles, which are `RESERVED` in `src/lib/account.ts`. **A new one goes in both**,
so it takes a migration; a test fails if they differ. A piece cannot be given
another title once it is on a shelf: there is no form for it yet.

`0004_where_things_stand.sql` puts how an owner has arranged their rooms on
`shelves.room`, and where a piece stands on `entries.place`. Nothing in the
database looks inside either but to see that it is an object and not too big, so
what is read out of them is checked like anything anybody typed (`roomsFrom` in
`src/lib/arrange.ts`). Each has a `times` in it that goes up with every write,
and is only written if that is what it was when it was read: **write them
through `furnish` in `shelf.ts` and nothing else**, or two devices undo each
other.

`0005_nothing_told_by_guesses.sql` has Postgres keep no statistics on any table
that some may read a part of, because its guesses at how many rows there are can
be asked for by anybody. **A new column on `shelves`, `entries`, `notes`,
`invites`, `household_members` or `availability`, or a new table like them,
takes `set statistics 0` in its own migration**; a test fails if it is forgotten.

`0006_one_shelf_at_a_time.sql` has the policies on `entries` ask about the one
shelf a piece is on, where they used to have Postgres look at all of them, and
opens `profiles`, `shelves` and `entries` to the app, because a new Supabase
project does not. **`notes`, `invites`, `household_members` and `availability`
are open to nobody on a project like that, and the policies on `notes` and
`availability` still ask in the slow way**: whatever first reads one of them
brings a `grant` and a policy like those on `entries` in its own migration.
**`fits` is for columns with room for 16,384 bytes at the most**, whatever it is
told: one with room for more takes a function of its own.

## What the next session needs to know

1. **Accounts are built and waiting on the project's owner**, in this order:
   a Supabase project; every migration applied (`npx supabase db push` — in the
   agent's deny list on purpose); the two public keys in Vercel and a redeploy; the
   redirect URLs; then the Google and Apple providers. README → Accounts has
   each step. The Apple client secret expires after at most six months; somebody
   has to renew it.
2. **Then regenerate the types.** `src/lib/database.types.ts` is written by
   hand from the migrations because there was no project to generate it from.
   Replace it with `npx supabase gen types typescript --linked` and fix what
   the compiler finds.
3. **M3 has never met a real Supabase.** It runs in tests against PostgREST
   over a real Postgres, which is what Supabase is made of, but the first real
   sign-in should be followed by adding a piece, reordering and reloading.
4. **The RLS suite runs anywhere with Postgres** and `psql`, which it talks to
   it through — `RLS_DATABASE_URL`, set in the shell and not in `.env.local`,
   points it at a server, and it makes and drops a database of its own there, so
   it never reads or touches existing data. Any change to access control gets a
   negative test there first; check it goes red against a broken policy before
   trusting it green.
5. **M1 is the one that matters.** Nothing in
   `src/lib/schema.ts` is the security boundary — RLS is. The zod schemas exist
   so the API and the UI agree with the DB, not instead of it.
6. **The audience model needs the RLS predicate, not a component.** The four
   audiences are the `audience` column on `shelves`, read by `can_view_shelf`:
   `private` → owner only, `invited` → the invite list, `household` → a shared
   canon's members, `everyone` → anyone. A capsule's date is `opens_at`. (PLAN §7
   was written first and calls them `tier` and `unseal_at`.) The negative test
   that matters is that an invitee gets **zero rows** from a capsule before its
   date, not a blurred teaser. Whoever sealed it can still see it.
7. **The three-place rule is wired.** `WHY_MAX` (200) and `NOTE_MAX` (300)
   live in `src/lib/schema.ts` and are used by the schema and the UI; the
   migrations carry the same numbers as `CHECK` constraints, and the RLS
   suite checks the database refuses 201 and 301. Handles follow the same
   rule: input attributes, `claimHandleSchema`, and the database.
8. **`src/lib/availability.ts` is shaped for the real TMDB response.** M4
   replaces the table written by hand, not the callers. Until then its offers
   carry `EXAMPLE`; from then on they owe `ATTRIBUTION`, the JustWatch / TMDB
   credit, and the unit and e2e suites check that every item carries what it
   owes. The other thing to survive the swap: a click goes to TMDB (a search for
   the title now, its watch page then) or to the piece's own link, as a video on
   YouTube does, and never to a synthesised provider deep link.
9. **The room's model is pure and tested** (`world.ts`) and everything it is
   made of is recorded in two scripts. After moving a lamp, a wall or a large
   piece of furniture, run `node scripts/room-light.mjs <building>` or the
   bounced light will be of the old room. Read README → The room's traps
   before touching a material or a render target: opening time is shaders,
   and one new combination can double it.
10. **The path tracer works round two of its own bugs**, both in
   `three-gpu-pathtracer@0.0.24`: it mis-files materials after any mesh with
   a material array, and it under-sizes its random-number table when the
   bounce counts are lowered. If the dependency is upgraded, those
   workarounds are worth re-checking rather than assuming; and its own
   `dispose()` leaves its scene on the GPU, so `trace.ts` frees that itself.
11. **The layout is tested against canons of every size, not just the seed
   one.** `world.test.ts` generates canons from one piece a tier to forty and
   checks that nothing leaves the room, nothing stands inside anything else
   and every piece is shelved. When profiles come from the database, that is
   the test that says a real person's canon will fit.
12. **Drafts are still there on purpose.** On somebody else's canon, or with
   accounts off, what you add stays in this browser (`canon:drafts:<handle>`)
   and says so. The shelf at the end of the front page is the same thing under
   a name no handle can have (`HERE` in `drafts.ts`). On your own canon it is
   saved. Whatever is on the device, from whosever page, is offered on your
   own page for as long as it is there, and each one is cleared from under the
   handle it was added on only when the shelf has it word for word. Do not let
   a draft look saved.
13. **Commit before you stop.** A whole session's renderer rewrite was once
   lost uncommitted when the cloud container was reclaimed, and had to be
   rebuilt from the transcript. Push at every green point.
14. **What this environment could not verify.** No real Google, Apple or
    email sign-in has been completed: there is no Supabase project, and the
    providers cannot be driven from a test. The room has only ever been drawn
    by a software rasteriser, at seconds a frame: that it looks right was
    checked closely, how fast it is on a graphics card or a phone was not, and
    neither was Safari, Firefox or a screen reader.
15. **Running the owner tests here** needs four things: a Postgres in
    `RLS_DATABASE_URL`, `psql` on the path, the PostgREST binary there too or in
    `POSTGREST` (the version and checksum are in `ci.yml`), and `npm run build`
    first.
    `tests/stack/supabase.ts` wipes its own `canon_e2e` database when it
    starts, so do not start a second one beside a running suite.
