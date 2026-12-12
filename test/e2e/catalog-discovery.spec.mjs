import { expect, test } from "@playwright/test";

const MODEL = "/catalog/models/noaa-gefs/";
const DATASET = "/catalog/noaa-gefs-forecast-35-day/";

test("model links show a single compact four-detail line that fits on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto("/catalog/");
  const models = page.locator('a[href^="/catalog/models/"]');
  await expect(models.first()).toBeVisible();
  const modelFacts = models.locator("small");
  await expect(modelFacts).toHaveCount(await models.count());
  const titles = await models.locator("strong").allTextContents();
  const rows = await models.allInnerTexts();
  for (const [i, text] of (await modelFacts.allTextContents()).entries()) {
    const facts = text.trim().split(/\s+•\s+/);
    expect(facts).toHaveLength(4);
    expect(facts.every(Boolean)).toBe(true);
    expect(facts[1]).toMatch(/^(?:\+\d+(?:\.\d+)?[dhms]|analysis)$/);
    expect(rows[i].replace(/\s+/g, " ").trim()).toBe(`${titles[i]} ${facts.join(" • ")}`.replace(/\s+/g, " "));
  }

  const fits = await modelFacts.evaluateAll((factsLines) => factsLines.every((facts) => {
    const range = document.createRange();
    range.selectNodeContents(facts);
    const lines = [...range.getClientRects()];
    const bounds = facts.closest("a").getBoundingClientRect();
    return lines.every(({ left, right }) => left >= bounds.left && right <= bounds.right);
  }));
  expect(fits).toBe(true);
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

test("GEFS rows keep their lead-dependent grids and steps with the archive and compare across sections", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(MODEL);
  const row = page.locator(`a[href="${DATASET}"]`);
  const details = row.locator("dl");
  const positions = await details.evaluateAll((lines) =>
    lines.map((line) => line.getBoundingClientRect().top));
  expect(positions).toHaveLength(5);
  expect(positions.every((top, i) => i === 0 || top > positions[i - 1])).toBe(true);

  await expect(row.getByText("Global", { exact: true })).toBeVisible();
  await expect(row.locator("dd strong").filter({ hasText: /^Global$/ })).toHaveCount(0);
  await expect(row.getByText(/0\.25° \(0–240h\).*0\.5° \(246–840h\)/)).toBeVisible();
  await expect(row.getByText(/\+35d/)).toBeVisible();
  await expect(row.getByText(/3h \(0–240h\).*6h \(246–840h\)/)).toBeVisible();
  await expect(row.getByText(/2020-10-01.*Present/)).toBeVisible();
  const accessibleRow = await row.ariaSnapshot();
  expect(accessibleRow).toContain("term: Grid spacing");
  expect(accessibleRow).toContain("(varies across datasets)");

  const analysis = page.locator('a[href="/catalog/noaa-gefs-analysis/"] dl');
  await expect(analysis.locator("strong").filter({ hasText: /^analysis$/i })).toBeVisible();
  await expect(analysis.getByText("3h", { exact: true })).toBeVisible();
  await expect(analysis.locator("strong").filter({ hasText: /^3h$/ })).toHaveCount(0);

  for (const width of [1280, 820, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await row.evaluate((element) => {
      const { left, right } = element.getBoundingClientRect();
      const text = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, {
        acceptNode: (node) => node.parentElement.closest(".visually-hidden")
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT,
      });
      const range = document.createRange();
      for (let node; (node = text.nextNode());) {
        range.selectNodeContents(node);
        if ([...range.getClientRects()].some((rect) => rect.left < left - 1 || rect.right > right + 1)) {
          return false;
        }
      }
      return document.documentElement.scrollWidth <= window.innerWidth;
    }), `${width}px`).toBe(true);
  }
});

test.describe("model rows on phones without JavaScript", () => {
  test.use({ javaScriptEnabled: false, viewport: { width: 390, height: 844 }, colorScheme: "dark" });

  test("HRRR keeps its hourly and six-hourly runs distinct and PARDIG shows its named field and archive dates", async ({ page }) => {
    await page.goto("/catalog/models/noaa-hrrr/");
    const short = page.locator('a[href="/catalog/noaa-hrrr-forecast-18-hour-virtual/"]');
    const long = page.locator('a[href="/catalog/noaa-hrrr-forecast-48-hour/"]');
    await expect(short.getByText("CONUS", { exact: true })).toBeVisible();
    await expect(short.getByText("3 km", { exact: true })).toBeVisible();
    await expect(short.getByText("every 1h", { exact: true })).toBeVisible();
    await expect(short.getByText("+18h", { exact: true })).toBeVisible();
    await expect(long.getByText("every 6h", { exact: true })).toBeVisible();
    await expect(long.getByText("+48h", { exact: true })).toBeVisible();
    await expect(long.getByText("1h", { exact: true })).toBeVisible();

    await page.goto("/catalog/models/google-pardig/");
    const historical = page.locator('a[href="/catalog/google-pardig-lr-analysis/"] dl');
    const operational = page.locator('a[href="/catalog/google-pardig-nrt-analysis-virtual/"] dl');
    await expect(historical.getByText(/1999-01-01.*2023-12-31/)).toBeVisible();
    await expect(historical.getByText("Precipitation rate", { exact: true })).toBeVisible();
    await expect(historical.locator("strong").filter({ hasText: /^Precipitation rate$/ })).toHaveCount(0);
    await expect(historical.getByText("15m", { exact: true })).toBeVisible();
    await expect(operational.getByText(/2026-01-01.*Present/)).toBeVisible();
    await expect(operational.getByText("map-optimized", { exact: true })).toBeVisible();
    await expect(operational.getByText("low-latency", { exact: true })).toBeVisible();
  });
});
