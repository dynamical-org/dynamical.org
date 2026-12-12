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
  for (const [spacing, range] of [["0.25°", "0–240 h"], ["0.5°", "246–840 h"]]) {
    const gridInterval = changing.getByText(range, { exact: true }).locator("..");
    await expect(gridInterval.getByText(spacing, { exact: true })).toBeVisible();
  }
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
  await expect(datasetLink(page, VARIABLE).locator(":target")).toBeVisible();

  const noScript = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
  try {
    const fallback = await noScript.newPage();
    await fallback.goto(`${GEFS}?view=minimap${hash}`);
    await expect(fallback.getByRole("region", { name: "Model characteristics" })).toBeVisible();
    await expect(panel(fallback)).toHaveCount(0);
    await expect(datasetLink(fallback, VARIABLE).locator(":target")).toBeVisible();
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
  await map.locator(`a[href="#dataset-${VARIABLE}"]`).click();
  await expect(page).toHaveURL(new RegExp(`#dataset-${VARIABLE}$`));
  await expect(datasetLink(page, VARIABLE).locator(":target")).toBeInViewport();

  const touch = await browser.newContext({ ...devices["iPhone 13"] });
  try {
    const phone = await touch.newPage();
    await phone.goto(`${GEFS}?view=minimap`);
    const phoneMap = panel(phone);
    const phoneCoarse = phoneMap.getByRole("button", { name: "0.5°", exact: true });
    const phoneStatus = phoneMap.getByRole("status");
    const idle = await phoneStatus.innerText();
    await phoneCoarse.tap();
    await expect(phoneCoarse).toHaveAttribute("aria-pressed", "true");
    await expect(phoneStatus).toContainText("3 matching datasets");
    await phoneCoarse.tap();
    await expect(phoneCoarse).toHaveAttribute("aria-pressed", "false");
    await expect.soft(phoneCoarse).toHaveCSS("border-top-style", "solid");
    await expect.soft(phoneStatus).toHaveText(idle, { useInnerText: true });
    await expect.soft(datasetRow(phone, VARIABLE).getByText("Match", { exact: true })).toBeHidden();
    await expect.soft(phoneMap.getByText("Matching datasets", { exact: true })).toBeHidden();

    const inspect = datasetRow(phone, FINE).getByRole("button", { name: /Inspect/ });
    await inspect.tap();
    await expect(inspect).toHaveAttribute("aria-pressed", "true");
    await expect(phoneStatus).toContainText("10 day");
    await expect(phoneMap).toBeInViewport();
    const fineOption = phoneMap.getByRole("button", { name: "0.25°", exact: true });
    const dot = fineOption.locator("[data-option-state]");
    const dotDisplay = () => dot.evaluate((element) => getComputedStyle(element, "::before").content);
    expect(await dotDisplay()).not.toBe("none");
    await inspect.tap();
    await expect(inspect).toHaveAttribute("aria-pressed", "false");
    await expect.soft(phoneStatus).toHaveText(idle, { useInnerText: true });
    expect.soft(await dotDisplay()).toBe("none");

    await inspect.tap();
    await phoneMap.getByRole("button", { name: "Clear pin" }).tap();
    await expect(inspect).toHaveAttribute("aria-pressed", "false");
    await expect(phoneMap.getByRole("heading")).toBeFocused();
    await expect(phoneStatus).toHaveText(idle, { useInnerText: true });
    expect(await dotDisplay()).toBe("none");
    expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await datasetLink(phone, FINE).tap();
    await expect(phone).toHaveURL(new RegExp(`/catalog/${FINE}/$`));

    await phone.setViewportSize({ width: 390, height: 844 });
    await phone.goto(`${GEFS}?view=minimap#dataset-${VARIABLE}`);
    await phone.locator("#latest-close").tap();
    const inspectChanging = datasetRow(phone, VARIABLE).getByRole("button", { name: /Inspect/ });
    await inspectChanging.tap();
    await expect(inspectChanging).toHaveAttribute("aria-pressed", "true");
    await expect(phoneMap.getByText("246–840 h", { exact: true })).toBeVisible();
  } finally {
    await touch.close();
  }
});

test("Tab and Shift+Tab keep an unpinned minimap preview available through the match links", async ({ page }) => {
  await page.goto(`${GEFS}?view=minimap`);
  const map = panel(page);
  const coarse = map.getByRole("button", { name: "0.5°", exact: true });
  const summary = map.getByText("Matching datasets", { exact: true });
  const jumps = map.getByRole("link");
  await coarse.focus();
  await expect(coarse).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Tab");
  await expect(summary).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(jumps).toHaveCount(3);
  for (let index = 0; index < 3; index++) {
    await page.keyboard.press("Tab");
    await expect(jumps.nth(index)).toBeFocused();
  }
  await page.keyboard.press("Shift+Tab");
  await expect(jumps.nth(1)).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(jumps.first()).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(summary).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(coarse).toBeFocused();

  await page.keyboard.press("Tab");
  await expect(summary).toBeFocused();
  for (const jump of await jumps.all()) {
    await page.keyboard.press("Tab");
    await expect(jump).toBeFocused();
  }
  await page.keyboard.press("Tab");
  await expect(datasetLink(page, VARIABLE)).toBeFocused();
  await expect(summary).toBeHidden();
  await expect(datasetRow(page, COARSE).getByText("Match", { exact: true })).toBeHidden();
});
