import { expect, test } from "@playwright/test";

// Every scorecard chart is drawn in the browser from parquet files the site does
// not build: `statistics.parquet` for the metric charts and `asos-parquet` for
// the observation timeseries. Nothing in the Eleventy build reads those files, so
// a change on the publishing side — a renamed column, a dropped metric, a
// duration column switching from nanosecond to microsecond precision — cannot
// fail a build or a unit test. It just makes a query return no rows, and the page
// renders an empty-state box where a plot should be.
//
// These specs are the only thing that exercises the real chain end to end:
// template wiring → the CDN modules → DuckDB-WASM → the SQL and its unit
// arithmetic → Observable Plot. They assert a plot actually appeared, and report
// the empty/error text when one didn't, which names the failure directly.

// Must match the placeholder `showStatus` writes while a query is in flight; it
// is the one chart state that is not yet a verdict.
const LOADING_TEXT = "Loading…";
const WINDOWS = ["180", "90", "30", "14", "7"];

// A chart container holds a status <p> (loading, empty, or error) or a Plot
// figure/svg. Any status other than the loading placeholder is terminal — the
// render finished and put a message where the plot belongs — so waiting settles
// as soon as either a plot or a message appears, and a broken chart is reported
// in seconds with its own text rather than as "svg not found" after a timeout.
async function expectPlot(page, id) {
  const box = page.locator(`#${id}`);
  let state = "an empty container";

  await expect
    .poll(
      async () => {
        // One `evaluate` reading the container directly, rather than a
        // `locator("p").textContent()`: that auto-waits for a <p> to exist with
        // no timeout of its own, so an empty container — a chart whose module
        // never loaded, the case this ceiling exists for — hangs the very first
        // poll and burns the whole timeout instead of reporting in seconds.
        const seen = await box.evaluate((el) => ({
          plot: Boolean(el.querySelector("svg")),
          status: el.querySelector("p")?.textContent?.trim() || null,
        }));
        if (seen.plot) {
          state = "rendered a plot";
          return true;
        }
        state = seen.status || "an empty container";
        return Boolean(seen.status) && seen.status !== LOADING_TEXT;
      },
      {
        message: `#${id} never settled into a plot or a message`,
        // Charts normally settle in seconds; this ceiling only bounds the case
        // where a DuckDB query or a CDN range request hangs outright, which does
        // happen occasionally over this many sequential queries. `retries` in the
        // config covers it — a lower ceiling just makes the retry come sooner.
        timeout: 90_000,
        intervals: [500],
      },
    )
    .toBe(true);

  expect(state, `#${id} should have rendered a plot`).toBe("rendered a plot");
}

// `page.goto` resolves for a 404 as readily as for a 200, so a page that stops
// being generated — a station leaving the ASOS network, a state slug changing —
// would otherwise surface as an unexplained chart timeout on a 404 body rather
// than as the missing page it is.
async function gotoOk(page, path) {
  // All pages, including the custom touch contexts, must use the site bundle.
  // DuckDB's CDN requests remain allowed.
  await page.route(
    /^https:\/\/cdn\.jsdelivr\.net\/npm\/(?:@observablehq\/plot|d3)(?:[@/-]|$)/,
    (route) => route.abort(),
  );
  const response = await page.goto(path);
  expect(response?.status(), `${path} did not return 200`).toBe(200);
}

// A page that draws its charts but logs an exception is still broken — that is
// how the maps shipped an invalid `height="auto"` on their <svg> for months.
function collectPageErrors(page) {
  const errors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(`uncaught: ${err.message}`));
  return errors;
}

const PAGES = [
  {
    name: "scorecard index",
    path: "/scorecard/",
    charts: ["temperature-chart", "precipitation-chart"],
  },
  {
    name: "state page",
    path: "/scorecard/us-state/wa/",
    charts: ["temperature-chart", "precipitation-chart"],
  },
  {
    // A station page is the only one with observation timeseries, so it is the
    // only place the asos-parquet queries get exercised. YKM is a long-lived
    // ASOS site; if it ever leaves the network this 404s rather than failing
    // quietly, which is the outcome we want.
    name: "station page",
    path: "/scorecard/station/YKM/",
    charts: [
      "temperature_2m-obs",
      "temperature_2m-score",
      "precipitation_surface-obs",
      "precipitation_surface-score",
    ],
  },
];

