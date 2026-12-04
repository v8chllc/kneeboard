import { expect, test, type APIRequestContext, type BrowserContext, type Page, type Locator } from "@playwright/test";
import { Pool } from "pg";

import { previewPass, type TrackerSnapshot } from "../../src/domain";
import { localTestDatabaseUrl } from "../support/local-test-db";
import multiPageFixture from "../fixtures/simbrief/valid-multi-page.json";
import reservedIds from "../fixtures/simbrief/stub-map.json";
import { clearInbox, readOneLink } from "./mailpit";
import { registerSensitive } from "./privacy";

const PILOT_ID = "100001";
if (reservedIds[PILOT_ID] !== "valid-multi-page.json") throw new Error("Tracker fixture mapping changed");
const expectedRoute = [multiPageFixture.origin.icao_code, ...multiPageFixture.navlog.fix.map((fix) => fix.ident)];
const viewports = [
  { label: "phone", width: 390, height: 844 },
  { label: "tablet", width: 768, height: 1024 },
  { label: "desktop", width: 1440, height: 900 },
] as const;

async function actionColors(control: Locator) {
  return control.evaluate((element) => {
    const style = getComputedStyle(element);
    return { background: style.backgroundColor, border: style.borderColor, text: style.color };
  });
}

async function expectVisibleFocus(control: Locator) {
  const outline = await control.evaluate((element) => {
    const style = getComputedStyle(element);
    const color = style.outlineColor;
    let parent = element.parentElement;
    while (parent && getComputedStyle(parent).backgroundColor === "rgba(0, 0, 0, 0)") parent = parent.parentElement;
    const background = parent ? getComputedStyle(parent).backgroundColor : "";
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d")!;
    context.fillStyle = background;
    context.fillRect(0, 0, 1, 1);
    const before = Array.from(context.getImageData(0, 0, 1, 1).data);
    context.fillStyle = color;
    context.fillRect(0, 0, 1, 1);
    const after = Array.from(context.getImageData(0, 0, 1, 1).data);
    return { style: style.outlineStyle, width: parseFloat(style.outlineWidth), before, after };
  });
  expect(outline.style).not.toBe("none");
  expect(outline.width).toBeGreaterThan(0);
  expect(outline.after).not.toEqual(outline.before);
}

async function expectAviationType(page: Page) {
  expect(await page.locator("body").evaluate((element) => getComputedStyle(element).fontFamily)).not.toMatch(/Arial/i);
  for (const selector of [".tracker-keypad", ".tracker-lido", ".tracker-distance", ".tracker-slot", ".tracker-times dd"]) {
    const fonts = await page.locator(selector).evaluateAll((elements) => elements.map((element) => getComputedStyle(element).fontFamily));
    expect(fonts.length, selector).toBeGreaterThan(0);
    for (const font of fonts) expect(font, selector).toMatch(/monospace$/);
  }
}

async function renderedLines(element: Locator) {
  return element.evaluate((root) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const tops: number[] = [];
    while (walker.nextNode()) {
      if (!walker.currentNode.textContent?.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(walker.currentNode);
      for (const rect of range.getClientRects()) {
        if (rect.width > 0 && !tops.some((top) => Math.abs(top - rect.top) < 2)) tops.push(rect.top);
      }
    }
    return tops.length;
  });
}

async function expectAlignedColumns(page: Page) {
  for (const selector of [".tracker-slot", ".tracker-coordinates > :first-child", ".tracker-distance"]) {
    const positions = await page.locator(`li.tracker-row ${selector}`).evaluateAll((elements) =>
      elements.map((element) => {
        if (element.matches(".tracker-slot")) return element.getBoundingClientRect().left;
        const range = document.createRange();
        range.selectNodeContents(element);
        return range.getClientRects()[0].left;
      }));
    expect(positions.length, `AC-1 ${selector} rows measured`).toBeGreaterThan(1);
    expect.soft(Math.max(...positions) - Math.min(...positions), `AC-1 ${selector} left edges`).toBeLessThanOrEqual(1);
  }
}

