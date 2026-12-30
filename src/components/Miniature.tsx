import type { Entry } from "@/lib/schema";
import { draw, spanOf, TALL } from "@/lib/spine";
import { shelvesOf } from "./Shelves";
import { clothOf } from "./cloth";
import styles from "./Masthead.module.css";

/** A whole canon, shelf after shelf, small enough to sit in a line of text. To scale, like the big one. */
export default function Miniature({ entries, className }: { entries: readonly Entry[]; className?: string | undefined }) {
  const pieces = shelvesOf(entries).flatMap((shelf) => shelf.entries.map(draw));
  const total = pieces.reduce((sum, piece) => sum + spanOf(piece), 0);
  let x = 0;
  return (
    <svg className={className} viewBox={`0 0 ${total} 100`} preserveAspectRatio="none" aria-hidden="true">
      {pieces.map((piece) => {
        const high = (piece.height * TALL * 100) / (1.06 * TALL);
        const at = x;
        x += spanOf(piece);
        return (
          <g key={piece.id} className={clothOf(piece)}>
            <rect className={styles.tiny} x={at} y={100 - high} width={spanOf(piece)} height={high} />
          </g>
        );
      })}
    </svg>
  );
}
