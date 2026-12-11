import { expect, test } from "@playwright/test";

test.use({ javaScriptEnabled: false });

test("GEFS shows distinct horizons and ties changing grid spacing to the dataset and lead ranges", async ({ page }) => {
  await page.goto("/catalog/models/noaa-gefs/");
  const overview = page.getByRole("region", { name: "Model characteristics" });
  await expect(overview.getByRole("img", { name: /bounds.*Global/i })).toHaveCount(1);
  for (const horizon of ["10 d", "16 d", "35 d"]) {
    await expect(overview.getByText(horizon, { exact: true })).toHaveCount(1);
    await expect(overview.getByText(horizon, { exact: true })).toBeVisible();
  }
  await expect(overview.getByText(/analyses/i)).toBeVisible();
  await expect(overview.getByText(/GEFS forecast, 35 day/)).toBeVisible();
  await expect(overview.getByText(/0–240 h.*0\.25°/)).toBeVisible();
  await expect(overview.getByText(/246–840 h.*0\.5°/)).toBeVisible();
  const introduction = page.getByRole("heading", { level: 1 });
  const forecasts = page.getByRole("heading", { name: "Forecasts", exact: true });
  const [introBox, overviewBox, forecastsBox] = await Promise.all(
    [introduction, overview, forecasts].map((element) => element.boundingBox()),
  );
  expect(introBox.y + introBox.height).toBeLessThan(overviewBox.y);
  expect(overviewBox.y + overviewBox.height).toBeLessThan(forecastsBox.y);
});

test("phone readers can distinguish HRRR forecasts and projected grid from IMERG analysis", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  const overview = page.getByRole("region", { name: "Model characteristics" });

  await page.goto("/catalog/models/noaa-hrrr/");
  await expect(overview.getByRole("img", { name: /bounds.*continental united states/i })).toBeVisible();
  await expect(overview.getByText("18 h", { exact: true })).toBeVisible();
  await expect(overview.getByText("48 h", { exact: true })).toHaveCount(1);
  await expect(overview.getByText("48 h", { exact: true })).toBeVisible();
  await expect(overview.getByText(/3 km.*projected/i)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  await page.goto("/catalog/models/nasa-imerg/");
  await expect(overview.getByRole("img", { name: /bounds.*Global/i })).toBeVisible();
  await expect(overview.getByText(/analysis only/i)).toBeVisible();
  await expect(overview.getByText(/^\d+(?:\.\d+)? [dhms]$/)).toHaveCount(0);
  await expect(overview.getByText("0.1°", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
