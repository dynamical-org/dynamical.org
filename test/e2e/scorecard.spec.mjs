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
  return table.locator("tbody [data-reference] td[data-day] > :first-child")
    .filter({ hasText: /^[+−-]?<?\d+(?:\.\d+)?$/ }).first();
}

async function expectScores(table) {
  await expect(firstScore(table)).toBeVisible({ timeout: 90_000 });
}

test("primary comparisons stack at article width while secondary scores fit side by side", async ({ page }) => {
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
  await page.setViewportSize({ width: 1920, height: 1080 });
  const [primary, next, compact, beside] = await Promise.all([
    rmse.boundingBox(), ets.boundingBox(), calibrated.boundingBox(), comparison(page, "Temperature", "Bias").boundingBox(),
  ]);
  expect(primary.width).toBeCloseTo(780, 0);
  expect(next.width).toBeCloseTo(primary.width, 0);
  expect(next.y).toBeGreaterThanOrEqual(primary.y + primary.height);
  expect(compact.width).toBeLessThan(primary.width * 0.52);
  expect(beside.y).toBeCloseTo(compact.y, 0);
  expect(beside.x).toBeGreaterThan(compact.x + compact.width);
  await expect(calibrated.getByRole("columnheader", { name: "Day 9", exact: true })).toBeVisible();
  const { x } = primary;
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

test("phone tables show a shared set of days through Day 9, including the last RRFS day", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await gotoScorecard(page, WASHINGTON);
  const rmse = comparison(page, "Temperature", "RMSE");
  await expectScores(rmse);
  const ets = comparison(page, "Precipitation", "ETS");
  const compact = comparison(page, "Precipitation", "Bias");
  for (const table of [rmse, ets, compact]) {
    await expectScores(table);
    const bounds = await table.boundingBox();
    const dayNine = await table.getByRole("columnheader", { name: "Day 9", exact: true }).boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(360);
    expect(dayNine.x + dayNine.width).toBeLessThanOrEqual(bounds.x + bounds.width);
    const days = await table.getByRole("columnheader", { name: /^Day / }).all();
    const labels = await Promise.all(days.map((day) => day.getAttribute("aria-label")));
    expect(labels).toEqual([0, 1, 2, 4, 7, 9].map((day) => `Day ${day}`));
  }
  await expect(dayCell(rmse, "RRFS", 2)).toBeVisible();
  const note = page.getByText(/show Days 0, 1, 2, 4, 7 and 9/);
  await expect(note).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);

  await page.setViewportSize({ width: 1280, height: 800 });
  for (const table of [rmse, ets, compact]) {
    await expect(table.getByRole("columnheader", { name: /^Day / })).toHaveCount(10);
  }
  await expect(note).toBeHidden();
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
  return modelRow(table, model).locator("td").nth(day + 1);
}

test("the first two days rank equal uncapped gaps together, with incomplete forecasts below", async ({ page }) => {
  await useFixture(page);
  await gotoScorecard(page, COUNTRY);
  const table = comparison(page, "Temperature", "RMSE");
  const rows = table.locator("tbody tr");
  const reference = /IFS ENS.*reference/i;
  await expectScores(table);
  const ranked = await rows.evaluateAll((items) => items.slice(0, 6).map((row) =>
    [row.querySelector("th").firstChild.textContent, row.cells[0].firstChild.textContent]));
  expect(ranked).toEqual([
    ["RRFS", "1"], ["REFS", "1"], ["HRRR", "3"], ["GFS", "4"], ["IFS ENS", "5"], ["GEFS", "—"],
  ]);
  await expect(dayCell(table, "RRFS", 0)).toHaveAccessibleName(/90% better.*beyond the scale/i);
  await expect(dayCell(table, "GFS", 0))
    .toHaveAccessibleName("4.00 °C from perfect. Equal to IFS ENS. 2 stations");
  await expect(dayCell(table, "GFS", 2)).toHaveAccessibleName(/0\.00 °C.*100% better.*best/i);
  await expect(dayCell(table, "GFS", 3)).toHaveAccessibleName(/0\.10 °C.*IFS ENS is zero/i);
  await expect(dayCell(table, "GFS", 4)).toHaveAccessibleName(/1\.00 °C.*IFS ENS score unavailable/i);
  await expect(dayCell(table, "GEFS", 1)).toHaveAccessibleName("Score unavailable");
  await expect(modelRow(table, "GEFS").getByRole("cell").first()).toHaveAccessibleName("Unranked");
  await expect(dayCell(table, "HRRR", 2)).toHaveAccessibleName("Beyond full-day forecast horizon");
  await expect(dayCell(table, reference, 5))
    .toHaveAccessibleName("1.00 °C from perfect. IFS ENS reference. Best at this lead. 1 station");
});

test("a forecast with both scores stays unranked when a required IFS ENS comparison is missing or undefined", async ({ page }) => {
  await useFixture(page);
  await gotoScorecard(page, COUNTRY);
  const expectUnranked = async (table, day, reason) => {
    await expect(dayCell(table, "GFS", day).locator(":scope > :first-child")).toHaveText("×");
    await expect(dayCell(table, "GFS", day)).toHaveAccessibleName(reason);
    const rows = table.locator("tbody").getByRole("row");
    await expect.soft(rows.getByRole("cell", { name: "Unranked", exact: true }), `unranked rows when Day ${day} cannot be compared`)
      .toHaveCount(await rows.count(), { timeout: 2_000 });
  };

  const calibrated = comparison(page, "Temperature", "RMSE", "calibrated");
  await expect(dayCell(calibrated, "GFS", 0)).toHaveAccessibleName(/^1\.00 °C.*50% better/i);
  await expectUnranked(calibrated, 1, /^1\.50 °C.*IFS ENS score unavailable/i);

  await page.getByRole("combobox", { name: "Lookback", exact: true }).selectOption("90");
  const raw = comparison(page, "Temperature", "RMSE");
  await expect(dayCell(raw, "GFS", 1)).toHaveAccessibleName(/^1\.00 °C.*50% better/i);
  await expectUnranked(raw, 0, /^9\.00 °C.*IFS ENS is zero.*no percent gap/i);
});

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

  // A different independent score for each lookback catches a stale result.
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
      .toHaveAccessibleName(new RegExp(`^${rmse.toFixed(2).replace(".", "\\.")} °C`), { timeout: 90_000 });
    for (const [variable, metric, series] of METRICS) {
      const table = comparison(page, variable, metric, series);
      await expect(table).toBeVisible({ timeout: 90_000 });
      await expect(firstScore(table)).toBeVisible();
      await expect(table.locator(".score-gap [data-direction]:not([data-direction=equal])").first()).toBeVisible();
    }
  }
});

