import { describe, expect, it } from "vitest";
import { entryFromLink, isDraft, kindFromUrl, newLinkSchema, parseStored } from "./drafts";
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

  it("takes a length it can read, or none", () => {
    for (const runtime of [undefined, "", "1hr 47m", "1h30", "500h"]) expect(newLinkSchema.safeParse({ ...good, runtime }).success, runtime).toBe(true);
    for (const runtime of ["90", "ages", "2h ish", "9999h", "99999999999999999h"]) expect(newLinkSchema.safeParse({ ...good, runtime }).success, runtime).toBe(false);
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
