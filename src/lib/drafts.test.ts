import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { claimHandleSchema } from "./account";
import { changeDraft, dropDrafts, entryFromLink, everyDraft, HERE, isDraft, kindFromUrl, loadDrafts, newLinkSchema, parseStored, returnDraft, saveDrafts } from "./drafts";
import { WHY_MAX } from "./schema";

const good = {
  url: "https://www.youtube.com/watch?v=THjekE5p2aw",
  title: "second sky",
  why: "what it looks like when someone survives their own art.",
  weight: 3,
};

describe("newLinkSchema", () => {
  it("takes a link, a title, a why and a shelf", () => {
    expect(newLinkSchema.safeParse(good).success).toBe(true);
  });

  it("refuses anything that is not a web link", () => {
    for (const url of ["not a link", "javascript:alert(1)", "ftp://example.com/x", "data:text/html,hi"]) {
      expect(newLinkSchema.safeParse({ ...good, url }).success, url).toBe(false);
    }
  });

  it("refuses an address longer than the database can keep, and says which thing is wrong with it", () => {
    const said = (url: string) => newLinkSchema.safeParse({ ...good, url }).error?.issues[0]?.message;
    expect(said(`https://example.com/${"长".repeat(1998)}`)).toBe("that address is too long to keep.");
    expect(said(`https://example.com/${"/".repeat(200_000)}`)).toBe("that address is too long to keep.");
    expect(said("not a link")).toBe("that does not look like a link. paste the whole address.");
    expect(newLinkSchema.safeParse({ ...good, url: "https://example.com/".padEnd(2048, "a") }).success).toBe(true);
  });

  it("will not take a piece without a why", () => {
    expect(newLinkSchema.safeParse({ ...good, why: "   " }).success).toBe(false);
  });

  it("caps the why at the same number the database will", () => {
    expect(newLinkSchema.safeParse({ ...good, why: "x".repeat(WHY_MAX) }).success).toBe(true);
    expect(newLinkSchema.safeParse({ ...good, why: "x".repeat(WHY_MAX + 1) }).success).toBe(false);
  });

  it("caps the title and the length where the database does, and keeps to the kinds it knows", () => {
    const takes = (more: object) => newLinkSchema.safeParse({ ...good, ...more }).success;
    expect([takes({ title: "t".repeat(200) }), takes({ title: "t".repeat(201) }), takes({ title: "  " })]).toEqual([true, false, false]);
    expect([takes({ runtime: "1h 47m".padStart(20, "0") }), takes({ runtime: "1h 47m".padStart(21, "0") })]).toEqual([true, false]);
    expect([takes({ kind: "tv" }), takes({ kind: "anything" })]).toEqual([true, false]);
  });

  it("leaves out half a character, because the database takes nothing that has one in it", () => {
    const half = "🎬"[0]!;
    const { title, why } = newLinkSchema.parse({ ...good, title: `jiro ${half}…`, why: `it is ${half}` });
    expect([title, why]).toEqual(["jiro …", "it is"]);
    expect(newLinkSchema.parse({ ...good, title: "jiro 🎬" }).title).toBe("jiro 🎬");
    // and one of nothing else is not a title
    expect(newLinkSchema.safeParse({ ...good, title: half }).error?.issues[0]?.message).toBe("give it a title.");
  });

  it("takes a length it can read, or none", () => {
    for (const runtime of [undefined, "", "1hr 47m", "1h30", "500h"]) expect(newLinkSchema.safeParse({ ...good, runtime }).success, runtime).toBe(true);
    for (const runtime of ["90", "ages", "2h ish", "9999h", "99999999999999999h"]) expect(newLinkSchema.safeParse({ ...good, runtime }).success, runtime).toBe(false);
    expect(newLinkSchema.safeParse({ ...good, runtime: "ages" }).error?.issues[0]?.message).toBe("say it like 1h 47m, or leave it blank.");
    expect(newLinkSchema.safeParse({ ...good, runtime: "9999h" }).error?.issues[0]?.message).toBe("500 hours is the most anything here can take.");
  });

  it("only knows three shelves", () => {
    expect(newLinkSchema.safeParse({ ...good, weight: 4 }).success).toBe(false);
  });
});

describe("kindFromUrl", () => {
  it("knows youtube, films, music and reading", () => {
    expect(kindFromUrl("https://youtu.be/THjekE5p2aw")).toBe("youtube");
    expect(kindFromUrl("https://letterboxd.com/film/senna/")).toBe("film");
    expect(kindFromUrl("https://open.spotify.com/album/x")).toBe("music");
    expect(kindFromUrl("https://en.wikipedia.org/wiki/Jiro")).toBe("article");
    expect(kindFromUrl("https://example.com")).toBe("other");
  });
});

