import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { isNobodys } from "@/lib/profiles";
import { isSession, supabaseEnv } from "@/lib/supabase/env";

/** What the site itself has at an address of one word. Any other word is somebody's handle, or nobody's. */
const OURS: ReadonlySet<string> = new Set(["account", "opengraph-image", "signin", "welcome"]);

/** The word as the page will read it: any letter of an address can be sent escaped. Null if it cannot be read. */
function plain(word: string): string | null {
  try {
    return decodeURIComponent(word);
  } catch {
    return null;
  }
}

/**
 * An address with nobody at it gets the page that says so, finished, with a
 * 404. The canon's own page cannot do that: by the time it knows, all there is
 * to send is an empty one with a script in it, which was a white window for as
 * long as the script took, and for good without javascript.
 *
 * There is nothing three words deep on this site, so what is there is the
 * page for what is not there. The address in the browser stays as it was.
 */
async function nobodyHere(request: NextRequest): Promise<NextResponse | null> {
  const sent = /^\/([^/]+)$/.exec(request.nextUrl.pathname)?.[1];
  // what the site has is only there as it is spelled. sent any other way, it is a handle like the rest, and one nobody can have
  if (!sent || OURS.has(sent) || !/^(GET|HEAD)$/.test(request.method)) return null;
  const word = plain(sent);
  // one that cannot be read is the page's to answer. and one sent with a dot in it is a file's: no handle has one, and this
  // is asked before anybody has looked whether there is such a file. if there is not, next.config.ts sends the same page
  if (word === null || sent.includes(".")) return null;
  return (await isNobodys(word)) ? NextResponse.rewrite(new URL("/nobody/lives/here", request.url), { status: 404 }) : null;
}

/**
 * Keeps a signed-in session alive: an access token lasts an hour, and this
 * is the one place a refreshed one can be written back to the browser before
 * a page reads it.
 *
 * Somebody with no session cookie has nothing to refresh, so for the visitor
 * who has never signed in — most of them — this does nothing and calls
 * nobody. A canon page should not wait on an auth server to be read.
 */
export async function middleware(request: NextRequest) {
  const nobody = await nobodyHere(request);
  if (nobody) return nobody;

  const env = supabaseEnv();
  const session = isSession(request.cookies.getAll().map(({ name }) => name));
  if (!env || !session) return NextResponse.next({ request });

  let response = NextResponse.next({ request });
  const supabase = createServerClient(env.url, env.key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(list) {
        for (const { name, value } of list) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of list) response.cookies.set(name, value, options);
      },
    },
  });
  // asking who this is refreshes the token if it needs it
  await supabase.auth.getUser();
  return response;
}

export const config = {
  // pages and actions; never the build's own files, images or the room's furniture. every piece of that used to
  // ask the auth server who was looking, and with an old session and no answer the room stood empty for half a minute
  matcher: ["/((?!_next/static|_next/image|favicon.ico|brands/|.*\\.(?:png|jpg|jpeg|svg|webp|ico|glb|bin)$).*)"],
};
