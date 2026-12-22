# PROGRESS

Durable memory between sessions. Read this and `docs/PLAN.md` before starting a
milestone; update it before finishing one.

---

## Where the build is

| Milestone | State |
|---|---|
| **M0 · Foundation** | ✅ done |
| **M1 · Schema & RLS** | 🟡 the migration is **approved**, and its row level security is **proved against a real Postgres** (`tests/rls/`, 28 tests, in CI). **Not applied to Supabase yet** — that is `npx supabase db push`, by hand, once a project exists; then generate `database.types.ts` |
| **M2 · Auth & profile** | 🟡 **built**: Google, Apple and email-link sign-in, claiming a handle, the account page, `/[handle]` resolving accounts. **Switched off until the Supabase keys are set** in Vercel and the providers configured (README → Accounts) |
| **M3 · Entries & the text view** | 🟡 **built**: adding, rewriting, reordering, moving, taking off and putting back, open or closed, moving drafts in, titles and lengths looked up from the link, link previews. Proved end to end against a real Postgres. **Live when M2 is** — and the plan's own bar, a ten-piece canon in under five minutes with a stopwatch, has not been timed with a person |
| **M3.5 · YouTube** | ✅ id parsing, embeds, thumbnails, and the channel dial in the room |
| **M4 · Availability layer** | 🟡 the shape is built (per-region offers, per-item attribution, no synthesised deep links); the live TMDB fetch and Redis cache are not — **blocked**: needs `TMDB_API_KEY` |
| **M5 · The room** | ✅ shipping — five buildings made of scanned furniture and photographed materials, lit by their own lamps with measured bounced light, reflections and soft shadows; the memory palace over the mantel; the television on a 90s monitor; a path-traced still on request. Loaded only when opened. **Not yet seen on a real graphics card** |
| **M6 · Audiences, invites, capsules** | 🟡 the database enforces all four audiences and the capsule's date; the page offers only the first and last — closed, or anyone with the link. Inviting by name, households and making a capsule have no interface |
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

Everything that needs a credential I do not have. There are no Stripe or TMDB
stubs pretending to work, and accounts stay switched off — no sign-in link
anywhere — until a real Supabase project's keys are set.

Specifically: the migration is not applied to any Supabase project; no account
deletion (it needs the service-role key, which belongs in
`src/lib/supabase/admin.ts` only, and was not needed for anything else); no
payments; no notes on a piece, though the database has room for them.

**The audiences and the capsule are enforced by the database's row level
security, not by the app.** Nothing in `src/lib/` keeps anybody out of
anything, by design.

**Three limits the app keeps and the database does not yet.** Proposed, not
written: a length cap on `works.runtime` (20), a place on `entries` for the
owner's own runtime where the shared one is wrong or missing, and a check that
`works.canonical_url` is a web address. They want a migration, so they want
sign-off first.

## What the next session needs to know

1. **Accounts are built and waiting on the project's owner**, in this order:
   a Supabase project, the migration applied (`npx supabase db push` — in the
   agent's deny list on purpose), the two public keys in Vercel and a
   redeploy, the redirect URLs, then the Google and Apple providers. README →
   Accounts has each step. The Apple client secret expires after at most six
   months; somebody has to renew it.
2. **Then regenerate the types.** `src/lib/database.types.ts` is written by
   hand from the migration because there was no project to generate it from.
   Replace it with `npx supabase gen types typescript --linked` and fix what
   the compiler finds.
3. **M3 has never met a real Supabase.** It runs in tests against PostgREST
   over a real Postgres, which is what Supabase is made of, but the first real
   sign-in should be followed by adding a piece, reordering and reloading.
4. **The RLS suite runs anywhere with Postgres** — `RLS_DATABASE_URL` points it
   at a server, and it makes and drops a database of its own there, so it
   never reads or touches existing data. Any change to access control gets a
   negative test there first; check it goes red against a broken policy before
   trusting it green.
5. **M1 is the one that matters.** Nothing in
   `src/lib/schema.ts` is the security boundary — RLS is. The zod schemas exist
   so the API and the UI agree with the DB, not instead of it.
6. **The audience model needs the RLS predicate, not a component.** The four
   audiences map onto the `tier` column and `can_view_shelf` in PLAN §7:
   `private` → owner only, `invited` → the invite list, `household` → a shared
   canon's members, `everyone` → tier 0. The capsule adds the `unseal_at` clause
   the plan already has — and the negative test that matters is that an invitee
   gets **zero rows** from a capsule before its date, not a blurred teaser.
7. **The three-place rule is wired.** `WHY_MAX` (200) and `NOTE_MAX` (300)
   live in `src/lib/schema.ts` and are used by the schema and the UI; the
   migration carries the same numbers as `CHECK` constraints, and the RLS
   suite checks the database refuses 201 and 301. Handles follow the same
   rule: input attributes, `claimHandleSchema`, and the database.
8. **`src/lib/availability.ts` is shaped for the real TMDB response.** M4
   replaces the seed table, not the callers. Two things must survive that swap:
   the per-item JustWatch credit (`ATTRIBUTION`, asserted in both the unit and
   e2e suites) and the rule that a click target is a TMDB watch page, never a
   synthesised provider deep link.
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
   and says so. On your own canon it is saved. A device's drafts are offered
   to a new canon once. Do not let a draft look saved.
13. **Commit before you stop.** A whole session's renderer rewrite was once
   lost uncommitted when the cloud container was reclaimed, and had to be
   rebuilt from the transcript. Push at every green point.
14. **What this environment could not verify.** No real Google, Apple or
    email sign-in has been completed: there is no Supabase project, and the
    providers cannot be driven from a test. The room has only ever been drawn
    by a software rasteriser, at seconds a frame: that it looks right was
    checked closely, how fast it is on a graphics card or a phone was not, and
    neither was Safari, Firefox or a screen reader.
15. **Running the owner tests here** needs three things: a Postgres in
    `RLS_DATABASE_URL`, the PostgREST binary on the path or in `POSTGREST`
    (the version and checksum are in `ci.yml`), and `npm run build` first.
    `tests/stack/supabase.ts` wipes its own `canon_e2e` database when it
    starts, so do not start a second one beside a running suite.
