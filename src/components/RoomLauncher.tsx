"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { inThisBrowser, type Rooms } from "@/lib/arrange";
import { changeDraft, loadDrafts, returnDraft } from "@/lib/drafts";
import { anchorOf, placeInTier } from "@/lib/keeping";
import type { Entry, Region } from "@/lib/schema";
import type { Filed } from "./room/Room";
import { DEFAULT_VENUE, VENUES, type VenueId } from "./room/venues";
import { keepDraft, ON_THIS_DEVICE, useDrafts } from "./AddLink";
import { useKeeping } from "./useKeeping";
import controls from "./controls.module.css";
import Doors from "./Doors";
import styles from "./RoomLauncher.module.css";

/** Said on the way out to the list, by somebody who is not there to say it: the door goes in with the shelves, and the list has one of its own. */
let parting = { words: "", at: 0 };

/** To a piece on the list, or to the top of it, once it is the list that is on the page. It has to be fetched, and the address says when it has come. */
const lookAt = (id: string, patience = 100): number =>
  window.setTimeout(() => {
    if (/[?&]view=list/.test(window.location.search)) (document.getElementById(id) ?? document.getElementById("canon-view"))?.scrollIntoView({ block: "start" });
    else if (patience) lookAt(id, patience - 1);
  }, 60);

/** the room's code, fetched once: on the first hover, focus or press */
const loadRoom = () => import("./room/Room");

/*
 * Loaded on demand. A static import put three.js — most of the room's weight —
 * into the first load of every canon page, for every visitor, including the
 * ones who only ever read the list. The docblock below promised otherwise.
 */
const Room = dynamic(loadRoom, {
  ssr: false,
  // between the press and the code arriving: the same curtain the room uses
  loading: () => (
    <div className={styles.pending} role="status">
      opening the door…
    </div>
  ),
});

/**
 * The room is an enhancement, never a requirement: the canon is fully readable
 * as a server-rendered list, and this only mounts the 3D den when someone asks
 * for it. That also keeps the whole room out of the bundle anyone who never
 * opens it has to parse.
 */
