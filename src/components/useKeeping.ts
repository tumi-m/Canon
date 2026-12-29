"use client";

import { createContext, useContext } from "react";
import type { Keeps } from "@/lib/arrange";
import type { Changed, Held } from "@/lib/keeping";
import type { Kept, Link } from "@/lib/shelf";
import type { Draft, NewLink } from "@/lib/drafts";

/** Something to put in the form before it is opened: a link that was pasted, or one that would not save and why. */
export type Begun = { readonly link?: Partial<NewLink>; readonly problem?: string };

/** `was` is the piece as it is without the change, which for a moment longer is not how the page has it */
export type Refused = { readonly was: Kept; readonly to: Changed; readonly problem: string; readonly signedOut: boolean };

/** What the owner of the canon on the page can do to it. */
export type Keeping = {
  readonly handle: string;
  /** it is kept in this browser and nowhere else: the shelf somebody starts on the front page */
  readonly here?: boolean;
  /** the shelf as it will be once everything asked for has been done */
  readonly entries: readonly Held[];
  /** may anybody with the link see it? */
  readonly open: boolean;
  readonly letIn: (everyone: boolean) => void;
  /** open the form */
  readonly begin: (from?: Begun) => void;
  /** comes back with the piece as it is while it is being saved, by the name it goes on having here */
  readonly add: (link: Link) => Kept | null;
  /** `entry` as they were looking at it, and only what is to be different */
  readonly say: (entry: Kept, to: Changed) => void;
  /** to be the `to`th on its own shelf. `held` is what was pressed, and stays under the finger */
  readonly move: (entry: Kept, to: number, held?: HTMLElement) => void;
  readonly takeOff: (entry: Kept) => void;
  /** puts drafts on the shelf. comes back with what was wrong with the ones that are still drafts */
  readonly bringIn: (drafts: readonly Draft[]) => Promise<ReadonlyMap<string, string>>;
  /** where what they move in the room is kept. the shelf on the front page has no room */
  readonly room?: Keeps;
  /** whoever is looking has gone into the room, or come out of it. nothing on the page can be seen from in there */
  readonly stepIn: (inside: boolean) => void;
  /** the last thing there was to say about any of this, for whoever is saying it in there */
  readonly news?: { readonly key: number; readonly words: string } | undefined;
  /** changes to a piece that did not save, with what was written, by work */
  readonly refused: ReadonlyMap<string, Refused>;
  readonly forgive: (work: string) => void;
};

export const KeepingContext = createContext<Keeping | null>(null);

/** Null for anybody but the owner, which is how everything on the page knows whose it is. */
export const useKeeping = (): Keeping | null => useContext(KeepingContext);
