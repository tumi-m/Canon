import { readdirSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { middleware } from "./middleware";

const ask = (path: string, init?: { method: string }) => middleware(new NextRequest(`http://canon.test${path}`, init));
/** turned away: the page for what is not there, and a 404 to go with it */
const turnedAway = async (path: string) => {
  const answer = await ask(path);
  const away = answer.headers.has("x-middleware-rewrite");
  expect(answer.status, path).toBe(away ? 404 : 200);
  return away;
};

/** everything the site has at an address of one word, from the folders it is made of, and the files that are sent as they are */
const ours = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((it) => {
    if (it.isDirectory()) {
      if (it.name.startsWith("(")) return ours(join(dir, it.name));
      return !it.name.startsWith("[") && readdirSync(join(dir, it.name)).some((file) => /^(page|route)\./.test(file)) ? [it.name] : [];
    }
    const made = /^(opengraph-image|twitter-image|robots|sitemap|manifest|icon|apple-icon)\.tsx?$/.exec(it.name)?.[1];
    return made ? [{ robots: "robots.txt", sitemap: "sitemap.xml", manifest: "manifest.webmanifest" }[made] ?? made] : [];
  });

const accounts = (answer: () => Response) => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://database.test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "a key");
  const asked = vi.fn<typeof fetch>(async () => answer());
  vi.stubGlobal("fetch", asked);
  return asked;
};
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("an address of one word", () => {
  it("is let through when the site has something there", async () => {
    const files = readdirSync(join(process.cwd(), "public"), { withFileTypes: true }).flatMap((it) => (it.isFile() ? [it.name] : []));
    const all = [...ours(join(process.cwd(), "src/app")), ...files];
    expect(all).toEqual(expect.arrayContaining(["account", "signin", "welcome", "opengraph-image"]));
    for (const word of all) expect(await turnedAway(`/${word}`), word).toBe(false);
    expect(await turnedAway("/")).toBe(false);
  });

  it("is let through when it is a file's, whether or not there is one yet: this is asked before anybody looks", async () => {
    for (const path of ["/robots.txt", "/sitemap.xml", "/ads.txt", "/manifest.webmanifest", "/google0123456789abcdef.html", "/mara.k"])
      expect(await turnedAway(path), path).toBe(false);
  });

  it("is let through when a canon is there, however it is written", async () => {
    for (const path of ["/tumelo", "/Tumelo", "/tumelo?view=list", "/tumelo/opengraph-image", "/%74umelo", "/%54UMELO"]) expect(await turnedAway(path), path).toBe(false);
    accounts(() => Response.json([{ handle: "mara_k" }]));
    for (const path of ["/mara%5Fk", "/mara%5fk", "/MARA%5FK"]) expect(await turnedAway(path), path).toBe(false);
  });

  it("is read once and no more, and what the site has is only there as it is spelled", async () => {
    // each of these is an address the page finds nobody at: twice escaped, with a slash or a space in the word, or one of the site's own spelled some other way
    for (const path of ["/%2574umelo", "/tumelo%2F", "/%2Ftumelo", "/tumelo%20", "/%73ignin", "/Signin", "/%6Fpengraph-image", "/icon%2Esvg", "/mara%2Ek"]) expect(await turnedAway(path), path).toBe(true);
  });

  it("is the page's to answer for when it cannot be read", async () => {
    for (const path of ["/%", "/%zz", "/%E0%A4%A"]) expect(await turnedAway(path), path).toBe(false);
  });

  it("is turned away with nobody there, and without asking anybody where accounts are off", async () => {
    const asked = vi.fn();
    vi.stubGlobal("fetch", asked);
    for (const path of ["/nobody-here", "/mara_k", "/support", "/no", "/%3Cb%3E"]) expect(await turnedAway(path), path).toBe(true);
    expect(asked).not.toHaveBeenCalled();
  });

  it("is looked up where accounts are on, once for somebody who is there", async () => {
    const asked = accounts(() => Response.json([{ handle: "mara" }]));
    expect(await turnedAway("/Mara")).toBe(false);
    expect(await turnedAway("/mara")).toBe(false);
    expect(asked).toHaveBeenCalledTimes(1);
    expect(String(asked.mock.calls[0]![0])).toContain("select=handle&handle=eq.mara");
  });

  it("is looked up every time for somebody who is not: it can be claimed any moment", async () => {
    const asked = accounts(() => Response.json([]));
    expect(await turnedAway("/not_yet")).toBe(true);
    expect(await turnedAway("/not_yet")).toBe(true);
    expect(asked).toHaveBeenCalledTimes(2);
    // what nobody can claim is not worth the question
    expect(await turnedAway("/support")).toBe(true);
    expect(await turnedAway("/nobody-here")).toBe(true);
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it("is the page's to answer for when the database does not", async () => {
    accounts(() => Response.json({ message: "down" }, { status: 500 }));
    expect(await turnedAway("/anybody")).toBe(false);
  });

  it("is only ever turned away for somebody looking at it, and not for something being done", async () => {
    expect((await ask("/nobody-here", { method: "POST" })).status).toBe(200);
  });
});
