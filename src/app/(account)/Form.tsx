"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { useFormStatus } from "react-dom";

/*
 * The two parts of these forms that are better for being alive. Everything
 * works without them: the forms post, and the page that comes back says what
 * happened. What they add is that nothing typed is lost over a mistake, that
 * the keyboard is where the news is, and that a slow answer looks like one.
 */

/**
 * What was last sent. An answer is a new page, with new empty fields on it.
 * Only ever in memory: an email address has no business in a url or in storage.
 */
let last: FormData | null = null;

/** To the field that needs another go, or else to the message: either way it is read out. */
function attend() {
  const find = (what: string) => document.querySelector<HTMLElement>(`main ${what}`);
  (find("[aria-invalid=true]") ?? find("[data-said]"))?.focus();
}

export function Submit({
  children,
  busy,
  again = false,
  className,
}: {
  children: string;
  busy: string;
  /** this page is an answer, and the form is still wanted: put back what was in it */
  again?: boolean;
  className?: string | undefined;
}) {
  const { pending } = useFormStatus();
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const form = button.current?.form;
    if (!form) return;
    for (const [name, value] of (again && last) || []) {
      const field = form.elements.namedItem(name);
      const ours = field instanceof HTMLInputElement && field.type === "hidden";
      if (field && "value" in field && !ours) field.value = String(value);
    }
    const remember = () => {
      last = new FormData(form);
    };
    // react empties a form when its action has run, whatever came of it
    const keep = (event: Event) => event.preventDefault();
    form.addEventListener("submit", remember);
    form.addEventListener("reset", keep);
    return () => {
      form.removeEventListener("submit", remember);
      form.removeEventListener("reset", keep);
    };
  }, [again]);

  // the same mistake twice is the same page, so nothing on it is new enough to announce itself
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current && !pending) attend();
    sent.current = pending;
  }, [pending]);

  return (
    <button
      ref={button}
      className={className}
      // not `disabled`, which would drop the keyboard's place on the page
      aria-disabled={pending || undefined}
      onClick={(event) => {
        if (pending) event.preventDefault();
      }}
    >
      {pending ? busy : children}
    </button>
  );
}

/** What just happened, in words, on its own strip of paper. */
export function Said({ role, id, className, children }: { role: "alert" | "status"; id?: string; className?: string | undefined; children: ReactNode }) {
  useEffect(attend, []);
  return (
    <div role={role} id={id} className={className} tabIndex={-1} data-said="">
      {children}
    </div>
  );
}
