import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

/**
 * Keeping a canon, from the page: the app with accounts on, over the stand-in
 * for Supabase in tests/stack with the real migration behind it. Whether a
 * stranger may do any of this is proved in tests/rls; here it is that the
 * owner can, that it is still so after a reload, and that nothing they wrote
 * is lost when it is not.
 */

const STACK = "http://127.0.0.1:54321";
const VIDEO = "https://youtu.be/THjekE5p2aw?si=who-sent-it";
/** what the stand-in's oembed says it is called */
const CALLED = "Porter Robinson — Second Sky (Full Set)";

test.beforeAll(async () => {
  const stack = await fetch(`${STACK}/health`).then((r) => r.json() as Promise<{ database: boolean }>, () => null);
  const missing = !process.env.RLS_DATABASE_URL
    ? "keeping a canon needs a Postgres: set RLS_DATABASE_URL and have PostgREST on the path (or in POSTGREST)."
    : !stack?.database
      ? `the stand-in at ${STACK} has no database behind it: stop it, and start it again with RLS_DATABASE_URL set.`
      : null;
  // somebody without one can still run the rest. ci has one, and must not go green on tests that never ran
  if (missing && process.env.CI) throw new Error(missing);
  test.skip(missing !== null, missing ?? "");
});

type Somebody = { handle: string; cookie: { name: string; value: string } };

/** Somebody with a handle and nothing on their shelf, or not even the handle. Asked for in a node of its own: the stack is a module playwright cannot load. */
function somebody({ claimed = true } = {}): Somebody {
  const handle = `e2e_${Math.random().toString(36).slice(2, 10)}`;
  const code = `
    import { cookieFor, e2eDatabase, newPerson } from ${JSON.stringify(pathToFileURL(join(__dirname, "../stack/supabase.ts")).href)};
    console.log(JSON.stringify(cookieFor(newPerson(e2eDatabase()${claimed ? `, ${JSON.stringify(handle)}` : ""}))));`;
  const said = execFileSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8", stdio: "pipe" });
  return { handle, cookie: JSON.parse(said) };
}

const signIn = (context: BrowserContext, { cookie }: Somebody, baseURL: string | undefined) =>
  context.addCookies([{ ...cookie, url: baseURL! }]);

const form = (page: Page) => page.getByRole("dialog", { name: "add something to the shelves" });
const shelf = (page: Page, name: RegExp) => page.getByRole("region", { name });
const CHANGED = /the ones that changed me/;
/** what the page has to say about what just happened. next.js keeps an announcer with the same role */
const problem = (page: Page) => page.locator("[role=alert]:not(next-route-announcer *)");
/** a piece in the list */
const piece = (page: Page, title: string) => page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: title }) });
const titles = (page: Page, name = CHANGED) =>
  shelf(page, name).getByRole("heading", { level: 3 }).getByRole("link").allTextContents();

/** The shelf shows a change before it is saved. This is after. */
const saved = (page: Page) => expect(page.locator("#canon-view")).not.toHaveAttribute("data-saving");

async function write(page: Page, title: string, why = `because of ${title}.`, more: { length?: string } = {}) {
  await form(page).getByLabel("the link").fill(`https://example.invalid/${title.replaceAll(" ", "-")}`);
  await form(page).getByLabel("what it is called").fill(title);
  if (more.length) await form(page).getByLabel("how long").fill(more.length);
  await form(page).getByLabel("why it is here").fill(why);
}

/**
 * What is written on the page that is not all in the window, by where its
 * letters are. The page clips what runs off its edge, so it never scrolls
 * sideways whatever is wrong, and asking whether it does proves nothing.
 */
const runsOff = (page: Page) =>
  page.evaluate(() => {
    const off: string[] = [];
    const words = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let text = words.nextNode(); text; text = words.nextNode()) {
      const parent = text.parentElement;
      if (!text.textContent?.trim() || !parent?.checkVisibility({ visibilityProperty: true }) || parent.closest(".sr-only, script, style")) continue;
      range.selectNodeContents(text);
      if ([...range.getClientRects()].some((r) => r.width > 1 && (r.left < -1 || r.right > window.innerWidth + 1))) off.push(text.textContent.trim());
    }
    return off;
  });

