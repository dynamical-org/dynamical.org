import { expect, test } from "@playwright/test";

const COUNTRY = "/scorecard/";
const WASHINGTON = "/scorecard/us-state/wa/";
const YAKIMA = "/scorecard/station/YKM/";

async function gotoScorecard(page, path) {
  const module = page.waitForRequest((request) => new URL(request.url()).pathname === "/scorecard.js");
  const response = await page.goto(path, { waitUntil: "domcontentloaded" });
  expect(response?.status(), path).toBe(200);
  return (await module).url();
}

function comparison(page, variable, metric, series = "raw") {
  return page.getByRole("table", {
    name: new RegExp(`^${variable} ${metric}${series === "calibrated" ? " \\(model-calibrated\\)" : "(?! \\(model-calibrated\\))"}$`),
  });
}

async function expectScores(table) {
  await expect(table.locator("tbody td:not(:last-child)").filter({ hasText: /^[−-]?\d/ }).first())
    .toBeVisible({ timeout: 90_000 });
}

test("read the two main comparisons and both temperature series without choosing a metric", async ({ page }) => {
  await gotoScorecard(page, COUNTRY);
  const rmse = comparison(page, "Temperature", "RMSE");
  const ets = comparison(page, "Precipitation", "ETS");
  const calibrated = comparison(page, "Temperature", "RMSE", "calibrated");
  await expectScores(rmse);
  await expectScores(ets);
  await expectScores(calibrated);
  expect(await page.getByRole("table").all().then(async (tables) =>
    Promise.all(tables.slice(0, 2).map((table) => table.locator("caption").textContent())),
  )).toEqual(["Temperature RMSE", "Precipitation ETS"]);
  await expect(rmse.getByRole("rowheader", { name: /IFS ENS.*reference/i })).toBeVisible();
  await expect(rmse.getByRole("columnheader", { name: "Day 10" })).toBeAttached();
  expect((await ets.boundingBox()).y).toBeGreaterThan((await rmse.boundingBox()).y);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await expect.poll(async () => (await ets.boundingBox()).y).toBeCloseTo((await rmse.boundingBox()).y, 0);
  const regions = page.getByRole("region", { name: /^(Temperature RMSE|Precipitation ETS)$/ });
  expect(await regions.evaluateAll((elements) => elements.every((el) => el.scrollWidth <= el.clientWidth))).toBe(true);
});

test("a phone reader scrolls to day ten by keyboard with the model still in view", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await gotoScorecard(page, WASHINGTON);
  const rmse = comparison(page, "Temperature", "RMSE");
  await expectScores(rmse);
  const scroller = page.getByRole("region", { name: "Temperature RMSE", exact: true });
  const model = rmse.getByRole("rowheader", { name: "GFS", exact: true });
  const dayTen = rmse.getByRole("columnheader", { name: "Day 10" });
  await scroller.focus();
  const before = await model.boundingBox();
  await expect(scroller).toBeFocused();
  for (let i = 0; i < 18; i++) await page.keyboard.press("ArrowRight");
  await expect.poll(async () => {
    const [box, day] = await Promise.all([scroller.boundingBox(), dayTen.boundingBox()]);
    return day.x + day.width <= box.x + box.width + 1;
  }).toBe(true);
  expect((await model.boundingBox()).x).toBeCloseTo(before.x, 0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
});

const TEMP = "temperature_2m";
const PRECIP = "precipitation_surface";
const DAY = 86_400_000_000_000;
const METRICS = [
  ["Temperature", "RMSE"], ["Temperature", "RMSE", "calibrated"],
  ["Temperature", "MAE"], ["Temperature", "MAE", "calibrated"], ["Temperature", "Bias"],
  ["Temperature", "CRPS"], ["Temperature", "CRPS", "calibrated"],
  ["Precipitation", "ETS"], ["Precipitation", "MAE"], ["Precipitation", "Bias"],
  ["Precipitation", "CRPS"], ["Precipitation", "Frequency Bias"],
  ["Precipitation", "HSS"], ["Precipitation", "FSS"],
];

function modelRow(table, model) {
  return table.getByRole("rowheader", { name: model, exact: typeof model === "string" }).locator("..");
}

function dayCell(table, model, day) {
  return modelRow(table, model).getByRole("cell").nth(day - 1);
}

