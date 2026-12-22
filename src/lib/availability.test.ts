import { describe, expect, it } from "vitest";
import { ATTRIBUTION, creditFor, isKnownRegion, offersFor, onYourServices, regionName } from "./availability";
import { getCanon } from "./canon";

const pieces = getCanon("tumelo")!.entries.map((e) => e.work);
const piece = (id: string) => pieces.find((w) => w.id === id)!;
const added = { id: "0b0e9d1c", title: "something new", url: "https://example.com/new" };

describe("offersFor", () => {
  it("returns different providers for different regions", () => {
    const nz = offersFor(piece("jiro"), "nz")!.map((o) => o.provider.id);
    const us = offersFor(piece("jiro"), "us")!.map((o) => o.provider.id);
    expect(nz).toEqual(["prime", "rent"]);
    expect(us).toEqual(["max", "rent"]);
    expect(nz).not.toEqual(us);
  });

  it("treats a wildcard entry as the same everywhere", () => {
    for (const region of ["nz", "za", "jp", "us"] as const) {
      expect(offersFor(piece("gtav"), region)!.map((o) => o.provider.id)).toEqual(["youtube"]);
    }
  });

  it("carries the mandatory credit on every offer that came from TMDB, and on nothing else", () => {
    // plan §6: TMDB revokes access when the JustWatch credit is not per-item.
    for (const work of pieces) {
      for (const region of ["nz", "za", "jp", "us"] as const) {
        const offers = offersFor(work, region)!;
        for (const offer of offers) {
          expect(offer.attribution, `${work.id} ${offer.provider.id}`).toBe(offer.watchUrl === work.url ? null : ATTRIBUTION);
        }
        expect(creditFor(offers)).toBe(offers.some((o) => o.watchUrl !== work.url) ? ATTRIBUTION : null);
      }
    }
    expect(creditFor(offersFor(piece("senn"), "us"))).toBe(ATTRIBUTION);
  });

  it("sends a youtube piece to the video itself, once", () => {
    const offers = offersFor(piece("star"), "nz")!;
    expect(offers.map((o) => o.provider.id)).toEqual(["youtube", "disney"]);
    expect(offers[0]!.watchUrl).toBe(piece("star").url);
  });

  it("never synthesises a provider deep link, and searches for the title rather than our id for it", () => {
    // TMDB gives no deep links, so every other click target must be a tmdb page.
    for (const offer of offersFor(piece("miya"), "us")!) {
      expect(new URL(offer.watchUrl).hostname).toBe("www.themoviedb.org");
      expect(new URL(offer.watchUrl).searchParams.get("query")).toBe("the kingdom of dreams and madness");
    }
  });

  it("tells not streaming here from not knowing", () => {
    expect(offersFor(piece("btls"), "de")).toEqual([]);
    expect(offersFor(added, "nz")).toBeNull();
    // but a video somebody just added is plainly on youtube
    expect(offersFor({ ...added, youtubeId: "THjekE5p2aw" }, "nz")!.map((o) => o.provider.id)).toEqual(["youtube"]);
  });
});

describe("onYourServices", () => {
  it("counts anything free regardless of subscriptions", () => {
    expect(onYourServices(piece("gtav"), "nz", new Set())).toBe(true);
  });

  it("counts a paid service only when the visitor has it", () => {
    expect(onYourServices(piece("senn"), "nz", new Set(["netflix"]))).toBe(true);
    expect(onYourServices(piece("senn"), "za", new Set(["netflix"]))).toBe(false);
    expect(onYourServices(piece("senn"), "za", new Set(["showmax"]))).toBe(true);
  });

  it("is false when there is nothing on offer, or nothing known", () => {
    expect(onYourServices(piece("btls"), "de", new Set(["disney"]))).toBe(false);
    expect(onYourServices(added, "nz", new Set(["disney"]))).toBe(false);
  });
});

describe("regionName", () => {
  it("names the regions it knows and passes through the ones it does not", () => {
    expect(regionName("nz")).toBe("new zealand");
    expect(regionName("de")).toBe("de");
  });

  it("knows only the ones it has, and not what every object has", () => {
    expect(isKnownRegion("jp")).toBe(true);
    for (const region of ["constructor", "toString", "hasOwnProperty", "__proto__"]) expect(isKnownRegion(region), region).toBe(false);
  });
});
