"use client";

import { Component, useLayoutEffect, useRef, type PointerEvent, type ReactNode, type RefObject } from "react";
import { anchorOf } from "@/lib/keeping";
import type { Region } from "@/lib/schema";
import type { Kept } from "@/lib/shelf";
import CanonList from "./CanonList";
import EmptyShelf from "./EmptyShelf";
import Lines from "./Lines";
import { takeOut } from "./Pull";
import Shelves from "./Shelves";
import Tools from "./Tools";
import { useDrag } from "./useDrag";
import { useKeeping } from "./useKeeping";
import controls from "./controls.module.css";
import styles from "./Keeping.module.css";

/** A piece to be shown to whoever is looking: just put on, or somewhere other than where it was. */
export type Landing = { readonly work: string; readonly arrives: boolean };

const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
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
  const entries = keeping?.entries ?? [];

  const carry = useDrag((work, to) => {
    const entry = keeping?.entries.find((e) => e.work.id === work);
    if (entry) keeping?.move(entry, to);
  });

  useLayoutEffect(() => {
    const entry = landing && entries.find((e) => e.work.id === landing.work);
    const piece = entry && document.getElementById(anchorOf(entry));
    if (!piece) return;
    if (landed.current !== landing) {
      landed.current = landing;
      land(piece, landing.arrives);
    }
    // it had no address when it arrived. now that it has, and if it is still the one that is out, that is where the page is
    else if (piece.closest("li")?.hasAttribute("data-out")) address(piece);
  });

  if (!keeping) return null;
  const { begin } = keeping;

  if (!entries.length)
    return (
      <div className={styles.first}>
        <EmptyShelf
          says="yours starts empty."
          band="what goes on it first?"
          action={
            <button type="button" className={controls.go} onClick={() => begin()}>
              <span className={controls.plus}>+</span> add a link
            </button>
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
    <Slide box={box} onPointerDown={carry} order={`${view} ${entries.map((e) => `${e.work.id}/${e.weight}`).join(" ")}`} held={held}>
      {view === "list" ? (
        <CanonList entries={entries} region={region} tools={tools} vacancy={place} />
      ) : (
        <Shelves entries={entries} region={region} tools={tools} vacancy={place} />
      )}
    </Slide>
  );
}

/** Make the page's address a link to this piece, unless it is still being saved and has none that would mean anything to anybody. */
function address(piece: HTMLElement) {
  if (piece.hasAttribute("data-unnamed") || window.location.hash === `#${piece.id}`) return;
  window.history.replaceState(window.history.state, "", `#${piece.id}`);
}

/** Take a piece out where it now is, and let it be seen to arrive there. */
function land(piece: HTMLElement, arrives: boolean) {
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
  if (at.top < 0 || at.bottom > window.innerHeight) shown.scrollIntoView({ block: "center", behavior: still() ? "instant" : "smooth" });
  if (document.activeElement === document.body) piece.querySelector<HTMLElement>("h3 a, h4 a")?.focus({ preventScroll: true });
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
  order: string;
  held: RefObject<HTMLElement | null>;
  onPointerDown: (press: PointerEvent<HTMLElement>) => void;
  children: ReactNode;
}> {
  private places() {
    const all = [...(this.props.box.current?.querySelectorAll<HTMLElement>(MOVES) ?? [])];
    return all.flatMap((el) => (el.offsetHeight ? [{ el, at: el.getBoundingClientRect() }] : []));
  }

  override getSnapshotBeforeUpdate(before: Readonly<{ order: string }>) {
    if (before.order === this.props.order) return null;
    return {
      places: new Map(this.places().map(({ el, at }) => [nameOf(el), at])),
      held: this.props.held.current?.getBoundingClientRect().top ?? null,
    };
  }

  override componentDidUpdate(_: unknown, __: unknown, was: ReturnType<Slide["getSnapshotBeforeUpdate"]>) {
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
