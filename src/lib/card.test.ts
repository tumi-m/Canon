import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { canonCard, INKS, siteCard } from "./card";
import { getCanon } from "./canon";
import { lengthOf, outlineOf } from "./outline";
import { justify, letter, widthOf } from "./lettering";
import { outlinesOf } from "./outline";
import { MONO_OUTLINES, SERIF_OUTLINES, SPINE_OUTLINES } from "./outline.data";
import type { Entry } from "./schema";

const seed = getCanon("tumelo")!;
const entry = (over: Partial<Entry["work"]> = {}, rest: Partial<Entry> = {}): Entry => ({
  work: { id: "a", kind: "youtube", title: "a title", url: "https://example.com", runtime: "10m", ...over },
  why: "because",
  weight: 2,
  highlighted: false,
  ...rest,
});
/** every number that a path is drawn with, x then y */
const points = (d: string) => (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);

describe("the ink a card is drawn in", () => {
  it("is the ink the site is drawn in, by daylight", () => {
    const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
    const day = css.slice(css.indexOf(":root {"), css.indexOf("@media (prefers-color-scheme: dark)"));
    for (const [name, hex] of Object.entries(INKS)) {
      expect(new RegExp(`--${name}: (#[0-9a-f]{6});`).exec(day)?.[1], name).toBe(hex);
    }
  });
});

describe("outlines", () => {
  it("come out as long as the lettering says they will", () => {
    for (const wdth of [50, 74, 100, 118, 150]) {
      // widthOf leaves out the white at either end, which is a few hundredths of an em
      expect(lengthOf("the content", { face: "spine", size: 1, wdth })).toBeCloseTo(widthOf("the content", wdth), 0);
    }
  });

  it("put the ink of a justified line on both of its edges", () => {
    const { text, wdth, hang } = justify("that made you", { size: 100, length: 700 });
    const xs = points(outlineOf(text, { face: "spine", size: 100, wdth: wdth ?? 100, x: -hang * 100, y: 0 })).filter((_, i) => i % 2 === 0);
    expect(Math.min(...xs)).toBeCloseTo(0, -0.5);
    expect(Math.max(...xs)).toBeGreaterThan(690);
    expect(Math.max(...xs)).toBeLessThan(703);
  });

  it("go nowhere without whose they are, and what they are under", () => {
    const top = readFileSync(new URL("./outline.data.ts", import.meta.url), "utf8").split("*/")[0]!;
    expect(top).toMatch(/^\/\*!/);
    expect(top).toContain("SIL Open Font License 1.1, https://openfontlicense.org");
    // the comment is as far as the repository. a build keeps none of them, so each table carries its own
    for (const [table, whose] of [[SPINE_OUTLINES, "The Anybody Project Authors"], [SERIF_OUTLINES, "The Newsreader Project Authors"], [MONO_OUTLINES, "IBM Corp."]] as const) {
      const [copyright, licence] = table.licence ?? [];
      expect(copyright).toContain(whose);
      expect(top).toContain(copyright);
      expect(licence).toBe("SIL Open Font License 1.1, https://openfontlicense.org");
    }
  });

  it("draw nothing for writing neither face has, rather than boxes", () => {
    const set = letter("千と千尋の神隠し", { length: 200, depth: 60 })!;
    expect(outlinesOf(set, { x: 0, middle: 0 })).toBe("");
  });
});

describe("a card", () => {
  const cards = {
    site: siteCard("the content that made you", seed.entries),
    canon: canonCard(seed),
    "one short piece": canonCard({ handle: "new_one", displayName: "new one", entries: [entry()] }),
    "nothing to show": canonCard({ handle: "new_one", displayName: "new one", entries: [] }),
    "a name with no outlines": canonCard({ handle: "keiko", displayName: "恵子 🎬", entries: [entry()] }),
    "eighty letters of name": canonCard({ handle: "long", displayName: "m".repeat(80), entries: [entry()] }),
    "nothing timed": canonCard({ handle: "long", displayName: "long", entries: [entry({ runtime: "ages" })] }),
    "a hundred and twenty": canonCard({
      handle: "long",
      displayName: "long",
      entries: Array.from({ length: 120 }, (_, i) => entry({ id: String(i), runtime: `${1 + (i % 9)}hr`, kind: i % 2 ? "film" : "music" })),
    }),
  };

  it.each(Object.entries(cards))("is whole, whatever is on it: %s", (_, svg) => {
    expect(svg).toMatch(/^<svg .*<\/svg>$/);
    expect(svg).not.toMatch(/NaN|undefined|Infinity/);
    // shapes only: no words for a renderer to go looking for a font with, and nothing to fetch
    expect(svg).not.toMatch(/<(text|image|style|script|foreignObject)|href|url\(/);
  });

  it("has the whole of the front page's line on it, inside the margins", () => {
    const line = /<path[^>]* d="(M[^"]+)"/.exec(cards.site.replace(/^.*?<path[^>]*?h1200[^>]*>/, ""))?.[1] ?? "";
    const across = [...line.matchAll(/M(-?[\d.]+)/g)].map((m) => Number(m[1]));
    expect(Math.min(...across)).toBeGreaterThan(56);
    expect(Math.max(...across)).toBeGreaterThan(1050);
    expect(Math.max(...across)).toBeLessThan(1200 - 56);
  });

  it("puts nothing a person typed into the markup", () => {
    const svg = canonCard({ handle: "x_x", displayName: `"><script>`, entries: [entry({ title: "</svg><script>alert(1)</script>" })] });
    expect(svg).not.toContain("script");
  });

  it("draws a closed shelf and an empty one the same", () => {
    // both arrive with nothing in them; there is nothing else a card could be told
    expect(cards["nothing to show"]).toContain("stroke-dasharray");
    expect(cards["one short piece"]).not.toContain("stroke-dasharray");
  });
});
