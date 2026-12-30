import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { allHandles, getCanon } from "@/lib/canon";
import { accountCanon, type AccountCanon } from "@/lib/profiles";
import { isNothing, NOTHING_MOVED, type Rooms } from "@/lib/arrange";
import type { Entry } from "@/lib/schema";
import { isKnownRegion } from "@/lib/availability";
import { letter, widthOf } from "@/lib/lettering";
import { inWords, sayTotal, toMinutes } from "@/lib/runtime";
import CanonList from "@/components/CanonList";
import Keeping from "@/components/Keeping";
import Masthead, { Footer } from "@/components/Masthead";
import Shelves from "@/components/Shelves";
import ViewSwitch from "@/components/ViewSwitch";
import RoomLauncher from "@/components/RoomLauncher";
import { VENUES } from "@/components/room/venues";
import { cut, vars } from "@/components/Spine";
import OwnersLine from "@/components/OwnersLine";
import { DraftShelf, DraftsToMove } from "@/components/AddLink";
import styles from "./page.module.css";

type Params = { handle: string };
type Search = { region?: string; view?: string };

/** The seed canons are built ahead; an account's canon is looked up when it is asked for. */
export function generateStaticParams(): Params[] {
  return allHandles().map((handle) => ({ handle }));
}

/** A seed canon, or the canon of the account that claimed this handle. Only an account's can be anybody's to change. */
type Canon = (Omit<AccountCanon, "entries" | "own"> & { own: null; entries: readonly Entry[] }) | (AccountCanon & { own: object });
async function canonAt(handle: string): Promise<Canon | null> {
  const seed = getCanon(handle);
  return seed ? { ...seed, own: null } : accountCanon(handle);
}

export async function generateMetadata({
  params,
}: {
  params: Promise<Params>;
}): Promise<Metadata> {
  const { handle } = await params;
  const canon = await canonAt(handle);
  if (!canon) return { title: "canon. — not found" };
  return {
    title: `${canon.displayName}'s canon`,
    description: canon.bio,
    openGraph: { title: `${canon.displayName}'s canon`, description: canon.bio },
  };
}

export default async function CanonPage({
  params,
  searchParams,
}: {
  params: Promise<Params>;
  searchParams: Promise<Search>;
}) {
  const { handle } = await params;
  const { region: requested, view: requestedView } = await searchParams;
  const canon = await canonAt(handle);
  if (!canon) notFound();

  // region comes from the profile, overridable by the visitor
  const region =
    requested && isKnownRegion(requested) ? requested : canon.region;
  // the wall is the default: taste reads faster as pictures than as a list
  const view = requestedView === "list" ? "list" : "wall";

  const { entries, displayName, own } = canon;
  const bare = entries.length === 0;

  /* The way into the room. It goes in with the shelves, after the first of them, which is where it is on a phone: a canon
     opens with the canon. A wider window has room for both at once, and stands it over there beside the name. An owner's
     shelves are drawn by Keeping, so theirs is beside the name to begin with, and on a phone goes under the last shelf. */
  const doors = bare ? null : (
    <div id="the-room" className={styles.doors}>
      <RoomLauncher
        entries={entries}
        region={region}
        displayName={displayName}
        handle={canon.handle}
        rooms={canon.rooms}
        listHref={`/${canon.handle}?region=${region}&view=list`}
      />
    </div>
  );
  const intro = (
    <section className={`${styles.intro} ${bare ? styles.fresh : ""} ${own ? styles.owned : ""}`}>
      <div className={styles.whose}>
        <Name>{displayName}</Name>
        <div className={styles.about}>
          {canon.bio ? <p className={styles.bio}>{canon.bio}</p> : null}
          {bare ? null : <Sum entries={entries} />}
          {own || bare ? null : <Arranged rooms={canon.rooms} />}
        </div>
        {own && !bare ? <OwnersLine /> : null}
      </div>
      {/* an empty room is nowhere to send somebody. until there is something in it, who will see it is what matters here */}
      {own ? (doors ?? <OwnersLine />) : null}
    </section>
  );

  return (
    <>
      <Masthead handle={canon.handle} entries={entries}>
        {bare ? null : <ViewSwitch handle={canon.handle} region={region} view={view} />}
      </Masthead>
      <main className={own ? styles.keeping : undefined}>
        {canon.own ? (
          <Keeping handle={canon.handle} entries={canon.entries} rooms={canon.rooms} open={canon.own.open} region={region} view={view}>
            {intro}
            <DraftsToMove />
          </Keeping>
        ) : (
          <>
            {intro}
            <div id="canon-view" className={styles.view}>
              {bare ? (
                <p className={styles.bare}>{nothingHere(canon)}</p>
              ) : view === "list" ? (
                <CanonList entries={entries} region={region} between={doors} />
              ) : (
                <Shelves entries={entries} region={region} between={doors} />
              )}
            </div>
          </>
        )}

        {bare ? null : <p className={styles.end}>{thatsAll(entries.length)} the rest of the day is yours.</p>}
        {/* adding to somebody else's: a draft in this browser. on a closed shelf only the ones already made, which would seem to be gone */}
        {own ? null : <DraftShelf handle={canon.handle} shut={bare} />}
      </main>
      <Footer />
    </>
  );
}

