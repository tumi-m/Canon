import { expect, test, type Page } from "@playwright/test";

/** the dark with the door in it */
const curtain = (page: Page) => page.locator("[data-canon-room] [role=status]");

const openRoom = async (page: Page) => {
  await page.goto("/tumelo");
  await page.getByRole("button", { name: "step into the room" }).click();
  await expect(page.getByRole("button", { name: "let yourself out" })).toBeVisible();
  // the curtain is up until the first frame has been drawn, and software gl
  // takes half a minute to build what it is drawn with, or twice that on a busy machine
  await expect(curtain(page)).toHaveCount(0, { timeout: 120_000 });
  await expect
    .poll(() => page.evaluate(() => (document.querySelector("canvas")?.width ?? 0) > 0))
    .toBe(true);
};

/**
 * Walk up to the shelf you come in facing, and read what is in front of you.
 * Where a frame takes a second, letting go still carries you a step past what
 * you had just seen: then, like anybody, you take another.
 */
const walkUntilAimed = async (page: Page) => {
  const label = page.locator("[class*=aimLabel]");
  await expect(async () => {
    await page.keyboard.down("w");
    try {
      await expect(label).toHaveCount(1, { timeout: 20_000 });
    } finally {
      await page.keyboard.up("w");
    }
    // what is in front of you is looked up every third frame
    await page.evaluate(async () => {
      for (let i = 0; i < 4; i++) await new Promise((next) => requestAnimationFrame(next));
    });
    expect(await label.count()).toBe(1);
  }).toPass({ timeout: 60_000 });
};

