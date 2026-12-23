/**
 * The database's shape, for the parts the app reads so far.
 *
 * Written by hand from what is in supabase/migrations because there
 * is no linked project to generate it from yet. Once there is, replace this
 * file wholesale with
 *
 *   npx supabase gen types typescript --linked > src/lib/database.types.ts
 *
 * and let the compiler say where the app and the schema disagree.
 */
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

type Audience = "private" | "invited" | "household" | "everyone";

type ProfileRow = {
  id: string;
  handle: string;
  display_name: string;
  bio: string;
  region: string;
  theme: Json;
  default_audience: Audience;
  created_at: string;
};

type WorkRow = {
  id: string;
  canonical_url: string;
  external_ids: Json;
};

type ShelfRow = {
  id: string;
  owner_id: string;
  name: string;
  slug: string;
  audience: Audience;
  opens_at: string | null;
  capsule_message: string | null;
  created_at: string;
};

type EntryRow = {
  id: string;
  shelf_id: string;
  work_id: string;
  title: string;
  kind: "youtube" | "film" | "tv" | "article" | "music" | "other";
  runtime: string | null;
  why: string;
  weight: number;
  highlighted: boolean;
  position: number;
  created_at: string;
};

/** A table whose `Needed` columns must be given on insert; the rest have defaults. */
type Table<Row, Needed extends keyof Row, Relationships extends unknown[] = []> = {
  Row: Row;
  Insert: Pick<Row, Needed> & Partial<Omit<Row, Needed>>;
  Update: Partial<Row>;
  Relationships: Relationships;
};

type Points<Name extends string, Column extends string, To extends string> = {
  foreignKeyName: Name;
  columns: [Column];
  isOneToOne: false;
  referencedRelation: To;
  referencedColumns: ["id"];
};

export type Database = {
  public: {
    Tables: {
      profiles: Table<ProfileRow, "id" | "handle" | "display_name">;
      works: Table<WorkRow, "canonical_url">;
      shelves: Table<ShelfRow, "owner_id" | "name" | "slug", [Points<"shelves_owner_id_fkey", "owner_id", "profiles">]>;
      entries: Table<
        EntryRow,
        "shelf_id" | "work_id" | "title" | "kind" | "why",
        [Points<"entries_shelf_id_fkey", "shelf_id", "shelves">, Points<"entries_work_id_fkey", "work_id", "works">]
      >;
    };
    Views: { [_ in never]: never };
    Functions: { work_for: { Args: { url: string }; Returns: string } };
    Enums: { [_ in never]: never };
    CompositeTypes: { [_ in never]: never };
  };
};

export type ProfileRecord = ProfileRow;