async function publishedRows(page, url, sql) {
  return page.evaluate(async ({ url, sql }) => {
    const { initDB } = await import(url);
    const conn = await (await initDB()).connect();
    try {
      const rows = (await conn.query(sql)).toArray();
      return rows.map((row) => Object.fromEntries(Object.entries(row.toJSON()).map(([key, value]) =>
        [key, typeof value === "bigint" ? Number(value) : value],
      )));
    } finally {
      await conn.close();
    }
  }, { url, sql });
}

const STATS = "'https://assets.dynamical.org/scorecard/statistics.parquet'";

test("all published series render after changing each country lookback", async ({ page }) => {
  const module = await gotoScorecard(page, COUNTRY);
  await expectScores(comparison(page, "Temperature", "RMSE"));
  const lookback = page.getByRole("combobox", { name: "Lookback", exact: true });
  const windows = await lookback.locator("option").evaluateAll((options) => options.map(({ value }) => value));
  expect(windows).toEqual(["180", "90", "30", "14", "7"]);

  const inventory = await publishedRows(page, module, `SELECT DISTINCT variable, metric FROM ${STATS}`);
  const expectedKeys = METRICS.map(([variable, metric, series]) => {
    const key = metric.replace(" ", "") + (series === "calibrated" ? "_bc" : "");
    return `${variable === "Temperature" ? TEMP : PRECIP}/${key}`;
  });
  expect(inventory.map(({ variable, metric }) => `${variable}/${metric}`).sort()).toEqual(expectedKeys.sort());

  // A different independent score for each lookback catches a stale timetable,
  // even when it has the right caption and plenty of real values.
  const rows = await publishedRows(page, module, `
    SELECT "window" AS duration, value FROM ${STATS}
    WHERE model = 'NOAA GFS' AND variable = '${TEMP}' AND metric = 'RMSE' AND lead_time = 0
  `);
  for (const days of windows) {
    await lookback.selectOption(days);
    const values = rows.filter(({ duration, value }) =>
      [DAY * Number(days), (DAY / 1000) * Number(days)].includes(duration) && Number.isFinite(value),
    ).map(({ value }) => value);
    expect(values.length).toBeGreaterThan(0);
    const rmse = values.reduce((sum, value) => sum + value, 0) / values.length;
    await expect(dayCell(comparison(page, "Temperature", "RMSE"), "GFS", 1))
      .toHaveText(new RegExp(`^${rmse.toFixed(2).replace(".", "\\.")}\\b`), { timeout: 90_000 });
    for (const [variable, metric, series] of METRICS) await expectScores(comparison(page, variable, metric, series));
  }
});

test("Washington averages the finite station rows and counts contributing stations for those scores", async ({ page }) => {
  const module = await gotoScorecard(page, WASHINGTON);
  await expectScores(comparison(page, "Temperature", "RMSE"));
  const stations = new Set(await page.locator("#station-list a").evaluateAll((links) =>
    links.map((link) => new URL(link.href).pathname.split("/").at(-2)),
  ));
  expect(stations.size).toBeGreaterThan(1);
  const entries = [
    ["Temperature", "RMSE", "raw", TEMP, "RMSE"],
    ["Temperature", "RMSE", "calibrated", TEMP, "RMSE_bc"],
    ["Precipitation", "ETS", "raw", PRECIP, "ETS"],
  ];
  const raw = await publishedRows(page, module, `
    SELECT variable, metric, station_id, lead_time, value FROM ${STATS}
    WHERE model = 'ECMWF IFS ENS' AND "window" IN (15552000000000000, 15552000000000)
      AND metric IN ('RMSE', 'RMSE_bc', 'ETS')
  `);
  for (const [variable, metric, series, dataVariable, key] of entries) {
    const table = comparison(page, variable, metric, series);
    await expectScores(table);
    const counts = [];
    const ref = /IFS ENS.*reference/i;
    for (let day = 1; day <= 10; day++) {
      const bin = raw.filter((row) => row.variable === dataVariable && row.metric === key &&
        row.lead_time === (day - 1) * DAY && stations.has(row.station_id) && Number.isFinite(row.value));
      const cell = dayCell(table, ref, day);
      expect(bin.length, `${metric}, day ${day} independent station data`).toBeGreaterThan(0);
      const numbers = bin.map(({ value }) => value);
      const average = numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
      const numericText = (await cell.textContent()).split("(")[0].replaceAll("−", "-");
      const decimals = numericText.split(".")[1]?.length ?? 0;
      expect(Number(numericText), `${metric}, day ${day}`).toBeCloseTo(average, decimals);
      counts.push(new Set(bin.map(({ station_id }) => station_id)).size);
    }
    const min = Math.min(...counts);
    const max = Math.max(...counts);
    await expect(modelRow(table, ref).getByRole("cell").last()).toHaveText(min === max ? String(min) : `${min}–${max}`);
  }
});

