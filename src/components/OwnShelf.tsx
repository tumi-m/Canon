"use client";

import { Component, useLayoutEffect, useRef, type PointerEvent, type ReactNode, type RefObject } from "react";
import { anchorOf, startingScale } from "@/lib/keeping";
import type { Region } from "@/lib/schema";
import type { Kept } from "@/lib/shelf";
import { listScaleFor, pileScaleFor } from "@/lib/spine";
import CanonList from "./CanonList";
import { PasteHere } from "./AddLink";
import EmptyShelf from "./EmptyShelf";
import Lines from "./Lines";
import { takeOut } from "./Pull";
import Shelf from "./Shelf";
import Shelves from "./Shelves";
import { vars } from "./Spine";
import Tools from "./Tools";
import { useDrag } from "./useDrag";
import { useKeeping } from "./useKeeping";
import controls from "./controls.module.css";
import styles from "./Keeping.module.css";
import cases from "./Shelves.module.css";

/** A piece to be shown to whoever is looking: just put on, or somewhere other than where it was. */
export type Landing = { readonly work: string; readonly arrives: boolean };

const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
/** Up on the board, rather than lying in a pile. The same width it changes at in the css. */
const standing = () => window.matchMedia("(min-width: 861px)").matches;
const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

/**
 * The shelves, as their owner has them: the same drawing anybody else gets,
 * made in the browser so that it follows every change at once, with the tools
 * for each piece in the places left for them.
 */
export default function OwnShelf({
  region,
  view,
  landing,
  held,
}: {
  region: Region;
  view: "wall" | "list";
  landing: Landing | null;
  /** what was pressed to make the last move */
  held: RefObject<HTMLElement | null>;
}) {
  const keeping = useKeeping();
  const box = useRef<HTMLDivElement>(null);
  const landed = useRef<Landing | null>(null);
  /** the address as it was when something arrived that had none of its own yet, for as long as it is waiting for one */
  const before = useRef<string | null>(null);
  const entries = keeping?.entries ?? [];

  const carry = useDrag((work, to) => {
    const entry = keeping?.entries.find((e) => e.work.id === work);
    if (entry) keeping?.move(entry, to);
  });

  useLayoutEffect(() => {
    const entry = landing && entries.find((e) => e.work.id === landing.work);
    const piece = entry && document.getElementById(anchorOf(entry));
    if (!piece) return;
    const unnamed = piece.hasAttribute("data-unnamed");
    if (landed.current !== landing) {
      landed.current = landing;
      land(piece, landing.arrives);
      before.current = unnamed ? window.location.hash : null;
    } else if (before.current !== null && !unnamed) {
      /* Now that it has one, that is where the page is, unless they have gone on to another piece since. Asked every
         time and not just this once, it took the address back from whatever was pressed on any other shelf. */
      if (piece.closest("li")?.hasAttribute("data-out") && window.location.hash === before.current) address(piece);
      before.current = null;
    }
  });

  if (!keeping) return null;
  const { begin } = keeping;

  if (!entries.length)
    return (
      <div className={styles.first}>
        <EmptyShelf
          says="yours starts empty."
          card={
            <PasteHere asks="what goes on it first?" onBegin={begin}>
              <span className={controls.plus}>+</span> add a link
            </PasteHere>
          }
        >
          <div className={styles.beside}>
            <Lines as="h2" of={["paste a link,", "and say why."]} em={5.6} />
          </div>
        </EmptyShelf>
      </div>
    );

  const tools = (entry: Kept) => <Tools entry={entry} grip={view === "list"} />;
  const place = (
    <button type="button" className={`${controls.vacant} ${styles.place} ${view === "list" ? styles.laid : ""}`} onClick={() => begin()}>
      <span className={styles.ask}>what goes next?</span>
      <span className={styles.how}>paste a link, and say why.</span>
    </button>
  );
  return (
    <Slide box={box} wall={view === "wall"} onPointerDown={carry} order={`${view} ${entries.map((e) => `${e.work.id}/${e.weight}`).join(" ")}`} held={held}>
      {view === "list" ? (
        <CanonList entries={entries} region={region} tools={tools} vacancy={place} />
      ) : (
        <Shelves entries={entries} region={region} tools={tools} vacancy={place} />
      )}
    </Slide>
  );
}

/**
 * A shelf somebody is starting on the front page: everything on it on one
 * board, whichever paper each is in, with the next place beside the last.
 */
export function OwnBoard({ region, landing, children }: { region: Region; landing: Landing | null; /** beside the piece that is out */ children: ReactNode }) {
  const keeping = useKeeping();
  const box = useRef<HTMLDivElement>(null);
  const held = useRef<HTMLElement | null>(null);
  const landed = useRef<Landing | null>(null);
  const entries = keeping?.entries ?? [];

  useLayoutEffect(() => {
    if (!landing || landed.current === landing) return;
    const piece = document.getElementById(landing.work);
    if (!piece) return;
    landed.current = landing;
    land(piece, landing.arrives, true);
  });

  if (!keeping || !entries.length) return null;
  const { scale, room } = startingScale(entries);
  const next = (
    <button type="button" data-next="" className={`${controls.vacant} ${styles.place} ${room ? styles.next : styles.laid}`} onClick={() => keeping.begin()}>
      <span className={styles.ask}>what goes next?</span>
      <span className={styles.how}>paste a link, and say why.</span>
    </button>
  );
  return (
    <div className={`${cases.case} ${styles.started}`} style={vars({ "--laid": entries.length + (room ? 1 : 0) })}>
      <div className={cases.sized}>
        <Slide box={box} wall={false} order={entries.map((e) => e.work.id).join(" ")} held={held}>
          <Shelf
            id="yours-shelf"
            name="your shelf"
            entries={entries}
            region={region}
            scale={scale}
            // lying down, one long thing on its own is still no wall
            pile={Math.min(pileScaleFor([entries]), listScaleFor(entries))}
            index={false}
            tools={(entry) => <Tools entry={entry} />}
            {...(room ? { vacancy: next } : {})}
            after={
              <div className={styles.said}>
                {children}
                {room ? null : next}
              </div>
            }
          />
        </Slide>
      </div>
    </div>
  );
}

