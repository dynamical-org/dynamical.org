import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const PATH = "/status/pipeline/analysis/";
const fixture = (name) => JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url)));
const golden = fixture("analysis");
const edge = fixture("analysis-edge");
const status = fixture("status");
const freshAt = Date.parse(golden.generated_at) + 30_000;

// The published example has only 26 hourly steps. Exercise the display limit
// by extending its hourly rows backward and leaving the 96-step rows as served.
function fullHistory() {
  const payload = structuredClone(golden);
  for (const product of payload.groups[0].products) {
    const first = product.recent_steps[0];
    const missing = 96 - product.recent_steps.length;
    const prefix = Array.from({ length: missing }, (_, index) => {
      const shift = (index - missing) * product.cadence_minutes * 60_000;
      return {
        ...first,
        valid_time: new Date(Date.parse(first.valid_time) + shift).toISOString(),
        source_at: first.source_at && new Date(Date.parse(first.source_at) + shift).toISOString(),
        completed_at: new Date(Date.parse(first.completed_at) + shift).toISOString(),
      };
    });
    product.recent_steps.unshift(...prefix);
  }
  return payload;
}

async function serveAnalysis(page, payload, now = freshAt) {
  await page.clock.setSystemTime(now);
  await page.route(/^https:\/\//, (route) => route.abort());
  await page.route("**/analysis.json", (route) => route.fulfill({
    json: typeof payload === "function" ? payload() : payload,
    headers: { "access-control-allow-origin": "*" },
  }));
  await page.route("**/status.json", (route) => route.fulfill({
    json: status,
    headers: { "access-control-allow-origin": "*" },
  }));
}

async function assertFits(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(page.viewportSize().width);
  const boxes = await page.locator('[data-slot="field"]').evaluateAll((fields) =>
    fields.map((field) => {
      const frame = field.getBoundingClientRect();
      return [...field.querySelectorAll(".pipeline-cell")].every((cell) => {
        const box = cell.getBoundingClientRect();
        return box.left >= frame.left - 1 && box.right <= frame.right + 1;
      });
    }),
  );
  expect(boxes.every(Boolean)).toBe(true);
}

test("keeps shared analysis times aligned after trimming on desktop and phone", async ({ page }) => {
  const payload = fullHistory();
  const upstream = payload.groups[0].products[0];
  upstream.recent_steps.unshift({
    ...upstream.recent_steps[0],
    valid_time: new Date(Date.parse(upstream.recent_steps[0].valid_time) - 3_600_000).toISOString(),
  });
  upstream.active_advisories = ["missing-agency"];
  payload.advisories.push({ incident_id: "missing-agency", title: "Unusable advisory" }, null);
  payload.groups.push({ id: "empty-group", label: "Empty group", agency: "Example", products: [] });
  // One sibling's earlier observation creates a lane that the other row must
  // reserve too, even though that row has no cells in it.
  const downstream = payload.groups[0].products[1].recent_steps;
  downstream[0].valid_time = "2026-11-28T00:00:00Z";
  await serveAnalysis(page, payload);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(PATH);
  const groups = page.locator(".pipeline-group");
  await expect(groups).toHaveCount(2);
  await expect(page.getByRole("link", { name: "Empty group" })).toHaveCount(0);
  const upstreamRow = groups.first().locator(".pipeline-row").first();
  await expect(upstreamRow.getByText(/advisory/i)).toHaveCount(0);
  await expect(page.locator('[data-slot="agency-health"]')).toContainText("nominal");
  await expect(upstreamRow.locator(".pipeline-cell").first())
    .toHaveAttribute("data-valid-time", upstream.recent_steps[1].valid_time);
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    // The hourly window starts at midnight. The quarter-hour window loses
    // 19 steps from 01:15 through 05:45 before its first complete lane.
    for (const [group, count] of [[groups.first(), 96], [groups.last(), 77]]) {
      const rows = group.locator(".pipeline-row");
      await expect(rows).toHaveCount(2);
      for (const row of await rows.all()) {
        await expect(row.locator(".pipeline-cell")).toHaveCount(count);
      }
      const axes = await rows.evaluateAll((nodes) => nodes.map((row) => {
        const field = row.querySelector('[data-slot="field"]').getBoundingClientRect();
        return Object.fromEntries([...row.querySelectorAll(".pipeline-cell")].map((cell) => {
          const box = cell.getBoundingClientRect();
          return [cell.dataset.validTime, [Math.round(box.left - field.left), Math.round(box.top - field.top)]];
        }));
      }));
      expect(new Set(Object.values(axes[0]).map(([, y]) => y)).size).toBeGreaterThan(1);
      const sharedTimes = Object.keys(axes[0]).filter((time) => time in axes[1]);
      expect(sharedTimes.length).toBeGreaterThanOrEqual(count - 1);
      expect(sharedTimes.map((time) => axes[0][time])).toEqual(sharedTimes.map((time) => axes[1][time]));
    }
    await assertFits(page);
  }
});

