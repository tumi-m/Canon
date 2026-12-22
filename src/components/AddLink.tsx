"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { details } from "@/app/[handle]/actions";
import {
  DRAFTS_EVENT,
  DRAFTS_UNDER,
  dropDrafts,
  entryFromLink,
  everyDraft,
  kindFromUrl,
  loadDrafts,
  newLinkSchema,
  saveDrafts,
  type Accepts,
  type Draft,
  type NewLink,
} from "@/lib/drafts";
import { isOn } from "@/lib/keeping";
import { addressIn } from "@/lib/links";
import { KIND_LABEL, kindSchema, type Kind } from "@/lib/schema";
import { accountsEnabled } from "@/lib/supabase/env";
import { videoIdFrom } from "@/lib/youtube";
import { hasSession } from "./AccountLink";
import { shelfNameOf, Strip, WhichPaper, WhyField } from "./Paper";
import { DEFAULT_SHELF_NAMES } from "./room/world";
import { useKeeping } from "./useKeeping";
import controls from "./controls.module.css";
import styles from "./AddLink.module.css";

/**
 * The drafts for one canon, or with no handle for all of them, kept in step
 * across every view on the page — the panel, the room, and any other tab —
 * through one event and the storage event browsers already fire between tabs.
 */
export function useDrafts(handle?: string): Draft[] {
  const [drafts, setDrafts] = useState<Draft[]>([]);

  useEffect(() => {
    const read = () => setDrafts(handle === undefined ? everyDraft() : loadDrafts(handle));
    read();
    const onStorage = (e: StorageEvent) => {
      if (!e.key || (handle === undefined ? e.key.startsWith(DRAFTS_UNDER) : e.key === DRAFTS_UNDER + handle)) read();
    };
    window.addEventListener(DRAFTS_EVENT, read);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(DRAFTS_EVENT, read);
      window.removeEventListener("storage", onStorage);
    };
  }, [handle]);

  return drafts;
}

/** One more draft on this device. False if this browser would not keep it. */
export function keepDraft(handle: string, link: ReturnType<typeof newLinkSchema.parse>): boolean {
  const id =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  return saveDrafts(handle, [...loadDrafts(handle), entryFromLink(link, id)]);
}

type Field = "url" | "title" | "why" | "runtime" | "form";

/** What had been written when the form was closed without saving it, and which of it they wrote themselves. */
type Unfinished = { link: Partial<NewLink>; theirs: { title: boolean; runtime: boolean; kind: boolean } };

/**
 * Those, the last one last. A why can take all evening and escape is one key,
 * so the form comes back with it in. One place to keep them was not enough: a
 * piece that was refused can be opened again over one that is half written,
 * and closing the second threw the first away. In memory and no further: it is
 * nobody else's business, and a draft is what is kept.
 */
const unfinished: Unfinished[] = [];

/** The kinds somebody might have to say. That a video is one, its address says. */
const KINDS = kindSchema.options.filter((kind) => kind !== "youtube");

/**
 * Add something to a canon: a blank sleeve, and a band to write the why on.
 *
 * Paste a link and it is asked what it is called; what it answers goes in
 * wherever nothing has been typed yet, and never over anything that has. The
 * rest is validated with the same schema the server uses, so what is refused
 * there is refused here first.
 *
 * The same form does for a canon that is yours, where `onSave` puts the piece
 * on your shelf, and for one that is not, where it keeps a draft on this
 * device. Which of them it is, it finds out for itself.
 */
