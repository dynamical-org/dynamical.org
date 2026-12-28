import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 360, height: 800 }, hasTouch: true, reducedMotion: "reduce" });

test.beforeEach(async ({ page }) => {
  const response = await page.goto("/mockups/", { waitUntil: "domcontentloaded" });
  expect(response.status()).toBe(200);
});

test("a point reads one chunk and a box crossing a boundary reads both only in the tiled layout", async ({ page }) => {
  const map = page.getByRole("application");
  const read = page.getByRole("status", { name: "Read size" });
  await page.evaluate(() => document.fonts.ready);
  const box = await map.boundingBox();
  await map.tap({ position: { x: box.width / 2, y: box.height / 2 } });
  await expect(read).toContainText("19.44 MB");
  await map.press("Shift+ArrowRight");
  await expect(read).toContainText("38.88 MB");
  const code = page.locator("code").first();
  await expect(code).toContainText(/longitude=slice\(/);
  const selection = (await code.textContent()).split(".isel")[1];
  await page.getByRole("radio", { name: "Map", exact: true }).tap();
  await expect(read).toContainText("103.74 MB");
  await expect(code).toContainText("google-pardig-lr-analysis-virtual");
  await expect(code).toContainText(selection);
  await page.getByRole("radio", { name: "Time series" }).tap();
  // 80 tiles across. From column 48 back to 40 reads 9 whole tiles.
  await page.mouse.move(box.x + 0.61 * box.width, box.y + 60);
  await page.mouse.down();
  await page.mouse.move(box.x + 0.51 * box.width, box.y + 60);
  await page.mouse.up();
  await expect(read).toContainText("174.96 MB");
});

test("crossing days 10 and 16 changes the GEFS example and drops shorter forecasts", async ({ page }) => {
  const reach = page.getByRole("slider");
  const grid = page.getByRole("status", { name: "Finest native grid" });
  const code = page.locator("code").last();
  for (const [day, degrees, archive, count] of [
    [10, "0.25°", "10-day-0-25", 4],
    [11, "0.5°", "16-day-0-5", 3],
    [16, "0.5°", "16-day-0-5", 3],
    [17, "0.5°", "35-day-0-5", 2],
    [35, "0.5°", "35-day-0-5", 2],
  ]) {
    await reach.press("Home");
    for (let i = 1; i < day; i++) await reach.press("ArrowRight");
    await expect(grid).toContainText(degrees);
    await expect(code).toContainText(`noaa-gefs-forecast-${archive}-degree-virtual`);
    await expect(code).toContainText(`lead_time="${day * 24}h"`);
    await expect(page.locator("main a[href*='noaa-gefs-forecast']")).toHaveCount(count);
  }
  const color = (label) => page.getByText(label).evaluate((node) => getComputedStyle(node).color);
  expect(await color(/10 d · virtual/)).not.toBe(await color(/35 d · virtual/));
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});
