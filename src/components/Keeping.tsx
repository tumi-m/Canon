"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useOptimistic, useRef, useState, useTransition, type ReactNode } from "react";
import { edit, furnishRooms, keep, moveIn, open as openTo, remove, reorder, type Outcome } from "@/app/[handle]/actions";
import {
  after as arranged,
  asInRoom,
  asking,
  asWritten,
  both,
  BUILDINGS,
  difference,
  isDrafts,
  isNothing,
  less,
  loadMoves,
  loadWaiting,
  NOTHING_MOVED,
  onWaitingElsewhere,
  pieceKey,
  pieceNames,
  placeGoesTo,
  saveMoves,
  saveWaiting,
  stillToGo,
  waitFor,
  without,
  type Building,
  type Keeps,
  type Moves,
  type Place,
  type Rooms,
  type Waiting,
} from "@/lib/arrange";
import { changeDraft, dropDrafts, loadDrafts, newLinkSchema, type Draft } from "@/lib/drafts";
import { after, anchorOf, arriving, isPending, linkFrom, moved, movedIn, placeOf, returned, sayMoved, type Changed, type Held } from "@/lib/keeping";
import { inWords } from "@/lib/runtime";
import type { Kept, Link } from "@/lib/shelf";
import { AddLinkForm, keepDraft, usePasted } from "./AddLink";
import type { Landing } from "./OwnShelf";
import Slip, { type News } from "./Slip";
import { KeepingContext, type Begun, type Keeping as Keep, type Refused } from "./useKeeping";
import styles from "./Keeping.module.css";

/* It draws the shelves in the browser, so that a change shows the moment it is
   made, and brings what that takes with it. Nobody but an owner downloads it. */
const OwnShelf = dynamic(() => import("./OwnShelf"));

type Answer<T> = { ok: true; value: T } | { ok: false; problem: string; why: "refused" | "signed out" | "somebody else" | "lost"; now?: string | undefined };

const DID_NOT = "that did not save.";
/** What a slip about what was moved in the room is about, where it would have the piece it was about. */
const ROOM = "the room";
/** What was moved in here was not to go over what is kept. */
const LATE = "your room is how it is kept with your canon, and not how this browser had it: it had been arranged there already.";
const ELSEWHERE = "some of what you moved in this browser had not got to your canon, and has been moved from somewhere else. that is how it is now.";
/** How soon what never got there is asked for again by itself, and the longest that comes to when it goes on not getting there, in ms. */
const AGAIN = { first: 5_000, most: 300_000 } as const;

/** An answer whatever happens, including nothing: the network can be gone, and so can the server. */
async function answer<T>(asking: Promise<Outcome<T>>): Promise<Answer<T>> {
  try {
    const said = await asking;
    return said.ok ? said : { ok: false, problem: said.problem, why: said.signedOut ? "signed out" : said.somebodyElse ? "somebody else" : "refused", now: said.now };
  } catch {
    const offline = typeof navigator !== "undefined" && !navigator.onLine;
    return { ok: false, problem: offline ? "you seem to be offline." : DID_NOT, why: "lost" };
  }
}

/** Something on the shelf, by the name this page has for it. */
const called = (e: Kept, name: string): Held => ({ ...e, anchor: e.work.id, work: { ...e.work, id: name } });

/**
 * The owner's side of a canon.
 *
 * Whatever they do is shown done at once and then asked for. If the server
 * will not have it the shelf goes back to what is true, somebody says so in
 * words, and nothing that was written is thrown away: a why goes back in its
 * box, and a piece that could not be saved is kept on this device, where it
 * can be moved in later.
 */
