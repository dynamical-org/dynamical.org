import { expect, test } from "@playwright/test";

test("a dataset without a pipeline row still links to its source until recovery", async ({ page }) => {
  await page.goto("/mockups/source-delays/");
  await page.getByRole("radio", { name: "Waiting on source" }).focus();
  const notices = page.getByRole("complementary");
  await expect(notices.getByRole("link", { name: /CHIRPS/ })).toHaveAttribute("href", /chc\.ucsb\.edu.*prelim/);
  await expect(notices.getByRole("link", { name: /ECMWF/ })).toHaveAttribute("href", /ecds\.ecmwf\.int/);
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("radio", { name: "Normal" })).toBeChecked();
  await expect(notices).toHaveCount(0);
  await expect(page.getByRole("img", { name: /Dec 26.*complete/ })).toBeVisible();
  await expect(page.getByRole("img", { name: /pending/ })).toHaveCount(2);
});

test("on a phone the same missing runs change attribution without obscuring the next run", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto("/mockups/source-delays/");
  for (const [choice, state] of [
    ["Our delay", "failed"],
    ["Unknown", "unknown"],
    ["Waiting on source", "waiting on source"],
  ]) {
    await page.getByRole("radio", { name: choice }).check();
    const gap = page.getByRole("img", { name: new RegExp(state) });
    await expect(gap).toHaveCount(5);
    const last = page.getByRole("img", { name: /Dec 28.*pending/ });
    await expect(last).toBeVisible();
    await expect(last).toBeInViewport({ ratio: 1 });
  }
});
