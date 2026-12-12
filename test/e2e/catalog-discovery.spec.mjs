import { expect, test } from "@playwright/test";

const MODEL = "/catalog/models/noaa-gefs/";
const DATASET = "/catalog/noaa-gefs-forecast-35-day/";

test("every model row shows four comparable facts that fit on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto("/catalog/");
  const models = page.locator('a[href^="/catalog/models/"]');
  await expect(models.first()).toBeVisible();
  const modelFacts = models.locator("small");
  await expect(modelFacts).toHaveCount(await models.count());
  for (const text of await modelFacts.allTextContents()) {
    const facts = text.trim().split(/\s+·\s+/);
    expect(facts).toHaveLength(4);
    expect(facts.every(Boolean)).toBe(true);
  }

  const factsFor = (id) => page.locator(`#${id} small`);
  await expect(factsFor("noaa-gefs")).toHaveText("Ensemble forecast, analysis · Global · 10–35 days · 0.25–0.5°");
  await expect(factsFor("noaa-refs")).toHaveText(/^ensemble forecast\s· /i);
  await expect(factsFor("google-weathernext3")).toHaveText("Ensemble forecast · Global · 2–15 days · 0.05–0.1°");
  await expect(factsFor("noaa-rtma")).toHaveText("Analysis · CONUS · No forecast horizon · 2.5 km");
  await expect(factsFor("dwd-icon-eu")).toHaveText("Deterministic forecast · Europe · 5 days · 6.5 km and 0.0625°");
  const wrapsInsideLink = await factsFor("noaa-gefs").evaluate((facts) => {
    const range = document.createRange();
    range.selectNodeContents(facts);
    const lines = [...range.getClientRects()];
    const bounds = facts.closest("a").getBoundingClientRect();
    const tops = lines.map(({ top }) => top);
    const lineHeight = parseFloat(getComputedStyle(facts).lineHeight);
    return Math.max(...tops) - Math.min(...tops) >= lineHeight
      && lines.every(({ left, right }) => left >= bounds.left && right <= bounds.right);
  });
  expect(wrapsInsideLink).toBe(true);
});

test("catalog fragments open the model directory and keyboard users can reach the original dataset docs", async ({ page, request }) => {
  await page.goto(DATASET);
  await expect(page.getByRole("heading", { name: "Variables", exact: true })).toBeVisible();
  const datasetTitle = await page.getByRole("heading", { level: 1 }).innerText();
  await page.getByRole("link", { name: "NOAA GEFS", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${MODEL}$`));

  await page.goto("/catalog/#noaa-gefs");
  const target = page.locator(":target");
  const model = target.getByRole("link");
  await expect(model).toHaveAttribute("href", MODEL);

  const modelLinks = await page.locator('a[href^="/catalog/models/"]').evaluateAll((links) => links.map((link) => link.href));
  for (const url of modelLinks) {
    expect((await request.get(url)).ok(), url).toBe(true);
  }

  await model.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(model).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`${MODEL}$`));

  await expect(page.getByRole("listitem").getByRole("banner")).toHaveCount(0);
  const dataset = page.getByRole("link", { name: datasetTitle, exact: true });
  await expect(dataset).toHaveAttribute("href", DATASET);
  await dataset.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(dataset).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`${DATASET}$`));
  await expect(page.getByRole("heading", { name: "Examples" })).toBeVisible();
});

test("forecast comparison highlights differences within its list and fits on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(MODEL);
  const row = page.locator(`a[href="${DATASET}"]`);
  for (const label of ["Coverage", "Grid spacing", "Forecast reach", "Run cadence", "Forecast steps", "Archive start"]) {
    await expect(row.getByRole("term").filter({ hasText: label })).toBeVisible();
  }

  const forecasts = page.getByRole("list").filter({ has: row });
  const cells = await forecasts.getByRole("definition").evaluateAll((definitions) =>
    definitions.map((cell) => {
      const bold = cell.querySelector("strong");
      return {
        label: cell.previousElementSibling.textContent.trim(),
        value: (bold ?? cell).textContent.toLowerCase().replace(/\s+/g, " ").trim(),
        emphasized: Boolean(bold),
        fits: cell.scrollWidth <= cell.clientWidth,
      };
    })
  );
  expect(cells.length).toBeGreaterThan(0);
  for (const cell of cells) {
    expect(cell.fits, cell.label).toBe(true);
    const hasDifferentValue = cells.some((other) => other.label === cell.label && other.value !== cell.value);
    expect(cell.emphasized, `${cell.label} ${cell.value}`).toBe(hasDifferentValue);
  }

  const fitsPhone = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  expect(await fitsPhone()).toBe(true);
  await page.goto("/catalog/");
  expect(await fitsPhone()).toBe(true);
});
