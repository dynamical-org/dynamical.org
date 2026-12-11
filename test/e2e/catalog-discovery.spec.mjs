import { expect, test } from "@playwright/test";

const MODEL = "/catalog/models/noaa-gefs/";
const DATASET = "/catalog/noaa-gefs-forecast-35-day/";

test("catalog fragments open the model directory and keyboard users can reach the original dataset docs", async ({ page, request }) => {
  await page.goto("/catalog/#noaa-gefs");
  const target = page.locator(":target");
  const model = target.getByRole("link");
  await expect(model).toHaveAttribute("href", MODEL);

  const modelLinks = await page.locator('a[href^="/catalog/models/"]').evaluateAll((links) => links.map((link) => link.href));
  for (const url of modelLinks) {
    expect((await request.get(url)).ok(), url).toBe(true);
  }

  await page.getByRole("link", { name: /^NOAA GFS\b/ }).focus();
  await page.keyboard.press("Tab");
  await expect(model).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`${MODEL}$`));

  const dataset = page.locator(`a[href="${DATASET}"]`);
  await dataset.focus();
  await expect(dataset).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`${DATASET}$`));
  await expect(page.getByRole("heading", { name: "Examples" })).toBeVisible();

  await page.getByRole("link", { name: "NOAA GEFS", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${MODEL}$`));
  await page.goto(DATASET);
  await expect(page.getByRole("heading", { name: "Variables", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "NOAA GEFS", exact: true })).toHaveAttribute("href", MODEL);
});

test("conditional GEFS comparison values wrap on a phone and only differing values are bold", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(MODEL);
  const row = page.locator(`a[href="${DATASET}"]`);
  const grid = row.locator("dt", { hasText: "Grid spacing" }).locator("+ dd");
  const coverage = row.locator("dt", { hasText: "Coverage" }).locator("+ dd");
  await expect(grid.locator("strong")).toBeVisible();
  await expect(coverage).toHaveText("Global");
  await expect(coverage.locator("strong")).toHaveCount(0);
  await expect(row.locator("dt", { hasText: "Run cadence" })).toBeVisible();
  await expect(row.locator("dt", { hasText: "Forecast steps" })).toBeVisible();

  expect(await grid.evaluate((cell) =>
    cell.scrollWidth === cell.clientWidth
      && cell.offsetHeight > parseFloat(getComputedStyle(cell).lineHeight)
  )).toBe(true);

  const fitsPhone = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  expect(await fitsPhone()).toBe(true);
  await page.goto("/catalog/");
  expect(await fitsPhone()).toBe(true);
});
