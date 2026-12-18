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

function firstScore(table) {
  return table.locator("tbody td:has(> .score-track) > :first-child")
    .filter({ hasText: /^[+−-]?<?\d+(?:\.\d+)?$/ }).first();
}

async function expectScores(table) {
  await expect(firstScore(table)).toBeVisible({ timeout: 90_000 });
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
  await expect(rmse.getByRole("columnheader", { name: "Day 0", exact: true })).toBeAttached();
  await expect(rmse.getByRole("columnheader", { name: "Day 9" })).toBeAttached();
  await expect(page.getByRole("heading", { name: "Primary scores", level: 2 })).toBeAttached();
  expect((await ets.boundingBox()).y).toBeGreaterThan((await rmse.boundingBox()).y);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await expect.poll(async () => (await ets.boundingBox()).y).toBeCloseTo((await rmse.boundingBox()).y, 0);
  const regions = page.getByRole("region", { name: /^(Temperature RMSE|Precipitation ETS)$/ });
  expect(await regions.evaluateAll((elements) => elements.every((el) => el.scrollWidth <= el.clientWidth))).toBe(true);
  const { x } = await rmse.boundingBox();
  for (const heading of ["Models", "Stations by state"]) {
    expect((await page.getByRole("heading", { name: heading, exact: true }).boundingBox()).x).toBeCloseTo(x, 0);
  }

  const jumps = page.getByRole("navigation", { name: "On this scorecard" }).getByRole("list");
  const temperature = jumps.getByRole("link", { name: "More temperature scores" });
  const precipitation = jumps.getByRole("link", { name: "More precipitation scores" });
  await temperature.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#temperature$/);
  await temperature.focus();
  await page.keyboard.press("Tab");
  await expect(precipitation).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#precipitation$/);
});

test("a phone reader scrolls to day nine by keyboard with the model still in view", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await gotoScorecard(page, WASHINGTON);
  const rmse = comparison(page, "Temperature", "RMSE");
  await expectScores(rmse);
  const scroller = page.getByRole("region", { name: "Temperature RMSE", exact: true });
  const model = rmse.getByRole("rowheader", { name: "GFS", exact: true });
  const dayNine = rmse.getByRole("columnheader", { name: "Day 9" });
  await scroller.focus();
  const before = await model.boundingBox();
  await expect(scroller).toBeFocused();
  for (let i = 0; i < 18; i++) await page.keyboard.press("ArrowRight");
  await expect.poll(async () => {
    const [box, day] = await Promise.all([scroller.boundingBox(), dayNine.boundingBox()]);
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
  return modelRow(table, model).getByRole("cell").nth(day);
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

  const inventory = await publishedRows(page, module, `SELECT DISTINCT variable, metric, model FROM ${STATS}`);
  const expectedKeys = METRICS.map(([variable, metric, series]) => {
    const key = metric.replace(" ", "") + (series === "calibrated" ? "_bc" : "");
    return `${variable === "Temperature" ? TEMP : PRECIP}/${key}`;
  });
  expect([...new Set(inventory.map(({ variable, metric }) => `${variable}/${metric}`))].sort())
    .toEqual(expectedKeys.sort());
  const modelKey = page.getByRole("heading", { name: "Models", exact: true }).locator("..");
  const catalogNames = await modelKey.getByRole("link").allTextContents();
  const publishedModels = [...new Set(inventory.map(({ model }) => model))];
  expect(publishedModels.filter((model) => !catalogNames.includes(model.replace(/, virtual$/, ""))),
    "published models without scorecard metadata").toEqual([]);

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
    await expect(dayCell(comparison(page, "Temperature", "RMSE"), "GFS", 0))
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
    ["Precipitation", "MAE", "raw", PRECIP, "MAE"],
  ];
  const raw = await publishedRows(page, module, `
    SELECT variable, metric, station_id, lead_time, value FROM ${STATS}
    WHERE model = 'ECMWF IFS ENS' AND "window" IN (${180 * DAY}, ${180 * DAY / 1000})
      AND metric IN ('RMSE', 'RMSE_bc', 'ETS', 'MAE')
  `);
  for (const [variable, metric, series, dataVariable, key] of entries) {
    const table = comparison(page, variable, metric, series);
    await expectScores(table);
    const rate = variable === "Precipitation" && metric === "MAE";
    if (rate) await expect(table).toHaveAccessibleDescription(/^mm\/h · Lower is better · Dot scale/);
    const decimals = variable === "Temperature" ? 2 : 3;
    const counts = [];
    const ref = /IFS ENS.*reference/i;
    for (let day = 0; day < 10; day++) {
      const bin = raw.filter((row) => row.variable === dataVariable && row.metric === key &&
        row.lead_time === day * DAY && stations.has(row.station_id) && Number.isFinite(row.value));
      const header = table.getByRole("columnheader", { name: `Day ${day}`, exact: true });
      const index = await header.evaluate((th) => th.cellIndex);
      const cell = modelRow(table, ref).getByRole("cell").nth(index - 1);
      expect(bin.length, `${metric}, day ${day} independent station data`).toBeGreaterThan(0);
      const numbers = bin.map(({ value }) => value);
      const average = numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
      const score = average * (rate ? 3600 : 1);
      const rounded = score.toFixed(decimals);
      const displayed = Number(rounded) !== 0 ? rounded.replace("-", "−")
        : metric !== "ETS" && score > 0 ? "<" + (10 ** -decimals).toFixed(decimals)
        : (0).toFixed(decimals);
      expect((await cell.textContent()).split("(")[0], `${metric}, day ${day}`).toBe(displayed);
      counts.push(new Set(bin.map(({ station_id }) => station_id)).size);
    }
    const min = Math.min(...counts);
    const max = Math.max(...counts);
    await expect(modelRow(table, ref).getByRole("cell").last()).toHaveText(min === max ? String(min) : `${min}–${max}`);
  }
});

