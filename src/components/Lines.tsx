import { cutAt, justify } from "@/lib/lettering";
import { vars } from "./Spine";
import styles from "./Lines.module.css";

/**
 * A heading set the way a spine is: broken by hand, and each line opened or
 * closed along the width of the face until it runs the full measure.
 *
 * `em` is how many ems of type go to that measure, so fewer of them is
 * larger. The size comes from the box it is put in: anything with
 * `container-type: inline-size` round it, or a `--size` of its own.
 */
export default function Lines({
  as: Heading,
  of,
  em,
  narrow = em,
  id,
  className,
}: {
  as: "h1" | "h2";
  of: readonly string[];
  em: number;
  /** the same, on a phone */
  narrow?: number;
  id?: string;
  className?: string | undefined;
}) {
  return (
    <Heading id={id} className={`${styles.lines} ${className ?? ""}`} style={vars({ "--em": em, "--em-narrow": narrow })}>
      {of.map((text, i) => {
        const [wide, small] = [em, narrow].map((length) => {
          const { wdth, hang } = justify(text, { size: 1, length });
          return { wdth: wdth ?? 100, hang, ...cutAt(wdth ?? 100) };
        });
        return (
          <span
            key={text}
            style={vars({
              "--wdth": `${wide?.wdth}%`,
              "--wght": wide?.wght,
              "--track": `${wide?.track}em`,
              "--hang": wide?.hang,
              "--wdth-narrow": `${small?.wdth}%`,
              "--wght-narrow": small?.wght,
              "--track-narrow": `${small?.track}em`,
              "--hang-narrow": small?.hang,
            })}
          >
            {/* the space is for whoever hears it as one line */}
            {i ? " " : ""}
            {text}
          </span>
        );
      })}
    </Heading>
  );
}
