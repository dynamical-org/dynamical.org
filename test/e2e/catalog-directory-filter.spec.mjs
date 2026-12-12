import { devices, expect, test } from "@playwright/test";

const DIRECTORY = "/catalog/";
const GEFS = "/catalog/models/noaa-gefs/";

const option = (page, name) => page.getByRole("button", { name, exact: true });
const model = (page, id) => page.locator(`#${id} > a`);
const inspectionStatus = (page) => page.getByRole("status").filter({ hasText: "Model options" });

function optionDot(page, name) {
  return option(page, name).locator("[data-state]").evaluate(
    (element) => getComputedStyle(element, "::before").content,
  );
}

test("maximum lead and spacing must coincide within one dataset, including at a conditional endpoint", async ({ page }) => {
  await page.goto(`${DIRECTORY}#noaa-gefs`);
  await option(page, "Global").focus();
  await page.keyboard.press("Space");
  await expect(option(page, "Global")).toHaveAttribute("aria-pressed", "true");
  await expect(model(page, "noaa-hrrr")).toBeHidden();
  await option(page, "16 days").click();
  await option(page, "0.25°").click();
  await expect(model(page, "noaa-gfs")).toBeVisible();
  await expect(model(page, "noaa-gefs")).toBeHidden();

  await option(page, "16 days").click();
  await option(page, "35 days").click();
  await expect(page.getByText("No models match these filters.")).toBeVisible();
  await expect(model(page, "noaa-gefs")).toBeHidden();
  await expect(page.getByRole("heading", { name: "Experimental" })).toBeVisible();
  await page.reload();
  await expect(option(page, "35 days")).toHaveAttribute("aria-pressed", "true");
  await expect(option(page, "0.25°")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("No models match these filters.")).toBeVisible();
  expect(new URL(page.url()).hash).toBe("#noaa-gefs");

  await option(page, "0.5°").click();
  await expect(model(page, "noaa-gefs")).toBeVisible();
  await page.goBack();
  await expect(model(page, "noaa-gefs")).toBeHidden();

  await option(page, "Clear filters").click();
  await expect(model(page, "noaa-gefs")).toBeVisible();
  await expect(page).toHaveURL(/\/catalog\/#noaa-gefs$/);

  await option(page, "10 days").click();
  await option(page, "0.25°").click();
  await expect(model(page, "noaa-gefs")).toBeVisible();
  await option(page, "Clear filters").click();

  await option(page, "Analyses (no forecast lead)").click();
  await option(page, "0.1°").click();
  await expect(model(page, "nasa-imerg")).toBeVisible();
  await expect(model(page, "noaa-gefs")).toBeHidden();
  await option(page, "0.25°").click();
  await expect(model(page, "nasa-imerg")).toBeVisible();
  await expect(model(page, "noaa-gefs")).toBeVisible();
});

test("model options are inspectable by pointer, keyboard and touch while model links still navigate", async ({ page, browser }) => {
  await page.goto(DIRECTORY);
  await model(page, "noaa-gefs").hover();
  const inspection = inspectionStatus(page);
  await expect(inspection).toContainText("NOAA GEFS");
  await expect(inspection).toContainText("35 days");
  await expect(inspection).toContainText("0.25°");
  await expect(inspection).toContainText("0.5°");
  await expect(option(page, "0.5°")).toHaveAttribute("aria-pressed", "false");

  await page.mouse.move(0, 0);
  await model(page, "noaa-hrrr").focus();
  await expect(inspection).toContainText("NOAA HRRR");
  await expect(inspection).toContainText("3 km");
  await expect(inspection).not.toContainText("35 days");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/catalog\/models\/noaa-hrrr\/$/);

  const touch = await browser.newContext({ ...devices["iPhone 13"] });
  try {
    const phone = await touch.newPage();
    await phone.goto(DIRECTORY);
    const inspect = phone.getByRole("button", { name: "Inspect NOAA GEFS", exact: true });
    await inspect.tap();
    await expect(inspect).toHaveAttribute("aria-pressed", "true");
    const phoneInspection = inspectionStatus(phone);
    await expect(phoneInspection).toContainText("NOAA GEFS");
    await expect(phoneInspection).toBeInViewport();
    await expect(option(phone, "35 days")).toBeVisible();
    expect(await optionDot(phone, "Global")).not.toBe("none");
    expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

    await model(phone, "ecmwf-ifs-ens").scrollIntoViewIfNeeded();
    await expect(phoneInspection).toBeInViewport();
    await phone.getByRole("button", { name: "Unpin", exact: true }).tap();
    await expect(inspect).toHaveAttribute("aria-pressed", "false");
    await expect(inspect).toBeFocused();
    await expect.soft(phoneInspection).not.toContainText(/NOAA GEFS|35 days/);
    expect.soft(await optionDot(phone, "Global")).toBe("none");
    await phone.getByText("Filter models", { exact: true }).tap();
    await model(phone, "noaa-gefs").tap();
    await expect(phone).toHaveURL(new RegExp(`${GEFS}$`));
  } finally {
    await touch.close();
  }
});

