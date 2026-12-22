import type { ReactNode } from "react";
import { letter, typeset } from "@/lib/lettering";
import { cut, vars } from "@/components/Spine";
import styles from "./account.module.css";

/**
 * What each of these pages is: its name on the wall, and beside it a blank
 * sleeve stood on their shelf. The sleeve is the form.
 */
export default function Stand({
  title,
  about,
  shelf,
  children,
}: {
  title: string;
  /** what the page is for, under its name */
  about: ReactNode;
  /** what stands on the shelf already. until something does, the place kept for it */
  shelf?: ReactNode;
  /** what is on the sleeve */
  children: ReactNode;
}) {
  return (
    <div className={styles.stand}>
      <div className={styles.beside}>
        <Name>{title}</Name>
        <div className={styles.about}>{about}</div>
        <div className={styles.shelved}>{shelf ?? <span className={styles.place} aria-hidden="true" />}</div>
      </div>
      <div className={styles.sleeve}>{children}</div>
    </div>
  );
}

/** The heading, set to fill its column the way a title fills a spine. Anything from one letter to eighty. */
function Name({ children }: { children: string }) {
  const said = typeset(children);
  // in hundredths of the column
  const set = letter(said, { length: 100, depth: 44, max: 31, lines: 4 });
  if (!set) return <h1>{said}</h1>;
  return (
    <h1
      className={set.face === "system" ? `${styles.name} ${styles.system}` : styles.name}
      dir="auto"
      style={vars({ "--size": set.size, "--leading": set.leading, "--rise": set.rise })}
    >
      {set.lines.map((line, i) => (
        <span key={i} style={cut(line)}>
          {i ? " " : ""}
          {line.text}
        </span>
      ))}
    </h1>
  );
}
