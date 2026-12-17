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
  test(`${name} renders every chart`, async ({ page }) => {
    const errors = collectPageErrors(page);
    await gotoOk(page, path);

    for (const id of charts) await expectPlot(page, id);

    const comparisons = page.getByRole("figure", { name: "Daily comparison" });
    await expect(comparisons).toHaveCount(2);
    for (const comparison of await comparisons.all()) {
      await expect(comparison.getByRole("listitem").first()).toBeVisible();
    }

    expect(errors, `${name} logged console errors`).toEqual([]);
  });
}

// A query that returns no rows is the failure mode that hid the 2026-07-19 units
// change for nine days: nothing throws, so Sentry's global handlers see nothing
// and the page just shows an empty-state box. `windowIsPublished` is what turns
// that into an alert, and it is only useful if it fires on real drift and stays
// silent otherwise — an alert that cries wolf on every offline station would be
// muted within a week. Both directions are checked here against live data.
test("an unpublished window is reported and says so, an empty station is not", async ({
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

  const result = await page.evaluate(async () => {
    // Import the exact specifier the page used, cache-busting query string and
    // all. A bare "/scorecard.js" is a different module key, so it would get a
    // second module instance with its own cold `_dbReady` — booting a second
    // DuckDB-WASM worker and leaving the page's warm one untouched, which is the
    // opposite of what the comment above is relying on.
    const spec = performance
      .getEntriesByType("resource")
      .map((e) => e.name)
      .find((n) => n.includes("/scorecard.js"));
    const { renderMetric } = await import(spec ?? "/scorecard.js");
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
  });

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
  expect(result.emptyStation.message).toBe(
    "No RMSE data for the last 180 days.",
  );
});

// The default view only proves one lookback window and one metric work. Both are
// user-driven inputs to the same WHERE clause — the window is compared against a
// duration column, so a units change can break some windows and not others, and
// each metric is matched by name against a column of strings the pipeline writes.
// Walk both lookbacks and then check every metric with the longest lookback.
//
// This runs on a station page rather than the index: the queries are identical
// apart from a station filter, and filtering to one station keeps a dozen
// re-renders to a few seconds each instead of a full-file scan apiece.
test("station charts re-render for every window and metric option", async ({
  page,
}) => {
  const errors = collectPageErrors(page);
  await gotoOk(page, "/scorecard/station/YKM/");
  await expectPlot(page, "temperature_2m-score");

  const optionValues = (selector) =>
    page
      .locator(`${selector} option`)
      .evaluateAll((opts) => opts.map((o) => o.value));

  for (const [prefix, variable, observation] of [
    ["temp", "temperature_2m", "Temperature"],
    ["precip", "precipitation_surface", "Precipitation"],
  ]) {
    const windowSelect = `#${prefix}-window`;
    const metricSelect = `#${prefix}-metric`;
    const label = () => page.locator(`${metricSelect} option:checked`).textContent();
    const scoreId = `${variable}-score`;
    const obs = page.locator(`#${variable}-obs`);
    const options = await optionValues(windowSelect);
    expect(options).toEqual(SWEEP_WINDOWS);
    for (const days of options) {
      await test.step(`${observation}, ${days} days`, async () => {
        await page.selectOption(windowSelect, days);
        const metric = await label();
        const short = days !== "180";
        await expectMetricPlot(page, scoreId, metric, {
          allowEmptyDay: true,
          emptyWindow: short ? new RegExp(`^No ${escapeRegex(metric)} (data|scores) for the last ${days} days`) : null,
        });
        const axis = obs.locator("svg").getByText(observation, { exact: false });
        const empty = obs.getByRole("status").filter({ hasText: `No ${observation.toLowerCase()} observations for the last ${days} days.` });
        await expect(short ? axis.or(empty) : axis).toBeVisible({ timeout: 90_000 });
      });
    }

    // Walk the metric options against a long window, where a short dry spell
    // cannot stand in for a working metric query.
    await page.selectOption(windowSelect, "180");
    const metrics = await optionValues(metricSelect);
    expect(metrics.length, `${metricSelect} offers no metrics`).toBeGreaterThan(1);
    for (const metric of metrics) {
      await test.step(`${observation}, ${metric}`, async () => {
        await page.selectOption(metricSelect, metric);
        await expectMetricPlot(page, scoreId, await label());
      });
    }
  }

  expect(errors, "station page logged console errors").toEqual([]);
});

// The station walk above filters to one station; the index charts average every
// station, so their data shape (which models reach which leads, how many bars a
// facet holds) is the one most readers see. This draws every chart the index
// offers, both variables × every metric × every window, at a desktop width and a
// phone width set before the page loads, so each width's first render counts too.
// One test per width and window keeps each within the per-test timeout and lets a
// retry repeat only the combination that failed.
//
// Check the selected metric's caption, finite values on overview marks, and
// the daily dots and their numeric labels. The fixed axes can render alone.
//
// This runs against the dev server's origin, which the parquet's CORS allows; an
// origin the CORS rules leave out fails every chart and is not something this
// can see.
async function expectMetricPlot(page, id, label, { allowEmptyDay = false, emptyWindow = null } = {}) {
  const box = page.locator(`#${id}`);
  let state = "an empty container";

  await expect
    .poll(
      async () => {
        const seen = await box.evaluate((el) => ({
          yLabel:
            el.querySelector('figure[aria-label="Model scores by forecast day"] figcaption strong')?.textContent?.trim() ??
            null,
          values: [...el.querySelectorAll('svg[aria-label$="grouped model scores"] title')].map(
            (t) => Number(t.textContent.slice(t.textContent.lastIndexOf(": ") + 2)),
          ),
          dots: [...el.querySelectorAll('[aria-label="Ranked models"] svg circle')].map((dot) => [
            dot.cx.baseVal.value, dot.cy.baseVal.value, dot.r.baseVal.value,
          ]),
          scores: [...el.querySelectorAll('[aria-label="Ranked models"] svg text')].map(
            (text) => Number(text.textContent),
          ),
          emptyDay: [...el.querySelectorAll('figure[aria-label="Daily comparison"] small')].some(
            (note) => note.getClientRects().length && note.textContent === "No scores for this forecast day.",
          ),
          status: el.querySelector("p")?.textContent?.trim() || null,
        }));
        if (seen.yLabel === label || seen.yLabel?.startsWith(`${label} [`)) {
          // Plot replaces the whole chart at once, so a labelled plot is final.
          const hasDailyScores = seen.dots.length > 0 &&
            seen.dots.every(([x, y, radius]) => Number.isFinite(x) && Number.isFinite(y) && radius > 0) &&
            seen.scores.length === seen.dots.length && seen.scores.every(Number.isFinite);
          const hasOverviewScores = seen.values.length > 0 && seen.values.every(Number.isFinite);
          if (hasOverviewScores && (hasDailyScores || (allowEmptyDay && seen.emptyDay))) {
            state = "rendered a plot";
          } else {
            state = `a plot with ${seen.values.length} overview values, ${seen.dots.length} daily dots and ${seen.scores.length} daily scores`;
          }
          return true;
        }
        state = seen.status || `a plot labelled ${seen.yLabel}`;
        return Boolean(seen.status) && seen.status !== LOADING_TEXT;
      },
      { message: `#${id} never drew its ${label} plot`, timeout: 90_000, intervals: [500] },
    )
    .toBe(true);

  if (emptyWindow?.test(state)) return;
  expect(state, `#${id} should have rendered its ${label} plot`).toBe("rendered a plot");
}

const SWEEP_WIDTHS = { desktop: 1280, phone: 390 };
const SWEEP_WINDOWS = ["180", "90", "30", "14", "7"];
const SWEEP_CHARTS = [
  ["#temp-metric", "temperature-chart"],
  ["#precip-metric", "precipitation-chart"],
];

for (const [device, width] of Object.entries(SWEEP_WIDTHS)) {
  for (const days of SWEEP_WINDOWS) {
    test(`scorecard index draws every metric at ${days} days on ${device}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      const errors = collectPageErrors(page);
      await gotoOk(page, "/scorecard/");

      const windows = await page
        .locator("#window option")
        .evaluateAll((opts) => opts.map((o) => o.value));
      expect(windows, "the window options changed; update SWEEP_WINDOWS").toEqual(
        SWEEP_WINDOWS,
      );

      const charts = [];
      for (const [select, id] of SWEEP_CHARTS) {
        const options = await page
          .locator(`${select} option`)
          .evaluateAll((opts) =>
            opts.map((o) => ({ value: o.value, label: o.textContent, selected: o.selected })),
          );
        expect(options.length, `${select} offers no metrics`).toBeGreaterThan(0);
        charts.push({ select, id, options });
      }
      const settleDefaults = async () => {
        for (const { id, options } of charts) {
          await expectMetricPlot(page, id, options.find((o) => o.selected).label);
        }
      };

      // The page's own first render, at the default window.
      await settleDefaults();
      // Picking the default window again still fires a change and redraws both.
      await page.selectOption("#window", days);
      await settleDefaults();

      for (const { select, id, options } of charts) {
        for (const { value, label, selected } of options) {
          if (selected) continue;
          await test.step(value, async () => {
            await page.selectOption(select, value);
            await expectMetricPlot(page, id, label);
          });
        }
      }

      expect(errors, `${days} days on ${device} logged console errors`).toEqual([]);
    });
  }
}

// Reuse the page's DuckDB worker. Calculate the displayed station means from
// station-level values in JS so the check can catch mistakes in the chart SQL.
const PAGE_MODULE = () =>
  performance.getEntriesByType("resource").map((entry) => entry.name)
    .find((name) => name.includes("/scorecard.js")) ?? "/scorecard.js";

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

test("day one shows the published scores and contributing station counts in best-first order", async ({ page }) => {
  const errors = collectPageErrors(page);
  await gotoOk(page, "/scorecard/");
  for (const [id, select, variable, metric, distance] of [
    ["temperature-chart", "#temp-metric", "temperature_2m", "RMSE", (value) => value],
    ["temperature-chart", "#temp-metric", "temperature_2m", "Bias", Math.abs],
    ["precipitation-chart", "#precip-metric", "precipitation_surface", "ETS", (value) => -value],
    ["precipitation-chart", "#precip-metric", "precipitation_surface", "FrequencyBias", (value) => Math.abs(value - 1)],
  ]) {
    await page.selectOption(select, metric);
    const label = await page.locator(`${select} option:checked`).textContent();
    await expectMetricPlot(page, id, label);
    const published = await page.evaluate(async ({ spec, variable, metric }) => {
      const { initDB, STATS_URL, encodedWindowValues } = await import(spec);
      const db = await initDB();
      const conn = await db.connect();
      try {
        return (await conn.query(`
          SELECT station_id, model, value FROM '${STATS_URL}'
          WHERE variable = '${variable}' AND metric = '${metric}'
            AND "window" IN (${encodedWindowValues(180).join(",")})
            AND CAST(lead_time / 86400000000000 AS INTEGER) = 1
        `)).toArray().map((row) => row.toJSON());
      } finally {
        await conn.close();
      }
    }, { spec: await page.evaluate(PAGE_MODULE), variable, metric });
    const summary = new Map();
    for (const { station_id, model, value } of published) {
      if (model === "ECCC HRDPS" || !Number.isFinite(value)) continue;
      const stats = summary.get(model) ?? { sum: 0, n: 0, ids: new Set() };
      stats.sum += value;
      stats.n++;
      stats.ids.add(station_id);
      summary.set(model, stats);
    }
    const expected = [...summary].map(([model, { sum, n, ids }]) => ({
      model: model.replace(/, virtual$/, ""), score: sum / n, stations: ids.size,
    })).sort((a, b) => distance(a.score) - distance(b.score));
    expect(expected.length).toBeGreaterThan(1);
    const box = page.locator(`#${id}`);
    const list = scores(box).getByRole("listitem");
    const labels = await list.allTextContents();
    expect(labels).toHaveLength(expected.length);
    const modelPrefix = (model) => new RegExp(`(?:^|\\()${escapeRegex(model)}\\)?: `);
    for (const { model, score, stations } of expected) {
      const text = labels.find((entry) => modelPrefix(model).test(entry));
      expect(text, model).toBeDefined();
      expect(text).toContain(`: ${score.toPrecision(3)}`);
      expect(text).toContain(`. ${stations.toLocaleString("en-US")} ${stations === 1 ? "station" : "stations"}`);
    }
    const distances = labels.map((label) => distance(expected.find(({ model }) => modelPrefix(model).test(label)).score));
    for (let i = 1; i < distances.length; i++) expect(distances[i] + 1e-12).toBeGreaterThanOrEqual(distances[i - 1]);
    const gfs = expected.find(({ model }) => model === "NOAA GFS");
    const byDay = overview(box);
    const day1 = byDay.getByRole("button", { name: "Day 1", exact: true });
    await expect(day1).toHaveAttribute("aria-pressed", "true");
    const day = await day1.boundingBox();
    const gfsValues = await byDay.locator('svg[aria-label$="grouped model scores"] title').evaluateAll((titles, bounds) =>
      titles.filter((title) => {
        const mark = title.parentElement.getBoundingClientRect();
        const center = mark.x + mark.width / 2;
        return title.textContent.startsWith("NOAA GFS: ") && center > bounds.x && center < bounds.x + bounds.width;
      }).map((title) => title.textContent), day);
    expect(gfsValues).toEqual([`NOAA GFS: ${gfs.score.toPrecision(3)}`]);
    await expect(daily(box).getByText(/IFS ENS reference/)).toBeVisible();
  }
  expect(errors).toEqual([]);
});

// The dropdowns, the metric directions, and the pinned model colors are all
// hand-kept lists in scorecard.js. The unit tests hold them consistent with each
// other; only the published file can say whether they still cover what it holds.
// A model can use a stable fallback until its short name, color, horizon and
// ensemble eligibility are configured.
test("every published metric and model is configured", async ({ page }) => {
  await gotoOk(page, "/scorecard/");
  await expectPlot(page, "temperature-chart");

  const found = await page.evaluate(async () => {
    const spec = performance
      .getEntriesByType("resource")
      .map((e) => e.name)
      .find((n) => n.includes("/scorecard.js"));
    const sc = await import(spec ?? "/scorecard.js");
    const db = await sc.initDB();
    const conn = await db.connect();
    const url = sc.STATS_URL;
    try {
      const column = async (sql) =>
        (await conn.query(sql)).toArray().map((r) => r.toJSON());
      return {
        pairs: await column(
          `SELECT DISTINCT variable, metric FROM '${url}' ORDER BY ALL`,
        ),
        models: (await column(`SELECT DISTINCT model FROM '${url}'`)).map(
          (r) => r.model,
        ),
        options: {
          temperature_2m: [...document.querySelector("#temp-metric").options].map((option) => option.value),
          precipitation_surface: [...document.querySelector("#precip-metric").options].map((option) => option.value),
        },
        pinnedModels: [...sc.MODEL_STYLE.keys()],
      };
    } finally {
      await conn.close();
    }
  });

  expect(found.pairs.length, "the file lists no metrics").toBeGreaterThan(0);
  for (const { variable, metric } of found.pairs) {
    expect(
      found.options[variable] ?? [],
      `${variable} ${metric} is published but not offered`,
    ).toContain(metric);
  }
  for (const model of found.models) {
    expect(
      found.pinnedModels,
      `${model} is published without a color in MODEL_STYLE`,
    ).toContain(model);
  }
});

// Exercise the real selectors, queries and renderer against scores whose gaps,
// ties, scale and timing are deliberate. Only the DuckDB CDN module is replaced.
async function openScoreFixture(page, path = "/scorecard/") {
  await page.route("https://cdn.jsdelivr.net/npm/@duckdb/duckdb-wasm@1.28.0/+esm", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      headers: { "access-control-allow-origin": "*" },
      body: `
        export const getJsDelivrBundles = () => ({});
        export const selectBundle = () => ({ mainWorker: "data:text/javascript,", mainModule: "" });
        export class ConsoleLogger {}
        export const LogLevel = {};
        export class AsyncDuckDB {
          async instantiate() {}
          async connect() {
            return {
              close() {},
              async query(sql) {
                const rows = await window.fixtureScores(sql);
                return {
                  toArray: () => rows,
                  schema: { fields: Object.keys(rows[0] ?? {}).map(name => ({ name })) },
                };
              },
            };
          }
        }
      `,
    }),
  );
  await page.addInitScript(() => {
    window.fixtureErrors = [];
    window.Sentry = {
      captureException: (error, { extra }) => window.fixtureErrors.push({ message: error.message, ...extra }),
    };
    window.fixtureQueries = [];
    window.fixtureScores = async (sql) => {
      window.fixtureQueries.push(sql);
      if (sql.includes("SELECT valid AS t")) {
        const since = sql.match(/valid >= '([^']+)'/)[1];
        const observations = (value) => [
          { t: Date.parse(since), station: "YKM", value },
          { t: Date.parse(since) + 86_400_000, station: "YKM", value: value + 4 },
        ];
        if (sql.includes("tmpc")) {
          if (since.startsWith("2026-09-18")) {
            await new Promise((resolve) => { window.releaseOlderObservations = resolve; });
            return observations(30);
          }
          if (since.startsWith("2026-11-17")) {
            await new Promise((_, reject) => {
              window.failOlderObservations = () => reject(new Error("Delayed observation failure"));
            });
          }
          return observations(since.startsWith("2026-12-03") ? 10 : 20);
        }
        if (since.startsWith("2026-12-10")) return observations(0).map((row) => ({ ...row, value: 0 }));
        return observations(since.startsWith("2026-12-03") ? 7 : 1);
      }
      const metric = sql.match(/metric = '([^']+)'/)?.[1];
      if (metric === "RMSE_bc" && window.holdCalibrated) {
        await new Promise((resolve) => { window.releaseCalibrated = resolve; });
      }
      if (metric === "Bias" && window.holdBias) {
        await new Promise((_, reject) => {
          window.rejectBias = () => reject(new Error("Delayed metric failure"));
        });
      }
      if (metric === "Bias" && window.failBias) throw new Error("Fixture query error");
      const from = (lead_time_days, scores) => scores.map(([model, value, stations]) =>
        ({ lead_time_days, model, value, stations }));
      const ordinary = [
        ["NOAA GFS", metric === "MAE" ? 0.813 : 1.25, 9],
        ["NOAA GEFS", 1.8, 9],
        ["ECMWF IFS ENS", 1.25, 8],
        ["ECMWF AIFS ENS", 1.9, 9],
        ["Google WeatherNext 2, virtual", 1.55, 8],
        ["NOAA HRRR", 1.4, 6],
        ["NOAA RRFS ENS, virtual", null, 0],
        ["Google WeatherNext 3, 15 day, 0.1 degree, virtual", 1.41, 8],
        ["Google WeatherNext 3, 15 day, 0.05 degree, station-trained, virtual", 1.42, 8],
        ["Google WeatherNext 3, 48 hour, 0.1 degree, virtual", 1.43, 8],
        ["Google WeatherNext 3, 48 hour, 0.05 degree, station-trained, virtual", 1.44, 8],
        ["New Forecast", 2.1, 7],
      ];
      const precip = [
        ["NOAA GFS", -0.00000125, 9],
        ["NOAA GEFS", 0, 7],
        ["NOAA HRRR", 0.00000125, 8],
        ["ECMWF IFS ENS", 0.0000045, 6],
        ["ECMWF AIFS ENS", null, 0],
        ["ECMWF AIFS Single", 0.0000031, 7],
        ["NOAA RRFS, virtual", -0.0000025, 7],
        ["NOAA RRFS ENS, virtual", 0.0000039, 7],
      ];
      if (sql.includes("precipitation_surface")) {
        if (metric === "FrequencyBias") {
          return [...from(0, [["NOAA GFS", 567, 9]]),
            ...from(1, [["NOAA GFS", 80, 9], ["ECMWF IFS ENS", 49, 6], ["NOAA HRRR", 567, 2]])];
        }
        const scores = precip.map(([m, v, n]) =>
          [m, v === null ? null : metric === "ETS" ? v * 200_000 : metric === "MAE" ? Math.abs(v) : v, n]);
        return [...from(0, scores), ...from(1, scores), ...from(3, scores.filter(([m]) => m !== "ECMWF IFS ENS"))];
      }
      return [...from(0, ordinary), ...from(1, ordinary),
        ...from(2, ordinary.filter(([m]) => m !== "NOAA HRRR")),
        ...[3, 4, 5, 6].flatMap((lead) => from(lead, [["NOAA GEFS", 2.5, 9]])),
        ...from(7, [["NOAA GEFS", null, 0]]),
        ...from(8, [["NOAA GEFS", 3.1, 9]])];
    };
  });
  await gotoOk(page, path);
  const close = page.locator("#latest-close");
  if (await close.isVisible()) await close.click();
}

