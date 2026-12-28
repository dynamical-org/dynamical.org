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