for (const { name, path, charts } of PAGES) {
  test(`${name} renders both score views and any observation charts`, async ({ page }) => {
    const errors = collectPageErrors(page);
    await gotoOk(page, path);

    const lookbacks = page.getByRole("combobox", { name: /lookback window/i });
    await expect(lookbacks).toHaveCount(path.includes("/station/") ? 2 : 1);
    for (const select of await lookbacks.all()) {
      expect(await select.getByRole("option").evaluateAll((options) => options.map((option) => option.value))).toEqual(WINDOWS);
      await expect(select).toHaveValue("180");
    }
    for (const id of charts) {
      if (id.endsWith("-obs")) await expectPlot(page, id);
      else await expectComparison(page, id, id.startsWith("temperature") ? "RMSE (°C)" : "ETS");
    }
    const temperature = comparison(page, charts.find((id) => id.startsWith("temperature") && !id.endsWith("-obs")));
    const hrdps = temperature.getByRole("rowheader", { name: "HRDPS", exact: true });
    const country = page.getByRole("navigation", { name: "Scorecard breadcrumbs" });
    if (path === "/scorecard/") {
      await expect(hrdps).toHaveCount(0);
      await expect(country.getByRole("link")).toHaveCount(0);
      await expect(country.getByText("United States", { exact: true })).toBeVisible();
    } else {
      await expect(hrdps).toBeVisible();
      await expect(country.getByRole("link", { name: "United States" })).toHaveAttribute("href", "/scorecard/");
    }

    expect(errors, `${name} logged console errors`).toEqual([]);
  });
}

test("station coordinates exclude HRDPS in Austin and state wiring excludes CONUS models in Anchorage", async ({ page }) => {
  for (const [path, id, model] of [
    ["/scorecard/station/AUS/", "temperature_2m-score", "HRDPS"],
    ["/scorecard/station/PANC/", "temperature_2m-score", "HRRR"],
    ["/scorecard/us-state/ak/", "temperature-chart", "HRRR"],
  ]) {
    await gotoOk(page, path);
    await expectComparison(page, id, "RMSE (°C)");
    const box = comparison(page, id);
    await expect(box.getByRole("rowheader", { name: model, exact: true })).toHaveCount(0);
    await expect(box.getByText(new RegExp(`Outside the scoring domain:.*${model}`))).toBeVisible();
    if (path.includes("/station/")) {
      await expect(box.getByText(/Each score averages the stations/)).toHaveCount(0);
    } else {
      await expect(box.getByText(/Each score averages the stations/)).toBeVisible();
    }
  }
});

// A query that returns no rows is the failure mode that hid the 2026-07-19 units
// change for nine days: nothing throws, so Sentry's global handlers see nothing
// and the page just shows an empty-state box. `windowIsPublished` is what turns
// that into an alert, and it is only useful if it fires on real drift and stays
// silent otherwise — an alert that cries wolf on every offline station would be
// muted within a week. Both directions are checked here against live data.
test("an unpublished window reports drift while an empty station does not", async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.__sentryEvents = [];
    window.Sentry = {
      captureException: (error, hint) =>
        window.__sentryEvents.push({ message: error.message, hint }),
    };
  });
  await gotoOk(page, "/scorecard/station/YKM/");
  // Let the page finish its own charts first: the module and DuckDB are then warm
  // and the probe below is the only thing left to explain a captured event.
  await expectPlot(page, "temperature_2m-score");

  const result = await page.evaluate(async (module) => {
    const { renderMetric } = await import(module);
    const box = document.getElementById("temperature_2m-score");
    const events = () => window.__sentryEvents.map((e) => e.message);
    const shown = () => box.querySelector("p")?.textContent ?? "";

    // A window the pipeline does not publish stands in for a units change: the
    // query succeeds, matches nothing, and the day value is nowhere in the file.
    await renderMetric(box, {
      variable: "temperature_2m",
      metric: "RMSE",
      stationIds: ["YKM"],
      windowDays: 999,
    });
    const unknownWindow = { events: events(), message: shown() };

    // A station id that matches no rows at a window the file does hold is
    // ordinary absence, not drift.
    window.__sentryEvents = [];
    await renderMetric(box, {
      variable: "temperature_2m",
      metric: "RMSE",
      stationIds: ["NOSUCHSTATION"],
      windowDays: 180,
    });
    return { unknownWindow, emptyStation: { events: events(), message: shown() } };
  }, await scorecardModule(page));

  expect(result.unknownWindow.events.join("\n")).toMatch(
    /holds no 999-day window/,
  );
  expect(
    result.emptyStation.events,
    "a station with no rows must not report drift",
  ).toEqual([]);

  // The two cases must not read alike. One is our bug and the other is an honest
  // gap in the data; the visible text is all a reader gets, and which window went
  // missing is detail for the Sentry event above rather than for the page.
  expect(result.unknownWindow.message).toBe(
    "There was an error loading this plot.",
  );
  expect(result.emptyStation.message).toMatch(/No RMSE data/);
});