const overview = (box) => box.getByRole("figure", { name: "Model scores by forecast day" });
const daily = (box) => box.getByRole("figure", { name: "Daily comparison" });
const scores = (box) => daily(box).getByRole("list", { name: "Model scores, best first" });
const bars = (figure) => figure.locator("rect:has(title)");
const modelSwitch = (box, fullName) => box.getByRole("button", {
  name: new RegExp(`(?:^${escapeRegex(fullName)}$| \\(${escapeRegex(fullName)}\\)$)`),
});

async function scoreGeometry(figure) {
  return figure.evaluate((el) => {
    const axis = el.querySelector('svg[aria-label$=" axis"]');
    const plot = el.querySelector('[role="region"] svg');
    const ticks = [...axis.querySelectorAll("text")].map((text) => {
      const { top, bottom } = text.getBoundingClientRect();
      return { label: text.textContent, y: text.getScreenCTM().f, top, bottom };
    });
    const rules = [...plot.querySelectorAll("line")].flatMap((line) => {
      const { width, height, y } = line.getBoundingClientRect();
      const style = getComputedStyle(line);
      if (height || width < plot.clientWidth - 1 || style.stroke === "none" || Number(style.strokeOpacity) === 0) return [];
      return [{ y, dashed: style.strokeDasharray !== "none" }];
    });
    return { ticks, rules };
  });
}

