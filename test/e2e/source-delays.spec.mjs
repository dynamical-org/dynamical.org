import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const dashboard = JSON.parse(readFileSync(new URL("../fixtures/pipeline-dashboard.json", import.meta.url)));
const headers = { "access-control-allow-origin": "*" };
const now = Date.parse("2026-12-28T13:00:00Z");
const hour = 3_600_000;
const ago = hours => new Date(now - hours * hour).toISOString();
const first = {
  model_id: "ecmwf-ifs-46-day",
  label: "ECMWF IFS 46-day",
  oldest_init: ago(36),
  normal_at: ago(26),
  waiting_count: 5,
  last_arrived_init: "2026-12-21T00:00:00Z",
  dataset_ids: ["ecmwf-ifs-subs-forecast-46-day-daily-1-5-degree", "ecmwf-ifs-subs-forecast-46-day-6-hourly-1-5-degree"],
};
const second = {
  model_id: "another-model",
  label: "Another Model",
  oldest_init: ago(8),
  normal_at: ago(3),
  waiting_count: 1,
  dataset_ids: ["noaa-gfs-forecast-virtual"],
};

test.use({ timezoneId: "America/Los_Angeles" });

async function serve(page, snapshot) {
  await page.clock.install({ time: now });
  await page.route("https://assets.dynamical.org/**", route => route.abort());
  await page.route("**/source-delays.json", async route => {
    const json = await snapshot();
    await route.fulfill({ json, headers });
  });
}

test("only pages with status health request source delays", async ({ page }) => {
  await serve(page, () => ({ generated_at: ago(0), delays: [first] }));
  const requests = [];
  page.on("request", request => {
    const path = new URL(request.url()).pathname;
    if (path.endsWith("/source-delays.json") || path === "/source-delays.mjs") requests.push(path);
  });
  for (const path of ["/", "/catalog/"]) {
    await page.goto(path);
    await expect(page.getByRole("link", { name: /active source data delays?/ })).toHaveCount(0);
  }
  expect(requests).toEqual([]);

  for (const path of ["/status/", "/status/pipeline/analysis/"]) {
    await page.goto(path);
    const health = page.getByRole("list", { name: "Current health" });
    const link = health.getByRole("link", { name: "1 active source data delay" });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", "/status/pipeline/#source-delays");
    await expect(page.getByRole("link", { name: "1 active source data delay" })).toHaveCount(1);
    await expect(page.getByRole("region", { name: /source data delays/i })).toHaveCount(0);
  }
});

test("phone users can follow health to each model's run count and archives until evidence expires", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  const longLabel = { ...second, label: "A".repeat(80) };
  await serve(page, () => ({ generated_at: ago(0), delays: [first, longLabel] }));
  await page.route("**/forecast.json", route => route.fulfill({ json: dashboard, headers }));
  await page.goto("/status/");
  const health = page.getByRole("list", { name: "Current health" });
  const link = health.getByRole("link", { name: /^2 active/ });
  await expect(link).toBeVisible();
  await link.press("Enter");
  const details = page.getByRole("region", { name: /source data delays/i });
  await expect(details).toBeFocused();
  const groups = page.getByRole("navigation", { name: "Pipeline groups" });
  await expect(groups).toBeVisible();
  expect((await details.boundingBox()).y).toBeLessThan((await groups.boundingBox()).y);
  const group = details.getByRole("listitem").filter({ hasText: first.label });
  await expect(group).toHaveText(/^ECMWF IFS 46-day: waiting on 5 runs\. Last arrived: 2026-12-21 00 UTC\.\s*Impacting:/);
  const singleRun = details.getByRole("listitem").filter({ hasText: longLabel.label });
  await expect(singleRun).toHaveText(/: waiting on 1 run\.\s*Impacting:/);
  for (const id of first.dataset_ids) {
    await expect(group.getByRole("link", { name: id, exact: true })).toHaveAttribute("href", `/catalog/${id}/`);
  }
  await expect(details.getByRole("link", { name: second.dataset_ids[0] })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

  // The server can keep returning an old snapshot successfully.
  await page.clock.fastForward(10 * 60_000 + 1000);
  await expect(details).toBeHidden();
  await expect(health.getByRole("link")).toHaveCount(0);
  await expect(health.getByText("upstream forecast sources unavailable")).toBeVisible();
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

test("polling updates the count and arrival minutes without scrolling away from pipeline rows", async ({ page }) => {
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
  const pipelineRow = page.getByRole("heading", { name: "ECCC HRDPS continental 2.5 km" });
  await pipelineRow.evaluate(heading => heading.scrollIntoView({ block: "center" }));
  const rowTop = (await pipelineRow.boundingBox()).y;
  await expect(archive).not.toBeInViewport();

  for (const minutes of [5, 10]) {
    // The first poll changes only the timestamp. The second changes the displayed count and arrival.
    const model = minutes === 5 ? second : {
      ...second, waiting_count: 2, last_arrived_init: "2026-12-28T03:30:00+00:00",
    };
    snapshot = { generated_at: ago(-minutes / 60), delays: [model] };
    const poll = page.waitForResponse("**/source-delays.json");
    await page.clock.fastForward(301_000);
    await (await poll).finished();
    const summary = minutes === 5 ? /^Another Model: waiting on 1 run\.\s*Impacting:/
      : /^Another Model: waiting on 2 runs\. Last arrived: 2026-12-28 03:30 UTC\.\s*Impacting:/;
    await expect(details.getByRole("listitem").filter({ hasText: "Another Model" })).toHaveText(summary);
    await expect(archive).toBeFocused();
    await expect(archive).not.toBeInViewport();
    // Browser scroll anchoring compensates when the longer summary wraps above the reader.
    expect((await pipelineRow.boundingBox()).y).toBeCloseTo(rowTop, 0);
  }
});
