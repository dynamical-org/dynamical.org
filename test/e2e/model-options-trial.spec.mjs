import { devices, expect, test } from "@playwright/test";

const GEFS = "/catalog/models/noaa-gefs/";
const VARIABLE = "noaa-gefs-forecast-35-day";
const FINE = "noaa-gefs-forecast-10-day-0-25-degree-virtual";
const COARSE = "noaa-gefs-forecast-16-day-0-5-degree-virtual";
const COARSE_35 = "noaa-gefs-forecast-35-day-0-5-degree-virtual";

function datasetLink(page, id) {
  return page.locator(`a[href="/catalog/${id}/"]`);
}

function datasetRow(page, id) {
  return page.getByRole("listitem").filter({ has: datasetLink(page, id) });
}

function panel(page) {
  return page.getByRole("complementary", { name: "Dataset options" });
}

test("row pictograms keep GEFS lead-dependent grids on their own dataset and preserve links across views", async ({ page, browser }) => {
  const hash = `#dataset-${VARIABLE}`;
  await page.goto(`${GEFS}?view=rows${hash}`);
  const views = page.getByRole("navigation", { name: "Dataset comparison" });
  await expect(views.getByRole("link", { name: "Dataset rows" })).toHaveAttribute("aria-current", "page");

  const changing = datasetRow(page, VARIABLE);
  const fine = datasetRow(page, FINE);
  const coarse = datasetRow(page, COARSE);
  await expect(changing.getByText("35 days", { exact: true })).toBeVisible();
  await expect(changing.getByRole("definition").filter({
    hasText: /0\.25°\s+0–240 h\s+0\.5°\s+246–840 h/,
  })).toBeVisible();
  await expect(fine.getByText("10 days", { exact: true })).toBeVisible();
  await expect(fine.getByText("0.25°", { exact: true }).filter({ visible: true })).toBeVisible();
  await expect(fine.getByText("0.5°", { exact: true }).filter({ visible: true })).toHaveCount(0);
  await expect(coarse.getByText("16 days", { exact: true })).toBeVisible();
  await expect(coarse.getByText("0.5°", { exact: true }).filter({ visible: true })).toBeVisible();

  await views.getByRole("link", { name: "Minimap" }).click();
  await expect(page).toHaveURL(new RegExp(`view=minimap${hash}$`));
  await expect(panel(page)).toBeVisible();
  await page.goBack();
  await expect(changing.getByText("0–240 h", { exact: true })).toBeVisible();
  await expect(page.locator(":target")).toHaveText("NOAA GEFS forecast, 35 day");

  const noScript = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
  try {
    const fallback = await noScript.newPage();
    await fallback.goto(`${GEFS}?view=minimap${hash}`);
    await expect(fallback.getByRole("region", { name: "Model characteristics" })).toBeVisible();
    await expect(panel(fallback)).toHaveCount(0);
    await expect(datasetLink(fallback, VARIABLE)).toBeVisible();
    await datasetLink(fallback, VARIABLE).click();
    await expect(fallback).toHaveURL(new RegExp(`/catalog/${VARIABLE}/$`));
  } finally {
    await noScript.close();
  }
});

test("the minimap previews datasets and all matching rows, with a releasable touch pin", async ({ page, browser }) => {
  await page.goto(`${GEFS}?view=minimap`);
  const map = panel(page);
  const status = map.getByRole("status");
  const coarse = map.getByRole("button", { name: "0.5°", exact: true });

  await datasetLink(page, VARIABLE).hover();
  await expect(status).toContainText("NOAA GEFS forecast, 35 day");
  await expect(map.getByText("0–240 h", { exact: true })).toBeVisible();
  await expect(map.getByText("246–840 h", { exact: true })).toBeVisible();
  await page.mouse.move(0, 0);
  await datasetLink(page, FINE).focus();
  await expect(status).toContainText("10 day");
  await expect(map.getByText("246–840 h", { exact: true })).toHaveCount(0);
  await coarse.hover();
  await expect(status).toContainText("3 matching datasets");
  for (const id of [VARIABLE, COARSE, COARSE_35]) {
    await expect(datasetRow(page, id).getByText("Match", { exact: true })).toBeVisible();
  }
  await expect(datasetRow(page, FINE).getByText("Match", { exact: true })).toBeHidden();

  await coarse.focus();
  await page.keyboard.press("Space");
  await expect(coarse).toHaveAttribute("aria-pressed", "true");
  await map.getByText("Matching datasets", { exact: true }).click();
  await expect(map.getByRole("link", { name: "Forecast, 35 day", exact: true })).toHaveAttribute("href", `#dataset-${VARIABLE}`);

  const touch = await browser.newContext({ ...devices["iPhone 13"] });
  try {
    const phone = await touch.newPage();
    await phone.goto(`${GEFS}?view=minimap`);
    const phoneMap = panel(phone);
    const phoneCoarse = phoneMap.getByRole("button", { name: "0.5°", exact: true });
    await phoneCoarse.tap();
    await expect(phoneCoarse).toHaveAttribute("aria-pressed", "true");
    await expect(phoneMap.getByRole("status")).toContainText("3 matching datasets");
    const inspect = datasetRow(phone, FINE).getByRole("button", { name: /Inspect/ });
    await inspect.tap();
    await expect(inspect).toHaveAttribute("aria-pressed", "true");
    await expect(phoneMap.getByRole("status")).toContainText("10 day");
    await expect(phoneMap).toBeInViewport();
    await phoneMap.getByRole("button", { name: "Clear pin" }).tap();
    await expect(inspect).toHaveAttribute("aria-pressed", "false");
    expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await datasetLink(phone, FINE).tap();
    await expect(phone).toHaveURL(new RegExp(`/catalog/${FINE}/$`));
  } finally {
    await touch.close();
  }
});