test("single-strip preview fits the newest steps after a resize", async ({ page }) => {
  await serveAnalysis(page, fullHistory());
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${PATH}?strip=single`);
  const field = page.getByRole("group", { name: "NOAA RTMA analysis · AWS: recent steps" });
  const cells = field.locator(".pipeline-cell");
  await expect(cells.last()).toBeVisible();
  const desktopCount = await cells.count();
  expect(desktopCount).toBeGreaterThan(0);
  await page.setViewportSize({ width: 390, height: 900 });
  await expect.poll(() => cells.count()).toBeLessThan(desktopCount);
  expect(await cells.count()).toBeGreaterThanOrEqual(20);
  const cellYs = await cells.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().top));
  expect(new Set(cellYs).size).toBe(1);
  await expect(cells.last()).toHaveAttribute("data-valid-time", golden.groups[0].products[0].recent_steps.at(-1).valid_time);
  await assertFits(page);
});

test("counts down to the next valid time and displays typical completion and published due time separately", async ({ page }) => {
  const payload = structuredClone(edge);
  const [group] = payload.groups;
  const [example] = group.products;
  example.recent_steps = example.recent_steps.slice(0, 2);
  group.products.push(
    {
      ...example, id: "example-upstream", dynamical: false, source: null,
      next: { ...example.next, due_at: "2026-01-02T03:45:00Z" },
    },
    { ...example, id: "example-no-budget", next: { ...example.next, due_at: null } },
  );
  const now = Date.parse(payload.generated_at);
  await page.clock.install({ time: now - 1_000 });
  await page.clock.pauseAt(now);
  await serveAnalysis(page, payload, now);
  await page.goto(PATH);
  await page.getByRole("combobox", { name: "Time zone" }).selectOption("utc");

  const row = page.locator("#analysis-product-example-upstream");
  await expect(row.getByText("next step 03:00Z · typically ~03:25Z")).toBeVisible();
  await expect(row.getByText("step in 25m 0s")).toBeVisible();
  const due = row.getByText("due 03:45Z");
  await expect(due).toBeVisible();
  expect((await due.boundingBox()).y)
    .toBeGreaterThan((await row.getByText(/next step/).boundingBox()).y);
  for (const id of ["example-analysis", "example-no-budget"]) {
    const stats = page.locator(`#analysis-product-${id} .pipeline-stats`);
    await expect(stats.getByText("next step 03:00Z · typically ~03:25Z")).toBeVisible();
    await expect(stats.getByText(/^due /)).toHaveCount(0);
  }

  await page.clock.setSystemTime(Date.parse(example.next.valid_time));
  await page.clock.runFor(1_000);
  await expect(row.getByText(/^step in /)).toHaveCount(0);
});