/** Make the page's address a link to this piece, unless it is still being saved and has none that would mean anything to anybody. */
function address(piece: HTMLElement) {
  if (!piece.hasAttribute("data-unnamed")) point(`#${piece.id}`);
}
function point(hash: string) {
  if (window.location.hash === hash) return;
  window.history.replaceState(window.history.state, "", hash || window.location.pathname + window.location.search);
}

/** Take a piece out where it now is, and let it be seen to arrive there. */
function land(piece: HTMLElement, arrives: boolean, whole = false) {
  // on the wall it is the one that is out, whether or not there is an address for it yet
  if (piece.closest("ol")?.querySelector(":scope > li > a")) {
    takeOut(piece);
    address(piece);
  }
  // it came back with something still to be written: that is what to look at, wherever the piece is. but not if they
  // are writing already, which it would take the keyboard from in the middle of a word
  const unsaid = piece.querySelector<HTMLElement>("form textarea");
  if (unsaid) return document.activeElement?.matches("input, textarea, select") ? undefined : unsaid.focus();
  const li = piece.closest("li");
  const shown = [...(li?.querySelectorAll<HTMLElement>(":scope > a") ?? [])].find((a) => a.offsetHeight) ?? piece;
  // under the form there is nobody looking
  if (document.querySelector("dialog[open]")) return;
  const at = shown.getBoundingClientRect();
  const end = whole ? Math.max(at.bottom, piece.getBoundingClientRect().bottom) : at.bottom;
  if (at.top < 0 || end > window.innerHeight) {
    // somebody's first is seen with the hours under it and its sleeve out, and not only as a spine at the edge of the window
    const from = whole && standing() ? piece.closest("ol")! : shown;
    from.scrollIntoView({ block: whole ? "start" : "center", behavior: still() ? "instant" : "smooth" });
  }
  if (document.activeElement === document.body) piece.querySelector<HTMLElement>(":is(h2, h3, h4) a")?.focus({ preventScroll: true });
  if (arrives && !still()) {
    shown.animate([{ transform: "translateY(-90px)", opacity: 0 }, { opacity: 1, offset: 0.4 }, { transform: "none" }], { duration: 420, easing: EASE });
  }
}

/** Everything that moves when the order does: a spine on the wall, a whole piece in the list. */
const MOVES = 'li > a[href^="#"], li[data-piece]';
const nameOf = (el: HTMLElement) => el.dataset.piece ?? el.getAttribute("href") ?? "";

/**
 * Pieces go to their new places rather than being found in them. A class,
 * because there is no hook for the moment it needs: after react has decided,
 * and before it has touched the page.
 */
class Slide extends Component<{
  box: RefObject<HTMLDivElement | null>;
  wall: boolean;
  order: string;
  held: RefObject<HTMLElement | null>;
  onPointerDown?: (press: PointerEvent<HTMLElement>) => void;
  children: ReactNode;
}> {
  private places() {
    const all = [...(this.props.box.current?.querySelectorAll<HTMLElement>(MOVES) ?? [])];
    return all.flatMap((el) => (el.offsetHeight ? [{ el, at: el.getBoundingClientRect() }] : []));
  }

  override getSnapshotBeforeUpdate(before: Readonly<{ order: string }>) {
    return {
      hash: window.location.hash,
      moved:
        before.order === this.props.order
          ? null
          : {
              places: new Map(this.places().map(({ el, at }) => [nameOf(el), at])),
              held: this.props.held.current?.getBoundingClientRect().top ?? null,
            },
    };
  }

  override componentDidUpdate(_: unknown, __: unknown, { hash, moved: was }: ReturnType<Slide["getSnapshotBeforeUpdate"]>) {
    // next writes the address afresh after every save, as it was when the page came: without the piece it has been a
    // link to since, or with another. one that has been taken off has no more use for it
    if (this.props.wall && (!hash || document.getElementById(hash.slice(1)))) point(hash);
    if (!was) return;
    // put down, if it was being carried
    for (const el of this.props.box.current?.querySelectorAll<HTMLElement>("li[data-piece]") ?? []) el.removeAttribute("style");

    // what was pressed stays under the finger that pressed it, and the rest goes past
    const { held } = this.props;
    if (held.current?.isConnected && was.held !== null) {
      const moved = held.current.getBoundingClientRect().top - was.held;
      if (Math.abs(moved) > 1) window.scrollBy({ top: moved, behavior: "instant" });
    }
    held.current = null;
    if (still()) return;
    for (const { el, at } of this.places()) {
      const from = was.places.get(nameOf(el));
      if (!from) continue;
      const [x, y] = [from.left - at.left, from.top - at.top];
      if (Math.abs(x) + Math.abs(y) < 1) continue;
      el.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: "none" }], { duration: 260, easing: EASE });
    }
  }

  override render() {
    return (
      // a link can be carried off by the browser itself, which is not this
      <div ref={this.props.box} onPointerDown={this.props.onPointerDown} onDragStart={(e) => e.preventDefault()}>
        {this.props.children}
      </div>
    );
  }
}