async function expectTrackerLayout(page: Page, viewport: typeof viewports[number]) {
  await page.evaluate(() => window.scrollTo(0, 0));
  if (viewport.width >= 768) await expectAlignedColumns(page);
  if (viewport.width === 390) {
    expect.soft((await page.locator(".tracker-route-list h2").boundingBox())!.y, "AC-8 fresh route heading").toBeLessThanOrEqual(380);
    const rows = page.locator('li.tracker-row[data-state="pending"], li.tracker-row[data-state="queued"]');
    expect(await rows.count()).toBeGreaterThan(0);
    for (const row of await rows.all()) {
      const height = await row.evaluate((element) => {
        const rule = element.querySelector(".tracker-page-rule");
        const style = rule && getComputedStyle(rule);
        const ruleHeight = rule && style ? rule.getBoundingClientRect().height + parseFloat(style.marginTop) + parseFloat(style.marginBottom) : 0;
        return element.getBoundingClientRect().height - ruleHeight;
      });
      expect.soft(height, "AC-13 pending/queued phone row").toBeLessThanOrEqual(96);
    }
  }
}

async function expectHomeLayout(page: Page, viewport: typeof viewports[number], trackerFrame: { x: number; width: number }, trackerId: string) {
  const load = page.getByRole("button", { name: "Load latest OFP", exact: true });
  if (viewport.width === 390) {
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    const box = await load.boundingBox();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
  }
  const wideEntry = page.locator(`a[href="/trackers/${trackerId}"]`);
  const wideRoute = wideEntry.locator(".recent-load-route");
  const originalRoute = await wideRoute.textContent();
  const longRoute = ` · ${"A".repeat(65)} → KJFK`;
  await wideRoute.evaluate((element, text) => { element.textContent = text; }, longRoute);
  await expect(wideEntry).toHaveAccessibleName(new RegExp(`${"A".repeat(65)} → KJFK`));
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
  await wideRoute.evaluate((element, text) => { element.textContent = text; }, originalRoute);
  const frame = await page.locator("main > div").boundingBox();
  if (viewport.width >= 768) {
    expect.soft(Math.abs(frame!.x - trackerFrame.x), "AC-3 content left edge").toBeLessThanOrEqual(1);
    expect.soft(Math.abs(frame!.x + frame!.width - trackerFrame.x - trackerFrame.width), "AC-3 content right edge").toBeLessThanOrEqual(1);
    const links = page.getByRole("region", { name: "Recent OFP loads" }).getByRole("link");
    await expect(page.locator(`a[href="/trackers/${trackerId}"]`)).toBeVisible();
    await expect(links.first()).toBeVisible();
    for (const entry of await links.all()) {
      expect.soft(await renderedLines(entry), "AC-7 recent load lines").toBeLessThanOrEqual(2);
    }
    const entry = page.locator(`a[href="/trackers/${trackerId}"]`);
    await page.keyboard.press("Tab");
    await entry.focus();
    await expectVisibleFocus(entry);
    const flight = entry.locator(".recent-load-flight");
    const route = entry.locator(".recent-load-route");
    const original = await flight.textContent();
    const longFlight = "A".repeat(65);
    await flight.evaluate((element, text) => { element.textContent = text; }, longFlight);
    await expect(entry).toHaveAccessibleName(new RegExp(`${longFlight}.*KLAX → KJFK`));
    expect(await renderedLines(entry), "AC-7 long flight identifier").toBeLessThanOrEqual(2);
    const routeVisible = await route.evaluate((element) => {
      const text = document.createRange();
      text.selectNodeContents(element);
      const textBox = text.getBoundingClientRect();
      const routeBox = element.getBoundingClientRect();
      const entryBox = element.closest("a")!.getBoundingClientRect();
      return textBox.right <= routeBox.right + 0.5 && routeBox.left >= entryBox.left && routeBox.right <= entryBox.right;
    });
    expect(routeVisible, "airports visible beside a long flight identifier").toBe(true);
    await flight.evaluate((element, text) => { element.textContent = text; }, original);
  }
  if (viewport.width <= 768) expect.soft(await renderedLines(page.locator("h1")), "AC-9 home heading lines").toBeLessThanOrEqual(2);
  await expect(page.getByRole("textbox", { name: "Pilot ID" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Change", exact: true })).toBeVisible();
  await expect(page.locator(".pilot-id-summary-text strong")).toHaveText(PILOT_ID);
  expect(await renderedLines(page.locator(".pilot-id-summary-text")), "AC-6 summary lines").toBe(1);
  await load.focus();
  await expectVisibleFocus(load);
  await load.evaluate((element) => { (element as HTMLElement).style.outlineColor = "rgba(252, 211, 77, 0)"; });
  await expect(expectVisibleFocus(load)).rejects.toThrow();
  await load.evaluate((element) => { (element as HTMLElement).style.removeProperty("outline-color"); });
  const primary = await actionColors(load);
  const matching: string[] = [];
  for (const button of await page.getByRole("button").all()) {
    if (JSON.stringify(await actionColors(button)) === JSON.stringify(primary)) matching.push(await button.innerText());
  }
  expect(matching, "AC-5 sole home primary action").toEqual(["Load latest OFP"]);
  const change = page.getByRole("button", { name: "Change", exact: true });
  await change.focus();
  await expectVisibleFocus(change);
  await page.keyboard.press("Enter");
  const pilotInput = page.getByRole("textbox", { name: "Pilot ID" });
  await expect(pilotInput).toBeFocused();
  await expectVisibleFocus(pilotInput);
  await page.getByRole("button", { name: "Save Pilot ID" }).click();
  await expect(change).toBeFocused();
  await change.click();
  let releaseSave!: () => void;
  const heldSave = new Promise<void>((resolve) => { releaseSave = resolve; });
  let saveIntercepted!: () => void;
  const intercepted = new Promise<void>((resolve) => { saveIntercepted = resolve; });
  const holdAction = async (route: import("@playwright/test").Route) => {
    if (route.request().method() === "POST") {
      saveIntercepted();
      await heldSave;
    }
    await route.continue();
  };
  await page.route("/", holdAction);
  await page.getByRole("button", { name: "Save Pilot ID" }).click();
  await intercepted;
  await load.focus();
  releaseSave();
  await expect(change).toBeVisible();
  await expect(load).toBeFocused();
  await page.unroute("/", holdAction);
  await page.reload();
}

async function expectNextFixNavigation(page: Page, pool: Pool, trackerId: string, email: string) {
  await page.setViewportSize({ width: 390, height: 844 });
  const next = page.locator('li.tracker-row[data-next="true"]');
  const jump = page.getByRole("button", { name: "Jump to next fix", exact: true });
  await expect(next).toHaveCount(1);
  await expect(next.locator(".tracker-next-label")).toHaveText("Next");
  await expect(next.getByRole("button", { name: "Save", exact: true })).toBeVisible();
  await expect(page.locator(".tracker-next-label")).toHaveCount(1);
  await expect(jump).toBeVisible();
  for (let count = 1; count <= 9; count += 1) {
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator('li.tracker-row[data-state="saved"]')).toHaveCount(count);
    if (count === 4) {
      // A new navigation reaches the persisted tracker at its natural top,
      // without carrying the scroll position of the Save interaction.
      await page.goto("/");
      await page.goto(`/trackers/${trackerId}`);
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      await expect(next).toHaveCount(1);
      await expect(next).not.toBeInViewport();
      const version = (await trackerRow(pool, trackerId, email)).version;
      await jump.click();
      await expect(next).toBeInViewport();
      await expect(next).toBeFocused();
      const box = await next.boundingBox();
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.y + box!.height).toBeLessThanOrEqual(844);
      expect((await trackerRow(pool, trackerId, email)).version).toBe(version);
    }
  }
  await page.locator('li.tracker-row[data-state="saved"]').first().getByRole("button", { name: "Pass", exact: true }).click();
  await expect(page.locator('li.tracker-row[data-state="passed"]')).toHaveCount(1);
  await expect(page.locator('li.tracker-row[data-state="saved"]')).toHaveCount(8);
  await expect(page.locator('li.tracker-row[data-state="pending"]')).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
  await expect(next).toHaveCount(0);
  await expect(page.locator(".tracker-next-label")).toHaveCount(0);
  await expect(jump).toHaveCount(0);
  console.log("JOURNEY next-fix label and focus navigation: pass");
}

async function expectUsableViewport(page: Page, width: number) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  for (const control of await page.locator("a:visible, button:visible, input:visible").all()) {
    const box = await control.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.height).toBeGreaterThanOrEqual(44);
    expect(box?.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width);
  }
}

