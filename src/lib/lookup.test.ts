import { describe, expect, it } from "vitest";
import { detailsFrom, isPublicAddress, mayAsk } from "./lookup";

describe("where this server will not go", () => {
  it("knows a private address in any of its disguises", () => {
    for (const address of [
      "127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0",
      "224.0.0.1", "255.255.255.255", "198.18.0.1",
      "::", "::1", "::ffff:127.0.0.1", "::ffff:a9fe:a9fe", "64:ff9b::7f00:1", "fc00::1", "fd12:3456::1", "fe80::1", "ff02::1",
      "2001:db8::1", "2002:7f00:1::", "2001::1", "not an address", "",
    ]) {
      expect(isPublicAddress(address), address).toBe(false);
    }
  });

  it("lets the public internet through", () => {
    for (const address of ["93.184.215.14", "8.8.8.8", "172.32.0.1", "2606:4700::6810:84e5", "2a00:1450:4001:81b::200e"]) {
      expect(isPublicAddress(address), address).toBe(true);
    }
  });

  it("checks an address written as a number, which no name lookup will ever see", () => {
    for (const url of [
      "https://127.0.0.1/", "https://2130706433/", "https://0x7f.1/", "https://0177.0.0.1/", "https://[::1]/",
      "https://[::ffff:169.254.169.254]/latest/meta-data/", "https://169.254.169.254/",
    ]) {
      expect(mayAsk(url), url).toBeNull();
    }
  });

  it("only speaks https, on the usual port, with nobody's password", () => {
    for (const url of ["ftp://example.com/", "file:///etc/passwd", "https://example.com:8080/", "https://a:b@example.com/", "https://localhost/", "nonsense"]) {
      expect(mayAsk(url), url).toBeNull();
    }
    expect(mayAsk("http://example.com/a")?.toString()).toBe("https://example.com/a");
    // a redirect is held to the same rule, relative or not
    expect(mayAsk("/next", "https://example.com/a")?.toString()).toBe("https://example.com/next");
    expect(mayAsk("//169.254.169.254/", "https://example.com/a")).toBeNull();
  });
});

describe("what a page says it is", () => {
  const page = (head: string, url = "https://example.com/x") => detailsFrom(`<!doctype html><head>${head}</head>`, url);

  it("prefers the title made for sharing, and falls back to the one in the tab", () => {
    expect(page(`<title>tab</title><meta property="og:title" content="shared">`)?.title).toBe("shared");
    expect(page(`<meta content='the other way round' property='og:title'>`)?.title).toBe("the other way round");
    expect(page(`<title>\n  just  the\ttab </title>`)?.title).toBe("just the tab");
    expect(page(`<meta property="og:title" content="">`)).toBeNull();
  });

  it("reads the text, not the markup", () => {
    expect(page(`<title>rice &amp; religion &#8212; jiro&#x27;s way</title>`)?.title).toBe("rice & religion — jiro's way");
    expect(page(`<title>a&#0;b &bogus; c</title>`)?.title).toBe("ab &bogus; c");
    expect(page(`<title>${"long ".repeat(80)}</title>`)!.title.length).toBeLessThanOrEqual(200);
  });

  it("does not stop in the middle of a character, which nobody could save", () => {
    // each of these is two of whatever a title is measured in, so one of the two cuts lands inside one
    for (const before of ["a".repeat(198), "a".repeat(197)]) {
      const title = page(`<title>${before}${"🎬".repeat(9)}</title>`)!.title;
      expect(title).not.toMatch(/\p{Cs}/u);
      expect(title.length).toBeLessThanOrEqual(200);
      expect(title.replaceAll("🎬", "")).toBe(`${before}…`);
    }
  });

  it("is not kept busy by a page made to be slow to read", () => {
    // half a megabyte, which is all of a page that is ever read. each of these used to be looked through from every tag on it
    for (const tag of ["<meta ", "<title", "<meta property=", "<meta content=\"", "<title>"]) {
      const began = performance.now();
      detailsFrom(tag.repeat((512 * 1024) / tag.length), "https://example.com/x");
      expect(performance.now() - began, tag).toBeLessThan(250);
    }
    expect(page(`<meta property="og:title" content="still &lt;3 this">`)?.title).toBe("still <3 this");
  });

  it("works out what kind of thing it is, and how long", () => {
    expect(page(`<title>x</title><meta property="og:type" content="video.movie"><meta property="video:duration" content="4800">`)).toEqual({
      title: "x", kind: "film", runtime: "1h 20m",
    });
    expect(page(`<title>x</title><meta itemprop="duration" content="PT1H47M12S">`)?.runtime).toBe("1h 47m");
    expect(page(`<title>x</title>`, "https://en.wikipedia.org/wiki/X")?.kind).toBe("article");
    expect(page(`<title>x</title><meta property="video:duration" content="soon">`)?.runtime).toBeNull();
  });
});