async function scorecardModule(page) {
  return page.evaluate(() => performance.getEntriesByType("resource")
    .find(({ name }) => new URL(name).pathname === "/scorecard.js")?.name);
}

test("an explicit empty station list has no country scores and reports no drift", async ({ page }) => {
  await page.addInitScript(() => {
    window.scorecardErrors = [];
    window.Sentry = { captureException: (error) => window.scorecardErrors.push(error.message) };
  });
  await gotoOk(page, "/scorecard/");
  await expectPlot(page, "temperature-chart");

  const result = await page.evaluate(async (module) => {
    const { renderMetric } = await import(module);
    const box = document.createElement("div");
    document.body.append(box);
    const options = { variable: "temperature_2m", metric: "RMSE", windowDays: 180 };
    await renderMetric(box, options);
    const countryDrawn = Boolean(box.querySelector("svg"));
    await renderMetric(box, { ...options, stationIds: [] });
    const emptyDrawn = Boolean(box.querySelector("svg"));
    const emptyShown = Boolean(box.querySelector(":scope > p"));
    await renderMetric(box, { ...options, stationIds: [], windowDays: 999 });
    return { countryDrawn, emptyDrawn, emptyShown, errors: window.scorecardErrors };
  }, await scorecardModule(page));

  expect(result.countryDrawn).toBe(true);
  expect(result.emptyDrawn, "zero selected stations must not render country scores").toBe(false);
  expect(result.emptyShown, "an empty selection must show a status").toBe(true);
  expect(result.errors, "an empty selection must never probe an unpublished window").toEqual([]);
});

const comparison = (page, id = "temperature-chart") => page.locator(`#${id}`);
const chartRows = (box) => box.getByRole("list", { name: "Ranked models" }).getByRole("listitem");
const names = (rows) => rows.locator("strong").allTextContents();
const tableNames = (box) => box.getByRole("rowheader").allTextContents();
const day = (box, lead) => box.getByRole("button", { name: `Day ${lead}`, exact: true });

async function expectComparison(page, id, label) {
  await expectPlot(page, id);
  const box = comparison(page, id);
  await expect(box.getByRole("img", { name: label })).toBeVisible();
  await expect(box.getByRole("table")).toBeVisible();
  expect(await chartRows(box).count(), "score plot has no rows").toBeGreaterThan(0);
}

async function expectFiniteDots(box) {
  const dots = await box.locator('svg g[aria-label="dot"] circle').evaluateAll((nodes) => nodes.map((node) =>
    ["cx", "cy"].every((attr) => node.hasAttribute(attr) && Number.isFinite(Number(node.getAttribute(attr)))),
  ));
  expect(dots.length, "the plot has no scored dots").toBeGreaterThan(0);
  expect(dots.every(Boolean), "every plotted score must have finite coordinates").toBe(true);
}

test("null scores make no dots and a new published model is shown as unclassified", async ({ page }) => {
  // Produce the small parquet in DuckDB to exercise the same query as the site
  // without depending on a dry station in the rolling published window.
  await page.route("**/scorecard-test-fixture", (route) => route.fulfill({
    contentType: "text/html",
    body: '<main><div id="dry"></div><div id="partial"></div></main>',
  }));
  await gotoOk(page, "/scorecard-test-fixture");
  const events = await page.evaluate(async () => {
    const { initDB, renderMetric, STATS_URL } = await import("/scorecard.js");
    const db = await initDB();
    const conn = await db.connect();
    try {
      await conn.query(`COPY (
        SELECT station_id, model, value, 'precipitation_surface' AS variable, 'ETS' AS metric,
          604800000000000::BIGINT AS "window", 86400000000000::BIGINT AS lead_time
        FROM (VALUES ('DRY', 'ECMWF IFS ENS', NULL), ('MIX', 'ECMWF IFS ENS', 0.2751),
          ('MIX', 'Newly Published Model', 0.2749), ('MIX', 'NOAA GEFS', 0.2700),
          ('MIX', 'NOAA GFS', NULL)) AS scores(station_id, model, value)
      ) TO 'fixture.parquet' (FORMAT parquet)`);
      await db.registerFileBuffer(STATS_URL, await db.copyFileToBuffer("fixture.parquet"));
    } finally {
      await conn.close();
    }
    const events = [];
    window.Sentry = { captureException: (error) => events.push(error.message) };
    const options = {
      variable: "precipitation_surface", metric: "ETS", windowDays: 7,
      scope: "station", stateAbbr: "IL", latitude: 41.97, longitude: -87.9,
    };
    await renderMetric(document.querySelector("#dry"), { ...options, stationIds: ["DRY"] });
    const partial = document.querySelector("#partial");
    for (let index = 0; index < 2; index++) {
      await renderMetric(partial, { ...options, stationIds: ["MIX"] });
    }
    return events;
  });
  await expect(comparison(page, "dry").getByText(/No ETS scores/)).toBeVisible();
  const partial = comparison(page, "partial");
  await expectFiniteDots(partial);
  await expect(partial.locator('svg g[aria-label="dot"] circle')).toHaveCount(3);
  const published = chartRows(partial).filter({ hasText: "Newly Published Model" });
  await expect(published.getByText("Unclassified", { exact: true })).toBeVisible();
  for (const model of ["GFS", "HRDPS"]) {
    const missing = chartRows(partial).filter({ has: page.getByText(model, { exact: true }) });
    await expect(missing.getByText("No score", { exact: true })).toBeVisible();
  }
  const gefs = chartRows(partial).filter({ has: page.getByText("GEFS", { exact: true }) });
  await expect.soft(published.getByText("−0.01", { exact: true })).toBeVisible({ timeout: 3000 });
  await expect(gefs.getByText("−0.01", { exact: true })).toBeVisible();
  await partial.getByRole("combobox", { name: "Table view" }).selectOption("difference");
  await expect.soft(partial.getByRole("row", { name: /^Newly Published Model / }).getByRole("cell").nth(1)).toHaveText("−0.01", {
    timeout: 3000,
  });
  expect(events).toEqual([expect.stringContaining("Newly Published Model")]);
});

