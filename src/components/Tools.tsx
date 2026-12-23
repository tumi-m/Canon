"use client";

import { useEffect, useRef, useState } from "react";
import type { Accepts } from "@/lib/drafts";
import { newLinkSchema } from "@/lib/drafts";
import { changedFrom, isPending, placeOf, type Changed, type Said } from "@/lib/keeping";
import type { Kept } from "@/lib/shelf";
import { Strip, WhichPaper, WhyField } from "./Paper";
import { useKeeping, type Refused } from "./useKeeping";
import controls from "./controls.module.css";
import styles from "./Tools.module.css";

/**
 * Changes that have not been saved, by entry: there again when the editor is
 * opened again. Kept as they are made and not as it closes, because it goes
 * without being closed as well: the other view is asked for, or its shelf is
 * set on another board, and there can be another in its place before it has
 * gone. Never more than in memory.
 */
const unfinished = new Map<string, Changed>();

/**
 * What an owner can do to one piece: change its mind about it, move it along,
 * take it off. Under it on the wall while it is out, and always in the list.
 */
export default function Tools({ entry, grip = false }: { entry: Kept; grip?: boolean }) {
  const keeping = useKeeping();
  const [open, setOpen] = useState(false);
  const change = useRef<HTMLButtonElement>(null);
  if (!keeping) return null;

  const { work } = entry;
  const place = placeOf(keeping.entries, work.id);
  const refused = keeping.refused.get(work.id);
  // until the database has it there is nothing there to change
  const waiting = isPending(entry);
  // out of the order of the page a button only has its name to go by
  const named = (label: string) => `${label}: ${work.title}`;

  if (open || refused) {
    const close = () => {
      setOpen(false);
      if (refused) keeping.forgive(work.id);
      // back to the button that opened it, once there is one
      window.setTimeout(() => change.current?.focus({ preventScroll: true }));
    };
    return (
      <Editor
        entry={entry}
        refused={refused}
        // what was written comes back if it did not save, and whatever was written since goes over that
        from={{ ...refused?.to, ...unfinished.get(entry.id) }}
        signIn={refused?.signedOut ? `/signin?next=/${keeping.handle}` : undefined}
        onClose={close}
        onChange={(to) => {
          if (isNothing(to)) unfinished.delete(entry.id);
          else unfinished.set(entry.id, to);
        }}
        onSave={(was, to) => {
          unfinished.delete(entry.id);
          close();
          if (!isNothing(to)) keeping.say(was, to);
        }}
      />
    );
  }

  const step = (by: -1 | 1, label: string) => {
    const end = !place || (by < 0 ? place.at === 0 : place.at === place.of - 1);
    return (
      <button
        type="button"
        className={controls.plain}
        aria-label={named(label)}
        // not `disabled`: at the end of the shelf the keyboard would be dropped
        aria-disabled={end || waiting || undefined}
        onClick={(e) => {
          if (place && !end && !waiting) keeping.move(entry, place.at + by, e.currentTarget);
        }}
      >
        {label}
      </button>
    );
  };

  return (
    <div className={styles.tools}>
      {grip && place && place.of > 1 && !waiting ? <span className={styles.grip} data-grip="" title="drag it to move it" aria-hidden="true" /> : null}
      <button
        ref={change}
        type="button"
        className={controls.plain}
        aria-label={named("change it")}
        aria-disabled={waiting || undefined}
        onClick={() => waiting || setOpen(true)}
      >
        change it
      </button>
      {place && place.of > 1 && !keeping.here ? (
        <>
          {step(-1, "earlier")}
          {step(1, "later")}
        </>
      ) : null}
      <button
        type="button"
        className={controls.plain}
        aria-label={named("take it off")}
        aria-disabled={waiting || undefined}
        onClick={() => waiting || keeping.takeOff(entry)}
      >
        take it off
      </button>
    </div>
  );
}

const isNothing = (to: Changed) => Object.keys(to).length === 0;

/** The band again, off the piece and under the pen. */
function Editor({
  entry,
  from,
  refused,
  signIn,
  onSave,
  onClose,
  onChange,
}: {
  entry: Kept;
  /** what they had already changed about it */
  from: Changed;
  /** the last change to it, if that did not save */
  refused?: Refused | undefined;
  signIn?: string | undefined;
  /** the piece as it was when they began, and what is different */
  onSave: (was: Kept, to: Changed) => void;
  onClose: () => void;
  /** what is different so far */
  onChange: (to: Changed) => void;
}) {
  // the page may find out more about it while this is open. what they changed, they changed from this
  const [was, setWas] = useState(refused?.was ?? entry);
  const [why, setWhy] = useState(from.why ?? was.why);
  const [shelf, setShelf] = useState<Accepts>({ weight: from.weight ?? was.weight, highlighted: from.highlighted ?? was.highlighted });
  const [wrong, setWrong] = useState(refused?.problem);
  // they closed it on this once already. what did not save is a different matter, and says so itself
  const [again, setAgain] = useState(!refused && !isNothing(from));
  const box = useRef<HTMLFormElement>(null);
  const here = useKeeping()?.here ?? false;
  const write = () => box.current?.querySelector("textarea")?.focus();
  const changed = (said: Pick<Said, "why">) => changedFrom(was, { ...shelf, ...said });

  /* The change before this one was still being saved when this was opened, and
     has come back. What is in the box stays, and only what it is a change from
     is put right. Starting the editor afresh for this wrote the first try over
     the second. */
  const [heard, setHeard] = useState(refused);
  if (refused && refused !== heard) {
    setHeard(refused);
    setWas(refused.was);
    setWrong(refused.problem);
    setAgain(false);
    // unless it is only what the last refusal put there, and nobody has touched it since
    if (heard && isNothing(changedFrom({ ...heard.was, ...heard.to }, { ...shelf, why }))) {
      const said = { ...refused.was, ...refused.to };
      setWhy(said.why);
      setShelf({ weight: said.weight, highlighted: said.highlighted });
    }
  }

  useEffect(() => onChange(changed({ why })));

  return (
    <form
      ref={box}
      className={styles.editor}
      aria-label={`change ${entry.work.title}`}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const said = newLinkSchema.shape.why.safeParse(why);
        if (said.success) onSave(was, changed({ why: said.data }));
        else {
          setWrong(said.error.issues[0]?.message);
          write();
        }
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        onClose();
      }}
    >
      <Strip weight={shelf.weight} className={styles.band}>
        <WhyField
          label="why it is here"
          value={why}
          // they opened it, so they are about to write in it. it opens by itself when a change did not save, and by then
          // they may be writing somewhere else
          autoFocus={!refused}
          problem={wrong}
          onChange={(next) => {
            setWhy(next);
            setWrong(undefined);
          }}
        />
      </Strip>
      {again ? (
        <p className={styles.note}>
          this is what you had started to change.{" "}
          <button
            type="button"
            className={controls.plain}
            onClick={() => {
              setWhy(was.why);
              setShelf({ weight: was.weight, highlighted: was.highlighted });
              setAgain(false);
              write();
            }}
          >
            put it back as it was
          </button>
        </p>
      ) : null}
      {signIn && wrong ? (
        <p className={styles.note}>
          <a href={signIn} target="_blank" rel="noopener">
            sign in, in a new tab
          </a>
          , and then save it here.
        </p>
      ) : null}
      <WhichPaper value={shelf} onChange={setShelf} oneShelf={here} />
      <div className={styles.acts}>
        <button type="submit" className={controls.press}>
          save it
        </button>
        <button type="button" className={controls.plain} onClick={onClose}>
          never mind
        </button>
      </div>
    </form>
  );
}
