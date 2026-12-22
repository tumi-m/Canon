"use client";

import { useCallback, useEffect, useRef, type ComponentPropsWithoutRef } from "react";

const NEXT: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
/** What an address points at on this page. Anybody can type anything after a #, and half a character is not worth losing a page over. */
const pointsAt = (hash: string) => {
  try {
    return decodeURIComponent(hash.slice(1));
  } catch {
    return "";
  }
};
const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * This piece off its shelf, and everything else on it. If somebody asked for
 * it, a pile on a phone opens where it lay; until anybody has, the pile is
 * left whole and the one that is out is under it.
 */
export function takeOut(story: HTMLElement, asked = true) {
  const list = story.closest("ol");
  for (const li of list?.children ?? []) li.toggleAttribute("data-out", li.contains(story));
  list?.toggleAttribute("data-live", true);
  list?.toggleAttribute("data-asked", asked);
}

/**
 * The hand that takes a piece off the shelf.
 *
 * Everything on a shelf already works without this, by `:target`. What it
 * adds is manners: the page stays where it is, the piece slides rather than
 * jumps, and the arrow keys walk along the shelf from wherever you are on it.
 *
 * It marks the list `data-live` and one piece `data-out`, and from then on the
 * css goes by those. The pieces are drawn on the server and handed through
 * untouched, so this stays the size it looks.
 */
export default function Pull({ children, ...rest }: ComponentPropsWithoutRef<"ol"> & { "data-total"?: string }) {
  const list = useRef<HTMLOListElement>(null);

  const pieces = useCallback(() => {
    const all = [...(list.current?.children ?? [])] as HTMLElement[];
    return all.flatMap((li) => {
      const story = li.querySelector<HTMLElement>(":scope > article");
      return story ? [{ li, story }] : [];
    });
  }, []);

  /** the page is showing `id` from now on. false if it is not on this shelf */
  const mark = useCallback(
    (id: string | null, asked = true) => {
      const next = pieces().find((p) => p.story.id === id);
      if (next) takeOut(next.story, asked);
      return next;
    },
    [pieces],
  );

  const pull = useCallback(
    (id: string, from?: HTMLElement) => {
      // standing up, nothing on the page moves but the piece. in a pile, what was open above has just
      // closed, so what was touched is kept under the finger
      const piled = list.current && getComputedStyle(list.current).display === "flex";
      const held = piled ? from : null;
      const before = held?.getBoundingClientRect().top ?? 0;
      const next = mark(id);
      if (!next) return;
      // so the address is a link to this piece, without the jump a real one makes. one its owner has only just added
      // has no name yet that would find it again, and the address is left alone
      if (!next.story.hasAttribute("data-unnamed")) window.history.replaceState(window.history.state, "", `#${id}`);
      const moved = (held?.getBoundingClientRect().top ?? 0) - before;
      if (Math.abs(moved) > 1) window.scrollBy({ top: moved, behavior: "instant" });

      // the browser may still be on its way to the title that was tabbed to a moment ago, and would carry on there
      window.scrollTo({ top: window.scrollY, behavior: "instant" });
      const cover = next.story.firstElementChild;
      const at = next.story.getBoundingClientRect();
      const seen = Math.min(at.bottom, window.innerHeight) - Math.max(at.top, 0);
      if (seen < Math.min(at.height, window.innerHeight) * 0.35) {
        next.story.scrollIntoView({ block: at.height < window.innerHeight ? "center" : "start", behavior: still() ? "instant" : "smooth" });
      }
      if (!still()) {
        cover?.animate([{ transform: "translateY(-34px)" }, { transform: "none" }], {
          duration: 260,
          easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        });
      }
    },
    [mark],
  );

  // the first time, and again whenever the shelf is redrawn with other pieces on it
  useEffect(() => {
    const all = pieces();
    if (!all.length || all.some((p) => p.li.hasAttribute("data-out"))) return;
    const asked = pointsAt(window.location.hash);
    if (mark(asked)) return;
    const first = all.find((p) => p.li.hasAttribute("data-rest")) ?? all[0];
    mark(first?.story.id ?? null, false);
  });

  // a link to a piece from anywhere else on the page
  useEffect(() => {
    const onHash = () => mark(pointsAt(window.location.hash));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [mark]);

  return (
    <ol
      {...rest}
      ref={list}
      onClick={(e) => {
        if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        const link = (e.target as Element).closest<HTMLAnchorElement>('a[href^="#"]');
        const id = link && pointsAt(link.hash);
        if (!link || !id || !pieces().some((p) => p.story.id === id)) return;
        e.preventDefault();
        pull(id, link.offsetParent ? link : undefined);
      }}
      onKeyDown={(e) => {
        const target = e.target as HTMLElement;
        // only from a title: a form or a menu of the owner's in here has uses of its own for these keys
        if (e.metaKey || e.ctrlKey || e.altKey || !target.matches('a[href^="#"]')) return;
        const all = pieces();
        const here = all.findIndex((p) => p.li.contains(target));
        if (here < 0) return;
        const to = e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : e.key in NEXT ? here + (NEXT[e.key] ?? 0) : -1;
        const next = all[to];
        if (!next) return;
        e.preventDefault();
        pull(next.story.id);
        next.story.querySelector<HTMLElement>('a[href^="#"]')?.focus({ preventScroll: true });
      }}
    >
      {children}
    </ol>
  );
}
