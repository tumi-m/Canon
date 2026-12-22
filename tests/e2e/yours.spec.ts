import { expect, test, type Page } from "@playwright/test";

/**
 * The shelf at the end of the front page, which anybody can start without an
 * account. This is a copy of canon that has none to offer, so everything put
 * on it is in this browser, and it has to say so.
 */
const yours = (page: Page) => page.locator("#yours");
const form = (page: Page) => page.getByRole("dialog", { name: "add something to the shelves" });
const spine = (page: Page, title: string) => yours(page).locator(`a[title="${title}"]`);
const wide = async (page: Page, title: string) => (await spine(page, title).boundingBox())!.width;

async function put(page: Page, title: string, length: string, paper?: string) {
  await form(page).getByLabel("paste a link,").fill(`https://example.invalid/${title.replaceAll(" ", "-")}`);
  await form(page).getByLabel("what it is called").fill(title);
  if (length) await form(page).getByLabel("how long").fill(length);
  await form(page).getByLabel("and say why.").fill(`because of ${title}.`);
  if (paper) await form(page).getByRole("radio", { name: paper }).check();
  await form(page).getByRole("button", { name: "put it on the shelf" }).click();
  await expect(form(page)).toHaveCount(0);
}

test.describe("a shelf of your own, on the front page", () => {
  test("is started from the top of the page, and what is put on it stands there as thick as it is long", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText("yours starts empty.").first()).toBeVisible();
    await page.getByRole("link", { name: "put the first thing on yours" }).click();
    await expect(page).toHaveURL(/#yours$/);
    const first = yours(page).getByRole("textbox", { name: "what goes on it first?" });
    await expect(first).toBeInViewport();
    await expect(first).toBeFocused();
    await expect(yours(page)).toContainText("it stays in this browser for now, and nobody else can see it.");

    await page.keyboard.press("Enter");
    await put(page, "the first", "1h");
    await expect(page.getByRole("heading", { name: "yours has one thing on it." })).toBeVisible();
    // with the line over it and its own sleeve in the window as well, and not only the spine at the edge of it
    await expect(page.getByRole("heading", { name: "yours has one thing on it." })).toBeInViewport();
    await expect(spine(page, "the first")).toBeInViewport({ ratio: 1 });
    await expect(yours(page).getByRole("heading", { name: "the first" })).toBeInViewport();
    await expect(yours(page).getByText("because of the first.")).toBeVisible();
    await expect(yours(page)).toContainText("put it on at seven tonight and it ends at eight.");

    // the second stands beside the first, and the two of them share a scale
    await yours(page).getByRole("button", { name: /what goes next/ }).click();
    await put(page, "the second", "2h", "changed me");
    await expect(page.getByRole("heading", { name: "yours has two things on it." })).toBeVisible();
    await expect.poll(async () => (await wide(page, "the second")) / (await wide(page, "the first"))).toBeCloseTo(2, 1);
    const [one, two] = [(await spine(page, "the first").boundingBox())!, (await spine(page, "the second").boundingBox())!];
    expect(Math.abs(one.x + one.width - two.x)).toBeLessThan(1.5);
    await expect(yours(page)).toContainText("it ends at ten.");
    await expect(yours(page).locator('[data-t="3h"]').first()).toBeAttached();

    // it is all there tomorrow, and the top of the page knows
    await page.reload();
    await expect(page.getByText("this shelf is tumelo’s. yours has two.")).toBeVisible();
    await expect(page.getByRole("link", { name: "put the next thing on yours" })).toBeVisible();
    await expect(spine(page, "the second")).toBeVisible();
    // and nobody's canon has been touched
    expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("canon:drafts:")))).toEqual(["canon:drafts:your own"]);
  });

  test("opens the form with whatever is pasted, in the place for it or anywhere else on the page", async ({ page }) => {
    await page.goto("/");
    const paste = (selector: string, text: string) =>
      page.evaluate(
        ([at, said]) => {
          const data = new DataTransfer();
          data.setData("text", said!);
          document.querySelector(at!)!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
        },
        [selector, text],
      );
    await expect(yours(page).getByRole("textbox")).toBeVisible();
    await paste("#yours input", "look at this https://example.invalid/film and tell me");
    await expect(form(page).getByLabel("paste a link,")).toHaveValue("https://example.invalid/film");
    await expect(form(page).getByLabel("and say why.")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(form(page)).toHaveCount(0);
    await paste("h1", "https://example.invalid/another");
    await expect(form(page).getByLabel("paste a link,")).toHaveValue("https://example.invalid/another");
  });

  test("lets go of a piece, gives it back where it was, and starts empty again", async ({ page }) => {
    await page.goto("/");
    await yours(page).getByRole("button", { name: "+ add a link" }).click();
    await put(page, "one", "30m");
    await yours(page).getByRole("button", { name: /what goes next/ }).click();
    await put(page, "two", "40m");
    const order = () => yours(page).locator("li > a[title]").evaluateAll((all) => all.map((a) => a.getAttribute("title")));
    await expect.poll(order).toEqual(["one", "two"]);

    await spine(page, "one").click();
    await yours(page).getByRole("button", { name: "take it off: one" }).click();
    await expect.poll(order).toEqual(["two"]);
    await page.getByRole("button", { name: "put it back" }).click();
    await expect.poll(order).toEqual(["one", "two"]);

    // and says something else about one, where it stands
    await yours(page).getByRole("button", { name: "change it: one" }).click();
    const editor = page.getByRole("form", { name: "change one" });
    await editor.getByLabel("why it is here").fill("a better line.");
    await editor.getByRole("radio", { name: "great" }).check();
    await editor.getByRole("button", { name: "save it" }).click();
    await expect(yours(page).getByText("a better line.")).toBeVisible();

    for (const title of ["one", "two"]) {
      await spine(page, title).click();
      await yours(page).getByRole("button", { name: `take it off: ${title}` }).click();
    }
    await expect(yours(page).getByRole("textbox", { name: "what goes on it first?" })).toBeVisible();
  });

  test("a double click puts it there once, and the next one can follow as fast as it can be written", async ({ page }) => {
    await page.goto("/");
    await yours(page).getByRole("button", { name: "+ add a link" }).click();
    const write = async (title: string) => {
      await form(page).getByLabel("paste a link,").fill(`https://example.invalid/${title}`);
      await form(page).getByLabel("what it is called").fill(title);
      await form(page).getByLabel("and say why.").fill(`because of ${title}.`);
    };
    await write("one");
    await form(page).getByRole("button", { name: "and add another" }).dblclick();
    await expect(form(page).getByText("“one” is on the shelf. what is next?")).toBeVisible();
    await expect(form(page).locator("[aria-invalid=true]")).toHaveCount(0);
    await write("two");
    await form(page).getByRole("button", { name: "put it on the shelf" }).dblclick();
    await expect(form(page)).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "yours has two things on it." })).toBeVisible();
  });

  test("shows the spine being made, as thick as what is written, and says when nobody has timed it", async ({ page }) => {
    await page.goto("/");
    await yours(page).getByRole("button", { name: "+ add a link" }).click();
    const making = form(page).locator("[class*=Making_standing]");
    await expect(making).toContainText("as thick as it is long.");
    await form(page).getByLabel("paste a link,").fill("https://example.invalid/a-film");
    await expect(making).toContainText("brown paper, until it is timed.");
    const piece = making.locator("[class*=Making_piece]");
    const thick = async () => (await piece.boundingBox())!.width;
    await form(page).getByLabel("how long").fill("1h");
    await expect.poll(thick).toBeCloseTo(60, 0);
    await form(page).getByLabel("how long").fill("2h 30m");
    await expect.poll(thick).toBeCloseTo(150, 0);
    // longer than there is table for: it takes all of it, and it is the hours under it that are drawn closer
    await form(page).getByLabel("how long").fill("10h");
    await expect.poll(thick).toBeCloseTo(340, 0);
    await expect(making.locator('[class*=Making_end][data-t="10h"]')).toHaveCount(1);
  });

  test("can be written to the end on a window that is short, or a phone with its keyboard up", async ({ page }) => {
    for (const [width, height] of [
      [1280, 720],
      [390, 430],
    ] as const) {
      await page.setViewportSize({ width, height });
      await page.goto("/");
      await yours(page).getByRole("button", { name: "+ add a link" }).click();
      const save = form(page).getByRole("button", { name: "put it on the shelf" });
      await save.scrollIntoViewIfNeeded();
      await expect(save).toBeInViewport({ ratio: 1 });
      // to the very bottom, there is ground under the sheet
      const under = await form(page).evaluate((dialog) => {
        dialog.scrollTo(0, 1e6);
        return dialog.getBoundingClientRect().bottom - dialog.querySelector("form")!.getBoundingClientRect().bottom;
      });
      expect(under).toBeGreaterThanOrEqual(24);
      expect(await form(page).evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth)).toBe(true);
    }
  });

  test("says so when this browser will not keep it, and loses nothing", async ({ page }) => {
    await page.addInitScript(() => {
      Storage.prototype.setItem = () => {
        throw new DOMException("no", "QuotaExceededError");
      };
    });
    await page.goto("/");
    await yours(page).getByRole("button", { name: "+ add a link" }).click();
    await form(page).getByLabel("paste a link,").fill("https://example.invalid/one");
    await form(page).getByLabel("what it is called").fill("one");
    await form(page).getByLabel("and say why.").fill("a line that took all evening.");
    await form(page).getByRole("button", { name: "put it on the shelf" }).click();
    await expect(form(page).getByRole("alert")).toContainText("this browser would not keep it.");
    await expect(form(page).getByLabel("and say why.")).toHaveValue("a line that took all evening.");
  });
});

test.describe("the front page with no javascript", () => {
  test.use({ javaScriptEnabled: false });

  test("is whole, and does not offer what it cannot do", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: "the content that made you" })).toBeVisible();
    await page.getByRole("link", { name: "put the first thing on yours" }).click();
    await expect(page).toHaveURL(/#yours$/);
    await expect(yours(page).getByRole("heading", { name: "you have thought of one already." })).toBeInViewport();
    await expect(yours(page).getByRole("textbox")).toHaveCount(0);
    await expect(yours(page).getByRole("button")).toHaveCount(0);
    // by where it is, because a search for words passes over a noscript
    await expect(yours(page).locator("noscript")).toBeVisible();
    expect(await yours(page).locator("noscript").innerText()).toBe("putting something on it takes javascript.");
  });
});