/** Some pieces put on through the form, one after another. */
async function putOn(page: Page, ...all: string[]) {
  await page.getByRole("button", { name: "+ add a link" }).click();
  for (const [i, title] of all.entries()) {
    await write(page, title, undefined, { length: `${20 + i * 10}m` });
    await form(page).getByRole("button", { name: i < all.length - 1 ? "and add another" : "put it on the shelf" }).click();
    await saved(page);
  }
  await expect(form(page)).toHaveCount(0);
}

/** The network goes, for anything that would be saved, until the function that comes back is called. */
async function cutOff(page: Page) {
  const block = (route: import("@playwright/test").Route) =>
    route.request().method() === "POST" ? route.abort("connectionfailed") : route.fallback();
  await page.route("**/*", block);
  return () => page.unroute("**/*", block);
}

test.describe("somebody's own canon", () => {
  let me: Somebody;
  test.beforeEach(async ({ context, baseURL }) => {
    me = somebody();
    await signIn(context, me, baseURL);
  });

  test("starts empty, and a pasted link and a why are all it takes", async ({ page }) => {
    await page.goto(`/${me.handle}`);
    await expect(page.getByRole("heading", { name: "paste a link, and say why." })).toBeVisible();
    await page.getByRole("button", { name: "+ add a link" }).click();

    await form(page).getByLabel("the link").fill(VIDEO);
    await expect(form(page).getByText(`found it: ${CALLED}`)).toBeVisible();
    await expect(form(page).getByLabel("what it is called")).toHaveValue(CALLED);
    await form(page).getByLabel("why it is here").fill("somebody surviving their own art.");
    await form(page).getByRole("button", { name: "put it on the shelf" }).click();
    await expect(form(page)).toHaveCount(0);
    await expect(shelf(page, CHANGED).getByRole("link", { name: CALLED })).toBeVisible();
    await saved(page);

    await page.reload();
    await expect(shelf(page, CHANGED).getByRole("link", { name: CALLED })).toBeVisible();
    await expect(shelf(page, CHANGED).getByText("somebody surviving their own art.")).toBeVisible();
    // the sender's name was left off it
    await expect(shelf(page, CHANGED).getByRole("link", { name: "youtube" })).toHaveAttribute("href", "https://www.youtube.com/watch?v=THjekE5p2aw");
  });

  test("a link pasted anywhere on the page opens the form with it in", async ({ page }) => {
    await page.goto(`/${me.handle}`);
    await expect(page.getByRole("button", { name: "+ add a link" })).toBeVisible();
    const paste = () =>
      page.evaluate((text) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData("text", text);
        document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true }));
      }, `you have to see this ${VIDEO}`);
    // the page has to have woken up before it can hear
    await expect(async () => {
      if (!(await form(page).count())) await paste();
      await expect(form(page)).toBeVisible({ timeout: 1_000 });
    }).toPass();
    await expect(form(page).getByLabel("the link")).toHaveValue(VIDEO);
    await expect(form(page).getByLabel("what it is called")).toHaveValue(CALLED);
    await expect(form(page).getByLabel("why it is here")).toBeFocused();
  });

  test("one that is too long to keep opens it as well, with what is wrong with it", async ({ page }) => {
    await page.goto(`/${me.handle}`);
    const long = `https://example.invalid/${"a".repeat(2100)}`;
    await expect(async () => {
      if (!(await form(page).count()))
        await page.evaluate((text) => {
          const clipboardData = new DataTransfer();
          clipboardData.setData("text", text);
          document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true }));
        }, long);
      await expect(form(page)).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 20_000 });
    await expect(form(page).getByLabel("the link")).toHaveValue(long);
    await expect(form(page).getByRole("alert")).toHaveText("that address is too long to keep.");
    await expect(form(page).getByLabel("the link")).toBeFocused();
    await expect(form(page).getByLabel("the link")).toHaveAccessibleDescription("that address is too long to keep.");
    // another address in its place, and there is nothing wrong any more
    await form(page).getByLabel("the link").fill("https://example.invalid/shorter");
    await expect(form(page).getByRole("alert")).toHaveCount(0);
  });

  test("what is found never goes over what somebody has typed, and what is wrong is said beside it", async ({ page }) => {
    await page.goto(`/${me.handle}`);
    await page.getByRole("button", { name: "+ add a link" }).click();
    await form(page).getByLabel("what it is called").fill("second sky");
    await form(page).getByLabel("the link").fill(VIDEO);
    await expect(form(page).getByText(`found it: ${CALLED}`)).toBeVisible();
    await expect(form(page).getByLabel("what it is called")).toHaveValue("second sky");

    await form(page).getByRole("button", { name: "put it on the shelf" }).click();
    await expect(form(page).getByRole("alert")).toHaveText("say why it is here. that is the point of a canon.");
    await expect(form(page).getByLabel("why it is here")).toBeFocused();
    await expect(form(page).getByLabel("the link")).toHaveValue(VIDEO);
  });

  test("closing the form is not throwing it away", async ({ page }) => {
    await page.goto(`/${me.handle}`);
    await page.getByRole("button", { name: "+ add a link" }).click();
    await write(page, "half said", "a line that took all evening.");
    await page.keyboard.press("Escape");
    await expect(form(page)).toHaveCount(0);

    await page.getByRole("button", { name: "+ add a link" }).click();
    await expect(form(page).getByLabel("what it is called")).toHaveValue("half said");
    await expect(form(page).getByLabel("why it is here")).toHaveValue("a line that took all evening.");
    await form(page).getByRole("button", { name: "put it on the shelf" }).click();
    await saved(page);
    // and once it is somewhere else, the form is blank again
    await page.getByRole("button", { name: "+ add a link" }).click();
    await expect(form(page).getByLabel("why it is here")).toHaveValue("");
    await page.keyboard.press("Escape");

    // the same goes for changing one
    const change = page.getByRole("button", { name: "change it: half said" });
    const editor = page.getByRole("form", { name: "change half said" });
    await change.click();
    await editor.getByLabel("why it is here").fill("a better line.");
    await page.keyboard.press("Escape");
    await expect(editor).toHaveCount(0);
    await change.click();
    await expect(editor.getByLabel("why it is here")).toHaveValue("a better line.");
    await editor.getByRole("button", { name: "put it back as it was" }).click();
    await expect(editor.getByLabel("why it is here")).toHaveValue("a line that took all evening.");
  });

  test("a length is read whole or asked about, and one the catalogue will not take is not dropped in silence", async ({ page, context, baseURL }) => {
    const shared = `somebody timed this ${me.handle}`;
    await page.goto(`/${me.handle}`);
    await page.getByRole("button", { name: "+ add a link" }).click();
    await write(page, shared, undefined, { length: "9999h" });
    await form(page).getByRole("button", { name: "put it on the shelf" }).click();
    await expect(form(page).getByRole("alert")).toHaveText("500 hours is the most anything here can take.");
    await form(page).getByLabel("how long").fill("1h30");
    await form(page).getByRole("button", { name: "put it on the shelf" }).click();
    await saved(page);
    await expect(shelf(page, CHANGED).getByText("1h 30m").first()).toBeVisible();

    const other = somebody();
    await context.clearCookies();
    await signIn(context, other, baseURL);
    await page.goto(`/${other.handle}`);
    await page.getByRole("button", { name: "+ add a link" }).click();
    await write(page, shared, undefined, { length: "2h" });
    await form(page).getByRole("button", { name: "put it on the shelf" }).click();
    await expect(page.getByText("1h 30m long and not 2h. that cannot be changed yet.")).toBeVisible();
  });

  test("a why can be said better, and a piece moved to another shelf", async ({ page }) => {
    await page.goto(`/${me.handle}`);
    await putOn(page, "the first", "the second");
    await page.goto(`/${me.handle}?view=list`);

    await piece(page, "the first").getByRole("button", { name: "change it: the first" }).click();
    const editor = page.getByRole("form", { name: "change the first" });
    await expect(editor.getByLabel("why it is here")).toHaveValue("because of the first.");
    await editor.getByLabel("why it is here").fill("it was the first, that is why.");
    await editor.getByRole("radio", { name: "great" }).check();
    await expect(editor.getByText("it goes on the good shelf.")).toBeVisible();
    await editor.getByRole("button", { name: "save it" }).click();
    await expect(shelf(page, /the good shelf/).getByText("it was the first, that is why.")).toBeVisible();
    await saved(page);

    await page.reload();
    await expect(shelf(page, /the good shelf/).getByText("it was the first, that is why.")).toBeVisible();
    expect(await titles(page)).toEqual(["the second"]);
  });

  test("a piece they keep going back to is still one when its why is said better", async ({ page }) => {
    await page.goto(`/${me.handle}`);
    await page.getByRole("button", { name: "+ add a link" }).click();
    await write(page, "worn out");
    const marked = { name: /i keep going back to it/ };
    await form(page).getByRole("checkbox", marked).check();
    await form(page).getByRole("button", { name: "put it on the shelf" }).click();
    await saved(page);

    const change = page.getByRole("button", { name: "change it: worn out" });
    const editor = page.getByRole("form", { name: "change worn out" });
    await page.goto(`/${me.handle}?view=list`);
    await change.click();
    await expect(editor.getByRole("checkbox", marked)).toBeChecked();
    await editor.getByLabel("why it is here").fill("i know it by heart.");
    await editor.getByRole("button", { name: "save it" }).click();
    await saved(page);

    await page.reload();
    await expect(shelf(page, CHANGED).getByText("i know it by heart.")).toBeVisible();
    await change.click();
    await expect(editor.getByRole("checkbox", marked)).toBeChecked();
  });

  test("two tabs open: only what was changed is saved, and nothing disappears without a word", async ({ page, context }) => {
    await page.goto(`/${me.handle}`);
    await putOn(page, "one", "two", "three");
    const other = await context.newPage();
    for (const tab of [page, other]) await tab.goto(`/${me.handle}?view=list`);
    const open = async (tab: Page, title: string) => {
      await piece(tab, title).getByRole("button", { name: `change it: ${title}` }).click();
      return tab.getByRole("form", { name: `change ${title}` });
    };

    // moved to another shelf here. there, where it has not moved, only the words are changed
    let editor = await open(page, "one");
    await editor.getByRole("radio", { name: "great" }).check();
    await editor.getByRole("button", { name: "save it" }).click();
    await saved(page);
    editor = await open(other, "one");
    await editor.getByLabel("why it is here").fill("said better.");
    await editor.getByRole("button", { name: "save it" }).click();
    await expect(shelf(other, /the good shelf/).getByText("said better.")).toBeVisible();
    await saved(other);

    // and the same words changed in both: the second is told, and can still have its way
    editor = await open(page, "one");
    await editor.getByLabel("why it is here").fill("said best of all.");
    await editor.getByRole("button", { name: "save it" }).click();
    await expect(editor.getByRole("alert")).toContainText("it says “said better.” there");
    await expect(editor.getByLabel("why it is here")).toHaveValue("said best of all.");
    await editor.getByRole("button", { name: "save it" }).click();
    await expect(shelf(page, /the good shelf/).getByText("said best of all.")).toBeVisible();
    await saved(page);

    // taken off here, and moved there
    await piece(page, "two").getByRole("button", { name: "take it off: two" }).click();
    await saved(page);
    await piece(other, "two").getByRole("button", { name: "later: two" }).click();
    await expect(problem(other)).toContainText("that piece is not on your shelf any more.");
    await expect.poll(() => titles(other)).toEqual(["three"]);
  });

  test("a word too long for the page is broken, and not cut off by the edge of it", async ({ page }) => {
    const long = "https://example.invalid/a-very-long-address/that-somebody-pasted-into-the-why/instead_of_saying_anything_at_all";
    await page.goto(`/${me.handle}`);
    await page.getByRole("button", { name: "+ add a link" }).click();
    await write(page, "short", long, { length: "20m" });
    await form(page).getByRole("button", { name: "put it on the shelf" }).click();
    await saved(page);
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      for (const view of ["wall", "list"]) {
        await page.goto(`/${me.handle}?view=${view}`);
        await expect(page.getByText(long)).toBeVisible();
        expect(await runsOff(page), `${view}, ${width} wide`).toEqual([]);
      }
    }
  });

  test("the order is theirs: by the buttons, by hand, and still so tomorrow", async ({ page }) => {
    await page.goto(`/${me.handle}`);
    await putOn(page, "one", "two", "three");
    await page.goto(`/${me.handle}?view=list`);
    await expect.poll(() => titles(page)).toEqual(["one", "two", "three"]);

    const later = piece(page, "one").getByRole("button", { name: "later: one" });
    await later.click();
    await expect.poll(() => titles(page)).toEqual(["two", "one", "three"]);
    await expect(later).toBeFocused();
    await saved(page);

    // carried by the grip, up past the other two. once they are all standing still: a piece on its way to its
    // place is not where it was measured by the time it is reached for, and the hand closed on nothing
    await page.waitForFunction(() => !document.querySelector("#canon-view")?.getAnimations({ subtree: true }).length);
    const from = (await piece(page, "three").locator("[data-grip]").boundingBox())!;
    const top = (await piece(page, "two").boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 10, from.y - 40, { steps: 4 });
    await page.mouse.move(from.x + 10, top.y - 20, { steps: 8 });
    await page.mouse.up();
    await expect.poll(() => titles(page)).toEqual(["three", "two", "one"]);
    await saved(page);

    await page.reload();
    await expect.poll(() => titles(page)).toEqual(["three", "two", "one"]);
  });

  test("taken off, and put back where it was", async ({ page }) => {
    await page.goto(`/${me.handle}`);
    await putOn(page, "one", "two", "three");
    await page.goto(`/${me.handle}?view=list`);

    await piece(page, "two").getByRole("button", { name: "take it off: two" }).click();
    await expect(page.getByText("“two” is off the shelf.")).toBeVisible();
    await expect.poll(() => titles(page)).toEqual(["one", "three"]);
    await saved(page);
    await page.getByRole("button", { name: "put it back" }).click();
    await expect.poll(() => titles(page)).toEqual(["one", "two", "three"]);
    // it can be changed again once it is really there
    await expect(piece(page, "two").getByRole("button", { name: "take it off: two" })).not.toHaveAttribute("aria-disabled");
    await page.reload();
    await expect.poll(() => titles(page)).toEqual(["one", "two", "three"]);
    await expect(piece(page, "two").getByText("because of two.")).toBeVisible();

    // and this time it stays off
    await piece(page, "two").getByRole("button", { name: "take it off: two" }).click();
    await saved(page);
    await page.reload();
    await expect.poll(() => titles(page)).toEqual(["one", "three"]);
  });

  test("closed, a stranger is told so and nothing more; open, they can read it and touch none of it", async ({ page, browser, baseURL }) => {
    await page.goto(`/${me.handle}`);
    await putOn(page, "a private thing");
    await expect(page.getByText("only people you invite can see this")).toBeVisible();
    // the shelf is closed. the catalogue behind it is not, and they are told before they put something in it
    await expect(page.getByText("its titles and links go in a catalogue every canon shares, so put nothing secret in those.")).toBeVisible();

    const elsewhere = await browser.newContext({ baseURL: baseURL! });
    const passer = await elsewhere.newPage();
    // signed in or not makes no difference
    await signIn(elsewhere, somebody(), baseURL);
    const look = async () => {
      await passer.goto(`/${me.handle}`);
      return passer.locator("main");
    };
    let seen = await look();
    await expect(seen).toContainText("this shelf is closed.");
    await expect(seen).not.toContainText("a private thing");
    await expect(seen).not.toContainText("one piece");
    // there is nothing here to add to
    await expect(shelf(passer, /on this device/)).toHaveCount(0);

    await page.getByRole("button", { name: "open it to anyone with the link" }).click();
    await expect(page.getByText("anyone with the link can see this.")).toBeVisible();
    await saved(page);
    seen = await look();
    await expect(shelf(passer, CHANGED).getByRole("link", { name: "a private thing" })).toBeVisible();
    for (const tool of [/change it/, /take it off/, /^later/, /^earlier/, /close it/, /open it/])
      await expect(passer.getByRole("button", { name: tool })).toHaveCount(0);
    // what they add is theirs, and stays with them
    await expect(shelf(passer, /on this device/).getByRole("button", { name: "+ add a link" })).toBeVisible();

    await page.getByRole("button", { name: "close it" }).click();
    await saved(page);
    await expect(await look()).toContainText("this shelf is closed.");
    await elsewhere.close();
  });

  test("what was kept on this device moves in, and is not left behind as well", async ({ page, context }) => {
    // signed out in another tab, and carrying on in this one
    const session = await context.cookies();
    await page.goto(`/${me.handle}`);
    await context.clearCookies();
    const device = shelf(page, /on this device/);
    for (const [i, title] of ["an old favourite", "another one"].entries()) {
      await page.getByRole("button", { name: "+ add a link" }).click();
      await write(page, title);
      await form(page).getByRole("button", { name: "put it on the shelf" }).click();
      await expect(device.getByText("draft", { exact: true })).toHaveCount(i + 1);
    }

    // it cannot be moved in yet either. they are told so, and it is still their page
    await device.getByRole("button", { name: "move them in" }).click();
    await expect(problem(page)).toContainText("they are still on this device. you have been signed out.");
    await expect(problem(page).getByRole("link", { name: /sign in/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "open it to anyone with the link" })).toBeVisible();

    await context.addCookies(session);
    await page.reload();
    await device.getByRole("button", { name: "move them in" }).click();
    await saved(page);
    await expect(device).toHaveCount(0);
    await page.goto(`/${me.handle}?view=list`);
    await expect.poll(() => titles(page)).toEqual(["an old favourite", "another one"]);
    await expect(device).toHaveCount(0);
  });

  test("one that cannot be moved in is left where it is, and does not hold up the ones behind it", async ({ page }) => {
    const draft = (title: string, url: string) => ({
      work: { id: `draft-${title}`, kind: "other", title, url, runtime: "—" },
      why: `because of ${title}.`,
      weight: 3,
      highlighted: false,
    });
    const drafts = [
      draft("the first", "https://example.invalid/the-first"),
      // longer than an address can be kept, which it was not yet when it was typed
      draft("the long one", `https://example.invalid/${"长".repeat(400)}`),
      // and one that everything here lets through and the database does not
      draft("the odd \u0000 one", "https://example.invalid/the-odd-one"),
      draft("the last", "https://example.invalid/the-last"),
    ];
    await page.goto(`/${me.handle}`);
    await page.evaluate(([key, kept]) => window.localStorage.setItem(key!, kept!), [`canon:drafts:${me.handle}`, JSON.stringify(drafts)]);
    await page.reload();
    const device = shelf(page, /on this device/);
    await device.getByRole("button", { name: "move them in" }).click();
    await expect(device.getByText("that address is too long to keep.")).toBeVisible();
    await expect(device.getByText("this one would not go on the shelf.")).toBeVisible();
    await saved(page);

    await page.goto(`/${me.handle}?view=list`);
    await expect.poll(() => titles(page)).toEqual(["the first", "the last"]);
    await expect(device.getByText("draft", { exact: true })).toHaveCount(2);
  });

  test("when it will not save, the shelf goes back to what is true and nothing written is lost", async ({ page }) => {
    await page.goto(`/${me.handle}`);
    await putOn(page, "one", "two");
    await page.goto(`/${me.handle}?view=list`);
    await expect.poll(() => titles(page)).toEqual(["one", "two"]);
    const back = await cutOff(page);

    // moved: it is back where it was
    await piece(page, "one").getByRole("button", { name: "later: one" }).click();
    await expect(problem(page)).toContainText("“one” is back where it was. that did not save.");
    await expect.poll(() => titles(page)).toEqual(["one", "two"]);

    // taken off: it is still on
    await piece(page, "one").getByRole("button", { name: "take it off: one" }).click();
    await expect(problem(page)).toContainText("“one” is still on the shelf.");
    await expect.poll(() => titles(page)).toEqual(["one", "two"]);

    // who can see it: still nobody
    await page.getByRole("button", { name: "open it to anyone with the link" }).click();
    await expect(problem(page)).toContainText("it is still closed.");
    await expect(page.getByText("only people you invite can see this")).toBeVisible();

    // a why: the old one is on the shelf, and the new one is still in the box
    await piece(page, "two").getByRole("button", { name: "change it: two" }).click();
    const editor = page.getByRole("form", { name: "change two" });
    await editor.getByLabel("why it is here").fill("a line that took all evening.");
    await editor.getByRole("button", { name: "save it" }).click();
    await expect(editor.getByRole("alert")).toContainText("that did not save.");
    await expect(editor.getByLabel("why it is here")).toHaveValue("a line that took all evening.");

    // a new piece: kept on this device instead
    await page.getByRole("button", { name: "+ add a link" }).click();
    await write(page, "three");
    await form(page).getByRole("button", { name: "put it on the shelf" }).click();
    await expect(problem(page).filter({ hasText: "“three” did not save." })).toContainText("it is on this device until it can.");
    await expect.poll(() => titles(page)).toEqual(["one", "two"]);

    // and once there is a network again, both of them save
    await back();
    await editor.getByRole("button", { name: "save it" }).click();
    await saved(page);
    await page.getByRole("button", { name: "move it in" }).click();
    await saved(page);
    await page.reload();
    await expect.poll(() => titles(page)).toEqual(["one", "two", "three"]);
    await expect(page.getByText("a line that took all evening.")).toBeVisible();
  });

  test("somebody who has been signed out is told so, and keeps what they wrote", async ({ page, context }) => {
    await page.goto(`/${me.handle}`);
    await context.clearCookies();
    await page.getByRole("button", { name: "+ add a link" }).click();
    await write(page, "just in time");
    await form(page).getByRole("button", { name: "put it on the shelf" }).click();
    await expect(problem(page)).toContainText("you have been signed out.");
    await expect(problem(page).getByRole("link", { name: /sign in/ })).toHaveAttribute("href", `/signin?next=/${me.handle}`);
    await page.reload();
    await expect(shelf(page, /on this device/).getByRole("link", { name: "just in time" })).toBeVisible();
  });
});