test("Yakima's independent lookbacks redraw the station observations and the matching scores", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route(/^https:\/\/cdn\.jsdelivr\.net\/npm\/(?:@observablehq\/plot|d3)(?:[@/-]|$)/, (route) => route.abort());
  await gotoScorecard(page, YAKIMA);
  const temp = comparison(page, "Temperature", "RMSE");
  const precip = comparison(page, "Precipitation", "ETS");
  const tempPlot = page.locator("#temperature_2m-obs svg");
  const precipPlot = page.locator("#precipitation_surface-obs svg");
  await expectScores(temp);
  await expectScores(precip);
  await expect(tempPlot).toBeVisible({ timeout: 90_000 });
  await expect(precipPlot).toBeVisible({ timeout: 90_000 });
  const firstTemp = await tempPlot.elementHandle();
  const firstPrecip = await precipPlot.elementHandle();
  const precipScore = await dayCell(precip, "GFS", 1).textContent();
  await page.getByRole("combobox", { name: "Temperature lookback" }).selectOption("14");
  await expectScores(temp);
  await expect(tempPlot).toBeVisible({ timeout: 90_000 });
  expect(await firstTemp.evaluate((element) => element.isConnected)).toBe(false);
  expect(await firstPrecip.evaluate((element) => element.isConnected)).toBe(true);
  expect(await dayCell(precip, "GFS", 1).textContent()).toBe(precipScore);
  await page.getByRole("combobox", { name: "Precipitation lookback" }).selectOption("30");
  await expectScores(precip);
  await expect(precipPlot).toBeVisible({ timeout: 90_000 });
  expect(await firstPrecip.evaluate((element) => element.isConnected)).toBe(false);
  await expect(page.getByRole("combobox", { name: "Temperature lookback" })).toHaveValue("14");
  await expect(temp.getByRole("columnheader", { name: "Stations" })).toHaveCount(0);
  expect(errors).toEqual([]);
});

// Substitute stable synthetic rows inside the real DuckDB connection. The
// timetable's filtering, aggregation and duration conversion still run in SQL.
const DUCKDB = "https://cdn.jsdelivr.net/npm/@duckdb/duckdb-wasm@1.28.0/+esm";
const FIXTURE_DATE = "2026-12-17T16:00:00Z";

function fixtureConnection(connection, stored, stats, date, microsecondsPerDay) {
  return {
    close: () => connection.close(),
    async query(sql) {
      const fixture = window.fixture;
      const observation = sql.includes("SELECT valid AS t");
      const kind = observation ? "observation" : "score";
      const since = observation && sql.match(/valid >= '([^']+)'/)[1];
      const duration = sql.match(/"window" IN \((\d+),/);
      const days = observation
        ? Math.round((Date.parse(date) - Date.parse(since)) / 86_400_000)
        : duration && Number(duration[1]) / microsecondsPerDay;
      if (days) fixture.calls.push({ kind, days });
      if (fixture.hold && days === 90) {
        await new Promise((resolve) => { fixture.holds[kind] = resolve; });
      }
      if (fixture.fail && days === 30 && !observation) throw new Error("Fixture statistics unavailable");
      const observations = `SELECT * FROM (VALUES
        (TIMESTAMP '${since}', 'YKM', ${days}),
        (TIMESTAMP '${since}' + INTERVAL '1 day', 'YKM', ${days + 3})
      ) AS observation(t, station, value)`;
      const result = await connection.query(observation ? observations : sql.replaceAll(stats, stored));
      fixture.completed.push({ kind, days });
      return result;
    },
  };
}

