import { z } from "zod";
import { isTooLong } from "./links";
import { LONGEST, toMinutes } from "./runtime";
import { entrySchema, kindSchema, linkSchema, WHY_MAX, weightSchema, type Entry, type Kind, type Weight } from "./schema";
import { videoIdFrom } from "./youtube";

/**
 * Adding to a canon, where there is nowhere to save it.
 *
 * On a canon that is not yours, or before there are accounts, what somebody
 * adds is a *draft*: validated exactly as the real write is, kept in this
 * browser only, and marked as a draft everywhere it is shown. Nothing here
 * pretends to have saved anything to anybody's canon. On your own, a draft is
 * what could not be saved, or was made before you had signed in, waiting to
 * be moved in.
 */

/** Two ways not to be read: no telling what it says, or far more than anything takes. */
const unread = (written: string) =>
  /^(\d{3,}\s*h|\d{5})/i.test(written) ? `${LONGEST / 60} hours is the most anything here can take.` : "say it like 1h 47m, or leave it blank.";

/**
 * Without the half characters. An emoji is two of whatever text is counted in,
 * so one cut to a length can end on half of one. Nobody can see that or type
 * it, and the database will not take anything that has one in it.
 */
export const whole = (text: string) => text.replace(/\p{Cs}/gu, "");

/** What the form collects, and what the server action takes. */
export const newLinkSchema = z.object({
  /** the limit is here and not on every link: a draft from before there was one can still be read, and told what is wrong */
  url: linkSchema.refine((url) => !isTooLong(url), "that address is too long to keep."),
  title: z.string().overwrite(whole).trim().min(1, "give it a title.").max(200, "keep the title under 200 characters."),
  why: z
    .string()
    .overwrite(whole)
    .trim()
    .min(1, "say why it is here. that is the point of a canon.")
    .max(WHY_MAX, `keep the why to ${WHY_MAX} characters.`),
  weight: weightSchema,
  /** "played to death": the pieces somebody keeps going back to */
  highlighted: z.boolean().default(false),
  runtime: z
    .string()
    .trim()
    .max(20, "keep the length short, like 1h 47m.")
    .refine((r) => !r || toMinutes(r) > 0, { error: (issue) => unread(String(issue.input)) })
    .optional(),
  /** what they say it is, where the address does not settle it */
  kind: kindSchema.optional(),
});
export type NewLink = z.input<typeof newLinkSchema>;

/** Best guess at what a link is, from where it points. Wrong guesses are harmless. */
export function kindFromUrl(url: string): Kind {
  let host = "";
  try {
    host = new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "other";
  }
  const on = (...domains: string[]) => domains.some((d) => host === d || host.endsWith(`.${d}`));
  if (videoIdFrom(url)) return "youtube";
  if (on("netflix.com", "imdb.com", "letterboxd.com", "mubi.com", "criterionchannel.com")) return "film";
  if (on("spotify.com", "bandcamp.com", "soundcloud.com", "music.apple.com", "tidal.com")) return "music";
  if (on("wikipedia.org", "substack.com", "medium.com", "nytimes.com", "newyorker.com")) return "article";
  return "other";
}

/** What it goes down as: a video is a video whatever anybody calls it, and nothing else is one. */
export function kindOf({ url, kind }: { url: string; kind?: Kind | undefined }): Kind {
  const guess = kindFromUrl(url);
  return guess === "youtube" || !kind || kind === "youtube" ? guess : kind;
}

export const DRAFT_PREFIX = "draft-";

export function isDraft(entry: Entry): boolean {
  return entry.work.id.startsWith(DRAFT_PREFIX);
}

/** Turn a validated form into an entry, shaped exactly like a saved one. */
export function entryFromLink(link: z.output<typeof newLinkSchema>, id: string): Entry {
  const youtubeId = videoIdFrom(link.url) ?? undefined;
  return entrySchema.parse({
    work: {
      id: `${DRAFT_PREFIX}${id}`,
      kind: kindOf(link),
      title: link.title,
      url: link.url,
      ...(youtubeId ? { youtubeId } : {}),
      runtime: link.runtime || "—",
    },
    why: link.why,
    weight: link.weight,
    highlighted: link.highlighted,
  });
}

/**
 * Read drafts back out of storage. Storage is input like any other — it can
 * be stale, hand-edited or from an older build — so every entry is parsed
 * again and anything that does not parse is dropped rather than trusted.
 */
export function parseStored(raw: string | null): Entry[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  return data.flatMap((item) => {
    const parsed = entrySchema.safeParse(item);
    return parsed.success && isDraft(parsed.data) ? [parsed.data] : [];
  });
}

/** Where the drafts for one canon are kept, and what every such place starts with. */
export const DRAFTS_UNDER = "canon:drafts:";
const key = (handle: string) => `${DRAFTS_UNDER}${handle}`;
/** fired on this page whenever the drafts change, so every view can follow */
export const DRAFTS_EVENT = "canon:drafts";

/**
 * Where the shelf somebody starts on the front page is kept, before there is
 * an account to keep it in. It stands where a handle does, and could never be
 * one, so it is nobody's canon; and it is under the same roof as the rest, so
 * a canon made later is offered it with everything else on the device.
 */
export const HERE = "your own";

/** A draft, and whose canon it was added on, which is where it has to be cleared from. */
export type Draft = Entry & { readonly on: string };

export function loadDrafts(handle: string): Draft[] {
  try {
    return parseStored(window.localStorage.getItem(key(handle))).map((entry) => ({ ...entry, on: handle }));
  } catch {
    // private mode, storage blocked, or no window: there are simply no drafts
    return [];
  }
}

/**
 * Everything added on this device, whosever canon it was added on. Before
 * there is an account there is no page of one's own to add to, so the drafts
 * somebody arrives with are all under other people's handles.
 */
export function everyDraft(): Draft[] {
  try {
    const { localStorage } = window;
    const all = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? "");
    // in an order of their own: the browser gives them in any it likes
    return all.filter((name) => name.startsWith(DRAFTS_UNDER)).sort().flatMap((name) => loadDrafts(name.slice(DRAFTS_UNDER.length)));
  } catch {
    return [];
  }
}

export function saveDrafts(handle: string, drafts: readonly Entry[]): boolean {
  try {
    window.localStorage.setItem(key(handle), JSON.stringify(drafts.map((draft) => entrySchema.parse(draft))));
    window.dispatchEvent(new CustomEvent(DRAFTS_EVENT, { detail: handle }));
    return true;
  } catch {
    return false;
  }
}

/** Take these off the device, each from where it was, and leave everything else there. */
export function dropDrafts(gone: readonly Draft[]): void {
  for (const on of new Set(gone.map((draft) => draft.on))) {
    const ids = new Set(gone.flatMap((draft) => (draft.on === on ? draft.work.id : [])));
    saveDrafts(on, loadDrafts(on).filter((draft) => !ids.has(draft.work.id)));
  }
}

/** Say something else about one, where it stands. False if this browser would not keep it. */
export function changeDraft(draft: Draft, to: Partial<Pick<Entry, "why" | "weight" | "highlighted">>): boolean {
  return saveDrafts(draft.on, loadDrafts(draft.on).map((d) => (d.work.id === draft.work.id ? { ...d, ...to } : d)));
}

/** One that was taken away, back in the place it had. */
export function returnDraft(draft: Draft, at: number): boolean {
  const rest = loadDrafts(draft.on).filter((d) => d.work.id !== draft.work.id);
  return saveDrafts(draft.on, [...rest.slice(0, at), draft, ...rest.slice(at)]);
}

export type Accepts = { weight: Weight; highlighted: boolean };