test.describe("the room", () => {
  test("draws a webgl scene rather than a pile of dom", async ({ page }) => {
    await openRoom(page);
    expect(
      await page.evaluate(() => {
        const canvas = document.querySelector("canvas");
        return !!(canvas?.getContext("webgl2") || canvas?.getContext("webgl"));
      }),
    ).toBe(true);
    // the old renderer built a div per sleeve; the new one builds none
    expect(await page.locator("[data-canon-room] [class*=sleeve]").count()).toBe(0);
  });

  test("walks, and the reticle finds what you walk up to", async ({ page }) => {
    await openRoom(page);
    await expect(page.locator("[class*=aimLabel]")).toHaveCount(0);
    await walkUntilAimed(page);
    await expect(page.locator("[class*=aimLabel]")).toBeVisible();
  });

  test("can be looked around with the keyboard alone", async ({ page }) => {
    // there is no pointer on a keyboard, and a reticle you cannot aim is a
    // room you cannot use: the arrows have to turn your head
    await openRoom(page);
    await walkUntilAimed(page);
    const facing = await page.locator("[class*=aimLabel]").innerText();

    await page.keyboard.down("ArrowRight");
    await expect
      .poll(async () => {
        const label = page.locator("[class*=aimLabel]");
        return (await label.count()) === 0 ? "" : await label.innerText();
      })
      .not.toBe(facing);
    await page.keyboard.up("ArrowRight");
  });

  test("the capsule opens in the room instead of throwing you out", async ({ page }) => {
    await openRoom(page);
    // walked to from the list: steering at it was the only way, and a slow
    // frame could turn you straight past it
    await page.getByLabel("walk to").hover();
    await page.getByLabel("walk to").selectOption("the capsule");
    await expect(page.locator("[class*=aimLabel]")).toContainText("the capsule", { timeout: 20_000 });
    await page.keyboard.press("e");
    const card = page.getByRole("dialog", { name: "the capsule" });
    await expect(card).toBeVisible();
    await expect(page.locator("[data-canon-room]")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(card).toHaveCount(0);
    await expect(page.locator("[data-canon-room]")).toHaveCount(1);
  });

  test("hangs the piece that changed you most over the fireplace, with its why", async ({ page }) => {
    await openRoom(page);
    await page.keyboard.press("5");
    await expect(page.locator("[class*=now]")).toHaveText("the fireplace", { timeout: 20_000 });
    // the first of the changed-me tier, framed over the mantel
    await expect(page.locator("[class*=aimLabel]")).toContainText("making of gta 1, 1996");
    await page.keyboard.press("e");
    await expect(page.getByRole("dialog").getByText("proof that world-changing things start scrappy and small.").first()).toBeVisible();
  });

  test("walks you to the set, and it says what it is for", async ({ page }) => {
    await openRoom(page);
    await page.keyboard.press("6");
    await expect(page.locator("[class*=aimLabel]")).toContainText("the television", { timeout: 20_000 });
    await expect(page.locator("[class*=now]")).toHaveText("the set");
  });

  test("walks you to a shelf you pick from the list, or by its number", async ({ page }) => {
    // the list is laid out along the top where there is the width for it, and shut up in a box where there is not
    await page.setViewportSize({ width: 1440, height: 810 });
    await openRoom(page);
    const badge = page.locator("[class*=now]");
    const shelves = page.getByRole("navigation", { name: "places in the room" });

    await shelves.getByRole("button", { name: /the good shelf/ }).click();
    // you arrive facing it: the reticle is on one of its cases, and the badge says where you are
    await expect(badge).toHaveText("the good shelf", { timeout: 20_000 });
    await expect(page.locator("[class*=aimLabel]")).toBeVisible();

    await page.keyboard.press("1");
    await expect(badge).toHaveText("the ones that changed me", { timeout: 20_000 });
    await expect(shelves.getByRole("button", { name: /the ones that changed me/ })).toHaveAttribute(
      "aria-current",
      "location",
    );
  });

  test("takes something off the shelf and shows its why", async ({ page }) => {
    await openRoom(page);
    await walkUntilAimed(page);
    await page.keyboard.press("e");
    const card = page.getByRole("dialog");
    await expect(card).toBeVisible();
    // its why, on the band, and where to find it: neither is on the back of anything
    await expect(card.locator("[data-part=why]")).toBeVisible();
    await expect(card.getByRole("link", { name: /\S/ }).first()).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(card).toHaveCount(0);
  });

  test("a piece taken and put back quickly leaves nothing in the way", async ({ page }) => {
    // it is on its way for a moment both ways, and a second press can come before it has got there
    await openRoom(page);
    await page.keyboard.press("1");
    const label = page.locator("[class*=aimLabel]");
    await expect(label).toBeVisible({ timeout: 20_000 });
    const card = page.getByRole("dialog");
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press("e");
      await page.keyboard.press("Escape");
    }
    await expect(card).toHaveCount(0);
    // it is back, and only then is there nothing of it on the page
    await expect(page.locator("[data-canon-room] [data-part=why]")).toHaveCount(0);
    await expect(label).toBeVisible();
    await page.keyboard.press("e");
    await expect(card).toBeVisible();
    // your hands are full: the piece has the keyboard and the boards do not
    expect(await page.evaluate(() => !!document.activeElement?.closest("[role=dialog]"))).toBe(true);
    await expect(page.locator("[class*=hudTop]")).toHaveAttribute("inert", "");
  });

  test("rings what has the keyboard for tab, and not for walking", async ({ page }) => {
    await openRoom(page);
    const out = page.getByRole("button", { name: "let yourself out" });
    const ring = () => out.evaluate((el) => getComputedStyle(el).outlineStyle);
    await expect(out).toBeFocused();
    await page.keyboard.press("w");
    expect(await ring()).toBe("none");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await expect(out).toBeFocused();
    expect(await ring()).toBe("solid");
  });

  test("a switch says what it is at", async ({ page }) => {
    await openRoom(page);
    const tracing = page.getByRole("button", { name: /ray tracing/ });
    await expect(tracing).toHaveText(/off$/);
    await tracing.click();
    await expect(tracing).toHaveText(/on$/);
  });

  test("keeps keyboard focus inside the room, and gives it back on leaving", async ({ page }) => {
    // eight tabs, each asked where it landed, and a frame or two drawn for every one: a slow machine needs more than five minutes
    test.setTimeout(600_000);
    await openRoom(page);
    // the canon behind the room is switched off while you are inside
    await expect(page.locator("main")).toHaveAttribute("inert", "");

    // and tab never lands on anything outside the room
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press("Tab");
      const where = await page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return "body";
        return el.closest("[data-canon-room]") ? "room" : `ESCAPED: ${el.tagName}`;
      });
      expect(where).not.toContain("ESCAPED");
    }

    await page.getByRole("button", { name: "let yourself out" }).click();
    await expect(page.getByRole("button", { name: "step into the room" })).toBeFocused();
  });

  test("has a list escape hatch", async ({ page }) => {
    await openRoom(page);
    await page.getByRole("button", { name: "read it as a list" }).click();
    await expect(page.locator("[data-canon-room]")).toHaveCount(0);
    await expect(page.getByText("same shelves, read as a list.")).toBeVisible();
    // and it is the list you land on, not whichever view was behind the room
    await expect(page).toHaveURL(/view=list/);
    await expect(page.getByRole("region", { name: /the ones that changed me/ })).toBeVisible();
  });

  test("the room's code is not downloaded until someone asks for it", async ({ page }) => {
    // three.js used to ride in the first load of every canon page
    const scripts: Promise<string>[] = [];
    page.on("response", (res) => {
      if (res.url().endsWith(".js")) scripts.push(res.text().catch(() => ""));
    });
    const hasRenderer = async () =>
      (await Promise.all(scripts)).some((body) => body.includes("WebGLRenderer"));

    await page.goto("/tumelo");
    await page.waitForLoadState("networkidle");
    expect(await hasRenderer()).toBe(false);

    await page.getByRole("button", { name: "step into the room" }).click();
    await expect(page.getByRole("button", { name: "let yourself out" })).toBeVisible();
    expect(await hasRenderer()).toBe(true);
  });
});

test.describe("walking to a place on the list", () => {
  test("the set leaves you somewhere you can walk away from", async ({ page }) => {
    // it used to stand you between the sofa and the table, held by both
    await openRoom(page);
    await page.getByLabel("walk to").hover();
    await page.getByLabel("walk to").selectOption("the set");
    await expect(page.locator("[class*=aimLabel]")).toContainText("sit down and watch", { timeout: 20_000 });
    await page.keyboard.down("s");
    await page.keyboard.down("d");
    await expect(page.locator("[class*=now]")).not.toHaveText("the set", { timeout: 20_000 });
    await page.keyboard.up("s");
    await page.keyboard.up("d");
  });

  test("a browser shortcut is not a step", async ({ page }) => {
    await openRoom(page);
    const toggle = page.getByRole("button", { name: /ray tracing/ });
    await page.keyboard.press("Control+p");
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
  });
});