async function useFixture(page) {
  const rows = [
    ["YKM", TEMP, "RMSE", "NOAA GFS", 0, 180, 2],
    ["YKM", TEMP, "RMSE", "NOAA GFS", 0, 180, 4],
    ["AAA", TEMP, "RMSE", "NOAA GFS", 0, 180, 6],
    ["BBB", TEMP, "RMSE", "NOAA GFS", 0, 180, "NaN"],
    ["CCC", TEMP, "RMSE", "NOAA GFS", 0, 180, "Infinity"],
    ["DDD", TEMP, "RMSE", "NOAA GFS", 0, 180, "-Infinity"],
    ["EEE", TEMP, "RMSE", "NOAA GFS", 0, 180, null],
    ["YKM", TEMP, "RMSE", "ECMWF IFS ENS", 0, 180, 4.004],
    ["YKM", TEMP, "RMSE", "NOAA GEFS", 0, 180, 4.02],
    ["YKM", TEMP, "RMSE", "NOAA GFS", 1, 180, 0],
    ["YKM", TEMP, "RMSE", "NOAA GEFS", 1, 180, null],
    ["YKM", TEMP, "RMSE", "NOAA HRRR", 1, 180, 0.8],
    ["YKM", TEMP, "RMSE", "Fixture Forecast", 9, 180, 15],
    ["YKM", TEMP, "RMSE_bc", "NOAA GFS", 0, 180, 1],
    ["YKM", TEMP, "RMSE_bc", "ECMWF IFS ENS", 0, 180, 2],
    ["YKM", TEMP, "CRPS", "NOAA GFS", 0, 180, 0],
    ["YKM", TEMP, "CRPS_bc", "NOAA GFS", 0, 180, 0],
    ["YKM", TEMP, "CRPS", "NOAA REFS, virtual", 0, 180, 0],
    ["YKM", TEMP, "CRPS", "ECMWF IFS ENS", 0, 180, 2],
    ["YKM", TEMP, "CRPS_bc", "ECMWF IFS ENS", 0, 180, 1],
    ["YKM", PRECIP, "CRPS", "NOAA GFS", 0, 180, 0],
    ["YKM", PRECIP, "CRPS", "ECMWF IFS ENS", 0, 180, 0.0001],
    ["YKM", PRECIP, "ETS", "NOAA GFS", 0, 180, -0.3],
    ["YKM", PRECIP, "ETS", "ECMWF IFS ENS", 0, 180, -0.01],
    ["YKM", PRECIP, "Bias", "NOAA GFS", 0, 180, -0.000000062],
    ["YKM", PRECIP, "Bias", "ECMWF IFS ENS", 0, 180, 0],
    ["YKM", PRECIP, "FrequencyBias", "NOAA GFS", 0, 180, 567],
    ["YKM", PRECIP, "FrequencyBias", "NOAA GEFS", 0, 180, 1.1],
    ["YKM", PRECIP, "FrequencyBias", "ECMWF IFS ENS", 0, 180, 0.9],
    ["YKM", TEMP, "RMSE", "NOAA GFS", 0, 90, 9],
    ["YKM", TEMP, "RMSE", "NOAA GFS", 0, 14, 1.4],
    ["YKM", TEMP, "RMSE", "NOAA GFS", 0, 30, 3],
  ];
  const values = rows.map(([station, variable, metric, model, lead, days, value]) => {
    // Exercise the prior microsecond encoding for the 14-day lookback.
    const duration = days * (days === 14 ? DAY / 1000 : DAY);
    return `('${station}', '${variable}', '${metric}', '${model}', ${lead * DAY}, ${duration}, ${value === null ? "NULL" : `'${value}'`})`;
  });
  const stored = `(SELECT station_id, variable, metric, model, lead_time, "window", CAST(score AS DOUBLE) AS value
    FROM (VALUES ${values.join(",")}) AS fixture(station_id, variable, metric, model, lead_time, "window", score))`;
  await page.clock.setFixedTime(new Date(FIXTURE_DATE));
  await page.addInitScript(() => {
    window.fixture = { calls: [], holds: {}, completed: [], errors: [], hold: false, fail: false };
    window.Sentry = { captureException: (error) => window.fixture.errors.push(error.message) };
  });
  await page.route(DUCKDB, (route) => route.fulfill({
    contentType: "text/javascript",
    headers: { "access-control-allow-origin": "*" },
    body: `
      export * from "${DUCKDB}?scorecard-test";
      import { AsyncDuckDB as DuckDB } from "${DUCKDB}?scorecard-test";
      export class AsyncDuckDB extends DuckDB {
        async connect() {
          return (${fixtureConnection.toString()})(
            await super.connect(), ${JSON.stringify(stored)}, ${JSON.stringify(STATS)},
            ${JSON.stringify(FIXTURE_DATE)}, ${DAY / 1000}
          );
        }
      }
    `,
  }));
}

