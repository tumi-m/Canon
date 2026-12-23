import { defineConfig, devices } from "@playwright/test";

const PORT = 3000;
const baseURL = `http://127.0.0.1:${PORT}`;

/* The same app built a second time with accounts switched on, against the
   stand-in in tests/stack: PostgREST over a real Postgres holding the real
   migration, with sessions signed by the test. Google and Apple are not
   there, which is enough to prove each way in starts the right provider's
   sign-in, and that a sign-in that cannot complete says so. Without
   RLS_DATABASE_URL there is nothing behind the address at all, and the tests
   that need a database say so rather than pass. */
const ACCOUNTS_PORT = 3001;
const accountsURL = `http://127.0.0.1:${ACCOUNTS_PORT}`;
const supabaseURL = "http://127.0.0.1:54321";
const ACCOUNTS_ENV = `NEXT_DIST_DIR=.next-accounts NEXT_PUBLIC_SUPABASE_URL=${supabaseURL} NEXT_PUBLIC_SUPABASE_ANON_KEY=e2e-anon-key YOUTUBE_OEMBED_URL=${supabaseURL}/oembed`;
/* that build points next-env.d.ts at its own directory; it goes back, so a
   test run leaves the working tree as it found it */
const RESTORE_ENV_TYPES = `node -e "const fs=require('fs'),f='next-env.d.ts';fs.writeFileSync(f,fs.readFileSync(f,'utf8').replace('.next-accounts/','.next/'))"`;

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  // ci keeps playwright-report/ when something fails, so something has to write it. the traces are in it
  // and a line for each test as it ends: a machine stopped at its limit had nothing to say about what it was doing
  reporter: process.env.CI ? [["list"], ["github"], ["html", { open: "never" }]] : "list",
  // under ci's own limit, so a run that is stuck ends with a report and not with the machine taken away
  globalTimeout: process.env.CI ? 75 * 60_000 : 0,
  /* The room is drawn by WebGL, and in CI and in sandboxes that means a
     software rasteriser at a few frames a second — a furnished room with a
     fire, a moon and shadows is seconds per frame there. Every assertion is
     the same as it would be on a GPU; only the patience is longer. And two
     rooms at once on one machine take twice as long each, so ci draws one at
     a time and shares the tests out between machines instead. */
  timeout: 300_000,
  expect: { timeout: 45_000 },
  workers: process.env.CI ? 1 : undefined,
  use: { baseURL, trace: "on-first-retry" },
  projects: [
    { name: "chromium", testIgnore: /\.on\.spec\.ts$/, use: { ...devices["Desktop Chrome"] } },
    { name: "accounts", testMatch: /\.on\.spec\.ts$/, use: { ...devices["Desktop Chrome"], baseURL: accountsURL } },
  ],
  webServer: [
    {
      // what a video is called is asked of the stand-in here too: the answer must not hang on whether this machine can reach youtube
      command: `YOUTUBE_OEMBED_URL=${supabaseURL}/oembed npm run start -- --port ${PORT}`,
      url: baseURL,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      command: "node tests/stack/supabase.ts",
      url: `${supabaseURL}/health`,
      reuseExistingServer: !process.env.CI,
      gracefulShutdown: { signal: "SIGTERM", timeout: 5_000 },
      timeout: 60_000,
    },
    {
      command: `${ACCOUNTS_ENV} npm run build && ${RESTORE_ENV_TYPES} && ${ACCOUNTS_ENV} npm run start -- --port ${ACCOUNTS_PORT}`,
      url: accountsURL,
      reuseExistingServer: !process.env.CI,
      timeout: 600_000,
    },
  ],
});
