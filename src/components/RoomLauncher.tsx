"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import type { Entry, Region } from "@/lib/schema";
import { DEFAULT_VENUE, VENUES, type VenueId } from "./room/venues";
import { keepDraft, useDrafts } from "./AddLink";
import { useKeeping } from "./useKeeping";
import controls from "./controls.module.css";
import Doors from "./Doors";
import styles from "./RoomLauncher.module.css";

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
  listHref,
  on = "wall",
}: {
  entries: readonly Entry[];
  region: Region;
  displayName: string;
  /** whose canon: what drafts added here are kept under */
  handle: string;
  /** where "read it as a list" goes: this canon, this region, the list view */
  listHref: string;
  /** what the doors are drawn against */
  on?: "wall" | "night";
}) {
  const router = useRouter();
  // to its owner the room is the shelf they are changing, and adding to it there is adding to it
  const keeping = useKeeping();
  const entries: readonly Entry[] = keeping?.entries ?? given;
  // what somebody has added on this device goes on the shelves too, marked as drafts
  const drafts = useDrafts(handle);
  // one array per change of drafts — a new one every render would rebuild the room every render
  const shelved = useMemo(() => (drafts.length ? [...entries, ...drafts] : entries), [entries, drafts]);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [venue, setVenue] = useState<VenueId>(DEFAULT_VENUE);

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
          onAdd={(link) => {
            if (!keeping) return keepDraft(handle, link);
            keeping.add(link);
            return true;
          }}
          region={region}
          displayName={displayName}
          venue={venue}
          onVenue={setVenue}
          onLeave={() => setOpen(false)}
          onBrowseList={() => {
            setOpen(false);
            setNote("same shelves, read as a list.");
            /* it used to close the room onto whichever view was showing — the
               wall, usually — while the note said "read as a list" */
            router.push(listHref, { scroll: false });
            window.setTimeout(() => {
              document.getElementById("canon-view")?.scrollIntoView({ block: "start" });
            }, 60);
          }}
        />
      ) : null}
    </div>
  );
}
