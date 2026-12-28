import { expect, test } from "@playwright/test";

test("a shared source links every affected archive and disappears on recovery", async ({ page }) => {
  await page.goto("/mockups/source-delays/");
  const delays = page.getByRole("region", { name: /active source data delays/i });
  const ifs = delays.getByRole("listitem").filter({ hasText: "ECMWF" }).first();
  for (const model of ["ens", "subs"]) {
    for (const cadence of ["daily", "6-hourly"]) {
      const id = `ecmwf-ifs-${model}-forecast-46-day-${cadence}-1-5-degree`;
      await expect(ifs.getByRole("link", { name: id })).toHaveAttribute("href", `/catalog/${id}/`);
    }
  }
  await expect(delays.getByRole("link", { name: /chirps-analysis-preliminary/ })).toBeVisible();
  await page.getByRole("radio", { name: /Dec 28/ }).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(delays.getByRole("link")).toHaveCount(1);
  await page.keyboard.press("ArrowLeft");
  await expect(delays).toHaveCount(0);
});

test("a widespread outage keeps long dataset links on screen and grouped by model", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto("/mockups/source-delays/");
  await page.getByRole("radio", { name: /AWS/ }).check();
  const delays = page.getByRole("region", { name: /active source data delays/i });
  const gefs = delays.getByRole("listitem").filter({ hasText: "NOAA GEFS" });
  await expect(gefs).toHaveCount(1);
  await expect(gefs.getByRole("link")).toHaveCount(3);
  await expect(delays.getByRole("link", { name: "noaa-gfs-forecast", exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test("dismissing a banner survives reload but never hides a new model", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto("/mockups/source-delays/#home");
  const banner = page.getByRole("banner");
  const count = banner.getByRole("link", { name: /^2 / });
  await expect(count).toBeVisible();
  const top = () => page.getByRole("navigation", { name: "Primary" }).evaluate(el => el.offsetTop);
  await page.evaluate(() => document.fonts.ready);
  const before = await top();
  await count.focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(count).toBeHidden();
  expect(await top()).toBe(before);
  await page.reload();
  await expect(count).toBeHidden();
  await page.getByRole("radio", { name: "One model" }).check();
  await expect(banner.getByRole("link", { name: /^1 / })).toBeVisible();
  await page.getByRole("radio", { name: "Stale" }).check();
  await expect(banner.getByRole("link")).toBeHidden();
  await page.getByRole("radio", { name: "None" }).check();
  await expect(banner.getByRole("link")).toBeHidden();
});

test("the banner and status links reach the same details in either placement", async ({ page }) => {
  await page.goto("/mockups/source-delays/#home");
  const banner = page.getByRole("banner").getByRole("link");
  const health = page.getByRole("list", { name: "Current health" });
  const details = page.getByRole("region", { name: /active source data delays/i });
  await banner.press("Enter");
  await expect(details).toBeFocused();
  await expect(banner).toBeHidden();
  await expect(page.getByRole("navigation", { name: "Status" }).getByRole("link", { name: "pipeline", exact: true })).toHaveAttribute("aria-current", "page");
  await page.getByRole("radio", { name: "Active incidents" }).check();
  await expect(page.getByRole("region", { name: "Incident history" }).getByRole("link", { name: /chirps/ })).toBeVisible();
  await page.getByRole("link", { name: "Analysis", exact: true }).click();
  await expect(details).toBeHidden();
  await health.getByRole("link", { name: /^2 / }).click();
  await expect(details).toBeFocused();
  await expect(banner).toBeHidden();
  await page.getByRole("radio", { name: "Stale" }).check();
  await expect(health.getByRole("link")).toHaveCount(0);
  await page.getByRole("radio", { name: "None" }).check();
  await expect(health.getByRole("link")).toBeVisible();
  await expect(details).toBeHidden();
});
