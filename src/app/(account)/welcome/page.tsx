import type { Metadata } from "next";
import { redirect } from "next/navigation";
import controls from "@/components/controls.module.css";
import { safeNext, suggestHandle } from "@/lib/account";
import { currentAccount } from "@/lib/profiles";
import { accountsEnabled } from "@/lib/supabase/env";
import Coming from "../Coming";
import { Said, Submit } from "../Form";
import Stand from "../Stand";
import styles from "../account.module.css";
import { claimHandle } from "./actions";

export const metadata: Metadata = { title: "claim your canon — canon." };

const PROBLEMS: Record<string, string> = {
  taken: "that handle is taken. try another.",
  handle: "a handle is 3–20 letters, numbers or _.",
  name: "your canon needs a name on it.",
};

type Search = { next?: string; error?: string; handle?: string; name?: string };

export default async function Welcome({ searchParams }: { searchParams: Promise<Search> }) {
  const { next: requested, error, handle, name } = await searchParams;
  const next = safeNext(requested);
  if (!accountsEnabled()) redirect("/signin");

  const account = await currentAccount();
  if (!account) redirect(`/signin?next=${encodeURIComponent(handle ? `/welcome?handle=${encodeURIComponent(handle)}` : "/welcome")}`);
  if (account.profile) redirect("/account");

  // a first guess from what the provider told us; the person has the last word
  const meta = account.user.user_metadata as { full_name?: string; name?: string };
  const given = meta.full_name || meta.name || "";
  const handleValue = handle ?? suggestHandle(given, account.user.email);
  const nameValue = name ?? given;

  const problem = error ? (
    <Said role="alert" id="problem" className={styles.slip}>
      {PROBLEMS[error] ?? "that did not work. try again."}
    </Said>
  ) : null;
  const badHandle = error === "taken" || error === "handle";

  return (
    <Stand
      title="claim your canon"
      about={<p>pick the name that goes at the top of it, and the address people will find it at.</p>}
      shelf={<Coming />}
    >
      <form action={claimHandle} className={styles.form}>
        <input type="hidden" name="next" value={next} />

        {/* the name is what is printed on the sleeve; the address is the band round it */}
        {badHandle ? null : problem}
        <div className={styles.part}>
          <label className={controls.label} htmlFor="displayName">
            your name, as it goes on the canon
          </label>
          <input
            id="displayName"
            className={controls.field}
            name="displayName"
            defaultValue={nameValue}
            required
            maxLength={80}
            pattern=".*\S.*"
            title="a name, not just spaces"
            autoComplete="name"
            aria-invalid={error === "name" || undefined}
            aria-describedby={error === "name" ? "problem" : undefined}
          />
        </div>

        {badHandle ? problem : null}
        <div className={styles.band}>
          <label className={styles.said} htmlFor="handle">
            your handle
          </label>
          <span className={styles.address}>
            <span aria-hidden="true">/</span>
            {/* the browser checks the same rule the server and the database do */}
            <input
              id="handle"
              className={controls.field}
              name="handle"
              defaultValue={handleValue}
              required
              minLength={3}
              maxLength={20}
              pattern="[a-z0-9_]{3,20}"
              title="3–20 lowercase letters, numbers or _"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoComplete="username"
              aria-invalid={badHandle || undefined}
              aria-describedby={badHandle ? "problem handle-rule" : "handle-rule"}
            />
          </span>
          <p id="handle-rule">3–20 lowercase letters, numbers or _. it can&rsquo;t be changed later, yet.</p>
        </div>

        <div className={styles.part}>
          <Submit className={`${controls.press} ${controls.main}`} busy="making it…">
            make my canon
          </Submit>
        </div>
      </form>
    </Stand>
  );
}
