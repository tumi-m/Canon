import { z } from "zod";

/**
 * The shapes the product is made of.
 *
 * These are the single source of truth for the two limits the plan insists on
 * being enforced in three places (DB CHECK, API, UI): a why is at most 200
 * characters and a note at most 300. The UI reads its `maxLength` from
 * WHY_MAX / NOTE_MAX so the three can never drift apart in the browser, and
 * the migration in M1 must carry the same numbers.
 */
export const WHY_MAX = 200;
export const NOTE_MAX = 300;

/** 3 is farza's red tier: the pieces that actually changed you. */
export const weightSchema = z.union([z.literal(1), z.literal(2), z.literal(3)]);
export type Weight = z.infer<typeof weightSchema>;

export const WEIGHT_LABEL: Record<Weight, string> = {
  1: "solid",
  2: "great",
  3: "changed me",
};

export const kindSchema = z.enum([
  "youtube",
  "film",
  "tv",
  "article",
  "music",
  "other",
]);
export type Kind = z.infer<typeof kindSchema>;

/** What a thing is, in the words people use for it. */
export const KIND_LABEL: Record<Kind, string> = {
  youtube: "a video",
  film: "a film",
  tv: "a series",
  article: "something to read",
  music: "music",
  other: "a link",
};

/** ISO 3166-1 alpha-2, lowercased — matches the `region` column in the plan. */
export const regionSchema = z
  .string()
  .regex(/^[a-z]{2}$/, "region must be a two-letter iso code, lowercase");
export type Region = z.infer<typeof regionSchema>;

export const handleSchema = z
  .string()
  .regex(/^[a-z0-9_]{3,20}$/, "handles are 3-20 chars: a-z, 0-9 and _");

/**
 * Who can see a shelf.
 *
 * Canon is not a public feed. A room is yours, and you name who walks into it:
 * the people you invite, and — for the shelves meant to outlast you — the
 * people a capsule is addressed to.
 *
 * This enum maps 1:1 to the `audience` column and to the `can_view_shelf` RLS
 * predicate, which docs/PLAN.md §7 calls `tier`. **None of it is enforced here.** These values
 * describe intent so the UI and the API agree with the database; Row Level
 * Security is the security boundary — `can_view_shelf` in
 * supabase/migrations/0001_canon_init.sql, proved in tests/rls/.
 */
export const audienceSchema = z.enum(["private", "invited", "household", "everyone"]);
export type Audience = z.infer<typeof audienceSchema>;

export const AUDIENCE_LABEL: Record<Audience, string> = {
  private: "only me",
  invited: "people i invite",
  household: "my household",
  everyone: "anyone with the link",
};

/**
 * A shelf sealed until a date, addressed to named people — the thing a canon
 * leaves behind. Sealed means sealed: before `opensAt` nobody but whoever
 * sealed it sees the contents, and that includes the people it is for. That
 * rule belongs in the RLS predicate, not in a component.
 */
export const capsuleSchema = z.object({
  title: z.string().min(1).max(120),
  /** a note to whoever opens it */
  message: z.string().max(NOTE_MAX),
  opensAt: z.date(),
  /** who it is addressed to, by email until they have an account */
  addressedTo: z.array(z.email()).min(1),
});
export type Capsule = z.infer<typeof capsuleSchema>;

export const shelfSchema = z.object({
  name: z.string().min(1).max(80),
  audience: audienceSchema,
  capsule: capsuleSchema.optional(),
});
export type Shelf = z.infer<typeof shelfSchema>;

/** Somewhere on the web. It is printed as a link for anybody to press, so no other kind of address will do. */
export const linkSchema = z
  .url("that does not look like a link. paste the whole address.")
  .refine((u) => /^https?:\/\//i.test(u), "only web links (http or https)");

export const workSchema = z.object({
  id: z.string().min(1),
  kind: kindSchema,
  title: z.string().min(1).max(200),
  url: linkSchema,
  youtubeId: z.string().optional(),
  /** as written by a human — "1hr 47m". parsed by lib/runtime. */
  runtime: z.string().min(1),
});
export type Work = z.infer<typeof workSchema>;

export const entrySchema = z.object({
  work: workSchema,
  why: z.string().min(1).max(WHY_MAX),
  weight: weightSchema,
  highlighted: z.boolean().default(false),
});
export type Entry = z.infer<typeof entrySchema>;

export const noteSchema = z.object({
  body: z.string().min(1).max(NOTE_MAX),
});

export const profileSchema = z.object({
  handle: handleSchema,
  displayName: z.string().min(1).max(80),
  bio: z.string().max(200),
  region: regionSchema,
  /** what a new shelf defaults to. a room is private until you open it. */
  audience: audienceSchema.default("invited"),
  entries: z.array(entrySchema),
});
export type Profile = z.infer<typeof profileSchema>;