describe("entryFromLink", () => {
  it("makes a draft shaped exactly like a saved entry, with its video id", () => {
    const entry = entryFromLink(newLinkSchema.parse(good), "abc");
    expect(isDraft(entry)).toBe(true);
    expect(entry.work.youtubeId).toBe("THjekE5p2aw");
    expect(entry.work.runtime).toBe("—");
    expect(entry.weight).toBe(3);
  });
});

describe("parseStored", () => {
  const draft = entryFromLink(newLinkSchema.parse(good), "abc");

  it("reads back what was saved", () => {
    expect(parseStored(JSON.stringify([draft]))).toEqual([draft]);
  });

  it("drops anything storage hands back that is not a valid draft", () => {
    const tampered = { ...draft, why: "x".repeat(WHY_MAX + 5) };
    const notADraft = { ...draft, work: { ...draft.work, id: "tumelo-1" } };
    const notALink = { ...draft, work: { ...draft.work, url: "vbscript:msgbox(1)" } };
    expect(parseStored(JSON.stringify([draft, tampered, notADraft, notALink, 42]))).toEqual([draft]);
  });

  it("keeps one whose address is too long to move in: it is still theirs, and they are told when they try", () => {
    const long = { ...draft, work: { ...draft.work, url: "https://example.com/".padEnd(5000, "a") } };
    expect(parseStored(JSON.stringify([long]))).toEqual([long]);
  });

  it("treats garbage as no drafts at all", () => {
    for (const raw of [null, "", "{", "{}", "null"]) expect(parseStored(raw)).toEqual([]);
  });
});

describe("drafts on this device", () => {
  const draft = (id: string) => entryFromLink(newLinkSchema.parse({ ...good, title: id }), id);
  const on = (all: readonly { on: string; work: { title: string } }[]) => all.map((d) => `${d.on}/${d.work.title}`);

  beforeEach(() => {
    const kept = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        get length() {
          return kept.size;
        },
        key: (i: number) => [...kept.keys()][i] ?? null,
        getItem: (name: string) => kept.get(name) ?? null,
        setItem: (name: string, value: string) => void kept.set(name, value),
      },
      dispatchEvent: () => true,
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("are all found, whoever's canon they were added on, and nothing else is", () => {
    saveDrafts("tumelo", [draft("one"), draft("two")]);
    saveDrafts("ada", [draft("three")]);
    window.localStorage.setItem("canon:something-else", JSON.stringify([draft("four")]));
    expect(on(everyDraft())).toEqual(["ada/three", "tumelo/one", "tumelo/two"]);
    expect(on(loadDrafts("tumelo"))).toEqual(["tumelo/one", "tumelo/two"]);
  });

  it("go from where they were added, and leave the rest there", () => {
    saveDrafts("tumelo", [draft("one"), draft("two")]);
    saveDrafts("ada", [draft("three"), draft("four")]);
    dropDrafts(everyDraft().filter((d) => ["one", "three"].includes(d.work.title)));
    expect(on(everyDraft())).toEqual(["ada/four", "tumelo/two"]);
  });

  it("on a shelf that is nobody's yet are where nobody's canon could ever be, and are offered to one all the same", () => {
    expect(claimHandleSchema.safeParse(HERE).success).toBe(false);
    saveDrafts(HERE, [draft("mine")]);
    saveDrafts("tumelo", [draft("one")]);
    expect(on(loadDrafts(HERE))).toEqual(["your own/mine"]);
    expect(on(everyDraft())).toEqual(["tumelo/one", "your own/mine"]);
  });

  it("can be said differently where they are, and put back where they were", () => {
    saveDrafts(HERE, [draft("one"), draft("two"), draft("three")]);
    const [, two] = loadDrafts(HERE);
    expect(changeDraft(two!, { why: "it grew on me.", weight: 1, highlighted: false })).toBe(true);
    expect(loadDrafts(HERE).map((d) => [d.why, d.weight])).toEqual([
      [good.why, 3],
      ["it grew on me.", 1],
      [good.why, 3],
    ]);
    const changed = loadDrafts(HERE)[1]!;
    dropDrafts([changed]);
    expect(on(loadDrafts(HERE))).toEqual(["your own/one", "your own/three"]);
    // twice is once: it is pressed on a slip that is still there for a moment afterwards
    returnDraft(changed, 1);
    returnDraft(changed, 1);
    expect(loadDrafts(HERE).map((d) => `${d.work.title}, ${d.why}`)).toEqual([`one, ${good.why}`, "two, it grew on me.", `three, ${good.why}`]);
  });

  it("are none at all where the browser keeps nothing", () => {
    vi.stubGlobal("window", {});
    expect(everyDraft()).toEqual([]);
    expect(saveDrafts("tumelo", [draft("one")])).toBe(false);
  });
});
