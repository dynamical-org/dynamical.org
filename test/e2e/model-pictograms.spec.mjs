import { expect, test } from "@playwright/test";

test.use({ javaScriptEnabled: false });

async function expectVisibleMarks(items) {
  await expect(items.first()).toBeVisible();
  for (const item of await items.all()) {
    const mark = item.locator(':scope > [aria-hidden="true"]');
    await expect(mark).toBeVisible();
    await expect(item).toHaveText(/\S/);
  }
}

test("GEFS shows distinct horizons and ties changing grid spacing to the dataset and lead ranges", async ({ page }) => {
  await page.goto("/catalog/models/noaa-gefs/");
  const overview = page.getByRole("region", { name: "Model characteristics" });
  await expect(overview.getByRole("figure").filter({ hasText: /Global/ })).toHaveCount(1);
  await expect(overview.getByRole("heading", { name: "Forecast reach", level: 3 })).toBeVisible();
  for (const horizon of ["10 days", "16 days", "35 days"]) {
    await expect(overview.getByText(horizon, { exact: true })).toBeVisible();
  }
  await expect(overview.getByText("35 days", { exact: true })).toHaveCount(1);
  await expect(overview.getByText(/model.s longest forecast/)).toBeVisible();
  await expect(overview.getByText(/analyses/i)).toBeVisible();
  await expectVisibleMarks(overview.getByRole("listitem").filter({ hasText: /^\s*\d+ days\s*$/ }));
  await expectVisibleMarks(overview.getByRole("listitem").filter({ hasText: /analyses available/i }));
  const early = /0\D+240\b.*0\.25°/;
  const late = /246\D+840\b.*0\.5°/;
  const transition = overview.getByRole("list").filter({ hasText: early }).filter({ hasText: late });
  await expect(transition).toBeVisible();
  const introduction = page.getByRole("paragraph").filter({ has: page.getByRole("link", { name: "STAC", exact: true }) });
  const forecasts = page.getByRole("heading", { name: "Forecasts", exact: true });
  const [introBox, overviewBox, forecastsBox] = await Promise.all(
    [introduction, overview, forecasts].map((element) => element.boundingBox()),
  );
  expect(introBox.y + introBox.height).toBeLessThan(overviewBox.y);
  expect(overviewBox.y + overviewBox.height).toBeLessThan(forecastsBox.y);
});

test("phone readers can see HRRR’s projected grid and analysis-only PARDIG without scripts", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  const overview = page.getByRole("region", { name: "Model characteristics" });

  await page.goto("/catalog/models/noaa-hrrr/");
  await expect(overview.getByRole("figure").filter({ hasText: /continental united states/i })).toBeVisible();
  await expect(overview.getByText("18 hours", { exact: true })).toBeVisible();
  await expect(overview.getByText("48 hours", { exact: true })).toHaveCount(1);
  await expect(overview.getByText(/3 km.*projected/i)).toBeVisible();
  await expectVisibleMarks(overview.getByRole("listitem").filter({ hasText: /projected grid/i }));
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto("/catalog/models/google-pardig/");
  await expect(overview.getByRole("figure").filter({ hasText: /Global/ })).toBeVisible();
  await expect(overview.getByText(/analysis only/i)).toBeVisible();
  await expect(overview.getByText(/^\d+(?:\.\d+)? (days?|hours?|minutes?|seconds?)$/)).toHaveCount(0);
  await expectVisibleMarks(overview.getByRole("listitem").filter({ hasText: /analysis only/i }));
  await expectVisibleMarks(overview.getByRole("listitem").filter({ hasText: /^\s*\d+(?:\.\d+)?°\s*$/ }));
  await expect(overview.getByRole("img")).toHaveCount(0);
  await expect(overview.getByRole("link")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Analyses", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test("ICON-EU shows one Europe map and marks its singleton reach and two native grid types", async ({ page }) => {
  await page.goto("/catalog/models/dwd-icon-eu/");
  const overview = page.getByRole("region", { name: "Model characteristics" });
  await expect(overview.getByRole("figure").filter({ hasText: /Europe/ })).toHaveCount(1);
  await expect(overview.getByText(/6\.5 km.*triangular/i)).toBeVisible();
  await expect(overview.getByText(/0\.0625°.*latitude.*longitude/i)).toBeVisible();
  await expect(overview.getByText("5 days", { exact: true })).toBeVisible();
  await expectVisibleMarks(overview.getByRole("listitem").filter({ hasText: /^\s*\d+ days\s*$/ }));
  await expectVisibleMarks(overview.getByRole("listitem").filter({ hasText: /triangular|latitude–longitude/i }));
});
