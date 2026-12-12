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

test("forecast comparisons pack labels and values together and emphasize only section differences", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(MODEL);
  const row = page.locator(`a[href="${DATASET}"]`);
  for (const label of ["Coverage", "Grid spacing", "Forecast reach", "Run cadence", "Forecast steps", "Archive start", "Variables", "Access pattern"]) {
    await expect(row.getByRole("term").filter({ hasText: label })).toBeVisible();
  }

  const forecasts = page.getByRole("list").filter({ has: row });
  const cells = await forecasts.getByRole("definition").evaluateAll((definitions) =>
    definitions.map((cell) => {
      const bold = cell.querySelector("strong");
      return {
        label: cell.previousElementSibling.textContent.trim().replace(/:$/, ""),
        value: (bold ?? cell).textContent.toLowerCase().replace(/\s+/g, " ").trim(),
        emphasized: Boolean(bold),
        accessibleDifference: cell.textContent.includes("(varies in this section)"),
      };
    })
  );
  expect(cells.length).toBeGreaterThan(0);
  for (const cell of cells) {
    const hasDifferentValue = cells.some((other) => other.label === cell.label && other.value !== cell.value);
    expect(cell.emphasized, `${cell.label} ${cell.value}`).toBe(hasDifferentValue);
    expect(cell.accessibleDifference, cell.label).toBe(hasDifferentValue);
  }
  expect(cells.some(({ emphasized }) => emphasized)).toBe(true);
  expect(cells.some(({ emphasized }) => !emphasized)).toBe(true);
  expect(cells.some(({ label, value }) => label === "Grid spacing" && /\d+–\d+h:.*\d+–\d+h:/.test(value))).toBe(true);
  expect(cells.some(({ label, value }) => label === "Run cadence" && /every \d+h\b/.test(value))).toBe(true);
  const aria = await forecasts.ariaSnapshot();
  expect(aria).toContain("(varies in this section)");

  for (const width of [1280, 820, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    const layout = await row.evaluate((link) => {
      const coverageLabel = link.querySelector("dt");
      const coverageValue = link.querySelector("dd");
      const { left, right } = link.getBoundingClientRect();
      const text = document.createTreeWalker(link.querySelector("dl"), NodeFilter.SHOW_TEXT, {
        acceptNode: (node) => node.parentElement.closest(".visually-hidden")
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT,
      });
      const range = document.createRange();
      let fits = true;
      for (let node; (node = text.nextNode());) {
        range.selectNodeContents(node);
        fits &&= [...range.getClientRects()].every((rect) => rect.left >= left - 1 && rect.right <= right + 1);
      }
      return {
        fits,
        pageFits: document.documentElement.scrollWidth <= window.innerWidth,
        coverageInline: coverageLabel.getBoundingClientRect().top === coverageValue.getBoundingClientRect().top,
      };
    });
    expect(layout, `${width}px`).toEqual({ fits: true, pageFits: true, coverageInline: true });
  }

  await page.goto("/catalog/models/google-pardig/");
  const analyses = page.getByRole("list").filter({ has: page.getByRole("term").filter({ hasText: "Analysis cadence" }) });
  await expect(analyses.getByRole("link").first()).toBeVisible();
  await expect(analyses.getByRole("term").filter({ hasText: "Forecast reach" })).toHaveCount(0);
  await expect(analyses.getByRole("definition").filter({ hasText: /^1$/ }).first()).toBeVisible();
});
