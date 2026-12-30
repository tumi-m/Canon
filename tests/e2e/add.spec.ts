import { expect, test, type Page } from "@playwright/test";

const fill = async (page: Page, title: string) => {
  const form = page.getByRole("dialog", { name: "add something to the shelves" });
  await form.getByLabel("paste a link,").fill("https://www.youtube.com/watch?v=THjekE5p2aw");
  await form.getByLabel("what it is called").fill(title);
  // "w", "a", "s" and "d" are walking keys in the room: typing them must stay typing
  await form.getByLabel("and say why.").fill("was swept away, and stayed there all week.");
  return form;
};

test.describe("adding to a canon", () => {
  test("adds a link from the page, as a draft that stays on this device", async ({ page }) => {
    await page.goto("/tumelo");
    await page.getByRole("button", { name: "+ add a link" }).click();
    const form = await fill(page, "a new favourite");
    await expect(form.getByText("found it: Porter Robinson — Second Sky (Full Set)")).toBeVisible();
    await form.getByRole("button", { name: "put it on the shelf" }).click();
    await expect(form).toHaveCount(0);

    const drafts = page.getByRole("region", { name: /on this device/ });
    await expect(drafts.getByRole("link", { name: "a new favourite" })).toBeVisible();
    await expect(drafts.getByText("draft", { exact: true })).toBeVisible();

    // it is still there after a reload — and only in this browser
    await page.reload();
    await expect(drafts.getByRole("link", { name: "a new favourite" })).toBeVisible();

    await drafts.getByRole("button", { name: "remove a new favourite" }).click();
    await expect(drafts.getByRole("link", { name: "a new favourite" })).toHaveCount(0);
  });

  test("keeps what is typed in this browser, a link as well as a why", async ({ page }) => {
    const sent: string[] = [];
    page.on("request", (r) => void (r.method() === "POST" && sent.push(r.postData() ?? "")));
    await page.goto("/tumelo");
    await expect(page.getByRole("region", { name: /on this device/ })).toContainText("only this browser keeps it.");
    await page.getByRole("button", { name: "+ add a link" }).click();
    const link = page.getByRole("dialog", { name: "add something to the shelves" }).getByLabel("paste a link,");
    await link.fill("https://docs.example.com/private/token-abc123");
    await link.blur();
    // a video can be asked about whoever is asking, and by the time it has been, the other one would have
    await link.fill("https://www.youtube.com/watch?v=THjekE5p2aw");
    await expect.poll(() => sent.join()).toContain("THjekE5p2aw");
    expect(sent.join()).not.toContain("token-abc123");
  });

  test("never leaves the keyboard nowhere, with the first draft or the last", async ({ page }) => {
    await page.goto("/tumelo?view=list");
    const adds = page.getByRole("button", { name: "+ add a link" });
    const titles = ["d1", "d2", "d3"];
    for (const title of titles) {
      await adds.click();
      await (await fill(page, title)).getByRole("button", { name: "put it on the shelf" }).click();
      await expect(page.getByRole("button", { name: `remove ${title}` })).toBeVisible();
      await expect(adds).toBeFocused();
    }
    const remove = (title: string) => page.getByRole("button", { name: `remove ${title}` });
    await remove("d1").press("Enter");
    await expect(remove("d2")).toBeFocused();
    await remove("d3").press("Enter");
    await expect(remove("d2")).toBeFocused();
    await remove("d2").press("Enter");
    await expect(adds).toBeFocused();
  });

  test("says nothing for somebody about what a piece did to them", async ({ page }) => {
    await page.goto("/tumelo");
    await page.getByRole("button", { name: "+ add a link" }).click();
    const form = await fill(page, "only solid");
    const papers = form.getByRole("radio");
    await expect(papers).toHaveCount(3);
    for (const paper of await papers.all()) await expect(paper).not.toBeChecked();
    await expect(form.getByText("if you do not say, it is solid.")).toBeVisible();
    // the band is plain card until one is chosen, and red only for the one that is
    const band = form.getByLabel("and say why.").locator("xpath=ancestor::*[contains(@class, 'strip')][1]");
    const colour = () => band.locator("> span").first().evaluate((el) => getComputedStyle(el).backgroundImage);
    const red = await page.evaluate(() => {
      const probe = document.body.appendChild(document.createElement("i"));
      probe.style.color = "var(--red)";
      const said = getComputedStyle(probe).color;
      probe.remove();
      return said;
    });
    expect(await colour()).not.toContain(red);
    await form.getByRole("radio", { name: "changed me" }).check();
    expect(await colour()).toContain(red);
    await form.getByRole("radio", { name: "great" }).check();
    expect(await colour()).not.toContain(red);

    await form.getByRole("button", { name: "never mind" }).click();
    await page.reload();
    await page.getByRole("button", { name: "+ add a link" }).click();
    await (await fill(page, "only solid")).getByRole("button", { name: "put it on the shelf" }).click();
    const kept = await page.evaluate(() => JSON.parse(localStorage.getItem("canon:drafts:tumelo") ?? "[]"));
    expect(kept).toMatchObject([{ weight: 1, highlighted: false }]);
  });

  test("refuses a link that is not a web link, and says why", async ({ page }) => {
    await page.goto("/tumelo");
    await page.getByRole("button", { name: "+ add a link" }).click();
    const form = page.getByRole("dialog", { name: "add something to the shelves" });
    await form.getByLabel("paste a link,").fill("javascript:alert(1)");
    await form.getByRole("button", { name: "put it on the shelf" }).click();
    await expect(form.getByRole("alert").first()).toBeVisible();
    await expect(form.getByLabel("paste a link,")).toHaveAttribute("aria-invalid", "true");
    await page.keyboard.press("Escape");
    await expect(form).toHaveCount(0);
  });

  test("adds from the noticeboard in the room, and it stays in the room", async ({ page }) => {
    await page.goto("/tumelo");
    await page.getByRole("button", { name: "step into the room" }).click();
    await expect(page.locator("[data-canon-room] [role=status]")).toHaveCount(0, { timeout: 120_000 });

    // with the mouse on the list, as it would be, and not left over the room pointing at something else
    await page.getByLabel("walk to").hover();
    await page.getByLabel("walk to").selectOption("the noticeboard");
    await expect(page.locator("[class*=aimLabel]")).toContainText("the noticeboard", { timeout: 20_000 });
    await page.keyboard.press("e");

    const form = await fill(page, "pinned from the room");
    // in the room it is in your arms next, and walking out with it puts it on its shelf
    await form.getByRole("button", { name: "put it in the room" }).click();
    await expect(form).toHaveCount(0);
    // still in the room, not thrown out to the page
    await expect(page.getByRole("button", { name: "let yourself out" })).toBeVisible();

    await page.getByRole("button", { name: "let yourself out" }).click();
    await expect(
      page.getByRole("region", { name: /on this device/ }).getByRole("link", { name: "pinned from the room" }),
    ).toBeVisible();
  });
});