test("selecting later leads ranks both views, keeps earlier scores and preserves keyboard focus", async ({ page }) => {
  await gotoOk(page, "/scorecard/");
  await expectComparison(page, "temperature-chart", "RMSE (°C)");
  const box = comparison(page);
  await expect(day(box, 1)).toHaveAttribute("aria-pressed", "true");
  const initial = await names(chartRows(box));
  expect(await tableNames(box)).toEqual(initial);
  const dotOffsets = await box.evaluate((el) => {
    const rows = [...el.querySelectorAll('ol li')].filter((row) => !row.textContent.includes("No score"));
    return [...el.querySelectorAll('svg g[aria-label="dot"] circle')].map((dot, index) => {
      const dotBox = dot.getBoundingClientRect();
      const rowBox = rows[index].getBoundingClientRect();
      return Math.abs(dotBox.y + dotBox.height / 2 - rowBox.y - rowBox.height / 2);
    });
  });
  expect(dotOffsets.length).toBeGreaterThan(0);
  expect(dotOffsets).toHaveLength(await chartRows(box).filter({ hasNotText: "No score" }).count());
  expect(Math.max(...dotOffsets)).toBeLessThan(1);
  const hrrr = box.getByRole("row", { name: /^HRRR / });
  const earlierScore = await hrrr.getByRole("cell").nth(1).innerText();

  await day(box, 5).click();
  const later = await names(chartRows(box));
  expect(later).not.toEqual(initial);
  expect(later).not.toContain("HRRR");
  expect((await tableNames(box)).slice(0, later.length)).toEqual(later);
  await expect(hrrr.getByRole("cell").nth(1)).toHaveText(earlierScore);
  await expect(day(box, 5)).toBeFocused();

  await page.keyboard.press("ArrowLeft");
  await expect(day(box, 4)).toBeFocused();
  await expect(day(box, 4)).toHaveAttribute("aria-pressed", "true");
  await box.getByRole("button", { name: "Next day" }).click();
  await expect(day(box, 5)).toHaveAttribute("aria-pressed", "true");
  await expect(box.getByRole("button", { name: "Next day" })).toBeFocused();
  expect(await names(chartRows(box))).toEqual(later);

  const ifs = box.getByRole("rowheader", { name: "IFS ENS", exact: true });
  await ifs.focus();
  const chartRow = chartRows(box).filter({ has: page.getByText("IFS ENS", { exact: true }) });
  const activeColor = await ifs.evaluate((el) => getComputedStyle(el).color);
  await expect(chartRow).toHaveCSS("color", activeColor);
  const gfs = chartRows(box).filter({ has: page.getByText("GFS", { exact: true }) });
  await expect(gfs).not.toHaveCSS("color", activeColor);
  await gfs.hover();
  await expect(box.getByRole("rowheader", { name: "GFS", exact: true })).toHaveCSS("color", activeColor);
});

