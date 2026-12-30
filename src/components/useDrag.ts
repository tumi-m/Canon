"use client";

import { useEffect, useRef, type PointerEvent as Press } from "react";

/** Further than a hand shakes. */
const SHAKE = 6;
/** This close to the edge of the window, the page starts to come with you. */
const EDGE = 90;

type Mate = { el: HTMLElement; top: number; bottom: number };

/** Letting go of a link is not following it. */
function quiet() {
  const hush = (click: MouseEvent) => {
    click.preventDefault();
    click.stopPropagation();
  };
  window.addEventListener("click", hush, { capture: true, once: true });
  window.setTimeout(() => window.removeEventListener("click", hush, true));
}

/**
 * Carrying a piece along the list with a mouse or a finger.
 *
 * Always as well as the buttons, never instead of them. A finger has to take
 * it by the grip, because anywhere else is how a finger scrolls; a mouse can
 * take hold of the book. Nothing is redrawn while it is in the air: pieces are
 * moved aside, and the shelf is told where it came down.
 */
export function useDrag(onDrop: (work: string, to: number) => void) {
  const drop = useRef(onDrop);
  drop.current = onDrop;
  /** ends whatever is being carried, if the page goes away under it */
  const end = useRef<(() => void) | null>(null);
  useEffect(() => () => end.current?.(), []);

  return (press: Press<HTMLElement>) => {
    if (press.button || !press.isPrimary || end.current || !(press.target instanceof Element)) return;
    const by = press.target.closest<HTMLElement>("[data-grip]") ?? (press.pointerType === "mouse" ? press.target.closest<HTMLElement>("li[data-piece] h3 a") : null);
    const li = by?.closest<HTMLElement>("li[data-piece]");
    const pile = li?.parentElement;
    // one with no grip is not to be moved just now, by its book either: it is still being saved, or being written on
    if (!li?.querySelector("[data-grip]") || !pile || pile.children.length < 2) return;

    const { pointerId } = press;
    const start = press.clientY + window.scrollY;
    let mates: Mate[] = [];
    let from = -1;
    let to = -1;
    let y = press.clientY;
    let frame = 0;

    const lift = () => {
      mates = ([...pile.children] as HTMLElement[]).map((el) => {
        const { top, bottom } = el.getBoundingClientRect();
        return { el, top: top + window.scrollY, bottom: bottom + window.scrollY };
      });
      from = to = mates.findIndex((m) => m.el === li);
      li.dataset.carried = "";
      document.documentElement.style.cursor = "grabbing";
      window.getSelection()?.removeAllRanges();
      frame = requestAnimationFrame(drift);
    };

    const place = () => {
      const mine = mates[from];
      if (!mine) return;
      const by = y + window.scrollY - start;
      li.style.transform = `translateY(${by}px)`;
      const middle = (m: Mate) => (m.top + m.bottom) / 2;
      // past the middle of a neighbour is past the neighbour
      to = mates.filter((m, i) => (i < from ? middle(m) < mine.top + by : i > from && middle(m) < mine.bottom + by)).length;
      const gap = (mates[1]?.top ?? 0) - (mates[0]?.bottom ?? 0);
      const room = mine.bottom - mine.top + gap;
      mates.forEach(({ el }, i) => {
        if (i === from) return;
        const aside = i > from && i <= to ? -room : i < from && i >= to ? room : 0;
        el.style.transition = "transform 0.2s var(--ease)";
        el.style.transform = aside ? `translateY(${aside}px)` : "";
      });
    };

    const drift = () => {
      const over = Math.max(0, EDGE - y) - Math.max(0, y - (window.innerHeight - EDGE));
      if (over) {
        window.scrollBy({ top: -over / 5, behavior: "instant" });
        place();
      }
      frame = requestAnimationFrame(drift);
    };

    const stop = () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      document.documentElement.style.cursor = "";
      delete li.dataset.carried;
      end.current = null;
    };
    const back = () => {
      for (const { el } of mates) el.removeAttribute("style");
    };
    const cancel = () => {
      stop();
      back();
    };
    const move = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      y = e.clientY;
      if (from < 0 && Math.abs(y + window.scrollY - start) < SHAKE) return;
      if (from < 0) lift();
      place();
    };
    const up = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      const carried = from >= 0;
      stop();
      if (!carried) return;
      quiet();
      if (to === from) back();
      // otherwise everything is left where it is, and goes from there to where the shelf puts it
      else drop.current(li.dataset.piece ?? "", to);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || from < 0) return;
      e.preventDefault();
      e.stopPropagation();
      cancel();
      // the hand is still down, and can come up over the same book
      window.addEventListener("pointerup", quiet, { once: true });
    };

    end.current = cancel;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
  };
}