test("distinguishes analysis rows, UTC lane dates, and delayed chart points at both widths", async ({ page }) => {
  const payload = structuredClone(golden);
  // A run only in the discarded lane must not widen gaps in the visible lanes.
  payload.groups[1].products[0].recent_steps[0].run_time = "2026-12-02T00:00:00Z";
  payload.groups[1].products[0].recent_steps.at(-1).status = "in_flight";
  await serveAnalysis(page, payload);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(PATH);
  await page.getByRole("combobox", { name: "Time zone" }).selectOption("utc");

  const hourly = page.locator("#analysis-product-external-noaa-rtma-aws");
  await expect(hourly.getByText(/after valid time/)).toBeVisible();
  await expect(hourly.getByText("not yet published")).toBeVisible();
  await expect(hourly.getByRole("group").locator("time")).toHaveText(["12-02", "12-03"]);
  const upstream = page.locator("#analysis-product-external-noaa-rtma-ru-aws");
  await expect(upstream.getByText("in flight")).toBeVisible();
  const row = page.locator("#analysis-product-noaa-rtma-ru-analysis-virtual");
  const rowName = "NOAA RTMA-RU analysis · dynamical.org";
  const field = row.getByRole("group", { name: `${rowName}: recent steps` });
  await expect(field.locator("time")).toHaveText(["06Z", "12Z", "18Z", "12-03"]);
  const firstCell = (row) => row.locator(".pipeline-cell").first().boundingBox();
  expect((await firstCell(upstream)).width).toEqual((await firstCell(row)).width);
  await row.getByRole("button", { name: "more details" }).click();
  const statsName = `${rowName}: timing statistics`;
  await expect(row.getByRole("region", { name: statsName })).toBeVisible();
  await expect(row.getByRole("table", { name: statsName })).toBeVisible();

  const chart = row.getByRole("img", { name: /lag behind source/i });
  const delayed = chart.locator('circle[data-timing="delayed"]');
  const onTime = chart.locator('circle[data-timing="on_time"]').first();
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const summary = upstream.locator(".pipeline-stats");
    const step = summary.getByText("12-03 01:00Z");
    const state = summary.getByText("in flight");
    expect((await state.boundingBox()).y).toBeGreaterThan((await step.boundingBox()).y);
    // SVG geometry excludes the stroke, which is already heavier for delayed points.
    expect(await delayed.evaluate((node) => node.getBBox().width))
      .toBeGreaterThan(await onTime.evaluate((node) => node.getBBox().width));
    const smallTextSize = await summary.evaluate((node) => parseFloat(getComputedStyle(node).fontSize));
    await expect.poll(() => chart.locator("text").first().evaluate((node) =>
      parseFloat(getComputedStyle(node).fontSize) * node.getScreenCTM().d,
    )).toBeCloseTo(smallTextSize, 0);
    await assertFits(page);
  }
});

test("renders published states, deadlines and advisories with working details and time controls", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const payload = structuredClone(edge);
  payload.advisories.push({ agency: "example", title: "Advisory without an incident ID" });
  await serveAnalysis(page, payload, Date.parse(edge.generated_at) + 11 * 60_000);
  await page.goto(PATH);
  const row = page.locator("#analysis-product-example-analysis");
  await expect(row.getByRole("link", { name: "example-forecast" })).toHaveAttribute(
    "href", "/status/pipeline/#pipeline-product-example-forecast",
  );
  await expect(row.getByText(/advisory/i)).toBeVisible();
  await expect(page.getByRole("link", { name: /Example source delay/ })).toBeVisible();
  await expect(page.getByText("EXAMPLE — Advisory without an incident ID")).toBeVisible();
  await expect(page.locator('[data-slot="agency-health"]')).toContainText("upstream analysis sources");
  await expect(page.locator('[data-slot="system-health"]')).not.toContainText("checking");
  await expect(page.locator('[data-slot="ribbon"]')).toBeVisible();

  const cells = row.locator(".pipeline-cell");
  await expect(cells).toHaveCount(4);
  await expect(cells.nth(0)).toHaveClass(/\bg-failed\b/);
  await expect(cells.nth(1)).toHaveClass(/\bg-unobserved\b/);
  await expect(cells.nth(2)).toHaveClass(/\bg-in_flight\b/);
  await expect(cells.nth(2)).toHaveAttribute("title", /due/i);
  await expect(cells.nth(3)).toHaveAttribute("data-timing", "delayed");
  await expect(row.locator(".pipeline-stats")).toContainText("processing");
  await expect(row.locator(".pipeline-stats")).toContainText("due");
  const positions = await cells.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect()));
  expect(positions[2].left - positions[1].left).toBeCloseTo(2 * (positions[1].left - positions[0].left), 0);
  expect(positions[1].left - positions[0].right).toBeLessThan(positions[3].left - positions[2].right);

  await page.getByRole("combobox", { name: "Time zone" }).selectOption("utc");
  const utcTitle = await cells.nth(2).getAttribute("title");
  await page.getByRole("combobox", { name: "Time zone" }).selectOption("local");
  await expect(cells.nth(2)).not.toHaveAttribute("title", utcTitle);
  const timeZone = page.getByRole("combobox", { name: "Time zone" });
  await expect(timeZone).toHaveValue("local");
  const zone = await timeZone.locator("option:checked").textContent();
  const stepTime = row.locator(".pipeline-stats").getByText("01-01 19:30 CST");
  await expect(stepTime).toBeVisible();
  await expect(stepTime).toHaveAttribute("title", `1 Jan, 19:30:00 ${zone}`);
  await expect(cells.nth(2)).toHaveAttribute("title", new RegExp(`^Valid time: 1 Jan, 19:30:00 ${zone}\\n`));

  await row.getByRole("button", { name: "more details" }).click();
  await expect(row.getByRole("table")).toBeVisible();
  const chart = row.getByRole("img", { name: /lag behind source/i });
  await expect(chart).toBeVisible();
  await expect(chart.getByText("01-01 18:00 CST")).toBeVisible();
  await assertFits(page);
  await row.getByRole("button", { name: "less" }).click();
  await expect(row.getByRole("table")).toBeHidden();
});