test("perfect and reference rules meet the scores on both normal and wide axes", async ({ page }) => {
  await openScoreFixture(page);
  const box = page.locator("#precipitation-chart");
  await expectMetricPlot(page, "precipitation-chart", "ETS");
  const ranked = daily(box).getByRole("region", { name: "Ranked models" });

  for (const wide of [false, true]) {
    if (wide) {
      await page.selectOption("#precip-metric", "FrequencyBias");
      await expectMetricPlot(page, "precipitation-chart", "Frequency Bias");
      await expect(ranked.getByText("567", { exact: true })).toBeVisible();
    }
    for (const figure of [overview(box), daily(box)]) {
      const { ticks, rules } = await scoreGeometry(figure);
      const perfect = ticks.find(({ label }) => label === "1");
      expect(perfect, "show the perfect value").toBeDefined();
      const solid = rules.filter(({ dashed }) => !dashed).map(({ y }) => y);
      expect(solid.some((y) => Math.abs(y - perfect.y) < 0.1), "align the perfect rule with 1").toBe(true);
      expect(ticks.some(({ label }) => label === "0"), "show zero only when it fits").toBe(!wide);
      const labels = [...ticks].sort((a, b) => a.top - b.top);
      expect(labels.slice(1).every((tick, i) => tick.top >= labels[i].bottom)).toBe(true);
      if (wide) {
        expect(solid.some((y) => y > perfect.y + 0.1 && y < perfect.y + 1), "retain the baseline immediately below 1").toBe(true);
      } else {
        const zero = ticks.find(({ label }) => label === "0");
        expect(solid.some((y) => Math.abs(y - zero.y) < 0.1), "align the baseline with zero").toBe(true);
      }
    }
    const score = wide ? "49.0" : "0.900";
    const label = await ranked.getByText(score, { exact: true }).boundingBox();
    const plotted = await ranked.locator("circle").evaluateAll((dots, scoreX) =>
      dots.map((dot) => dot.getBoundingClientRect()).filter((dot) => Math.abs(dot.x + dot.width / 2 - scoreX) < 1)
        .map((dot) => dot.y + dot.height / 2), label.x + label.width / 2);
    const { rules } = await scoreGeometry(daily(box));
    expect(plotted).toHaveLength(1);
    const reference = rules.filter(({ dashed }) => dashed);
    expect(reference).toHaveLength(1);
    expect(reference[0].y).toBeCloseTo(plotted[0], 1);
    expect(label.y + label.height).toBeLessThan(plotted[0]);
    await expect(daily(box).getByText(/IFS ENS reference/)).toBeVisible();
  }

  await page.selectOption("#precip-metric", "ETS");
  await overview(box).getByRole("button", { name: "Day 3", exact: true }).click();
  await expect(ranked.getByText("0.780", { exact: true })).toBeVisible();
  await expect(daily(box).getByText(/IFS ENS reference/)).toBeHidden();
  expect((await scoreGeometry(daily(box))).rules.filter(({ dashed }) => dashed)).toHaveLength(0);
});