test("repeating a pinned model's Inspect control clears the preview and keeps keyboard focus", async ({ page }) => {
  await page.goto(DIRECTORY);
  const inspect = option(page, "Inspect NOAA GEFS");
  await inspect.focus();
  await page.keyboard.press("Space");
  await expect(inspect).toHaveAttribute("aria-pressed", "true");
  expect(await optionDot(page, "Global")).not.toBe("none");

  await page.keyboard.press("Space");
  await expect(inspect).toHaveAttribute("aria-pressed", "false");
  await expect(inspect).toBeFocused();
  await expect.soft(inspectionStatus(page)).not.toContainText(/NOAA GEFS|35 days/);
  expect.soft(await optionDot(page, "Global")).toBe("none");

  await page.keyboard.press("Shift+Tab");
  await expect(model(page, "noaa-gefs")).toBeFocused();
  await expect(inspectionStatus(page)).toContainText("NOAA GEFS");
});

test("a short phone can reach model controls while pinned with the latest update visible", async ({ browser }) => {
  const touch = await browser.newContext({
    ...devices["iPhone 13"],
    viewport: { width: 390, height: 664 },
    colorScheme: "dark",
  });
  try {
    const phone = await touch.newPage();
    await phone.goto(DIRECTORY);
    await expect(phone.getByText("Latest update", { exact: false })).toBeInViewport();
    const inspect = option(phone, "Inspect NOAA GEFS");
    await inspect.tap();
    await expect(inspect).toHaveAttribute("aria-pressed", "true");

    const other = option(phone, "Inspect NOAA HRRR");
    await other.evaluate((element) => element.scrollIntoView({ block: "center" }));
    await other.tap({ timeout: 3000 });
    await expect(other).toHaveAttribute("aria-pressed", "true");
    await expect(inspectionStatus(phone)).toContainText("NOAA HRRR");
    await expect(inspectionStatus(phone)).toBeInViewport();
    await expect(phone.getByText("Latest update", { exact: false })).toBeInViewport();

    await option(phone, "3 km").tap();
    await expect(option(phone, "3 km")).toHaveAttribute("aria-pressed", "true");
    await model(phone, "noaa-hrrr").evaluate((element) => element.scrollIntoView({ block: "center" }));
    await model(phone, "noaa-hrrr").tap();
    await expect(phone).toHaveURL(/\/catalog\/models\/noaa-hrrr\/$/);
  } finally {
    await touch.close();
  }
});

for (const width of [390, 1280]) {
  test(`the ${width}px directory with scripts disabled preserves model fragments and links`, async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width, height: 840 } });
    try {
      const page = await context.newPage();
      await page.goto(`${DIRECTORY}?reach=35-days#noaa-gefs`);
      await expect(page.locator(":target > a")).toHaveAttribute("href", GEFS);
      await expect(model(page, "noaa-gfs")).toBeVisible();
      await expect(model(page, "nasa-imerg")).toBeVisible();
      await expect(page.getByRole("button", { name: /Inspect/ })).toHaveCount(0);
      await expect(page.getByText("Filter models", { exact: true })).toBeHidden();
      await expect(page.getByRole("link", { name: "STAC", exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Experimental" })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await page.locator(":target > a").click();
      await expect(page).toHaveURL(new RegExp(`${GEFS}$`));
    } finally {
      await context.close();
    }
  });
}