export default function Keeping({
  handle,
  entries: kept,
  rooms: furnished,
  open: everyone,
  region,
  view,
  children,
}: {
  handle: string;
  entries: readonly Kept[];
  /** how they have the rooms of it, as far as the database knows */
  rooms: Rooms | undefined;
  open: boolean;
  region: string;
  view: "wall" | "list";
  /** the rest of the page, which can find all this through useKeeping */
  children: ReactNode;
}) {
  const router = useRouter();
  const [saving, start] = useTransition();
  /* A piece keeps the name it arrived under for as long as the page is open: it
     should not lose its place because the database gave it another. What the
     database calls it is what goes in an address, so that is kept as well. */
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  const base = useMemo(
    (): readonly Held[] =>
      names.size
        ? kept.map((e) => {
            const name = names.get(e.work.url);
            return name ? called(e, name) : e;
          })
        : kept,
    [kept, names],
  );
  const [entries, show] = useOptimistic(base, after);
  const [open, showOpen] = useOptimistic(everyone);
  const [form, setForm] = useState<(Begun & { key: number }) | null>(null);
  /** what there is to say, the first of it first. on the page that is the last thing that happened and no more */
  const [news, setNews] = useState<readonly News[]>([]);
  const [aloud, setAloud] = useState("");
  const [refused, setRefused] = useState<ReadonlyMap<string, Refused>>(new Map());
  const [landing, setLanding] = useState<Landing | null>(null);
  const [inside, setInside] = useState(false);
  /** the same, for whatever is still waiting for an answer that was asked for before they went in or came out */
  const isInside = useRef(false);
  const stepIn = useCallback((to: boolean) => {
    isInside.current = to;
    setInside(to);
  }, []);
  const held = useRef<HTMLElement | null>(null);
  const count = useRef(0);
  const next = () => (count.current += 1);
  /**
   * What is being put on the shelf, by the id it has until it is there, and the one it will have then: null if it never
   * gets there. Not by its name. That goes by the link, and with two of one link on their way, what became of the
   * second was taken for what had become of the first.
   */
  const coming = useRef(new Map<string, Promise<string | null>>());
  /** and what has been said about it since it was asked for: it may have been put on another shelf before there was an answer */
  const wished = useRef(new Map<string, Changed>());
  /** the order last asked for, by the names they have here. every change to it is made to this one, so whichever is saved last is saved whole */
  const order = useRef<readonly string[]>([]);
  /** and the piece it was asked for on account of, by its id */
  const mover = useRef("");

  /** Nobody can read a slip from in the room, so none of them takes the place of another until they are out of it. */
  const post = (one: News) => setNews((was) => (isInside.current ? [...was, one] : [one]));
  const tell = (words: string, rest: Omit<Partial<News>, "key" | "words"> = {}) => post({ key: next(), tone: "said", words, ...rest });
  /** `what` happened, because of `no`. and here is the way out of it */
  const trouble = (what: string, no: Extract<Answer<unknown>, { ok: false }>, act?: News["act"], about?: string) =>
    post({
      key: next(),
      tone: "problem",
      words: `${what} ${no.problem}`.trim(),
      ...(act ? { act } : {}),
      ...(about ? { about } : {}),
      // somebody who is signed in is sent on from the one, and can only sign out at the other
      door: no.why === "signed out" ? { to: `/signin?next=/${handle}`, label: "sign in" } : no.why === "somebody else" ? { to: "/account", label: "sign out" } : undefined,
    });
  const begin = (from: Begun = {}) => setForm({ ...from, key: next() });

  /**
   * It is not on its way any more. This is said in the same breath as what has
   * become of it: a moment apart, the piece and the draft of it were both
   * there, and then the piece was not, and whoever had it open in the room had
   * it shut in front of them and was told it was not on the shelf. If the
   * shelf has something else with that link, that is up there `instead`.
   */
  const giveUp = (id: string, instead?: Kept) =>
    start(() => {
      show({ do: "give up", id });
      if (instead) show({ do: "add", entry: instead });
    });

  /**
   * It could not be put on the shelf, so it goes on this device, with whatever
   * has been said about it since; and if not even that, back in the form.
   */
  const setAside = (id: string, asked: Link, no: Extract<Answer<unknown>, { ok: false }>) => {
    const link = { ...asked, ...wished.current.get(id) };
    wished.current.delete(id);
    // where it was put in the room goes with it, and is not left for whatever else may have its address
    const name = nameOf(id);
    giveUp(id);
    if (no.why === "refused") {
      passOn(name, null);
      trouble(`“${link.title}” was not added.`, no, { label: "open it again", run: () => begin({ link, problem: no.problem }) });
      // it may know something about the shelf that this page does not
      router.refresh();
      return;
    }
    const kept = keepDraft(handle, link);
    if (kept) {
      passOn(name, kept.work.id);
      const because = no.problem === DID_NOT ? "" : `${no.problem} `;
      trouble(`“${link.title}” did not save.`, { ...no, problem: `${because}it is on this device until it can.` });
    } else begin({ link, problem: no.problem });
  };

  /** Pieces on their way, each under the name it is going to keep. */
  const arrive = (links: readonly Link[]): Held[] => {
    const named = new Map(names);
    const all = links.map((link) => {
      const entry = arriving(link, next());
      // the same piece as a moment ago, taken off or not saved, is the same book
      const name = named.get(entry.work.url) ?? entry.work.id;
      named.set(entry.work.url, name);
      return { ...entry, work: { ...entry.work, id: name } };
    });
    setNames(named);
    return all;
  };

  /* In each of these, what is said straight away is said before the transition
     starts: anything set inside one waits for the server like everything else. */

  /** Ask for a piece to be put on, and remember that it has been: its order can be asked for before there is an id to ask by. */
  const put = (id: string, link: Link) => {
    const asked = answer(keep(handle, link));
    coming.current.set(id, asked.then((said) => (said.ok ? said.value.id : null)));
    return asked;
  };

  /**
   * Ask for the order last settled on. A piece still being saved has no id to
   * be put in order by, and used to be left out of it: it went back to the end
   * without a word after the page had said where it was. So it is waited for.
   */
  const arrange = async () => {
    const ids = await Promise.all(
      order.current.map((work) => {
        const id = now.current.entries.find((e) => e.work.id === work)?.id ?? null;
        return id && isPending({ id }) ? (coming.current.get(id) ?? null) : id;
      }),
    );
    return reorder(ids.filter((id) => id !== null));
  };

  /* ---------- the room ----------
     What is moved in there is written down in this browser first, and stays
     there until it is with the canon. So it is shown at once, it can be sent
     again if it is lost, and what cannot be sent, a draft's place, is with
     the draft. */
  const [rooms, showRooms] = useOptimistic(
    furnished,
    (was: Rooms | undefined, { building, moves }: { building: Building; moves: Moves }): Rooms => ({
      ...was,
      in: { ...was?.in, [building]: arranged(was?.in[building] ?? NOTHING_MOVED, moves) },
    }),
  );
  /** what this browser would not write down, by building: until it is with the canon there is only this */
  const unwritten = useRef(new Map<Building, Waiting>());
  const waitingIn = (building: Building): Waiting => unwritten.current.get(building) ?? loadWaiting(handle, building);
  const wait = (building: Building, waiting: Waiting) => {
    if (saveWaiting(handle, building, waiting)) unwritten.current.delete(building);
    else unwritten.current.set(building, waiting);
  };
  /** what the room is built with: the shelf, and then the drafts there are, less any that is on its way to the shelf. once that is there, it is no draft */
  const inRoom = (): readonly Held[] => {
    const drafts = loadDrafts(handle);
    const on: readonly Held[] = now.current.entries;
    return [
      ...on.map((e) => (e.draft && !drafts.some((d) => d.work.id === e.draft) ? { ...e, draft: undefined } : e)),
      ...drafts.filter((d) => !on.some((e) => e.draft === d.work.id)).map((d) => ({ ...d, id: d.work.id })),
    ];
  };
  /** what something on the shelf is called in the room, by its id */
  const nameOf = (id: string) => {
    const { entries } = now.current;
    return pieceNames(entries.map((e) => e.work.url))[entries.findIndex((e) => e.id === id)] ?? "";
  };
  /** Where a piece was put goes to it under the name it has from now on, or to nobody. */
  const passOn = (from: string, to: string | null) => {
    for (const building of BUILDINGS) {
      const all = waitingIn(building);
      if (Object.hasOwn(all.pieces, from)) wait(building, placeGoesTo(all, from, to));
    }
  };

  const sending = useRef(false);
  /** what was waited for, and never got to the shelf */
  const lost = useRef(new Set<string>());
  /** how many times something has been moved */
  const times = useRef(0);
  /** why it is not with the canon, once they have been told that it is not, and how many times something had been moved by then: tried again by itself, it says nothing it has said */
  const told = useRef<{ why: string; at: number } | null>(null);
  const again = useRef({ timer: 0, after: 0 });
  /**
   * Ask for everything that is waiting, in one go and one go at a time: what
   * is moved meanwhile goes in the next. Only what has been moved is sent.
   */
  const send = () => {
    if (sending.current) return;
    window.clearTimeout(again.current.timer);
    const on = new Map(now.current.entries.flatMap((e) => (lost.current.has(e.id) ? [] : [[pieceKey(e.work.url), e.id]])));
    // there is no room without anything on the shelf, and nothing to keep it with
    if (!on.size) return;
    const began = times.current;
    const lots = BUILDINGS.flatMap((building) => {
      const all = waitingIn(building);
      const { furniture, pieces, since, first } = all;
      // a draft is not on the shelf, and one that has been taken off it is not either
      const moves: Moves = { furniture, pieces: Object.fromEntries(Object.entries(pieces).filter(([name]) => on.has(name))) };
      return isNothing(moves) ? [] : [{ building, moves, since, first, ...asking(all, moves) }];
    });
    if (!lots.length) return;
    sending.current = true;
    start(async () => {
      for (const { building, moves, asked } of lots) {
        showRooms({ building, moves });
        wait(building, { ...waitingIn(building), asked });
      }
      // one that is still being saved has no name the server knows yet. if it never gets there it is a draft, and its place stays here with it
      const ids = new Map<string, string>();
      for (const name of lots.flatMap(({ moves }) => Object.keys(moves.pieces))) {
        const id = on.get(name)!;
        const known = isPending({ id }) ? await coming.current.get(id) : id;
        if (known) ids.set(name, known);
        else lost.current.add(id);
      }
      const sent = lots
        .map(({ moves, ...lot }) => ({ ...lot, moves: { ...moves, pieces: Object.fromEntries(Object.entries(moves.pieces).filter(([name]) => ids.has(name))) } }))
        .filter(({ moves }) => !isNothing(moves));
      if (!sent.length) {
        sending.current = false;
        return now.current.send();
      }
      const last = sent.reduce((a, b) => ((b.since ?? 0) > (a.since ?? 0) ? b : a));
      const byEntry = ({ furniture, pieces }: Moves): Moves => ({ furniture, pieces: Object.fromEntries(Object.entries(pieces).flatMap(([name, place]) => (ids.has(name) ? [[ids.get(name)!, place]] : []))) });
      const said = await answer(
        furnishRooms(handle, {
          in: Object.fromEntries(
            sent.map(({ building, moves, first, over, asked }) => [
              building,
              { ...byEntry(moves), ...(first ? { first } : {}), ...(isNothing(over) ? {} : { over: byEntry(over), asked: asked.map(byEntry) }) },
            ]),
          ),
          ...(last.since ? { last: last.building } : {}),
        }),
      );
      sending.current = false;
      if (!said.ok) {
        // moved again since: that is asked for along with this, and there is one answer to them both
        if (times.current !== began) return now.current.send();
        if (said.why === "lost") {
          again.current.after = Math.min(AGAIN.most, again.current.after * 2 || AGAIN.first);
          again.current.timer = window.setTimeout(() => now.current.send(), again.current.after);
        }
        if (told.current?.why === said.problem && told.current.at === began) return;
        told.current = { why: said.problem, at: began };
        forgive(ROOM);
        const where = unwritten.current.size
          ? "what you moved in the room is not with your canon yet, and this browser will not keep it: it is like that until you leave."
          : "what you moved in the room is in this browser, and not with your canon yet.";
        return trouble(where, { ...said, problem: said.problem === DID_NOT ? "" : said.problem }, { label: "try again", run: () => ((told.current = { why: "", at: began }), now.current.send()) }, ROOM);
      }
      for (const { building, moves } of sent) wait(building, without(waitingIn(building), moves, said.value.includes(building)));
      const late = sent.filter((lot) => said.value.includes(lot.building));
      const words = late.length
        ? late.every((lot) => lot.first)
          ? LATE
          : ELSEWHERE
        : sent.some((lot) => lot.first)
          ? "how you had your room in this browser is kept with your canon now. it is like that for whoever comes in."
          : told.current
            ? "what you moved in the room is with your canon now."
            : null;
      again.current.after = 0;
      told.current = null;
      forgive(ROOM);
      if (words) tell(words, { about: ROOM });
      now.current.send();
    });
  };

  const hearers = useRef(new Set<() => void>());
  /** goes up when another tab has moved something */
  const [heard, hear] = useState(0);
  // before anything else can happen: left for a moment, it was told once they had moved the next thing, and took that for somebody else's doing
  useLayoutEffect(() => hearers.current.forEach((tell) => tell()), [rooms, heard]);
  /** The same one for as long as the page is open: what it says is always as of now. */
  const [room] = useState((): Keeps => {
    const kept = (building: Building) => now.current.rooms?.in[building] ?? NOTHING_MOVED;
    const load = (building: Building) => asInRoom(arranged(kept(building), now.current.waitingIn(building)), now.current.inRoom());
    return {
      bare: () => NOTHING_MOVED,
      load,
      save: (building, to, was) => {
        const list = now.current.inRoom();
        now.current.wait(building, waitFor(now.current.waitingIn(building), difference(asWritten(was, list), asWritten(to, list)), kept(building), Date.now()));
        times.current += 1;
        now.current.send();
        // if it does not get there, that is said when it is known
        return true;
      },
      onElsewhere: (building, tell) => {
        const hearing = () => tell(load(building));
        hearers.current.add(hearing);
        return () => void hearers.current.delete(hearing);
      },
    };
  });

  /* Back at a page there was something waiting for. What has been moved from somewhere else since is not where it was when
     it was moved in here, and stays where it is. And what is here from before it could be kept anywhere else, or from
     somebody who was not signed in, goes to the canon if there is nothing kept there for that building; if there is, that is
     how the room is, and only where a draft was put is any use. */
  const comeBack = () => {
    let [elsewhere, late] = [false, false];
    for (const building of BUILDINGS) {
      const known = now.current.rooms?.in[building];
      const [kept, all, here] = [known ?? NOTHING_MOVED, waitingIn(building), asWritten(loadMoves(handle, building), inRoom())];
      const on = new Set(now.current.entries.map((e) => pieceKey(e.work.url)));
      const forCanon = ({ furniture, pieces }: Moves): Moves => ({ furniture, pieces: Object.fromEntries(Object.entries(pieces).filter(([name]) => on.has(name))) });
      let left = stillToGo(all, kept);
      // a draft that has been thrown away has no place to go to
      for (const name of Object.keys(left.pieces)) if (isDrafts(name) && !inRoom().some((e) => e.work.id === name)) left = placeGoesTo(left, name, null);
      elsewhere ||= !isNothing(forCanon(difference(arranged(kept, left), arranged(kept, all))));
      if (!isNothing(here)) {
        const drafts: Moves = { furniture: {}, pieces: Object.fromEntries(Object.entries(here.pieces).filter(([name]) => isDrafts(name))) };
        const taken = known || !isNothing(forCanon(left));
        left = taken ? { ...left, ...both(left, drafts) } : { ...both(left, here), first: true };
        late ||= taken && !isNothing(difference(kept, arranged(kept, forCanon(here))));
        saveMoves(handle, building, NOTHING_MOVED);
      }
      if (left !== all) wait(building, left);
    }
    if (elsewhere) tell(ELSEWHERE);
    else if (late) tell(LATE);
  };
  const comingBack = useRef(comeBack);
  comingBack.current = comeBack;

  useEffect(() => {
    comingBack.current();
    const online = () => now.current.send();
    window.addEventListener("online", online);
    const stop = BUILDINGS.map((building) =>
      onWaitingElsewhere(handle, building, (left, had) => {
        // what is not waiting any more is with the canon, and this page is from before it was
        const gone = less(had, left);
        if (!isNothing(gone))
          start(() => {
            showRooms({ building, moves: gone });
            router.refresh();
          });
        hear((n) => n + 1);
      }),
    );
    const { current: tries } = again;
    return () => {
      window.clearTimeout(tries.timer);
      window.removeEventListener("online", online);
      stop.forEach((leave) => leave());
    };
  }, [handle, router, showRooms]);

  /* What is on the shelf is what there is to keep anything with, and what is moved is kept with. A piece that was being
     taken off when it was time to ask again, and then was not, was not asked about again until something else was moved. */
  const shelved = entries.map((e) => e.id).join();
  useEffect(() => now.current.send(), [shelved]);

  /** Did it never get there? Then that has been said, and what there is of it is on this device. */
  const isLost = async (id: string) => isPending({ id }) && (await coming.current.get(id)) === null;

  const add = (link: Link) => {
    const [entry] = arrive([link]);
    if (!entry) return null;
    // unless it is news from in the room, where nobody has been able to read it yet
    if (!inside) setNews([]);
    setLanding({ work: entry.work.id, arrives: true });
    start(async () => {
      show({ do: "add", entry });
      const said = await put(entry.id, link);
      if (!said.ok) return setAside(entry.id, link, said);
    });
    return entry;
  };

  const takeOff = (entry: Kept) => {
    const work = entry.work.id;
    const name = pieceKey(entry.work.url);
    // its place goes with it, and is needed if it is put back
    const stood = BUILDINGS.flatMap((building) => {
      const place = room.load(building).pieces[name];
      return place ? [[building, place] as const] : [];
    });
    tell(`“${entry.work.title}” is off the shelf.`, { act: { label: "put it back", run: () => now.current.putBack(entry, entries, stood) } });
    start(async () => {
      show({ do: "take off", work });
      const said = await answer(remove(entry.id));
      if (!said.ok) trouble(`“${entry.work.title}” is still on the shelf.`, said, { label: "try again", run: () => now.current.takeOff(entry) });
    });
  };

  /** `then` is the shelf as it was when it came off, and `stood` where it was in the rooms */
  const putBack = (entry: Kept, then: readonly Kept[], stood: readonly (readonly [Building, Place])[]) => {
    const work = entry.work.id;
    const link = newLinkSchema.parse(linkFrom(entry));
    const works = returned(entries, entry, then);
    // it will be a new entry for the same work. until there is one there is nothing to change about it
    const { id } = arriving(link, next());
    setNews([]);
    setLanding({ work, arrives: true });
    for (const [building, place] of stood) {
      const all = waitingIn(building);
      wait(building, { ...all, ...both(all, { furniture: {}, pieces: { [pieceKey(entry.work.url)]: place } }) });
    }
    start(async () => {
      show({ do: "add", entry: { ...entry, id } });
      show({ do: "order", works });
      order.current = works;
      mover.current = id;
      const back = await put(id, link);
      if (!back.ok) return setAside(id, link, back);
      const said = await answer(arrange());
      if (!said.ok) trouble(`“${entry.work.title}” is back, but at the end of its shelf.`, said);
    });
  };

  const move = (entry: Kept, to: number, pressed?: HTMLElement) => {
    const works = moved(entries, entry.work.id, to);
    if (works.every((work, i) => work === entries[i]?.work.id)) return;
    held.current = pressed ?? null;
    const place = placeOf(after(entries, { do: "order", works }), entry.work.id);
    if (place) setAloud(`“${entry.work.title}” is now number ${inWords(place.at + 1)} of ${inWords(place.of)}.`);
    start(async () => {
      show({ do: "order", works });
      order.current = works;
      mover.current = entry.id;
      const said = await answer(arrange());
      if (!said.ok) {
        // it never got to the shelf, so it is a draft, on the one it was put on: nothing is back where it was, or could be tried again
        if (await isLost(entry.id)) return setAloud("");
        // something has been moved since, and that was asked for with this in it: it is not back, and if that is lost too it
        // says so. unless that is one that never got there, and has nothing to say about the rest of the shelf
        if (order.current !== works && !(await isLost(mover.current))) return;
        setAloud("");
        trouble(`“${entry.work.title}” is back where it was.`, said, { label: "try again", run: () => now.current.move(entry, to) });
      } else if (said.value.includes(entry.id)) {
        // taken off in another tab. the rest of what this page knows is as old as that, and has come back with the answer
        setAloud("");
        trouble(`“${entry.work.title}” has not moved.`, { ok: false, problem: "that piece is not on your shelf any more.", why: "refused" });
      }
    });
  };

  const forgive = (work: string) => {
    setRefused((was) => {
      const left = new Map(was);
      left.delete(work);
      return left;
    });
    setNews((now) => (now.some((one) => one.about === work) ? now.filter((one) => one.about !== work) : now));
  };

  const say: Keep["say"] = (entry, to) => {
    const work = entry.work.id;
    forgive(work);
    // on another shelf now, and out of it there too
    if (to.weight !== undefined) setLanding({ work, arrives: false });
    const there = now.current.entries.find((e) => e.work.id === work) ?? entry;
    const pending = isPending(there);
    if (pending) wished.current.set(there.id, { ...wished.current.get(there.id), ...to });
    start(async () => {
      show({ do: "say", work, to });
      /* One that is still being saved is waited for: by the name it has here the
         server has never heard of it, and what was said about it was lost. If it
         never gets there, this has gone on to the device along with it. */
      const id = pending ? ((await coming.current.get(there.id)) ?? null) : there.id;
      if (id === null) return;
      // it is asked for here, and that is the end of it: remembered, it was laid over whatever was said about the piece later
      wished.current.delete(there.id);
      const said = await answer(edit(id, to, to.why === undefined ? undefined : entry.why));
      if (said.ok) return;
      setRefused((all) => {
        /* The change before this one can have been lost too, and this was made to that: to words that never got to the
           shelf. So it is a change from what was there before them both, and both are still to be made. Taken by
           itself, it was told when it was saved again that somebody had changed it somewhere else, and the paper
           picked the first time was left behind. */
        const first = all.get(work);
        const had = first?.was ?? entry;
        return new Map(all).set(work, {
          was: { ...had, why: said.now ?? had.why },
          to: { ...first?.to, ...to },
          problem: first && said.now === first.was.why ? DID_NOT : said.problem,
          signedOut: said.why === "signed out",
        });
      });
      const look = () => setLanding({ work, arrives: false });
      // it is not fetched from under somebody writing in another one: that took the keyboard, and the rest of their
      // sentence went in here. and from under the form or in the room nobody would know it had been
      if (isAway(anchorOf(entry)))
        trouble(`what you changed about “${entry.work.title}” is not on the shelf.`, said, { label: "show me", run: () => (setForm(null), look()) }, work);
      else look();
    });
  };
  // it was changed in one tab and taken off in another: the words have nowhere to go back to, so they are shown
  const orphan = [...refused].find(([work]) => !entries.some((e) => e.work.id === work));

  const letIn = (to: boolean) =>
    start(async () => {
      showOpen(to);
      const said = await answer(openTo(handle, to));
      if (!said.ok)
        trouble(to ? "it is still closed." : "it is still open to anyone with the link.", said, { label: "try again", run: () => letIn(to) });
    });

  const bringIn: Keep["bringIn"] = (drafts) =>
    new Promise((resolve) => {
      const one = drafts.length === 1;
      const problems = new Map<string, string>();
      const ready: { draft: Draft; link: Link }[] = [];
      for (const draft of drafts.slice(0, 200)) {
        const link = newLinkSchema.safeParse(linkFrom(draft));
        if (link.success) ready.push({ draft, link: link.data });
        else problems.set(draft.work.id, link.error.issues[0]?.message ?? "this one cannot be read.");
      }
      const links = ready.map((r) => r.link);
      const all = arrive(links).map((entry, i): Held => ({ ...entry, draft: ready[i]!.draft.work.id }));
      start(async () => {
        for (const entry of all) show({ do: "add", entry });
        const asked = answer(moveIn(handle, links)).then((said) => {
          const came = said.ok ? said.value : [];
          return { said, there: new Map(came.map(({ index, kept }) => [index, kept])), ...movedIn(links, came) };
        });
        // one that was there already with other words is not this one, and what is said about this one is not said about that
        for (const [i, { id }] of all.entries()) coming.current.set(id, asked.then(({ made, there }) => (made.includes(i) && there.get(i)?.id) || null));
        const { said, there, made, stays } = await asked;
        // what stays a draft is one with whatever has been said about it since
        for (const [i, { id, work }] of all.entries()) {
          if (made.includes(i)) continue;
          const to = wished.current.get(id);
          wished.current.delete(id);
          if (to && ready[i]) changeDraft(ready[i].draft, to);
          const kept = there.get(i);
          giveUp(id, kept ? called(kept, work.id) : undefined);
        }
        if (said.ok) {
          for (const [i, words] of stays) if (ready[i]) problems.set(ready[i].draft.work.id, words);
          // each from under the handle it was added on, and only what is really on the shelf
          dropDrafts(made.flatMap((i) => ready[i]?.draft ?? []));
          for (const i of made) if (ready[i]?.draft.on === handle) passOn(ready[i].draft.work.id, pieceKey(ready[i].link.url));
          const words = sayMoved(made.length, drafts.length);
          if (words) tell(words);
          // and where any of them stood in the room, now that there is somewhere to keep it
          now.current.send();
        } else {
          /* The page stays as it is: asked for again, it would come back as a stranger's if they have been signed
             out, or not at all if there is no network. If some made it before it stopped, moving them in again
             finds them there already. */
          trouble(one ? "it is still on this device." : "they are still on this device.", said);
        }
        resolve(problems);
      });
    });

  const value: Keep = { handle, entries, open, letIn, begin, add, say, move, takeOff, bringIn, room, stepIn, news: news.at(-1), refused, forgive };

  /* A slip is pressed seconds after it was made, and what it does is done to the
     shelf as it is by then. Done to the one it was made with, "put it back" and
     "try again" undid whatever had been moved in between. */
  const now = useRef({ entries, rooms, move, takeOff, putBack, send, wait, waitingIn, inRoom });
  now.current = { entries, rooms, move, takeOff, putBack, send, wait, waitingIn, inRoom };

  // it looks done before it is, so somebody leaving in between is asked to wait
  useEffect(() => {
    if (!saving) return;
    const wait = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", wait);
    return () => window.removeEventListener("beforeunload", wait);
  }, [saving]);

  usePasted(begin);

  const [first] = news;
  // one at a time, and each says which piece it is about: a slip that only says something did not save is no use to anybody
  const slip = first ? (
    <Slip key={first.key} news={first} onDone={() => setNews((now) => now.filter((one) => one !== first))} />
  ) : orphan ? (
    <Slip
      key={orphan[0]}
      news={{
        key: 0,
        tone: "problem",
        words: `what you changed about “${orphan[1].was.work.title}” is not on the shelf. ${orphan[1].problem}${orphan[1].to.why ? ` what you wrote was: “${orphan[1].to.why}”` : ""}`,
      }}
      onDone={() => forgive(orphan[0])}
    />
  ) : null;

  return (
    <KeepingContext.Provider value={value}>
      {children}
      <div id="canon-view" data-saving={saving || undefined}>
        <OwnShelf region={region} view={view} landing={landing} held={held} />
      </div>
      <p className="sr-only" role="status">
        {aloud}
      </p>
      {form ? (
        <AddLinkForm
          key={form.key}
          from={form.link}
          problem={form.problem}
          onSave={(link) => {
            add(link);
            return true;
          }}
          onClose={() => setForm(null)}
          // nothing under the form can be seen or heard, so while it is up this is where the news goes
          news={slip}
        />
      ) : null}
      {/* nor can anything on the page from in the room, so it is said on the way out: its nine seconds start then */}
      <div className={styles.tray} aria-live="polite">
        {form || inside ? null : slip}
      </div>
    </KeepingContext.Provider>
  );
}

/** Is somebody in the form or the room, or in the middle of writing in a piece that is not this one? */
function isAway(besides: string): boolean {
  if (document.querySelector("dialog[open], [data-canon-room]")) return true;
  const box = document.activeElement?.closest("#canon-view :is(input, textarea, select)");
  return !!box && !document.getElementById(besides)?.contains(box);
}
