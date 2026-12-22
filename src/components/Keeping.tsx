"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useOptimistic, useRef, useState, useTransition, type ReactNode } from "react";
import { edit, keep, moveIn, open as openTo, remove, reorder, type Outcome } from "@/app/[handle]/actions";
import { loadDrafts, newLinkSchema, saveDrafts } from "@/lib/drafts";
import { after, arriving, asKept, isPending, linkFrom, moved, placeOf } from "@/lib/keeping";
import { addressIn } from "@/lib/links";
import { inWords } from "@/lib/runtime";
import { linkSchema, type Entry } from "@/lib/schema";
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
     should not lose its place because the database gave it another. */
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  const base = useMemo(
    () =>
      names.size
        ? kept.map((e) => {
            const name = names.get(e.work.url);
            return name ? { ...e, work: { ...e.work, id: name } } : e;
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
  const held = useRef<HTMLElement | null>(null);
  const count = useRef(0);
  const next = () => (count.current += 1);

  const tell = (words: string, rest: Omit<Partial<News>, "key" | "words"> = {}) =>
    setNews({ key: next(), tone: "said", words, ...rest });
  /** `what` happened, because of `no`. and here is the way out of it */
  const trouble = (what: string, no: Extract<Answer<unknown>, { ok: false }>, act?: News["act"]) =>
    setNews({
      key: next(),
      tone: "problem",
      words: `${what} ${no.problem}`.trim(),
      ...(act ? { act } : {}),
      signIn: no.why === "signed out",
    });
  const begin = (from: Begun = {}) => setForm({ ...from, key: next() });
  const idOf = (work: string) => entries.find((e) => e.work.id === work)?.id;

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
  const arrive = (links: readonly Link[]): Kept[] => {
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

  const add = (link: Link) => {
    const [entry] = arrive([link]);
    if (!entry) return;
    setNews(null);
    setLanding({ work: entry.work.id, arrives: true });
    start(async () => {
      show({ do: "add", entry });
      const said = await answer(keep(link));
      if (!said.ok) return setAside(link, said);
      const differs = asKept(link, said.value);
      if (differs) tell(differs);
    });
  };

  const takeOff = (entry: Kept) => {
    const work = entry.work.id;
    const order = entries.map((e) => e.work.id);
    tell(`“${entry.work.title}” is off the shelf.`, { act: { label: "put it back", run: () => putBack(entry, order) } });
    start(async () => {
      show({ do: "take off", work });
      const said = await answer(remove(entry.id));
      if (!said.ok) trouble(`“${entry.work.title}” is still on the shelf.`, said, { label: "try again", run: () => takeOff(entry) });
    });
  };

  const putBack = (entry: Kept, order: readonly string[]) => {
    const work = entry.work.id;
    const link = newLinkSchema.parse(linkFrom(entry));
    setNews(null);
    setLanding({ work, arrives: true });
    start(async () => {
      // it will be a new entry for the same work. until there is one there is nothing to change about it
      show({ do: "add", entry: { ...entry, id: arriving(link, next()).id } });
      show({ do: "order", works: order });
      const back = await answer(keep(link));
      if (!back.ok) return setAside(link, back);
      const ids = order.flatMap((name) => (name === work ? back.value.id : (idOf(name) ?? [])));
      const said = await answer(reorder(ids));
      if (!said.ok) trouble(`“${entry.work.title}” is back, but at the end of its shelf.`, said);
    });
  };

  const move = (entry: Kept, to: number, pressed?: HTMLElement) => {
    const works = moved(entries, entry.work.id, to);
    if (works.every((work, i) => work === entries[i]?.work.id)) return;
    const ids = works.flatMap((work) => {
      const id = idOf(work);
      return id && !isPending({ id }) ? id : [];
    });
    held.current = pressed ?? null;
    setAloud(`“${entry.work.title}” is now number ${inWords(to + 1)} of ${inWords(placeOf(entries, entry.work.id)?.of ?? 0)}.`);
    start(async () => {
      show({ do: "order", works });
      const said = await answer(reorder(ids));
      if (!said.ok) {
        setAloud("");
        trouble(`“${entry.work.title}” is back where it was.`, said, { label: "try again", run: () => move(entry, to) });
      } else if (said.value.includes(entry.id)) {
        // taken off in another tab. the rest of what this page knows is as old as that, and has come back with the answer
        setAloud("");
        trouble(`“${entry.work.title}” has not moved.`, { ok: false, problem: "that piece is not on your shelf any more.", why: "refused" });
      }
    });
  };

  const forgive = (work: string) =>
    setRefused((was) => {
      const left = new Map(was);
      left.delete(work);
      return left;
    });

  const say: Keep["say"] = (entry, to) => {
    const work = entry.work.id;
    forgive(work);
    // on another shelf now, and out of it there too
    if (to.weight !== undefined) setLanding({ work, arrives: false });
    start(async () => {
      show({ do: "say", work, to });
      const said = await answer(edit(entry.id, to, to.why === undefined ? undefined : entry.why));
      if (said.ok) return;
      const was = { ...entry, why: said.now ?? entry.why };
      setRefused((all) => new Map(all).set(work, { was, to, problem: said.problem, signedOut: said.why === "signed out" }));
      setLanding({ work, arrives: false });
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
      const ready: { draft: Entry; link: Link }[] = [];
      for (const draft of drafts.slice(0, 200)) {
        const link = newLinkSchema.safeParse(linkFrom(draft));
        if (link.success) ready.push({ draft, link: link.data });
        else problems.set(draft.work.id, link.error.issues[0]?.message ?? "this one cannot be read.");
      }
      const coming = arrive(ready.map((r) => r.link));
      start(async () => {
        for (const entry of coming) show({ do: "add", entry });
        const said = await answer(moveIn(ready.map((r) => r.link)));
        if (said.ok) {
          const made = new Set(said.value.map(({ index }) => ready[index]?.draft.work.id));
          for (const { draft } of ready) if (!made.has(draft.work.id)) problems.set(draft.work.id, "this one would not go on the shelf.");
          saveDrafts(handle, loadDrafts(handle).filter((d) => !made.has(d.work.id)));
          const differ = said.value.flatMap(({ index, kept }) => (kept && ready[index] ? (asKept(ready[index].link, kept) ?? []) : []));
          if (made.size)
            tell(
              made.size === 1 && differ[0]
                ? differ[0]
                : `${made.size === 1 ? "it is" : made.size === 2 ? "both are" : `all ${inWords(made.size)} are`} on the shelf.${
                    differ.length ? ` ${inWords(differ.length)} of them ${differ.length === 1 ? "has" : "have"} the name or the length somebody first gave it here, not yours.` : ""
                  }`,
            );
        } else {
          /* The page stays as it is: asked for again, it would come back as a stranger's if they have been signed
             out, or not at all if there is no network. If some made it before it stopped, moving them in again
             finds them there already. */
          trouble(one ? "it is still on this device." : "they are still on this device.", said);
        }
        resolve(problems);
      });
    });

  const value: Keep = { handle, entries, open, letIn, begin, add, say, move, takeOff, bringIn, refused, forgive };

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
      <div className={styles.tray} aria-live="polite">
        {form ? null : slip}
      </div>
    </KeepingContext.Provider>
  );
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
