import Link from "next/link";
import { LINE, OUT, shown } from "@/lib/front";
import { WEIGHT_LABEL, type Weight } from "@/lib/schema";
import { accountsEnabled } from "@/lib/supabase/env";
import { paperOf } from "@/components/cloth";
import { Band } from "@/components/Cover";
import Lines from "@/components/Lines";
import Masthead, { Footer } from "@/components/Masthead";
import RoomLauncher from "@/components/RoomLauncher";
import { Strip } from "@/components/Shelves";
import Yours, { Begin, Started } from "@/components/Yours";
import styles from "./page.module.css";

/** How many ems of the headline go to its measure: beside the shelf's titles, and on a phone, where it has the page to itself. */
const HEADLINE = { em: 5.8, narrow: 4.9 };

export default function Home() {
  const accounts = accountsEnabled();
  const canon = shown();

  return (
    <>
      <Masthead>
        <nav className={styles.masthead} aria-label="canons">
          <Link href={`/${canon.handle}`}>/{canon.handle}</Link>
        </nav>
      </Masthead>

      <main className={styles.page}>
        <div className={styles.words}>
          <Lines as="h1" of={LINE} {...HEADLINE} className={styles.headline} />
          <div className={styles.lede}>
            <p>
              the films, videos, records and books that actually changed you, each with a line on why, and where to find
              it. not a feed.
            </p>
            <p>
              this shelf is <Link href={`/${canon.handle}`}>{canon.displayName}’s</Link>. <Started />
            </p>
          </div>
          <Begin accounts={accounts} className={styles.begin} />
        </div>

        <div className={styles.theirs}>
          <Strip entries={canon.entries} region={canon.region} name={`${canon.displayName}’s canon`} rest={OUT} after={<Sleeve />} />
        </div>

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

        <Yours region={canon.region} accounts={accounts} />
      </main>
      <Footer />
    </>
  );
}

/** What the visitor is looking at, said beside it. */
function Sleeve() {
  return (
    <div className={styles.explain}>
      <div className={styles.half}>
        <Lines as="h2" of={["the sleeve is theirs."]} em={7.9} />
        <p>its title, its picture, and as thick as it is long. six minutes is a sliver. six hours is a brick.</p>
      </div>
      <div className={`${styles.half} ${styles.second}`}>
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
