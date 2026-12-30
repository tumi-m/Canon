import { spawn } from "node:child_process";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { createServer, request as httpRequest } from "node:http";
import { fileURLToPath } from "node:url";
import { admin, migrations, onDatabase, shim } from "../rls/db.ts";

/**
 * Enough of Supabase to test against, made of the real parts.
 *
 * A request to `/rest/v1` goes to PostgREST — the server Supabase itself runs
 * — in front of a Postgres holding the real, unedited migrations, as the role
 * and the person its token says, so row level security decides what comes
 * back exactly as it will in production. Only signing in is stood in for:
 * nobody can click through Google from a test, so `/auth/v1/user` believes a
 * token signed with this file's own secret and the rest of auth is not there.
 *
 * Run on its own (`node tests/stack/supabase.ts`) it is a server for the e2e
 * suite, as a project made today is: the app gets by on what the migrations
 * open to it. Without RLS_DATABASE_URL and a PostgREST it still answers, with
 * "nothing here" — what a site sees when its Supabase is down.
 */

const SECRET = "only-ever-signs-tokens-for-the-test-stack";
export const ANON_KEY = "e2e-anon-key";
export const E2E_PORT = 54321;
export const E2E_DATABASE = "canon_e2e";

/* ---------- people ---------- */

export type Person = { id: string; email: string; name?: string };

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
const sign = (body: string) => createHmac("sha256", SECRET).update(body).digest("base64url");

/** A session as Supabase would hand it out, for somebody who never had to sign in. */
export function sessionFor(person: Person) {
  const expires_at = Math.floor(Date.now() / 1000) + 3600;
  const claims = {
    sub: person.id,
    role: "authenticated",
    aud: "authenticated",
    exp: expires_at,
    email: person.email,
    app_metadata: { provider: "google", providers: ["google"] },
    user_metadata: person.name ? { full_name: person.name } : {},
  };
  const body = `${encode({ alg: "HS256", typ: "JWT" })}.${encode(claims)}`;
  const access_token = `${body}.${sign(body)}`;
  return { access_token, refresh_token: "not-a-real-one", token_type: "bearer", expires_in: 3600, expires_at, user: userFrom(claims) };
}

const userFrom = (claims: Record<string, unknown>) => ({
  id: claims.sub,
  aud: "authenticated",
  role: "authenticated",
  email: claims.email,
  app_metadata: claims.app_metadata,
  user_metadata: claims.user_metadata,
  created_at: "2026-01-01T00:00:00Z",
});

/** The cookie @supabase/ssr keeps that session in, for a site whose Supabase is at 127.0.0.1. */
export const cookieFor = (person: Person) => ({
  name: "sb-127-auth-token",
  value: `base64-${Buffer.from(JSON.stringify(sessionFor(person))).toString("base64url")}`,
});

/** Somebody new, with a handle if one is given: a fresh person for each test, so none trips over another. */
export function newPerson(database: string, handle?: string): Person {
  const id = randomUUID();
  const person = { id, email: `${id.slice(0, 8)}@example.com`, name: handle ? `the one called ${handle}` : "Ada Lovelace" };
  admin(
    database,
    `insert into auth.users (id, email) values ('${id}', '${person.email}');` +
      (handle ? `insert into profiles (id, handle, display_name, region) values ('${id}', '${handle}', '${person.name}', 'nz');` : ""),
  );
  return person;
}

/* ---------- the servers ---------- */

function claimsOf(authorization: string | undefined): Record<string, unknown> | null {
  const [, token] = /^Bearer (\S+)$/.exec(authorization ?? "") ?? [];
  const [head, body, signature] = token?.split(".") ?? [];
  if (!head || !body || !signature) return null;
  const expected = Buffer.from(sign(`${head}.${body}`));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  const claims = JSON.parse(Buffer.from(body, "base64url").toString()) as Record<string, unknown>;
  return Number(claims.exp) * 1000 > Date.now() ? claims : null;
}

export type Stack = { url: string; database: string; stop(): Promise<void> };