test("finite station rows, displayed ties and genuine zeros remain readable in the timetable", async ({ page }) => {
  await useFixture(page);
  await gotoScorecard(page, COUNTRY);
  const rmse = comparison(page, "Temperature", "RMSE");
  const cal = comparison(page, "Temperature", "RMSE", "calibrated");
  const reference = /IFS ENS.*reference/i;
  await expectScores(rmse);
  await expectScores(cal);
  const first = dayCell(rmse, "GFS", 1);
  const zero = dayCell(rmse, "GFS", 2);
  const missing = dayCell(rmse, "GEFS", 2);
  const expired = dayCell(rmse, "HRRR", 3);
  await expect(first).toHaveAccessibleName(/^4\.00.*best/);
  await expect(dayCell(rmse, reference, 1)).toHaveAccessibleName(/^4\.00.*best/);
  await expect(dayCell(rmse, "GEFS", 1)).toHaveAccessibleName("4.02");
  await expect(modelRow(rmse, "GFS").getByRole("cell").last()).toHaveText("1–2");
  await expect(zero).toHaveAccessibleName(/^0\.00.*best/);
  await expect(missing).toHaveAccessibleName("Score unavailable");
  await expect(expired).toHaveAccessibleName("Beyond full-day forecast horizon");
  await expect(zero.locator("i")).toBeVisible();
  await expect(missing.locator("i")).toHaveCount(0);
  await expect(expired.locator("i")).toHaveCount(0);
  await expect(dayCell(rmse, "Fixture Forecast", 10)).toHaveText(/^15\.00/);
  await expect(page.locator("#model-key")).toContainText("Fixture Forecast");
  await expect(rmse.getByRole("rowheader", { name: "HRDPS", exact: true })).toHaveCount(0);
  await expect(page.locator("#scorecard-coverage")).toContainText("HRDPS");
  await expect(cal).toHaveAccessibleDescription(/0 to 15/);
  await expect(rmse).toHaveAccessibleDescription(/0 to 15/);
  expect(await page.evaluate(() => window.fixture.calls.filter(({ kind }) => kind === "score").length)).toBe(1);
  const headers = await rmse.locator("thead th").evaluateAll((elements) => elements.map((el) => el.scope));
  expect(headers.every((scope) => scope === "col")).toBe(true);
  await expect(rmse.getByRole("rowheader", { name: "GFS", exact: true })).toHaveAttribute("scope", "row");

  for (const [variable, series] of [["Temperature", "raw"], ["Temperature", "calibrated"], ["Precipitation", "raw"]]) {
    const crps = comparison(page, variable, "CRPS", series);
    await expectScores(crps);
    await expect(crps.getByRole("rowheader", { name: /^(GFS|REFS)$/ })).toHaveCount(0);
    await expect(crps.getByRole("rowheader", { name: reference })).toBeVisible();
  }

  const ets = comparison(page, "Precipitation", "ETS");
  await expect(ets).toHaveAccessibleDescription(/Higher is better.*perfect at 1/);
  await expect(dayCell(ets, reference, 1)).toHaveAccessibleName(/best/);

  await page.setViewportSize({ width: 360, height: 800 });
  const frequency = comparison(page, "Precipitation", "Frequency Bias");
  await expect(frequency).toHaveAccessibleDescription(/0 to 567.*perfect at 1/);
  await expect(dayCell(frequency, "GEFS", 1)).toHaveAccessibleName(/best/);
  await expect(dayCell(frequency, reference, 1)).toHaveAccessibleName(/best/);
  const wideScore = dayCell(frequency, "GFS", 1);
  await expect(wideScore).toHaveText("567.00");
  const smallScore = dayCell(comparison(page, "Precipitation", "Bias"), "GFS", 1);
  await expect(smallScore).toHaveAccessibleName(/−6\.20e−8/);
  for (const cell of [wideScore, smallScore]) {
    const boxes = await cell.evaluate((element) => {
      const label = element.firstElementChild;
      const value = label.getBoundingClientRect();
      const track = element.querySelector("i").getBoundingClientRect();
      const boundary = element.getBoundingClientRect();
      return {
        lines: label.getClientRects().length, valueWidth: value.width, cellWidth: boundary.width,
        valueBottom: value.bottom, trackTop: track.top,
      };
    });
    expect(boxes.lines).toBe(1);
    expect(boxes.valueWidth).toBeLessThan(boxes.cellWidth);
    expect(boxes.valueBottom).toBeLessThan(boxes.trackTop);
  }
});

