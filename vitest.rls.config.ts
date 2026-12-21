import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

/**
 * The row level security suite: against a real Postgres, not the unit
 * runner's node environment. `npm run test:rls`, with RLS_DATABASE_URL set.
 */
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    environment: "node",
    include: ["tests/rls/**/*.test.ts"],
    globalSetup: ["tests/rls/setup.ts"],
    // one database, so one file at a time
    fileParallelism: false,
  },
});