test("overview switches leave the daily models, scores and long leads available", async ({ page }) => {
  await openScoreFixture(page);
  await expect(page.getByRole("combobox", { name: "Temperature metric" })).toHaveValue("RMSE");
  await expect(page.getByRole("combobox", { name: "Precipitation metric" })).toHaveValue("ETS");
  const box = page.locator("#temperature-chart");
  const gfs = modelSwitch(box, "NOAA GFS");
  const gefs = modelSwitch(box, "NOAA GEFS");
  await expect(gfs).toHaveAttribute("aria-pressed", "true");
  await expect(gfs).toHaveAccessibleName(/^GFS\b.*NOAA GFS/);
  await expect(gefs).toHaveAttribute("aria-pressed", "false");
  await expect(overview(box).getByRole("button", { name: "Day 1", exact: true })).toHaveAttribute("aria-pressed", "true");
  const list = scores(box);
  await expect(list.getByRole("listitem").first()).toHaveText(/^GFS.*NOAA GFS.*1\.25 °C.*9 stations/);
  await expect(list.getByRole("listitem").nth(1)).toHaveText(/^IFS ENS.*ECMWF IFS ENS.*1\.25 °C.*8 stations/);
  await expect(list.getByRole("listitem").filter({ hasText: "New Forecast" })).toBeVisible();
  await expect(list.getByRole("listitem").filter({ hasText: "RRFS ENS" })).toHaveCount(0);
  await expect(list.getByRole("listitem").filter({ hasText: /^WN2/ })).toMatchAriaSnapshot(String.raw`
    - listitem:
      - /children: equal
      - strong: WN2
      - text: /Google WeatherNext 2.*1\.55 °C.*8 stations/
  `);
  await expect(list.getByRole("listitem").filter({ hasText: /^WN3 \(/ })).toHaveText(/^WN3.*Google WeatherNext 3.*1\.41 °C.*8 stations/);
  await expect(daily(box).getByRole("region", { name: "Ranked models" }).getByText("1.55", { exact: true })).toBeVisible();

  const firstBar = bars(overview(box)).filter({ has: page.locator("title", { hasText: "NOAA GFS" }) }).first();
  const gfsColor = await firstBar.getAttribute("fill");
  expect(gfsColor).toBeTruthy();
  const gfsSlots = await bars(overview(box)).filter({ has: page.locator("title", { hasText: "NOAA GFS" }) }).evaluateAll((rects) =>
    rects.map((rect, day) => rect.x.baseVal.value - day * rect.ownerSVGElement.width.baseVal.value / 9),
  );
  expect(gfsSlots).toHaveLength(3);
  for (const slot of gfsSlots) expect(slot).toBeCloseTo(gfsSlots[0]);

  const firstDay = await scores(box).innerText();
  await gefs.click();
  await expect(gefs).toBeFocused();
  await expect(firstBar).toHaveAttribute("fill", gfsColor);
  await expect.poll(() => scores(box).innerText()).toBe(firstDay);

  const extraModels = [
    "Google WeatherNext 2",
    "Google WeatherNext 3, 15 day, 0.1 degree",
    "Google WeatherNext 3, 15 day, 0.05 degree, station-trained",
    "Google WeatherNext 3, 48 hour, 0.1 degree",
    "Google WeatherNext 3, 48 hour, 0.05 degree, station-trained",
    "New Forecast",
  ];
  await expect(modelSwitch(box, extraModels[0])).toHaveAccessibleName(/^WN2\b.*Google WeatherNext 2/);
  await expect(modelSwitch(box, extraModels[1])).toHaveAccessibleName(/^WN3\b.*Google WeatherNext 3/);
  for (const name of extraModels) await modelSwitch(box, name).click();
  await expect(modelSwitch(box, extraModels[0])).toHaveAttribute("aria-pressed", "true");
  await expect(modelSwitch(box, extraModels[1])).toHaveAttribute("aria-pressed", "true");
  const extraBars = bars(overview(box)).filter({
    has: page.locator("title", { hasText: /WeatherNext [23]|New Forecast/ }),
  });
  expect(await extraBars.filter({ has: page.locator("title", { hasText: /WeatherNext [23]/ }) })
    .evaluateAll((rects) => new Set(rects.map((rect) => rect.getAttribute("fill"))).size)).toBe(extraModels.length - 1);
  expect(await extraBars.evaluateAll((rects) => Math.min(...rects.map((rect) => rect.getBoundingClientRect().width)))).toBeGreaterThan(7);
  await expect(firstBar).toHaveAttribute("fill", gfsColor);
  const regularModels = ["NOAA GFS", "NOAA GEFS", "ECMWF IFS ENS", "ECMWF AIFS ENS", "NOAA HRRR"];
  for (const name of [...extraModels, ...regularModels]) {
    await modelSwitch(box, name).click();
  }
  await expect(bars(overview(box))).toHaveCount(0);
  await expect.poll(() => scores(box).innerText()).toBe(firstDay);
  await modelSwitch(box, "NOAA HRRR").click();
  const day2 = overview(box).getByRole("button", { name: "Day 2", exact: true });
  await day2.click();
  await expect(day2).toBeFocused();
  await expect(daily(box).getByText(/Day 2/)).toBeVisible();
  await day2.press("End");
  const day8 = overview(box).getByRole("button", { name: "Day 8", exact: true });
  await expect(day8).toBeFocused();
  await expect(day8).toHaveAttribute("aria-pressed", "true");
  await expect(scores(box).getByRole("listitem")).toHaveCount(1);
  await expect(scores(box).getByRole("listitem").first()).toHaveText(/NOAA GEFS.*3\.10/);
  await expect(daily(box).getByText(/Past forecast horizon:.*HRRR/)).toBeVisible();
  await day8.press("ArrowLeft");
  await expect(daily(box).getByText(/No scores for this forecast day/)).toBeVisible();
  await expect(scores(box).getByRole("listitem")).toHaveCount(0);
  await overview(box).getByRole("button", { name: "Day 7", exact: true }).press("ArrowRight");
  await expect(scores(box).getByRole("listitem")).toHaveCount(1);
  await page.getByRole("combobox", { name: "Lookback window" }).selectOption("90");
  await expect(modelSwitch(box, "NOAA GFS")).toHaveAttribute("aria-pressed", "false");
  await expect(modelSwitch(box, "NOAA HRRR")).toHaveAttribute("aria-pressed", "true");
  await expect(day8).toHaveAttribute("aria-pressed", "true");
});

test("calibrated CRPS excludes known means and restores other choices after a slow redraw", async ({ page }) => {
  await openScoreFixture(page);
  const box = page.locator("#temperature-chart");
  const precip = page.locator("#precipitation-chart");
  await modelSwitch(box, "NOAA GFS").click();
  await expect(daily(precip)).toBeVisible();
  const otherScores = await scores(precip).innerText();
  const precipRequests = () => page.evaluate(() =>
    window.fixtureQueries.filter((sql) => sql.includes("precipitation_surface")).length,
  );
  const beforePrecip = await precipRequests();
  await page.evaluate(() => { window.holdCalibrated = true; });
  await page.selectOption("#temp-metric", "RMSE_bc");
  await expect.poll(() => page.evaluate(() => Boolean(window.releaseCalibrated))).toBe(true);
  await page.selectOption("#temp-metric", "CRPS_bc");
  await expect(modelSwitch(box, "NOAA GEFS")).toHaveAttribute("aria-pressed", "true");
  for (const excluded of [/NOAA GFS/, /NOAA HRRR/, /WeatherNext 3/, /New Forecast/]) {
    await expect(box.getByRole("button", { name: excluded })).toHaveCount(0);
    await expect(scores(box).getByRole("listitem").filter({ hasText: excluded })).toHaveCount(0);
  }
  await expect(overview(box).getByText(/New Forecast/)).toBeVisible();
  await page.evaluate(async () => {
    window.releaseCalibrated();
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
  await expect(modelSwitch(box, "NOAA GEFS")).toHaveAttribute("aria-pressed", "true");
  await modelSwitch(box, "NOAA GEFS").click();
  await page.selectOption("#temp-metric", "RMSE");
  await expect(modelSwitch(box, "NOAA GFS")).toHaveAttribute("aria-pressed", "false");
  await page.selectOption("#temp-metric", "CRPS");
  await expect(modelSwitch(box, "NOAA GEFS")).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => scores(precip).innerText()).toBe(otherScores);
  expect(await precipRequests()).toBe(beforePrecip);

  const counts = await page.evaluate(async (moduleUrl) => {
    const { renderMetric } = await import(moduleUrl);
    const before = window.fixtureQueries.length;
    await renderMetric(document.querySelector("#temperature-chart"), {
      variable: "temperature_2m", metric: "RMSE", stationIds: [], windowDays: 180, scope: "state",
    });
    return [before, window.fixtureQueries.length];
  }, await page.evaluate(PAGE_MODULE));
  expect(counts[0]).toBe(counts[1]);
  await expect(daily(box)).toHaveCount(0);
  await page.evaluate(() => { window.failBias = true; });
  await page.selectOption("#temp-metric", "Bias");
  await expect(box.getByRole("status")).toContainText(/Error loading/);
});

test("a superseded metric or observation failure is captured without replacing the latest charts", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-17T12:00:00Z"));
  await openScoreFixture(page, "/scorecard/station/YKM/");
  const id = "temperature_2m-score";
  const obs = page.locator("#temperature_2m-obs");
  const gfs = scores(page.locator(`#${id}`)).getByRole("listitem").filter({ hasText: "NOAA GFS" });
  await expectMetricPlot(page, id, "RMSE");
  await expect(gfs).toHaveText(/NOAA GFS.*1\.25 °C$/);
  await expectPlot(page, "temperature_2m-obs");

  await page.evaluate(() => { window.holdBias = true; });
  await page.selectOption("#temp-metric", "Bias");
  await expect.poll(() => page.evaluate(() => Boolean(window.rejectBias))).toBe(true);
  await page.selectOption("#temp-metric", "MAE");
  await expectMetricPlot(page, id, "MAE");
  await expect(gfs).toHaveText(/NOAA GFS.*0\.813 °C$/);
  await page.evaluate(() => window.rejectBias());
  await expect.poll(() => page.evaluate(() => window.fixtureErrors)).toContainEqual(expect.objectContaining({
    message: "Delayed metric failure", chart: "metric", variable: "temperature_2m", metric: "Bias",
  }));
  await expectMetricPlot(page, id, "MAE");
  await expect(gfs).toHaveText(/NOAA GFS.*0\.813 °C$/);

  await page.selectOption("#temp-window", "90");
  await expect.poll(() => page.evaluate(() => Boolean(window.releaseOlderObservations))).toBe(true);
  await page.selectOption("#temp-window", "30");
  await expect.poll(() => page.evaluate(() => Boolean(window.failOlderObservations))).toBe(true);
  await page.selectOption("#temp-window", "14");
  const currentTick = obs.locator("svg").getByText(/^12(?:\.0+)?$/);
  await expect(currentTick).toBeVisible();
  await page.evaluate(async () => {
    window.failOlderObservations();
    window.releaseOlderObservations();
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
  await expect.poll(() => page.evaluate(() => window.fixtureErrors)).toContainEqual(expect.objectContaining({
    message: "Delayed observation failure", chart: "observations", variable: "temperature_2m", station: "YKM", windowDays: 30,
  }));
  await expect(currentTick).toBeVisible();
  await expectMetricPlot(page, id, "MAE");

  const rain = page.locator("#precipitation_surface-obs svg");
  const rainTick = rain.getByText(/^10(?:\.0+)?$/);
  await expect(rainTick).toBeHidden();
  await page.selectOption("#precip-window", "14");
  await expect(rainTick).toBeVisible();
  await page.selectOption("#precip-window", "7");
  await expect(rain.getByText("Precipitation [mm]", { exact: true })).toBeVisible();
  await expect(rainTick).toBeHidden();
  await expect(currentTick).toBeVisible();
});

test.describe("360 px touch scorecard", () => {
  test.use({ viewport: { width: 360, height: 800 }, hasTouch: true, colorScheme: "dark" });

  test("touch lead selection and independent scrolling keep axes and signed rates legible", async ({ page }) => {
    await openScoreFixture(page);
    const temp = page.locator("#temperature-chart");
    const precip = page.locator("#precipitation-chart");
    const groups = overview(temp).getByRole("region", { name: "Forecast day overview" });
    const day1 = groups.getByRole("button", { name: "Day 1", exact: true });
    await expect(day1).toHaveAttribute("aria-pressed", "true");
    const plot = groups.locator('svg[aria-label$="grouped model scores"]');
    await plot.scrollIntoViewIfNeeded();
    const groupWidth = (await plot.boundingBox()).width / 9;
    await plot.tap({ position: { x: groupWidth * 2.5, y: 75 } });
    const day2 = groups.getByRole("button", { name: "Day 2", exact: true });
    await expect(day2).toHaveAttribute("aria-pressed", "true");
    await expect(daily(temp).getByText(/Day 2/)).toBeVisible();
    const next = daily(temp).getByRole("button", { name: "Next forecast day" });
    for (let i = 0; i < 6; i++) await next.tap();
    const day8 = groups.getByRole("button", { name: "Day 8", exact: true });
    await expect(day8).toHaveAttribute("aria-pressed", "true");
    const viewBounds = await groups.boundingBox();
    const dayBounds = await day8.boundingBox();
    expect(dayBounds.x + dayBounds.width).toBeLessThanOrEqual(viewBounds.x + viewBounds.width + 1);

    const axis = (figure) => figure.locator('g[aria-label="y-axis tick label"]');
    await expect(axis(overview(precip)).getByText("1", { exact: true })).toBeVisible();
    await expect(axis(daily(precip)).getByText("1", { exact: true })).toBeVisible();
    await page.selectOption("#precip-metric", "Bias");
    const comparison = daily(precip);
    const ranked = comparison.getByRole("region", { name: "Ranked models" });
    await expect(scores(precip).getByRole("listitem").first()).toHaveText(/NOAA GEFS.*0\.00 mm\/s.*7 stations/);
    await expect(scores(precip).getByRole("listitem").filter({ hasText: "AIFS ENS" })).toHaveCount(0);
    await expect(axis(comparison).getByText("0", { exact: true })).toBeVisible();

    const labels = ranked.locator('g[aria-label="text"] text');
    const zeroY = (await labels.getByText("0.00", { exact: true }).boundingBox()).y;
    const negativeY = (await labels.getByText("-0.00000125", { exact: true }).boundingBox()).y;
    const positiveY = (await labels.getByText("0.00000450", { exact: true }).boundingBox()).y;
    expect(negativeY).toBeGreaterThan(zeroY);
    expect(zeroY).toBeGreaterThan(positiveY);

    const axisBefore = await axis(comparison).boundingBox();
    const overviewScroll = await groups.evaluate((el) => el.scrollLeft);
    const scroll = await ranked.evaluate((el) => {
      el.scrollLeft = el.scrollWidth;
      return el.scrollLeft;
    });
    expect(scroll).toBeGreaterThan(0);
    expect((await axis(comparison).boundingBox()).x).toBe(axisBefore.x);
    expect(await groups.evaluate((el) => el.scrollLeft)).toBe(overviewScroll);
    const geometry = await comparison.evaluate((figure) => {
      const ticks = [...figure.querySelectorAll('g[aria-label="y-axis tick label"] text')];
      const labels = [...figure.querySelectorAll('g[aria-label="text"] text')];
      const inside = (node) => {
        const bounds = node.getBoundingClientRect();
        const svg = node.ownerSVGElement.getBoundingClientRect();
        return bounds.left >= svg.left && bounds.right <= svg.right &&
          bounds.top >= svg.top && bounds.bottom <= svg.bottom;
      };
      return {
        fits: [...ticks, ...labels].every(inside),
        noOverlap: labels.slice(1).every((label, index) =>
          labels[index].getBoundingClientRect().right < label.getBoundingClientRect().left),
        pageWidth: document.documentElement.scrollWidth,
      };
    });
    expect(geometry).toEqual({ fits: true, noOverlap: true, pageWidth: 360 });
  });
});
