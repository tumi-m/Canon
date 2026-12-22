import Link from "next/link";
import { isUnderLede, LINE, OUT, shown } from "@/lib/front";
import { totalMinutes } from "@/lib/runtime";
import { WEIGHT_LABEL, type Weight } from "@/lib/schema";
import { layOut, LIFT, MEASURE, TALL } from "@/lib/spine";
import { accountsEnabled } from "@/lib/supabase/env";
import { paperOf } from "@/components/cloth";
import { Band } from "@/components/Cover";
import EmptyShelf from "@/components/EmptyShelf";
import Lines from "@/components/Lines";
import Masthead, { Footer } from "@/components/Masthead";
import RoomLauncher from "@/components/RoomLauncher";
import { Strip } from "@/components/Shelves";
import { vars } from "@/components/Spine";
import controls from "@/components/controls.module.css";
import styles from "./page.module.css";

/** How many ems of the headline go to its measure: beside the shelf's titles, and on a phone, where it has the page to itself. */
const HEADLINE = { em: 5.55, narrow: 4.9 };

export default function Home() {
  const accounts = accountsEnabled();
  const canon = shown();
  const minutes = totalMinutes(canon.entries.map((e) => e.work.runtime));
  const { rows, pieces } = layOut(canon.entries, { scale: MEASURE / minutes });
  // how far the titles standing on the wall reach above the tops of the books: the headline comes down beside them
  const over = (rows[0]?.high ?? TALL) - TALL - LIFT;
  // and the one that stands under what is beside the headline, which has to stop short of it
  const under = Math.max(0, ...pieces.flatMap((p) => (p.label && isUnderLede(p) ? p.label.at + p.label.long + LIFT / 2 - TALL - LIFT : [])));

  return (
    <>
      <Masthead>
        <nav className={styles.masthead} aria-label="canons">
          <Link href={`/${canon.handle}`}>/{canon.handle}</Link>
        </nav>
      </Masthead>

      <main className={styles.page}>
        <div className={styles.words} style={vars({ "--over": Math.floor(over), "--under": Math.ceil(under) })}>
          <Lines as="h1" of={LINE} {...HEADLINE} className={styles.headline} />
          <div className={styles.lede}>
            <p>
              the films, videos, records and essays that actually changed you, each with a line on why, and where to
              watch it. not a feed.
            </p>
            <p>
              this shelf is <Link href={`/${canon.handle}`}>{canon.displayName}’s</Link>. <a href="#yours">yours</a>{" "}
              starts empty.
            </p>
          </div>
        </div>

        <Strip entries={canon.entries} region={canon.region} name={`${canon.displayName}’s canon`} rest={OUT} after={<Sleeve />} />

        <section className={styles.room} data-on="night" aria-labelledby="room">
          <div className={styles.enter}>
            <Lines as="h2" id="room" of={["a room", "you can", "walk into"]} em={3.55} narrow={3.9} />
            <p>the same shelf, lamplit, with somewhere to sit. pick the building.</p>
          </div>
          <RoomLauncher
            on="night"
            entries={canon.entries}
            region={canon.region}
            displayName={canon.displayName}
            handle={canon.handle}
            listHref={`/${canon.handle}?view=list`}
          />
        </section>

        <section className={styles.after} aria-labelledby="after">
          <EmptyShelf
            id="yours"
            says="yours starts empty."
            band="what goes on it first?"
            action={
              accounts ? (
                <Link href="/signin" className={controls.press}>
                  start your canon
                </Link>
              ) : null
            }
          >
            <h2 id="after" className={styles.left}>
              <span>shown to the people you invite, </span>
              <span>and left to the ones who come after.</span>
            </h2>
          </EmptyShelf>
        </section>

        <p className={styles.state}>
          {accounts
            ? "early build. sign in, claim an address and put things on it. inviting people, and leaving it to them, comes next. until then a shelf is open to anyone with the link, or only to you. either way its titles and links go in a catalogue every canon shares, so put nothing secret in those."
            : "early build. the shelves and the room work. where to watch things is an example for now, not looked up. accounts are not switched on for this copy yet, so nobody can start one here."}
        </p>
      </main>
      <Footer />
    </>
  );
}

/** What the visitor is looking at, said beside it. */
function Sleeve() {
  return (
    <div className={styles.explain}>
      <div>
        <Lines as="h2" of={["the sleeve is theirs."]} em={7.9} />
        <p>
          the title and the picture come with it, and so does the thickness. six minutes is a sliver. six hours is a brick.
        </p>
      </div>
      <div>
        <h2 className={styles.yours}>the band is yours.</h2>
        <p>one line on why, on one of three papers. anything that changed you is bound in red.</p>
        <ul className={styles.papers}>
          {([3, 2, 1] as const satisfies readonly Weight[]).map((weight) => (
            <li key={weight} className={`${styles.paper} ${paperOf(weight)}`}>
              <Band>{WEIGHT_LABEL[weight]}</Band>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
