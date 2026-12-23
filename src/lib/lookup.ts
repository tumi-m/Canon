import { lookup as resolveName, type LookupAddress } from "node:dns";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP } from "node:net";
import { z } from "zod";
import type { Kind } from "./schema";
import { kindFromUrl, whole } from "./drafts";
import { formatMinutes } from "./runtime";
import { videoIdFrom } from "./youtube";

/**
 * What a link is called, asked of the link.
 *
 * Typing the title of something you have just pasted the address of is the
 * slowest part of adding it. YouTube answers through its public oEmbed
 * endpoint; any other page is read for the title it gives itself.
 *
 * Reading "any other page" means this server fetching an address a stranger
 * typed, which is how a server gets used to look around the network it sits
 * in. So the check is on the address actually being connected to — after the
 * name has been looked up, at every redirect — and never only on the name.
 */
export type LinkDetails = { title: string; kind: Kind; runtime: string | null };

const TITLE_MAX = 200;
/** for all of it, redirects included: whoever pasted the link is waiting, and so is anything they save meanwhile */
const PATIENCE = 4_000;
const PAGE_MAX = 512 * 1024;
const REDIRECTS = 3;

/* ---------- youtube ---------- */

const oembedSchema = z.object({ title: z.string() });

async function fromYouTube(url: string): Promise<LinkDetails | null> {
  // somewhere else to ask, for the tests: youtube itself is not theirs to call
  const endpoint = process.env.YOUTUBE_OEMBED_URL || "https://www.youtube.com/oembed";
  const response = await fetch(`${endpoint}?${new URLSearchParams({ url, format: "json" })}`, {
    signal: AbortSignal.timeout(PATIENCE),
  });
  // private, deleted, or not embeddable: there is nothing to say about it
  if (!response.ok) return null;
  const body = oembedSchema.safeParse(await response.json());
  const title = body.success ? tidy(body.data.title) : "";
  return title ? { title, kind: "youtube", runtime: null } : null;
}

/* ---------- any other page ---------- */

/** Everywhere that is not the public internet. */
const PRIVATE = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const)
  PRIVATE.addSubnet(net, bits, "ipv4");

/* v6 the other way about: only what has been handed out as public, less the
   parts of it that wrap a v4 address or are kept for documentation */
const PUBLIC_V6 = new BlockList();
PUBLIC_V6.addSubnet("2000::", 3, "ipv6");
const WRAPPED_V6 = new BlockList();
for (const [net, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]] as const)
  WRAPPED_V6.addSubnet(net, bits, "ipv6");

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !PRIVATE.check(address, "ipv4");
  if (family === 6) return PUBLIC_V6.check(address, "ipv6") && !WRAPPED_V6.check(address, "ipv6");
  return false;
}

class NotPublic extends Error {}

type LookupCallback = (error: Error | null, address: string | LookupAddress[], family?: number) => void;

/** The name lookup the connection itself uses, so what is checked is what is dialled. */
function publicOnly(hostname: string, options: { all?: boolean }, done: LookupCallback) {
  resolveName(hostname, { all: true }, (error, found) => {
    if (error) return done(error, "");
    // one private answer among public ones is somebody trying it on
    if (!found.length || !found.every((a) => isPublicAddress(a.address))) return done(new NotPublic(hostname), "");
    if (options.all) return done(null, found);
    done(null, found[0]!.address, found[0]!.family);
  });
}

type Page = { redirect: string } | { html: string } | null;

function read(url: URL, signal: AbortSignal): Promise<Page> {
  return new Promise((resolve, reject) => {
    const request = httpsRequest(
      url,
      {
        lookup: publicOnly as never,
        // a connection of its own: a pooled one was checked for somebody else's request
        agent: false,
        signal,
        headers: { accept: "text/html", "accept-encoding": "identity", "user-agent": "canon/1.0 (reads the title of a link)" },
      },
      (response) => {
        const status = response.statusCode ?? 0;
        const location = response.headers.location;
        if (status >= 300 && status < 400 && location) {
          response.destroy();
          return resolve({ redirect: location });
        }
        if (status !== 200 || !/^(text\/html|application\/xhtml\+xml)/i.test(response.headers["content-type"] ?? "")) {
          response.destroy();
          return resolve(null);
        }
        const chunks: Buffer[] = [];
        let size = 0;
        const finish = () => resolve({ html: Buffer.concat(chunks).toString("utf8") });
        response.on("data", (chunk: Buffer) => {
          chunks.push(chunk);
          size += chunk.length;
          // titles live in the head; nobody needs the rest of the page
          if (size >= PAGE_MAX) {
            finish();
            response.destroy();
          }
        });
        response.on("end", finish);
        response.on("error", reject);
      },
    );
    request.on("error", reject);
    request.end();
  });
}

