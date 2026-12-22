import type { ReactNode } from "react";
import type { Entry, Region, Weight } from "@/lib/schema";
import { draw, layOut, MEASURE, pileScaleFor, scaleFor, smallerThan, spanOf } from "@/lib/spine";
import { widthOf } from "@/lib/lettering";
import { DEFAULT_SHELF_NAMES } from "./room/world";
import Shelf from "./Shelf";
import styles from "./Shelves.module.css";

/**
 * The shelves the room puts things on, in the order the page reads them. A
 * piece is on the one that says what it did to you, and in the order its
 * owner put it there.
 */
export const SHELVES: readonly { weight: Weight; name: string }[] = [
  { weight: 3, name: DEFAULT_SHELF_NAMES[0] },
  { weight: 2, name: DEFAULT_SHELF_NAMES[2] },
  { weight: 1, name: DEFAULT_SHELF_NAMES[3] },
];

export const shelvesOf = <E extends Entry>(entries: readonly E[]) =>
  SHELVES.map((shelf) => ({ ...shelf, id: `shelf-${shelf.weight}`, entries: entries.filter((e) => e.weight === shelf.weight) }));

/**
 * A whole canon on one board, in the order given, from one edge of the window
 * to the other: how the front page shows somebody what this is. `after` goes
 * beside the piece that is out.
 */
export function Strip<E extends Entry>({
  entries,
  region,
  name,
  rest,
  after,
}: {
  entries: readonly E[];
  region: Region;
  /** what to call it, for anybody who cannot see that it is a shelf */
  name: string;
  rest?: string;
  after?: ReactNode;
}) {
  const total = entries.reduce((sum, entry) => sum + spanOf(draw(entry)), 0);
  return (
    <div className={`${styles.case} ${styles.strip}`}>
      <div className={styles.sized}>
        <Shelf
          id="strip"
          name={name}
          entries={entries}
          region={region}
          scale={MEASURE / Math.max(1, total)}
          pile={pileScaleFor([entries])}
          index={false}
          after={after}
          {...(rest ? { rest } : {})}
        />
      </div>
    </div>
  );
}

/** Units a shelf wants to itself: room for its longest row, and for a cover with an index beside it. */
const wants = (long: number, pieces: number) => Math.max(long, pieces > 1 ? 780 : 400);
const BETWEEN = 56;

/**
 * A whole canon, on as many shelves as it has. One scale for all of them, so
 * the third shelf can be compared with the first. Two short shelves that fit
 * on one board share it.
 */
export default function Shelves<E extends Entry>({
  entries,
  region,
  tools,
  vacancy,
  after,
}: {
  entries: readonly E[];
  region: Region;
  /** the owner's tools for a piece */
  tools?: (entry: E) => ReactNode;
  /** stands in the empty end of the last shelf */
  vacancy?: ReactNode;
  after?: ReactNode;
}) {
  const stocked = shelvesOf(entries).filter((shelf) => shelf.entries.length > 0);
  if (!stocked.length) return null;
  const largest = scaleFor(stocked.map((s) => s.entries));
  /* Three things on three shelves are a page of empty boards, each with one
     book on it. If drawing them smaller puts the whole canon on one board, that
     is a shelf somebody is starting, and all of it can be seen at once. */
  const together = (scale: number) =>
    stocked.reduce((sum, s) => {
      const { rows } = layOut(s.entries, { scale });
      return sum + (rows.length === 1 ? wants(rows[0]?.long ?? 0, s.entries.length) : Infinity) + BETWEEN;
    }, -BETWEEN) <= MEASURE;
  const scale = [largest, ...smallerThan(largest, stocked.flatMap((s) => s.entries))].find(together) ?? largest;
  const pile = pileScaleFor(stocked.map((s) => s.entries));
  const sized = stocked.map((shelf) => {
    const { rows, total } = layOut(shelf.entries, { scale });
    return { ...shelf, total, rows: rows.length, high: rows[0]?.high ?? 0, bare: (rows[0]?.high ?? 0) - (rows[0]?.titles ?? 0), wide: wants(rows[0]?.long ?? 0, shelf.entries.length) };
  });
  // the one long enough to be worth counting in evenings
  const longest = sized.reduce((a, b) => (b.total > a.total ? b : a));

  const boards: (typeof sized)[] = [];
  for (const shelf of sized) {
    const board = boards.at(-1);
    const used = board?.reduce((sum, s) => sum + s.wide + BETWEEN, 0) ?? 0;
    const shares = board && shelf.rows === 1 && board.every((s) => s.rows === 1) && used + shelf.wide <= MEASURE;
    if (shares) board.push(shelf);
    else boards.push([shelf]);
  }

  return (
    <div className={styles.case}>
      {boards.map((board) => {
        // more than two names along a board are set at one size: the largest they all fit at
        const named = board.length > 2 ? Math.min(...board.map((s) => (s.wide - 20) / widthOf(s.name, 74)), 58) : 0;
        const spare = MEASURE - board.reduce((sum, s) => sum + s.wide, 0) - BETWEEN * (board.length - 1);
        return (
          <div key={board[0]?.id} className={board.length > 1 ? styles.shared : styles.whole}>
            {board.map((shelf, i) => (
              <Shelf
                key={shelf.id}
                id={shelf.id}
                name={shelf.name}
                entries={shelf.entries}
                region={region}
                scale={scale}
                pile={pile}
                // whatever is left over goes to the last on the board
                measure={board.length > 1 ? shelf.wide + (i === board.length - 1 ? spare : 0) : MEASURE}
                high={Math.max(...board.map((s) => s.high))}
                bare={Math.max(...board.map((s) => s.bare))}
                life={shelf === longest}
                {...(named ? { named } : {})}
                {...(tools ? { tools } : {})}
                {...(shelf === sized.at(-1) ? { vacancy, after } : {})}
              />
            ))}
          </div>
        );
      })}
    </div>
  );
}