test("opens details and keeps the chart when timing baselines are unavailable", async ({ page }) => {
  const payload = structuredClone(edge);
  const [product] = payload.groups[0].products;
  product.stats.latency = null;
  product.stats.lag_behind_source.sample_step_count = null;
  product.stats.lag_behind_source.sample_day_count = null;
  await serveAnalysis(page, payload, Date.parse(payload.generated_at));
  await page.goto(PATH);

  const row = page.locator("#analysis-product-example-analysis");
  await row.getByRole("button", { name: "more details" }).click();
  const table = row.getByRole("table");
  await expect(table.getByRole("rowheader", { name: "Latency after valid time" })).toHaveCount(0);
  const lag = table.getByRole("row").filter({ has: page.getByRole("rowheader", { name: "Lag behind source" }) });
  await expect(lag.getByRole("cell", { name: "—", exact: true })).toHaveCount(5);
  await expect(row.getByRole("img", { name: /lag behind source/i })).toBeVisible();
});

test("rejects an unknown payload version with a load error", async ({ page }) => {
  await serveAnalysis(page, { ...golden, v: 2 });
  await page.goto(PATH);
  await expect(page.locator('[data-slot="banners"]')).toContainText(/couldn't load analysis status/i);
  await expect(page.locator(".pipeline-row")).toHaveCount(0);
});

test("updates the countdown and pauses polling while hidden", async ({ page }) => {
  const now = Date.parse(edge.generated_at) + 1_000;
  await page.clock.install({ time: now - 1_000 });
  await page.clock.pauseAt(now);
  await page.addInitScript(() => {
    Object.defineProperty(document, "hidden", { get: () => Boolean(window.hideAnalysis) });
  });
  let requests = 0;
  await serveAnalysis(page, () => {
    requests += 1;
    return edge;
  }, now);
  await page.goto(PATH);
  const countdown = page.locator('.pipeline-stats [aria-live="off"]');
  await expect(countdown).toBeVisible();
  const first = await countdown.textContent();
  await page.clock.runFor(1000);
  await expect(countdown).not.toHaveText(first.trim());
  expect(requests).toBe(1);
  await page.clock.fastForward(14_000);
  await expect.poll(() => requests).toBe(2);

  await page.evaluate(() => {
    window.hideAnalysis = true;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  const paused = await countdown.textContent();
  await page.clock.fastForward(30_000);
  await expect(countdown).toHaveText(paused.trim());
  expect(requests).toBe(2);
  await page.evaluate(() => {
    window.hideAnalysis = false;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(() => requests).toBe(3);
  await expect(countdown).not.toHaveText(paused.trim());
});

test("readers can reach analysis grids from forecasts and return to the forecast pipeline", async ({ page, request }) => {
  await serveAnalysis(page, golden);
  await page.route("**/forecast.json", route => route.fulfill({
    json: fixture("pipeline-dashboard"),
    headers: { "access-control-allow-origin": "*" },
  }));
  await page.goto("/status/pipeline/");
  const pipeline = page.getByRole("navigation", { name: "Status", exact: true })
    .getByRole("link", { name: "pipeline", exact: true });
  await expect(pipeline).toHaveAttribute("aria-current", "page");
  await page.getByRole("link", { name: "Analysis", exact: true }).click();
  await expect(page).toHaveURL(PATH);
  await expect(pipeline).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("group", { name: /RTMA analysis .*recent steps/ }).first()).toBeVisible();
  await expect(page.locator('meta[name="robots"][content*="noindex"]')).toHaveCount(0);
  for (const path of ["/sitemap.xml", "/llms.txt", "/llms-full.txt"]) {
    const file = await request.get(path);
    expect(file.ok(), path).toBe(true);
    expect(await file.text(), path).toContain(PATH);
  }
  await page.getByRole("link", { name: "Forecasts", exact: true }).click();
  await expect(page).toHaveURL("/status/pipeline/");
  await expect(page.getByRole("navigation", { name: "Pipeline groups" })).toBeVisible();
});

test.use({ timezoneId: "America/Chicago" });
