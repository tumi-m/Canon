"use client";

import { useEffect, useRef } from "react";
import controls from "./controls.module.css";
import styles from "./Keeping.module.css";

export type News = {
  /** a new one every time, even if it says the same as the last */
  key: number;
  tone: "said" | "problem";
  words: string;
  /** what to do about it */
  act?: { label: string; run: () => void };
  /** where to go about who is signed in, if that is what it takes */
  door?: { to: string; label: string } | undefined;
  /** the piece whose change did not save: once that is settled there is nothing left to say */
  about?: string;
};

/** Long enough to read it and change your mind. */
const LINGERS = 9_000;

/** What just happened, on a slip of paper, with the way back from it. */
export default function Slip({ news, onDone }: { news: News; onDone: () => void }) {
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
        {news.door ? (
          // in another tab, so that whatever is on this page is still here afterwards
          <a href={news.door.to} target="_blank" rel="noopener">
            {news.door.label}, in a new tab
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
