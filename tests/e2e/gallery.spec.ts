import { expect, test } from "@playwright/test";

test.describe("the wall", () => {
  test("is the default view, and shows artwork from youtube's own cdn", async ({ page }) => {
    await page.goto("/tumelo");
    const art = page.locator("main img").first();
    await expect(art).toBeVisible();
    // next/image rewrites the src, but the upstream url is the one that matters
    const src = await art.getAttribute("src");
    expect(decodeURIComponent(src ?? "")).toContain("i.ytimg.com");
  });

  test("keeps the why visible rather than hiding it behind a hover", async ({ page }) => {
    await page.goto("/tumelo");
    await expect(page.getByText("proof that world-changing things start scrappy and small.")).toBeVisible();
  });

  test("switches between the wall and the list, and keeps the region", async ({ page }) => {
    await page.goto("/tumelo?region=us");
    await page.getByRole("link", { name: "the list", exact: true }).click();
    await expect(page).toHaveURL(/view=list/);
    await expect(page).toHaveURL(/region=us/);
    await expect(page.locator("main img")).toHaveCount(0);

    await page.getByRole("link", { name: "the wall", exact: true }).click();
    await expect(page).toHaveURL(/region=us/);
    await expect(page.locator("main img").first()).toBeVisible();
  });

  test("names a link with no artwork instead of showing an empty box", async ({ page }) => {
    await page.goto("/tumelo");
    // the wikipedia entries have no embeddable video, so they get a spine
    await expect(page.getByText("jiro dreams of sushi").first()).toBeVisible();
  });

  test("reads the list shelf by shelf, the way the room keeps it", async ({ page }) => {
    await page.goto("/tumelo?view=list");
    const changed = page.getByRole("region", { name: /the ones that changed me/ });
    await expect(changed).toBeVisible();
    // the red tier's pieces live under the red tier's heading, and nowhere else
    await expect(changed.getByText("making of gta 1, 1996")).toBeVisible();
    await expect(page.getByRole("region", { name: /the good shelf/ })).toBeVisible();
  });

  test("opens on the shelf, and the way into the room is never far", async ({ page }) => {
    const top = async (what: import("@playwright/test").Locator) => (await what.boundingBox())!.y;
    const red = page.getByRole("region", { name: /the ones that changed me/ });
    const door = page.getByRole("button", { name: "step into the room" });
    // on a phone it is a line beside the counts, then the red shelf, and then the doors
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/tumelo");
    const now = page.getByRole("link", { name: "walk into the room" });
    await expect(now).toBeVisible();
    expect(await top(now)).toBeLessThan(await top(red));
    expect(await top(red.getByRole("list"))).toBeLessThan(560);
    expect(await top(door)).toBeGreaterThan(await top(red));
    // on a desk the doors are over the shelf, and the shelf is whole
    await page.setViewportSize({ width: 1440, height: 900 });
    expect(await top(door)).toBeLessThan(await top(red));
    const stood = (await red.locator("li > a").nth(6).boundingBox())!;
    expect(stood.y + stood.height).toBeLessThan(860);
  });

  test("a piece pointed at comes up, and the ruler lights its length and says it", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/tumelo");
    const red = page.getByRole("region", { name: /the ones that changed me/ });
    const piece = red.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "the kingdom of dreams and madness" }) });
    const slot = piece.locator("> a");
    // the book, and the length of the ruler that is its
    const [book, lit] = [slot.locator("> span").first(), slot.locator("> span").last()];
    await page.mouse.move(2, 300);
    await expect(lit).toBeHidden();
    const at = await book.boundingBox();

    await slot.hover();
    await expect(lit).toBeVisible();
    await expect(lit).toHaveAttribute("data-t", "2h");
    const [mark, place] = [(await lit.boundingBox())!, (await slot.boundingBox())!];
    expect(mark.x).toBeCloseTo(place.x, 0);
    expect(mark.width).toBeCloseTo(place.width, 0);
    expect(mark.height).toBeGreaterThan(20);
    await expect.poll(async () => at!.y - (await book.boundingBox())!.y).toBeGreaterThan(8);

    // and it is still up with the pointer on the very foot of its place, where the book no longer is
    await page.mouse.move(place.x + place.width / 2, place.y + place.height - 1);
    for (let i = 0; i < 5; i++) {
      await page.waitForTimeout(80);
      expect(at!.y - (await book.boundingBox())!.y).toBeGreaterThan(8);
    }
    await page.mouse.move(2, 300);
    await expect(lit).toBeHidden();
  });

  test("the keyboard does the same as the pointer, with a line round the piece, and the arrows walk along the shelf", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/tumelo");
    const red = page.getByRole("region", { name: /the ones that changed me/ });
    const all = red.getByRole("listitem");
    const link = (n: number) => all.nth(n).getByRole("heading").getByRole("link");
    // past the countries is the way into the room, out of sight until it is come to, and then the first thing on the shelf
    const now = page.getByRole("link", { name: "walk into the room" });
    const seen = () => now.evaluate((el) => getComputedStyle(el.parentElement!).clipPath === "none");
    expect(await seen()).toBe(false);
    await page.getByRole("link", { name: "united states", exact: true }).focus();
    await page.keyboard.press("Tab");
    await expect(now).toBeFocused();
    expect(await seen()).toBe(true);
    await page.keyboard.press("Tab");
    for (const [n, long] of [[0, "6m"], [1, "30m"], [2, "1h 47m"]] as const) {
      await expect(link(n)).toBeFocused();
      const slot = all.nth(n).locator("> a");
      await expect(slot.locator("> span").last()).toBeVisible();
      await expect(slot.locator("> span").last()).toHaveAttribute("data-t", long);
      expect(await slot.locator("> span").first().evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
      await page.keyboard.press("ArrowRight");
    }
    // the one that is asked for is the one in its sleeve
    await expect(all.nth(3)).toHaveAttribute("data-out", "");
    await expect(page).toHaveURL(/#.+/);
  });

  test("says on the wall where each piece is to be watched, and changing the country changes it", async ({ page }) => {
    await page.goto("/tumelo?region=nz");
    const red = page.getByRole("region", { name: /the ones that changed me/ });
    const good = page.getByRole("region", { name: /the good shelf/ });
    // every one of them, in its sleeve or not
    for (const shelf of [red, good]) {
      const pieces = shelf.getByRole("listitem").filter({ has: page.getByRole("heading") });
      expect(await pieces.count()).toBeGreaterThan(5);
      await expect(pieces.filter({ hasText: /watch it on|rent it|buy it/ })).toHaveCount(await pieces.count());
    }
    const dreams = red.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "the kingdom of dreams and madness" }) });
    await expect(dreams).toContainText("rent it, in new zealand");
    await page.getByRole("link", { name: "united states", exact: true }).click();
    await expect(dreams).toContainText("watch it on hbo max");
    await expect(dreams).toContainText("in the united states");
  });

  test("prints every title whole, at any width", async ({ page }) => {
    for (const path of ["/tumelo", "/tumelo?view=list", "/"]) {
      await page.goto(path);
      const printed = await page.locator("main [data-t]").evaluateAll((all) => all.map((el) => el.getAttribute("data-t") ?? ""));
      expect(printed.length, path).toBeGreaterThan(20);
      // three dots of his own, in a why, are not ours to take out
      expect(printed.filter((words) => /…$|\.\.\.$/.test(words)), path).toEqual([]);
      for (const width of [360, 768, 1024, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        const cut = await page.locator("main [data-t]").evaluateAll((all) => all.flatMap((el) => (getComputedStyle(el).textOverflow === "ellipsis" ? [el.getAttribute("data-t")] : [])));
        expect(cut, `${path} at ${width}`).toEqual([]);
      }
    }
  });

  test("an hour is as long at the top of the ruler beside a pile as it is at the foot of it", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/tumelo");
    const red = page.getByRole("region", { name: /the ones that changed me/ });
    // where the hours are, less what each title that is written on the wall takes out of the ruler
    const hours = await red.locator("li > a").evaluateAll((slots) => {
      let titles = 0;
      return slots.flatMap((slot) => {
        const box = slot.getBoundingClientRect();
        const deep = parseFloat(getComputedStyle(slot, "::after").height);
        titles += box.height - deep;
        return [...slot.children].flatMap((el) => {
          const { display, borderTopWidth } = getComputedStyle(el);
          return display !== "none" && parseFloat(borderTopWidth) ? [el.getBoundingClientRect().top - titles] : [];
        });
      });
    });
    expect(hours).toHaveLength(13);
    const apart = hours.slice(1).map((y, i) => y - hours[i]!);
    for (const gap of apart) expect(Math.abs(gap - apart[0]!)).toBeLessThan(1);
  });
});

test.describe("with no javascript", () => {
  test.use({ javaScriptEnabled: false });

  test("a piece still comes off the shelf when it is asked for, and the last one goes back", async ({ page }) => {
    await page.goto("/tumelo");
    const red = page.getByRole("region", { name: /the ones that changed me/ });
    const sleeve = (title: string) =>
      red.getByRole("listitem").filter({ has: page.getByRole("heading", { name: title }) }).locator('[data-part="art"]');
    await expect(sleeve("making of gta 1, 1996")).toBeVisible();
    await red.getByRole("link", { name: "minecraft: the story of mojang" }).click();
    await expect(sleeve("minecraft: the story of mojang")).toBeVisible();
    await expect(sleeve("making of gta 1, 1996")).toBeHidden();
  });
});
