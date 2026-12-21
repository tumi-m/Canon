import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { allHandles, getCanon } from "@/lib/canon";
import { accountCanon, type AccountCanon } from "@/lib/profiles";
import type { Entry } from "@/lib/schema";
import AccountLink from "@/components/AccountLink";
import { isKnownRegion, PROVIDERS, regionName } from "@/lib/availability";
import { formatMinutes, totalMinutes } from "@/lib/runtime";
import CanonList from "@/components/CanonList";
import CanonGallery from "@/components/CanonGallery";
import ViewSwitch from "@/components/ViewSwitch";
import RoomLauncher from "@/components/RoomLauncher";
import { DraftShelf } from "@/components/AddLink";
import styles from "./page.module.css";

type Params = { handle: string };
type Search = { region?: string; view?: string };

/** The seed canons are built ahead; an account's canon is looked up when it is asked for. */
export function generateStaticParams(): Params[] {
  return allHandles().map((handle) => ({ handle }));
}

/** A seed canon, or the canon of the account that claimed this handle. */
async function canonAt(handle: string): Promise<(Omit<AccountCanon, "entries"> & { entries: readonly Entry[] }) | null> {
  const seed = getCanon(handle);
  return seed ? { ...seed, own: null } : accountCanon(handle);
}

export async function generateMetadata({
  params,
}: {
  params: Promise<Params>;
}): Promise<Metadata> {
  const { handle } = await params;
  const canon = await canonAt(handle);
  if (!canon) return { title: "canon. — not found" };
  return {
    title: `${canon.displayName}'s canon`,
    description: canon.bio,
    openGraph: { title: `${canon.displayName}'s canon`, description: canon.bio },
  };
}

export default async function CanonPage({
  params,
  searchParams,
}: {
  params: Promise<Params>;
  searchParams: Promise<Search>;
}) {
  const { handle } = await params;
  const { region: requested, view: requestedView } = await searchParams;
  const canon = await canonAt(handle);
  if (!canon) notFound();

  // region comes from the profile, overridable by the visitor
  const region =
    requested && isKnownRegion(requested) ? requested : canon.region;
  // the wall is the default: taste reads faster as pictures than as a list
  const view = requestedView === "list" ? "list" : "wall";

  const runtime = formatMinutes(totalMinutes(canon.entries.map((e) => e.work.runtime)));
  const changed = canon.entries.filter((e) => e.weight === 3).length;

  return (
    <main className={styles.page}>
      <header className={styles.masthead}>
        <Link href="/" className={styles.wordmark}>
          canon<span className={styles.dot}>.</span>
        </Link>
        <span className={styles.handle}>/{canon.handle}</span>
        <AccountLink className={styles.account} />
      </header>

      <section className={styles.intro}>
        <p className={styles.kicker}>the content that made</p>
        <h1 className={styles.name}>{canon.displayName}</h1>
        <p className={styles.bio}>{canon.bio}</p>

        <dl className={styles.stats}>
          <div>
            <dt>pieces</dt>
            <dd>{canon.entries.length}</dd>
          </div>
          <div>
            <dt>runtime</dt>
            <dd>{runtime}</dd>
          </div>
          <div>
            <dt>changed me</dt>
            <dd>{changed}</dd>
          </div>
          <div>
            <dt>showing for</dt>
            <dd>{regionName(region)}</dd>
          </div>
        </dl>

        <div className={styles.cta}>
          <RoomLauncher
            entries={canon.entries}
            region={region}
            services={Object.keys(PROVIDERS)}
            displayName={canon.displayName}
            handle={canon.handle}
            listHref={`/${canon.handle}?region=${region}&view=list`}
          />
        </div>
      </section>

      {/* adding to it: a draft in this browser until sign-in exists */}
      <DraftShelf handle={canon.handle} />

      <div id="canon-view" className={styles.viewAnchor}>
        <ViewSwitch handle={canon.handle} region={region} view={view} />
      </div>

      {view === "list" ? (
        <CanonList entries={canon.entries} region={region} />
      ) : (
        <CanonGallery entries={canon.entries} region={region} />
      )}

      <footer className={styles.footer}>
        <span>canon.</span>
        <span>streaming data via JustWatch / TMDB</span>
      </footer>
    </main>
  );
}
