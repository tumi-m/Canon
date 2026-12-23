import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

/**
 * Keeping a canon, from the page: the app with accounts on, over the stand-in
 * for Supabase in tests/stack with the real migrations behind it. Whether a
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
/** where a piece goes if nobody says which paper it is in */
const UNSAID = /odds and ends/;
/** what the page has to say about what just happened. next.js keeps an announcer with the same role */
const problem = (page: Page) => page.locator("[role=alert]:not(next-route-announcer *)");
/** a piece in the list */
const piece = (page: Page, title: string) => page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: title }) });
const titles = (page: Page, name = CHANGED) =>
  shelf(page, name).getByRole("heading", { level: 3 }).getByRole("link").allTextContents();

/** The shelf shows a change before it is saved. This is after. */
const saved = (page: Page) => expect(page.locator("#canon-view")).not.toHaveAttribute("data-saving");

async function write(page: Page, title: string, why = `because of ${title}.`, more: { length?: string } = {}) {
  await form(page).getByLabel("paste a link,").fill(`https://example.invalid/${title.replaceAll(" ", "-")}`);
  await form(page).getByLabel("what it is called").fill(title);
  if (more.length) await form(page).getByLabel("how long").fill(more.length);
  await form(page).getByLabel("and say why.").fill(why);
  await changedMe(page);
}

/** Most of what is put on here goes on the first shelf, and nothing does that unless somebody says so. */
const changedMe = (page: Page) => form(page).getByRole("radio", { name: "changed me" }).check();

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

/** Somebody's own page, once it can be pressed: it is there to be seen a moment before that. */
async function visit(page: Page, path: string) {
  await page.goto(path);
  await page.waitForFunction(() => Object.keys(document.querySelector("#canon-view button") ?? {}).some((key) => key.startsWith("__react")));
}

/** Anything that would be saved waits, until the function that comes back says what becomes of it. */
async function holdBack(page: Page) {
  let settle: (how: "save it" | "lose it") => void = () => {};
  const how = new Promise<"save it" | "lose it">((resolve) => (settle = resolve));
  await page.route("**/*", async (route) => {
    if (route.request().method() === "POST" && (await how) === "lose it") return route.abort("connectionfailed");
    return route.fallback();
  });
  return settle;
}

/** The same, with something different to become of each, in the order they are asked for. After those, they are saved. */
async function inTurn(page: Page, ...fates: ("save it" | "lose it")[]) {
  let settle = () => {};
  const settled = new Promise<void>((resolve) => (settle = resolve));
  await page.route("**/*", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await settled;
    return fates.shift() === "lose it" ? route.abort("connectionfailed") : route.fallback();
  });
  return settle;
}

/** The room with nothing painted in it. All of it is there and answers as it does, and a frame takes no time: for what nobody has to see. */
const unpainted = (page: Page) =>
  page.addInitScript(() => {
    const gl = WebGL2RenderingContext.prototype;
    gl.drawElements = gl.drawArrays = gl.drawElementsInstanced = gl.drawArraysInstanced = () => {};
  });

/** In by the door, and as far as the curtain being up. */
async function goIn(page: Page) {
  await page.getByRole("button", { name: "step into the room" }).click();
  await expect(page.getByRole("button", { name: "let yourself out" })).toBeVisible();
  await expect(page.locator("[data-canon-room] [role=status]:not(.sr-only)")).toHaveCount(0, { timeout: 120_000 });
}

/** Walk to a shelf in there, and point along it until what is pointed at says so. */
async function pointAt(page: Page, from: string, says: string) {
  const { width, height } = page.viewportSize()!;
  const pointedAt = async () => {
    // what is under it is looked up every third frame
    await page.evaluate(async () => {
      for (let i = 0; i < 4; i++) await new Promise((next) => requestAnimationFrame(next));
    });
    return (await page.locator("[class*=aimLabel]").allTextContents()).some((words) => words.includes(says));
  };
  await expect(async () => {
    const walk = page.getByRole("combobox", { name: "walk to" });
    await walk.selectOption(from);
    await expect(walk).toHaveValue(from, { timeout: 10_000 });
    for (let x = 0.3; x < 0.8; x += 0.05) {
      await page.mouse.move(width * x, height * 0.42);
      if (!(await pointedAt())) continue;
      // they may be coming to a stop yet, and by the time it was pressed it was something else, or nothing
      await page.waitForTimeout(400);
      if (await pointedAt()) return;
    }
    throw new Error(`nothing at ${from} says ${says}`);
  }).toPass({ timeout: 90_000 });
}
const press = async (page: Page) => {
  await page.mouse.down();
  await page.mouse.up();
};
/** Take a piece off its shelf in there, and put it on another. */
async function carry(page: Page, title: string, from: string, to: string) {
  const arms = page.getByRole("group", { name: "what is in your arms" });
  await pointAt(page, from, title);
  await press(page);
  await page.getByRole("dialog", { name: title }).getByRole("button", { name: /^put it somewhere/ }).click();
  await expect(arms).toBeVisible();
  await pointAt(page, to, to);
  await press(page);
  await expect(arms).toHaveCount(0);
}

/** Something kept on this device, and all that is kept there on one canon: what it is called, and which shelf it is on. */
const draft = (title: string, weight: number, more: { url?: string; why?: string } = {}) => ({
  work: { id: `draft-${title}`, kind: "other", title, url: more.url ?? `https://example.invalid/${title}`, runtime: "—" },
  why: more.why ?? `because of ${title}.`,
  weight,
  highlighted: false,
});
const keepHere = (page: Page, handle: string, drafts: readonly ReturnType<typeof draft>[]) =>
  page.evaluate(([key, kept]) => window.localStorage.setItem(key!, kept!), [`canon:drafts:${handle}`, JSON.stringify(drafts)]);
const onDevice = (page: Page, handle: string) =>
  page.evaluate((key) => {
    const drafts = JSON.parse(window.localStorage.getItem(key) ?? "[]") as { work: { title: string }; weight: number }[];
    return drafts.map((d) => `${d.work.title} ${d.weight}`);
  }, `canon:drafts:${handle}`);

