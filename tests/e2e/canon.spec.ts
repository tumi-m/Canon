import { readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

test.describe("a canon", () => {
  test("renders someone's canon without javascript doing the work", async ({ page }) => {
    await page.goto("/tumelo");
    await expect(page.getByRole("heading", { name: "tumelo" })).toBeVisible();
    // the heading, not any text: a tile whose artwork fails to load sets the
    // title large in the frame as well, so the words can appear twice
    await expect(page.getByRole("heading", { name: "making of gta 1, 1996" })).toBeVisible();
    await expect(page.getByText("proof that world-changing things start scrappy")).toBeVisible();
  });

  test("survives an address with half a character in it", async ({ page }) => {
    const broken: string[] = [];
    page.on("pageerror", (error) => broken.push(error.message));
    await page.goto("/tumelo#%E0%A4%A");
    await page.getByRole("link", { name: "the kingdom of dreams and madness" }).click();
    await expect(page).toHaveURL(/#./);
    await expect(page.getByRole("heading", { name: "tumelo" })).toBeVisible();
    expect(broken).toEqual([]);
  });

  test("404s on a handle nobody has claimed", async ({ page }) => {
    const res = await page.goto("/nobody");
    expect(res?.status()).toBe(404);
    await expect(page.getByText("nobody has claimed that handle yet.")).toBeVisible();
  });

  test("gives an address as a path, and claims nothing it does not know or do", async ({ page }) => {
    // nobody has said which domain this will be at, and people would have handed out the one that was printed
    await page.goto("/nobody_yet");
    await expect(page.locator("main")).toContainText("/nobody_yet");
    await expect(page.locator("main")).toContainText("canons live at /<handle>. there is one at /tumelo");
    expect(await page.content()).not.toContain("canon.so");
    await page.goto("/");
    await expect(page.getByRole("link", { name: "/tumelo", exact: true })).toBeVisible();
    const html = await page.content();
    expect(html).not.toContain("canon.so");
    // it is the owner's region that is shown, and what is in it was written in by hand
    expect(html).not.toMatch(/where you are/);
    await expect(page.locator("main")).toContainText("where to watch things is an example for now, not looked up");
  });

  test("keeps the room's files for a day, and no page", async ({ request }) => {
    const kept = async (path: string) => /max-age=86400/.test((await request.head(path)).headers()["cache-control"] ?? "");
    const files = readdirSync(join(__dirname, "../../public/room"), { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
    expect(files.length).toBeGreaterThan(50);
    for (const file of files) {
      const path = join(file.parentPath, file.name).split("/public")[1]!;
      expect(await kept(path), path).toBe(true);
    }
    // whoever had this handle, what is on their shelf was kept with the furniture
    for (const page of ["/room", "/room/opengraph-image", "/tumelo"]) expect(await kept(page), page).toBe(false);
  });

  test("shows different providers per region, and says on every item where that came from", async ({ page }) => {
    await page.goto("/tumelo?region=us");
    // where to watch a piece is said once it is off the shelf
    await page.getByRole("link", { name: "the kingdom of dreams and madness" }).click();
    await expect(page.getByText("hbo max").filter({ visible: true }).first()).toBeVisible();

    await page.goto("/tumelo?region=nz&view=list");
    await expect(page.getByText("prime video").first()).toBeVisible();
    await expect(page.getByText("hbo max")).toHaveCount(0);

    // plan §6: attribution is per item, not once in a footer. until TMDB is asked, what every
    // piece out of the table owes is saying that nobody was; a video that is only on youtube does not
    const owing = page.locator("main article", { has: page.locator('a[href*="themoviedb.org"]') });
    const credits = page.locator("main article").getByText("an example, not looked up");
    expect(await owing.count()).toBeGreaterThan(3);
    await expect(credits).toHaveCount(await owing.count());
    await expect(owing.filter({ hasNotText: "an example, not looked up" })).toHaveCount(0);
    expect(await page.content()).not.toMatch(/JustWatch/i);
  });

  test("never synthesises a provider deep link", async ({ page }) => {
    await page.goto("/tumelo?region=us&view=list");
    for (const href of await page.locator("main a[href]").evaluateAll((as) =>
      (as as HTMLAnchorElement[]).map((a) => a.href),
    )) {
      expect(href).not.toContain("netflix.com");
    }
  });

  test("in the list, the book is the link: pressing it anywhere opens the piece", async ({ page }) => {
    await page.goto("/tumelo?view=list");
    const pieces = page.locator("main article");
    expect(await pieces.count()).toBe(16);
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 844 });
      // asked of what is really on top there: a link under a picture of its title is no use to a hand
      const missed = await pieces.evaluateAll((all) =>
        all.flatMap((article) => {
          const link = article.querySelector("h3 a");
          const book = article.querySelector("h3 > span:last-child")!;
          book.scrollIntoView({ block: "center", behavior: "instant" });
          const box = book.getBoundingClientRect();
          const reach = parseFloat(getComputedStyle(link!, "::after").width);
          return [0.1, 0.5, 0.9]
            .filter((at) => document.elementFromPoint(box.left + reach * at, box.top + box.height / 2)?.closest("a") !== link)
            .map((at) => `${link?.textContent} at ${at}`);
        }),
      );
      expect(missed, `${width} wide`).toEqual([]);
    }

    const book = page.locator("main article", { has: page.getByRole("heading", { name: "making of gta 1, 1996" }) }).locator("h3 > span").last();
    await book.scrollIntoViewIfNeeded();
    const box = (await book.boundingBox())!;
    const opened = page.waitForEvent("popup");
    await page.mouse.click(box.x + box.width / 3, box.y + box.height / 2);
    await opened;
  });

  test("unfurls as a card with whose canon it is when the link is sent", async ({ page, request }) => {
    await page.goto("/tumelo");
    const image = await page.locator('meta[property="og:image"]').getAttribute("content");
    expect(image).toContain("/tumelo/opengraph-image");
    const res = await request.get(new URL(image!).pathname);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("image/png");
  });

  test("says which view and which region are chosen, not only by colour", async ({ page }) => {
    await page.goto("/tumelo?region=jp&view=list");
    await expect(page.getByRole("link", { name: "the list", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("link", { name: "japan", exact: true })).toHaveAttribute("aria-current", "true");
  });
});