async function expectTextContrast(page: Page, samples: readonly { text: string; surface: string }[]) {
  for (const sample of samples) {
    const colors = await page.evaluate(({ text, surface }) => {
      const foreground = document.querySelector(text);
      const background = document.querySelector(surface);
      if (!foreground || !background) throw new Error(`Missing contrast sample ${text} or ${surface}`);
      const toRgb = (color: string) => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Canvas color conversion unavailable");
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
      };
      return [toRgb(getComputedStyle(foreground).color), toRgb(getComputedStyle(background).backgroundColor)];
    }, sample);
    const luminance = (values: number[]) => {
      const [red, green, blue] = values.map((value) => {
        const channel = value / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    };
    const [foreground, background] = colors.map(luminance);
    expect((Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05), sample.text).toBeGreaterThanOrEqual(4.5);
  }
}

function isolatedSettings() {
  const databaseUrl = localTestDatabaseUrl(process.env.TEST_DATABASE_URL);
  const stubUrl = process.env.SIMBRIEF_STUB_URL;
  if (!databaseUrl || !stubUrl || new URL(stubUrl).hostname !== "127.0.0.1") {
    throw new Error("Isolated tracker journey configuration is required");
  }
  return { databaseUrl, stubUrl };
}

async function stubCount(request: APIRequestContext, origin: string): Promise<number> {
  const response = await request.get(`${origin}/__requests`);
  expect(response.status()).toBe(200);
  const counts = await response.json() as Record<string, number>;
  return counts[PILOT_ID] ?? 0;
}

async function signInAndLoad(context: BrowserContext, request: APIRequestContext, email: string, identity: string) {
  const { stubUrl } = isolatedSettings();
  const before = await stubCount(request, stubUrl);
  await clearInbox(request);
  const page = await context.newPage();
  await page.goto("/");
  await page.getByRole("textbox", { name: "Email address" }).fill(email);
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await page.goto(await readOneLink(request, email));
  await expect(page.getByRole("heading", { name: "Set up your SimBrief Pilot ID" })).toBeVisible();
  await expect(page.getByText("No OFPs loaded yet")).toBeVisible();
  await expect(page.getByRole("button", { name: "Load latest OFP", exact: true })).toBeDisabled();
  const cookie = (await context.cookies()).find((item) => item.name.endsWith("session_token"));
  expect(cookie?.value).toBeTruthy();
  await registerSensitive(request, `email-tracker-${identity}`, email);
  await registerSensitive(request, `session-tracker-${identity}`, cookie!.value);
  if (identity === "a") await registerSensitive(request, "pilot-stub", PILOT_ID);
  if (identity === "a") {
    const fix = multiPageFixture.navlog.fix[0];
    await registerSensitive(request, "navlog-latitude-raw", fix.pos_lat);
    await registerSensitive(request, "navlog-longitude-raw", fix.pos_long);
    await registerSensitive(request, "navlog-latitude-number", String(Number(fix.pos_lat)));
    await registerSensitive(request, "navlog-longitude-number", String(Number(fix.pos_long)));
    await registerSensitive(request, "raw-ofp-marker", multiPageFixture.params.time_generated);
  }
  await page.getByRole("textbox", { name: "Pilot ID" }).fill(PILOT_ID);
  await page.getByRole("button", { name: "Save Pilot ID" }).click();
  await expect(page.getByRole("status")).toHaveText("Pilot ID saved.");
  await page.reload();
  await expect(page.getByRole("button", { name: "Load latest OFP", exact: true })).toBeEnabled();
  const primaryColors = await actionColors(page.getByRole("button", { name: "Load latest OFP", exact: true }));
  const secondaryColors = await actionColors(page.getByRole("button", { name: "Sign out", exact: true }));
  expect(primaryColors).not.toEqual(secondaryColors);
  await page.getByRole("button", { name: "Load latest OFP", exact: true }).click();
  await expect(page).toHaveURL(/\/trackers\/[0-9a-f-]{36}$/, { timeout: 10_000 });
  await expect.poll(() => stubCount(request, stubUrl)).toBe(before + 1);
  const trackerId = page.url().split("/").at(-1)!;
  return { page, trackerId, primaryColors, secondaryColors };
}

async function trackerRow(pool: Pool, trackerId: string, email: string) {
  const result = await pool.query(
    'SELECT t.id, t.navlog, t.snapshot, t.version, l.flight_number, l.generated_at, l.loaded_at, u.email FROM tracker t JOIN ofp_load l ON l.id = t.load_id JOIN "user" u ON u.id = t.user_id WHERE t.id = $1',
    [trackerId],
  );
  expect(result.rows).toHaveLength(1);
  expect(result.rows[0].email).toBe(email);
  return result.rows[0] as { id: string; navlog: { points: { ident: string }[] }; snapshot: TrackerSnapshot; version: number; flight_number: string; generated_at: Date; loaded_at: Date; email: string };
}

function utcAviation(date: Date): string {
  const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  return `${String(date.getUTCDate()).padStart(2, "0")} ${months[date.getUTCMonth()]} ${date.getUTCFullYear()} ${String(date.getUTCHours()).padStart(2, "0")}${String(date.getUTCMinutes()).padStart(2, "0")}Z`;
}

test("valid fixture Load creates an owned tracker at three viewports", async ({ browser, request }, testInfo) => {
  test.setTimeout(150_000);
  const email = process.env.JOURNEY_TRACKER_EMAIL_A;
  if (!email) throw new Error("Isolated tracker email is required");
  const pool = new Pool({ connectionString: isolatedSettings().databaseUrl });
  let context: BrowserContext | undefined;
  try {
    context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const loaded = await signInAndLoad(context, request, email, "a");
    const { page, trackerId, primaryColors, secondaryColors } = loaded;
    const row = await trackerRow(pool, trackerId, email);
    expect(row.version).toBe(1);
    await expect(page.getByRole("heading", { name: row.flight_number })).toBeVisible();
    await expect(page.getByText("KLAX → KJFK")).toBeVisible();
    await expect(page.getByText("For home flight simulation only.", { exact: false })).toBeVisible();
    await expect(page.locator("li.tracker-row")).toHaveCount(43);
    await expect(page.locator("li.tracker-row .tracker-ident"))
      .toHaveText(expectedRoute);
    expect(row.generated_at.toISOString()).toBe("2026-01-01T00:00:02.000Z");
    await expect(page.locator(".tracker-times dd")).toHaveText([
      "01 JAN 2026 0000Z", utcAviation(row.loaded_at),
    ]);
    const pages = page.locator("li.tracker-row:has(.tracker-page-rule)");
    await expect(pages.locator(".tracker-page-rule")).toHaveText(["Page 1", "Page 2", "Page 3", "Page 4", "Page 5"]);
    await expect(pages.locator(".tracker-ident")).toHaveText(["KLAX", "SEBBY", "MOCTU", "BEWEL", "NWTON"]);
    await expect(pages.locator(".tracker-slot")).toHaveText(["1", "1", "1", "1"]);
    await expect(page.locator("li.tracker-row").nth(19).locator(".tracker-slot")).toHaveText("9");
    await expect(page.locator("li.tracker-row").nth(38).locator(".tracker-slot")).toHaveText("9");
    await expect(page.locator("li.tracker-row").nth(35).locator(".tracker-ident")).toHaveText("TOD");
    await expect(page.locator("li.tracker-row").last().locator(".tracker-ident")).toHaveText("KJFK");
    for (const viewport of viewports) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await expectUsableViewport(page, viewport.width);
      await expectTrackerLayout(page, viewport);
      await expectAviationType(page);
      const save = page.getByRole("button", { name: "Save", exact: true });
      await page.keyboard.press("Tab");
      await save.focus();
      await expectVisibleFocus(save);
      expect(await actionColors(save)).toEqual(primaryColors);
      for (const skip of await page.getByRole("button", { name: "Skip", exact: true }).all()) {
        expect(await actionColors(skip)).toEqual(secondaryColors);
      }
      const saveRow = page.locator("li.tracker-row").filter({ has: save });
      let primaryCount = 0;
      for (const button of await saveRow.getByRole("button").all()) {
        if (JSON.stringify(await actionColors(button)) === JSON.stringify(primaryColors)) primaryCount += 1;
      }
      expect(primaryCount).toBe(1);
      await expect(page.locator("li.tracker-row")).toHaveCount(43);
      await expect(page.locator(".tracker-page-rule")).toHaveCount(5);
      await expectTextContrast(page, [
        { text: ".tracker-eyebrow", surface: "body" },
        { text: ".tracker-row-detail", surface: "body" },
        { text: ".tracker-shell button[aria-pressed]", surface: ".tracker-shell button[aria-pressed]" },
      ]);
      await testInfo.attach(`tracker-${viewport.label}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
      const shell = await page.locator(".tracker-shell").evaluate((element) => {
        const box = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        const left = parseFloat(style.paddingLeft);
        const right = parseFloat(style.paddingRight);
        return { x: box.x + left, width: box.width - left - right };
      });
      await page.goto("/");
      await expectHomeLayout(page, viewport, shell, trackerId);
      await expectUsableViewport(page, viewport.width);
      await expect(page.getByRole("region", { name: "Recent OFP loads" })).toBeVisible();
      await expectTextContrast(page, [
        { text: "main h1", surface: "body" },
        { text: "button.button-primary", surface: "button.button-primary" },
        { text: "section[aria-label='Recent OFP loads'] h2", surface: "section[aria-label='Recent OFP loads']" },
      ]);
      await testInfo.attach(`home-${viewport.label}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
      await page.goto(`/trackers/${trackerId}`);
    }
    await page.goto("/");
    const recent = page.getByRole("region", { name: "Recent OFP loads" });
    const entry = recent.locator(`a[href="/trackers/${trackerId}"]`);
    await expect(entry).toHaveAttribute("href", `/trackers/${trackerId}`);
    await expect(entry).toContainText(utcAviation(row.loaded_at));
    await expect(entry).toContainText(utcAviation(row.generated_at));
    // A second deliberate load in another tab adds a separate instance with
    // matching flight metadata; the first tab refreshes only on navigation.
    await pool.query(
      "UPDATE load_reservation SET accepted_at = clock_timestamp() - interval '31 seconds' WHERE user_id = (SELECT user_id FROM tracker WHERE id = $1)",
      [trackerId],
    );
    const secondPage = await context.newPage();
    await secondPage.goto("/");
    await secondPage.getByRole("button", { name: "Load latest OFP", exact: true }).click();
    await expect(secondPage).toHaveURL(/\/trackers\/[0-9a-f-]{36}$/, { timeout: 10_000 });
    const secondTrackerId = secondPage.url().split("/").at(-1)!;
    expect(secondTrackerId).not.toBe(trackerId);
    await expectNextFixNavigation(secondPage, pool, secondTrackerId, email);
    await expect(recent.getByRole("link")).toHaveCount(1);
    const fetchesBeforeReopen = await stubCount(request, isolatedSettings().stubUrl);
    await page.reload();
    await expect(recent.getByRole("link")).toHaveCount(2);
    await expect(recent.getByRole("link").first()).toHaveAttribute("href", `/trackers/${secondTrackerId}`);
    await expect(recent.getByRole("link").last()).toHaveAttribute("href", `/trackers/${trackerId}`);
    await entry.click();
    await expect(page).toHaveURL(new RegExp(`/trackers/${trackerId}$`));
    expect(await stubCount(request, isolatedSettings().stubUrl)).toBe(fetchesBeforeReopen);

    // This disposable Journey database temporarily hides only the metadata
    // table to prove a read failure is not mistaken for an empty history.
    await pool.query("ALTER TABLE ofp_load RENAME TO ofp_load_recent_test_hidden");
    try {
      await page.goto("/");
      await expect(recent.getByRole("alert")).toContainText("Recent loads could not be shown");
      await expect(page.getByText("No OFPs loaded yet")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Retry recent loads" })).toBeVisible();
      for (const viewport of viewports) {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await expectUsableViewport(page, viewport.width);
        await testInfo.attach(`recent-error-${viewport.label}`, { body: await page.screenshot(), contentType: "image/png" });
      }
    } finally {
      await pool.query("ALTER TABLE ofp_load_recent_test_hidden RENAME TO ofp_load");
    }
    await page.getByRole("button", { name: "Retry recent loads" }).click();
    await expect(recent.getByRole("link")).toHaveCount(2);
    // A fixture with two distinct fixes named REPEAT exercises route identity
    // and layout without shortening the navlog or changing tracker rules.
    await page.getByRole("button", { name: "Change", exact: true }).click();
    await page.getByRole("textbox", { name: "Pilot ID" }).fill("100004");
    await page.getByRole("button", { name: "Save Pilot ID" }).click();
    await expect(page.getByRole("status")).toHaveText("Pilot ID saved.");
    await pool.query(
      "UPDATE load_reservation SET accepted_at = clock_timestamp() - interval '31 seconds' WHERE user_id = (SELECT user_id FROM tracker WHERE id = $1)",
      [trackerId],
    );
    await page.getByRole("button", { name: "Load latest OFP", exact: true }).click();
    await expect(page).toHaveURL(/\/trackers\/[0-9a-f-]{36}$/, { timeout: 10_000 });
    const repeatedCount = await page.locator("li.tracker-row .tracker-ident", { hasText: "REPEAT" }).count();
    expect(repeatedCount).toBeGreaterThan(1);
    for (const viewport of viewports) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await expectUsableViewport(page, viewport.width);
      await expect(page.locator("li.tracker-row .tracker-ident", { hasText: "REPEAT" })).toHaveCount(repeatedCount);
    }
    console.log("JOURNEY fixture Load and responsive trackers: pass");
  } finally {
    await context?.close();
    await pool.end();
  }
});

test("Save, single Pass, confirmed cascade and Skip persist after reload", async ({ browser, request }, testInfo) => {
  test.setTimeout(150_000);
  const email = process.env.JOURNEY_TRACKER_EMAIL_B;
  if (!email) throw new Error("Isolated tracker email is required");
  const pool = new Pool({ connectionString: isolatedSettings().databaseUrl });
  let context: BrowserContext | undefined;
  try {
    context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const loaded = await signInAndLoad(context, request, email, "b");
    const { page, trackerId, primaryColors, secondaryColors } = loaded;
    const sid = page.getByRole("button", { name: "SID included" });
    await page.getByRole("button", { name: "STAR included" }).click();
    await expect(page.getByRole("button", { name: "STAR excluded" })).toBeVisible();
    expect((await trackerRow(pool, trackerId, email)).snapshot.procedureInclusion.star).toBe(false);
    await page.reload();
    await expect(page.getByRole("button", { name: "STAR excluded" })).toBeVisible();
    await page.getByRole("button", { name: "STAR excluded" }).click();
    await expect(page.getByRole("button", { name: "STAR included" })).toBeVisible();
    await sid.click();
    await expect(page.getByRole("button", { name: "SID excluded" })).toBeVisible();
    await page.getByRole("button", { name: "SID excluded" }).click();
    await expect(sid).toBeVisible();
    const stalePage = await context.newPage();
    await stalePage.goto(page.url());
    const versionBeforeFailure = (await trackerRow(pool, trackerId, email)).version;
    await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(1);
    await expect(page.locator('li.tracker-row[data-state="pending"]').first().getByRole("button", { name: "Save" })).toBeVisible();
    const displayBeforeFailure = await page.locator(".tracker-route-list ol").innerText();
    let releaseRequest!: () => void;
    let requestStarted!: () => void;
    const heldRequest = new Promise<void>((resolve) => { releaseRequest = resolve; });
    const requestSeen = new Promise<void>((resolve) => { requestStarted = resolve; });
    await page.route("**/trackers/*", async (route) => {
      if (route.request().method() === "POST") {
        requestStarted();
        await heldRequest;
        await route.abort("failed");
      }
      else await route.continue();
    }, { times: 1 });
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await Promise.race([requestSeen, new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Tracker POST did not start")), 10_000))]);
    await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
    await expect(page.locator(".tracker-shell button:enabled")).toHaveCount(0);
    expect(await page.locator(".tracker-route-list ol").innerText()).toBe(displayBeforeFailure);
    expect((await trackerRow(pool, trackerId, email)).version).toBe(versionBeforeFailure);
    releaseRequest();
    await expect(page.locator(".tracker-notice")).toContainText("Tracker could not be updated");
    await expect(page.locator('li.tracker-row[data-state="saved"]')).toHaveCount(0);
    expect((await trackerRow(pool, trackerId, email)).version).toBe(versionBeforeFailure);
    await page.unrouteAll();
    for (let count = 1; count <= 3; count += 1) {
      await page.getByRole("button", { name: "Save", exact: true }).first().click();
      await expect(page.locator('li.tracker-row[data-state="saved"]')).toHaveCount(count);
      await expect(page.getByRole("status")).toContainText("Waypoint saved.");
      await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(1);
      if (count === 1) {
        for (const viewport of viewports.filter((viewport) => viewport.width >= 768)) {
          await page.setViewportSize({ width: viewport.width, height: viewport.height });
          await expectAlignedColumns(page);
        }
        expect(await actionColors(page.getByRole("button", { name: "Save", exact: true }))).toEqual(primaryColors);
        expect(await actionColors(page.getByRole("button", { name: "Pass", exact: true }))).toEqual(secondaryColors);
        await stalePage.getByRole("button", { name: "Save", exact: true }).first().click();
        await expect(stalePage.locator(".tracker-notice")).toContainText("Tracker changed. Reload and try again.");
        await expect(stalePage.locator('li.tracker-row[data-state="saved"]')).toHaveCount(0);
        await expect(stalePage.getByRole("button", { name: "Reload tracker" })).toBeVisible();
        await stalePage.getByRole("button", { name: "Reload tracker" }).click();
        await expect(stalePage.locator('li.tracker-row[data-state="saved"]')).toHaveCount(1);
        await stalePage.close();
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole("button", { name: "SID included" })).toBeDisabled();
    await expect(page.locator('li.tracker-row[data-window="true"]')).toHaveCount(3);
    await page.locator('li.tracker-row[data-state="saved"]').first().getByRole("button", { name: "Pass" }).click();
    await expect(page.locator('li.tracker-row[data-state="passed"]')).toHaveCount(1);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(page.viewportSize()).toEqual({ width: 390, height: 844 });
    const invokingPass = page.locator('li.tracker-row[data-state="saved"]').last().getByRole("button", { name: "Pass" });
    await invokingPass.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Pass these waypoints?" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
    await expectVisibleFocus(dialog.getByRole("button", { name: "Cancel" }));
    await expect(dialog).toHaveAttribute("aria-describedby", "cascade-description");
    const beforeCascade = await trackerRow(pool, trackerId, email);
    const savedIndexes = beforeCascade.snapshot.waypoints.filter((fix) => fix.state === "saved").map((fix) => fix.routeIndex);
    const preview = previewPass(beforeCascade.snapshot, savedIndexes.at(-1)!);
    expect(preview.outcome).toBe("selected");
    if (preview.outcome !== "selected") throw new Error("Expected cascade selection");
    await expect(dialog.locator("li")).toHaveText(preview.routeIndexes.map((index) =>
      `${beforeCascade.navlog.points[index].ident} · route position ${index}`));
    const versionBeforeCancel = beforeCascade.version;
    const displayBeforeCancel = await page.locator(".tracker-route-list ol").innerText();
    expect((await trackerRow(pool, trackerId, email)).snapshot.waypoints.filter((point) => point.state === "passed")).toHaveLength(1);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(invokingPass).toBeFocused();
    await expectVisibleFocus(invokingPass);
    expect(await page.locator(".tracker-route-list ol").innerText()).toBe(displayBeforeCancel);
    expect((await trackerRow(pool, trackerId, email)).version).toBe(versionBeforeCancel);
    expect((await trackerRow(pool, trackerId, email)).snapshot.waypoints.filter((point) => point.state === "passed")).toHaveLength(1);
    for (const viewport of viewports) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await invokingPass.click();
      await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
      await expectUsableViewport(page, viewport.width);
      await testInfo.attach(`cascade-${viewport.label}`, { body: await page.screenshot(), contentType: "image/png" });
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(invokingPass).toBeFocused();
    }
    await invokingPass.click();
    await page.getByRole("dialog", { name: "Pass these waypoints?" }).getByRole("button", { name: "Pass listed waypoints" }).click();
    await expect(page.locator('li.tracker-row[data-state="passed"]')).toHaveCount(3);
    const pendingBeforeSkip = page.locator('li.tracker-row[data-state="pending"]').first();
    const skippedIdent = await pendingBeforeSkip.locator(".tracker-ident").innerText();
    const nextIdent = await page.locator('li.tracker-row[data-state="pending"]').nth(1).locator(".tracker-ident").innerText();
    await page.locator('li.tracker-row[data-state="pending"]').first().getByRole("button", { name: "Skip" }).click();
    await expect(page.locator('li.tracker-row[data-state="skipped"]')).toHaveCount(1);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator('li.tracker-row[data-state="skipped"]').locator(".tracker-ident")).toHaveText(skippedIdent);
    await expect(page.locator('li.tracker-row[data-state="pending"]').first().locator(".tracker-ident")).toHaveText(nextIdent);
    expect((await trackerRow(pool, trackerId, email)).snapshot.waypoints.filter((point) => point.state === "skipped")).toHaveLength(1);
    await page.reload();
    await expect(page.locator('li.tracker-row[data-state="passed"]')).toHaveCount(3);
    await expect(page.locator('li.tracker-row[data-state="skipped"]')).toHaveCount(1);
    await expect(page.getByRole("button", { name: "STAR included" })).toBeDisabled();
    const { stubUrl } = isolatedSettings();
    const fetchesBeforeReopen = await stubCount(request, stubUrl);
    const trackerCountBeforeReopen = (await pool.query<{ count: number }>('SELECT count(*)::int AS count FROM tracker')).rows[0].count;
    await page.goto("/");
    await page.getByRole("region", { name: "Recent OFP loads" }).getByRole("link").click();
    await expect(page).toHaveURL(new RegExp(`/trackers/${trackerId}$`));
    await expect(page.locator('li.tracker-row[data-state="passed"]')).toHaveCount(3);
    await expect(page.locator('li.tracker-row[data-state="skipped"]')).toHaveCount(1);
    expect((await trackerRow(pool, trackerId, email)).version).toBeGreaterThan(1);
    expect(await stubCount(request, stubUrl)).toBe(fetchesBeforeReopen);
    expect((await pool.query<{ count: number }>('SELECT count(*)::int AS count FROM tracker')).rows[0].count)
      .toBe(trackerCountBeforeReopen);
    const versionBeforeReopenedSave = (await trackerRow(pool, trackerId, email)).version;
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator('li.tracker-row[data-state="saved"]')).toHaveCount(1);
    expect((await trackerRow(pool, trackerId, email)).version).toBe(versionBeforeReopenedSave + 1);
    await page.reload();
    await expect(page.locator('li.tracker-row[data-state="saved"]')).toHaveCount(1);
    console.log("JOURNEY persisted tracker workflow: pass");
  } finally {
    await context?.close();
    await pool.end();
  }
});