test("Tab skips plot rows and enters the table models once, with arrow-key navigation", async ({ page }) => {
  await gotoOk(page, "/scorecard/");
  await expectComparison(page, "temperature-chart", "RMSE (°C)");
  const box = comparison(page);
  await box.getByRole("checkbox", { name: "Station-trained models" }).focus();
  await page.keyboard.press("Tab");
  await expect(box.getByRole("combobox", { name: "Table view" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(day(box, 1)).toBeFocused();
  await page.keyboard.press("Tab");
  const models = box.getByRole("rowheader");
  await expect(models.first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(models.nth(1)).toBeFocused();
  const focused = await models.nth(1).textContent();
  const plotRow = chartRows(box).filter({ has: page.getByText(focused, { exact: true }) });
  await expect(plotRow).toHaveCSS("outline-style", "solid");
  await page.keyboard.press("Tab");
  await expect(box.locator(":focus")).toHaveCount(0);
});

test("filters rerank the comparison and switching the reference changes only differences", async ({ page }) => {
  await gotoOk(page, "/scorecard/");
  const box = comparison(page);
  await expectComparison(page, "temperature-chart", "RMSE (°C)");
  const plotted = await names(chartRows(box));
  const tableMode = box.getByRole("combobox", { name: "Table view" });
  const reference = box.getByRole("combobox", { name: "Reference" });
  await expect(tableMode).toHaveValue("score");
  await expect(reference).toHaveValue("ECMWF IFS ENS");
  await tableMode.selectOption("difference");
  const gfs = box.getByRole("row", { name: /^GFS / }).getByRole("cell").nth(1);
  const difference = await gfs.innerText();
  expect(difference).toMatch(/^[+−]/);
  await reference.selectOption("NOAA GFS");
  await expect(gfs).toHaveText("0.00");
  expect(await names(chartRows(box))).toEqual(plotted);
  await reference.selectOption("NOAA RRFS, virtual");
  await day(box, 5).click();
  await expect(box.getByText(/RRFS reference unavailable at this lead .*forecast horizon/)).toBeVisible();
  await expect(box.getByRole("row", { name: /^GFS / }).getByRole("cell").nth(5)).toHaveText("·");
  await day(box, 1).click();

  await box.getByRole("checkbox", { name: "Regional models" }).uncheck();
  await expect(box.getByText(/RRFS reference hidden by the Regional models filter/)).toBeVisible();
  await expect(reference).toHaveValue("NOAA RRFS, virtual");
  await expect(reference.getByRole("option", { name: /^RRFS / })).toBeDisabled();
  await expect(reference.getByRole("option", { name: "HRRR", exact: true })).toHaveCount(0);
  expect(await names(chartRows(box))).not.toContain("HRRR");
  await box.getByRole("checkbox", { name: "Station-trained models" }).uncheck();
  expect(await names(chartRows(box))).not.toContain("WN3 stn");
  await expect(box.getByRole("rowheader", { name: "WN3 stn", exact: true })).toHaveCount(0);
  await tableMode.selectOption("rank");
  const rankOne = box.getByRole("row").nth(1).getByRole("cell").nth(1);
  await expect(rankOne).toHaveText("1");

  await page.selectOption("#temp-metric", "Bias");
  await expectComparison(page, "temperature-chart", "Bias (°C)");
  await expect(reference).toHaveCount(0);
  await expect(tableMode.getByRole("option", { name: "Differences" })).toHaveCount(0);
  await expect(box.getByText(/target of 0/)).toBeVisible();
});

test("a GFS reference remains selected when switching to CRPS and recovers on RMSE", async ({ page }) => {
  await gotoOk(page, "/scorecard/");
  const box = comparison(page);
  await expectComparison(page, "temperature-chart", "RMSE (°C)");
  const reference = box.getByRole("combobox", { name: "Reference" });
  await reference.selectOption("NOAA GFS");
  await page.selectOption("#temp-metric", "CRPS");
  await expectComparison(page, "temperature-chart", "CRPS (°C)");
  await expect(reference).toHaveValue("NOAA GFS");
  await expect(reference.getByRole("option", { name: /^GFS / })).toBeDisabled();
  await expect(reference.getByRole("option", { name: "WN3", exact: true })).toHaveCount(0);
  await expect(box.getByText(/GFS reference cannot be scored for CRPS/)).toBeVisible();
  await page.selectOption("#temp-metric", "RMSE");
  await expectComparison(page, "temperature-chart", "RMSE (°C)");
  await expect(reference).toHaveValue("NOAA GFS");
  await expect(box.getByText("Differences from GFS.")).toBeVisible();
});

test("at 360 pixels every comparison fits the page and its table scrolls with the model names", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  for (const { path, charts } of PAGES) {
    await gotoOk(page, path);
    const id = charts.find((name) => !name.endsWith("-obs"));
    await expectComparison(page, id, "RMSE (°C)");
    const box = comparison(page, id);
    await expect(chartRows(box).getByText("Point · Regional", { exact: true }).first()).toBeVisible();
    await expect(chartRows(box).getByText("Mean · Station-trained", { exact: true }).first()).toBeVisible();
    const table = box.getByRole("table");
    const view = box.getByRole("combobox", { name: "Table view" });
    await expect(view).toHaveValue("rank");
    await view.selectOption("score");
    const sizes = await table.evaluate((el) => {
      const scroller = el.parentElement;
      const name = el.querySelector("tbody th");
      const left = name.getBoundingClientRect().left;
      scroller.scrollLeft = scroller.scrollWidth;
      return {
        pageWidth: document.documentElement.scrollWidth,
        viewport: document.documentElement.clientWidth,
        scroll: scroller.scrollLeft,
        nameShift: name.getBoundingClientRect().left - left,
      };
    });
    expect(sizes.pageWidth, path).toBeLessThanOrEqual(sizes.viewport);
    expect(sizes.scroll, path).toBeGreaterThan(0);
    expect(Math.abs(sizes.nameShift), path).toBeLessThan(1);
  }

  await gotoOk(page, "/scorecard/");
  await page.selectOption("#precip-metric", "MAE");
  await expectComparison(page, "precipitation-chart", "MAE (mm/s)");
  const ticks = await comparison(page, "precipitation-chart")
    .locator('svg [aria-label="x-axis tick label"] text')
    .evaluateAll((labels) => labels.map((label) => {
      const { left, right } = label.getBoundingClientRect();
      return { left, right };
    }).sort((a, b) => a.left - b.left));
  expect(ticks.length).toBeGreaterThan(1);
  for (let index = 1; index < ticks.length; index++) {
    expect(ticks[index].left, "precipitation axis labels overlap").toBeGreaterThan(ticks[index - 1].right);
  }
});

test("precipitation MAE keeps distinct tick labels inside the track as scores and width change", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.route("**/scorecard-axis-fixture", (route) => route.fulfill({
    contentType: "text/html",
    body: '<link rel="stylesheet" href="/main.css"><main class="content"><div id="precipitation-chart" class="scorecard-chart"></div></main>',
  }));
  await gotoOk(page, "/scorecard-axis-fixture");
  // Use the normal parquet query with repeatable ranges, including a day whose
  // three nice ticks crowd the phone layout.
  await page.evaluate(async () => {
    const { initDB, renderMetric, STATS_URL } = await import("/scorecard.js");
    const db = await initDB();
    const conn = await db.connect();
    try {
      await conn.query(`COPY (
        SELECT 'TEST' AS station_id, model,
          CASE WHEN model = 'NOAA GFS' THEN high ELSE low END AS value,
          'precipitation_surface' AS variable, 'MAE' AS metric,
          604800000000000::BIGINT AS "window", day * 86400000000000::BIGINT AS lead_time
        FROM (VALUES (1, 3.02e-5, 4.005e-5), (2, 8e-8, 3.1e-7),
          (3, 1.200e-4, 1.206e-4), (4, 6e-4, 1.2e-3)) AS ranges(day, low, high)
        CROSS JOIN (VALUES ('NOAA GFS'), ('ECMWF IFS ENS')) AS models(model)
      ) TO 'axis-fixture.parquet' (FORMAT parquet)`);
      await db.registerFileBuffer(STATS_URL, await db.copyFileToBuffer("axis-fixture.parquet"));
    } finally {
      await conn.close();
    }
    await renderMetric(document.querySelector("#precipitation-chart"), {
      variable: "precipitation_surface", metric: "MAE", windowDays: 7,
    });
  });
  const box = comparison(page, "precipitation-chart");
  const plotTrack = box.getByRole("img", { name: "MAE (mm/s)" }).locator("..");
  for (const width of [360, 320, 540, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    for (const lead of [1, 2, 3, 4]) {
      await test.step(`${width}px, day ${lead}`, async () => {
        await day(box, lead).click();
        const { ticks, track } = await plotTrack.evaluate((track) => {
          const { left, right } = track.getBoundingClientRect();
          const labels = track.querySelectorAll('svg [aria-label="x-axis tick label"] text');
          return {
            track: { left, right },
            ticks: Array.from(labels, (label) => {
              const { left, right } = label.getBoundingClientRect();
              return { left, right, value: Number(label.textContent) };
            }).sort((a, b) => a.left - b.left),
          };
        });
        expect(ticks.length).toBeGreaterThanOrEqual(width <= 360 && lead === 3 ? 1 : 2);
        expect(new Set(ticks.map(({ value }) => value)).size).toBe(ticks.length);
        let previous = track.left;
        for (const tick of ticks) {
          expect(tick.left, "precipitation axis labels overlap or clip on the left").toBeGreaterThan(previous);
          expect(tick.right, "precipitation axis labels clip on the right").toBeLessThanOrEqual(track.right);
          previous = tick.right;
        }
      });
    }
  }
});

test("station observations and scores update for every window and metric option", async ({ page }) => {
  const errors = collectPageErrors(page);
  await gotoOk(page, "/scorecard/station/YKM/");
  for (const [kind, variable, defaultMetric] of [
    ["temp", "temperature_2m", "RMSE"],
    ["precip", "precipitation_surface", "ETS"],
  ]) {
    const windows = page.locator(`#${kind}-window`).getByRole("option");
    const metricSelect = page.locator(`#${kind}-metric`);
    expect(await windows.evaluateAll((options) => options.map((option) => option.value))).toEqual(WINDOWS);
    for (const window of WINDOWS) {
      await page.selectOption(`#${kind}-window`, window);
      await expectPlot(page, `${variable}-obs`);
      await expectStationMetric(page, variable, defaultMetric, window);
      if (kind === "temp" && window === "90") {
        await metricSelect.selectOption("MAE");
        await expectStationMetric(page, variable, "MAE", window);
        await metricSelect.selectOption(defaultMetric);
      }
    }
    // A short dry window can have undefined frequency bias and skill scores.
    await page.selectOption(`#${kind}-window`, "180");
    await expectPlot(page, `${variable}-obs`);
    await expectStationMetric(page, variable, defaultMetric, "180");
    for (const metric of await metricSelect.getByRole("option").evaluateAll(
      (options) => options.map((option) => option.value),
    )) {
      await metricSelect.selectOption(metric);
      await expectStationMetric(page, variable, metric, "180");
    }
  }
  expect(errors).toEqual([]);
});

async function expectStationMetric(page, variable, metric, window) {
  const id = `${variable}-score`;
  const label = metricTitle(metric, variable);
  const box = comparison(page, id);
  if (variable === "temperature_2m" && ["90", "180"].includes(window) && ["RMSE", "MAE"].includes(metric)) {
    await test.step(`YKM ${window}-day temperature ${metric} has finite scores`, async () => {
      await expectComparison(page, id, label);
      await expectFiniteDots(box);
    });
    return;
  }
  await expect(box.getByRole("img", { name: label }).or(box.getByText(/^No .+ (data|scores) for the last /))).toBeVisible({
    timeout: 90_000,
  });
}

async function publishedQuery(page, sql) {
  return page.evaluate(async ({ module, sql }) => {
    const { initDB, STATS_URL } = await import(module);
    const db = await initDB();
    const conn = await db.connect();
    try {
      return (await conn.query(sql.replaceAll("$statistics", STATS_URL))).toArray().map((row) =>
        Object.fromEntries(Object.entries(row.toJSON()).map(
          ([key, value]) => [key, typeof value === "bigint" ? Number(value) : value],
        )),
      );
    } finally {
      await conn.close();
    }
  }, { module: await scorecardModule(page), sql });
}

function metricTitle(metric, variable) {
  const [name, series] = metric.split("_");
  const label = name === "FrequencyBias" ? "Frequency Bias" : name;
  const units = ["Bias", "RMSE", "MAE", "CRPS"].includes(name)
    ? (variable === "temperature_2m" ? " (°C)" : " (mm/s)")
    : "";
  return label + (series ? " (model-calibrated)" : "") + units;
}

test("every published metric can be selected and scored in its own units", async ({ page }) => {
  const errors = collectPageErrors(page);
  await gotoOk(page, "/scorecard/");
  await expectComparison(page, "temperature-chart", "RMSE (°C)");
  const published = await publishedQuery(page, "SELECT DISTINCT variable, metric, model FROM '$statistics' ORDER BY ALL");
  const models = page.locator("details").filter({ has: page.getByText("Models", { exact: true }) });
  await models.getByText("Models", { exact: true }).click();
  const listedModels = await models.getByRole("link").allTextContents();
  expect([...new Set(published.map(({ model }) => model))].filter((name) => !listedModels.includes(name)),
    "published models missing from the Models key").toEqual([]);
  const weatherNext3 = models.getByRole("link", { name: /Google WeatherNext 3/ });
  await expect(weatherNext3).toHaveCount(4);
  for (const link of await weatherNext3.all()) {
    await expect(link.locator("..").getByText(/Scored on the supplied ensemble mean/)).toBeVisible();
  }
  const tempRows = chartRows(comparison(page));
  for (const name of ["WN3", "WN3 stn", "WN3 48h", "WN3 48h stn", "REFS"]) {
    await expect(tempRows.filter({ has: page.getByText(name, { exact: true }) }).getByText(/^Mean\b/)).toBeVisible();
  }
  for (const [variable, select, id] of [
    ["temperature_2m", "#temp-metric", "temperature-chart"],
    ["precipitation_surface", "#precip-metric", "precipitation-chart"],
  ]) {
    const offered = await page.locator(select).getByRole("option").evaluateAll(
      (options) => options.map(({ value }) => value),
    );
    expect(offered.toSorted()).toEqual([...new Set(published.filter((p) => p.variable === variable).map((p) => p.metric))]);
    for (const metric of offered) {
      await page.selectOption(select, metric);
      await expectComparison(page, id, metricTitle(metric, variable));
      await expectFiniteDots(comparison(page, id));
      if (metric === "CRPS" || metric === "CRPS_bc") {
        const models = await names(chartRows(comparison(page, id)));
        expect(models.toSorted()).toEqual(["AIFS ENS", "GEFS", "IFS ENS", "RRFS ENS", "WN2"]);
        await expect(comparison(page, id).getByText(/CRPS requires individual ensemble members/)).toBeVisible();
      }
    }
  }
  expect(errors).toEqual([]);
});

for (const [index, days] of WINDOWS.slice(1).entries()) {
  test(`country scores are available for every metric at ${days} days`, async ({ page }) => {
    await page.setViewportSize({ width: index % 2 ? 360 : 1280, height: 900 });
    await gotoOk(page, "/scorecard/");
    await page.selectOption("#window", days);
    for (const [kind, id, variable] of [
      ["temp", "temperature-chart", "temperature_2m"],
      ["precip", "precipitation-chart", "precipitation_surface"],
    ]) {
      const select = page.locator(`#${kind}-metric`);
      const metrics = await select.getByRole("option").evaluateAll((opts) => opts.map((opt) => opt.value));
      expect(metrics.length).toBeGreaterThan(1);
      for (const metric of metrics) {
        await select.selectOption(metric);
        await expectComparison(page, id, metricTitle(metric, variable));
        await expectFiniteDots(comparison(page, id));
      }
    }
  });
}

test("an obsolete missing-window response cannot replace the latest station selection", async ({ page }) => {
  await gotoOk(page, "/scorecard/station/YKM/");
  await expectComparison(page, "temperature_2m-score", "RMSE (°C)");
  await page.evaluate(async (module) => {
    const { renderMetric } = await import(module);
    const box = document.getElementById("temperature_2m-score");
    await Promise.all([
      renderMetric(box, { variable: "temperature_2m", metric: "RMSE", windowDays: 999 }),
      renderMetric(box, { variable: "temperature_2m", metric: "MAE", windowDays: 7, stationIds: ["YKM"] }),
    ]);
  }, await scorecardModule(page));
  await expectComparison(page, "temperature_2m-score", "MAE (°C)");
  await expect(chartRows(comparison(page, "temperature_2m-score")).getByText("1 station", { exact: true }).first()).toBeVisible();
});

test("country scores and coverage agree with individual station scores for days 1 and 5", async ({ page }) => {
  await gotoOk(page, "/scorecard/");
  await expectComparison(page, "temperature-chart", "RMSE (°C)");
  const box = comparison(page);
  for (const [metric, expectedLabel] of [["RMSE", "RMSE (°C)"], ["RMSE_bc", "RMSE (model-calibrated) (°C)"]]) {
    await page.selectOption("#temp-metric", metric);
    await expectComparison(page, "temperature-chart", expectedLabel);
    const stations = await publishedQuery(page, `
      SELECT lead_time / 86400000000000 AS day, station_id, value FROM '$statistics'
      WHERE variable = 'temperature_2m' AND metric = '${metric}' AND model = 'NOAA GFS'
        AND "window" IN (15552000000000, 15552000000000000)
        AND lead_time IN (86400000000000, 432000000000000) AND value IS NOT NULL
    `);
    for (const lead of [1, 5]) {
      const atLead = stations.filter((row) => row.day === lead);
      expect(atLead.length).toBeGreaterThan(100);
      const mean = atLead.reduce((sum, { value }) => sum + value, 0) / atLead.length;
      await day(box, lead).click();
      const gfs = chartRows(box).filter({ has: page.getByText("GFS", { exact: true }) });
      await expect(gfs.getByText(mean.toFixed(2), { exact: true })).toBeVisible();
      await expect(gfs.getByText(`${new Set(atLead.map((row) => row.station_id)).size} stations`, { exact: true })).toBeVisible();
    }
  }
});