export function AddLinkForm({
  tone = "paper",
  accepts = { weight: 3, highlighted: false },
  shelfNames = DEFAULT_SHELF_NAMES,
  onSave,
  onClose,
  from,
  problem,
  news,
}: {
  /** "room" draws it for the dark, over the 3d room */
  tone?: "paper" | "room";
  /** the shelf it starts on — the one whose sign you were looking at */
  accepts?: Accepts;
  shelfNames?: readonly string[];
  /** returns false if it could not be kept */
  onSave: (link: ReturnType<typeof newLinkSchema.parse>) => boolean;
  onClose: () => void;
  /** what is written on it already */
  from?: Partial<NewLink> | undefined;
  /** and what was wrong with that */
  problem?: string | undefined;
  /** anything that happens while it is open */
  news?: ReactNode;
}) {
  const id = useId();
  const keeping = useKeeping();
  // something to put in it comes before something that was left in it
  const [left, setLeft] = useState(() => (from ? null : (unfinished.at(-1) ?? null)));
  /** which of those is the one in this form, and so not waiting any more */
  const mine = useRef(left);
  const written = from ?? left?.link;
  const [url, setUrl] = useState(written?.url ?? "");
  const [title, setTitle] = useState(written?.title ?? "");
  const [why, setWhy] = useState(written?.why ?? "");
  const [runtime, setRuntime] = useState(written?.runtime ?? "");
  const [kind, setKind] = useState<Kind | null>(written?.kind ?? null);
  const [shelf, setShelf] = useState<Accepts>(
    written?.weight ? { weight: written.weight, highlighted: written.highlighted ?? false } : accepts,
  );
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>(() => {
    // a link can be pasted that cannot be kept, and that is better known before the why than after it
    const unkept = from?.url ? newLinkSchema.shape.url.safeParse(from.url).error?.issues[0]?.message : undefined;
    return { ...(unkept ? { url: unkept } : {}), ...(problem ? { form: problem } : {}) };
  });
  const [found, setFound] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [put, setPut] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);

  /** what the person has written themselves, which nothing found may touch */
  const theirs = useRef(left?.theirs ?? { title: !!from?.title, runtime: !!from?.runtime, kind: !!from?.kind });
  const asked = useRef<string | null>(null);
  const soon = useRef<number | undefined>(undefined);

  const address = addressIn(url);
  const linked = newLinkSchema.shape.url.safeParse(address).success;
  const video = videoIdFrom(address);
  const there = linked && keeping ? isOn(keeping.entries, address) : undefined;

  const ask = async (text: string) => {
    window.clearTimeout(soon.current);
    const link = addressIn(text);
    if (link === asked.current) return;
    asked.current = link;
    // whatever was found belonged to the last link
    setFound(null);
    setAsking(false);
    if (!theirs.current.title) setTitle("");
    if (!theirs.current.runtime) setRuntime("");
    if (!theirs.current.kind) setKind(null);
    if (!newLinkSchema.shape.url.safeParse(link).success) return;
    // a video anybody can ask about. any other page is only looked up for somebody signed in, and from anybody else
    // it was sent to be told nothing: what they are adding is their own business until they add it
    if (!videoIdFrom(link) && !(accountsEnabled() && hasSession())) return;
    setAsking(true);
    // it is allowed not to know, and says nothing if it does not: the boxes are there to be typed in
    const said = await details(link).catch(() => null);
    if (asked.current !== link) return;
    setAsking(false);
    if (!said) return;
    setFound(said.title);
    if (!theirs.current.title) {
      setTitle(said.title);
      setErrors((was) => ({ ...was, title: undefined }));
    }
    if (!theirs.current.runtime && said.runtime) setRuntime(said.runtime);
    if (!theirs.current.kind && said.kind !== "youtube") setKind(said.kind);
  };
  const askNow = useRef(ask);
  askNow.current = ask;

  /** what would be lost if it closed now: anything they wrote, or a link they put in it themselves */
  const losing = useRef<Unfinished | null>(null);
  losing.current =
    why.trim() || theirs.current.title || theirs.current.runtime || (url.trim() && url !== from?.url)
      ? { link: { url, title, why, runtime, ...(kind ? { kind } : {}), ...shelf }, theirs: theirs.current }
      : null;

  useEffect(() => {
    const waiting = mine.current ? unfinished.indexOf(mine.current) : -1;
    if (waiting >= 0) unfinished.splice(waiting, 1);
    // a link it came with is asked about at once, and the why is what is left to write
    if (written?.url) void askNow.current(written.url);
    const say = form.current?.querySelector("textarea");
    (written?.url && !first.current?.matches("[aria-invalid]") ? say : first.current)?.focus();
    // on the end of what is there, to go on from
    say?.setSelectionRange(say.value.length, say.value.length);
    return () => {
      window.clearTimeout(soon.current);
      asked.current = null;
      // however it was closed, and whatever was opened over it. anything older goes on waiting behind it
      mine.current = losing.current;
      if (mine.current) unfinished.push(mine.current);
    };
    // only as it opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const another = ((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value === "another";
    const parsed = newLinkSchema.safeParse({
      url: address,
      title,
      why,
      weight: shelf.weight,
      highlighted: shelf.highlighted,
      runtime: runtime.trim() || undefined,
      kind: kind ?? undefined,
    });
    const next: Partial<Record<Field, string>> = {};
    for (const issue of parsed.error?.issues ?? []) {
      const at = issue.path[0] as Field;
      next[at] ??= issue.message;
    }
    if (there) next.url = "that one is already on your shelf.";
    if (!parsed.success || Object.values(next).some(Boolean)) {
      setErrors(next);
      // to the first thing that needs another go, once the page says which that is
      window.setTimeout(() => form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus());
      return;
    }
    if (!onSave(parsed.data)) {
      setErrors({ form: "this browser would not keep it. private browsing, perhaps?" });
      return;
    }
    // it is somewhere else now, so there is nothing here to lose
    empty();
    if (!another) return onClose();
    setPut(parsed.data.title);
    form.current?.parentElement?.scrollTo({ top: 0 });
  };

  /** A blank sleeve again. */
  const empty = () => {
    asked.current = null;
    theirs.current = { title: false, runtime: false, kind: false };
    losing.current = null;
    setLeft(null);
    setUrl("");
    setTitle("");
    setWhy("");
    setRuntime("");
    setKind(null);
    setFound(null);
    setErrors({});
    first.current?.focus();
  };

  const field = (name: Field) => ({
    id: `${id}-${name}`,
    className: controls.field,
    "aria-invalid": errors[name] ? true : undefined,
    "aria-describedby": errors[name] ? `${id}-${name}-problem` : undefined,
  });
  const wrong = (name: Field) =>
    errors[name] ? (
      <p id={`${id}-${name}-problem`} className={controls.problem} role="alert">
        {errors[name]}
      </p>
    ) : null;

  return (
    <Sheet tone={tone} onClose={onClose}>
      <form ref={form} className={styles.sleeve} onSubmit={submit} noValidate>
        {news}
        <div className={styles.part}>
          <div className={styles.head}>
            <h2 className={styles.heading}>paste a link,</h2>
            <button type="button" className={controls.plain} onClick={onClose}>
              never mind
            </button>
          </div>

          {left ? (
            <p className={styles.note}>
              this is what you had written.{" "}
              <button type="button" className={controls.plain} onClick={empty}>
                start again
              </button>
            </p>
          ) : null}

          <div className={styles.line}>
            <label className={controls.label} htmlFor={`${id}-url`}>
              the link
            </label>
            <input
              ref={first}
              {...field("url")}
              type="url"
              inputMode="url"
              autoComplete="off"
              placeholder="https://…"
              value={url}
              onChange={(e) => {
                const text = e.target.value;
                setUrl(text);
                setPut(null);
                setErrors((was) => ({ ...was, url: undefined, form: undefined }));
                window.clearTimeout(soon.current);
                // a paste is finished; somebody typing one out is not
                const pasted = (e.nativeEvent as InputEvent).inputType === "insertFromPaste";
                soon.current = window.setTimeout(() => void ask(text), pasted ? 0 : 600);
              }}
              onPaste={(e) => {
                // a share button often wraps the link in a sentence, which a url box would throw away
                const text = e.clipboardData.getData("text");
                const inside = addressIn(text);
                if (e.currentTarget.value || inside === text) return;
                e.preventDefault();
                setUrl(inside);
                void ask(inside);
              }}
              onBlur={() => void ask(url)}
            />
            {wrong("url")}
            <p className={styles.found} role="status">
              {put
                ? `“${put}” is on the shelf. what is next?`
                : there
                  ? `that one is already on your shelf: “${there.work.title}”.`
                  : found
                    ? `found it: ${found}`
                    : asking
                      ? "asking what it is called…"
                      : null}
              {video ? <span>a youtube video. it will play on the set in the room.</span> : null}
            </p>
          </div>

          <div className={styles.line}>
            <label className={controls.label} htmlFor={`${id}-title`}>
              what it is called
            </label>
            <input
              {...field("title")}
              value={title}
              maxLength={200}
              autoComplete="off"
              dir="auto"
              onChange={(e) => {
                setTitle(e.target.value);
                theirs.current.title = e.target.value !== "";
                setErrors((was) => ({ ...was, title: undefined }));
              }}
            />
            {wrong("title")}
          </div>

          <div className={styles.pair}>
            <div className={styles.line}>
              <label className={controls.label} htmlFor={`${id}-runtime`}>
                how long <span className={styles.optional}>if you know</span>
              </label>
              <input
                {...field("runtime")}
                placeholder="1hr 47m"
                value={runtime}
                maxLength={20}
                autoComplete="off"
                onChange={(e) => {
                  setRuntime(e.target.value);
                  theirs.current.runtime = e.target.value !== "";
                  setErrors((was) => ({ ...was, runtime: undefined }));
                }}
              />
            </div>
            {linked && !video ? (
              <div className={styles.line}>
                <label className={controls.label} htmlFor={`${id}-kind`}>
                  what it is
                </label>
                <select
                  id={`${id}-kind`}
                  className={controls.field}
                  value={kind ?? kindFromUrl(address)}
                  onChange={(e) => {
                    setKind(kindSchema.parse(e.target.value));
                    theirs.current.kind = true;
                  }}
                >
                  {KINDS.map((k) => (
                    <option key={k} value={k}>
                      {k === "other" ? "something else" : KIND_LABEL[k]}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
          </div>
          {wrong("runtime")}
        </div>

        <Strip weight={shelf.weight} className={styles.band}>
          <p className={styles.say} aria-hidden="true">
            and say why.
          </p>
          <WhyField
            label="why it is here"
            value={why}
            problem={errors.why}
            onChange={(next) => {
              setWhy(next);
              setErrors((was) => ({ ...was, why: undefined }));
            }}
          />
        </Strip>

        <div className={styles.part}>
          <WhichPaper value={shelf} onChange={setShelf} names={shelfNames} inRoom={tone === "room"} />
          {wrong("form")}
          <div className={styles.actions}>
            <button type="submit" className={controls.go}>
              put it on the shelf
            </button>
            {keeping ? (
              <button type="submit" value="another" className={controls.press}>
                and add another
              </button>
            ) : null}
          </div>
          {keeping ? null : (
            <p className={styles.note}>
              this is a draft. it stays in this browser{accountsEnabled() ? "" : " until sign-in exists"}, marked as one, and
              nobody else can see it.
            </p>
          )}
        </div>
      </form>
    </Sheet>
  );
}

/**
 * What the form is laid over the page on. On the page that is a real dialog,
 * so the browser keeps the keyboard in it and gives it back afterwards. The
 * room does that for itself, and has the keyboard walking about besides:
 * nothing typed in here is for it.
 */
function Sheet({ tone, onClose, children }: { tone: "paper" | "room"; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  // closed before it is gone, or the browser forgets to give the keyboard back to whatever opened it
  useLayoutEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);

  const named = "add something to the shelves";
  if (tone === "room")
    return (
      <div
        className={`${styles.sheet} ${styles.room}`}
        role="dialog"
        aria-modal="true"
        aria-label={named}
        data-on="night"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") onClose();
        }}
      >
        {children}
      </div>
    );
  return (
    <dialog
      ref={dialog}
      className={styles.sheet}
      aria-label={named}
      onCancel={(e) => {
        e.preventDefault();
        close.current();
      }}
    >
      {children}
    </dialog>
  );
}

/** Drafts, each one plainly a draft and each one removable. */
function Drafts({
  drafts,
  problems,
  last,
}: {
  drafts: readonly Draft[];
  problems?: ReadonlyMap<string, string>;
  /** where the keyboard goes when there are none left */
  last?: RefObject<HTMLElement | null>;
}) {
  const list = useRef<HTMLUListElement>(null);
  const remove = (draft: Draft, pressed: HTMLElement) => {
    // the button goes with the draft. the keyboard is moved on to the next one first, or it is left nowhere on the page
    const all = [...(list.current?.querySelectorAll("button") ?? [])];
    const at = all.findIndex((button) => button === pressed);
    (all[at + 1] ?? all[at - 1] ?? last?.current)?.focus();
    dropDrafts([draft]);
  };
  return (
    <ul ref={list} className={styles.drafts}>
      {drafts.map((d) => (
        <li key={`${d.on} ${d.work.id}`} className={styles.draft}>
          <span className={styles.badge}>draft</span>
          <div className={styles.draftSaid}>
            <a href={d.work.url} target="_blank" rel="noopener noreferrer" className={styles.draftTitle} dir="auto">
              {d.work.title}
            </a>
            <p className={styles.draftWhy} dir="auto">
              {d.why}
            </p>
            {problems?.get(d.work.id) ? (
              <p className={controls.problem} role="alert" dir="auto">
                {problems.get(d.work.id)}
              </p>
            ) : null}
          </div>
          <span className={styles.draftShelf}>{shelfNameOf(d)}</span>
          <button className={`${controls.plain} ${styles.remove}`} onClick={(e) => remove(d, e.currentTarget)} aria-label={`remove ${d.work.title}`}>
            remove
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * On the page of a canon that is not yours, or before there are accounts: the
 * way to add something, in a line, until something has been; then what has
 * been added on this device so far. On a shelf with nothing to be seen on it
 * there is nothing to add to, so only what was added before is there.
 */
export function DraftShelf({ handle, shut = false }: { handle: string; shut?: boolean }) {
  const drafts = useDrafts(handle);
  const [open, setOpen] = useState(false);
  const adds = useRef<HTMLButtonElement>(null);
  if (shut && !drafts.length) return null;

  return (
    <section className={styles.device} aria-label="on this device">
      <div className={drafts.length ? styles.panel : undefined}>
        <div className={drafts.length ? styles.panelHead : styles.invite}>
          {drafts.length ? (
            <h2 className={styles.panelTitle}>on this device</h2>
          ) : (
            <p>something of your own to add? it goes on the shelves in the room, and only this browser keeps it.</p>
          )}
          {/* one button, whether or not there are drafts: the form gives the keyboard back to whatever opened it, and
              the first draft used to put another in its place */}
          {shut ? null : (
            <button ref={adds} className={`${controls.press} ${styles.adds}`} onClick={() => setOpen(true)}>
              <span className={controls.plus}>+</span> add a link
            </button>
          )}
          <noscript>
            <p>adding something takes javascript.</p>
          </noscript>
        </div>
        {drafts.length ? <Drafts drafts={drafts} last={adds} /> : null}
      </div>
      {open ? <AddLinkForm onSave={(link) => keepDraft(handle, link)} onClose={() => setOpen(false)} /> : null}
    </section>
  );
}

/**
 * On your own page, and only when there are some: what was added on this
 * device before you had an account, or would not save, and the way in for it.
 * That is on whosever canon you were looking at when you added it, so it is
 * all of them that are asked for.
 */
export function DraftsToMove() {
  const keeping = useKeeping();
  const drafts = useDrafts();
  const [moving, setMoving] = useState(false);
  const [problems, setProblems] = useState<ReadonlyMap<string, string>>(new Map());

  // all of this goes with the last of them, and the keyboard was on it: on to what comes next, which is the shelf they went to
  const any = drafts.length > 0;
  const had = useRef(false);
  useEffect(() => {
    if (had.current && !any && document.activeElement === document.body)
      document.querySelector<HTMLElement>("#canon-view :is(h3 a, h4 a, button)")?.focus({ preventScroll: true });
    had.current = any;
  }, [any]);

  if (!keeping || !drafts.length) return null;
  const one = drafts.length === 1;

  const move = async () => {
    setMoving(true);
    setProblems(await keeping.bringIn(drafts));
    setMoving(false);
  };

  return (
    <section className={`${styles.panel} ${styles.waiting}`} aria-labelledby="drafts-to-move">
      <div className={styles.panelHead}>
        <h2 id="drafts-to-move" className={styles.panelTitle}>
          on this device
        </h2>
        <p className={styles.empty}>{one ? "this is in this browser and not on your shelf yet." : "these are in this browser and not on your shelf yet."}</p>
        <button className={controls.press} onClick={() => void move()} aria-disabled={moving || undefined}>
          {moving ? "moving…" : one ? "move it in" : "move them in"}
        </button>
      </div>
      <Drafts drafts={drafts} problems={problems} />
    </section>
  );
}
