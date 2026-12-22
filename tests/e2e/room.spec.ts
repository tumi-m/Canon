import { expect, test, type Page } from "@playwright/test";

const openRoom = async (page: Page) => {
  await page.goto("/tumelo");
  await page.getByRole("button", { name: "step into the room" }).click();
  await expect(page.getByRole("button", { name: "let yourself out" })).toBeVisible();
  // the curtain is up until the first frame has been drawn, and software gl
  // under parallel workers takes seconds to build what it is drawn with
  await expect(page.locator("[data-canon-room] [role=status]")).toHaveCount(0, { timeout: 60_000 });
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
    await page
      .getByRole("navigation", { name: "places in the room" })
      .getByRole("button", { name: /the capsule/ })
      .click();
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
    await page.getByRole("button", { name: /^the set/ }).click();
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
    await expect(page.locator("[data-canon-room] [role=status]")).toHaveCount(1);
    await expect(page.locator("[data-canon-room] [role=status]")).toHaveCount(0, { timeout: 60_000 });
    await expect(page.getByText("would not draw the room")).toHaveCount(0);
    await walkUntilAimed(page);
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
    // the shelves are renamed in the vocabulary of the building
    await expect(page.getByText("sealed").first()).toBeVisible();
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
    test.setTimeout(240_000);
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
