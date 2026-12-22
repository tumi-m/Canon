"use client";

import { useId, useState, type ReactNode } from "react";
import type { Accepts } from "@/lib/drafts";
import { WEIGHT_LABEL, WHY_MAX, type Weight } from "@/lib/schema";
import { paperOf } from "./cloth";
import { DEFAULT_SHELF_NAMES } from "./room/world";
import controls from "./controls.module.css";
import styles from "./Paper.module.css";

/* The band, while it is being written on, and the papers it could be. Used by
   the form that adds a piece and by the one that changes its mind about one. */

/** The shelf each paper goes on, by where the room keeps its name. The room has one more, for red pieces that are marked. */
const SHELF: Record<Weight, number> = { 3: 0, 2: 2, 1: 3 };
const MARKED = 1;
const nameAt = (names: readonly string[], at: number): string => names[at] ?? DEFAULT_SHELF_NAMES[at] ?? "";

export const shelfNameOf = ({ weight }: Pick<Accepts, "weight">, names: readonly string[] = DEFAULT_SHELF_NAMES): string => nameAt(names, SHELF[weight]);

/** What a piece is if nobody says otherwise. The only one of the three that is not a thing to say about something. */
export const UNSAID: Accepts = { weight: 1, highlighted: false };

/**
 * Which paper, and so which shelf. There are three, under the names the front
 * page gives them; in the room, where a piece is being put on a shelf with a
 * sign over it, they go by the signs.
 *
 * None of them is chosen until somebody chooses it. A form that opened on
 * "changed me" had said it for them, and it is the one thing here that has to
 * be meant.
 */
export function WhichPaper({
  value,
  onChange,
  names = DEFAULT_SHELF_NAMES,
  inRoom = false,
  oneShelf = false,
}: {
  value: Accepts | null;
  onChange: (to: Accepts) => void;
  names?: readonly string[];
  inRoom?: boolean;
  /** everything goes on the same one, so there is no saying which */
  oneShelf?: boolean;
}) {
  const id = useId();
  return (
    <fieldset className={styles.papers}>
      <legend className={controls.label}>{inRoom ? "which shelf" : "which paper"}</legend>
      {([3, 2, 1] as const).map((weight) => (
        <label key={weight} className={`${styles.paper} ${paperOf(weight)}`}>
          <input
            type="radio"
            name={id}
            className={controls.chosen}
            checked={value?.weight === weight}
            aria-describedby={!inRoom && weight !== 3 && value?.weight === weight ? `${id}-where` : undefined}
            onChange={() => onChange({ weight, highlighted: false })}
          />
          <span>{inRoom ? shelfNameOf({ weight }, names) : WEIGHT_LABEL[weight]}</span>
        </label>
      ))}
      <div className={styles.where}>
        {value === null ? (
          <p>if you do not say, it is solid.</p>
        ) : value.weight === 3 ? (
          <label className={styles.tick}>
            <input type="checkbox" className={styles.box} checked={value.highlighted} onChange={(e) => onChange({ weight: 3, highlighted: e.target.checked })} />
            <span>
              i keep going back to it.
              {value.highlighted ? ` in the room it is on “${nameAt(names, MARKED)}” too.` : null}
            </span>
          </label>
        ) : inRoom ? null : (
          <p id={`${id}-where`}>{oneShelf ? "you can change your mind later." : `it goes on ${shelfNameOf(value)}.`}</p>
        )}
      </div>
    </fieldset>
  );
}

/** A strip of the paper itself, going round whatever it is put in. Plain, until it is known which: then that one is wrapped over it. */
export function Strip({ weight, className, children }: { weight: Weight | null; className?: string | undefined; children: ReactNode }) {
  const [first] = useState(weight);
  return (
    <div className={`${styles.strip} ${weight === null ? styles.unsaid : paperOf(weight)} ${className ?? ""}`}>
      {/* a new one for each paper, so that each is seen to go round. not the one it came with */}
      <span key={weight} className={`${styles.paperOver} ${weight === first ? "" : styles.wraps}`} aria-hidden="true" />
      {children}
    </div>
  );
}

/** How many are left when somebody who cannot see the count is told that it is running out. */
const NEARLY = 20;

/**
 * The why, written straight on to the band in the hand it will be printed in.
 * It is one line however long it gets, so enter is how you say you are done.
 */
export function WhyField({
  value,
  onChange,
  label,
  problem,
  autoFocus = false,
}: {
  value: string;
  onChange: (why: string) => void;
  label: ReactNode;
  problem?: string | undefined;
  autoFocus?: boolean;
}) {
  const id = useId();
  const left = WHY_MAX - value.length;
  return (
    <>
      <div className={styles.over}>
        <label className={controls.label} htmlFor={id}>
          {label}
        </label>
        <span className={styles.left} aria-hidden="true">
          {left} left
        </span>
      </div>
      <textarea
        id={id}
        className={styles.why}
        rows={3}
        maxLength={WHY_MAX}
        placeholder="what it did to you."
        enterKeyHint="done"
        dir="auto"
        value={value}
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value.replace(/\s*\n\s*/g, " "))}
        onKeyDown={(e) => {
          // not while a word is still being chosen from an input method
          if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
          e.preventDefault();
          e.currentTarget.form?.requestSubmit();
        }}
        aria-invalid={problem ? true : undefined}
        aria-describedby={`${problem ? `${id}-problem ` : ""}${id}-most`}
      />
      {problem ? (
        <p id={`${id}-problem`} className={controls.problem} role="alert">
          {problem}
        </p>
      ) : null}
      <p id={`${id}-most`} className="sr-only">
        up to {WHY_MAX} characters.
      </p>
      {/* the count over it is for the eye. this is said twice at most: once on the way, and once at the end */}
      <p className="sr-only" role="status">
        {left <= 0 ? "that is all it will hold." : left <= NEARLY ? `you are in the last ${NEARLY} characters.` : null}
      </p>
    </>
  );
}