test("Washington station means, coverage and first-48-hour ranks agree with independent calculations", async ({ page }) => {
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
    if (rate) await expect(table).toHaveAccessibleDescription(/^mm\/h · Lower is better · Full bar/);
    const decimals = variable === "Temperature" ? 2 : 3;
    const counts = [];
    const ref = /IFS ENS.*reference/i;
    for (let day = 0; day < 10; day++) {
      const bin = raw.filter((row) => row.variable === dataVariable && row.metric === key &&
        row.lead_time === day * DAY && stations.has(row.station_id) && Number.isFinite(row.value));
      const cell = dayCell(table, ref, day);
      expect(bin.length, `${metric}, day ${day} independent station data`).toBeGreaterThan(0);
      const numbers = bin.map(({ value }) => value);
      const average = numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
      const score = average * (rate ? 3600 : 1);
      const rounded = score.toFixed(decimals);
      const displayed = Number(rounded) !== 0 ? rounded.replace("-", "−")
        : metric !== "ETS" && score > 0 ? "<" + (10 ** -decimals).toFixed(decimals)
        : (0).toFixed(decimals);
      await expect(cell.locator(":scope > :first-child"), `${metric}, day ${day}`).toHaveText(displayed);
      const count = new Set(bin.map(({ station_id }) => station_id)).size;
      await expect(cell).toHaveAccessibleName(new RegExp(`\\b${count} stations?$`));
      counts.push(count);
    }
    const min = Math.min(...counts);
    const max = Math.max(...counts);
    await expect(modelRow(table, ref).getByRole("cell").last()).toHaveText(min === max ? String(min) : `${min}–${max}`);
  }

  const stateStations = [...stations].map((station) => `'${station.replaceAll("'", "''")}'`).join(",");
  const means = await publishedRows(page, module, `
    SELECT model, lead_time, avg(value) AS score
    FROM ${STATS}
    WHERE isfinite(value) AND "window" IN (${180 * DAY}, ${180 * DAY / 1000})
      AND variable = '${TEMP}' AND metric = 'RMSE' AND lead_time IN (0, ${DAY})
      AND station_id IN (${stateStations})
    GROUP BY model, lead_time
  `);
  const scores = new Map();
  for (const { model, lead_time, score } of means) {
    if (!scores.has(model)) scores.set(model, []);
    scores.get(model)[lead_time / DAY] = score;
  }
  const baseline = scores.get("ECMWF IFS ENS");
  const advantages = new Map();
  for (const [model, [first, second]] of scores) {
    if (first !== undefined && second !== undefined) {
      advantages.set(model, (1 - (first / baseline[0] + second / baseline[1]) / 2) * 100);
    }
  }
  const table = comparison(page, "Temperature", "RMSE");
  for (const [model, rowHeader] of [["NOAA GFS", "GFS"], ["ECMWF IFS ENS", /IFS ENS.*reference/i]]) {
    expect(advantages.has(model)).toBe(true);
    const rank = 1 + [...advantages.values()].filter((value) => value > advantages.get(model) + 1e-10).length;
    await expect(modelRow(table, rowHeader).getByRole("cell").first()).toHaveText(String(rank));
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
    ["YKM", TEMP, "RMSE", "ECMWF IFS ENS", 0, 180, 4],
    ["YKM", TEMP, "RMSE", "ECMWF IFS ENS", 1, 180, 2],
    ["YKM", TEMP, "RMSE", "ECMWF IFS ENS", 2, 180, 1],
    ["YKM", TEMP, "RMSE", "ECMWF IFS ENS", 3, 180, 0],
    ["YKM", TEMP, "RMSE", "ECMWF IFS ENS", 5, 180, 1],
    ["YKM", TEMP, "RMSE", "ECMWF IFS ENS", 9, 180, 1],
    ["YKM", TEMP, "RMSE", "NOAA GEFS", 0, 180, 4.02],
    ["YKM", TEMP, "RMSE", "NOAA GFS", 1, 180, 0],
    ["YKM", TEMP, "RMSE", "NOAA GFS", 2, 180, 0],
    ["YKM", TEMP, "RMSE", "NOAA GFS", 3, 180, 0.1],
    ["YKM", TEMP, "RMSE", "NOAA GFS", 4, 180, 1],
    ["YKM", TEMP, "RMSE", "NOAA GFS", 5, 180, 2],
    ["YKM", TEMP, "RMSE", "ECMWF IFS ENS", 7, 180, 2],
    ["YKM", TEMP, "RMSE", "NOAA GFS", 7, 180, 1.99],
    ["YKM", TEMP, "RMSE", "NOAA GFS", 9, 180, 0],
    ["YKM", TEMP, "RMSE", "NOAA GEFS", 1, 180, null],
    ["YKM", TEMP, "RMSE", "NOAA HRRR", 0, 180, 0.8],
    ["YKM", TEMP, "RMSE", "NOAA HRRR", 1, 180, 0.8],
    ["YKM", TEMP, "RMSE", "NOAA RRFS, virtual", 0, 180, 0.4],
    ["YKM", TEMP, "RMSE", "NOAA RRFS, virtual", 1, 180, 0.8],
    ["YKM", TEMP, "RMSE", "NOAA RRFS, virtual", 2, 180, 4],
    ["YKM", TEMP, "RMSE", "NOAA REFS, virtual", 0, 180, 0.2],
    ["YKM", TEMP, "RMSE", "NOAA REFS, virtual", 1, 180, 0.9],
    ["YKM", TEMP, "RMSE", "Google WeatherNext 3, 15 day, 0.05 degree, station-trained, virtual", 0, 180, 4.5],
    ["YKM", TEMP, "RMSE", "Fixture Forecast", 9, 180, 15],
    ["YKM", TEMP, "RMSE_bc", "NOAA GFS", 0, 180, 1],
    ["YKM", TEMP, "RMSE_bc", "ECMWF IFS ENS", 0, 180, 2],
    ["YKM", TEMP, "RMSE_bc", "NOAA GFS", 1, 180, 1.5],
    ["YKM", TEMP, "RMSE_bc", "ECMWF IFS ENS", 6, 180, 21.4],
    ["YKM", TEMP, "CRPS", "NOAA GFS", 0, 180, 0],
    ["YKM", TEMP, "CRPS", "NOAA GFS", 9, 180, 99],
    ["YKM", TEMP, "CRPS_bc", "NOAA GFS", 0, 180, 0],
    ["YKM", TEMP, "CRPS", "NOAA REFS, virtual", 0, 180, 0],
    ["YKM", TEMP, "CRPS", "ECMWF IFS ENS", 0, 180, 2],
    ["YKM", TEMP, "CRPS_bc", "ECMWF IFS ENS", 0, 180, 1],
    ["YKM", PRECIP, "CRPS", "NOAA GFS", 0, 180, 0],
    ["YKM", PRECIP, "CRPS", "ECMWF IFS ENS", 0, 180, 0.0001],
    ["YKM", PRECIP, "ETS", "NOAA GFS", 0, 180, -0.3],
    ["YKM", PRECIP, "ETS", "ECMWF IFS ENS", 0, 180, -0.01],
    ["YKM", PRECIP, "ETS", "NOAA GEFS", 0, 180, 0.06],
    ["YKM", PRECIP, "ETS", "NOAA HRRR", 0, 180, 0.13],
    ["YKM", PRECIP, "ETS", "NOAA REFS, virtual", 0, 180, 0.13],
    ["YKM", PRECIP, "ETS", "ECMWF IFS ENS", 1, 180, 0.25],
    ["YKM", PRECIP, "ETS", "NOAA GFS", 1, 180, 0.18],
    ["YKM", PRECIP, "ETS", "ECMWF IFS ENS", 2, 180, 0.141],
    ["YKM", PRECIP, "ETS", "NOAA GFS", 2, 180, 0.281],
    ["YKM", PRECIP, "ETS", "NOAA GEFS", 2, 180, 0.2811],
    ["YKM", PRECIP, "ETS", "ECMWF IFS ENS", 9, 180, -0.000445],
    ["YKM", PRECIP, "ETS", "NOAA GFS", 9, 180, -0.000445],
    ["YKM", PRECIP, "FSS", "NOAA HRRR", 0, 180, -2.220446e-16],
    ["YKM", PRECIP, "FSS", "ECMWF IFS ENS", 0, 180, 0],
    ["YKM", PRECIP, "FSS", "NOAA HRRR", 1, 180, 0.475],
    ["YKM", PRECIP, "FSS", "ECMWF IFS ENS", 1, 180, 0.4],
    ["YKM", PRECIP, "HSS", "NOAA GFS", 0, 180, 0.5],
    ["YKM", PRECIP, "HSS", "ECMWF IFS ENS", 0, 180, 0.6],
    ["YKM", PRECIP, "HSS", "NOAA GFS", 0, 90, 1],
    ["YKM", PRECIP, "HSS", "ECMWF IFS ENS", 0, 90, 1],
    ["YKM", PRECIP, "MAE", "NOAA GFS", 0, 180, 0.0000314],
    ["YKM", PRECIP, "MAE", "NOAA GFS", 1, 180, 0.00000001],
    ["YKM", PRECIP, "MAE", "NOAA GEFS", 1, 180, 0.0000001],
    ["YKM", PRECIP, "MAE", "ECMWF IFS ENS", 1, 180, 0.0000003],
    ["YKM", PRECIP, "MAE", "NOAA GFS", 9, 30, 0.00000001],
    ["YKM", PRECIP, "MAE", "NOAA GEFS", 9, 30, 0.0000001],
    ["YKM", PRECIP, "MAE", "ECMWF IFS ENS", 9, 30, 0],
    ["YKM", TEMP, "Bias", "NOAA GFS", 0, 180, -0.004],
    ["YKM", TEMP, "Bias", "ECMWF IFS ENS", 1, 180, -0.8],
    ["YKM", TEMP, "Bias", "NOAA GFS", 1, 180, -0.2],
    ["YKM", PRECIP, "Bias", "NOAA GFS", 0, 180, -0.0000000001],
    ["YKM", PRECIP, "Bias", "NOAA GEFS", 0, 180, 0.0000000001],
    ["YKM", PRECIP, "Bias", "ECMWF IFS ENS", 0, 180, 0],
    ["YKM", PRECIP, "Bias", "NOAA GFS", 1, 180, -0.00000201],
    ["YKM", PRECIP, "Bias", "NOAA GEFS", 1, 180, 0.000001],
    ["YKM", PRECIP, "Bias", "ECMWF IFS ENS", 1, 180, 0.000003],
    ["YKM", PRECIP, "Bias", "ECMWF IFS ENS", 2, 180, -0.0000000001],
    ["YKM", PRECIP, "Bias", "NOAA GFS", 2, 180, 0],
    ["YKM", PRECIP, "Bias", "ECMWF IFS ENS", 3, 180, -0.0000000001],
    ["YKM", PRECIP, "Bias", "ECMWF IFS ENS", 4, 180, -0.0000000001],
    ["YKM", PRECIP, "Bias", "ECMWF IFS ENS", 5, 180, 0.0000000001],
    ["YKM", PRECIP, "Bias", "ECMWF IFS ENS", 6, 180, -0.0000000001],
    ["YKM", PRECIP, "Bias", "ECMWF IFS ENS", 7, 180, -0.0000000001],
    ["YKM", PRECIP, "Bias", "ECMWF IFS ENS", 8, 180, -0.0000000001],
    ["YKM", PRECIP, "Bias", "ECMWF IFS ENS", 9, 180, 0.0000000001],
    ["YKM", PRECIP, "FrequencyBias", "NOAA GFS", 0, 180, 567],
    ["YKM", PRECIP, "FrequencyBias", "NOAA GEFS", 0, 180, 1.104],
    ["YKM", PRECIP, "FrequencyBias", "ECMWF IFS ENS", 0, 180, 0.899],
    ["YKM", PRECIP, "FrequencyBias", "NOAA GFS", 1, 180, 1.014],
    ["YKM", PRECIP, "FrequencyBias", "NOAA GEFS", 1, 180, 1.004],
    ["YKM", PRECIP, "FrequencyBias", "ECMWF IFS ENS", 1, 180, 0.996],
    ["YKM", PRECIP, "FrequencyBias", "ECMWF IFS ENS", 3, 180, 567],
    ["YKM", PRECIP, "ETS", "NOAA GFS", 0, 30, 0.25],
    ["YKM", TEMP, "RMSE", "NOAA GFS", 0, 90, 9],
    ["YKM", TEMP, "RMSE", "ECMWF IFS ENS", 0, 90, 0],
    ["YKM", TEMP, "RMSE", "NOAA GFS", 1, 90, 1],
    ["YKM", TEMP, "RMSE", "ECMWF IFS ENS", 1, 90, 2],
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

test("eligible forecasts keep finite station counts and CRPS excludes models without published members", async ({ page }) => {
  await useFixture(page);
  await gotoScorecard(page, COUNTRY);
  const rmse = comparison(page, "Temperature", "RMSE");
  const reference = /IFS ENS.*reference/i;
  await expectScores(rmse);
  await expect(modelRow(rmse, "GFS").getByRole("cell").last()).toHaveText("1–2");
  await expect(dayCell(rmse, "Fixture Forecast", 9)).toHaveAccessibleName(/^15\.00 °C.*1400% worse.*1 station/);
  await expect(page.locator("#model-key")).toContainText("Fixture Forecast");
  await expect(rmse.getByRole("rowheader", { name: "HRDPS", exact: true })).toHaveCount(0);
  await expect(page.locator("#scorecard-coverage")).toContainText("HRDPS");
  expect(await page.evaluate(() => window.fixture.calls.filter(({ kind }) => kind === "score").length)).toBe(1);

  for (const [variable, series] of [["Temperature", "raw"], ["Temperature", "calibrated"], ["Precipitation", "raw"]]) {
    const crps = comparison(page, variable, "CRPS", series);
    await expectScores(crps);
    await expect(crps.getByRole("rowheader", { name: /^(GFS|REFS)$/ })).toHaveCount(0);
    await expect(crps.getByRole("rowheader", { name: reference })).toBeVisible();
  }
  await expect(rmse.getByRole("rowheader", { name: "WN3 stn", exact: true })).toBeVisible();
  await expect(comparison(page, "Precipitation", "ETS").getByRole("rowheader", { name: "WN3 stn", exact: true }))
    .toHaveCount(0);
});

test("errors printed below the same decimal step still compare to a genuine zero and to one another", async ({ page }) => {
  await useFixture(page);
  await gotoScorecard(page, YAKIMA);
  const mae = comparison(page, "Precipitation", "MAE");
  const reference = /IFS ENS.*reference/i;
  const lookback = page.getByRole("combobox", { name: "Precipitation lookback" });
  await lookback.selectOption("30");
  await expect(firstScore(mae)).toHaveText("0.000", { timeout: 90_000 });
  await expect(dayCell(mae, "GFS", 9)).toHaveAccessibleName(/^<0\.001 mm\/h from perfect\. 0\.000036 mm\/h worse/);
  await expect(dayCell(mae, "GEFS", 9)).toHaveAccessibleName(/^<0\.001 mm\/h.*0\.00036 mm\/h worse/);
  await expect(dayCell(mae, reference, 9)).toHaveAccessibleName(/^0\.000 mm\/h.*best/i);
  await lookback.selectOption("180");
  await expect(dayCell(mae, "GFS", 1)).toHaveAccessibleName(/^<0\.001 .*0\.001044 mm\/h better.*best/i);
  await expect(dayCell(mae, "GEFS", 1)).toHaveAccessibleName(/^<0\.001 .*0\.00072 mm\/h better/);
  await expect(dayCell(mae, reference, 1)).not.toHaveAccessibleName(/best/i);
});

test("rate conversion and distance from a target preserve the signed scores and directions", async ({ page }) => {
  await useFixture(page);
  await gotoScorecard(page, COUNTRY);
  const reference = /IFS ENS.*reference/i;
  const ets = comparison(page, "Precipitation", "ETS");
  await expectScores(ets);
  await expect(dayCell(ets, reference, 0)).toHaveAccessibleName(/^−0\.010.*IFS ENS reference/);
  await expect(dayCell(ets, "GFS", 9)).toHaveAccessibleName(/^0\.000.*equal to IFS ENS.*best/i);

  const frequency = comparison(page, "Precipitation", "Frequency Bias");
  await expect(frequency).toHaveAccessibleDescription(/Full bar 4 score points.*Perfect 1/);
  await expect(dayCell(frequency, "GFS", 0)).toHaveAccessibleName(/^567\.00.*565\.9 score points worse.*beyond the scale/);
  await expect(dayCell(frequency, "GEFS", 0)).toHaveAccessibleName(/^1\.10.*0\.003 score points worse/);
  await expect(dayCell(frequency, reference, 0)).toHaveAccessibleName(/^0\.90.*best/i);
  await expect(dayCell(frequency, "GEFS", 1)).toHaveAccessibleName(/^1\.00.*equal to IFS ENS.*best/i);
  await expect(dayCell(frequency, reference, 1)).toHaveAccessibleName(/^1\.00.*best/i);
  await expect(dayCell(frequency, reference, 3).locator(":scope > :first-child")).toHaveText("567.00");

  const bias = comparison(page, "Precipitation", "Bias");
  await expect(bias).toHaveAccessibleDescription(/^mm\/h.*Full bar 0\.03 mm\/h.*Perfect 0 mm\/h/);
  await expect(dayCell(bias, "GFS", 0)).toHaveAccessibleName(/^−<0\.0001 mm\/h.*worse/);
  await expect(dayCell(bias, "GEFS", 0)).toHaveAccessibleName(/^\+<0\.0001 mm\/h.*worse/);
  await expect(dayCell(bias, reference, 0)).toHaveAccessibleName(/^0\.0000.*best/i);
  await expect(dayCell(bias, "GFS", 1)).toHaveAccessibleName(/^−0\.0072.*0\.003564 mm\/h better/);
  await expect(dayCell(bias, "GEFS", 1)).toHaveAccessibleName(/^0\.0036.*0\.0072 mm\/h better.*best/i);
  await expect(dayCell(bias, reference, 3).locator(":scope > :first-child")).toHaveText("−<0.0001");
  await expect(dayCell(bias, reference, 9).locator(":scope > :first-child")).toHaveText("+<0.0001");
  const tiny = dayCell(bias, "GEFS", 0);
  await expect(tiny).toHaveAccessibleName(/mm\/h worse than IFS ENS/i);
  const amount = await tiny.getByText(/worse than IFS ENS/i).textContent();
  const decimal = amount.match(/\b(\d+\.\d+) mm\/h worse/i);
  expect(decimal, amount).not.toBeNull();
  expect(Number(decimal[1]) / 3.6e-7).toBeCloseTo(1, 3);
});

test("perfect lines use one display-unit scale across days and series, even without a usable IFS ENS gap", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await useFixture(page);
  await gotoScorecard(page, COUNTRY);
  const reference = /IFS ENS.*reference/i;
  const raw = comparison(page, "Temperature", "RMSE");
  const calibrated = comparison(page, "Temperature", "RMSE", "calibrated");
  const line = (cell) => cell.locator(".score-offset");
  const expectLength = async (cell, fraction) => {
    const mark = line(cell);
    await expect(mark).toBeVisible();
    const { available, length } = await mark.evaluate((track) => ({
      available: track.clientWidth,
      length: track.firstElementChild?.getBoundingClientRect().width ?? 0,
    }));
    expect(length).toBeCloseTo(fraction === 0 ? 0 : Math.max(2, fraction * available), 0);
  };

  await expectScores(raw);
  await expect(raw.locator("..").getByText(/Perfect 0 °C.*Full line 22 °C/)).toBeVisible();
  await expect(raw).toHaveAccessibleDescription(/Perfect 0 °C.*Full line 22 °C/);
  await expect(calibrated).toHaveAccessibleDescription(/Perfect 0 °C.*Full line 22 °C/);
  await expectLength(dayCell(raw, reference, 0), 4 / 22);
  await expectLength(dayCell(raw, "GFS", 0), 4 / 22);
  await expectLength(dayCell(raw, "GFS", 2), 0);
  await expect(dayCell(raw, "GFS", 2)).toHaveAccessibleName(/100% better.*Perfect score/i);
  await expectLength(dayCell(raw, "GFS", 4), 1 / 22);
  await expect(dayCell(raw, "GFS", 4)).toHaveAccessibleName(/^1\.00 °C from perfect\. IFS ENS score unavailable/);
  await expectLength(dayCell(raw, "Fixture Forecast", 9), 15 / 22);
  await expect(line(dayCell(raw, "GEFS", 1))).toHaveCount(0);
  await expect(line(dayCell(raw, "HRRR", 2))).toHaveCount(0);
  await expect(comparison(page, "Temperature", "CRPS")).toHaveAccessibleDescription(/Full line 2 °C/);

  await page.setViewportSize({ width: 1280, height: 800 });
  await expectLength(dayCell(calibrated, reference, 6), 21.4 / 22);
  const ets = comparison(page, "Precipitation", "ETS");
  await expect(ets).toHaveAccessibleDescription(/Perfect 1.*Full line 1\.3 score points/);
  await expectLength(dayCell(ets, "GFS", 0), 1);
  await expect(dayCell(ets, "GFS", 0)).toHaveAccessibleName(/beyond the scale.*1\.3 score points from perfect/i);

  // Subtracting the near-zero HRRR score from 1 produces 1 + Number.EPSILON.
  const fss = comparison(page, "Precipitation", "FSS");
  await expect(fss).toHaveAccessibleDescription(/Full line 1 score point$/);
  await expectLength(dayCell(fss, "HRRR", 0), 1);

  const bias = comparison(page, "Precipitation", "Bias");
  await expect(bias).toHaveAccessibleDescription(/Perfect 0 mm\/h.*Full line 0\.011 mm\/h/);
  await expectLength(dayCell(bias, "GFS", 1), 0.007236 / 0.011);
  await expect(dayCell(bias, "GFS", 1)).toHaveAccessibleName(/^−0\.0072 mm\/h.*0\.007236 mm\/h from perfect/i);
  await expectLength(dayCell(bias, "GFS", 0), 0.00000036 / 0.011);
  await expect(dayCell(bias, "GFS", 0)).toHaveAccessibleName(/0\.00000036 mm\/h from perfect/i);

  const frequency = comparison(page, "Precipitation", "Frequency Bias");
  await expect(frequency).toHaveAccessibleDescription(/Perfect 1.*Full line 570 score points/);
  await expectLength(dayCell(frequency, "GFS", 0), 566 / 570);
  await expect(dayCell(frequency, "GFS", 0)).toHaveAccessibleName(/^567\.00.*566 score points from perfect/i);
  await expectLength(dayCell(frequency, reference, 0), 0.101 / 570);

  await page.getByRole("combobox", { name: "Lookback", exact: true }).selectOption("90");
  await expect(raw).toHaveAccessibleDescription(/Full line 9 °C/);
  await expectLength(dayCell(raw, "GFS", 0), 1);
  await expect(dayCell(raw, "GFS", 0)).toHaveAccessibleName(/^9\.00 °C from perfect\. IFS ENS is zero/);
  await expectLength(dayCell(raw, reference, 0), 0);
  await expect(calibrated).toHaveCount(0);
  const hss = comparison(page, "Precipitation", "HSS");
  await expect(hss).toHaveAccessibleDescription(/Perfect 1.*All available scores are perfect/);
  await expectLength(dayCell(hss, "GFS", 0), 0);
  await expectLength(dayCell(hss, reference, 0), 0);
  await expect(line(dayCell(hss, "GFS", 1))).toHaveCount(0);
});

test("missing-score symbols align with bars and perfect ticks clear the upper marks", async ({ page }) => {
  await useFixture(page);
  await gotoScorecard(page, COUNTRY);
  const bias = comparison(page, "Precipitation", "Bias");
  const ets = comparison(page, "Precipitation", "ETS");
  const frequency = comparison(page, "Precipitation", "Frequency Bias");
  await expectScores(bias);
  await expectScores(ets);
  await expectScores(frequency);
  await page.evaluate(() => document.fonts.ready);

  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    const upper = (day) => dayCell(ets, "HRRR", day).locator(":scope > :first-child");
    await expect(upper(1)).toHaveText("·");
    await expect(upper(2)).toHaveText("—");
    const centers = await Promise.all([0, 1, 2].map(async (day) => {
      const { y, height } = await upper(day).boundingBox();
      return y + height / 2;
    }));
    for (const center of centers.slice(1)) {
      expect(Math.abs(center - centers[0]), `HRRR upper marks at ${width}px`).toBeLessThanOrEqual(1);
    }
  }

  for (const width of [556, 600, 355, 359, 360, 515, 516, 555, 680, 681, 755, 756, 773, 774, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    for (const [table, title] of [[bias, "Bias"], [ets, "ETS"], [frequency, "Frequency Bias"]]) {
      const measured = await modelRow(table, /IFS ENS.*reference/i).evaluate((row) => {
        const { left, right } = row.getBoundingClientRect();
        const labels = [...row.querySelectorAll("td[data-day] > :first-child")]
          .filter((label) => label.getClientRects().length)
          .map((label) => ({ text: label.textContent, box: label.getBoundingClientRect() }));
        const neighbors = [row.querySelector("th"), row.lastElementChild].flatMap((cell) => {
          const range = document.createRange();
          range.selectNodeContents(cell);
          return Array.from(range.getClientRects(), (box) => ({ text: cell.textContent, box }));
        });
        const gap = (a, b) => Math.max(a.left - b.right, b.left - a.right, a.top - b.bottom, b.top - a.bottom);
        const marks = [...row.closest("table").querySelectorAll(".score-offset")]
          .filter((mark) => mark.getClientRects().length);
        const referenceTicks = marks.filter((mark) => row.contains(mark));
        const pixel = document.createElement("canvas").getContext("2d");
        return {
          labels: labels.length,
          outside: labels.filter(({ box }) => box.left < left || box.right > right).map(({ text }) => text),
          crowded: labels.flatMap((a, i) => [...labels.slice(i + 1), ...neighbors]
            .filter((b) => gap(a.box, b.box) < 1)
            .map((b) => [a.text, b.text, gap(a.box, b.box)])),
          referenceTicks: referenceTicks.length,
          nearestLabel: Math.min(...labels.flatMap(({ box }) =>
            referenceTicks.map((mark) => gap(box, mark.getBoundingClientRect())))),
          misplaced: marks.flatMap((mark) => {
            const cell = mark.closest("td").getBoundingClientRect();
            const tick = mark.getBoundingClientRect();
            const upper = mark.previousElementSibling.getBoundingClientRect();
            const style = getComputedStyle(mark);
            pixel.clearRect(0, 0, 1, 1);
            pixel.fillStyle = style.borderRightColor;
            pixel.fillRect(0, 0, 1, 1);
            const tickWidth = parseFloat(style.borderRightWidth);
            const visible = style.visibility === "visible" && Number(style.opacity) > 0 &&
              tickWidth > 0 && pixel.getImageData(0, 0, 1, 1).data[3] > 0;
            const leftInset = tick.left - cell.left;
            const rightInset = cell.right - tick.right;
            const line = mark.firstElementChild?.getBoundingClientRect();
            const anchored = !line || Math.abs(line.right - (tick.right - tickWidth)) < 1;
            return visible && tick.height > 0 && leftInset >= 1 && rightInset >= 1 &&
              rightInset < cell.width / 4 && cell.bottom - tick.bottom >= 1 && tick.top - upper.bottom >= 1 && anchored
              ? [] : [[mark.closest("tr").querySelector("th").textContent, mark.closest("td").dataset.day]];
          }),
        };
      });
      expect(measured.labels, `${title} at ${width}px`).toBeGreaterThanOrEqual(6);
      expect(measured.outside, `${title} at ${width}px`).toEqual([]);
      expect(measured.crowded, `${title} at ${width}px`).toEqual([]);
      expect(measured.referenceTicks, `${title} at ${width}px`).toBeGreaterThan(0);
      expect(measured.nearestLabel, `${title} at ${width}px`).toBeGreaterThanOrEqual(1);
      expect(measured.misplaced, `${title} at ${width}px`).toEqual([]);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `${width}px`).toBe(width);
  }
});

async function measureBar(cell) {
  const track = cell.locator(".score-gap");
  await expect(track).toBeVisible();
  return track.evaluate((track) => {
    const bar = track.firstElementChild;
    const bounds = track.getBoundingClientRect();
    const mark = bar.getBoundingClientRect();
    const barStyle = getComputedStyle(bar);
    const tick = getComputedStyle(track, "::before");
    const slash = getComputedStyle(bar, "::after");
    const pixel = document.createElement("canvas").getContext("2d");
    const channel = (color) => {
      pixel.fillStyle = color;
      pixel.fillRect(0, 0, 1, 1);
      return pixel.getImageData(0, 0, 1, 1).data[0];
    };
    return {
      left: (mark.left - bounds.left) / bounds.width,
      right: (mark.right - bounds.left) / bounds.width,
      center: parseFloat(tick.left) / bounds.width,
      tickWidth: parseFloat(tick.width),
      width: mark.width,
      trackWidth: bounds.width,
      contrast: Math.abs(channel(barStyle.color) - channel(getComputedStyle(document.body).backgroundColor)),
      outline: parseFloat(barStyle.borderTopWidth),
      round: parseFloat(barStyle.borderTopLeftRadius) > 0,
      clipped: slash.content !== "none",
      notchWidth: slash.content === "none" ? 0 : parseFloat(slash.width),
    };
  });
}

function expectPosition(mark, edge, fraction) {
  expect(Math.abs(mark[edge] - fraction) * mark.trackWidth).toBeLessThan(0.1);
}

function expectDirectionalBar(mark, direction, proportion) {
  const inset = 1.5 / mark.trackWidth;
  const width = Math.max(1.5 / mark.trackWidth, (0.5 - inset) * proportion);
  if (direction === "better") {
    expectPosition(mark, "left", 0.5 + inset);
    expectPosition(mark, "right", 0.5 + inset + width);
  } else {
    expectPosition(mark, "left", 0.5 - inset - width);
    expectPosition(mark, "right", 0.5 - inset);
  }
}

test("the rendered bars encode both directions, fixed scales, clipping and every daily winner", async ({ page }) => {
  await useFixture(page);
  await gotoScorecard(page, COUNTRY);
  const rmse = comparison(page, "Temperature", "RMSE");
  const calibrated = comparison(page, "Temperature", "RMSE", "calibrated");
  const ets = comparison(page, "Precipitation", "ETS");
  const bias = comparison(page, "Precipitation", "Bias");
  const reference = /IFS ENS.*reference/i;
  await expectScores(rmse);
  const worse = await measureBar(dayCell(ets, "GFS", 0));
  const better = await measureBar(dayCell(ets, "GEFS", 0));
  const best = await measureBar(dayCell(ets, "HRRR", 0));
  const tiedBest = await measureBar(dayCell(ets, "REFS", 0));
  const uncappedWorse = await measureBar(dayCell(ets, "GFS", 1));
  const tied = await measureBar(dayCell(rmse, "GFS", 0));
  const cal = await measureBar(dayCell(calibrated, "GFS", 0));
  const closerToZero = await measureBar(dayCell(bias, "GFS", 1));

  for (const mark of [worse, better, best, tiedBest, uncappedWorse, tied, cal, closerToZero]) {
    expectPosition(mark, "center", 0.5);
  }
  expectDirectionalBar(worse, "worse", 1);
  expect(worse.clipped).toBe(true);
  expectDirectionalBar(uncappedWorse, "worse", 0.5);
  expect(uncappedWorse.clipped).toBe(false);
  expectDirectionalBar(better, "better", 0.5);
  expectDirectionalBar(best, "better", 1);
  expect(best.clipped).toBe(false);
  expect(tiedBest).toEqual(best);
  expect(worse.contrast).toBeLessThan(better.contrast);
  expect(better.contrast).toBeLessThan(best.contrast);
  expect((tied.left + tied.right) / 2).toBeCloseTo(0.5, 3);
  expect(tied.outline).toBeGreaterThan(0);
  expect(tied.round).toBe(true);
  expectDirectionalBar(cal, "better", 1);
  expect(cal.clipped).toBe(true);
  expectDirectionalBar(closerToZero, "better", 0.003564 / 0.03);

  await expect(rmse).toHaveAccessibleDescription(/Full bar 35%/);
  await expect(calibrated).toHaveAccessibleDescription(/Full bar 35%/);
  await expect(dayCell(ets, "GFS", 0).locator(":scope > :first-child")).toBeEmpty();
  await expect(dayCell(ets, "HRRR", 0)).toHaveAccessibleName(/0\.14 score points better.*best/i);
  await expect(dayCell(ets, "REFS", 0)).toHaveAccessibleName(/0\.14 score points better.*best/i);
  await expect(dayCell(rmse, reference, 5).locator(":scope > :first-child"))
    .toHaveCSS("text-decoration-line", "underline");
  for (const [metric, model, day, amount] of [
    ["FSS", "HRRR", 1, /0\.075 score points better/],
    ["HSS", "GFS", 0, /0\.1 score points worse/],
  ]) {
    await expect(dayCell(comparison(page, "Precipitation", metric), model, day)).toHaveAccessibleName(amount);
  }
  await expect(dayCell(comparison(page, "Precipitation", "FSS"), "HRRR", 0))
    .toHaveAccessibleName(/^0\.000.*equal to IFS ENS.*best/i);
});

test("tiny gains and losses stay detached from the reference tick in phone and paired tables", async ({ page }) => {
  await useFixture(page);
  await page.setViewportSize({ width: 360, height: 800 });
  await gotoScorecard(page, COUNTRY);
  const rmse = comparison(page, "Temperature", "RMSE");
  const bias = comparison(page, "Precipitation", "Bias");
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    for (const [table, model, day, direction] of [
      [rmse, "GFS", 7, "better"],
      [rmse, "GEFS", 0, "worse"],
      [bias, "GFS", 2, "better"],
      [bias, "GEFS", 0, "worse"],
    ]) {
      const mark = await measureBar(dayCell(table, model, day));
      expect(mark.width, `${model}, Day ${day}, ${width}px`).toBeCloseTo(1.5, 1);
      const nearEdge = direction === "better" ? mark.left : mark.right;
      const separation = Math.abs(nearEdge - mark.center) * mark.trackWidth - mark.tickWidth / 2;
      expect(separation).toBeGreaterThanOrEqual(0.95);
      expectDirectionalBar(mark, direction, 0);
    }
  }
});

