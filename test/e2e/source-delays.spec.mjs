import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const dashboard = JSON.parse(readFileSync(new URL("../fixtures/pipeline-dashboard.json", import.meta.url)));
const headers = { "access-control-allow-origin": "*" };
const now = Date.parse("2026-12-28T13:00:00Z");
const hour = 3_600_000;
const ago = hours => new Date(now - hours * hour).toISOString();
const first = {
  model_id: "example-model",
  label: "Example Model",
  oldest_init: ago(36),
  normal_at: ago(26),
  started_at: ago(24),
  dataset_ids: ["noaa-gefs-forecast-35-day", "noaa-gefs-forecast-35-day-0-5-degree-virtual"],
};
const second = {
  model_id: "another-model",
  label: "Another Model",
  oldest_init: ago(8),
  normal_at: ago(3),
  started_at: ago(1),
  dataset_ids: ["noaa-gfs-forecast-virtual"],
};

async function serve(page, snapshot) {
  await page.clock.install({ time: now });
  await page.route("https://assets.dynamical.org/**", route => route.abort());
  await page.route("**/source-delays.json", async route => {
    const json = await snapshot();
    await route.fulfill({ json, headers });
  });
}

test("a dismissed delay stays quiet across navigation until a new episode appears", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  let release;
  const ready = new Promise(resolve => { release = resolve; });
  let delays = [first, second];
  await serve(page, async () => {
    await ready;
    return { generated_at: ago(0), delays };
  });
  await page.goto("/about/");
  await page.addStyleTag({ content: "html { font-size: 12.5px }" });
  const nav = page.getByRole("navigation", { name: "Primary" });
  const logo = nav.getByRole("link").first();
  await logo.click({ trial: true });
  const top = () => nav.evaluate(el => el.getBoundingClientRect().top);
  const before = await top();
  release();
  const banner = page.getByRole("link", { name: /^2 active/ });
  await expect(banner).toBeVisible();
  expect(await top()).toBe(before);
  await logo.click({ trial: true });
  await banner.focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(banner).toBeHidden();
  await expect(logo).toBeFocused();

  delays = [{ ...first, oldest_init: ago(14), normal_at: ago(6) }];
  await page.goto("/status/");
  const health = page.getByRole("list", { name: "Current health" });
  await expect(health.getByRole("link", { name: /^1 active/ })).toBeVisible();
  const dismiss = page.getByRole("button", { name: /dismiss.*delay/i });
  await expect(dismiss).toBeHidden();
  delays = [{ ...first, oldest_init: ago(8), normal_at: ago(3), started_at: ago(1) }];
  await page.reload();
  await expect(dismiss).toBeVisible();
});

test("the banner reaches every affected archive and stale evidence clears the list", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  const longLabel = { ...second, label: "A".repeat(80) };
  await serve(page, () => ({ generated_at: ago(0), delays: [first, longLabel] }));
  await page.route("**/forecast.json", route => route.fulfill({ json: dashboard, headers }));
  await page.goto("/about/");
  await page.getByRole("link", { name: /^2 active/ }).press("Enter");
  const details = page.getByRole("region", { name: /source data delays/i });
  await expect(details).toBeFocused();
  const groups = page.getByRole("navigation", { name: "Pipeline groups" });
  await expect(groups).toBeVisible();
  expect((await details.boundingBox()).y).toBeLessThan((await groups.boundingBox()).y);
  await expect(page.getByRole("button", { name: /dismiss.*delay/i })).toBeHidden();
  const group = details.getByRole("listitem").filter({ hasText: first.label });
  for (const id of first.dataset_ids) {
    await expect(group.getByRole("link", { name: id, exact: true })).toHaveAttribute("href", `/catalog/${id}/`);
  }
  await expect(details.getByRole("link", { name: second.dataset_ids[0] })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

  // The server can keep returning an old snapshot successfully.
  await page.clock.fastForward(10 * 60_000 + 1000);
  await expect(details).toBeHidden();
  const health = page.getByRole("list", { name: "Current health" });
  await expect(health.getByRole("link")).toHaveCount(0);
  await expect(health.locator(":focus")).toBeInViewport();
  await expect(page.locator(".pipeline-advisories")).toBeVisible();
});

test("a new archive without a catalog page stays readable without a broken link", async ({ page }) => {
  const model = { ...second, dataset_ids: [...second.dataset_ids, "unknown-forecast"] };
  await serve(page, () => ({ generated_at: ago(0), delays: [model] }));
  await page.goto("/status/pipeline/");
  const details = page.getByRole("region", { name: /source data delays/i });
  await expect(details.getByText("unknown-forecast", { exact: true })).toBeVisible();
  await expect(details.getByRole("link")).toHaveCount(1);
  await details.getByRole("link").click();
  await expect(page).toHaveURL(/\/catalog\/noaa-gfs-forecast-virtual\/$/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("recovery returns focus from the disappearing section to visible health", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  let delays = [first];
  await serve(page, () => ({ generated_at: ago(0), delays }));
  await page.route("**/forecast.json", route => route.fulfill({ json: dashboard, headers }));
  await page.goto("/status/pipeline/#source-delays");
  const details = page.getByRole("region", { name: /source data delays/i });
  await expect(details).toBeFocused();
  delays = [];
  await page.clock.fastForward(301_000);
  await expect(details).toBeHidden();
  const health = page.getByRole("list", { name: "Current health" });
  await expect(health.locator(":focus")).toBeInViewport();
  await expect(health.getByRole("link")).toBeInViewport();
});

test("a delay cleared before the dashboard loads leaves keyboard focus on health", async ({ page }) => {
  await serve(page, () => ({ generated_at: ago(0), delays: [] }));
  // The tiny snapshot can arrive before the browser follows the URL fragment.
  let release;
  const ready = new Promise(resolve => { release = resolve; });
  await page.route("**/pipeline.mjs*", async route => {
    await ready;
    await route.continue();
  });
  await page.goto("/status/pipeline/#source-delays", { waitUntil: "commit" });
  const health = page.getByRole("list", { name: "Current health" });
  await expect(health.getByRole("link")).toBeVisible();
  release();
  await page.waitForLoadState("load");
  await expect(health.locator(":focus")).toHaveCount(1);
});

test("polling a focused archive does not scroll readers away from pipeline rows", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  let snapshot = { generated_at: ago(0), delays: [second] };
  await serve(page, () => snapshot);
  await page.route("**/forecast.json", route => route.fulfill({ json: dashboard, headers }));
  await page.goto("/status/pipeline/#source-delays");
  const details = page.getByRole("region", { name: /source data delays/i });
  await expect(details).toBeFocused();
  await expect(page.getByRole("navigation", { name: "Pipeline groups" })).toBeVisible();
  await page.keyboard.press("Tab");
  const archive = details.getByRole("link");
  await expect(archive).toBeFocused();
  const top = await page.evaluate(() => {
    window.scrollTo(0, 2400);
    return window.scrollY;
  });
  await expect(archive).not.toBeInViewport();

  for (const minutes of [5, 10]) {
    // The first poll changes only the timestamp. The second changes the displayed age.
    const normal_at = ago(minutes === 5 ? 3 : 4);
    snapshot = { generated_at: ago(-minutes / 60), delays: [{ ...second, normal_at }] };
    const poll = page.waitForResponse("**/source-delays.json");
    await page.clock.fastForward(301_000);
    await (await poll).finished();
    await expect(archive).toBeFocused();
    await expect(archive).not.toBeInViewport();
    expect(await page.evaluate(() => window.scrollY)).toBe(top);
  }
});
