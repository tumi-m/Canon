import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { clothOf } from "@/components/cloth";
import controls from "@/components/controls.module.css";
import { shelvesOf } from "@/components/Shelves";
import { StandingSpine, vars } from "@/components/Spine";
import { REGIONS } from "@/lib/availability";
import { accountCanon, currentAccount } from "@/lib/profiles";
import { sayTotal } from "@/lib/runtime";
import type { Entry } from "@/lib/schema";
import { draw, layOut, scaleFor, spanOf, TALL } from "@/lib/spine";
import { accountsEnabled } from "@/lib/supabase/env";
import { Said, Submit } from "../Form";
import Stand from "../Stand";
import styles from "../account.module.css";
import { signOut, updateProfile } from "./actions";

export const metadata: Metadata = { title: "your account — canon." };

const PROVIDER_NAME: Record<string, string> = { google: "Google", apple: "Apple", email: "an email link" };

type Search = { saved?: string; error?: string };

export default async function AccountPage({ searchParams }: { searchParams: Promise<Search> }) {
  const { saved, error } = await searchParams;
  if (!accountsEnabled()) redirect("/signin");
  const account = await currentAccount();
  if (!account) redirect("/signin?next=/account");
  const { user, profile } = account;
  if (!profile) redirect("/welcome");

  const providers = ((user.app_metadata.providers as string[] | undefined) ?? [user.app_metadata.provider as string])
    .filter(Boolean)
    .map((p) => PROVIDER_NAME[p] ?? p);
  const since = new Date(profile.created_at)
    .toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })
    .toLowerCase();
  const entries = (await accountCanon(profile.handle))?.entries ?? [];
  const invalid = { "aria-invalid": error ? true : undefined, "aria-describedby": error ? "problem" : undefined } as const;

  return (
    <Stand
      title={profile.display_name}
      about={
        <>
          <p>
            your canon is at <Link href={`/${profile.handle}`}>canon.so/{profile.handle}</Link>
          </p>
          <p className={styles.facts}>
            you sign in with {providers.join(" or ") || "a link"}
            {user.email ? <>, as {user.email}</> : null}. it has been yours since {since}.
          </p>
          <form action={signOut}>
            <button className={controls.press}>sign out</button>
          </form>
        </>
      }
      shelf={entries.length ? <Kept entries={entries} /> : undefined}
    >
      {saved ? (
        <Said role="status" className={`${styles.slip} ${styles.good}`}>
          saved.
        </Said>
      ) : null}
      {error ? (
        <Said role="alert" id="problem" className={styles.slip}>
          a name is 1–80 characters and the line under it at most 200.
        </Said>
      ) : null}

      <form action={updateProfile} className={styles.form}>
        <div className={styles.part}>
          <label className={controls.label} htmlFor="displayName">
            name
          </label>
          <input
            id="displayName"
            className={controls.field}
            name="displayName"
            defaultValue={profile.display_name}
            required
            maxLength={80}
            pattern=".*\S.*"
            title="a name, not just spaces"
            {...invalid}
          />
        </div>
        <div className={styles.band}>
          <label className={styles.said} htmlFor="bio">
            the line under it
          </label>
          <textarea
            id="bio"
            className={`${controls.field} ${styles.line}`}
            name="bio"
            defaultValue={profile.bio}
            maxLength={200}
            // it grows with what is in it, in a browser that can. in one that cannot, room for most of it
            rows={5}
          />
        </div>
        <div className={styles.part}>
          <fieldset className={styles.regions}>
            <legend className={controls.label}>where you watch from</legend>
            {Object.entries(REGIONS).map(([code, name]) => (
              <label key={code}>
                <input type="radio" name="region" value={code} defaultChecked={code === profile.region} required />
                {name}
              </label>
            ))}
          </fieldset>
          <Submit className={controls.go} busy="saving…" again={error !== undefined}>
            save
          </Submit>
        </div>
      </form>
    </Stand>
  );
}

/** Units across the column. A shelf unit is a good deal smaller here than it is at home. */
const ACROSS = 1000;

/** All of it, shelf after shelf, on the one board: the spines and the ruler of the canon itself, only smaller. */
function Kept({ entries }: { entries: readonly Entry[] }) {
  const inOrder = shelvesOf(entries).flatMap((shelf) => shelf.entries);
  const span = inOrder.reduce((sum, entry) => sum + spanOf(draw(entry)), 0);
  const scale = Math.min(scaleFor([inOrder], ACROSS), ACROSS / span);
  const { pieces, rows, total, untimed } = layOut(inOrder, { scale, measure: ACROSS });
  const { long, ticks } = rows[0] ?? { long: 0, ticks: [] };
  const said = sayTotal(total);
  // after the last of them if there is board left, and if not, under it
  const words = said.length * 13 + 20;
  const outside = ACROSS - long >= words;
  const clear = outside ? long : long - words;
  return (
    <div
      className={styles.kept}
      role="img"
      aria-label={`${pieces.length === 1 ? "one piece" : `${pieces.length} pieces`} on your shelf, ${sayTotal(total, untimed)}`}
    >
      {pieces.map((piece) => (
        <span
          key={piece.id}
          className={`${styles.spine} ${clothOf(piece)}`}
          style={vars({ "--x": piece.x, "--t": piece.thick, "--tall": piece.height * TALL })}
        >
          {/* there is no wall over it for a title to stand on */}
          <StandingSpine piece={{ ...piece, tall: piece.height * TALL, label: null }} />
        </span>
      ))}
      <span className={styles.ruler}>
        {ticks
          .filter((tick) => tick.x < clear)
          .map((tick) => (
            <span key={tick.label} className={styles.tick} style={vars({ "--x": tick.x })}>
              {tick.x + tick.label.length * 13 + 16 < clear ? tick.label : ""}
            </span>
          ))}
        {total ? (
          <span className={`${styles.tick} ${styles.end} ${outside ? "" : styles.inside}`} style={vars({ "--x": long })}>
            {said}
          </span>
        ) : null}
      </span>
    </div>
  );
}