async function expectShortStationWindow(page, variable, table, days) {
  const precip = variable === "precipitation";
  const panel = page.locator(precip ? "#precipitation-ets" : "#temperature-rmse");
  const obs = page.locator(`#${precip ? PRECIP : TEMP}-obs`);
  const empty = new RegExp(`^No (?:${variable} data|${variable} \\w+ scores) for the last ${days} days\\.$`, "i");
  await expect(firstScore(table).or(panel.getByText(empty)).first()).toBeVisible({ timeout: 90_000 });
  await expect(obs.locator("svg").or(obs.getByText(`No ${variable} observations for the last ${days} days.`)).first())
    .toBeVisible({ timeout: 90_000 });
}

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
  const firstTempTable = await temp.elementHandle();
  const firstPrecipTable = await precip.elementHandle();
  const precipScore = await dayCell(precip, "GFS", 0).textContent();
  await page.getByRole("combobox", { name: "Temperature lookback" }).selectOption("14");
  await expectShortStationWindow(page, "temperature", temp, 14);
  expect(await firstTemp.evaluate((element) => element.isConnected)).toBe(false);
  expect(await firstTempTable.evaluate((element) => element.isConnected)).toBe(false);
  expect(await firstPrecip.evaluate((element) => element.isConnected)).toBe(true);
  expect(await dayCell(precip, "GFS", 0).textContent()).toBe(precipScore);
  await page.getByRole("combobox", { name: "Precipitation lookback" }).selectOption("30");
  await expectShortStationWindow(page, "precipitation", precip, 30);
  expect(await firstPrecip.evaluate((element) => element.isConnected)).toBe(false);
  expect(await firstPrecipTable.evaluate((element) => element.isConnected)).toBe(false);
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
      ) AS observation(t, station, value)
      ${days === 14 && sql.includes("p01m AS value") ? "WHERE false" : ""}`;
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
    ["YKM", TEMP, "RMSE", "Google WeatherNext 3, 15 day, 0.05 degree, station-trained, virtual", 0, 180, 4.5],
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
    ["YKM", PRECIP, "ETS", "NOAA GFS", 9, 180, -0.000445],
    ["YKM", PRECIP, "FSS", "NOAA HRRR", 0, 180, -2.220446e-16],
    ["YKM", PRECIP, "MAE", "NOAA GFS", 0, 180, 0.0000314],
    ["YKM", PRECIP, "MAE", "NOAA GFS", 1, 180, 0.00000001],
    ["YKM", PRECIP, "MAE", "NOAA GEFS", 1, 180, 0.0000001],
    ["YKM", PRECIP, "MAE", "ECMWF IFS ENS", 1, 180, 0.0000003],
    ["YKM", PRECIP, "MAE", "NOAA GFS", 9, 30, 0.00000001],
    ["YKM", PRECIP, "MAE", "NOAA GEFS", 9, 30, 0.0000001],
    ["YKM", PRECIP, "MAE", "ECMWF IFS ENS", 9, 30, 0],
    ["YKM", TEMP, "Bias", "NOAA GFS", 0, 180, -0.004],
    ["YKM", PRECIP, "Bias", "NOAA GFS", 0, 180, -0.0000000001],
    ["YKM", PRECIP, "Bias", "NOAA GEFS", 0, 180, 0.0000000001],
    ["YKM", PRECIP, "Bias", "ECMWF IFS ENS", 0, 180, 0],
    ["YKM", PRECIP, "Bias", "NOAA GFS", 1, 180, -0.00000201],
    ["YKM", PRECIP, "Bias", "NOAA GEFS", 1, 180, 0.000001],
    ["YKM", PRECIP, "Bias", "ECMWF IFS ENS", 1, 180, 0.000003],
    ["YKM", PRECIP, "FrequencyBias", "NOAA GFS", 0, 180, 567],
    ["YKM", PRECIP, "FrequencyBias", "NOAA GEFS", 0, 180, 1.104],
    ["YKM", PRECIP, "FrequencyBias", "ECMWF IFS ENS", 0, 180, 0.899],
    ["YKM", PRECIP, "FrequencyBias", "NOAA GFS", 1, 180, 1.014],
    ["YKM", PRECIP, "FrequencyBias", "NOAA GEFS", 1, 180, 1.004],
    ["YKM", PRECIP, "FrequencyBias", "ECMWF IFS ENS", 1, 180, 0.996],
    ["YKM", PRECIP, "ETS", "NOAA GFS", 0, 30, 0.25],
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
  const first = dayCell(rmse, "GFS", 0);
  const zero = dayCell(rmse, "GFS", 1);
  const missing = dayCell(rmse, "GEFS", 1);
  const expired = dayCell(rmse, "HRRR", 2);
  await expect(first).toHaveAccessibleName(/^4\.00.*best/);
  await expect(dayCell(rmse, reference, 0)).toHaveAccessibleName(/^4\.00.*best/);
  await expect(dayCell(rmse, "GEFS", 0)).toHaveAccessibleName("4.02");
  await expect(modelRow(rmse, "GFS").getByRole("cell").last()).toHaveText("1–2");
  await expect(zero).toHaveAccessibleName(/^0\.00.*best/);
  await expect(missing).toHaveAccessibleName("Score unavailable");
  await expect(dayCell(rmse, "HRRR", 1)).toHaveAccessibleName("0.80");
  await expect(expired).toHaveAccessibleName("Beyond full-day forecast horizon");
  await expect(zero.locator(".score-track")).toBeVisible();
  await expect(missing.locator(".score-track")).toHaveCount(0);
  await expect(expired.locator(".score-track")).toHaveCount(0);
  await expect(dayCell(rmse, "Fixture Forecast", 9)).toHaveText(/^15\.00/);
  await expect(page.locator("#model-key")).toContainText("Fixture Forecast");
  await expect(rmse.getByRole("rowheader", { name: "HRDPS", exact: true })).toHaveCount(0);
  await expect(page.locator("#scorecard-coverage")).toContainText("HRDPS");
  await expect(cal).toHaveAccessibleDescription(/0\.00 to 15\.00/);
  await expect(rmse).toHaveAccessibleDescription(/0\.00 to 15\.00/);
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
  await expect(dayCell(ets, reference, 0)).toHaveAccessibleName(/best/);
  await expect(rmse.getByRole("rowheader", { name: "WN3 stn", exact: true })).toBeVisible();
  await expect(ets.getByRole("rowheader", { name: "WN3 stn", exact: true })).toHaveCount(0);
});

test("tiny positive errors share the scale bound and rank between zero and a full step", async ({ page }) => {
  await useFixture(page);
  await gotoScorecard(page, YAKIMA);
  const mae = comparison(page, "Precipitation", "MAE");
  const reference = /IFS ENS.*reference/i;
  const lookback = page.getByRole("combobox", { name: "Precipitation lookback" });
  await lookback.selectOption("30");
  await expect(mae).toHaveAccessibleDescription(/Dot scale 0\.000 to <0\.001, perfect at 0/);
  await expect(firstScore(mae)).toHaveText("<0.001");
  for (const model of ["GFS", "GEFS"]) {
    await expect(dayCell(mae, model, 9)).toHaveAccessibleName("<0.001");
  }
  await expect(dayCell(mae, reference, 9)).toHaveAccessibleName(/^0\.000.*best/);
  await lookback.selectOption("180");
  for (const model of ["GFS", "GEFS"]) {
    await expect(dayCell(mae, model, 1)).toHaveAccessibleName(/^<0\.001.*best/);
  }
  await expect(dayCell(mae, reference, 1)).toHaveAccessibleName("0.001");
});

test("fixed precipitation decimals preserve small signed rates, true zeros and displayed target ties", async ({ page }) => {
  await useFixture(page);
  await page.setViewportSize({ width: 360, height: 800 });
  await gotoScorecard(page, COUNTRY);
  const reference = /IFS ENS.*reference/i;
  const ets = comparison(page, "Precipitation", "ETS");
  const fss = comparison(page, "Precipitation", "FSS");
  await expect(dayCell(ets, "GFS", 0)).toHaveAccessibleName("−0.300");
  await expect(dayCell(ets, reference, 0)).toHaveAccessibleName(/^−0\.010.*best/);
  await expect(dayCell(ets, "GFS", 9)).toHaveAccessibleName(/^0\.000.*best/);
  await expect(dayCell(fss, "HRRR", 0)).toHaveAccessibleName(/^0\.000.*best/);

  const mae = comparison(page, "Precipitation", "MAE");
  await expect(mae).toHaveAccessibleDescription(/^mm\/h · Lower is better · Dot scale 0\.000 to 0\.113/);
  await expect(dayCell(mae, "GFS", 0)).toHaveAccessibleName(/^0\.113.*best/);
  const crps = comparison(page, "Precipitation", "CRPS");
  await expect(crps).toHaveAccessibleDescription(/^mm\/h · Lower is better/);
  await expect(dayCell(crps, reference, 0)).toHaveAccessibleName(/^0\.360.*best/);

  const frequency = comparison(page, "Precipitation", "Frequency Bias");
  await expect(frequency).toHaveAccessibleDescription(/0\.00 to 567\.00.*perfect at 1/);
  await expect(dayCell(frequency, "GEFS", 0)).toHaveAccessibleName(/^1\.10.*best/);
  await expect(dayCell(frequency, reference, 0)).toHaveAccessibleName(/^0\.90.*best/);
  await expect(dayCell(frequency, "GEFS", 1)).toHaveAccessibleName(/^1\.00.*best/);
  await expect(dayCell(frequency, reference, 1)).toHaveAccessibleName(/^1\.00.*best/);
  await expect(dayCell(frequency, "GFS", 1)).toHaveAccessibleName("1.01");
  const wideScore = dayCell(frequency, "GFS", 0);
  await expect(wideScore).toHaveText("567.00");
  const bias = comparison(page, "Precipitation", "Bias");
  const smallScore = dayCell(bias, "GFS", 0);
  const positiveSmall = dayCell(bias, "GEFS", 0);
  await expect(bias).toHaveAccessibleDescription(/^mm\/h.*Closer to 0 is better.*−0\.0108 to 0\.0108.*sign.*less-than/i);
  await expect(comparison(page, "Temperature", "Bias"))
    .toHaveAccessibleDescription(/^°C.*Closer to 0 is better.*sign.*less-than/i);
  await expect(smallScore).toHaveAccessibleName("−<0.0001");
  await expect(positiveSmall).toHaveAccessibleName("+<0.0001");
  await expect(dayCell(bias, reference, 0)).toHaveAccessibleName(/^0\.0000.*best/);
  await expect(dayCell(bias, "GFS", 1)).toHaveAccessibleName("−0.0072");
  await expect(dayCell(bias, "GEFS", 1)).toHaveAccessibleName(/^0\.0036.*best/);
  await expect(dayCell(bias, reference, 1)).toHaveAccessibleName("0.0108");
  for (const cell of [wideScore, smallScore, positiveSmall]) {
    const boxes = await cell.evaluate((element) => {
      const label = element.firstElementChild;
      const value = label.getBoundingClientRect();
      const track = element.querySelector(".score-track").getBoundingClientRect();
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

test("score dots and perfect ticks occupy their measured positions on shared linear scales", async ({ page }) => {
  await useFixture(page);
  await gotoScorecard(page, COUNTRY);
  const rmse = comparison(page, "Temperature", "RMSE");
  const calibrated = comparison(page, "Temperature", "RMSE", "calibrated");
  const ets = comparison(page, "Precipitation", "ETS");
  const bias = comparison(page, "Precipitation", "Bias");
  const reference = /IFS ENS.*reference/i;
  for (const [cell, dot, perfect] of [
    [dayCell(rmse, "GFS", 0), 4 / 15, 0],
    [dayCell(rmse, reference, 0), 4.004 / 15, 0],
    [dayCell(rmse, "Fixture Forecast", 9), 1, 0],
    [dayCell(calibrated, "GFS", 0), 1 / 15, 0],
    [dayCell(ets, reference, 0), 0.29 / 1.3, 1],
    [dayCell(bias, "GFS", 1), (0.0108 - 0.00000201 * 3600) / 0.0216, 0.5],
    [dayCell(bias, "GEFS", 1), 2 / 3, 0.5],
  ]) {
    const track = cell.locator(".score-track");
    await expect(track).toBeVisible();
    const positions = await track.evaluate((element) => {
      const { left, width } = element.getBoundingClientRect();
      return Array.from(element.children, (mark) => {
        const box = mark.getBoundingClientRect();
        return (box.left + box.width / 2 - left) / width;
      });
    });
    expect(positions[0]).toBeCloseTo(perfect, 3);
    expect(positions[1]).toBeCloseTo(dot, 3);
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
  await expect(dayCell(temp, "GFS", 0)).toHaveAccessibleName(/^1\.40/);
  await expect(obs).toBeVisible();
  const current = await obs.elementHandle();
  await page.evaluate(() => Object.values(window.fixture.holds).forEach((release) => release()));
  await expect.poll(() => page.evaluate(() => window.fixture.completed.filter(({ days }) => days === 90).length)).toBe(2);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(dayCell(temp, "GFS", 0)).toHaveAccessibleName(/^1\.40/);
  expect(await current.evaluate((element) => element.isConnected)).toBe(true);
  await expectScores(precip);

  await page.evaluate(() => { window.fixture.fail = true; });
  await temperature.selectOption("30");
  await expect(page.locator("#temperature-rmse").getByRole("status")).toContainText(/error/i);
  await expect(temp).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.fixture.errors)).toContain("Fixture statistics unavailable");
  await temperature.selectOption("180");
  await expect(dayCell(temp, "GFS", 0)).toHaveAccessibleName(/^3\.00/);
});

test("the station precipitation lookback changes the score and observations together", async ({ page }) => {
  await useFixture(page);
  await gotoScorecard(page, YAKIMA);
  const precip = comparison(page, "Precipitation", "ETS");
  const observation = page.locator("#precipitation_surface-obs");
  const svg = observation.locator("svg");
  await expect(dayCell(precip, "GFS", 0)).toHaveAccessibleName("−0.300", { timeout: 90_000 });
  await expect(svg.getByText("180", { exact: true })).toBeVisible({ timeout: 90_000 });
  const oldPlot = await svg.elementHandle();
  await page.getByRole("combobox", { name: "Precipitation lookback" }).selectOption("30");
  await expect(dayCell(precip, "GFS", 0)).toHaveAccessibleName(/^0\.250.*best/);
  await expect(svg.getByText("30", { exact: true })).toBeVisible();
  expect(await oldPlot.evaluate((element) => element.isConnected)).toBe(false);
  await page.getByRole("combobox", { name: "Precipitation lookback" }).selectOption("14");
  await expectShortStationWindow(page, "precipitation", precip, 14);
  await expect(precip).toHaveCount(0);
  await expect(svg).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Temperature lookback" })).toHaveValue("180");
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