test.describe("the graphics being taken away", () => {
  test("the room comes back when they do", async ({ page }) => {
    // it used to stay black for the rest of the visit, saying it could not be drawn
    await openRoom(page);
    await page.evaluate(() => {
      const canvas = document.querySelector<HTMLCanvasElement>("[data-canon-room] canvas")!;
      const lose = canvas.getContext("webgl2")!.getExtension("WEBGL_lose_context")!;
      lose.loseContext();
      setTimeout(() => lose.restoreContext(), 500);
    });
    await expect(curtain(page)).toHaveCount(1);
    await expect(curtain(page)).toHaveCount(0, { timeout: 120_000 });
    await expect(page.getByText("would not draw the room")).toHaveCount(0);
    await walkUntilAimed(page);
  });
});

test.describe("with no room to be seen", () => {
  /** everything tab stops at in here, once round, by what it is called */
  const stops = async (page: Page) => {
    const names: string[] = [];
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press("Tab");
      const name = await page.evaluate(() => {
        const at = document.activeElement;
        return at?.matches("[data-canon-room] *") ? (at.getAttribute("aria-label") ?? at.textContent ?? "") : "";
      });
      if (names.includes(name)) break;
      if (name) names.push(name);
    }
    return names.sort();
  };
  const blind = (page: Page) =>
    page.addInitScript(() => {
      HTMLCanvasElement.prototype.getContext = () => null;
    });
  const stepIn = async (page: Page) => {
    await page.goto("/tumelo");
    await page.getByRole("button", { name: "step into the room" }).click();
    await expect(page.getByRole("button", { name: "let yourself out" })).toBeFocused();
  };

  test("what you steer it with is not there to be pressed, by tab or by its keys", async ({ page }) => {
    await blind(page);
    await stepIn(page);
    await expect(page.getByText("this browser would not draw the room.")).toBeVisible();
    // the keys of the television, of a shelf, of rearranging, of ray tracing
    for (const key of ["t", "1", "r", "p", "]"]) await page.keyboard.press(key);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(await stops(page)).toEqual(["let yourself outesc", "read it as a list instead", "where you keep it"]);
    await expect(page.getByRole("group", { includeHidden: true, name: "rearranging the room" })).toHaveCount(0);
    await expect(page.getByRole("group", { includeHidden: true, name: "the television" })).toContainText("turn the set on");
    await page.getByRole("button", { name: "let yourself out" }).focus();
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-canon-room]")).toHaveCount(0);
  });

  test("nor while it is still being carried in", async ({ page }) => {
    // the furniture never comes
    await page.route("**/room/models/**", () => {});
    await stepIn(page);
    await page.keyboard.press("t");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(await stops(page)).toEqual(["let yourself outesc", "where you keep it"]);
    await expect(curtain(page)).toHaveCount(1);
  });

  test("of two with the same link, the one that was put somewhere is still that one when the other has gone", async ({ page, context }) => {
    const place = { x: -300, y: 290, z: -300, rot: 0, mount: "stand" };
    await page.addInitScript((place) => {
      const twice = (id: string) => ({ work: { id: `draft-${id}`, kind: "other", title: `the ${id} of them`, url: "https://example.com/twice", runtime: "—" }, why: "it is.", weight: 2, highlighted: false });
      localStorage.setItem("canon:drafts:tumelo", JSON.stringify([twice("first"), twice("second")]));
      localStorage.setItem("canon:room:tumelo:den", JSON.stringify({ furniture: {}, pieces: { "https://example.com/twice 2": place } }));
      // how often the room is written down from here on
      const { setItem } = Storage.prototype;
      Storage.prototype.setItem = function (key, value) {
        if (key.startsWith("canon:room:")) document.body.dataset.written = String(Number(document.body.dataset.written ?? 0) + 1);
        setItem.call(this, key, value);
      };
    }, place);
    await blind(page);
    await stepIn(page);
    expect((await moved(page)).pieces).toEqual({ "https://example.com/twice 2": place });
    const elsewhere = await context.newPage();
    await elsewhere.goto("/tumelo");
    await elsewhere.getByRole("button", { name: "remove the first of them" }).click();
    // there is only the one of it now, and it goes by the link and no number, in what the next visit will read as well
    await expect.poll(async () => (await moved(page)).pieces).toEqual({ "https://example.com/twice": place });
    // once, and not again for whatever else happens in there
    await page.keyboard.press("w");
    await elsewhere.getByRole("button", { name: "+ add a link" }).click();
    const form = elsewhere.getByRole("dialog", { name: "add something to the shelves" });
    await form.getByLabel("paste a link,").fill("https://example.com/another");
    await form.getByLabel("what it is called").fill("another");
    await form.getByLabel("and say why.").fill("because.");
    await form.getByRole("button", { name: "put it on the shelf" }).click();
    await expect(form).toHaveCount(0);
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => document.body.dataset.written)).toBe("1");
  });

  test("a link pasted there says where it went, and that is one press away", async ({ page }) => {
    await blind(page);
    await stepIn(page);
    await expect(page.getByText("everything in it is on the list as well, and you can add a link there too.").first()).toBeVisible();
    await page.evaluate(() => {
      const data = new DataTransfer();
      data.setData("text/plain", "https://example.com/pasted");
      document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true }));
    });
    const form = page.getByRole("dialog", { name: "add something to the shelves" });
    await form.getByLabel("what it is called").fill("pasted in the dark");
    await form.getByLabel("and say why.").fill("because it was to hand.");
    await form.getByRole("button", { name: "put it in the room" }).click();
    await expect(form).toHaveCount(0);
    await expect(page.getByText("“pasted in the dark” is kept on this device. it is at the end of the list.").first()).toBeVisible();
    await expect(page.getByText(/on its shelf/)).toHaveCount(0);
    await page.getByRole("button", { name: "see it on the list" }).click();
    await expect(page).toHaveURL(/view=list/);
    await expect(page.getByRole("region", { name: "on this device" }).getByRole("link", { name: "pasted in the dark" })).toBeInViewport();
  });
});