/** May this address be asked for at all, before anything is looked up? */
export function mayAsk(input: string, base?: string): URL | null {
  let url: URL;
  try {
    url = new URL(input, base);
  } catch {
    return null;
  }
  if (url.protocol === "http:") url.protocol = "https:";
  if (url.protocol !== "https:" || url.port || url.username || url.password) return null;
  // an address written as a number is never looked up, so it has to be checked here
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) ? !isPublicAddress(host) : !host.includes(".")) return null;
  return url;
}

async function fromPage(input: string): Promise<LinkDetails | null> {
  const signal = AbortSignal.timeout(PATIENCE);
  let url = mayAsk(input);
  for (let hop = 0; url && hop <= REDIRECTS; hop++) {
    const page = await read(url, signal);
    if (!page) return null;
    if ("html" in page) return detailsFrom(page.html, url.toString());
    url = mayAsk(page.redirect, url.toString());
  }
  return null;
}

/* ---------- reading a page ---------- */

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”" };
const decode = (text: string) =>
  text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|\w{2,8});/gi, (whole, code: string) => {
    if (code[0] !== "#") return NAMED[code.toLowerCase()] ?? whole;
    const point = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : "";
  });

/** One line, no control characters, no longer than a title may be, and no half of a character where it was cut. */
function tidy(text: string): string {
  const line = whole(decode(text)).replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();
  return line.length <= TITLE_MAX ? line : `${whole(line.slice(0, TITLE_MAX - 1)).trimEnd()}…`;
}

/**
 * Every <meta> on the page, by the name it goes under. The first of a name wins.
 *
 * A tag stops at the next one. Looking past it for an end, a page of nothing
 * but beginnings was read through again from each of them, and the whole
 * server waited a second while it was.
 */
function metas(html: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const [tag] of html.matchAll(/<meta\s[^<>]{1,4000}>/gi)) {
    const attribute = (name: string) =>
      new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(tag)?.slice(1).find((v) => v !== undefined);
    const name = (attribute("property") ?? attribute("name") ?? attribute("itemprop"))?.toLowerCase();
    const content = attribute("content");
    if (name && content && !found.has(name)) found.set(name, content);
  }
  return found;
}

/** What a page says it is: its title, what kind of thing, and how long, if it says. */
export function detailsFrom(html: string, url: string): LinkDetails | null {
  const meta = metas(html);
  const title = tidy(meta.get("og:title") ?? meta.get("twitter:title") ?? /<title[^<>]{0,200}>([^<]{1,1000})/i.exec(html)?.[1] ?? "");
  if (!title) return null;

  const says = meta.get("og:type")?.toLowerCase() ?? "";
  const guess = kindFromUrl(url);
  const kind: Kind =
    guess !== "other" ? guess
    : /^video\.(tv_show|episode)/.test(says) ? "tv"
    : /^video/.test(says) ? "film"
    : /^music/.test(says) ? "music"
    : /^article/.test(says) ? "article"
    : "other";

  // seconds in open graph, "PT1H47M" where a page uses schema.org
  const seconds = Number(meta.get("video:duration") ?? meta.get("og:video:duration") ?? meta.get("music:duration") ?? NaN);
  const iso = /^PT(?:(\d{1,3})H)?(?:(\d{1,3})M)?(?:\d{1,2}S)?$/i.exec(meta.get("duration") ?? "");
  const minutes = Number.isFinite(seconds) && seconds > 0 ? Math.max(1, Math.round(seconds / 60)) : iso ? Number(iso[1] ?? 0) * 60 + Number(iso[2] ?? 0) : 0;
  return { title, kind, runtime: minutes ? formatMinutes(minutes) : null };
}

/**
 * Look a link up. `anySite` is for people who are signed in: reading a page
 * nobody can be asked about is not something to offer to everybody.
 *
 * Null means "type it yourself", and is an ordinary answer: the page would
 * not say, took too long, or is not somewhere this server will go.
 */
export async function lookUp(url: string, { anySite }: { anySite: boolean }): Promise<LinkDetails | null> {
  try {
    if (videoIdFrom(url)) return await fromYouTube(url);
    return anySite ? await fromPage(url) : null;
  } catch (error) {
    // the title box is still there to type in; the reason is for the logs
    console.warn(`could not look up a link on ${safeHost(url)}:`, error instanceof Error ? error.name : "unknown");
    return null;
  }
}

const safeHost = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return "an address that does not parse";
  }
};