/** The middle of the book itself, in the list: a picture of the title, and not the words. */
async function bookOf(page: Page, title: string) {
  const book = piece(page, title).locator("h3 > span").last();
  // one below the window is not under any hand
  await book.scrollIntoViewIfNeeded();
  const box = (await book.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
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

    await form(page).getByLabel("paste a link,").fill(VIDEO);
    await expect(form(page).getByText(`found it: ${CALLED}`)).toBeVisible();
    await expect(form(page).getByLabel("what it is called")).toHaveValue(CALLED);
    await form(page).getByLabel("and say why.").fill("somebody surviving their own art.");
    await form(page).getByRole("button", { name: "put it on the shelf" }).click();
    await expect(form(page)).toHaveCount(0);
    // nobody said it changed them, so nothing here says that they did
    await expect(shelf(page, UNSAID).getByRole("link", { name: CALLED })).toBeVisible();
    await expect(shelf(page, CHANGED)).toHaveCount(0);
    await saved(page);

    await page.reload();
    await expect(shelf(page, UNSAID).getByRole("link", { name: CALLED })).toBeVisible();
    await expect(shelf(page, UNSAID).getByText("somebody surviving their own art.")).toBeVisible();
    // the sender's name was left off it
    await expect(shelf(page, UNSAID).getByRole("link", { name: "youtube" })).toHaveAttribute("href", "https://www.youtube.com/watch?v=THjekE5p2aw");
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
    await expect(form(page).getByLabel("paste a link,")).toHaveValue(VIDEO);
    await expect(form(page).getByLabel("what it is called")).toHaveValue(CALLED);
    await expect(form(page).getByLabel("and say why.")).toBeFocused();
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
    await expect(form(page).getByLabel("paste a link,")).toHaveValue(long);
    await expect(form(page).getByRole("alert")).toHaveText("that address is too long to keep.");
    await expect(form(page).getByLabel("paste a link,")).toBeFocused();
    await expect(form(page).getByLabel("paste a link,")).toHaveAccessibleDescription("that address is too long to keep.");
    // another address in its place, and there is nothing wrong any more
    await form(page).getByLabel("paste a link,").fill("https://example.invalid/shorter");
    await expect(form(page).getByRole("alert")).toHaveCount(0);
  });

  test("what is found never goes over what somebody has typed, and what is wrong is said beside it", async ({ page }) => {
    await page.goto(`/${me.handle}`);
    await page.getByRole("button", { name: "+ add a link" }).click();
    await form(page).getByLabel("what it is called").fill("second sky");
    await form(page).getByLabel("paste a link,").fill(VIDEO);
    await expect(form(page).getByText(`found it: ${CALLED}`)).toBeVisible();
    await expect(form(page).getByLabel("what it is called")).toHaveValue("second sky");

    await form(page).getByRole("button", { name: "put it on the shelf" }).click();
    await expect(form(page).getByRole("alert")).toHaveText("say why it is here. that is the point of a canon.");
    await expect(form(page).getByLabel("and say why.")).toBeFocused();
    await expect(form(page).getByLabel("paste a link,")).toHaveValue(VIDEO);
  });

  test("closing the form is not throwing it away", async ({ page }) => {
    await page.goto(`/${me.handle}`);
    await page.getByRole("button", { name: "+ add a link" }).click();
    await write(page, "half said", "a line that took all evening.");
    await page.keyboard.press("Escape");
    await expect(form(page)).toHaveCount(0);

    await page.getByRole("button", { name: "+ add a link" }).click();
    await expect(form(page).getByLabel("what it is called")).toHaveValue("half said");
    await expect(form(page).getByLabel("and say why.")).toHaveValue("a line that took all evening.");
    await form(page).getByRole("button", { name: "put it on the shelf" }).click();
    await saved(page);
    // and once it is somewhere else, the form is blank again
    await page.getByRole("button", { name: "+ add a link" }).click();
    await expect(form(page).getByLabel("and say why.")).toHaveValue("");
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

  test("a length is read whole or asked about, and what a piece is called is up to whoever keeps it", async ({ page, context, baseURL }) => {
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
    // the same address, and none of what somebody else said about it
    await write(page, shared, "it is mine as well.", { length: "2h" });
    await form(page).getByLabel("what it is called").fill("what i call it");
    await form(page).getByRole("button", { name: "put it on the shelf" }).click();
    await saved(page);
    await page.reload();
    await expect.poll(() => titles(page)).toEqual(["what i call it"]);
    await expect(shelf(page, CHANGED).getByText("2h").first()).toBeVisible();
    await expect(page.locator("main")).not.toContainText("1h 30m");
    await expect(page.locator("main")).not.toContainText(shared);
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
    // and with all three of them in the window: how far the page went for the button to be pressed is not always the same,
    // and the last of them is not always in reach of a hand from there
    await piece(page, "two").evaluate((el) => window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 40, behavior: "instant" }));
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

  test("a piece can be carried by its book, once it is saved", async ({ page }) => {
    // tall enough for the whole pile to be under the hand at once, and nothing still sliding when it is reached for
    await page.setViewportSize({ width: 1280, height: 1400 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await visit(page, `/${me.handle}`);
    await putOn(page, "one", "two", "three");
    await visit(page, `/${me.handle}?view=list`);
    await expect.poll(() => titles(page)).toEqual(["one", "two", "three"]);
    const carry = async (title: string, over: string) => {
      const from = await bookOf(page, title);
      const to = (await piece(page, over).boundingBox())!;
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x, from.y - 40, { steps: 4 });
      await page.mouse.move(from.x, to.y - 20, { steps: 8 });
      const carried = await page.locator("[data-carried]").getByRole("heading").getByRole("link").allTextContents();
      await page.mouse.up();
      return carried;
    };
    expect(await carry("three", "one")).toEqual(["three"]);
    await expect.poll(() => titles(page)).toEqual(["three", "one", "two"]);
    await saved(page);

    // thought better of, it goes back, and letting go of the mouse over it afterwards does not open it
    let opened = 0;
    page.on("popup", (popup) => {
      opened++;
      void popup.close();
    });
    const at = await bookOf(page, "three");
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(at.x, at.y + 15, { steps: 4 });
    await expect(page.locator("[data-carried]")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-carried]")).toHaveCount(0);
    await page.mouse.up();
    // as long as it could take to open
    await page.waitForTimeout(500);
    expect(opened).toBe(0);
    // pressed and let go in one place, it does
    await page.mouse.click(at.x, at.y);
    await expect.poll(() => opened).toBe(1);
    await expect.poll(() => titles(page)).toEqual(["three", "one", "two"]);

    // one that is not there yet has no place to be moved from: it used to go, and then go back without a word
    const settle = await holdBack(page);
    await page.getByRole("button", { name: "+ add a link" }).click();
    await write(page, "new", undefined, { length: "3m" });
    await form(page).getByRole("button", { name: "put it on the shelf" }).click();
    await expect.poll(() => titles(page)).toEqual(["three", "one", "two", "new"]);
    expect(await carry("new", "two")).toEqual([]);
    settle("save it");
    await saved(page);
    await page.reload();
    await expect.poll(() => titles(page)).toEqual(["three", "one", "two", "new"]);
    // and now it goes, from the same place
    await visit(page, `/${me.handle}?view=list`);
    expect(await carry("new", "two")).toEqual(["new"]);
    await expect.poll(async () => (await titles(page)).at(-1)).toBe("two");
  });

  test("putting one back, or trying again, undoes nothing that was done since", async ({ page }) => {
    await visit(page, `/${me.handle}`);
    await putOn(page, "one", "two", "three", "four");
    await visit(page, `/${me.handle}?view=list`);
    await expect.poll(() => titles(page)).toEqual(["one", "two", "three", "four"]);
    const press = (name: string) => page.getByRole("button", { name }).click();
    const reads = async (...order: string[]) => {
      await saved(page);
      await expect.poll(() => titles(page)).toEqual(order);
      await page.reload();
      await expect.poll(() => titles(page)).toEqual(order);
    };

    await press("take it off: one");
    await press("later: two");
    await expect.poll(() => titles(page)).toEqual(["three", "two", "four"]);
    await saved(page);
    await press("put it back");
    await reads("three", "one", "two", "four");

    // this one does not save, and another does before it is tried again
    const back = await cutOff(page);
    await press("later: three");
    await expect(problem(page)).toContainText("“three” is back where it was.");
    await back();
    await press("earlier: four");
    await expect.poll(() => titles(page)).toEqual(["three", "one", "four", "two"]);
    await saved(page);
    await press("try again");
    await reads("one", "three", "four", "two");
  });

  test("a move that is lost is not said to be, if the one made after it took it along", async ({ page }) => {
    await visit(page, `/${me.handle}`);
    await putOn(page, "one", "two", "three", "four");
    await visit(page, `/${me.handle}?view=list`);
    const settle = await inTurn(page, "lose it", "save it");
    await page.getByRole("button", { name: "later: one" }).click();
    await page.getByRole("button", { name: "earlier: four" }).click();
    settle();
    await saved(page);
    await expect.poll(() => titles(page)).toEqual(["two", "one", "four", "three"]);
    await expect(problem(page)).toHaveCount(0);
    await page.reload();
    await expect.poll(() => titles(page)).toEqual(["two", "one", "four", "three"]);
  });

  test("the order can be changed while a piece is still being saved", async ({ page }) => {
    await visit(page, `/${me.handle}`);
    await putOn(page, "one", "two", "three");
    await visit(page, `/${me.handle}?view=list`);
    await expect.poll(() => titles(page)).toEqual(["one", "two", "three"]);
    const settle = await holdBack(page);
    await page.getByRole("button", { name: "+ add a link" }).click();
    await write(page, "new");
    await form(page).getByRole("button", { name: "put it on the shelf" }).click();
    await page.getByRole("button", { name: "later: three" }).click();
    await expect(page.getByText("“three” is now number four of four.")).toBeAttached();
    // and one taken off and put back, in the middle of all that
    await page.getByRole("button", { name: "take it off: one" }).click();
    await page.getByRole("button", { name: "put it back" }).click();
    await expect.poll(() => titles(page)).toEqual(["one", "two", "new", "three"]);
    settle("save it");
    await saved(page);
    await expect(problem(page)).toHaveCount(0);
    await expect.poll(() => titles(page)).toEqual(["one", "two", "new", "three"]);
    await page.reload();
    await expect.poll(() => titles(page)).toEqual(["one", "two", "new", "three"]);
  });

  test("a why being rewritten is there again, however its editor came to be closed", async ({ page }) => {
    await visit(page, `/${me.handle}`);
    await putOn(page, "one", "two");
    await page.getByRole("button", { name: "+ add a link" }).click();
    await write(page, "three", undefined, { length: "20m" });
    await form(page).getByRole("radio", { name: "great" }).check();
    await form(page).getByRole("button", { name: "put it on the shelf" }).click();
    await saved(page);
    const change = page.getByRole("button", { name: "change it: three" });
    const editor = page.getByRole("form", { name: "change three" });
    const why = editor.getByLabel("why it is here");
    const isBack = async (words: string) => {
      await expect(editor).toHaveCount(0);
      await change.click();
      await expect(why).toHaveValue(words);
      await expect(editor.getByText("this is what you had started to change.")).toBeVisible();
    };

    // the other view is asked for
    await visit(page, `/${me.handle}?view=list`);
    await change.click();
    await why.fill("a better line.");
    await page.getByRole("link", { name: "the wall" }).click();
    await expect(page).not.toHaveURL(/view=list/);
    await shelf(page, /the good shelf/).getByRole("link", { name: "three" }).click();
    await isBack("a better line.");

    // its shelf has to be set on another board, to make room for something added to it
    await why.fill("a better line still.");
    await page.getByRole("button", { name: "+ add a link" }).click();
    await write(page, "four", undefined, { length: "9h" });
    await form(page).getByRole("radio", { name: "great" }).check();
    await form(page).getByRole("button", { name: "put it on the shelf" }).click();
    await saved(page);
    // the new one is the one that is out, on the new board as well
    const out = shelf(page, /the good shelf/).locator("li[data-out] article");
    await expect(out.getByRole("heading", { name: "four" })).toBeVisible();
    expect(new URL(page.url()).hash).toBe(`#${await out.getAttribute("id")}`);
    await shelf(page, /the good shelf/).getByRole("link", { name: "three" }).click();
    await isBack("a better line still.");

    // and saved, it is not something they had only started
    await editor.getByRole("button", { name: "save it" }).click();
    await saved(page);
    await change.click();
    await expect(why).toHaveValue("a better line still.");
    await expect(editor.getByText("this is what you had started to change.")).toHaveCount(0);
  });

  test("a second try at a why is not written over by the first one coming back", async ({ page }) => {
    await visit(page, `/${me.handle}`);
    await putOn(page, "one");
    await visit(page, `/${me.handle}?view=list`);
    const change = page.getByRole("button", { name: "change it: one" });
    const editor = page.getByRole("form", { name: "change one" });
    const why = editor.getByLabel("why it is here");
    const settle = await holdBack(page);
    await change.click();
    await why.fill("first try.");
    await editor.getByRole("button", { name: "save it" }).click();
    await change.click();
    await why.fill("second, much better, try.");
    settle("lose it");
    await expect(editor.getByRole("alert")).toContainText("that did not save.");
    await expect(why).toHaveValue("second, much better, try.");
    await expect(why).toBeFocused();

    // what is written over a change that did not save is kept as well, whichever way the shelf is looked at
    await why.fill("a third, better still.");
    await page.getByRole("link", { name: "the wall" }).click();
    await expect(page).not.toHaveURL(/view=list/);
    await expect(why).toHaveValue("a third, better still.");

    // it is a change from what is on the shelf, and not from a first try that never got there
    await page.unrouteAll();
    await editor.getByRole("button", { name: "save it" }).click();
    await expect(editor).toHaveCount(0);
    await saved(page);
    await page.reload();
    await expect(page.getByText("a third, better still.").filter({ visible: true }).first()).toBeVisible();
  });

  test("when two tries at a why are lost one after the other, it is the last that is in the box", async ({ page }) => {
    await visit(page, `/${me.handle}`);
    await putOn(page, "one");
    await visit(page, `/${me.handle}?view=list`);
    const editor = page.getByRole("form", { name: "change one" });
    const settle = await inTurn(page, "lose it", "lose it");
    for (const why of ["first try.", "second try."]) {
      await page.getByRole("button", { name: "change it: one" }).click();
      await editor.getByLabel("why it is here").fill(why);
      // another paper as well, the first time only
      await editor.getByRole("radio", { name: "great" }).check();
      await editor.getByRole("button", { name: "save it" }).click();
    }
    settle();
    await saved(page);
    await expect(editor.getByRole("alert")).toContainText("that did not save.");
    await expect(editor.getByLabel("why it is here")).toHaveValue("second try.");
    await expect(editor.getByRole("radio", { name: "great" })).toBeChecked();

    // and all of it is saved the next time. nobody has changed it anywhere else, so nobody is told that they have
    await editor.getByRole("button", { name: "save it" }).click();
    await saved(page);
    await expect(editor).toHaveCount(0);
    await page.reload();
    await expect.poll(() => titles(page, /the good shelf/)).toEqual(["one"]);
    await expect(piece(page, "one")).toContainText("second try.");
  });

  test("a try at a why that was made to one that got lost is not taken for a change made somewhere else", async ({ page }) => {
    await visit(page, `/${me.handle}`);
    await putOn(page, "one");
    await visit(page, `/${me.handle}?view=list`);
    const editor = page.getByRole("form", { name: "change one" });
    const settle = await inTurn(page, "lose it", "save it");
    for (const why of ["first try.", "second try."]) {
      await page.getByRole("button", { name: "change it: one" }).click();
      await editor.getByLabel("why it is here").fill(why);
      await editor.getByRole("button", { name: "save it" }).click();
    }
    settle();
    await saved(page);
    await expect(editor.getByRole("alert")).toHaveText("that did not save.");
    await expect(editor.getByLabel("why it is here")).toHaveValue("second try.");
    await editor.getByRole("button", { name: "save it" }).click();
    await saved(page);
    await expect(editor).toHaveCount(0);
    await page.reload();
    await expect(piece(page, "one")).toContainText("second try.");
  });

  test("a save that fails does not take the keyboard from somebody writing", async ({ page }) => {
    await visit(page, `/${me.handle}`);
    await putOn(page, "one", "two");
    for (const view of ["list", "wall"]) {
      await visit(page, `/${me.handle}?view=${view}`);
      const why = (title: string) => page.getByRole("form", { name: `change ${title}` }).getByLabel("why it is here");
      const start = async (title: string) => {
        if (view === "wall") await shelf(page, CHANGED).getByRole("link", { name: title, exact: true }).click();
        await page.getByRole("button", { name: `change it: ${title}` }).click();
        await why(title).fill("");
      };
      const settle = await holdBack(page);
      await start("one");
      await page.keyboard.type("what one is for.");
      await page.keyboard.press("Enter");
      await start("two");
      await page.keyboard.type("half a sentence");
      settle("lose it");
      // on the wall, where one piece is out at a time, this is there and cannot be seen
      await expect(page.locator('form[aria-label="change one"] [role=alert]')).toBeAttached();
      await page.keyboard.type(", and the rest of it");
      await expect(why("two")).toHaveValue("half a sentence, and the rest of it");
      await expect(problem(page).filter({ hasText: "what you changed about “one” is not on the shelf." })).toBeVisible();

      // and when they are ready to look at it, it is as they left it
      await page.getByRole("button", { name: "show me" }).click();
      await expect(why("one")).toBeFocused();
      await expect(why("one")).toHaveValue("what one is for.");
      await page.unrouteAll();
    }
  });

  test("a change that is lost while somebody is in the form or the room is said to them there, or on the way out", async ({ page }) => {
    // the room says it cannot be drawn here, and stands in front of the page all the same
    await page.addInitScript(() => {
      HTMLCanvasElement.prototype.getContext = () => null;
    });
    await visit(page, `/${me.handle}`);
    await putOn(page, "one", "two");
    await visit(page, `/${me.handle}?view=list`);
    const why = page.getByRole("form", { name: "change one" }).getByLabel("why it is here");
    const lost = problem(page).filter({ hasText: "what you changed about “one” is not on the shelf. that did not save." });
    const change = async (to: string) => {
      const settle = await holdBack(page);
      await page.getByRole("button", { name: "change it: one" }).click();
      await why.fill(to);
      await page.keyboard.press("Enter");
      return settle;
    };

    let settle = await change("what one is for.");
    await page.getByRole("button", { name: "+ add a link" }).click();
    await form(page).getByLabel("and say why.").focus();
    await page.keyboard.type("half a sentence");
    settle("lose it");
    await expect(form(page).locator(lost)).toBeVisible();
    await page.keyboard.type(", and the rest of it");
    await expect(form(page).getByLabel("and say why.")).toHaveValue("half a sentence, and the rest of it");
    await form(page).getByRole("button", { name: "show me" }).click();
    await expect(form(page)).toHaveCount(0);
    await expect(why).toBeFocused();
    await expect(why).toHaveValue("what one is for.");
    // what was in the form is there when it is opened again
    await page.getByRole("button", { name: "+ add a link" }).click();
    await expect(form(page).getByLabel("and say why.")).toHaveValue("half a sentence, and the rest of it");
    await page.keyboard.press("Escape");
    await page.unrouteAll();
    await page.getByRole("button", { name: "save it" }).click();
    await saved(page);

    settle = await change("what one is really for.");
    await page.getByRole("button", { name: "step into the room" }).click();
    const out = page.getByRole("button", { name: "let yourself out" });
    await expect(out).toBeVisible();
    settle("lose it");
    await saved(page);
    await out.click();
    await expect(lost).toBeVisible();
    await page.getByRole("button", { name: "show me" }).click();
    await expect(why).toBeFocused();
    await expect(why).toHaveValue("what one is really for.");
  });

  test("the address stays with the piece last taken out, whatever is saved in the meantime", async ({ page }) => {
    await visit(page, `/${me.handle}`);
    await putOn(page, "one", "two");
    await page.getByRole("button", { name: "+ add a link" }).click();
    for (const title of ["three", "four"]) {
      await write(page, title, undefined, { length: "50m" });
      await form(page).getByRole("radio", { name: "great" }).check();
      await form(page).getByRole("button", { name: title === "three" ? "and add another" : "put it on the shelf" }).click();
      await saved(page);
    }
    const points = async (title: string) => {
      const id = await page.locator("#canon-view article", { has: page.getByRole("heading", { name: title, exact: true }) }).getAttribute("id");
      await expect.poll(() => new URL(page.url()).hash).toBe(`#${id}`);
    };
    const take = (title: string) => page.locator("#canon-view").getByRole("link", { name: title, exact: true }).click();
    await points("four");

    // it used to go back to the last one added, from the other shelf, as soon as anything about this one was changed
    await take("two");
    await points("two");
    await page.getByRole("button", { name: "earlier: two" }).click();
    await saved(page);
    await points("two");

    // or to the one it was when the page came
    await page.reload();
    await expect(page.locator("li[data-out]").first()).toBeVisible();
    await take("three");
    await page.getByRole("button", { name: "later: three" }).click();
    await saved(page);
    await points("three");

    // one still being saved has none, and does not take it from another that has been pressed since
    const settle = await holdBack(page);
    await page.getByRole("button", { name: "+ add a link" }).click();
    await write(page, "new", undefined, { length: "50m" });
    await form(page).getByRole("radio", { name: "great" }).check();
    await form(page).getByRole("button", { name: "put it on the shelf" }).click();
    await points("three");
    await take("one");
    settle("save it");
    await saved(page);
    await points("one");
  });

  test("the address is a link to the piece that is out, and not to a name only this page knows", async ({ page }) => {
    await visit(page, `/${me.handle}`);
    await putOn(page, "one", "two");
    await visit(page, `/${me.handle}`);
    await shelf(page, CHANGED).getByRole("link", { name: "one", exact: true }).click();
    const one = new URL(page.url()).hash;
    expect(one).toMatch(/^#[0-9a-f-]{36}$/);

    const settle = await holdBack(page);
    await page.getByRole("button", { name: "+ add a link" }).click();
    await write(page, "new", undefined, { length: "50m" });
    await form(page).getByRole("button", { name: "put it on the shelf" }).click();
    const out = page.locator("li[data-out] article");
    await expect(out.getByRole("heading", { name: "new" })).toBeVisible();
    // there is no link to it yet, and pressing it does not make one up
    await shelf(page, CHANGED).getByRole("link", { name: "new", exact: true }).click();
    expect(new URL(page.url()).hash).toBe(one);

    settle("save it");
    await saved(page);
    await expect(page).toHaveURL(/#[0-9a-f-]{36}$/);
    expect(new URL(page.url()).hash).not.toBe(one);
    await expect(out.getByRole("heading", { name: "new" })).toBeVisible();
    expect(new URL(page.url()).hash).toBe(`#${await out.getAttribute("id")}`);
    await page.reload();
    await expect(out.getByRole("heading", { name: "new" })).toBeVisible();
  });

  test("a title in hebrew or arabic reads its own way on the spine as well", async ({ page }) => {
    await visit(page, `/${me.handle}`);
    await page.getByRole("button", { name: "+ add a link" }).click();
    for (const [i, title] of ["שלום עולם!", "مرحبا، يا عالم!"].entries()) {
      // one wide enough to have its why on it, and one too thin for its title, which stands beside it
      await write(page, title, title, { length: i ? "3m" : "9h" });
      await form(page).getByLabel("paste a link,").fill(`https://example.invalid/rtl-${i}`);
      await form(page).getByRole("button", { name: i ? "put it on the shelf" : "and add another" }).click();
      await saved(page);
    }
    for (const [view, width] of [["wall", 1280], ["wall", 390], ["list", 1280]] as const) {
      await page.setViewportSize({ width, height: 844 });
      await visit(page, `/${me.handle}?view=${view}`);
      await expect(shelf(page, CHANGED)).toBeVisible();
      // the words are only in the css, so it is the css that has to go by them. the figures on the slip are figures
      const print = page.locator("#canon-view [data-t]").filter({ visible: true });
      const ways = await print.evaluateAll((all) =>
        all.flatMap((el) => (/[\u0590-\u06ff]/.test(el.getAttribute("data-t") ?? "") ? [getComputedStyle(el).unicodeBidi] : [])),
      );
      expect(ways.length, `${view}, ${width} wide`).toBeGreaterThan(view === "wall" ? 1 : 0);
      expect(new Set(ways), `${view}, ${width} wide`).toEqual(new Set(["plaintext"]));
    }
  });

  test("a piece put on another shelf in the room, before it is saved, is saved on that one", async ({ page }) => {
    await visit(page, `/${me.handle}`);
    // the first few that changed them go over the fire, and this is about shelves
    await page.getByRole("button", { name: "+ add a link" }).click();
    await write(page, "one");
    await form(page).getByRole("radio", { name: "great" }).check();
    await form(page).getByRole("button", { name: "put it on the shelf" }).click();
    await saved(page);
    await page.getByRole("button", { name: "step into the room" }).click();
    await expect(page.getByRole("button", { name: "let yourself out" })).toBeVisible();
    await expect(page.locator("[data-canon-room] [role=status]:not(.sr-only)")).toHaveCount(0, { timeout: 120_000 });
    const settle = await holdBack(page);
    await page.evaluate(() => {
      const data = new DataTransfer();
      data.setData("text/plain", "https://example.invalid/two");
      document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true }));
    });
    await form(page).getByLabel("what it is called").fill("two");
    await form(page).getByLabel("and say why.").fill("because of two.");
    // with nothing said about which shelf, which is the last of them
    await form(page).getByRole("button", { name: /^put it (in the room|on the shelf)$/ }).click();
    const arms = page.getByRole("group", { name: "what is in your arms" });
    await expect(arms).toBeVisible();
    await page.keyboard.press("1");
    await expect(page.locator("[class*=aimLabel]")).toContainText("put it on the good shelf", { timeout: 60_000 });
    await page.keyboard.press("e");
    await expect(arms).toHaveCount(0);
    settle("save it");
    await saved(page);
    await page.getByRole("button", { name: "let yourself out" }).click();
    await visit(page, `/${me.handle}?view=list`);
    expect((await titles(page, /the good shelf/)).sort()).toEqual(["one", "two"]);
    await expect(shelf(page, UNSAID)).toHaveCount(0);
  });

  test("a piece that is lost while it is open in front of somebody in the room stays open, as the draft it is now", async ({ page }) => {
    await unpainted(page);
    await visit(page, `/${me.handle}`);
    await putOn(page, "one");
    await goIn(page);
    const settle = await holdBack(page);
    await page.evaluate(() => {
      const data = new DataTransfer();
      data.setData("text/plain", "https://example.invalid/two");
      document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true }));
    });
    await form(page).getByLabel("what it is called").fill("two");
    await form(page).getByLabel("and say why.").fill("because of two.");
    await form(page).getByRole("button", { name: /^put it (in the room|on the shelf)$/ }).click();
    await expect(page.getByRole("group", { name: "what is in your arms" })).toBeVisible();
    // not put anywhere: it is on its shelf, and taken off that again before anything has come of it
    await page.keyboard.press("Escape");
    await pointAt(page, "odds and ends", "two");
    await press(page);
    await expect(page.getByRole("dialog", { name: "two" })).toBeVisible();
    settle("lose it");
    const room = page.locator("[data-canon-room]");
    await expect(room.getByText("“two” did not save. it is on this device until it can.").first()).toBeAttached();
    await saved(page);
    await expect(room.getByText("is not on the shelf any more")).toHaveCount(0);
    await expect(page.getByRole("dialog", { name: "two" })).toBeVisible();
  });

  test("a piece put on another shelf in the room while it is being moved in is on that one, whether or not it gets there", async ({ page }) => {
    test.setTimeout(300_000);
    await unpainted(page);
    await visit(page, `/${me.handle}`);
    // there is no way into a room with nothing in it
    await putOn(page, "the first");
    await keepHere(page, me.handle, [draft("one", 2), draft("two", 1), draft("three", 1)]);
    const out = page.getByRole("button", { name: "let yourself out" });
    /** ask for them all to be moved in, and before there is an answer go in and put two of them somewhere else */
    const moveIn = async (from: string, to: string) => {
      const settle = await holdBack(page);
      await page.getByRole("button", { name: "move them in" }).click();
      await goIn(page);
      await carry(page, "two", from, to);
      return settle;
    };

    await visit(page, `/${me.handle}?view=list`);
    let settle = await moveIn("odds and ends", "the good shelf");
    settle("lose it");
    await saved(page);
    expect(await onDevice(page, me.handle)).toEqual(["one 2", "two 2", "three 1"]);
    await page.unrouteAll();
    await out.click();

    // and once it is there, what was said about it on the way is over and done with
    settle = await moveIn("the good shelf", "odds and ends");
    settle("save it");
    await saved(page);
    expect(await onDevice(page, me.handle)).toEqual([]);
    await page.unrouteAll();
    await out.click();
    await expect.poll(() => titles(page, UNSAID)).toContain("two");
    await page.getByRole("button", { name: "change it: two" }).click();
    await page.getByRole("form", { name: "change two" }).getByRole("radio", { name: "changed me" }).check();
    await page.getByRole("button", { name: "save it" }).click();
    await saved(page);
    await expect.poll(() => titles(page)).toContain("two");
    await page.getByRole("button", { name: "take it off: two" }).click();
    await saved(page);
    await cutOff(page);
    await page.getByRole("button", { name: "put it back" }).click();
    await expect.poll(() => onDevice(page, me.handle)).toEqual(["two 3"]);
  });

  test("of two drafts of one link, the one that is saved is still there, and the one that is not is left as it was", async ({ page }) => {
    test.setTimeout(300_000);
    await unpainted(page);
    await visit(page, `/${me.handle}`);
    await putOn(page, "the first");
    // the same links put on somebody's canon and on the front page, before there was one of their own
    const [once, again] = ["https://example.invalid/once", "https://example.invalid/again"];
    await keepHere(page, "tumelo", [draft("one", 1, { url: once }), draft("two", 1, { url: again }), draft("three", 2)]);
    await keepHere(page, "your own", [draft("one and the same", 1, { url: once }), draft("two and the same", 1, { url: again })]);
    await visit(page, `/${me.handle}?view=list`);
    const settle = await holdBack(page);
    await page.getByRole("button", { name: "move them in" }).click();
    await goIn(page);
    await carry(page, "two", "odds and ends", "the good shelf");
    await pointAt(page, "odds and ends", "one");
    await press(page);
    const card = page.getByRole("dialog", { name: "one" });
    await expect(card).toBeVisible();
    settle("save it");
    const room = page.locator("[data-canon-room]");
    await expect(room.getByText("three of them are on the shelf.").first()).toBeAttached();
    await saved(page);
    await expect(room.getByText("is not on the shelf any more")).toHaveCount(0);
    await expect(card).toBeVisible();
    // nobody has said anything about either of these
    expect(await onDevice(page, "tumelo")).toEqual([]);
    expect(await onDevice(page, "your own")).toEqual(["one and the same 1", "two and the same 1"]);
    await visit(page, `/${me.handle}?view=list`);
    expect((await titles(page, /the good shelf/)).sort()).toEqual(["three", "two"]);
    expect(await titles(page, UNSAID)).toEqual(["one"]);
  });

  test("a draft of what another tab has put on the shelf is not taken for it, and does not shut in front of anybody", async ({ page, context }) => {
    test.setTimeout(300_000);
    await unpainted(page);
    await visit(page, `/${me.handle}`);
    await putOn(page, "the first");
    // write() makes the link out of the name, so these are the two that the other tab is about to put on
    await keepHere(page, "tumelo", [draft("one", 1, { why: "all evening." }), draft("two", 1, { why: "all night." }), draft("three", 2)]);
    await visit(page, `/${me.handle}?view=list`);
    const other = await context.newPage();
    await visit(other, `/${me.handle}`);
    await putOn(other, "one", "two");
    await other.close();
    const settle = await holdBack(page);
    await page.getByRole("button", { name: "move them in" }).click();
    await goIn(page);
    await carry(page, "two", "odds and ends", "the good shelf");
    await pointAt(page, "odds and ends", "one");
    await press(page);
    const card = page.getByRole("dialog", { name: "one" });
    await expect(card).toBeVisible();
    settle("save it");
    await saved(page);
    await expect(page.locator("[data-canon-room]").getByText("is not on the shelf any more")).toHaveCount(0);
    await expect(card).toBeVisible();
    // what was said about the draft was said about the draft
    expect(await onDevice(page, "tumelo")).toEqual(["one 1", "two 2"]);
    await visit(page, `/${me.handle}?view=list`);
    expect((await titles(page)).sort()).toEqual(["one", "the first", "two"]);
    expect(await titles(page, /the good shelf/)).toEqual(["three"]);
  });

  test("a draft put in its place on another shelf, and lost, is not said to be back where it was. what was moved before it is", async ({ page }) => {
    test.setTimeout(300_000);
    await unpainted(page);
    await visit(page, `/${me.handle}`);
    await putOn(page, "the first", "the second");
    await keepHere(page, me.handle, [draft("one", 2), draft("uno", 2), draft("eins", 2), draft("two", 1), draft("last", 3)]);
    await visit(page, `/${me.handle}?view=list`);
    const settle = await holdBack(page);
    await page.getByRole("button", { name: "move them in" }).click();
    await page.getByRole("button", { name: "earlier: the second" }).click();
    await goIn(page);
    await carry(page, "two", "odds and ends", "the good shelf");
    settle("lose it");
    await saved(page);
    expect((await onDevice(page, me.handle)).sort()).toEqual(["eins 2", "last 3", "one 2", "two 2", "uno 2"]);
    await page.getByRole("button", { name: "let yourself out" }).click();
    // one slip after another, and these are all of them
    const slip = page.locator("[class*=tray]").getByRole("alert");
    for (const words of ["they are still on this device. that did not save.", "“the second” is back where it was. that did not save."]) {
      await expect(slip).toContainText(words);
      await page.getByRole("button", { name: "all right" }).click();
    }
    await expect(slip).toHaveCount(0);
  });

  test("something added where the room cannot be drawn is said to be on the list, and shown there", async ({ page }) => {
    await page.addInitScript(() => {
      HTMLCanvasElement.prototype.getContext = () => null;
    });
    await visit(page, `/${me.handle}`);
    await putOn(page, "one", "two", "three", "four", "five");
    await page.getByRole("button", { name: "step into the room" }).click();
    await expect(page.getByText("this browser would not draw the room.")).toBeVisible();
    await page.evaluate(() => {
      const data = new DataTransfer();
      data.setData("text/plain", "https://example.invalid/added-blind");
      document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true }));
    });
    await form(page).getByLabel("what it is called").fill("added blind");
    await form(page).getByLabel("and say why.").fill("it could not wait.");
    await form(page).getByRole("button", { name: "put it in the room" }).click();
    await expect(page.locator("[data-canon-room]").getByText("“added blind” is on the list now.").first()).toBeVisible();
    await saved(page);
    await page.getByRole("button", { name: "see it on the list" }).click();
    await expect(page).toHaveURL(/view=list/);
    await expect(piece(page, "added blind")).toBeInViewport();
  });

  test("what a save has to say is not said behind the room", async ({ page }) => {
    // the room says it cannot be drawn here, and stands in front of the page all the same
    await page.addInitScript(() => {
      HTMLCanvasElement.prototype.getContext = () => null;
    });
    await visit(page, `/${me.handle}`);
    await putOn(page, "one");
    const draft = {
      work: { id: "draft-two", kind: "other", title: "two", url: "https://example.invalid/two", runtime: "—" },
      why: "because of two.",
      weight: 3,
      highlighted: false,
    };
    await page.evaluate(([key, kept]) => window.localStorage.setItem(key!, kept!), [`canon:drafts:${me.handle}`, JSON.stringify([draft])]);
    await visit(page, `/${me.handle}`);
    const settle = await holdBack(page);
    await page.getByRole("button", { name: "move it in" }).click();
    await page.getByRole("button", { name: "step into the room" }).click();
    const out = page.getByRole("button", { name: "let yourself out" });
    await expect(out).toBeVisible();
    await expect(page.getByText("it is on the shelf.")).toHaveCount(0);
    settle("save it");
    await saved(page);
    // longer than it would have stayed up
    await page.waitForTimeout(11_000);
    await out.click();
    await expect(page.locator("[data-canon-room]")).toHaveCount(0);
    await expect(page.getByText("it is on the shelf.")).toBeVisible();
  });

  test("closed, a stranger is told so and nothing more; open, they can read it and touch none of it", async ({ page, browser, baseURL }) => {
    await page.goto(`/${me.handle}`);
    await putOn(page, "a private thing");
    // closed is all of it, what it is called and its address as well, so there is nothing to add to that
    await expect(page.getByText("only people you invite can see this. inviting people comes next; until then that means only you. open it")).toBeVisible();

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

  test("what was added before there was an account moves in, from whosever page it was added on", async ({ page, context }) => {
    const session = await context.cookies();
    await context.clearCookies();
    await page.goto("/tumelo");
    const device = shelf(page, /on this device/);
    for (const [i, title] of ["an old favourite", "another one"].entries()) {
      await page.getByRole("button", { name: "+ add a link" }).click();
      await write(page, title);
      await form(page).getByRole("button", { name: "put it on the shelf" }).click();
      await expect(device.getByText("draft", { exact: true })).toHaveCount(i + 1);
    }

    await context.addCookies(session);
    await visit(page, `/${me.handle}`);
    await expect(device.getByText("draft", { exact: true })).toHaveCount(2);
    // signed out in another tab, it cannot be moved in yet. they are told so, and it is still their page
    await context.clearCookies();
    await device.getByRole("button", { name: "move them in" }).click();
    await expect(problem(page)).toContainText("they are still on this device. you have been signed out.");
    await expect(problem(page).getByRole("link", { name: /sign in/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "open it to anyone with the link" })).toBeVisible();

    await context.addCookies(session);
    await page.reload();
    await device.getByRole("button", { name: "move them in" }).click();
    await saved(page);
    await expect(device).toHaveCount(0);
    // the button went with them, and the keyboard went on to the shelf
    await expect(page.locator("#canon-view").getByRole("link", { name: "an old favourite", exact: true })).toBeFocused();
    await visit(page, `/${me.handle}?view=list`);
    await expect.poll(() => titles(page)).toEqual(["an old favourite", "another one"]);
    await expect(device).toHaveCount(0);
    // and they are not left behind as well
    await page.goto("/tumelo");
    await expect(device).toContainText("something of your own to add?");
  });

  test("a shelf started on the front page, with no account, goes on to the canon claimed for it", async ({ page, context, baseURL }) => {
    const mine = page.locator("#yours");
    await context.clearCookies();
    await page.goto("/");
    await mine.getByRole("button", { name: "+ add a link" }).click();
    await write(page, "the first thing", undefined, { length: "1h" });
    await form(page).getByRole("button", { name: "put it on the shelf" }).click();
    await mine.getByRole("button", { name: /what goes next/ }).click();
    await write(page, "the next thing", undefined, { length: "2h" });
    await form(page).getByRole("button", { name: "put it on the shelf" }).click();
    await expect(page.getByRole("heading", { name: "yours has two things on it." })).toBeVisible();
    await mine.getByRole("link", { name: "sign in to keep it" }).click();
    // the way in says what is coming, and where it goes on to is the canon there is not one of yet
    await expect(page.getByText("these are in this browser, and can come with you.")).toBeVisible();
    const next = await page.locator('input[name="next"]').first().inputValue();
    expect(next).toBe("/account?go=canon");

    await signIn(context, somebody({ claimed: false }), baseURL);
    await page.goto(next);
    await expect(page).toHaveURL(/\/welcome/);
    const handle = `e2e_${Math.random().toString(36).slice(2, 10)}`;
    await page.getByLabel("your handle").fill(handle);
    await page.getByLabel(/your name/).fill("somebody new");
    await page.getByRole("button", { name: "make my canon" }).click();
    await expect(page).toHaveURL(new RegExp(`/${handle}$`));
    const device = shelf(page, /on this device/);
    await expect(device.getByText("draft", { exact: true })).toHaveCount(2);
    await device.getByRole("button", { name: "move them in" }).click();
    await saved(page);
    await expect(device).toHaveCount(0);
    await visit(page, `/${handle}?view=list`);
    await expect.poll(() => titles(page)).toEqual(["the first thing", "the next thing"]);

    // and the front page keeps nothing of them, and leads to where they went
    await page.goto("/");
    await expect(mine.getByRole("link", { name: "go to yours" })).toBeVisible();
    await mine.getByRole("link", { name: "go to yours" }).click();
    await expect(page).toHaveURL(new RegExp(`/${handle}$`));
  });

  test("a draft of something already on the shelf is kept if it says something else", async ({ page, context }) => {
    await visit(page, `/${me.handle}`);
    await putOn(page, "one");
    const session = await context.cookies();
    await context.clearCookies();
    await page.goto("/tumelo");
    const evening = "the line i wrote on the train, which took all evening.";
    const device = shelf(page, /on this device/);
    const drafts = [["one", evening], ["one", "because of one."], ["one", "because of one.", "great"], ["two", "first line."], ["two", "second line."]] as const;
    for (const [title, why, paper] of drafts) {
      await page.getByRole("button", { name: "+ add a link" }).click();
      await write(page, title, why);
      if (paper) await form(page).getByRole("radio", { name: paper }).check();
      await form(page).getByRole("button", { name: "put it on the shelf" }).click();
    }
    await expect(device.getByText("draft", { exact: true })).toHaveCount(5);

    await context.addCookies(session);
    await visit(page, `/${me.handle}?view=list`);
    await device.getByRole("button", { name: "move them in" }).click();
    await saved(page);
    await expect(page.getByText("two of them are on the shelf.")).toBeVisible();
    await expect.poll(() => titles(page)).toEqual(["one", "two"]);
    const left = device.getByRole("listitem");
    await expect(left).toHaveCount(3);
    await expect(left.filter({ hasText: evening })).toContainText("that one is on your shelf already, with other words: “because of one.”");
    await expect(left.filter({ hasText: "that one is on your shelf already, in “changed me” paper and not “great”" })).toHaveCount(1);
    await expect(left.filter({ hasText: "second line." })).toContainText("with other words: “first line.”");
    await page.reload();
    await expect(left).toHaveCount(3);

    // taken away by hand, one after the other, the keyboard goes on to the next and then to the shelf
    await device.getByRole("button", { name: "remove one" }).first().click();
    await expect(left).toHaveCount(2);
    await expect(device.getByRole("button", { name: "remove one" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(device.getByRole("button", { name: "remove two" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(device).toHaveCount(0);
    await expect(page.locator("#canon-view").getByRole("link", { name: "one", exact: true })).toBeFocused();
  });

  test("a link is only sent to be looked up for somebody it can be looked up for", async ({ page, context }) => {
    const sent: string[] = [];
    page.on("request", (r) => void (r.method() === "POST" && sent.push(r.postData() ?? "")));
    const secret = "https://docs.example.invalid/private/token-abc123";
    const paste = async (link: string) => {
      await page.getByRole("button", { name: "+ add a link" }).click();
      await form(page).getByLabel("paste a link,").fill(link);
      await form(page).getByLabel("what it is called").focus();
    };
    // signed in, it is asked what it is called
    await visit(page, `/${me.handle}`);
    await paste(secret);
    await expect.poll(() => sent.join()).toContain("token-abc123");

    sent.length = 0;
    await context.clearCookies();
    await page.goto("/tumelo");
    await paste(secret);
    // a video is asked about for anybody, and by the time that has been the other would have
    await form(page).getByLabel("paste a link,").fill(VIDEO);
    await expect(form(page).getByText(`found it: ${CALLED}`)).toBeVisible();
    expect(sent.join()).not.toContain("token-abc123");
  });

  test("opening a refused piece again does not throw away the one being written", async ({ page, context }) => {
    await visit(page, `/${me.handle}`);
    const other = await context.newPage();
    await visit(other, `/${me.handle}`);
    await putOn(other, "dup");
    await page.getByRole("button", { name: "+ add a link" }).click();
    await write(page, "dup", "what dup is for.");
    await form(page).getByRole("button", { name: "and add another" }).click();
    await write(page, "next", "a line that took all evening.");
    await page.getByRole("button", { name: "open it again" }).click();
    const called = form(page).getByLabel("what it is called");
    const why = form(page).getByLabel("and say why.");
    await expect(called).toHaveValue("dup");
    await page.keyboard.press("Escape");

    // the last one first, and the other still behind it
    await page.getByRole("button", { name: "+ add a link" }).click();
    await expect(called).toHaveValue("dup");
    await form(page).getByRole("button", { name: "start again" }).click();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "+ add a link" }).click();
    await expect(called).toHaveValue("next");
    await expect(why).toHaveValue("a line that took all evening.");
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
      // cut in the middle of an emoji by whatever looked it up, which the database will not take
      draft("the cut \ud83c…", "https://example.invalid/the-cut-one"),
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
    await expect.poll(() => titles(page)).toEqual(["the first", "the cut …", "the last"]);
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
    for (const file of ["/room/light/den.bin", "/room/models/gilt-frame.glb", "/room/surfaces/boards.webp"]) {
      const got = await request.head(file, { headers: { cookie: `${me.cookie.name}=base64-${old}` }, timeout: 10_000 });
      expect(got.status(), file).toBe(200);
      expect(got.headers()["set-cookie"], file).toBeUndefined();
    }
  });

  test("is nobody's to take by asking the database instead of the form", async ({ page, request }) => {
    const me = somebody();
    const session = JSON.parse(Buffer.from(me.cookie.value.replace(/^base64-/, ""), "base64url").toString()) as { access_token: string };
    const rename = (handle: string) =>
      request.patch(`${STACK}/rest/v1/profiles?handle=eq.${me.handle}`, {
        headers: { authorization: `Bearer ${session.access_token}` },
        data: { handle, display_name: `canon ${handle}` },
      });
    expect((await rename("support")).status()).toBe(400);
    const seen = await page.goto("/support");
    expect(seen?.status()).toBe(404);
    await expect(page.locator("main")).not.toContainText("canon support");
    // it is the name that is refused, and not them asking for one
    expect((await rename(`${me.handle}_too`)).status()).toBe(204);
  });

  test("is nobody's in the page itself, and somebody's as soon as it is, without javascript", async ({ browser, request, baseURL }) => {
    const me = somebody();
    const session = JSON.parse(Buffer.from(me.cookie.value.replace(/^base64-/, ""), "base64url").toString()) as { access_token: string };
    const next = `${me.handle}_too`;
    const plain = await browser.newContext({ javaScriptEnabled: false, baseURL: baseURL! });
    const page = await plain.newPage();
    expect((await page.goto(`/${next}`))?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1, name: "nobody lives here yet." })).toBeVisible();
    // it was asked about a moment ago, and that is not remembered against whoever takes it
    const took = await request.patch(`${STACK}/rest/v1/profiles?handle=eq.${me.handle}`, {
      headers: { authorization: `Bearer ${session.access_token}` },
      data: { handle: next, display_name: "just moved in" },
    });
    expect(took.status()).toBe(204);
    expect((await page.goto(`/${next}`))?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1, name: "just moved in" })).toBeVisible();
    await plain.close();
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