export default function RoomLauncher({
  entries: given,
  region,
  displayName,
  handle,
  rooms,
  listHref,
  on = "wall",
}: {
  entries: readonly Entry[];
  region: Region;
  displayName: string;
  /** whose canon: what drafts added here are kept under */
  handle: string;
  /** how its owner has the rooms of it, if they have moved anything */
  rooms?: Rooms | undefined;
  /** where "read it as a list" goes: this canon, this region, the list view */
  listHref: string;
  /** what the doors are drawn against */
  on?: "wall" | "night";
}) {
  const router = useRouter();
  // to its owner the room is the shelf they are changing, and adding to it there is adding to it
  const keeping = useKeeping();
  const mine = keeping?.entries;
  const entries: readonly Entry[] = mine ?? given;
  // what somebody has added on this device goes on the shelves too, marked as drafts
  const drafts = useDrafts(handle);
  // one array per change of drafts — a new one every render would rebuild the room every render
  const shelved = useMemo(() => {
    // one that is being moved in is up there already, as what it will be. twice, there was one of it to be put somewhere and forgotten
    const left = drafts.filter((d) => !mine?.some((e) => e.draft === d.work.id));
    return left.length ? [...entries, ...left] : entries;
  }, [entries, mine, drafts]);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  // the door you come to first is the one to the room they last moved something in
  const door = rooms?.door ?? DEFAULT_VENUE;
  const [venue, setVenue] = useState<VenueId>(door);
  const keeps = useMemo(() => keeping?.room ?? inThisBrowser(handle, rooms), [keeping?.room, handle, rooms]);
  useEffect(() => {
    if (performance.now() - parting.at < 10_000 && parting.words) setNote(parting.words);
    parting = { words: "", at: 0 };
  }, []);

  /** a piece that has just been filed on another shelf, and has still to be put in its place along it */
  const [placing, setPlacing] = useState<{ readonly work: string; readonly filed: Filed } | null>(null);
  useEffect(() => {
    if (!placing || !keeping) return;
    const { work, filed } = placing;
    const piece = keeping.entries.find((e) => e.work.id === work);
    // the order of a shelf is asked for once the piece is on it: until then it would be put in order on the one it was on
    if (piece && filed.says && (piece.weight !== filed.says.weight || piece.highlighted !== filed.says.highlighted)) return;
    setPlacing(null);
    if (!piece) return;
    const before = keeping.entries.find((e) => e.work.id === filed.before?.work.id) ?? null;
    keeping.move(piece, placeInTier(keeping.entries, piece, piece.weight, before, filed.overTheFire));
  }, [placing, keeping]);

  /**
   * Putting a piece on a shelf in the room is saying something about it, and
   * is kept wherever the rest of what is said about it is: a draft on this
   * device, and the rest of an owner's canon where their canon is.
   */
  const file = (filed: Filed): boolean => {
    const { entry, says, before, pile, overTheFire } = filed;
    const draft = loadDrafts(handle).find((d) => d.work.id === entry.work.id);
    if (draft) {
      if (says && !changeDraft(draft, says)) return false;
      if (pile) return true;
      const now = loadDrafts(handle);
      const piece = now.find((d) => d.work.id === draft.work.id);
      if (!piece) return false;
      // the drafts are an order of their own, after everything that is in the canon
      const all = [...entries, ...now];
      const at = placeInTier(all, piece, piece.weight, all.find((e) => e.work.id === before?.work.id) ?? null, overTheFire);
      const after = all.filter((e) => e !== piece && e.weight === piece.weight).slice(at);
      const rest = now.filter((d) => d !== piece);
      const next = rest.findIndex((d) => after.includes(d));
      return returnDraft(piece, next < 0 ? rest.length : next);
    }
    const kept = keeping?.entries.find((e) => e.work.id === entry.work.id);
    if (!keeping || !kept) return false;
    if (says) keeping.say(kept, says);
    if (!pile) setPlacing({ work: kept.work.id, filed });
    return true;
  };

  // the room covers the page, so whatever the page has to say waits until they are out of it
  const stepIn = keeping?.stepIn;
  useEffect(() => {
    if (!open) return;
    stepIn?.(true);
    return () => stepIn?.(false);
  }, [open, stepIn]);

  return (
    <div className={styles.way}>
      {/* the doors stand on the button: which one you pick is which one it opens */}
      <Doors value={venue} onChange={setVenue} on={on} />
      <button
        className={`${controls.go} ${styles.step}`}
        onClick={() => setOpen(true)}
        // start fetching the room while the hand is still on its way
        onPointerEnter={() => void loadRoom()}
        onFocus={() => void loadRoom()}
      >
        step into the room
      </button>
      <p className={styles.blurb} aria-live="polite">
        {VENUES.find((v) => v.id === venue)?.blurb}
      </p>
      <noscript>
        <p className={styles.note}>the room is built in your browser, with javascript. everything in it is on this page.</p>
      </noscript>
      {note ? (
        <p className={styles.note} role="status">
          {note}
        </p>
      ) : null}
      {open ? (
        <Room
          entries={shelved}
          keeps={keeps}
          own={!!keeping}
          open={!!keeping?.open}
          door={door}
          // the very piece that is on the shelf now, so that nothing with the same address is ever taken for it
          onAdd={(link) => (keeping ? keeping.add(link) : keepDraft(handle, link))}
          news={keeping?.news}
          onFile={file}
          region={region}
          displayName={displayName}
          venue={venue}
          onVenue={setVenue}
          onLeave={() => setOpen(false)}
          onBrowseList={(piece) => {
            setOpen(false);
            parting = { words: "same shelves, read as a list.", at: performance.now() };
            setNote(parting.words);
            /* it used to close the room onto whichever view was showing — the
               wall, usually — while the note said "read as a list" */
            router.push(listHref, { scroll: false });
            const kept = piece && keeping?.entries.find((e) => e.work.id === piece.work.id);
            lookAt(kept ? anchorOf(kept) : piece ? ON_THIS_DEVICE : "");
          }}
        />
      ) : null}
    </div>
  );
}
