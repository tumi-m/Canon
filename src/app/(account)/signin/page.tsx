import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import controls from "@/components/controls.module.css";
import { onward, safeNext } from "@/lib/account";
import { currentAccount } from "@/lib/profiles";
import { accountsEnabled } from "@/lib/supabase/env";
import Coming from "../Coming";
import { Said, Submit } from "../Form";
import Stand from "../Stand";
import styles from "../account.module.css";
import { continueWith, emailLink } from "./actions";

export const metadata: Metadata = { title: "sign in — canon." };

/** what went wrong, said plainly, with what to do about it */
const PROBLEMS: Record<string, string> = {
  provider: "that sign-in did not start. try again, or use another way in.",
  denied: "sign-in was cancelled. nothing was shared.",
  link: "that link has expired or was already used. send yourself a new one.",
  email: "that does not look like an email address.",
  send: "the email couldn't be sent just now. wait a minute and try again.",
};
/** and which of them are about the email, so belong next to it */
const ABOUT_EMAIL = new Set(["link", "email", "send"]);

type Search = { next?: string; error?: string; sent?: string };

export default async function SignIn({ searchParams }: { searchParams: Promise<Search> }) {
  const { next: requested, error, sent } = await searchParams;
  const next = safeNext(requested);

  // the honest state of a copy of canon that has no database behind it yet
  if (!accountsEnabled()) return <NotSwitchedOn />;

  const account = await currentAccount();
  if (account) redirect(onward(next, !!account.profile));

  const problem = error ? (
    <Said role="alert" id="problem" className={styles.slip}>
      {PROBLEMS[error] ?? "something went wrong signing in. try again."}
    </Said>
  ) : null;
  const aboutEmail = error !== undefined && ABOUT_EMAIL.has(error);

  return (
    <Stand
      title="sign in"
      about={
        <>
          <p>it gives your shelf an address, so that it is there wherever you are.</p>
          <p>new here? this is how you start one, too.</p>
        </>
      }
      shelf={<Coming />}
    >
      {aboutEmail ? null : problem}

      {/* the sleeve is theirs, the band is yours. one form, two buttons:
          whichever is pressed says which provider. the wording, the marks and
          the proportions are the providers' own, as their guidelines ask */}
      {sent ? null : (
        <form action={continueWith} className={styles.ways}>
          <input type="hidden" name="next" value={next} />
          <button className={`${styles.provider} ${styles.google}`} name="provider" value="google">
            {/* eslint-disable-next-line @next/next/no-img-element -- a provider's mark, as a fixed asset */}
            <img src="/brands/google.svg" alt="" width={20} height={20} />
            <span>Continue with Google</span>
          </button>
          <button className={`${styles.provider} ${styles.apple}`} name="provider" value="apple">
            {/* eslint-disable-next-line @next/next/no-img-element -- a provider's mark, as a fixed asset */}
            <img src="/brands/apple.svg" alt="" width={31} height={44} />
            <span>Continue with Apple</span>
          </button>
        </form>
      )}

      {sent ? (
        <>
          <div className={styles.blank} />
          <Said role="status" className={styles.band}>
            <p className={styles.said}>check your email.</p>
            <p>the link in it signs you in on this device, so open it here.</p>
          </Said>
        </>
      ) : null}

      {aboutEmail ? problem : null}
      <form action={emailLink} className={sent ? styles.part : styles.band}>
        <input type="hidden" name="next" value={next} />
        <label className={sent ? controls.label : styles.said} htmlFor="email">
          {sent ? "nothing there? email me a link again" : "or email me a link"}
        </label>
        <input
          id="email"
          className={controls.field}
          type="email"
          name="email"
          required
          maxLength={320}
          autoComplete="email"
          placeholder="you@example.com"
          aria-invalid={error === "email" || undefined}
          aria-describedby={aboutEmail ? "problem" : undefined}
        />
        <Submit className={controls.press} busy="sending…" again={aboutEmail || sent !== undefined}>
          send the link
        </Submit>
      </form>
      <p className={styles.foot}>
        {sent ? (
          <Link href={`/signin?next=${encodeURIComponent(next)}`}>use another way in</Link>
        ) : (
          "no password to remember. your email is used to sign you in, and for nothing else."
        )}
      </p>
    </Stand>
  );
}

function NotSwitchedOn() {
  return (
    <Stand
      title="not switched on yet"
      about={<p>there are no accounts here yet, so there is nothing to sign in to.</p>}
      shelf={<Coming stays />}
    >
      <div className={styles.blank} />
      <div className={styles.band}>
        <p className={styles.said}>you can start a shelf without one.</p>
        <p>paste a link, say why, and it stands on it as thick as it is long. it stays in this browser, and nobody else can see it.</p>
      </div>
      <p className={styles.part}>
        <Link href="/#yours" className={`${controls.press} ${controls.main}`}>
          start a shelf
        </Link>
      </p>
    </Stand>
  );
}