test.describe("the mouse", () => {
  test("clicking in the room never takes the cursor away", async ({ page }) => {
    // the first click anywhere used to capture the pointer: the cursor vanished
    await openRoom(page);
    const view = page.viewportSize()!;
    await page.mouse.click(view.width / 2, view.height / 3);
    expect(await page.evaluate(() => document.pointerLockElement)).toBeNull();
  });

  test("points at something, says what it is, and a click takes it", async ({ page }) => {
    await openRoom(page);
    await page.keyboard.press("1");
    await expect(page.locator("[class*=now]")).toHaveText("the ones that changed me", { timeout: 20_000 });
    const view = page.viewportSize()!;
    await page.mouse.move(view.width / 2, view.height / 2);
    await expect(page.locator("[class*=aimLabel]")).toContainText("click take it off the shelf");
    await page.mouse.click(view.width / 2, view.height / 2);
    await expect(page.getByRole("dialog").locator("[data-part=why]")).toBeVisible();
  });

  test("a drag turns your head, and takes nothing", async ({ page }) => {
    await openRoom(page);
    await page.keyboard.press("1");
    await expect(page.locator("[class*=now]")).toHaveText("the ones that changed me", { timeout: 20_000 });
    const view = page.viewportSize()!;
    await page.mouse.move(view.width / 2, view.height / 2);
    await page.mouse.down();
    await page.mouse.move(view.width / 2 + 160, view.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(await page.evaluate(() => document.pointerLockElement)).toBeNull();
  });
});

test.describe("watching and leaving", () => {
  test("the screen fills the view, and esc unwinds one layer at a time", async ({ page }) => {
    await openRoom(page);
    await page.getByRole("button", { name: "watch", exact: false }).first().click();
    const theatre = page.getByRole("dialog", { name: /watching/ });
    await expect(theatre).toBeVisible();
    const frame = theatre.locator("iframe");
    const view = page.viewportSize()!;
    // "much bigger" is the requirement: the screen has to dominate the viewport.
    // polled, because it switches on like a tube — a line first, then the picture
    await expect
      .poll(async () => (await frame.boundingBox())?.width ?? 0)
      .toBeGreaterThan(view.width * 0.6);

    await page.keyboard.press("Escape");
    await expect(theatre).toHaveCount(0);
    await expect(page.getByRole("button", { name: "let yourself out" })).toBeVisible();

    // one straight after it would still be about the screen, and not the way out of the room
    await page.waitForTimeout(600);
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-canon-room]")).toHaveCount(0);
  });

  test("the big screen keeps the keyboard with it", async ({ page }) => {
    // it opened with focus left behind it, and tab walked the hud underneath
    await openRoom(page);
    await page.keyboard.press("t");
    const theatre = page.getByRole("dialog", { name: /watching/ });
    await expect(theatre.getByRole("button", { name: "back to the room" })).toBeFocused();
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press("Tab");
      const inside = await page.evaluate(() => {
        const el = document.activeElement;
        return !el || el === document.body || !!el.closest("[role=dialog]") || el.tagName === "IFRAME";
      });
      expect(inside).toBe(true);
    }
  });

  test("you can change building without leaving", async ({ page }) => {
    await openRoom(page);
    await expect(page.locator("[data-venue=den]")).toHaveCount(1);
    await page.getByLabel("where you keep it").selectOption("vault");
    await expect(page.locator("[data-venue=vault]")).toHaveCount(1);
    // until the vault is built there is nowhere in it to walk to, and the list of places is not there to be seen
    await expect(page.getByLabel("walk to")).toBeHidden();
    await expect(curtain(page)).toHaveCount(0, { timeout: 120_000 });
    // the shelves are renamed in the vocabulary of the building
    await expect(page.getByLabel("walk to")).toBeVisible();
    await expect(page.getByLabel("walk to")).toContainText("sealed");
  });

  test("unmuting changes the sound, not the video", async ({ page }) => {
    // the sound used to be part of the address: asking for it loaded the player again, from the start
    await openRoom(page);
    await page.keyboard.press("t");
    const frame = page.getByRole("dialog", { name: /watching/ }).locator("iframe");
    const address = await frame.getAttribute("src");
    await frame.evaluate((el) => el.setAttribute("data-same", "yes"));
    await page.getByRole("region", { name: "the player" }).getByRole("button", { name: "unmute" }).click();
    await expect(page.getByRole("region", { name: "the player" }).getByRole("button", { name: "🔊 mute" })).toBeVisible();
    await expect(frame).toHaveAttribute("data-same", "yes");
    await expect(frame).toHaveAttribute("src", address!);
  });

  test("the start menu on the big screen tunes to any channel", async ({ page }) => {
    await openRoom(page);
    await page.keyboard.press("t");
    const set = page.getByRole("dialog", { name: /watching/ });
    await set.getByRole("button", { name: "start" }).click();
    await set.getByRole("navigation", { name: "channels" }).getByRole("button", { name: /CH 03/ }).click();
    await expect(set.getByRole("region", { name: "the player" })).toContainText("CH 03");
    // and the window's close button is a way back to the room
    await set.getByRole("button", { name: "close the player" }).click();
    await expect(set).toHaveCount(0);
    await expect(page.getByRole("button", { name: "let yourself out" })).toBeVisible();
  });

  test("coming back from the big screen leaves you where you were", async ({ page }) => {
    // it used to tear the whole room down and rebuild it at the door
    await openRoom(page);
    await walkUntilAimed(page);
    const facing = await page.locator("[class*=aimLabel]").innerText();

    await page.keyboard.press("t");
    await expect(page.getByRole("dialog", { name: /watching/ })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: /watching/ })).toHaveCount(0);

    await page.waitForTimeout(1500);
    expect(await page.locator("[class*=aimLabel]").innerText()).toBe(facing);
  });

  test("a focused button answers to enter", async ({ page }) => {
    // enter used to be swallowed as "take it off the shelf" wherever focus was
    await openRoom(page);
    await expect(page.getByRole("button", { name: "let yourself out" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("[data-canon-room]")).toHaveCount(0);
  });

  test("leaving is always one obvious control away", async ({ page }) => {
    await openRoom(page);
    const exit = page.getByRole("button", { name: "let yourself out" });
    await expect(exit).toBeFocused();
    await expect(exit).toContainText("esc");
    await exit.click();
    await expect(page.locator("[data-canon-room]")).toHaveCount(0);
  });
});

