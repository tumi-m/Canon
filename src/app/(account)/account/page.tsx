import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import controls from "@/components/controls.module.css";
import { REGIONS } from "@/lib/availability";
import { accountCanon, currentAccount } from "@/lib/profiles";
import { accountsEnabled } from "@/lib/supabase/env";
import { Said, Submit } from "../Form";
import Kept from "../Kept";
import Stand from "../Stand";
import styles from "../account.module.css";
import { signOut, updateProfile } from "./actions";

export const metadata: Metadata = { title: "your account — canon." };

const PROVIDER_NAME: Record<string, string> = { google: "Google", apple: "Apple", email: "an email link" };

type Search = { saved?: string; error?: string; go?: string };

export default async function AccountPage({ searchParams }: { searchParams: Promise<Search> }) {
  const { saved, error, go } = await searchParams;
  if (!accountsEnabled()) redirect("/signin");
  const account = await currentAccount();
  // only the server knows what address theirs is at, so a link to "yours" from anywhere else comes by way of here
  const home = go === "canon";
  if (!account) redirect(`/signin?next=${home ? encodeURIComponent("/account?go=canon") : "/account"}`);
  const { user, profile } = account;
  if (!profile) redirect("/welcome");
  if (home) redirect(`/${profile.handle}`);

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
            your canon is at <Link href={`/${profile.handle}`}>/{profile.handle}</Link>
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
                <input type="radio" className={controls.chosen} name="region" value={code} defaultChecked={code === profile.region} required />
                {name}
              </label>
            ))}
          </fieldset>
          <Submit className={`${controls.press} ${controls.main}`} busy="saving…" again={error !== undefined}>
            save
          </Submit>
        </div>
      </form>
    </Stand>
  );
}
