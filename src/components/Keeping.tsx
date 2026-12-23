"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useOptimistic, useRef, useState, useTransition, type ReactNode } from "react";
import { edit, keep, moveIn, open as openTo, remove, reorder, type Outcome } from "@/app/[handle]/actions";
import { dropDrafts, newLinkSchema, type Draft } from "@/lib/drafts";
import { after, anchorOf, arriving, asKept, isPending, linkFrom, moved, movedIn, placeOf, returned, sayMoved, type Changed, type Held } from "@/lib/keeping";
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

type Answer<T> = { ok: true; value: T } | { ok: false; problem: string; why: "refused" | "signed out" | "lost"; now?: string | undefined };

const DID_NOT = "that did not save.";

/** An answer whatever happens, including nothing: the network can be gone, and so can the server. */
async function answer<T>(asking: Promise<Outcome<T>>): Promise<Answer<T>> {
  try {
    const said = await asking;
    return said.ok ? said : { ok: false, problem: said.problem, why: said.signedOut ? "signed out" : "refused", now: said.now };
  } catch {
    const offline = typeof navigator !== "undefined" && !navigator.onLine;
    return { ok: false, problem: offline ? "you seem to be offline." : DID_NOT, why: "lost" };
  }
}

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
  open: everyone,
  region,
  view,
  children,
}: {
  handle: string;
  entries: readonly Kept[];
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
            return name ? { ...e, anchor: e.work.id, work: { ...e.work, id: name } } : e;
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
  /** what is being put on the shelf, by the name it has here, and the id it will have there: null if it never gets there */
  const coming = useRef(new Map<string, Promise<string | null>>());
  /** and what has been said about it since it was asked for: it may have been put on another shelf before there was an answer */
  const wished = useRef(new Map<string, Changed>());
  /** the order last asked for, by those names. every change to it is made to this one, so whichever is saved last is saved whole */
  const order = useRef<readonly string[]>([]);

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
      signIn: no.why === "signed out" ? `/signin?next=/${handle}` : undefined,
    });
  const begin = (from: Begun = {}) => setForm({ ...from, key: next() });

  /**
   * It could not be put on the shelf, so it goes on this device, with whatever
   * has been said about it since; and if not even that, back in the form.
   */
  const setAside = (work: string, asked: Link, no: Extract<Answer<unknown>, { ok: false }>) => {
    const link = { ...asked, ...wished.current.get(work) };
    wished.current.delete(work);
    if (no.why === "refused") {
      trouble(`“${link.title}” was not added.`, no, { label: "open it again", run: () => begin({ link, problem: no.problem }) });
      // it may know something about the shelf that this page does not
      router.refresh();
    } else if (keepDraft(handle, link)) {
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
  const put = (work: string, link: Link) => {
    const asked = answer(keep(link));
    coming.current.set(work, asked.then((said) => (said.ok ? said.value.id : null)));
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
        const id = now.current.entries.find((e) => e.work.id === work)?.id;
        return id && !isPending({ id }) ? id : (coming.current.get(work) ?? null);
      }),
    );
    return reorder(ids.filter((id) => id !== null));
  };

  const add = (link: Link) => {
    const [entry] = arrive([link]);
    if (!entry) return null;
    // unless it is news from in the room, where nobody has been able to read it yet
    if (!inside) setNews([]);
    setLanding({ work: entry.work.id, arrives: true });
    start(async () => {
      show({ do: "add", entry });
      const said = await put(entry.work.id, link);
      if (!said.ok) return setAside(entry.work.id, link, said);
      wished.current.delete(entry.work.id);
      const differs = asKept(link, said.value);
      if (differs) tell(differs);
    });
    return entry;
  };

  const takeOff = (entry: Kept) => {
    const work = entry.work.id;
    tell(`“${entry.work.title}” is off the shelf.`, { act: { label: "put it back", run: () => now.current.putBack(entry, entries) } });
    start(async () => {
      show({ do: "take off", work });
      const said = await answer(remove(entry.id));
      if (!said.ok) trouble(`“${entry.work.title}” is still on the shelf.`, said, { label: "try again", run: () => now.current.takeOff(entry) });
    });
  };

  /** `then` is the shelf as it was when it came off */
  const putBack = (entry: Kept, then: readonly Kept[]) => {
    const work = entry.work.id;
    const link = newLinkSchema.parse(linkFrom(entry));
    const works = returned(entries, entry, then);
    setNews([]);
    setLanding({ work, arrives: true });
    start(async () => {
      // it will be a new entry for the same work. until there is one there is nothing to change about it
      show({ do: "add", entry: { ...entry, id: arriving(link, next()).id } });
      show({ do: "order", works });
      order.current = works;
      const back = await put(work, link);
      if (!back.ok) return setAside(work, link, back);
      wished.current.delete(work);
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
      const said = await answer(arrange());
      if (!said.ok) {
        // something has been moved since, and that was asked for with this in it: it is not back, and if that is lost too it says so
        if (order.current !== works) return;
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
    if (pending) wished.current.set(work, { ...wished.current.get(work), ...to });
    start(async () => {
      show({ do: "say", work, to });
      /* One that is still being saved is waited for: by the name it has here the
         server has never heard of it, and what was said about it was lost. If it
         never gets there, this has gone on to the device along with it. */
      const id = pending ? ((await coming.current.get(work)) ?? null) : there.id;
      if (id === null) return;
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
      const said = await answer(openTo(to));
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
      const all = arrive(links);
      start(async () => {
        for (const entry of all) show({ do: "add", entry });
        const asked = answer(moveIn(links));
        for (const [i, { work }] of all.entries())
          coming.current.set(work.id, asked.then((said) => (said.ok ? (said.value.find(({ index }) => index === i)?.kept?.id ?? null) : null)));
        const said = await asked;
        if (said.ok) {
          const { made, stays, differs } = movedIn(links, said.value);
          for (const [i, words] of stays) if (ready[i]) problems.set(ready[i].draft.work.id, words);
          // each from under the handle it was added on, and only what is really on the shelf
          dropDrafts(made.flatMap((i) => ready[i]?.draft ?? []));
          const words = sayMoved(made.length, drafts.length, differs);
          if (words) tell(words);
        } else {
          /* The page stays as it is: asked for again, it would come back as a stranger's if they have been signed
             out, or not at all if there is no network. If some made it before it stopped, moving them in again
             finds them there already. */
          trouble(one ? "it is still on this device." : "they are still on this device.", said);
        }
        resolve(problems);
      });
    });

  const value: Keep = { handle, entries, open, letIn, begin, add, say, move, takeOff, bringIn, stepIn, news: news.at(-1), refused, forgive };

  /* A slip is pressed seconds after it was made, and what it does is done to the
     shelf as it is by then. Done to the one it was made with, "put it back" and
     "try again" undid whatever had been moved in between. */
  const now = useRef({ entries, move, takeOff, putBack });
  now.current = { entries, move, takeOff, putBack };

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