test("the clip slash marks a gap just over the scale while a rounded exact-cap gap stays unmarked", async ({ page }) => {
  await useFixture(page);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 360, height: 800 });
  await gotoScorecard(page, COUNTRY);
  const ets = comparison(page, "Precipitation", "ETS");
  // 0.281 − 0.141 is mathematically 0.14 but is represented just above it.
  const exact = dayCell(ets, "GFS", 2);
  const excess = dayCell(ets, "GEFS", 2);
  const atCap = await measureBar(exact);
  const clipped = await measureBar(excess);
  expect(atCap.clipped).toBe(false);
  expect(clipped.clipped).toBe(true);
  expect(clipped.notchWidth).toBeGreaterThanOrEqual(2);
  expect(clipped.width).toBeCloseTo(atCap.width, 2);
  await expect(exact).not.toHaveAccessibleName(/beyond the scale/i);
  await expect(excess).toHaveAccessibleName(/beyond the scale/i);
});

test("station and aggregate temperature Bias use their own full-bar scales", async ({ page }) => {
  await useFixture(page);
  const bias = comparison(page, "Temperature", "Bias");
  const better = dayCell(bias, "GFS", 1);
  await gotoScorecard(page, COUNTRY);
  await expect(bias).toHaveAccessibleDescription(/°C.*Full bar 0\.5 °C/);
  await expect(better).toHaveAccessibleName(/0\.6 °C better.*beyond the scale/i);
  expectDirectionalBar(await measureBar(better), "better", 1);

  await gotoScorecard(page, YAKIMA);
  await expect(bias).toHaveAccessibleDescription(/°C.*Full bar 2 °C/);
  await expect(better).toHaveAccessibleName(/0\.6 °C better/i);
  await expect(better).not.toHaveAccessibleName(/beyond the scale/i);
  expectDirectionalBar(await measureBar(better), "better", 0.3);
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
  await expect(dayCell(precip, "GFS", 0)).toHaveAccessibleName(/^−0\.300.*0\.29 score points worse/, { timeout: 90_000 });
  await expect(svg.getByText("180", { exact: true })).toBeVisible({ timeout: 90_000 });
  const oldPlot = await svg.elementHandle();
  await page.getByRole("combobox", { name: "Precipitation lookback" }).selectOption("30");
  await expect(dayCell(precip, "GFS", 0)).toHaveAccessibleName(/^0\.250.*IFS ENS score unavailable.*best/i);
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