/** `opened`: as Supabase used to make a project, with every table open to its roles and only row level security in the way. */
export async function startStack(options: { port: number; database: string; server: string; postgrest: string; opened: boolean }): Promise<Stack> {
  const { port, database: name, server } = options;
  admin(server, `drop database if exists ${name} with (force)`);
  admin(server, `create database ${name}`);
  const database = onDatabase(server, name);
  for (const sql of [shim(options.opened), ...migrations()]) admin(database, sql);

  const restPort = port + 1;
  const rest = spawn(options.postgrest, [], {
    // it narrates every start; STACK_LOG=1 to listen in
    stdio: ["ignore", "ignore", process.env.STACK_LOG ? "inherit" : "ignore"],
    env: {
      ...process.env,
      PGRST_DB_URI: database,
      PGRST_DB_SCHEMAS: "public",
      PGRST_DB_ANON_ROLE: "anon",
      PGRST_JWT_SECRET: SECRET,
      PGRST_SERVER_HOST: "127.0.0.1",
      PGRST_SERVER_PORT: String(restPort),
      PGRST_LOG_LEVEL: "crit",
      // what postgres did to answer, for whoever asks for that: tests/rls counts it
      PGRST_DB_PLAN_ENABLED: "true",
    },
  });
  const died = new Promise<never>((_, reject) => rest.once("error", reject).once("exit", (code) => reject(new Error(`postgrest stopped (${code})`))));
  died.catch(() => {}); // stopping it on purpose is not news
  const clear = async () => {
    rest.kill();
    await died.catch(() => {});
    admin(server, `drop database if exists ${name} with (force)`);
  };
  try {
    await Promise.race([died, answering(`http://127.0.0.1:${restPort}/profiles?limit=1`)]);
    const gateway = await listen(port, restPort);
    return {
      url: `http://127.0.0.1:${port}`,
      database,
      async stop() {
        gateway.closeAllConnections();
        await new Promise((done) => gateway.close(done));
        await clear();
      },
    };
  } catch (error) {
    // left running, it would have the port the next one asks for
    await clear();
    throw error;
  }
}

async function answering(url: string) {
  for (let tries = 0; tries < 100; tries++) {
    if (await fetch(url).then((r) => r.ok, () => false)) return;
    await new Promise((next) => setTimeout(next, 100));
  }
  throw new Error(`nothing answered at ${url}`);
}

/** Supabase's one address: auth answered here, everything else by PostgREST — or by nobody. */
async function listen(port: number, restPort: number | null) {
  const gateway = createServer((incoming, outgoing) => {
    const url = new URL(incoming.url ?? "/", "http://stack");
    const answer = (status: number, body?: object) => {
      outgoing.writeHead(status, { "content-type": "application/json" });
      outgoing.end(body ? JSON.stringify(body) : undefined);
    };
    if (url.pathname === "/health") return answer(200, { database: restPort !== null });

    if (url.pathname === "/auth/v1/user") {
      const claims = claimsOf(incoming.headers.authorization);
      return claims ? answer(200, userFrom(claims)) : answer(401, { code: 401, error_code: "bad_jwt", msg: "invalid JWT" });
    }
    if (url.pathname === "/auth/v1/logout") return answer(204);
    // youtube's oembed, for the look-up: one video that exists, and any other that does not
    if (url.pathname === "/oembed") {
      const known = url.searchParams.get("url")?.includes("THjekE5p2aw");
      return known ? answer(200, { title: "Porter Robinson — Second Sky (Full Set)" }) : answer(404);
    }

    if (!url.pathname.startsWith("/rest/v1/") || restPort === null) return answer(503, { message: "nothing here" });
    const headers = { ...incoming.headers };
    // the public key is not a token: it means "nobody in particular"
    if (headers.authorization === `Bearer ${ANON_KEY}`) delete headers.authorization;
    const onward = httpRequest(
      { host: "127.0.0.1", port: restPort, method: incoming.method, path: `${url.pathname.slice("/rest/v1".length)}${url.search}`, headers },
      (response) => {
        outgoing.writeHead(response.statusCode ?? 502, response.headers);
        response.pipe(outgoing);
      },
    );
    onward.on("error", () => answer(502, { message: "postgrest did not answer" }));
    incoming.pipe(onward);
  });
  await new Promise<void>((ready, failed) => gateway.once("error", failed).listen(port, "127.0.0.1", ready));
  return gateway;
}

/** Where the e2e suite's database is, or null when there is none to test against. */
export const e2eDatabase = () => (process.env.RLS_DATABASE_URL ? onDatabase(process.env.RLS_DATABASE_URL, E2E_DATABASE) : null);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = process.env.RLS_DATABASE_URL;
  if (server) {
    const stack = await startStack({ port: E2E_PORT, database: E2E_DATABASE, server, postgrest: process.env.POSTGREST ?? "postgrest", opened: false });
    for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => void stack.stop().finally(() => process.exit(0)));
  } else {
    await listen(E2E_PORT, null);
  }
  console.log(`supabase stand-in on :${E2E_PORT}, ${server ? "with a database" : "with nothing behind it"}`);
}
