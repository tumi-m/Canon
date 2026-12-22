"use client";

import { useRef, useState } from "react";
import type { Accepts } from "@/lib/drafts";
import { newLinkSchema } from "@/lib/drafts";
import { changedFrom, isPending, placeOf, type Changed, type Said } from "@/lib/keeping";
import type { Kept } from "@/lib/shelf";
import { Strip, WhichPaper, WhyField } from "./Paper";
import { useKeeping } from "./useKeeping";
import controls from "./controls.module.css";
import styles from "./Tools.module.css";

/** Changes somebody closed the editor on without saving, by entry: there again when it is opened again. Never more than in memory. */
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
        // what was written comes back with it if it did not save
        key={refused ? "again" : "first"}
        entry={refused?.was ?? entry}
        from={refused?.to ?? unfinished.get(entry.id) ?? {}}
        problem={refused?.problem}
        signIn={refused?.signedOut ? `/signin?next=/${keeping.handle}` : undefined}
        onClose={(to) => {
          if (isNothing(to)) unfinished.delete(entry.id);
          else unfinished.set(entry.id, to);
          close();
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
      {place && place.of > 1 ? (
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
  problem,
  signIn,
  onSave,
  onClose,
}: {
  entry: Kept;
  /** what they had already changed about it */
  from: Changed;
  problem?: string | undefined;
  signIn?: string | undefined;
  /** the piece as it was when they began, and what is different */
  onSave: (was: Kept, to: Changed) => void;
  /** without saving it, and with what was in it */
  onClose: (left: Changed) => void;
}) {
  // the page may find out more about it while this is open. what they changed, they changed from this
  const [was] = useState(entry);
  const [why, setWhy] = useState(from.why ?? was.why);
  const [shelf, setShelf] = useState<Accepts>({ weight: from.weight ?? was.weight, highlighted: from.highlighted ?? was.highlighted });
  const [wrong, setWrong] = useState(problem);
  // they closed it on this once already. what did not save is a different matter, and says so itself
  const [again, setAgain] = useState(!problem && !isNothing(from));
  const box = useRef<HTMLFormElement>(null);
  const write = () => box.current?.querySelector("textarea")?.focus();
  const changed = (said: Pick<Said, "why">) => changedFrom(was, { ...shelf, ...said });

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
        onClose(changed({ why }));
      }}
    >
      <Strip weight={shelf.weight} className={styles.band}>
        <WhyField
          label="why it is here"
          value={why}
          autoFocus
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
      <WhichPaper value={shelf} onChange={setShelf} />
      <div className={styles.acts}>
        <button type="submit" className={controls.press}>
          save it
        </button>
        <button type="button" className={controls.plain} onClick={() => onClose(changed({ why }))}>
          never mind
        </button>
      </div>
    </form>
  );
}