test.describe("ray tracing", () => {
  test("stand still and the room develops; a step hands it back", async ({ page }) => {
    /* The path tracer's shader is one of the largest a browser compiles, and a
       software rasteriser compiles it on the main thread in tens of seconds.
       The assertions are the same as on a graphics card; the patience is not. */
    test.setTimeout(480_000);
    await openRoom(page);
    const toggle = page.getByRole("button", { name: /ray tracing/ });
    // a software rasteriser starts with it off: the tracer is seconds a frame there
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await page.keyboard.press("p");
    await expect(toggle).toHaveAttribute("aria-pressed", "true");

    const print = page.locator("[data-canon-room] [class*=print]").first();
    await expect(print).toContainText("developing", { timeout: 120_000 });
    // the first step puts the raster frame back, and the print away
    await page.keyboard.down("w");
    await expect(page.locator("[data-canon-room] [class*=print]")).toHaveCount(0, { timeout: 120_000 });
    await page.keyboard.up("w");

    // and switched off, standing still is only standing still
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await page.waitForTimeout(3000);
    await expect(page.locator("[data-canon-room] [class*=print]")).toHaveCount(0);
  });
});

test.describe("with less motion asked for", () => {
  test.use({ reducedMotion: "reduce" });

  test("picking a place still takes you there", async ({ page }) => {
    // with reduced motion there is no walk: a separate path puts you there on
    // the next frame, and a separate path is one that can quietly break
    await openRoom(page);
    await page.keyboard.press("3");
    await expect(page.locator("[class*=now]")).toHaveText("the good shelf", { timeout: 20_000 });
  });
});

