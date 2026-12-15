import { expect, test } from "@playwright/test";
import { blockCatalogDoiBadge } from "./catalog-doi-badge.mjs";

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
  await blockCatalogDoiBadge(page);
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

const FORECAST_LINES = [
  ["Region", "Grid spacing"],
  ["Run cadence", "Forecast reach", "Forecast steps"],
  ["Archive dates"],
  ["Variables"],
  ["Store trait"],
];
const ANALYSIS_LINES = [
  ["Region", "Grid spacing"],
  ["Product type", "Analysis cadence"],
  ["Archive dates"],
  ["Variables"],
  ["Store trait"],
];
const DIFFERENCE = "(varies between datasets)";
const LEGEND = "Bold values differ between datasets.";
const CADENCE = /^(?:every )?\d+(?:\.\d+)?[dhms]\b/;
const GRID_SPACING = /^(?:\d+(?:\.\d+)?\s*(?:°|km)|\d+\s*[×x]\s*\d+\s*cells)/;
const REACH = /^\+\d+(?:\.\d+)?[dhms]\b/;

async function expectStackedLines(row, expected) {
  const lines = await row.locator("dl").evaluateAll((lists) =>
    lists.map((list) => ({
      labels: [...list.querySelectorAll("dt")].map((term) => term.textContent),
      top: list.getBoundingClientRect().top,
    })),
  );
  // A store can have more than one trait on the last line.
  expect(lines.map(({ labels }) => [...new Set(labels)])).toEqual(expected);
  expect(lines.every(({ top }, i) => i === 0 || top > lines[i - 1].top)).toBe(true);
}

function definition(scope, label) {
  const term = scope.page().getByRole("term").filter({ hasText: new RegExp(`^${label}$`) });
  return scope.locator("dl > div").filter({ has: term }).getByRole("definition");
}

function visibleValue(text) {
  return text.replace(/\s+\(varies [^)]+\)\s*$/, "").trim();
}

async function expectArchiveAssociation(row, request) {
  // The linked dataset page is built from the same STAC snapshot as the model.
  const href = await row.getAttribute("href");
  const response = await request.get(href);
  expect(response.ok(), href).toBe(true);
  const dataset = await row.page().evaluate((html) => {
    const doc = new DOMParser().parseFromString(html, "text/html");
    return [...doc.querySelectorAll('script[type="application/ld+json"]')]
      .map((script) => JSON.parse(script.textContent))
      .find((item) => item["@type"] === "Dataset");
  }, await response.text());
  await expect(row).toHaveAccessibleName(dataset.name);
  const [start, end] = dataset.temporalCoverage.split("/");
  const archive = definition(row, "Archive dates");
  await expect(archive).toBeVisible();
  // JSON-LD uses ".." for both an open and an unspecified end.
  const allowedEnds = end === ".." ? ["Present", "Unknown end"] : [end.slice(0, 10)];
  expect(allowedEnds.map((day) => `${start.slice(0, 10)} – ${day}`)).toContain(visibleValue(await archive.textContent()));
  return dataset.variableMeasured;
}

function comparableValue(label, text) {
  const value = visibleValue(text).toLowerCase().replace(/\s+/g, " ");
  if (value === "unknown" || (label === "Archive dates" && value.includes("unknown"))) return "";
  if (["Grid spacing", "Run cadence", "Analysis cadence", "Forecast steps"].includes(label)) {
    const secondsPerUnit = { d: 86400, h: 3600, m: 60, s: 1 };
    return value.replace(/(\d+(?:\.\d+)?)([dhms])\b/g, (_, amount, unit) => `${Number(amount) * secondsPerUnit[unit]}s`);
  }
  return value;
}

async function expectEmphasis(row, label) {
  const cell = definition(row, label);
  await expect(cell).toBeVisible();
  const modelRows = row.page().locator(".model-datasets");
  // Timing labels already distinguish forecasts from analyses.
  const values = (await definition(modelRows, label).allTextContents())
    .map((text) => comparableValue(label, text))
    .filter(Boolean);
  const differs = Boolean(comparableValue(label, await cell.textContent())) && new Set(values).size > 1;
  await expect(cell.locator("strong")).toHaveCount(differs ? 1 : 0);
  if (differs) {
    await expect(cell.locator("strong")).toBeVisible();
  }
  const snapshot = await cell.ariaSnapshot();
  expect(snapshot.includes(DIFFERENCE)).toBe(differs);
}

async function expectRowFits(row) {
  expect(await row.evaluate((element) => {
    const { left, right } = element.getBoundingClientRect();
    const text = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let node; (node = text.nextNode());) {
      if (node.parentElement.closest(".visually-hidden")) continue;
      range.selectNodeContents(node);
      if ([...range.getClientRects()].some((rect) => rect.left < left - 1 || rect.right > right + 1)) {
        return false;
      }
    }
    return document.documentElement.scrollWidth <= window.innerWidth;
  }), "dataset row and page fit the viewport").toBe(true);
}

