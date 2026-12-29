# canon.

**the content that made you.**

One page per person listing the content that shaped them — each item a link, a
one-line *why*, a weight, and where to watch it: in the owner's region, until
you pick another. Not a feed. A profile.

The one-sentence pitch: *Letterboxd for everything, Linktree for taste.*

---

## Run it

```bash
npm install
npm run dev          # http://localhost:3000
```

No environment variables are needed: without Supabase's two public settings
the app runs on seed data with accounts switched off, and says so where it
matters. Copy `.env.example` to `.env.local` to switch them on (see
[Accounts](#accounts)).

| | |
|---|---|
| `npm run dev` | dev server |
| `npm run build` · `npm start` | production build and serve |
| `npm run typecheck` · `npm run lint` | tsc strict, eslint |
| `npm test` | vitest — the pure layer |
| `npm run test:rls` | row level security, against a real Postgres: `RLS_DATABASE_URL` in the shell, `psql` and PostgREST on the path (or PostgREST in `POSTGREST`) |
| `npm run test:e2e` | playwright — the critical paths, with accounts off and on. Run `npm run build` first |

Deploying to Vercel: import the repo and it builds. `vercel.json` pins
`"framework": "nextjs"` — without it, a project whose Framework Preset has been
set to "Other" takes `public/` for the whole site and deploys the room's
furniture with no app round it. Next builds to `.next`.

CI runs typecheck → lint → test → build → e2e on pull requests and on pushes to
`main`, and the row level security suite against a Postgres 16 service
alongside.

---

## What is built

- **`/`** — the front: a real canon standing on a shelf, what a band and a
  sleeve are, the room, and at the end of it a shelf of your own that works
  with no account. Paste a link, say why, and it stands there as thick as it
  is long, kept in this browser until you have a canon for it to move into.
- **`/[handle]`** — a canon, drawn to scale. Every piece is a spine as thick as
  it is long, standing on a board with a ruler on it, so six minutes is a
  sliver and six hours is a brick. Pull one out and its sleeve comes with it:
  the title, the picture, the *why* on its band, and where to watch it, in the
  owner's region until you pick another. **The wall** is the shelf; **the
  list** is the same shelf with every *why* beside it. Both are server-rendered
  and readable with javascript switched off — view and region are query params,
  so any way of looking at a canon is a URL you can send somebody. Sent, it
  unfurls as that shelf.
- **your own canon** — signed in, the page is where you keep it. Paste a link
  anywhere on it and the form opens with the title already looked up, and the
  length where the page gives one, which YouTube does not; say why, pick what
  it did to you, and it is on the shelf. Drag pieces into order, rewrite a why,
  move one to another shelf, take one off and put it back, and decide whether
  anyone with the link can see it. What you added before you had an account
  moves in.
- **the room** — the same canon, shelved through a building you can walk
  round: a den with a fire in it, a castle library, a vault, a seed bank, a
  small cinema. Photographed materials and scanned furniture, lit by the
  lamps you can see. Paste a link while you are in it and the piece is in your
  hands until you put it somewhere; the furniture can be moved about too, and
  on a canon with an account behind it that is how whoever comes in finds it.
- **accounts** — sign in with Google, Apple or an email link (`/signin`),
  claim the handle your canon lives at (`/welcome`), and keep its name, line
  and region (`/account`). Switched on by the Supabase settings; see
  [Accounts](#accounts).

**What is deliberately not built yet:** inviting people by name, households and
capsules (M6) — a canon is closed or open to anyone with the link — and
anything needing a credential this build does not have: Stripe, TMDB. So where
a film can be watched is not looked up. The example canon has a few answers
written in by hand, each marked *an example, not looked up*. A video on YouTube
is on YouTube; anything else says *find it*, and links to the piece itself.

`docs/PROGRESS.md` has the milestone-by-milestone state and what the next
session needs to know. `docs/PLAN.md` is the spec; `docs/BUSINESS.md` the case.

---

## Layout

```
src/app/                 routes — server components by default
src/app/[handle]/        a canon, and actions.ts: everything its owner can do to it
src/app/(account)/       /signin, /welcome, /account — and src/app/auth/callback
src/lib/schema.ts        zod shapes, and the two character caps
src/lib/canon.ts         the seed canon
src/lib/shelf.ts         a canon in the database: reading it, and every write to it
src/lib/keeping.ts       what a shelf looks like once a change its owner made is true
src/lib/drafts.ts        adding where there is nowhere to save: kept in this browser
src/lib/arrange.ts       where somebody has put things in a room, and what of it is kept where
src/lib/links.ts         one address per thing, whatever was pasted
src/lib/lookup.ts        what a link is called, asked of the link, and never of our own network
src/lib/spine.ts         the shelf as arithmetic: thickness, cloth, where each board breaks
src/lib/lettering.ts     a title set to fill its spine, on the server (metrics and outlines
                         are generated: scripts/lettering-*)
src/lib/figure.ts        the picture on a sleeve that has no picture
src/lib/card.ts          the link preview: the shelf, as an svg of nothing but shapes
src/lib/availability.ts  where a thing can be watched, per region
src/lib/runtime.ts       "1hr 47m" → minutes, and back
src/lib/youtube.ts       id parsing, embeds, thumbnails, the channel dial
src/lib/account.ts       the rules an account lives by: handles, safe redirects, edits
src/lib/profiles.ts      who is signed in, and the canon behind an account's handle
src/lib/supabase/        the server clients, and whether accounts are switched on
src/middleware.ts        keeps a session alive, and answers for the addresses nobody has
src/lib/roomSound.ts     procedural footsteps — no audio files, off by default
src/components/          the shelf, the sleeves, the masthead, the forms
src/components/room/     the five buildings — see below
public/room/             what they are built from: scans, surfaces, measured light
scripts/room-*.mjs       how those were made
supabase/migrations/     the schema and its row level security
tests/rls/               the proof that security holds, against a real Postgres
tests/stack/             enough of Supabase to run the app against, made of the real parts
prototype/canon.html     the original single-file prototype, kept as reference
```

### The availability layer

TMDB's provider data is powered by JustWatch, and two of its constraints are
built into the shape of `src/lib/availability.ts` rather than bolted on later,
because retrofitting them across a 3D room is miserable:

1. **No deep links.** TMDB returns none, so an offer goes to TMDB — a search
   for the title for now, its watch page once there is an answer to take that
   from — and never to a synthesised `netflix.com` URL. A test asserts this. A
   video on YouTube is known from its own link, and goes to the video.
2. **Per-item attribution.** The JustWatch/TMDB credit is required on *every*
   item showing their data, not once in a footer — non-compliance costs API
   access. The credit rides on the offer object so a later refactor cannot drop
   it, and both the unit and e2e suites check that every item carries one.

**Nobody has been asked yet.** What it answers from is a sample, sixteen pieces
typed in by hand, so the credit those offers carry is `EXAMPLE`: *an example,
not looked up*. `ATTRIBUTION`, the real one, is written and waiting. M4 replaces
the data and which of the two it carries, not the callers.

### Keeping a canon

- **The page answers first.** A change is on the shelf the moment you make it
  and is sent afterwards; if it will not save, the shelf goes back to what is
  true, what you wrote is still in the form, and the page says so.
- **The database decides.** `actions.ts` checks what it was sent with zod and
  finds out who is asking; whether they may is row level security's answer,
  and only its. No server code filters by owner to keep anybody out.
- **One row per thing.** `works` is shared by everyone who keeps a piece, so
  `canonicalUrl` gives a video one address however it was copied. The address is
  all that is shared, and nobody may read the list of them: one goes in through
  `work_for`, which gives back an id. A piece carries its own copy, which the
  database holds to the one its work has. That, what it is called, what it is and
  how long it takes are on `entries`, the last three as whoever keeps it said
  them, and are read by whoever can see the shelf.
- **An address has a longest length**, 2,048 characters as it will be kept:
  Postgres will not index much more, and a link past that failed as a mystery.
- **Looking up a link is this server fetching an address a stranger typed.**
  `lookup.ts` checks the address it is actually connecting to, after the name
  has resolved and at every redirect, and reads only the start of the page. A
  visitor who is not signed in can only ask about a YouTube video.

### The room

Somebody's place, not a shop. In the den: a chesterfield facing the set, a
chair turned to the fire, a clock telling the real time, and dusk at the
window. The canon is shelved
through it the way a collection actually lives: a bookcase on the back wall,
shelves along the side, a record crate, the pile you played to death on the
table, and the capsule in the back corner.

**A memory palace.** The pieces that changed you most are not on a shelf at
all. They have places of their own — one framed over the mantel, two standing
on it — each with its why on a card beside it. A place is remembered better
than a list. Which piece goes where is decided by the piece, not its index,
so adding something new does not shuffle the rest of the room.

The room's code is loaded only when someone presses "step into the room"
(and fetched the moment a hand hovers on the way there), so a canon page does
not make every visitor download three.js to read a list.

| | |
|---|---|
| walk | `W A S D`, the on-screen pad, or the stick on a touch screen |
| look | arrow keys, or drag; touch drags to look. `L` captures the mouse for mouse look, `Esc` lets it go |
| take something off the shelf | point at it and click, or `E` / `Enter` with the reticle on it, or tap the label on touch |
| go somewhere | pick a place on the top board, or press its number — it walks you round the furniture |
| add something | paste a link anywhere in it, or look at a shelf's name board or the noticeboard and press `E` |
| put it somewhere | point, and click or press `E`. `Esc` puts it on its shelf |
| move things about | `R` or the button on the bottom board, then pick something up. `[` and `]` or the wheel turn it; `Esc` leaves it where it was |
| watch full size | `T`, or look at the set and press `E` |
| change channel | `[` and `]` · `M` mutes |
| ray tracing | `P` or the button on the bottom board, then stand still. Off until you ask |
| leave | `Esc`, or the button top-left. `Esc` unwinds one layer at a time |

It is three.js (`three@0.181`), with `three-gpu-pathtracer` and
`three-mesh-bvh` for the ray-traced still. In these files:

- `world.ts` — the model, as pure functions: where every shelf, sleeve and
  piece of furniture sits, what you bump into, the way round it on foot,
  where to stand to see any shelf whole on this screen, and whether a thing
  somebody wants to move would fit. Unit-tested without a browser, against
  canons of every size.
- `scene.ts` — turns the model into meshes, owns the passes a frame goes
  through, and everything that moves on its own behind one `tick(t, dt)`.
- `light.ts` — how light behaves: bounced light, reflections, soft shadows
  and the film.
- `scans.ts` · `joinery.ts` — loading the scans, and cutting things out of
  photographed materials at their real size.
- `home.ts` — what makes the den and the library homes, with `hearth.ts`,
  `chesterfield.ts`, `library.ts` and `books.ts`. `vault.ts` · `seedbank.ts`
  (and `rock.ts`) · `cinema.ts` — what makes each of the others itself, handed
  a site by `fitout.ts`.
- `venues.ts` — the five buildings: the plan of each, colours, exposure,
  words, what stands where.
- `handling.ts` — what is in your arms and where it would go. `arranging.ts` —
  what an arrangement is after that. `carry.ts` · `placed.ts` — how a thing
  looks while it is carried, and a piece that is not on a shelf: its case on a
  small stand, or a print of it in a frame.
- `atmosphere.ts` — the air: flames, embers, steam, the moonbeam, dust.
- `trace.ts` — the darkroom: the path tracer.
- `pace.ts` — how good the picture is, following how fast the machine is.
- `textures.ts` — things with writing or a picture on them.
- `Held.tsx` · `focus.ts` — the piece in your hands, in the light of the lamps
  you are standing under, and the room going out of focus behind it.
- `Monitor.tsx` — the big screen. `Room.tsx` — the camera, the frame loop,
  the reticle, the mouse, the hud.

**What it is made of.** Furniture and surfaces are photogrammetry from
[Poly Haven](https://polyhaven.com), given away under CC0. `room-assets.mjs`
is the record of which, and of what was done to each: thinned, reduced, its
colour evened so the room can dye it. A building downloads only what it is
built from, and a test fails if one passes 8 MB or if anything is shipped that
no building asks for. A scan that does not arrive is left out and a surface
that does not is plain paint: the room opens either way.

**How it is lit.** Three things take the place of a flat ambient colour:

- *Bounced light*, measured beforehand at 360 points through each building
  (`room-light.mjs`, which builds the real room in a browser and looks all the
  way round from each one) and read back by every pixel. **Run it again after
  moving a lamp, a wall or a large piece of furniture**; it writes
  `public/room/light/<venue>.bin`.
- *Reflections of this room*: photographed from its own middle and projected
  back onto its own walls, so the lamp in a varnished board is where the lamp
  is.
- *Shadows from lamps that have a size*: sharp where a chair leg meets the
  floor, soft by the time they reach the wall.

Then the frame goes through ambient occlusion, the air, bloom and one tone
map, giving things up in the order they are missed least on a machine that
cannot keep pace. It never goes below one pixel to a pixel on a graphics card.

**Stand still and it develops**, if you have turned ray tracing on:
`three-gpu-pathtracer` traces the room a few tiles a frame and the print fades
up over the raster frame, exposed to be as bright as the picture it comes up
over. The first step you take puts the raster frame back.
It is off by default because the lit room is now as good to look at sooner,
and does not cost a laptop its battery.

Things worth knowing before editing it, because each one cost a debugging
session:

1. **`world.ts` measures `+y` down; three.js measures `+y` up.** Every
   vertical coordinate crosses into the scene through one `up()`.
2. **Light is in candela, at the room's scale.** The room is ~2000 *units*
   across and light falls off with the square of distance, so a lamp needs an
   intensity in the millions. An intensity of 1 renders black.
3. **The time it takes to open is shaders.** Every combination of textures a
   material has, and every format of buffer it is drawn into, is a program the
   graphics driver builds separately. So every material fills the same slots
   (`light()` in `light.ts` puts a blank in the empty ones) and the
   reflections are photographed onto the same kind of buffer as the frames.
   A material with a new define, or a second kind of target, can double the
   wait.
4. **The reticle is a real raycast over the ring it draws** — five rays, the
   centre and the rim — because one ray threads the seam between two cases.
5. **Shadows are drawn once**, and once more when something is put down. A
   thing being carried throws none, and is a stop brighter instead. The number
   of lamps never changes: that is written into every shader there is.
6. **Every mesh has one material.** The path tracer files materials per mesh,
   and a mesh with a material array put every mesh after it in the wrong one.
7. **Never draw twice into a multisampled target.** three.js resolves it and
   throws its samples away after every draw.
8. **Leave the tracer's `transmissiveBounces` alone.** It sizes its table of
   random numbers from the bounce counts.
9. **The air tests depth by hand.** It is drawn after the frame, without the
   frame's depth buffer, so it samples the room's depth texture and fades
   softly where it meets a surface.
10. **Highlights are rounded off before the samples are averaged** (`EXPAND`),
    and put back after. Averaged as they are, one bulb in four samples is
    still a white pixel, and every bright edge is a staircase.
11. **Walk in small slices.** A slow frame is a long step, and a long step
    lands on the far side of a lamp.
12. **Give the card everything back, in order.** A lamp's shadow map goes only
    when the lamp is disposed of, the scans must go before the renderer that
    uploaded them, and a canvas that is leaving for good has its context lost
    on purpose. Miss one and every visit keeps its share until the page is
    reloaded.
13. **The vault's tubes are the first four spotlights in it, in order.** Its
    floor, steel and glass draw each as a line of light and not a dot, by
    changing three.js's own shader; a new spotlight goes after them.

**The picture is 76° across**, however wide the window is (`lensFor`). A wider
lens fits more in and makes a room look like an estate agent's.

**Red is a piece that changed somebody, and nothing else is.** No rug, book,
drawing pin or fire extinguisher is that red. Amber is lamplight, and means
the room; a block of ink and paper is something to press; mint is the one
chosen.

### Arranging it

A piece you add in the room is in your hands until you put it down, and any
piece you take off a shelf can be put somewhere else. On anything level it
stands on a small wooden stand; on a wall it hangs in a slim frame, with its
why on a card. Shelves are not a place like the others, because which shelf a
piece is on says something: putting one of your own on another shelf files it
there, and changes what the page says as well. Somebody else's goes only back
where it came from.

The furniture can be picked up, turned and put down, with whatever stands on
it. It will not go where it does not fit, or where it would shut you in, or
stand between you and a shelf, and it says which. Each shelf has room kept in
front of it to grow. What is already on a wall is listed with the building in
`venues.ts` (`fixed`), so that nothing is hung over it: a new picture or lamp on
a wall goes in that list too. Fireplaces, bookcases and the set stay put. *Put it all back* undoes the lot, and can be undone
until you move something else or leave; whose room it is is asked first, because
that is everybody's.

**What an owner moves is kept with their canon**, and is how anybody who can see
the canon finds the room: the furniture of each building on the shelf
(`shelves.room`), and where a piece stands on the piece (`entries.place`). The
door a visitor comes to first is to the building that was arranged last. Only
what was moved is sent, and laid over whatever is there by then, so two devices
do not undo each other; of one thing moved on both, the one that is saved later
stands. It is in the browser too until it is saved
(`canon:waiting:<handle>:<building>`), and if it cannot be, the room says so, and
says when it is. If there was no answer it goes on asking by itself; if the answer
was no, it waits for *try again*, the next change, the network coming back or the
page being opened again. Whatever is asked for a second time, by a page left open
or by the next one, leaves alone what has been moved from somewhere else than where
this page last knew it to be, and says that. What was arranged in a browser before there was anywhere
else to keep it goes up once, where the canon has nothing for that building.
Coming in moves nothing: where there is no room today for something the owner
moved, it is back where it came from in there, and stays where it is on the canon.

**What anybody else moves is kept in their own browser**, for each canon and each
building (`canon:room:<handle>:<building>`), and the room says so. It is laid over
the room as its owner has it, and *put it all back* is back to that. Where a draft
stands is kept in the browser too, whoever's canon it is on, and goes with it when
it becomes a piece, except from somebody else's canon.

A room is at most 16,384 bytes and a piece's places 2,048, in the database as in
`arrange.ts`. Everything there is to move, moved in all five buildings, is about
a seventh of the first; a test says so if that changes.

The room is built as it came and then told what has moved, so the light that
was measured in it stays as it was: a lamp takes its light with it, but not
what the walls made of it.

### Adding to it

Three ways in, one form. On your own canon, or the shelf at the end of the
front page, **+ add a link**, or paste an address anywhere on the page. In the
room, paste one there too, or look at a shelf's name board or the noticeboard
and press `E`: the form opens on that shelf, and the piece is in your hands.

The form starts with nothing said for you: the band is plain card until you
pick a paper, a piece nobody says anything about is *solid*, and the band
turns red when you say that it changed you. Beside it the spine is drawn as
you write, at its own thickness.

The form is validated with `newLinkSchema` in the browser and again on the
server: web links only, a why capped at the same 200 characters the database
enforces.

**Where it goes, honestly.** On a canon that is yours it goes in the
database. On anyone else's, or with accounts switched off, it is a *draft*
kept in this browser only: it is on the shelves in the room and in a list on
the page, says that it is a draft in both, and nobody else sees it. When you
start a canon, it offers to move them in, whosever page they were added on. The
shelf on the front page is the same drafts under a name no handle can have, so
it moves in with the rest. A draft of something you keep already, with other
words, stays a draft and says so.

### The television

The room has a set, and it plays the canon. Every entry with an embeddable
video becomes a channel; `T` turns it on, `[` and `]` work the dial, `M` mutes.
Surfing somebody's canon is the MyRetroTVs trick made personal — instead of a
generic decade, you are channel-hopping the things that shaped one person.

Three deliberate constraints:

- **Official iframe embed only** — never proxied, never rehosted, so the view
  counts for whoever made it. `youtube-nocookie.com`, related videos off: this
  is a shelf, not a feed.
- **It starts muted**, because browsers block autoplay with sound. Unmuting is
  one key, and the HUD says so.
- **The set in the room shows the channel's artwork, not a player.** A
  playing iframe cannot be a texture on a 3D screen, and a video you cannot
  hear properly across a room is not worth pretending with. The picture
  lights the room the way a screen does; the playing happens full size.

A link with no video — a Wikipedia page, a film — gets no channel. Switched
off, the set's glass says what it is for and how many channels it has (in the
cinema, a slide on the screen does); a canon with nothing embeddable says "no
signal" and the watch controls say why they are unavailable.

### Where you keep it

The same canon and the same shelves in five buildings, each with a plan of its
own. Pick before you go in, or change without leaving.

- **the den** — floorboards, rugs, a log fire, a buttoned leather sofa, dusk at
  the window.
- **the castle library** — books to the cornice, a stone hearth, chandeliers,
  a long table to read at, and a moor outside the leaded window.
- **the vault** — a lobby and a strong-room of the 1950s, with a round steel
  door standing open between them and the canon let into a wall of deposit
  boxes.
- **the seed bank** — a tunnel cut in rock, aisles of racks with labelled
  boxes, a grille with the deep store behind it, kept well below freezing.
- **the cinema** — a private screening room of about 1950 with the lights at
  half: a white screen between velvet curtains with a slide thrown on it from
  the booth, rows of seats, and the canon up beside it in lit cases.

The four weight tiers are renamed in the building's own words — *the ones that
changed me* in the den is *sealed* in the vault and *the seed stock* in the
bank. A building is an entry in `venues.ts` with its plan, a case in
`fabricOf`, a fit-out, what it needs in `wantedFor`, a line in `KNOWN` for each
thing in it that can be moved, and its light measured.

### Watching

Walking a 3D room to squint at a screen inside it is a worse way to watch
something than just watching it. So the set in the room is the *invitation* —
`T`, or look at it and press `E` — and what you get is the video at full size
with the room stepped out of the way, on the screen most of these were first
watched on: an off-white CRT from the end of the nineties running an XP-era
desktop, the video in a media-player window on it. It is drawn in CSS — no
operating system's logo, wallpaper or sound is copied — and every part of it
works: the window's close button goes back to the room, the transport works
the dial, the start menu lists every channel, and the tray clock tells the
time. The walk loop stops while you watch, and `Esc` puts you back where you
were standing.

### Sound: what the room does and does not make

The content's sound is YouTube's job. A soundtrack would fight the thing you
came to watch, so there isn't one.

What was missing is *room* feedback, so `src/lib/roomSound.ts` synthesises it
in a few hundred bytes of Web Audio: footsteps on floorboards paced by distance
walked, a click when something comes off the shelf, and a whisper of room tone.
No audio files, nothing downloaded. It is **off by default** — nobody's first
second on a page should be noise — it can only start from a user gesture
because browsers require one, and it ducks itself out of the way whenever the
television is on.

**Getting out.** The room is an enhancement, never a requirement. `read it as a
list` returns you to the canon, and if the browser will not draw WebGL — or
loses the context mid-visit — the room says so and offers the list.

**Motion.** On the page, a piece slides up as you take it off the shelf and
its sleeve follows; a piece you add drops into its place. In the room: the
door you picked lighting up as the room arrives and opening in front of you,
the fire and its embers, candle flames, dust in the light of a lamp, the
clock's second hand, a case sliding out as you look at it, coming up into your
hands and turning to follow the pointer. All of it is
decoration on top of something that already works, and all of it is off under
`prefers-reduced-motion`. The clock still tells the time; its second hand
does not go round.

**Keyboard.** The room portals to `<body>` and makes everything else `inert`,
so Tab cycles its own controls instead of wandering into the canon behind it;
the card and the big screen do the same to the HUD, and the big screen takes
focus when it opens. `Esc` unwinds one layer at a time — the piece in your
hands, what is in your arms, rearranging, mouse capture, then the room — and
leaving returns focus to whatever opened it. Contained while you are in it,
never a trap. Rearranging works from the keyboard alone: walk up to a thing,
`E` to pick it up, walk, `[` and `]` to turn it, `E` to put it down.

**Every sleeve is real.** Every case on screen is a real canon entry; there
is no filler. It is the sleeve you see on the page, too: `src/lib/cover.ts`
decides how a piece is dressed, the page sets it in type and `textures.ts`
prints it on card, with the why on a paper band round it. The furniture holds
nothing — it is why the room feels kept rather than displayed. What you see and what you bump into come from the same
numbers in `world.ts`.

---

## Accounts

Supabase Auth, through `@supabase/ssr`: the session lives in cookies, every
query runs under row level security as the person signed in, and there is no
auth code of our own to get wrong.

- **Three ways in.** Google and Apple through Supabase's OAuth with PKCE, and
  a link by email for anyone who would rather use neither. The buttons wear
  their providers' colours and wording, as both providers' guidelines require.
- **A handle is claimed once, checked three times**: by the input's own
  attributes in the browser, by `claimHandleSchema` on the server, and by the
  database's unique constraint and `CHECK` — the one that decides. Handles that
  would shadow a page of the site (`signin`, `account`…) are refused by the form
  and by the database, from one list kept in both, and a test compares the two.
  A seed canon's is refused by the form only: the database has not heard of it,
  and whoever asks it directly for one gets no page.
- **Nothing off-site.** Where a sign-in sends you afterwards arrives in a query
  string, so `safeNext` follows only plain local paths; `//elsewhere`, full URLs
  and the rest fall back to your account.
- **Static pages stay static.** The masthead decides between *sign in* and
  *your account* from whether a session cookie is there; the middleware only
  asks Supabase about a session when there is one to refresh, and about a handle
  when it has not seen it in the last five minutes. It asks about the handle so
  that an address nobody has can be sent its finished page with a 404: Next
  sends an empty one with a script in it when the page itself finds out. **A new
  page at an address of one word goes in its `OURS` list**, or it is taken for a
  handle nobody has; a test fails if it is forgotten.

**It takes all six migrations, and none has met a real project.** With the
first alone anybody with the public key could read the title and the full address
of everything on a *closed* canon, and whoever added an address first decided
what it was called on everybody else's. `0002_titles_on_entries.sql` ends both.
`0003_addresses_on_entries.sql` puts the address on the piece too, so that an
open canon is read as quickly however many closed ones keep the same things, and
the list they share is nobody's to read. `0004_where_things_stand.sql` is where
an arranged room is kept. The app cannot read or write a shelf without these
four, nor anything at all, on a Supabase project made since the end of May 2026,
without the last.

`0005_nothing_told_by_guesses.sql` stops Postgres telling what the policies hide.
It notes what is commonest in a column, on what is closed as well, and anybody
may ask for its guess at how many rows there are of something: that said roughly
how many people keep a work, and could be asked letter by letter for a sealed
capsule's message if the same one was on several. It keeps no such notes now on
any table that some may read a part of; about how many rows a whole table has can
still be guessed, and that is all. **A column added to one of those later
has to be `set statistics 0` in the same migration**; a test fails if it is not.
The same migration makes adding an address nobody had look, from outside, like
adding one somebody did, and refuses a room, a place or a theme with a number in
it over a billion, or too small to be anything, which are short to send and
enormous to write out. What had been noted before it stays, so all of them go on
before anybody signs up.

`0006_one_shelf_at_a_time.sql` is what that one left to do. Without its notes
Postgres went through every shelf there is to read one, an eighth of a second
with five thousand people, and one look at the clock told whether a closed shelf
has some address. The policies on `entries` ask about the one shelf a piece is
on now, so it is as quick however many there are, and what the clock tells is
down to a few ten-thousandths of a second for each closed shelf that has it:
somebody who already has an address may still find out that it is on one, or on
the one they kept the id of from when it was open, by asking some hundreds of
times, and at one look if thousands have it. **A policy on something with a
shelf asks the way those two do, `(select … where s.id = …)`, and not with
`exists`**; a test counts the rows. A nought written as `0e-16383`, which got
past the limits and could use up a small server's memory, is refused. And a
Supabase project made since the end of May 2026 gives the app no right to any
table [unless a migration says
so](https://github.com/orgs/supabase/discussions/45329): this one says so, for
`profiles`, `shelves` and `entries`, and what the app does with them. **A new
table the app reads takes a `grant` in its own migration**; the browser tests
run on a project like that, and stop if it is forgotten.

**Do not switch it on yet: one line of that wants changing.** `fits` is told by
whoever asks what the most is, and anybody signed in may ask. Told an enormous
one, it goes through a long list of noughts for as long as the request is
allowed to take, and a few of those at once are a server with no time for
anybody else.

**Switching it on** — the parts only the project's owner can do:

1. **Supabase.** Create a project. Link and apply the migrations yourself —
   `npx supabase link --project-ref <ref>`, then `npx supabase db push` (it is
   in the agent's deny list on purpose). Then regenerate the hand-written
   types: `npx supabase gen types typescript --linked > src/lib/database.types.ts`.
2. **Vercel.** Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   (Settings → API in Supabase; newer projects call it the publishable key) for
   Production and Preview, and redeploy — both are read at build time.
3. **Where people come back to.** In Supabase, Authentication → URL
   Configuration: the Site URL is the production address, and the Redirect
   URLs include `https://<your-domain>/auth/callback`, a wildcard for preview
   deploys (`https://*-<your-team>.vercel.app/**`) and
   `http://localhost:3000/auth/callback`.
4. **Google.** In Google Cloud, an OAuth consent screen and a *Web application*
   OAuth client whose authorised redirect URI is
   `https://<project-ref>.supabase.co/auth/v1/callback`. Paste its client id
   and secret into Supabase → Authentication → Providers → Google.
5. **Apple** (needs a paid Apple Developer membership). An App ID with *Sign in
   with Apple*; a Services ID — that is the client id — with the domain
   `<project-ref>.supabase.co` and the return URL
   `https://<project-ref>.supabase.co/auth/v1/callback`; and a key with *Sign
   in with Apple* (the `.p8`, its key id, your team id). Supabase → Providers →
   Apple takes the Services ID and a client secret generated from the key.
   **That secret expires after at most six months** — put the renewal in a
   calendar, or Apple sign-in stops working without warning.
6. **Email links.** Supabase's built-in sender is rate-limited to a few emails
   an hour; set up custom SMTP (Resend is the plan's choice) before real use.
   And change the Magic Link template's link to
   `{{ .SiteURL }}/auth/callback?token_hash={{ .TokenHash }}&type=email`, so a
   link works even when opened in a different browser from the one that asked
   for it — the default flow only completes in the same one.

---

## Who gets in

Canon is not a public feed and has no follower counts. A room is yours, and you
name who walks into it. `src/lib/schema.ts` carries the four audiences —
`private`, `invited`, `household`, `everyone` — and a new profile defaults to
**invited**, not to the internet.

Alongside them is the capsule: a shelf sealed until a date and addressed to
named people. A capsule for a child's eighteenth, or for whoever is still here
afterwards. Sealed means sealed — before its date nobody sees the contents but
the person who sealed it, and that includes the people it is for.

**Row level security is the security boundary, and it is proved, not
assumed.** `supabase/migrations/0001_canon_init.sql` turns it on for every
table and puts the whole visibility rule in one predicate, `can_view_shelf`;
`tests/rls/` runs every migration, unedited, in a real Postgres as Supabase's
own `anon` and `authenticated` roles, and checks the negative cases first — a
stranger, an anonymous visitor, another household and an invitee to a sealed
capsule all get zero rows. The app's own reads and writes (`shelf.ts`) are run
there too, through PostgREST, as the owner and as a stranger. The zod shapes
exist so the UI and the API agree with the database, not instead of it.

What is on the page today is the second and the last of the four: a closed canon
is `invited`, with no way yet to invite anybody, and an open one is `everyone`,
which is anyone with the link. Naming people, households and capsules are M6;
the rules for them are already in the database.

---

## Design

**A canon is a shelf, seen straight on and drawn to scale.** Everything on the
page follows from that sentence.

- *Thickness is time.* A piece is as thick as it is long and the ruler under
  it says so. An hour is one length all the way along, and its mark is always
  there, even where there is no room to say which it is. Nothing is resized to
  look tidy; a piece nobody has timed is in brown paper, marked as not measured.
- *Red means "changed me", and nothing else.* Not a link, not an error, not a
  focus ring. It is one red, and two books side by side are told apart by the
  joint between them and by never being quite of a height.
- *One colour is one thing.* Amber is lamplight and means the room; every other
  action is a block of ink with cream lettering, and in the dark a block of
  cream with ink; mint is the one mark for "this is the one chosen".
- *Lettered, not labelled.* Titles are set to fill their spines in
  [Anybody](https://fonts.google.com/specimen/Anybody), a face that goes from
  very narrow to very wide, fitted on the server so nothing moves when the
  page arrives. A title turns its lines in the same places wherever it is set,
  and is never cut short: one with no room on its spine flies from the top of
  it. Newsreader is the person talking. IBM Plex Mono is the machine: rulers
  and switches.
- *The wall stops at the board.* Spines are for looking at. What is said about
  them is for reading, and that is on paper, under each board.
- *Two hours of the day.* Sage wall by daylight, bottle green by lamplight.
  What the light changes turns over; what things are made of does not.

No purple gradients, no glassmorphism, no rounded-2xl-shadow-lg cards. The
test in `docs/PLAN.md` §12: if a screenshot could belong to any other SaaS
product, it is wrong.

Every colour is a CSS custom property in `src/app/globals.css`. Components use
the token, never a hex. The one place that cannot, the link preview, keeps a
copy, and a test fails if the two drift.

---

## Testing

`npm test` covers the pure layer: the shelf's arithmetic and lettering, links
and what may be looked up, runtimes, availability, the caps, the audience and
capsule rules, and the room's geometry — layout, collision, the way round the
furniture, what each building downloads.

`npm run test:rls` proves the database's row level security, and the app's own
reads and writes through it, against a real Postgres (`RLS_DATABASE_URL`) and
PostgREST: negative cases first, each with a positive control, and checked to
go red when a migration is deliberately broken.

`npm run test:e2e` runs the app twice: the copy you built, with accounts off,
and one it builds itself with accounts on. With accounts off: reading a canon,
the shelf and the list, per-region providers and where they came from, drafts,
a shelf started on the front page,
the room from the door to the way out. With accounts on, against `tests/stack`
— PostgREST over a real Postgres holding the real migrations, with sessions
signed by the test — starting a canon, adding, rewriting, reordering, taking
off and putting back, closing it to strangers, moving drafts in, and what
happens when a save fails or a session has ended. Without `RLS_DATABASE_URL`
the tests that need a database say so and are skipped; in CI that is an error.

**What this has not been seen to do.** A real Google, Apple or email sign-in
cannot be driven from a test and is not pretended to be. And everything about
the room was judged on a software rasteriser: that it looks right is checked,
at seconds a frame; how fast it is on a real graphics card, a phone, Safari or
Firefox is not known.