test("a late score or observation cannot replace the newer station lookback, and a current failure can recover", async ({ page }) => {
  await useFixture(page);
  await gotoScorecard(page, YAKIMA);
  const temp = comparison(page, "Temperature", "RMSE");
  const precip = comparison(page, "Precipitation", "ETS");
  const temperature = page.getByRole("combobox", { name: "Temperature lookback" });
  const obs = page.locator("#temperature_2m-obs svg");
  await expectScores(temp);
  await expectScores(precip);
  await expect(obs).toBeVisible({ timeout: 90_000 });

  await page.evaluate(() => { window.fixture.hold = true; });
  await temperature.selectOption("90");
  await expect.poll(() => page.evaluate(() => Object.keys(window.fixture.holds).sort()))
    .toEqual(["observation", "score"]);
  await expect(page.locator("#temperature-rmse").getByRole("status")).toHaveText("Loading…");
  await temperature.selectOption("14");
  await expect(dayCell(temp, "GFS", 1)).toHaveAccessibleName(/^1\.40/);
  await expect(obs).toBeVisible();
  const current = await obs.elementHandle();
  await page.evaluate(() => Object.values(window.fixture.holds).forEach((release) => release()));
  await expect.poll(() => page.evaluate(() => window.fixture.completed.filter(({ days }) => days === 90).length)).toBe(2);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(dayCell(temp, "GFS", 1)).toHaveAccessibleName(/^1\.40/);
  expect(await current.evaluate((element) => element.isConnected)).toBe(true);
  await expectScores(precip);

  await page.evaluate(() => { window.fixture.fail = true; });
  await temperature.selectOption("30");
  await expect(page.locator("#temperature-rmse").getByRole("status")).toContainText(/error/i);
  await expect(temp).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.fixture.errors)).toContain("Fixture statistics unavailable");
  await temperature.selectOption("180");
  await expect(dayCell(temp, "GFS", 1)).toHaveAccessibleName(/^3\.00/);
});

test("an empty station selection stays out of the country query and a missing published window reports drift", async ({ page }) => {
  await useFixture(page);
  const module = await gotoScorecard(page, WASHINGTON);
  await expectScores(comparison(page, "Temperature", "RMSE"));

  const results = await page.evaluate(async (url) => {
    const { renderTimetables } = await import(url);
    const root = document.querySelector("#forecast-comparison");
    const status = () => root.querySelector("#temperature-rmse [role=status]")?.textContent;
    const before = window.fixture.calls.length;
    await renderTimetables(root, { scope: "state", stationIds: [], windowDays: 180 });
    const empty = { status: status(), calls: window.fixture.calls.length - before };
    window.fixture.errors = [];
    await renderTimetables(root, { scope: "state", stationIds: ["NO_SUCH_STATION"], windowDays: 180 });
    const gap = { status: status(), errors: [...window.fixture.errors] };
    await renderTimetables(root, { scope: "state", stationIds: ["YKM"], windowDays: 999 });
    return { empty, gap, missing: { status: status(), errors: window.fixture.errors } };
  }, module);

  expect(results.empty.calls).toBe(0);
  expect(results.empty.status).toMatch(/no stations/i);
  expect(results.gap.status).toMatch(/no .* data/i);
  expect(results.gap.errors).toEqual([]);
  expect(results.missing.status).toMatch(/error/i);
  expect(results.missing.errors).toEqual([expect.stringContaining("holds no 999-day window")]);
});