/** Units the name has to itself, across and down, and the least it is on one line. The css makes that the width of its column. */
const NAME = { length: 816, line: 128, block: 190, least: 116 };

/** A name, as large as it goes: on one line if it can be, or on as many as it takes. Never cut. */
function Name({ children }: { children: string }) {
  const name = children.replace(/\s+/g, " ").trim();
  const one = letter(name, { length: NAME.length, depth: NAME.line, lines: 1 });
  // too small on one line it stops being monumental, and two or three open ones are better
  const set = one && !one.cut && one.size >= NAME.least ? one : letter(name, { length: NAME.length, depth: NAME.block, lines: 4 });
  if (!set) return <h1 className={styles.name}>{name}</h1>;
  // a short one is stopped by how tall it may be. on a phone it is the width that runs out first, so there it goes on
  const across = Math.max(...set.lines.map((l) => (l.wdth === null ? NAME.length / set.size : widthOf(l.text, l.wdth) * l.scale)));
  const phone = set.size * Math.min(1.45, NAME.length / (across * set.size));
  let rest = name;
  return (
    <h1
      className={`${styles.name} ${styles.lettered}`}
      data-face={set.face}
      style={vars({ "--size": set.size, "--phone": Math.floor(phone * 10) / 10, "--leading": set.leading, "--rise": set.rise })}
    >
      {set.lines.map((line, i) => {
        // a space where the name has one, so that it is still the name to whoever reads it aloud or copies it
        const space = rest.startsWith(" ") ? " " : "";
        rest = rest.slice(space.length + line.text.length);
        return (
          <span key={i} dir="auto" style={cut(line)}>
            {space}
            {line.text}
          </span>
        );
      })}
    </h1>
  );
}

/** "16 pieces, 21h 5m. eight changed me." */
function Sum({ entries }: { entries: readonly Entry[] }) {
  const lengths = entries.map((e) => toMinutes(e.work.runtime));
  const total = sayTotal(
    lengths.reduce((sum, minutes) => sum + minutes, 0),
    lengths.filter((minutes) => !minutes).length,
  );
  const changed = entries.filter((e) => e.weight === 3).length;
  return (
    <p className={styles.sum}>
      {entries.length === 1 ? "one piece" : `${entries.length} pieces`}, {total}.{" "}
      {changed ? (
        <span className={styles.changed}>
          {changed < entries.length ? inWords(changed) : changed === 1 ? "it" : changed === 2 ? "both" : "all of them"} changed me.
        </span>
      ) : null}
      {/* where they are is out of sight of here on a phone, and a long way off with a keyboard, so it says there is such a thing */}
      <span className={styles.or}>
        or <a href="#the-room">walk into the room</a>
      </span>
    </p>
  );
}

/** Which of the five they have arranged, for whoever is about to choose a door. It stands under the name, so it does not have to say whose. */
function Arranged({ rooms }: { rooms: Rooms | undefined }) {
  const names = VENUES.filter(({ id }) => !isNothing(rooms?.in[id] ?? NOTHING_MOVED)).map((v) => v.name);
  if (!names.length) return null;
  const where = names.length === VENUES.length ? `all ${inWords(names.length)} rooms` : [names.slice(0, -1).join(", "), names.at(-1)].filter(Boolean).join(" and ");
  return <p className={styles.arranged}>{where} {names.length > 1 ? "are the way they like them" : "is the way they like it"}.</p>;
}

const thatsAll = (pieces: number) =>
  pieces === 1 ? "that’s the only one so far." : pieces === 2 ? "that’s both of them." : `that’s all ${inWords(pieces)}.`;

/** Closed, or empty: a visitor is told which, and never how much is behind a closed one. */
const nothingHere = ({ audience, displayName }: Pick<AccountCanon, "audience" | "displayName">) =>
  audience === "everyone" ? "nothing is out on this shelf yet." : `this shelf is closed. who gets to see it is up to ${displayName}.`;
