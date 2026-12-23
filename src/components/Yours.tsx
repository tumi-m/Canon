"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { changeDraft, dropDrafts, HERE, loadDrafts, returnDraft, type Draft } from "@/lib/drafts";
import { anchorOf, type Held } from "@/lib/keeping";
import { formatMinutes, inWords, sayLife, toMinutes, totalMinutes } from "@/lib/runtime";
import type { Region } from "@/lib/schema";
import type { Link as Written } from "@/lib/shelf";
import { hasSession } from "./AccountLink";
import { AddLinkForm, keepDraft, PasteHere, useDrafts, usePasted } from "./AddLink";
import EmptyShelf from "./EmptyShelf";
import type { Landing } from "./OwnShelf";
import Slip, { type News } from "./Slip";
import { KeepingContext, type Begun, type Keeping } from "./useKeeping";
import controls from "./controls.module.css";
import slips from "./Keeping.module.css";
import styles from "./Yours.module.css";

/* Drawing it takes everything a shelf takes, and nobody needs that until they have put something on it. Something has to
   be there meanwhile: without it the form stayed open over the page, with its button pressed and nothing happening, for
   as long as the shelf took to arrive. */
const board = () => import("./OwnShelf");
const OwnBoard = dynamic(() => board().then((all) => all.OwnBoard), { loading: () => <div className={styles.coming} aria-hidden="true" /> });

/** Your own canon, by way of signing in if it has to be. */
const HOME = "/account?go=canon";
const SIGN_IN = `/signin?next=${encodeURIComponent(HOME)}`;

const unchanging = () => () => {};
/** Is somebody signed in, as far as this browser knows? Not until it has been asked. */
const useSignedIn = (accounts: boolean) => useSyncExternalStore(unchanging, () => accounts && hasSession(), () => false);

/** What it would not do, said the way the form says it. */
const UNKEPT = "this browser would not keep that. private browsing, perhaps?";

/**
 * A shelf of your own, on the front page, before there is an account to keep
 * it in: the same form, the same drawing and the same tools an owner has,
 * kept in this browser and nowhere else, which it says.
 *
 * It is empty when it comes from the server, and whole: with no javascript it
 * is a picture of a shelf nobody has started, and says what that would take.
 */
export default function Yours({ region, accounts }: { region: Region; accounts: boolean }) {
  const drafts = useDrafts(HERE);
  const signedIn = useSignedIn(accounts);
  const [form, setForm] = useState<(Begun & { key: number }) | null>(null);
  const [news, setNews] = useState<News | null>(null);
  const [landing, setLanding] = useState<Landing | null>(null);
  const count = useRef(0);
  const next = () => (count.current += 1);

  /* It has no address of its own, on a page that is somebody else's as much as
     theirs, so the address bar is left alone. */
  const entries: readonly (Draft & Held)[] = drafts.map((draft) => ({ ...draft, id: draft.work.id, anchor: null }));
  const draftOf = (work: string) => drafts.find((d) => d.work.id === work);
  const unkept = () => setNews({ key: next(), tone: "problem", words: UNKEPT });
  const begin = (from: Begun = {}) => {
    setForm({ ...from, key: next() });
    // it will be wanted by the time they have said why. if it does not come now, it is asked for again then
    void board().catch(() => {});
  };
  usePasted(begin);

  /** One more on it, and seen to land. False if this browser would not keep it. */
  const put = (link: Written) => {
    if (!keepDraft(HERE, link)) return false;
    setNews(null);
    const work = loadDrafts(HERE).at(-1)?.work.id;
    if (work) setLanding({ work, arrives: true });
    return true;
  };

  const keeping: Keeping = {
    handle: HERE,
    here: true,
    entries,
    open: false,
    begin,
    add: (link) => {
      put(link);
      return null;
    },
    say: (entry, to) => {
      const draft = draftOf(entry.work.id);
      if (draft && !changeDraft(draft, to)) unkept();
    },
    takeOff: (entry) => {
      const draft = draftOf(entry.work.id);
      if (!draft) return;
      const at = drafts.indexOf(draft);
      dropDrafts([draft]);
      const putBack = () => {
        if (!returnDraft(draft, at)) return unkept();
        setLanding({ work: draft.work.id, arrives: true });
      };
      setNews({ key: next(), tone: "said", words: `“${draft.work.title}” is off the shelf.`, act: { label: "put it back", run: putBack } });
    },
    // these are for a canon with an address, and nothing here offers them
    letIn: () => {},
    move: () => {},
    bringIn: async () => new Map(),
    stepIn: () => {},
    refused: new Map(),
    forgive: () => {},
  };

  const slip = news ? <Slip key={news.key} news={news} onDone={() => setNews((now) => (now === news ? null : now))} /> : null;
  const many = entries.length;
  const minutes = totalMinutes(entries.map((e) => e.work.runtime));
  const untimed = entries.filter((e) => !totalMinutes([e.work.runtime])).length;

  return (
    <KeepingContext.Provider value={keeping}>
      <section id="yours" className={`${styles.yours} ${many ? styles.begun : ""} ${many === 1 ? styles.one : ""}`} aria-labelledby="yours-name">
        {many ? (
          <>
            <h2 id="yours-name" className={styles.name}>
              yours has {inWords(many)} {many === 1 ? "thing" : "things"} on it.
            </h2>
            <OwnBoard region={region} landing={landing}>
              <div className={styles.about}>
                <p className={styles.life}>
                  {sayLife(minutes, untimed) ?? `in brown paper, because nobody has said how long ${many === 1 ? "it is" : "they are"}.`}
                </p>
                <Kept accounts={accounts} signedIn={signedIn} many={many} />
                {many > 1 ? <Whys entries={entries} /> : null}
              </div>
            </OwnBoard>
          </>
        ) : (
          <EmptyShelf
            says={signedIn ? "yours has an address of its own." : "yours starts empty."}
            card={
              signedIn ? (
                <div className={styles.already}>
                  <p>what goes on it next?</p>
                  <Link href={HOME} className={`${controls.press} ${controls.main}`}>
                    go to yours
                  </Link>
                </div>
              ) : (
                <PasteHere asks="what goes on it first?" onBegin={begin}>
                  <span className={controls.plus}>+</span> add a link
                </PasteHere>
              )
            }
            under={
              signedIn ? null : (
                <>
                  <span className={styles.scripted}>
                    it stays in this browser for now
                    {accounts ? (
                      <>
                        . <Link href={SIGN_IN}>sign in</Link> to keep it.
                      </>
                    ) : (
                      ", and nobody else can see it."
                    )}
                  </span>
                  <noscript>putting something on it takes javascript.</noscript>
                </>
              )
            }
          >
            <h2 id="yours-name" className={styles.name}>
              <span>you have thought </span>
              <span>of one already.</span>
            </h2>
          </EmptyShelf>
        )}
      </section>
      {form ? (
        <AddLinkForm
          key={form.key}
          from={form.link}
          problem={form.problem}
          onSave={put}
          onClose={() => setForm(null)}
          news={slip}
        />
      ) : null}
      <div className={slips.tray} aria-live="polite">
        {form ? null : slip}
      </div>
    </KeepingContext.Provider>
  );
}