test.describe("on a touch screen", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("the controls keep clear of the stick", async ({ page }) => {
    // the stick used to sit on top of the four step buttons
    await openRoom(page);
    const stick = await page.locator("[class*=stick]").boundingBox();
    expect(stick).not.toBeNull();
    const controls = page.locator("[class*=hudBot] button, [class*=hudBot] select");
    const count = await controls.count();
    expect(count).toBeGreaterThan(0);
    for (let i = 0; i < count; i++) {
      const box = await controls.nth(i).boundingBox();
      if (!box) continue;
      const overlaps =
        box.x < stick!.x + stick!.width &&
        box.x + box.width > stick!.x &&
        box.y < stick!.y + stick!.height &&
        box.y + box.height > stick!.y;
      expect(overlaps, `control ${i} sits under the stick`).toBe(false);
    }
  });

  test("the stick is under your thumb, with the set off and on", async ({ page }) => {
    // the controls' row lay over it, mostly empty, and took every touch meant for it
    await openRoom(page);
    const underThumb = () =>
      page.evaluate(() => {
        const stick = document.querySelector("[class*=stick]")!;
        const box = stick.getBoundingClientRect();
        return [0.15, 0.5, 0.85].map((down) =>
          stick.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height * down)),
        );
      });
    expect(await underThumb()).toEqual([true, true, true]);
    await page.getByRole("button", { name: "turn the set on" }).click();
    await expect(page.getByRole("button", { name: "turn the set off" })).toBeVisible();
    expect(await underThumb()).toEqual([true, true, true]);
  });

  test("a tap takes one thing, and what it opens stays open", async ({ page }) => {
    // the finger coming up opened the card, and the click after it turned the card over
    await openRoom(page);
    // on a phone the places are a list to choose from
    await page.getByLabel("walk to").selectOption("the ones that changed me");
    await expect(page.locator("[class*=aimLabel]")).toBeVisible({ timeout: 20_000 });
    const view = page.viewportSize()!;
    await page.touchscreen.tap(view.width / 2, view.height / 2);
    const card = page.getByRole("dialog");
    await expect(card).toBeVisible();
    // the tap that opened it is spent: it does not go on to put it back
    await page.waitForTimeout(600);
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: "put it back" }).tap();
    await expect(card).toHaveCount(0);
  });

  test("the caption is a button, clear of the pad", async ({ page }) => {
    // one thumb walks and the other takes: neither may land on what is the other's
    await openRoom(page);
    await page.getByLabel("walk to").selectOption("the ones that changed me");
    const caption = page.locator("[class*=aimLabel]");
    await expect(caption).toBeVisible({ timeout: 20_000 });
    const [pad, label] = [await page.locator("[class*=stick]").boundingBox(), await caption.boundingBox()];
    expect(label!.x).toBeGreaterThan(pad!.x + pad!.width);
    expect(label!.x + label!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    await caption.tap();
    await expect(page.getByRole("dialog")).toBeVisible();
  });
});

/* ---------- arranging it ---------- */

const card = (page: Page) => page.locator("[class*=aimLabel]");
const inArms = (page: Page) => page.getByRole("group", { name: "what is in your arms" });
/** what this browser has kept of the den, by what was moved in it */
const moved = (page: Page) =>
  page.evaluate(() => {
    const kept = JSON.parse(localStorage.getItem("canon:room:tumelo:den") ?? "{}") as { furniture?: object; pieces?: object };
    return { furniture: kept.furniture ?? {}, pieces: kept.pieces ?? {} } as {
      furniture: Record<string, { x: number; z: number; rot: number }>;
      pieces: Record<string, { mount: string; on?: string; x: number; z: number }>;
    };
  });
/** walk to one of the places in the room, and stop */
const walkTo = async (page: Page, name: string, number: string) => {
  await page.keyboard.press(number);
  await expect(page.locator("[class*=now]")).toHaveText(name, { timeout: 20_000 });
};
const add = async (page: Page, title: string, url = "https://example.com/added-in-the-room") => {
  const form = page.getByRole("dialog", { name: "add something to the shelves" });
  await form.getByLabel("paste a link,").fill(url);
  await form.getByLabel("what it is called").fill(title);
  await form.getByLabel("and say why.").fill("because it belongs in here.");
  await form.getByRole("radio").nth(1).check({ force: true });
  await form.getByRole("button", { name: "put it in the room" }).click();
  await expect(form).toHaveCount(0);
};
/** look about, from the middle of the view, until the room says something */
const lookUntil = async (page: Page, key: string, says: RegExp) => {
  await expect(async () => {
    await page.keyboard.press(key, { delay: 60 });
    await page.evaluate(async () => {
      for (let i = 0; i < 4; i++) await new Promise((next) => requestAnimationFrame(next));
    });
    await expect(card(page)).toContainText(says, { timeout: 300 });
  }).toPass({ timeout: 90_000 });
};