test("GEFS emphasizes analysis grid spacing across sections and compares timing within each section", async ({ page, request }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(MODEL);
  const analysis = page.locator('a[href="/catalog/noaa-gefs-analysis/"]');
  await expectStackedLines(analysis, ANALYSIS_LINES);
  await expectEmphasis(analysis, "Grid spacing");
  await expect(definition(analysis, "Product type")).toHaveText("analysis");
  await expectEmphasis(analysis, "Product type");
  await expect(definition(analysis, "Analysis cadence")).toHaveText(CADENCE);
  await expectEmphasis(analysis, "Analysis cadence");
  await expectArchiveAssociation(analysis, request);
  await expectEmphasis(analysis, "Archive dates");

  const row = page.locator(`a[href="${DATASET}"]`);
  await expectStackedLines(row, FORECAST_LINES);

  await expect(definition(row, "Grid spacing")).toHaveText(GRID_SPACING);
  await expect(definition(row, "Forecast reach")).toHaveText(REACH);
  await expect(definition(row, "Forecast steps")).toHaveText(CADENCE);
  await expectArchiveAssociation(row, request);
  await expectEmphasis(row, "Archive dates");
  await expectEmphasis(row, "Run cadence");
  await expectEmphasis(row, "Forecast reach");
  await expectEmphasis(row, "Forecast steps");
  await expectEmphasis(row, "Region");
  expect(await row.ariaSnapshot()).toContain("term: Grid spacing");

  const values = page.getByRole("definition");
  await expect(values.locator("strong").first()).toBeVisible();
  for (const value of await values.all()) {
    const announced = (await value.ariaSnapshot()).includes(DIFFERENCE);
    expect(announced).toBe(await value.locator("strong").count() === 1);
  }

  for (const width of [1280, 820, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expectRowFits(row);
  }
});

test("the comparison legend appears only with differing facts and matches the dataset detail note", async ({ page }) => {
  await blockCatalogDoiBadge(page);
  const expectLegendPresence = async () => {
    const boldFacts = page.getByRole("definition").locator("strong:visible");
    await expect(page.getByText(/^Bold values\b/)).toHaveCount(await boldFacts.count() > 0 ? 1 : 0);
  };

  await page.goto("/catalog/models/noaa-mrms/");
  await expect(page.getByRole("heading", { name: "Analyses", exact: true })).toBeVisible();
  await expectLegendPresence();

  const noteStyle = (element) => {
    const { color, fontSize, fontWeight, lineHeight, marginTop, marginBottom } = getComputedStyle(element);
    return { color, fontSize, fontWeight, lineHeight, marginTop, marginBottom };
  };
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme });
    await page.goto(DATASET);
    const note = page.getByText(/^Access a variable by its name/);
    await expect(note).toBeVisible();
    const expectedStyle = await note.evaluate(noteStyle);

    await page.goto(MODEL);
    await expectLegendPresence();
    const legend = page.getByText(LEGEND, { exact: true });
    await expect(legend).toBeVisible();
    await expect(legend.locator("b, strong")).toHaveCount(0);
    await expect(legend).toHaveCSS("font-weight", "400");
    expect(await legend.evaluate(noteStyle)).toEqual(expectedStyle);
  }
});

test.describe("model rows on phones without JavaScript", () => {
  test.use({ javaScriptEnabled: false, viewport: { width: 390, height: 844 }, colorScheme: "dark" });

  test("HRRR emphasizes archive dates across sections on phones and PARDIG preserves analysis details", async ({ page, request }) => {
    await page.goto("/catalog/models/noaa-hrrr/");
    for (const id of ["noaa-hrrr-forecast-18-hour-virtual", "noaa-hrrr-forecast-48-hour"]) {
      const row = page.locator(`a[href="/catalog/${id}/"]`);
      await expectStackedLines(row, FORECAST_LINES);
      await expect(definition(row, "Run cadence")).toHaveText(CADENCE);
      await expect(definition(row, "Forecast reach")).toHaveText(REACH);
      await expectArchiveAssociation(row, request);
      await expectEmphasis(row, "Archive dates");
      await expectRowFits(row);
    }
    const analysis = page.locator('a[href="/catalog/noaa-hrrr-analysis/"]');
    await expectArchiveAssociation(analysis, request);
    await expectEmphasis(analysis, "Archive dates");
    await expectRowFits(analysis);

    await page.goto("/catalog/models/google-pardig/");
    for (const id of ["google-pardig-lr-analysis", "google-pardig-nrt-analysis-virtual"]) {
      const row = page.locator(`a[href="/catalog/${id}/"]`);
      await expectStackedLines(row, ANALYSIS_LINES);
      const fields = await expectArchiveAssociation(row, request);
      const variables = definition(row, "Variables");
      await expect(variables).toBeVisible();
      if (fields.length === 1) {
        const [{ description, name }] = fields;
        expect(visibleValue(await variables.textContent())).toBe(description?.trim() || name.split("/").at(-1).replaceAll("_", " "));
      } else {
        expect(visibleValue(await variables.textContent())).toMatch(/^(?:[2-9]|[1-9]\d+) variables$/);
      }
      await expect(definition(row, "Analysis cadence")).toHaveText(CADENCE);
      await expectRowFits(row);
    }
  });
});
