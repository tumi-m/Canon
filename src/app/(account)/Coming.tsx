"use client";

import dynamic from "next/dynamic";
import { useDrafts } from "@/components/AddLink";
import styles from "./account.module.css";

/* only for somebody who has something to be drawn */
const Kept = dynamic(() => import("./Kept"));

/**
 * What stands on the shelf beside the way in: the place that is kept for a
 * first piece; or, for somebody who has been adding things in this browser,
 * those, which they can take in with them. `stays` is for a copy with nowhere
 * to take them.
 */
export default function Coming({ stays = false }: { stays?: boolean }) {
  const drafts = useDrafts();
  if (!drafts.length)
    return (
      <p className={styles.place}>yours goes here.</p>
    );
  return (
    <div className={styles.coming}>
      <p>
        {drafts.length === 1 ? "this is" : "these are"} in this browser{stays ? " already." : ", and can come with you."}
      </p>
      <Kept entries={drafts} />
    </div>
  );
}