test.describe("arranging the room", () => {
  test("something added in the room is in your arms, goes where you put it, and is there when you come back", async ({ page }) => {
    // the room is built and walked twice over. on ci's slower machines that is all of the usual five minutes
    test.setTimeout(600_000);
    await openRoom(page);
    await walkTo(page, "played to death", "2");
    await page.keyboard.press("8");
    await expect(card(page)).toContainText("the noticeboard", { timeout: 20_000 });
    await page.keyboard.press("e");
    await add(page, "a thing of mine");
    // no curtain: the room is still there, and it is out in front of you
    await expect(curtain(page)).toHaveCount(0);
    await expect(inArms(page)).toBeVisible();
    await expect(card(page)).toContainText("a thing of mine");

    await lookUntil(page, "ArrowDown", /stand it here/);
    await page.keyboard.press("e");
    await expect(inArms(page)).toHaveCount(0);
    await expect(page.getByText(/it is on the floor\. it is kept in this browser\. only you see it there\./).first()).toBeVisible();
    const place = (await moved(page)).pieces["https://example.com/added-in-the-room"];
    expect(place?.mount).toBe("stand");
    await expect(curtain(page)).toHaveCount(0);

    await page.getByRole("button", { name: "let yourself out" }).click();
    await openRoom(page);
    // coming back to it, it is not to be taken for how whoever's canon it is has the room
    await expect(page.getByText("some of it is where you moved it, and only you see that.").first()).toBeAttached();
    expect((await moved(page)).pieces["https://example.com/added-in-the-room"]).toEqual(place);
    // and it is in the room, and not only in what is kept: it can be walked up to and picked up again
    await page.keyboard.press("8");
    await expect(page.locator("[class*=now]")).toHaveText("the noticeboard", { timeout: 20_000 });
    await lookUntil(page, "ArrowDown", /a thing of mine/);
  });

  test("a pasted link opens the form, and esc puts what came of it on its shelf", async ({ page }) => {
    await openRoom(page);
    await page.evaluate(() => {
      const data = new DataTransfer();
      data.setData("text/plain", "have you seen this? https://example.com/pasted");
      document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true }));
    });
    const form = page.getByRole("dialog", { name: "add something to the shelves" });
    await expect(form.getByLabel("paste a link,")).toHaveValue("https://example.com/pasted");
    await add(page, "pasted in", "https://example.com/pasted");
    await expect(inArms(page).getByRole("button", { name: /put it on its shelf/ })).toBeVisible();
    // twice, the way people do
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(inArms(page)).toHaveCount(0);
    // still in the room, with nothing moved in it, and the piece kept
    await expect(page.locator("[data-canon-room]")).toHaveCount(1);
    expect((await moved(page)).pieces).toEqual({});
    expect(await page.evaluate(() => localStorage.getItem("canon:drafts:tumelo"))).toContain("pasted in");
  });

  test("one of yours goes on whichever shelf you put it on, and that is what it says about it", async ({ page }) => {
    await openRoom(page);
    await page.evaluate(() => {
      const data = new DataTransfer();
      data.setData("text/plain", "https://example.com/changed-its-mind");
      document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true }));
    });
    await add(page, "changed its mind", "https://example.com/changed-its-mind");
    const weight = () =>
      page.evaluate(() => (JSON.parse(localStorage.getItem("canon:drafts:tumelo")!) as { weight: number }[]).map((d) => d.weight));
    expect(await weight()).toEqual([2]);

    await page.keyboard.press("1");
    await expect(card(page)).toContainText("put it at the end of the ones that changed me", { timeout: 20_000 });
    await page.keyboard.press("e");
    await expect(inArms(page)).toHaveCount(0);
    expect(await weight()).toEqual([3]);
    await expect(page.getByText("it is on the ones that changed me, at the end.").first()).toBeVisible();
    // on the shelf, and nowhere else in the room, with no curtain in between
    expect((await moved(page)).pieces).toEqual({});
    await expect(curtain(page)).toHaveCount(0);
    // six do not go in a row there, so it is at the end of the lower of two
    const view = page.viewportSize()!;
    await page.mouse.move(view.width / 2 + 145, view.height / 2 + 110);
    await expect(card(page)).toContainText("changed its mind", { timeout: 60_000 });
  });

  test("the same link a second time is another piece, and it is that one that goes where it is put", async ({ page }) => {
    // the first of them is on the good shelf already
    await page.addInitScript(() => {
      const work = { id: "draft-first", kind: "other", title: "the first of them", url: "https://example.com/twice", runtime: "—" };
      const first = { work, why: "it was here before.", weight: 2, highlighted: false };
      if (!localStorage.getItem("canon:drafts:tumelo")) localStorage.setItem("canon:drafts:tumelo", JSON.stringify([first]));
    });
    await openRoom(page);
    await page.evaluate(() => {
      const data = new DataTransfer();
      data.setData("text/plain", "https://example.com/twice");
      document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true }));
    });
    await add(page, "the second of them", "https://example.com/twice");
    await page.keyboard.press("4");
    await expect(card(page)).toContainText(/put it (on|at the end of) “odds and ends”/, { timeout: 20_000 });
    await page.keyboard.press("e");
    await expect(inArms(page)).toHaveCount(0);
    const drafts = await page.evaluate(() => JSON.parse(localStorage.getItem("canon:drafts:tumelo")!) as { work: { title: string }; weight: number }[]);
    expect(Object.fromEntries(drafts.map((d) => [d.work.title, d.weight]))).toEqual({ "the first of them": 2, "the second of them": 1 });
  });

  test("furniture can be moved by the keyboard alone, turned, and is there when you come back", async ({ page }) => {
    await openRoom(page);
    await walkTo(page, "the capsule", "7");
    await page.keyboard.press("r");
    await expect(page.getByRole("group", { name: "rearranging the room" })).toBeVisible();
    await expect(card(page)).toContainText("pick it up", { timeout: 20_000 });
    await expect(card(page)).toContainText("the capsule");
    await page.keyboard.press("e");
    await expect(inArms(page)).toBeVisible();

    // back with it, away from the wall, and round
    await page.keyboard.down("s");
    await page.waitForTimeout(1200);
    await page.keyboard.up("s");
    await page.keyboard.press("]");
    await page.keyboard.press("]");
    await expect(card(page)).toContainText("put it down", { timeout: 20_000 });
    await page.keyboard.press("e");
    await expect(inArms(page)).toHaveCount(0);
    const stood = (await moved(page)).furniture["capsule"]!;
    expect(stood).toBeTruthy();

    // one esc leaves off rearranging, and only the next leaves the room
    await page.keyboard.press("Escape");
    await expect(page.getByRole("group", { name: "rearranging the room" })).toHaveCount(0);
    await expect(page.locator("[data-canon-room]")).toHaveCount(1);
    await page.waitForTimeout(600);
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-canon-room]")).toHaveCount(0);

    await openRoom(page);
    // where it is walked to is where it is now
    await page.keyboard.press("7");
    await expect(card(page)).toContainText("the capsule", { timeout: 20_000 });
    expect((await moved(page)).furniture["capsule"]).toEqual(stood);
  });

  test("a thing will not go where it does not fit, and says why; esc puts it back", async ({ page }) => {
    await openRoom(page);
    await walkTo(page, "the capsule", "7");
    await page.keyboard.press("r");
    await expect(card(page)).toContainText("pick it up", { timeout: 20_000 });
    await page.keyboard.press("e");
    // round to the bookcase beside it, with it still in your arms
    await lookUntil(page, "ArrowRight", /there is a bookcase there|nobody could get to|it would hide/);
    await expect(inArms(page).getByRole("button", { name: /put it down/ })).toHaveAttribute("aria-disabled", "true");
    await page.keyboard.press("e");
    await expect(inArms(page)).toBeVisible();
    expect((await moved(page)).furniture).toEqual({});
    await page.keyboard.press("Escape");
    await expect(inArms(page)).toHaveCount(0);
    await expect(page.getByText("the capsule is back where it was.").first()).toBeVisible();
    expect((await moved(page)).furniture).toEqual({});
  });

  test("a piece moved from the sleeve, and then everything put back, and back again", async ({ page }) => {
    await openRoom(page);
    await walkTo(page, "the fireplace", "5");
    await expect(card(page)).toContainText("making of gta 1, 1996");
    await page.keyboard.press("e");
    await page.getByRole("dialog").getByRole("button", { name: "put it somewhere else" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(inArms(page)).toBeVisible();
    // the frame it came out of would have it back; the floor is somewhere else
    await lookUntil(page, "ArrowDown", /stand it here/);
    await page.keyboard.press("e");
    await expect(inArms(page)).toHaveCount(0);
    const had = await moved(page);
    expect(Object.keys(had.pieces)).toEqual(["https://www.youtube.com/watch?v=7vWSi44ZTSw"]);

    await page.keyboard.press("r");
    await page.getByRole("button", { name: "put it all back" }).click();
    expect((await moved(page)).pieces).toEqual({});
    // in its frame, and not only in what is kept
    await page.keyboard.press("1");
    await expect(card(page)).toContainText("porter robinson", { timeout: 20_000 });
    await page.keyboard.press("5");
    await expect(card(page)).toContainText("making of gta 1, 1996", { timeout: 20_000 });
    await page.getByRole("button", { name: "how you had it" }).click();
    expect(await moved(page)).toEqual(had);
  });

  test("somebody else's piece goes back on its own shelf and on no other", async ({ page }) => {
    await openRoom(page);
    await walkTo(page, "the ones that changed me", "1");
    await page.keyboard.press("r");
    await expect(card(page)).toContainText("pick it up", { timeout: 20_000 });
    await page.keyboard.press("e");
    await expect(card(page)).toContainText("put it back on the ones that changed me", { timeout: 20_000 });
    await page.keyboard.press("3");
    await expect(card(page)).toContainText("only tumelo can put it there", { timeout: 20_000 });
    await page.keyboard.press("e");
    await expect(inArms(page)).toBeVisible();
  });
});