test.describe("an address of this site", () => {
  test("does not ask who is looking when all there is at it is the room's furniture", async ({ request }) => {
    const me = somebody();
    // an hour old, so whatever asks who this is has to ask for a new one, and here nobody answers
    const session = JSON.parse(Buffer.from(me.cookie.value.replace(/^base64-/, ""), "base64url").toString()) as object;
    const old = Buffer.from(JSON.stringify({ ...session, expires_at: 1, expires_in: 0 })).toString("base64url");
    for (const file of ["/room/light/den.bin", "/room/models/sofa.glb", "/room/surfaces/boards.webp"]) {
      const got = await request.head(file, { headers: { cookie: `${me.cookie.name}=base64-${old}` }, timeout: 10_000 });
      expect(got.status(), file).toBe(200);
      expect(got.headers()["set-cookie"], file).toBeUndefined();
    }
  });

  test("is not somebody's who took it by asking the database instead of the form", async ({ page, request }) => {
    const me = somebody();
    const session = JSON.parse(Buffer.from(me.cookie.value.replace(/^base64-/, ""), "base64url").toString()) as { access_token: string };
    const rename = (from: string, handle: string) =>
      request.patch(`${STACK}/rest/v1/profiles?handle=eq.${from}`, {
        headers: { authorization: `Bearer ${session.access_token}` },
        data: { handle, display_name: `canon ${handle}` },
      });
    // it gives it to them until it has a rule of its own, or says it is somebody's already. neither makes it a page
    expect([204, 400, 409]).toContain((await rename(me.handle, "support")).status());
    try {
      const seen = await page.goto("/support");
      expect(seen?.status()).toBe(404);
      await expect(page.locator("main")).not.toContainText("canon support");
    } finally {
      await rename("support", me.handle);
    }
  });

  test("is given as a path, to somebody claiming one and to somebody who has", async ({ page, context, baseURL }) => {
    const me = somebody();
    await signIn(context, me, baseURL);
    await page.goto("/account");
    await expect(page.locator("main")).toContainText(`your canon is at /${me.handle}`);
    expect(await page.content()).not.toContain("canon.so");
    // and going in by the door again does not lead anywhere else
    const door = await page.request.get("/signin?next=/.//evil.example/login", { maxRedirects: 0 });
    expect(door.headers().location).toBe("/account");

    await context.clearCookies();
    await signIn(context, somebody({ claimed: false }), baseURL);
    await page.goto("/welcome");
    await expect(page.getByLabel("your handle")).toBeVisible();
    expect(await page.content()).not.toContain("canon.so");
  });
});
