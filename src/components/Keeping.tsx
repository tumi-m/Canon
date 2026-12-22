"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useOptimistic, useRef, useState, useTransition, type ReactNode } from "react";
import { edit, keep, moveIn, open as openTo, remove, reorder, type Outcome } from "@/app/[handle]/actions";
import { dropDrafts, newLinkSchema, type Draft } from "@/lib/drafts";
import { after, anchorOf, arriving, asKept, isPending, linkFrom, moved, movedIn, placeOf, returned, sayMoved, type Held } from "@/lib/keeping";
import { addressIn } from "@/lib/links";
import { inWords } from "@/lib/runtime";
import { linkSchema } from "@/lib/schema";
import type { Kept, Link } from "@/lib/shelf";
import { AddLinkForm, keepDraft } from "./AddLink";
import type { Landing } from "./OwnShelf";
import { KeepingContext, type Begun, type Keeping as Keep, type Refused } from "./useKeeping";
import controls from "./controls.module.css";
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

type News = {
  /** a new one every time, even if it says the same as the last */
  key: number;
  tone: "said" | "problem";
  words: string;
  /** what to do about it */
  act?: { label: string; run: () => void };
  signIn?: boolean;
  /** the piece whose change did not save: once that is settled there is nothing left to say */
  about?: string;
};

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
  const [news, setNews] = useState<News | null>(null);
  const [aloud, setAloud] = useState("");
  const [refused, setRefused] = useState<ReadonlyMap<string, Refused>>(new Map());
  const [landing, setLanding] = useState<Landing | null>(null);
  const [inside, stepIn] = useState(false);
  const held = useRef<HTMLElement | null>(null);
  const count = useRef(0);
  const next = () => (count.current += 1);
  /** what is being put on the shelf, by the name it has here, and the id it will have there: null if it never gets there */
  const coming = useRef(new Map<string, Promise<string | null>>());
  /** the order last asked for, by those names. every change to it is made to this one, so whichever is saved last is saved whole */
  const order = useRef<readonly string[]>([]);

  const tell = (words: string, rest: Omit<Partial<News>, "key" | "words"> = {}) =>
    setNews({ key: next(), tone: "said", words, ...rest });
  /** `what` happened, because of `no`. and here is the way out of it */
  const trouble = (what: string, no: Extract<Answer<unknown>, { ok: false }>, act?: News["act"], about?: string) =>
    setNews({
      key: next(),
      tone: "problem",
      words: `${what} ${no.problem}`.trim(),
      ...(act ? { act } : {}),
      ...(about ? { about } : {}),
      signIn: no.why === "signed out",
    });
  const begin = (from: Begun = {}) => setForm({ ...from, key: next() });

  /** It could not be put on the shelf, so it goes on this device; and if not even that, back in the form. */
  const setAside = (link: Link, no: Extract<Answer<unknown>, { ok: false }>) => {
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
    if (!entry) return;
    // unless it is news from in the room, where nobody has been able to read it yet
    if (!inside) setNews(null);
    setLanding({ work: entry.work.id, arrives: true });
    start(async () => {
      show({ do: "add", entry });
      const said = await put(entry.work.id, link);
      if (!said.ok) return setAside(link, said);
      const differs = asKept(link, said.value);
      if (differs) tell(differs);
    });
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
    setNews(null);
    setLanding({ work, arrives: true });
    start(async () => {
      // it will be a new entry for the same work. until there is one there is nothing to change about it
      show({ do: "add", entry: { ...entry, id: arriving(link, next()).id } });
      show({ do: "order", works });
      order.current = works;
      const back = await put(work, link);
      if (!back.ok) return setAside(link, back);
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
    setNews((now) => (now?.about === work ? null : now));
  };

  const say: Keep["say"] = (entry, to) => {
    const work = entry.work.id;
    forgive(work);
    // on another shelf now, and out of it there too
    if (to.weight !== undefined) setLanding({ work, arrives: false });
    start(async () => {
      show({ do: "say", work, to });
      const said = await answer(edit(entry.id, to, to.why === undefined ? undefined : entry.why));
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

  const value: Keep = { handle, entries, open, letIn, begin, add, say, move, takeOff, bringIn, stepIn, refused, forgive };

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

  /* The page says "paste a link", so pasting one anywhere on it does what it says. */
  const beginNow = useRef(begin);
  beginNow.current = begin;
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const at = e.target instanceof Element ? e.target : null;
      if (at?.closest("input, textarea, select, dialog, [contenteditable]") || document.querySelector("dialog[open], [data-canon-room]")) return;
      const text = e.clipboardData?.getData("text") ?? "";
      const url = addressIn(text);
      // any link, and not only one that can be kept: the form says what is wrong with it. turned away here, pasting it did nothing and said nothing
      if (/https?:\/\//i.test(text) && linkSchema.safeParse(url).success) beginNow.current({ link: { url } });
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, []);

  const slip = orphan ? (
    <Slip
      key={orphan[0]}
      news={{ key: 0, tone: "problem", words: orphan[1].to.why ? `${orphan[1].problem} what you wrote was: “${orphan[1].to.why}”` : orphan[1].problem }}
      handle={handle}
      onDone={() => forgive(orphan[0])}
    />
  ) : news ? (
    <Slip key={news.key} news={news} handle={handle} onDone={() => setNews((now) => (now === news ? null : now))} />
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

/** Long enough to read it and change your mind. */
const LINGERS = 9_000;

/** What just happened, on a slip of paper, with the way back from it. */
function Slip({ news, handle, onDone }: { news: News; handle: string; onDone: () => void }) {
  const slip = useRef<HTMLDivElement>(null);
  const act = useRef<HTMLButtonElement>(null);
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    // what was pressed may have gone with the piece it was about, and then the keyboard is nowhere
    if (document.activeElement === document.body) act.current?.focus({ preventScroll: true });
    if (news.tone === "problem") return;
    let timer = window.setTimeout(function away() {
      // not from under somebody's hand
      if (slip.current?.matches(":hover, :has(:focus-visible)")) timer = window.setTimeout(away, 2_000);
      else done.current();
    }, LINGERS);
    return () => window.clearTimeout(timer);
  }, [news]);

  return (
    <div ref={slip} className={`${styles.slip} ${news.tone === "problem" ? styles.trouble : ""}`} role={news.tone === "problem" ? "alert" : undefined}>
      <p>{news.words}</p>
      <div className={styles.acts}>
        {news.signIn ? (
          // in another tab, so that whatever is on this page is still here afterwards
          <a href={`/signin?next=/${handle}`} target="_blank" rel="noopener">
            sign in, in a new tab
          </a>
        ) : null}
        {news.act ? (
          <button
            ref={act}
            type="button"
            className={controls.plain}
            onClick={() => {
              done.current();
              news.act?.run();
            }}
          >
            {news.act.label}
          </button>
        ) : null}
        {news.tone === "problem" ? (
          <button type="button" className={controls.plain} onClick={() => done.current()}>
            all right
          </button>
        ) : null}
      </div>
    </div>
  );
}