test.describe("arranging it by touch", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("tap a thing, turn it, put it down, and it is kept", async ({ page }) => {
    await openRoom(page);
    await page.getByLabel("walk to").selectOption("the capsule");
    await expect(card(page)).toContainText("the capsule", { timeout: 20_000 });
    await page.getByRole("button", { name: "rearrange" }).tap();
    await expect(card(page)).toContainText("pick it up", { timeout: 20_000 });
    await card(page).tap();
    await expect(inArms(page)).toBeVisible();

    // the buttons are clear of the pad and of the card
    const boxes = await Promise.all([page.locator("[class*=stick]"), card(page), inArms(page)].map((it) => it.boundingBox()));
    for (const [i, a] of boxes.entries())
      for (const b of boxes.slice(i + 1))
        expect(a!.x + a!.width <= b!.x + 1 || b!.x + b!.width <= a!.x + 1 || a!.y + a!.height <= b!.y + 1 || b!.y + b!.height <= a!.y + 1).toBe(true);

    await page.getByRole("button", { name: "turn it to the left" }).tap();
    await expect(card(page)).toContainText("put it down", { timeout: 20_000 });
    await page.getByRole("button", { name: "put it down" }).tap();
    await expect(inArms(page)).toHaveCount(0);
    expect((await moved(page)).furniture["capsule"]).toBeTruthy();
  });
});
