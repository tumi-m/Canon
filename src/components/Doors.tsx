import type { ReactNode } from "react";
import { DEFAULT_VENUE, VENUES, type VenueId } from "./room/venues";
import styles from "./Doors.module.css";

/*
 * Five ways in, drawn in the same elevation as the shelf: a silhouette, what
 * is seen through it, its ironwork, and what the light shows inside once it
 * is on. All in a 64 x 98 box, standing on its bottom edge.
 */
const DRAWN: Record<VenueId, { wall: ReactNode; opening: ReactNode; iron: ReactNode; inside: ReactNode }> = {
  den: {
    wall: <path d="M8 12H52V96H8Z" />,
    opening: <path d="M14 18H46V96H14Z" />,
    iron: <path d="M18 23H28V50H18ZM32 23H42V50H32ZM18 57H28V90H18ZM32 57H42V90H32Z" />,
    // an armchair and a standard lamp
    inside: (
      <path d="M19 74Q19 71 22 71H32Q35 71 35 74V82H19ZM15.5 80Q15.5 78 17.5 78Q19.5 78 19.5 80V84H34.5V80Q34.5 78 36.5 78Q38.5 78 38.5 80V93H15.5ZM17 93H19V96H17ZM35 93H37V96H35ZM41.4 60H42.6V96H41.4ZM38 60L40 52H44L46 60Z" />
    ),
  },
  library: {
    wall: <path d="M6 96V40Q6 14 30 0Q54 14 54 40V96Z" />,
    opening: <path d="M13 96V42Q13 20 30 9Q47 20 47 42V96Z" />,
    iron: <path d="M28.8 9H31.2V96H28.8ZM13 44H25V47H13ZM35 44H47V47H35ZM13 76H25V79H13ZM35 76H47V79H35Z" />,
    // three shelves of it
    inside: (
      <path d="M13 46H47V48H13ZM13 62H47V64H13ZM13 78H47V80H13ZM16 34H19V46H16ZM20 37H22V46H20ZM24 32H28V46H24ZM35 35H37V46H35ZM39 38H43V46H39ZM15 52H18V62H15ZM20 54H25V62H20ZM30 51H33V62H30ZM37 53H39V62H37ZM16 69H21V78H16ZM26 67H28V78H26ZM34 70H40V78H34ZM42 68H45V78H42Z" />
    ),
  },
  vault: {
    wall: <path d="M0 30H60V96H0Z" />,
    opening: <circle cx="30" cy="62" r="25" />,
    iron: (
      <path
        fillRule="evenodd"
        d="M28.6 45H31.4V79H28.6ZM13 60.6H47V63.4H13ZM18.2 62a11.8 11.8 0 1 0 23.6 0a11.8 11.8 0 1 0 -23.6 0ZM19.8 62a10.2 10.2 0 1 0 20.4 0a10.2 10.2 0 1 0 -20.4 0Z"
      />
    ),
    // rows of deposit boxes
    inside: (
      <path d="M11 48H49V49.4H11ZM6 57H54V58.4H6ZM5 66H55V67.4H5ZM8 75H52V76.4H8ZM17 40H18.4V84H17ZM29.3 37H30.7V87H29.3ZM41.6 40H43V84H41.6Z" />
    ),
  },
  seedbank: {
    wall: <path d="M14 96V8L46 2V96Z" />,
    opening: <path d="M21 60H39V96H21ZM19 14L41 10V30L19 32Z" />,
    iron: <path d="M29.2 60H30.8V96H29.2Z" />,
    // trays, down both sides of a cold passage
    inside: (
      <path d="M21 68H27V69.4H21ZM33 68H39V69.4H33ZM21 75H27V76.4H21ZM33 75H39V76.4H33ZM21 82H27V83.4H21ZM33 82H39V83.4H33ZM21 89H27V90.4H21ZM33 89H39V90.4H33Z" />
    ),
  },
  cinema: {
    wall: <path d="M6 40H54V96H6ZM-2 22H62V40H-2Z" />,
    opening: <path d="M11 46H29V96H11ZM31 46H49V96H31ZM3 27H57V35H3Z" />,
    iron: <path d="M15 54H25V66H15ZM35 54H45V66H35Z" />,
    // the backs of four heads, and the screen
    inside: (
      <path d="M30 46H30.9V96H29.1V46ZM14 90a3 3 0 0 1 6 0V96H14ZM22 90a3 3 0 0 1 6 0V96H22ZM33 90a3 3 0 0 1 6 0V96H33ZM41 90a3 3 0 0 1 6 0V96H41ZM15 54H45V78H15Z" />
    ),
  },
};

/** One door on its own. Lit is the one you would go in by. */
export function Door({ venue, lit = false, className }: { venue: VenueId; lit?: boolean; className?: string | undefined }) {
  const { wall, opening, iron, inside } = DRAWN[venue];
  return (
    <svg className={`${styles.door} ${lit ? styles.lit : ""} ${className ?? ""}`} viewBox="-2 -2 64 98" aria-hidden="true">
      <g className={styles.wall}>{wall}</g>
      <g className={styles.opening}>{opening}</g>
      <g className={styles.iron}>{iron}</g>
      <g className={styles.inside}>{inside}</g>
    </svg>
  );
}

/**
 * Which building to walk into: five doors, one with its light on.
 *
 * Plain radio buttons, so it works as part of a form before there is any
 * javascript. Give it `value` and `onChange` to drive it from a component;
 * leave them off and it looks after itself.
 */
export default function Doors({
  name = "venue",
  value,
  onChange,
  on = "wall",
  className,
}: {
  name?: string;
  value?: VenueId;
  onChange?: (venue: VenueId) => void;
  /** what it is drawn against: the wall of the page, or the dark */
  on?: "wall" | "night";
  className?: string | undefined;
}) {
  return (
    <fieldset className={`${styles.doors} ${on === "night" ? styles.night : ""} ${className ?? ""}`} data-on={on}>
      <legend className="sr-only">which building</legend>
      {VENUES.map(({ id, name: called }) => (
        <label key={id} className={styles.way}>
          <input
            type="radio"
            name={name}
            value={id}
            {...(value === undefined
              ? { defaultChecked: id === DEFAULT_VENUE }
              : { checked: value === id, onChange: () => onChange?.(id) })}
          />
          <Door venue={id} />
          <span className={styles.name}>{called}</span>
        </label>
      ))}
    </fieldset>
  );
}
