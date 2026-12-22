import { describe, expect, it } from "vitest";
import { formatMinutes, inWords, LONGEST, sayLife, sayTotal, toMinutes, totalMinutes } from "./runtime";

describe("toMinutes", () => {
  it("reads the shapes people actually type", () => {
    expect(toMinutes("6m")).toBe(6);
    expect(toMinutes("1hr 47m")).toBe(107);
    expect(toMinutes("2hr")).toBe(120);
    expect(toMinutes("6hr")).toBe(360);
    expect(toMinutes("2hr 1m")).toBe(121);
  });

  it("copes with spacing and case", () => {
    expect(toMinutes("1 HR 30 MIN")).toBe(90);
    expect(toMinutes("1hour 5mins")).toBe(65);
    expect(toMinutes("1h30m")).toBe(90);
    expect(toMinutes("2 hours 10 minutes")).toBe(130);
    expect(toMinutes("1.5 hrs")).toBe(90);
  });

  it("reads minutes that go without saying after an hour, and a comma for a point", () => {
    for (const written of ["1h30", "1hr 30", "1 hour 30", "1,5h", "1.5h", "1:30:00", "1 hour and 30 minutes", "1hr. 30min."])
      expect(toMinutes(written), written).toBe(90);
    expect(toMinutes("2h05")).toBe(125);
    expect(toMinutes("1:47:00")).toBe(107);
  });

  it("rounds seconds off, but never to nothing", () => {
    expect(toMinutes("6m 40s")).toBe(7);
    expect(toMinutes("7.5m")).toBe(8);
    expect(toMinutes("20s")).toBe(1);
  });

  it("returns 0 rather than guessing at nonsense", () => {
    expect(toMinutes("")).toBe(0);
    expect(toMinutes("ages")).toBe(0);
    expect(toMinutes("???")).toBe(0);
    expect(toMinutes("0m")).toBe(0);
  });

  it("reads all of it or none of it", () => {
    // a song's 4:32 is not a film's, and neither says which it is
    for (const written of ["90", "4:32", "1h 30x", "2h ish", "about 2h", "1.2.3h", "1h30h", "30m 1h", "-5m", "1h 1h", "1:75:00"])
      expect(toMinutes(written), written).toBe(0);
  });

  it("has an end: nothing is so long that it cannot be drawn", () => {
    expect(toMinutes(`${LONGEST / 60}h`)).toBe(LONGEST);
    for (const written of [`${LONGEST / 60}h 1m`, "9999h", "9999999999999999999h", `${"9".repeat(500)}h`]) expect(toMinutes(written), written.slice(0, 24)).toBe(0);
  });
});

describe("formatMinutes", () => {
  it("drops the empty half of the pair", () => {
    expect(formatMinutes(47)).toBe("47m");
    expect(formatMinutes(120)).toBe("2h");
    expect(formatMinutes(107)).toBe("1h 47m");
  });

  it("never renders a negative runtime", () => {
    expect(formatMinutes(-10)).toBe("0m");
  });
});

describe("totalMinutes", () => {
  it("sums a canon", () => {
    expect(totalMinutes(["6m", "1hr 47m", "2hr"])).toBe(233);
  });

  it("ignores the entries it cannot read", () => {
    expect(totalMinutes(["6m", "who knows"])).toBe(6);
  });
});

describe("saying it", () => {
  it("counts in words as far as a sentence would", () => {
    expect([inWords(1), inWords(2), inWords(12), inWords(16)].join(" ")).toBe("one two twelve sixteen");
    expect(inWords(61)).toBe("61");
  });

  it("never leaves out of a total what it could not count", () => {
    expect(sayTotal(1265)).toBe("21h 5m");
    expect(sayTotal(1265, 2)).toBe("21h 5m, and two nobody timed");
    expect(sayTotal(0, 1)).toBe("nobody has timed it");
  });

  it("says a total in evenings", () => {
    const ends = (minutes: number, untimed = 0) => sayLife(minutes, untimed)?.replace("put it on at seven tonight and it ends ", "");
    expect(ends(767)).toBe("at 7.47 tomorrow morning.");
    expect(ends(60)).toBe("at eight.");
    expect(ends(5 * 60)).toBe("at midnight.");
    expect(ends(8 * 60)).toBe("at three in the morning.");
    expect(ends(17 * 60)).toBe("at noon tomorrow.");
    expect(ends(3 * 24 * 60)).toBe("three days from now, at seven in the evening.");
    expect(ends(60, 1)).toBe("at eight, at the earliest.");
    expect(sayLife(0)).toBeNull();
  });
});