/** How many of the others are written out. After that it is a list, and the spines are a better way to look through one. */
const WRITTEN = 8;

/**
 * Why the rest of them are there, beside the one that is out: it is the whole
 * point of the thing, and it was only to be read one at a time. As the index
 * under a canon, and silent, because each of these is said with its piece.
 */
function Whys({ entries }: { entries: readonly (Draft & Held)[] }) {
  const list = useRef<HTMLUListElement>(null);
  /* Pull is what knows which one is out, and it says so on the shelf itself */
  const shelf = () => list.current?.closest("ol");
  const out = useSyncExternalStore(
    useCallback((changed) => {
      const watch = new MutationObserver(changed);
      const all = shelf();
      if (all) watch.observe(all, { attributes: true, attributeFilter: ["data-out"], subtree: true });
      return () => watch.disconnect();
    }, []),
    () => shelf()?.querySelector(":scope > [data-out] > article")?.id,
    () => undefined,
  );
  const rest = entries.filter((entry) => anchorOf(entry) !== out);
  const more = rest.length - WRITTEN;
  return (
    <ul ref={list} className={styles.whys} aria-hidden="true">
      {rest.slice(0, WRITTEN).map((entry) => (
        <li key={entry.work.id}>
          <a href={`#${anchorOf(entry)}`} tabIndex={-1} dir="auto">
            {entry.work.title}
          </a>{" "}
          <span>{toMinutes(entry.work.runtime) ? formatMinutes(toMinutes(entry.work.runtime)) : "not timed"}</span>
          <p dir="auto">{entry.why}</p>
        </li>
      ))}
      {more > 0 ? (
        <li className={styles.more}>
          and {inWords(more)} more. press {more === 1 ? "it" : "one"} to read why.
        </li>
      ) : null}
    </ul>
  );
}

/** Where it is kept, which is the one thing that has to be said about it, and what to do about that. */
function Kept({ accounts, signedIn, many }: { accounts: boolean; signedIn: boolean; many: number }) {
  const [it, is] = many === 1 ? ["it", "is"] : ["they", "are"];
  if (signedIn)
    return (
      <div className={styles.kept}>
        <p>
          {it} {is} in this browser, and not on your canon yet.
        </p>
        <Link href={HOME} className={`${controls.press} ${controls.main}`}>
          move {many === 1 ? "it" : "them"} in
        </Link>
      </div>
    );
  return (
    <div className={styles.kept}>
      <p>it stays in this browser for now, and nobody else can see it.</p>
      {accounts ? (
        <Link href={SIGN_IN} className={`${controls.press} ${controls.main}`}>
          sign in to keep it
        </Link>
      ) : null}
    </div>
  );
}

/** What is on yours, said beside somebody else's. */
export function Started() {
  const many = useDrafts(HERE).length;
  // no longer than what the server said, or the shelf under it would move down as the page woke up
  return <>{many ? `yours has ${inWords(many)}.` : "yours starts empty."}</>;
}

/** The one thing to do, at the top of the page. It leads to the shelf at the end of it. */
export function Begin({ accounts, className }: { accounts: boolean; className?: string | undefined }) {
  const many = useDrafts(HERE).length;
  const signedIn = useSignedIn(accounts);
  const action = `${controls.press} ${controls.main} ${className ?? ""}`;
  if (signedIn && !many)
    return (
      <Link href={HOME} className={action}>
        go to yours
      </Link>
    );
  return (
    <a
      href="#yours"
      className={action}
      onClick={() => {
        // the browser goes there, and on a keyboard so does the keyboard. on glass, one would come up over what they came to see
        if (window.matchMedia("(pointer: coarse)").matches) return;
        window.setTimeout(() => document.querySelector<HTMLElement>("#yours :is(input, [data-next])")?.focus({ preventScroll: true }));
      }}
    >
      put the {many ? "next" : "first"} thing on yours
    </a>
  );
}
