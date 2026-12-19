import { expect, test } from "@playwright/test";
import { forecastModels } from "../fixtures/scorecard-models.mjs";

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

async function expectReadablePlaceHeadings(table) {
  const places = table.getByRole("columnheader", { name: /^Place for Days / });
  await expect(places).toHaveCount(3);
  const headings = await table.getByRole("button", { name: /^Order by Days / }).evaluateAll((buttons) => buttons.map((button) => {
    const range = document.createRange();
    range.selectNodeContents(button);
    const { left, right } = range.getBoundingClientRect();
    return { left, right };
  }));
  for (let index = 1; index < headings.length; index++) {
    expect(headings[index].left - headings[index - 1].right).toBeGreaterThanOrEqual(3);
  }
}

async function expectPhoneSortTargets(table) {
  const targets = await table.getByRole("button", { name: /^Order by Day/ }).evaluateAll((buttons) =>
    buttons.map((button) => {
      const { x, right, width, height } = button.getBoundingClientRect();
      return { x, right, width, height };
    }).sort((a, b) => a.x - b.x));
  expect(targets).toHaveLength(9);
  for (const [index, target] of targets.entries()) {
    expect(target.width).toBeGreaterThanOrEqual(24);
    expect(target.height).toBeGreaterThanOrEqual(24);
    if (index > 0) expect(target.x + 0.01).toBeGreaterThanOrEqual(targets[index - 1].right);
  }
}

async function tabToMapSkip(page) {
  const skip = page.getByRole("link", { name: "Skip to forecast comparison" });
  const mapLink = page.getByRole("group", { name: /map/i }).getByRole("link");
  for (let tab = 0; tab < 30; tab++) {
    await page.keyboard.press("Tab");
    if (await page.locator(":focus").and(skip.or(mapLink)).count()) break;
  }
  await expect(skip).toBeFocused({ timeout: 2_000 });
  await expect(skip).toBeInViewport({ ratio: 1 });
  return skip;
}

async function skipToLookback(page) {
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#forecast-comparison$/);
  const controls = page.getByRole("region", { name: "Forecast comparison" });
  await expect(controls).toBeFocused();
  const lookback = controls.getByRole("combobox", { name: "Lookback" });
  await expect(lookback).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Tab");
  await expect(lookback).toBeFocused();
  return lookback;
}

test("keyboard users can skip a link-heavy state map or tab into its station links", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await useFixture(page);
  await gotoScorecard(page, "/scorecard/us-state/tx/");
  const stationLink = page.getByRole("group", { name: "Station map for Texas" }).getByRole("link").first();
  await expect(stationLink).toBeVisible();
  const skip = await tabToMapSkip(page);
  await page.keyboard.press("Tab");
  await expect(stationLink).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(skip).toBeFocused();
  await skipToLookback(page);
});

test("the country map can be skipped before it loads and its state links do not steal focus", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await useFixture(page);
  let release;
  const delayed = new Promise((resolve) => { release = resolve; });
  const atlasRequest = page.waitForRequest("**/us-atlas@3/states-albers-10m.json");
  await page.route("**/us-atlas@3/states-albers-10m.json", async (route) => {
    await delayed;
    await route.continue();
  });

  try {
    await gotoScorecard(page, COUNTRY);
    await atlasRequest;
    await tabToMapSkip(page);
    const lookback = await skipToLookback(page);
    release();
    const states = page.getByRole("group", { name: "Map of states with scorecards" });
    await expect(states.getByRole("link", { name: "Washington", exact: true })).toBeVisible();
    await expect(lookback).toBeFocused();
    await expect(lookback).toBeInViewport({ ratio: 1 });

    const models = page.getByRole("navigation", { name: "On this scorecard" }).getByRole("link", { name: "Models" });
    const sortButtons = page.getByRole("button", { name: /^Order by Day/ });
    const focused = page.locator(":focus");
    for (let tab = 0; tab < 30; tab++) {
      await page.keyboard.press("Tab");
      await expect(focused.and(sortButtons)).toHaveCount(0);
      if (await focused.and(models).count()) break;
    }
    await expect(models).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#model-key$/);
    await page.keyboard.press("Tab");
    await expect(page.locator("#model-key").getByRole("link").first()).toBeFocused();
  } finally {
    release();
  }
});

test("a late top map keeps the table jump steady and links through to the station", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await useFixture(page);
  let release;
  const delayed = new Promise((resolve) => { release = resolve; });
  await page.route("**/us-atlas@3/states-albers-10m.json", async (route) => {
    await delayed;
    await route.continue();
  });

  const map = page.locator("#map-container");
  const scores = comparison(page, "Temperature", "RMSE");
  try {
    await gotoScorecard(page, COUNTRY);
    await page.addStyleTag({ content: "html { overflow-anchor: none; }" });
    await expectScores(scores);
    const jump = page.getByRole("navigation", { name: "On this scorecard" })
      .getByRole("link", { name: "Temperature", exact: true });
    await jump.focus();
    await jump.press("Enter");
    await expect(page).toHaveURL(/#temperature-rmse$/);
    await expect(map.getByRole("link", { name: "Washington", exact: true })).toHaveCount(0);
    const before = await scores.boundingBox();
    expect((await map.boundingBox()).y).toBeLessThan(before.y);
    release();
    await expect(map.getByRole("link", { name: "Washington", exact: true })).toBeVisible();
    expect((await scores.boundingBox()).y).toBeCloseTo(before.y, 0);
  } finally {
    release();
  }
  expect((await map.boundingBox()).y).toBeLessThan((await scores.boundingBox()).y);
  expect((await page.locator("#station-list").boundingBox()).y).toBeGreaterThan((await scores.boundingBox()).y);

  const washington = map.getByRole("link", { name: "Washington", exact: true });
  await washington.scrollIntoViewIfNeeded();
  await washington.click();
  await expect(page).toHaveURL(new RegExp(WASHINGTON + "$"));
  await expectScores(scores);
  expect((await map.boundingBox()).y).toBeLessThan((await scores.boundingBox()).y);
  expect((await page.locator("#station-list").boundingBox()).y).toBeGreaterThan((await scores.boundingBox()).y);

  const yakima = map.getByRole("link", { name: /Yakima/i });
  await yakima.scrollIntoViewIfNeeded();
  await yakima.click();
  await expect(page).toHaveURL(new RegExp(YAKIMA + "$"));
  await expect(map.getByRole("img", { name: /Yakima/i })).toBeVisible();
  await expectScores(scores);
  expect((await map.boundingBox()).y).toBeLessThan((await scores.boundingBox()).y);
  for (const section of ["Station observations", "Station details"]) {
    const heading = page.getByRole("heading", { name: section });
    expect((await heading.boundingBox()).y).toBeGreaterThan((await scores.boundingBox()).y);
  }
});

test("a failed map still leaves phone scores and the station directory available", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.route("**/us-atlas@3/states-albers-10m.json", (route) => route.abort());
  await useFixture(page);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await gotoScorecard(page, COUNTRY);
  await expectScores(comparison(page, "Temperature", "RMSE"));
  const directory = page.locator("#map-container").getByRole("link", { name: "Browse stations" });
  await directory.click();
  await expect(page).toHaveURL(/#scorecard-stations$/);
  await expect(page.getByRole("heading", { name: "Stations by state" })).toBeInViewport();
  expect(errors).toEqual([]);
});

test("Methods is the last scorecard jump and leads directly to the first sort heading on every scope", async ({ page }) => {
  await useFixture(page);
  for (const path of [COUNTRY, WASHINGTON, YAKIMA]) {
    await page.setViewportSize({ width: 1280, height: 800 });
    await gotoScorecard(page, path);
    const rmse = comparison(page, "Temperature", "RMSE");
    await expectScores(rmse);
    const nav = page.getByRole("navigation", { name: "On this scorecard" });
    const methods = nav.getByRole("link", { name: "Methods", exact: true });
    await expect(methods).toBeVisible({ timeout: 2_000 });
    const previous = nav.getByRole("link", { name: path === YAKIMA ? "Station details" : "Stations", exact: true });
    if (path !== YAKIMA) {
      expect.soft((await methods.boundingBox()).y, path).toBe((await previous.boundingBox()).y);
    }
    await page.setViewportSize({ width: 360, height: 800 });
    const [navigation, primary] = await Promise.all([nav.boundingBox(), rmse.boundingBox()]);
    expect(primary.y - (navigation.y + navigation.height)).toBeLessThan(24);
    await previous.focus();
    await page.keyboard.press("Tab");
    await expect(methods).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(rangeOrder(rmse, "0–1")).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(methods).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/scorecard\/metrics\/$/);
    await expect(page.getByRole("heading", { name: /read.*tables/i })).toBeVisible();
  }
});

test("one inline note and the table descriptions explain the same-day reference and perfect values", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.emulateMedia({ colorScheme: "dark" });
  await useFixture(page);
  await gotoScorecard(page, COUNTRY);
  const rmse = comparison(page, "Temperature", "RMSE");
  const ets = comparison(page, "Precipitation", "ETS");
  await expectScores(rmse);
  const note = page.getByText(/Left.*2 × reference error.*Right.*perfect forecast.*ECMWF IFS ENS.*same lead/);
  await expect(note).toBeVisible({ timeout: 2_000 });
  await expect(page.getByText(/The scoring domain excludes|See model domains/)).toHaveCount(0);
  await expect(page.getByRole("figure", { name: "Score scale" })).toHaveCount(0);
  const lines = () => note.evaluate((paragraph) => {
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    return new Set([...range.getClientRects()].map((line) => line.y)).size;
  });
  expect(await note.evaluate((paragraph) => {
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    const text = range.getBoundingClientRect();
    return text.left >= 0 && text.right <= document.documentElement.clientWidth &&
      paragraph.scrollWidth <= paragraph.clientWidth;
  })).toBe(true);
  const [footnote, primary, secondary] = await Promise.all([
    note.boundingBox(), ets.boundingBox(), page.getByRole("heading", { name: "More temperature scores" }).boundingBox(),
  ]);
  expect(footnote.y).toBeGreaterThanOrEqual(primary.y + primary.height);
  expect(footnote.y + footnote.height).toBeLessThan(secondary.y);
  const describedScale = /within each day.*IFS ENS at the cent(er|re).*\. .*left.*twice.*distance from perfect.*right.*perfect.*small gaps.*enlarged/i;
  for (const [table, perfect] of [[rmse, /Perfect · 0 °C$/], [ets, /Perfect · 1$/]]) {
    await expect.soft(table).toHaveAccessibleDescription(describedScale, { timeout: 2_000 });
    await expect(table).toHaveAccessibleDescription(perfect);
  }
  await expect(ets).not.toHaveAccessibleDescription(/2\.5 px|0\.15/);

  const loss = dayCell(rmse, "GFS", 5).locator('[data-direction="worse"]');
  expect.soft((await scorePaint(loss)).surfaceContrast).toBeGreaterThanOrEqual(3);
  expect.soft((await scorePaint(loss.locator(".."))).surfaceContrast).toBeGreaterThanOrEqual(1.5);
  const referenceSites = modelRow(rmse, /IFS ENS.*reference/i).getByRole("cell").last();
  expect.soft((await scorePaint(referenceSites)).inkContrast).toBeGreaterThanOrEqual(4.5);
  await page.setViewportSize({ width: 1280, height: 800 });
  expect(await lines()).toBe(1);
});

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
  await expectReadablePlaceHeadings(calibrated);
  const { x } = primary;
  for (const heading of ["Models", "Stations by state"]) {
    expect((await page.getByRole("heading", { name: heading, exact: true }).boundingBox()).x).toBeCloseTo(x, 0);
  }

  const jumps = page.getByRole("navigation", { name: "On this scorecard" }).getByRole("list");
  const temperature = jumps.getByRole("link", { name: "More temperature", exact: true });
  const precipitation = jumps.getByRole("link", { name: "More precipitation", exact: true });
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
    expect(labels).toEqual([0, 1, 2, 5, 6, 9].map((day) => `Day ${day}`));
    await expectPhoneSortTargets(table);
    for (const range of ["0–1", "2–5", "6–9"]) {
      await expect(table.getByRole("columnheader", { name: `Place for Days ${range}`, exact: true })).toBeVisible();
    }
    await expectReadablePlaceHeadings(table);
  }
  await expect(dayCell(rmse, "RRFS", 2)).toBeVisible();
  const note = page.getByText(/show Days 0, 1, 2, 5, 6 and 9/);
  await expect(note).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);

  await page.setViewportSize({ width: 1280, height: 800 });
  for (const table of [rmse, ets, compact]) {
    await expect(table.getByRole("columnheader", { name: /^Day / })).toHaveCount(10);
  }
  await expect(note).toBeHidden();

  await rangeOrder(rmse, "6–9").click();
  for (const width of [360, 556, 774, 800, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    for (const table of [rmse, ets, compact]) {
      const { x, width: tableWidth } = await table.boundingBox();
      const sites = await table.getByRole("columnheader", { name: /^Sites, fewest stations/ }).boundingBox();

      expect(sites.x + sites.width, `Sites end at ${width}px`).toBeCloseTo(x + tableWidth, 0);
      await expect(dayCell(table, /IFS ENS.*reference/i, 9)).toBeVisible();
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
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
  return modelRow(table, model).locator(`td[data-day="${day}"]`);
}

function placeCell(table, model, range) {
  return modelRow(table, model).locator(`td[data-place="${range}"]`);
}

function rangeOrder(table, range) {
  return table.getByRole("button", { name: `Order by Days ${range}`, exact: true });
}

function forecastOrder(table) {
  return table.locator("tbody th[scope=row]").evaluateAll((cells) =>
    cells.map((cell) => cell.firstChild.textContent));
}

test("places require every forecast day, use each model's own scores, and keep incomplete rows", async ({ page }) => {
  const late = (model, entries) => entries.map(([lead, score]) => ["YKM", TEMP, "RMSE", model, lead, 180, score]);
  await useFixture(page, [
    ...late("NOAA GFS", [[6, 2], [8, 4]]),
    ...late("NOAA GEFS", [[6, 1], [7, 1], [8, 1], [9, 1]]),
    ...late("ECMWF IFS ENS", [[6, 0.1]]),
    ...late("NOAA RRFS, virtual", [[3, 7], [4, 7], [5, 7]]),
  ]);
  await page.setViewportSize({ width: 360, height: 800 });
  await gotoScorecard(page, COUNTRY);
  const table = comparison(page, "Temperature", "RMSE");
  const reference = /IFS ENS.*reference/i;
  await expectScores(table);
  await expect(rangeOrder(table, "0–1")).toHaveAttribute("aria-pressed", "true");
  const defaultOrder = await forecastOrder(table);
  expect(defaultOrder.slice(0, 6)).toEqual(["REFS", "RRFS", "HRRR", "GFS", "IFS ENS", "GEFS"]);
  await expect(placeCell(table, "GFS", "0-1")).toHaveText("4");
  await expect(placeCell(table, "GFS", "2-5")).toHaveText("1");
  await expect(placeCell(table, "RRFS", "2-5")).toHaveAccessibleName("No place");
  await expect(placeCell(table, "RRFS", "2-5").getByText("—")).toBeVisible();
  await expect(placeCell(table, "GEFS", "0-1")).toHaveAccessibleName("No place");
  await expect(dayCell(table, "RRFS", 0)).toHaveAccessibleName(/90% better/i);
  await expect(dayCell(table, "GFS", 0))
    .toHaveAccessibleName("4.00 °C from perfect. Equal to IFS ENS. 2 stations");
  await expect(dayCell(table, "GFS", 2)).toHaveAccessibleName(/0\.00 °C.*100% better.*Perfect score/i);
  await expect(dayCell(table, "GEFS", 1)).toHaveAccessibleName("Score unavailable");
  await expect(dayCell(table, "HRRR", 2)).toHaveAccessibleName("Beyond full-day forecast horizon");
  await expect(dayCell(table, reference, 5))
    .toHaveAccessibleName("1.00 °C from perfect. IFS ENS reference. 1 station");
  await rangeOrder(table, "6–9").click();
  await expect(dayCell(table, reference, 6)).toBeVisible();
  await expect(dayCell(table, reference, 9)).toBeVisible();
  await expect(dayCell(table, reference, 8)).toBeHidden();
  await expect(placeCell(table, reference, "6-9")).toHaveAccessibleName("No place");
  await expect(placeCell(table, "GEFS", "6-9")).toHaveText("1");
  await expect(placeCell(table, "GFS", "6-9")).toHaveText("2");
  for (const cell of await table.locator("td[data-place]").all()) {
    const number = Number(await cell.textContent());
    if (number >= 1 && number <= 3) await expect(cell.locator("mark")).toHaveText(String(number));
    else await expect(cell.locator("mark")).toHaveCount(0);
  }
  expect(await forecastOrder(table)).toEqual(["GEFS", "GFS", ...defaultOrder.filter((model) => !["GEFS", "GFS"].includes(model))]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(dayCell(table, "GFS", 2)).toHaveAccessibleName(/0\.00 °C.*100% better.*Perfect score/i);
  await expect(dayCell(table, "GFS", 3)).toHaveAccessibleName(/0\.10 °C.*IFS ENS is perfect/i);
  await expect(dayCell(table, "GFS", 4)).toHaveAccessibleName(/1\.00 °C.*IFS ENS score unavailable/i);
});

test("missing and zero IFS ENS scores suppress comparison bars but leave complete models eligible for places", async ({ page }) => {
  await useFixture(page);
  await gotoScorecard(page, COUNTRY);
  const expectMissingGap = async (table, day, reason, place) => {
    await expect(dayCell(table, "GFS", day).locator(":scope > :first-child")).toHaveText("×");
    await expect(dayCell(table, "GFS", day)).toHaveAccessibleName(reason);
    await expect(placeCell(table, "GFS", "0-1")).toHaveText(place);
  };

  const calibrated = comparison(page, "Temperature", "RMSE", "calibrated");
  await expect(dayCell(calibrated, "GFS", 0)).toHaveAccessibleName(/^1\.00 °C.*50% better/i);
  await expectMissingGap(calibrated, 1, /^1\.50 °C.*IFS ENS score unavailable/i, "1");
  await expect(placeCell(calibrated, /IFS ENS.*reference/i, "0-1")).toHaveAccessibleName("No place");

  await page.getByRole("combobox", { name: "Lookback", exact: true }).selectOption("90");
  const raw = comparison(page, "Temperature", "RMSE");
  await expect(dayCell(raw, "GFS", 1)).toHaveAccessibleName(/^1\.00 °C.*50% better/i);
  await expectMissingGap(raw, 0, /^9\.00 °C.*IFS ENS is perfect.*no percent gap/i, "2");
  await expect(placeCell(raw, /IFS ENS.*reference/i, "0-1")).toHaveText("1");
});

test("daily scores and ties have no winner mark, announcement or inverted surface", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await useFixture(page, [
    ["YKM", TEMP, "RMSE", "NOAA GFS", 6, 180, 1],
    ["YKM", TEMP, "RMSE", "NOAA GEFS", 6, 180, 1],
    ["YKM", TEMP, "RMSE", "ECMWF AIFS Single", 6, 180, 2],
  ]);
  await gotoScorecard(page, COUNTRY);
  const raw = comparison(page, "Temperature", "RMSE");
  const ets = comparison(page, "Precipitation", "ETS");
  await expectScores(raw);
  await rangeOrder(raw, "6–9").click();
  const reference = /IFS ENS.*reference/i;
  const tracks = [
    dayCell(raw, "GFS", 2),
    dayCell(raw, "GEFS", 0),
    dayCell(ets, "GFS", 9),
  ];
  const plainCells = [
    [dayCell(raw, reference, 5), "1.00", /1\.00 °C.*IFS ENS reference.*1 station/],
    [dayCell(raw, "GFS", 6), "×", /1\.00 °C.*IFS ENS score unavailable/],
    [dayCell(raw, "GEFS", 6), "×", /1\.00 °C.*IFS ENS score unavailable/],
    [dayCell(raw, "AIFS", 6), "×", /2\.00 °C.*IFS ENS score unavailable/],
    [dayCell(raw, reference, 6), "·", "Score unavailable"],
    [dayCell(raw, "HRRR", 6), "—", "Beyond full-day forecast horizon"],
  ];
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme });
    for (const cell of [...tracks, ...plainCells.map(([cell]) => cell)]) {
      await expect.soft(cell).not.toHaveAccessibleName(/best at this lead/i, { timeout: 250 });
      const generated = await cell.evaluate((td) => {
        const numberOrSymbol = td.querySelector(":scope > span:not(.score-gap)");
        return [td, numberOrSymbol].filter(Boolean).flatMap((node) =>
          ["::before", "::after"].map((pseudo) => getComputedStyle(node, pseudo).content));
      });
      expect.soft(generated, colorScheme).not.toContainEqual(expect.stringMatching(/^"\*"(?:\s*\/|$)/));
      expect.soft((await scorePaint(cell)).surfaceContrast).toBeLessThan(1.1);
    }
    for (const cell of tracks) await expect(cell.locator(".score-gap")).toBeVisible();
    const [gainTrack, lossTrack] = await Promise.all(tracks.slice(0, 2).map((cell) =>
      cell.locator(".score-gap").evaluate((track) => getComputedStyle(track).backgroundColor)));
    expect(gainTrack).toBe(lossTrack);
    const numberOffset = await dayCell(raw, reference, 5).evaluate((cell) => {
      const range = document.createRange();
      range.selectNodeContents(cell.firstElementChild);
      const number = range.getBoundingClientRect();
      const day = cell.getBoundingClientRect();
      return (number.left + number.width / 2) - (day.left + day.width / 2);
    });
    expect.soft(Math.abs(numberOffset)).toBeLessThan(0.5);
    for (const [cell, symbol, name] of plainCells) {
      const mark = cell.locator(":scope > :first-child");
      await expect(mark).toBeVisible();
      await expect(mark).toHaveText(symbol);
      await expect(cell).toHaveAccessibleName(name);
      await expect(cell.locator(".score-gap")).toHaveCount(0);
      const paint = await scorePaint(mark);
      expect(paint.inkContrast).toBeGreaterThanOrEqual(4.5);
      expect(paint.surfaceContrast).toBeLessThan(1.1);
    }
  }
});

test("multiple shared places count consecutively without chaining errors or merging distinct skill scores", async ({ page }) => {
  const scores = (variable, metric, models) => models.flatMap(([model, a, b = a]) =>
    [a, b].map((score, lead) => ["YKM", variable, metric, model, lead, 7, score]));
  await useFixture(page, [
    ...scores(TEMP, "RMSE", [
      ["NOAA GEFS", 0.3001], ["NOAA GFS", 0.3001], ["NOAA HRRR", 0.3],
      ["NOAA RRFS, virtual", 0.303], ["NOAA REFS, virtual", 0.304], ["ECMWF IFS ENS", 0.309],
      ["ECMWF AIFS Single", 0.35],
    ]),
    ...scores(TEMP, "Bias", [
      // The exact one-percent boundary rounds slightly below 1.01 in a floating-point ratio.
      ["NOAA GFS", -0.2, 0.2], ["NOAA HRRR", 0.07], ["ECMWF IFS ENS", 0.0707],
    ]),
    ...scores(TEMP, "CRPS", [
      ["NOAA GEFS", 0], ["NOAA RRFS ENS, virtual", 0], ["ECMWF IFS ENS", 1e-18],
      ["ECMWF AIFS ENS", 2e-18],
    ]),
    ...scores(PRECIP, "FrequencyBias", [
      ["NOAA GFS", 0.8, 1.2], ["NOAA HRRR", 1.099, 1.099], ["ECMWF IFS ENS", 1.1, 1.1],
    ]),
    ...scores(PRECIP, "HSS", [
      ["NOAA GFS", 2e-18], ["NOAA HRRR", 2e-18], ["ECMWF IFS ENS", 1e-18],
    ]),
    ...scores(PRECIP, "ETS", [
      ["NOAA GFS", -1e-18], ["NOAA HRRR", 0], ["ECMWF IFS ENS", 1e-18],
    ]),
    ...scores(PRECIP, "FSS", [
      ["NOAA GFS", 0], ["NOAA HRRR", 0], ["ECMWF IFS ENS", 1e-18],
    ]),
  ]);
  await gotoScorecard(page, COUNTRY);
  await page.getByRole("combobox", { name: "Lookback", exact: true }).selectOption("7");
  const rmse = comparison(page, "Temperature", "RMSE");
  const reference = /IFS ENS.*reference/i;
  const expectPlaces = async (table, entries) => {
    await expectScores(table);
    for (const [model, place] of entries) await expect(placeCell(table, model, "0-1")).toHaveText(String(place));
  };
  await expectPlaces(rmse, [["GFS", 1], ["GEFS", 1], ["HRRR", 1], ["RRFS", 2], ["REFS", 2], [reference, 3], ["AIFS", 4]]);
  expect((await forecastOrder(rmse)).slice(0, 6)).toEqual(["HRRR", "GFS", "GEFS", "RRFS", "REFS", "IFS ENS"]);
  const bias = comparison(page, "Temperature", "Bias");
  await expectPlaces(bias, [["HRRR", 1], [reference, 2], ["GFS", 3]]);
  await expectPlaces(comparison(page, "Temperature", "CRPS"), [["GEFS", 1], ["RRFS ENS", 1], [reference, 2], ["AIFS ENS", 3]]);
  await expectPlaces(comparison(page, "Precipitation", "Frequency Bias"), [["HRRR", 1], [reference, 2], ["GFS", 3]]);
  await expectPlaces(comparison(page, "Precipitation", "HSS"), [["GFS", 1], ["HRRR", 1], [reference, 2]]);
  await expectPlaces(comparison(page, "Precipitation", "ETS"), [[reference, 1], ["HRRR", 2], ["GFS", 3]]);
  await expectPlaces(comparison(page, "Precipitation", "FSS"), [[reference, 1], ["GFS", 2], ["HRRR", 2]]);
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme });
    for (const model of ["GFS", "GEFS", "HRRR", "RRFS", "REFS", reference]) {
      const mark = placeCell(rmse, model, "0-1").getByText(/^[123]$/);
      const paint = await scorePaint(mark);
      expect(paint.surfaceContrast, colorScheme + ", " + model).toBeGreaterThan(3);
      expect(paint.inkContrast).toBeGreaterThanOrEqual(4.5);
    }
    const [first, second, third] = await Promise.all(["HRRR", "RRFS", reference].map(async (model) =>
      (await scorePaint(placeCell(rmse, model, "0-1").getByText(/^[123]$/))).surfaceContrast));
    expect(first).toBeGreaterThan(second);
    expect(second).toBeGreaterThan(third);
    expect((await scorePaint(placeCell(rmse, "AIFS", "0-1"))).surfaceContrast).toBe(1);
  }
});

test("range and keyboard day orders survive pending station lookbacks without reloading scores or observations", async ({ page }) => {
  await useFixture(page, [
    ...[3, 4, 5].map((lead) => ["YKM", TEMP, "RMSE", "NOAA GFS", lead, 90, 0.9]),
    ...[2, 3, 4, 5].map((lead) => ["YKM", PRECIP, "ETS", "NOAA GFS", lead, 180, 0.9]),
    ["YKM", TEMP, "RMSE", "NOAA GFS", 2, 90, 1.901],
    ["YKM", TEMP, "RMSE", "ECMWF IFS ENS", 2, 90, 1.9],
    ["YKM", TEMP, "RMSE", "NOAA HRRR", 2, 90, 0],
    ["YKM", TEMP, "RMSE", "NOAA HRRR", 3, 90, 0.9],
    ["YKM", TEMP, "RMSE", "NOAA HRRR", 4, 90, 0],
    ["YKM", TEMP, "RMSE", "ECMWF IFS ENS", 4, 90, 0],
  ]);
  const path = `${YAKIMA}?other=keep&order=invented#precipitation`;
  await gotoScorecard(page, path);
  const temp = comparison(page, "Temperature", "RMSE");
  const precip = comparison(page, "Precipitation", "ETS");
  await expectScores(temp);
  await expectScores(precip);
  const observations = page.locator("#temperature_2m-obs svg");
  await expect(observations).toBeVisible({ timeout: 90_000 });
  const plot = await observations.elementHandle();
  const temperature = page.getByRole("combobox", { name: "Temperature lookback" });
  await expect(rangeOrder(precip, "0–1")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("group", { name: "Order rows by" })).toHaveCount(0);
  await page.evaluate(() => { window.fixture.hold = true; });
  await temperature.selectOption("90");
  await expect.poll(() => page.evaluate(() => Object.keys(window.fixture.holds).sort()))
    .toEqual(["observation", "score"]);
  const before = await page.evaluate(() => window.fixture.calls);
  const middle = rangeOrder(precip, "2–5");
  await rangeOrder(precip, "0–1").focus();
  await page.keyboard.press("Tab");
  await expect(middle).toBeFocused();
  await expect(middle).toHaveCSS("outline-style", "solid");
  await page.keyboard.press("Space");
  await expect(middle).toBeFocused();
  await expect(middle).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(/\?other=keep&order=2-5#precipitation$/);
  await expect(placeCell(precip, "GFS", "2-5")).toHaveText("1");
  expect((await forecastOrder(precip))[0]).toBe("GFS");
  await expect(precip.getByRole("columnheader", { name: "Place for Days 2–5", exact: true }))
    .toHaveAttribute("aria-sort", "ascending");
  expect(await page.evaluate(() => window.fixture.calls)).toEqual(before);
  expect(await plot.evaluate((element) => element.isConnected)).toBe(false);
  const dayTwo = precip.getByRole("button", { name: "Order by Day 2" });
  await precip.getByRole("button", { name: "Order by Day 1" }).focus();
  await page.keyboard.press("Tab");
  await expect(dayTwo).toBeFocused();
  await expect(dayTwo).toHaveCSS("outline-style", "solid");
  await page.keyboard.press("Enter");
  await expect(dayTwo).toBeFocused();
  await expect(page).toHaveURL(/\?other=keep&order=day-2#precipitation$/);
  await expect(middle).toHaveAttribute("aria-pressed", "false");
  expect((await forecastOrder(precip)).slice(0, 3)).toEqual(["IFS ENS", "GFS", "GEFS"]);
  await expect(precip.getByRole("columnheader", { name: "Day 2", exact: true })).toHaveAttribute("aria-sort", "descending");
  await expect(placeCell(precip, "GFS", "2-5")).toHaveText("1");
  await page.evaluate(() => Object.values(window.fixture.holds).forEach((release) => release()));
  await expectScores(temp);
  await expect(temp.getByRole("columnheader", { name: "Day 2", exact: true })).toHaveAttribute("aria-sort", "ascending");
  await expect(comparison(page, "Precipitation", "Bias").getByRole("columnheader", { name: "Day 2", exact: true }))
    .toHaveAttribute("aria-sort", "other");
  expect((await forecastOrder(comparison(page, "Precipitation", "Bias")))[0]).toBe("GFS");
  expect((await forecastOrder(temp)).slice(0, 2)).toEqual(["IFS ENS", "GFS"]);
  await expect(dayCell(temp, /IFS ENS.*reference/i, 2)).toHaveAccessibleName(/^1\.90 °C.*IFS ENS reference/);
  const beyondHorizonTie = dayCell(temp, "HRRR", 4);
  await expect(beyondHorizonTie.locator(":scope > :first-child")).toHaveText("×");
  await expect(beyondHorizonTie).toHaveAccessibleName(/IFS ENS is perfect.*Perfect score/);
  await expect(placeCell(temp, "GFS", "2-5")).toHaveText("1");
  await expect(dayTwo).toBeFocused();
  await expect(observations).toBeVisible();
  const currentPlot = await observations.elementHandle();
  await dayTwo.press("Space");
  await expect(dayTwo).toBeFocused();
  await expect(page).toHaveURL(/order=day-2#precipitation$/);
  await rangeOrder(precip, "6–9").click();
  await expect(page).toHaveURL(/\?other=keep&order=6-9#precipitation$/);
  await expect(dayTwo).toHaveAttribute("aria-pressed", "false");
  await expect(temp.locator("[aria-sort]")).toHaveCount(1);
  expect(await currentPlot.evaluate((element) => element.isConnected)).toBe(true);
  expect(await page.evaluate(() => window.fixture.calls)).toEqual(before);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(rangeOrder(temp, "6–9")).toHaveAttribute("aria-pressed", "true");
  await expect(temp.getByRole("columnheader", { name: "Place for Days 6–9", exact: true }))
    .toHaveAttribute("aria-sort", "ascending");
});

test("primary heading targets stay put when switching between a range and a day", async ({ page }) => {
  await useFixture(page);
  await gotoScorecard(page, COUNTRY);
  await page.addStyleTag({ content: "html { overflow-anchor: none; }" });
  await expect(page.getByRole("group", { name: "Map of states with scorecards" })
    .getByRole("link", { name: "Washington", exact: true })).toBeVisible();
  const rmse = comparison(page, "Temperature", "RMSE");
  await expectScores(rmse);
  await page.evaluate(() => document.fonts.ready);
  const day = rmse.getByRole("button", { name: "Order by Day 2" });
  const range = rangeOrder(rmse, "2–5");
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 1000 });
    const positions = async () => Promise.all([day.boundingBox(), range.boundingBox()]);
    const changes = [];
    for (const [button, order] of [[day, "day-2"], [range, "2-5"]]) {
      const before = await positions();
      await button.click();
      await expect(button).toBeFocused();
      await expect(button).toHaveAttribute("aria-pressed", "true");
      await expect(page).toHaveURL(new RegExp(`order=${order}$`));
      expect(await page.evaluate(() => scrollY)).toBe(0);
      changes.push((await positions()).map(({ y }, index) => y - before[index].y));
    }
    expect.soft(changes, `Day and range heading offsets at ${width}px`).toEqual([[0, 0], [0, 0]]);
  }
});

test("Tab and Shift+Tab follow the visible sort headings from left to right", async ({ page }) => {
  await useFixture(page);
  await gotoScorecard(page, COUNTRY);
  const rmse = comparison(page, "Temperature", "RMSE");
  const ets = comparison(page, "Precipitation", "ETS");
  const calibrated = comparison(page, "Temperature", "RMSE", "calibrated");
  const bias = comparison(page, "Temperature", "Bias");
  await expectScores(calibrated);
  await expectScores(bias);
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    const days = width === 360 ? [0, 1, 2, 5, 6, 9] : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    const labels = ["Days 0–1", "Days 2–5", "Days 6–9", ...days.map((day) => `Day ${day}`)];
    const sortButton = (table, label) => table.getByRole("button", { name: `Order by ${label}`, exact: true });
    const selected = width === 360 ? "Day 9" : "Day 7";
    for (const [before, tables] of [
      ["Methods", [rmse, ets]],
      ["rolling temperature correction", [calibrated, bias]],
    ]) {
      const start = page.getByRole("link", { name: before, exact: true });
      const stops = tables.flatMap((table) => labels.map((label) => sortButton(table, label)));
      const activate = sortButton(calibrated, selected);
      await start.focus();
      for (const stop of stops) {
        await page.keyboard.press("Tab");
        await expect(stop).toBeFocused({ timeout: 1000 });
        if (await stop.and(activate).count()) {
          await page.keyboard.press("Space");
          await expect(stop).toBeFocused();
          await expect(stop).toHaveAttribute("aria-pressed", "true");
        }
      }
      for (const stop of [start, ...stops.slice(0, -1)].reverse()) {
        await page.keyboard.press("Shift+Tab");
        await expect(stop).toBeFocused({ timeout: 1000 });
      }
    }
    await expect(sortButton(rmse, selected)).toHaveAttribute("aria-pressed", "true");
  }
});

test("the active day has its own visual cue and a hidden day keeps its order visible on phones", async ({ page }) => {
  await useFixture(page);
  await page.setViewportSize({ width: 360, height: 800 });
  await gotoScorecard(page, `${COUNTRY}?order=day-7`);
  const rmse = comparison(page, "Temperature", "RMSE");
  const compact = comparison(page, "Precipitation", "Bias");
  await expectScores(rmse);
  expect((await forecastOrder(rmse)).slice(0, 3)).toEqual(["GEFS", "GFS", "IFS ENS"]);
  const status = page.getByRole("status").filter({ hasText: /^Ordered by Day / });
  await expect(status).toHaveText("Ordered by Day 7");
  for (const table of [rmse, compact]) {
    await expect(table.getByText("Ordered by Day 7", { exact: true })).toBeVisible();
    await expect(table.getByRole("button", { name: "Order by Day 7" })).toBeHidden();
    await expect(table).toHaveAccessibleDescription(/^Ordered by Day 7 .* Perfect · /);
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  const active = rmse.getByRole("button", { name: "Order by Day 7" });
  await expect(active).toHaveAttribute("aria-pressed", "true");
  await expect(active).toHaveCSS("text-decoration-line", "underline");
  await expect(rmse.getByText("Ordered by Day 7", { exact: true })).toBeHidden();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(active).toHaveAttribute("aria-pressed", "true");
  await page.setViewportSize({ width: 360, height: 800 });
  await expect(rmse.getByText("Ordered by Day 7", { exact: true })).toBeVisible();
  const dayNine = rmse.getByRole("button", { name: "Order by Day 9" });
  await dayNine.focus();
  await dayNine.press("Enter");
  await expect(page).toHaveURL(/order=day-9$/);
  await expect(rmse.getByText("Ordered by Day 7", { exact: true })).toBeHidden();
  await expect(rmse).toHaveAccessibleDescription(/^Ordered by Day 9 .* Perfect · /);
  const ets = comparison(page, "Precipitation", "ETS");
  expect((await forecastOrder(ets))[0]).toBe("GFS");
  await expect(status).toHaveText("Ordered by Day 9");
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme });
    await expect(dayNine).toBeFocused();
    await expect(dayNine).toHaveCSS("outline-style", "solid");
    for (const table of [rmse, ets, compact]) {
      const selected = table.getByRole("button", { name: "Order by Day 9" });
      const idle = table.getByRole("button", { name: "Order by Day 2" });
      await expect(selected).toHaveCSS("text-decoration-line", "underline");
      expect((await scorePaint(selected)).inkContrast).toBeGreaterThanOrEqual(4.5);
      expect((await scorePaint(idle)).inkContrast).toBeGreaterThanOrEqual(4.5);
      const idleColor = await idle.evaluate((button) => getComputedStyle(button).backgroundColor);
      await expect(selected).not.toHaveCSS("background-color", idleColor, { timeout: 1_000 });
    }
  }
  await rangeOrder(compact, "6–9").click();
  for (const table of [rmse, ets, compact]) {
    const selected = rangeOrder(table, "6–9");
    await expect(selected).toHaveAttribute("aria-pressed", "true");
    await expect(selected).toHaveCSS("text-decoration-line", "underline");
    const idle = table.getByRole("button", { name: "Order by Day 2" });
    const idleColor = await idle.evaluate((button) => getComputedStyle(button).backgroundColor);
    await expect(table.getByRole("button", { name: "Order by Day 9" })).toHaveCSS("background-color", idleColor);
    await expect(table.getByText("Ordered by Day 7", { exact: true })).toBeHidden();
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await ets.getByRole("button", { name: "Order by Day 4" }).click();
  expect((await forecastOrder(ets)).slice(0, 3)).toEqual(["GFS", "IFS ENS", "GEFS"]);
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
  const modelKey = page.getByRole("table", { name: "Models", exact: true });
  const catalogIds = await modelKey.getByRole("link").allTextContents();
  const expectedIds = new Map(forecastModels.map(([, name, , id]) => [name, id]));
  const publishedModels = [...new Set(inventory.map(({ model }) => model))];
  expect(publishedModels.filter((model) => !catalogIds.includes(expectedIds.get(model))),
    "published models without a catalog link").toEqual([]);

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

test("Washington station means, coverage and places across the forecast agree with independent calculations", async ({ page }) => {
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
    if (rate) await expect(table).toHaveAccessibleDescription(/Perfect · 0 mm\/h$/);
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
    const sites = modelRow(table, ref).getByRole("cell").last();
    await expect.soft(sites, `${metric} fewest contributing stations`).toHaveText(String(Math.min(...counts)), { timeout: 2_000 });
    await expect.soft(sites, `${metric} contributing stations by lead day`)
      .toHaveAttribute("title", counts.map((count, day) => `Day ${day}: ${count}`).join(", "), { timeout: 2_000 });
  }

  const stateStations = [...stations].map((station) => `'${station.replaceAll("'", "''")}'`).join(",");
  const means = await publishedRows(page, module, `
    SELECT model, lead_time, avg(value) AS score
    FROM ${STATS}
    WHERE isfinite(value) AND "window" IN (${180 * DAY}, ${180 * DAY / 1000})
      AND variable = '${TEMP}' AND metric = 'RMSE' AND lead_time BETWEEN 0 AND ${9 * DAY}
      AND station_id IN (${stateStations})
    GROUP BY model, lead_time
  `);
  const scores = new Map();
  for (const { model, lead_time, score } of means) {
    if (!scores.has(model)) scores.set(model, []);
    scores.get(model)[lead_time / DAY] = score;
  }
  const table = comparison(page, "Temperature", "RMSE");
  // Washington lies in the domain of all known models. Derive places from
  // the published scores and independently recorded model horizons.
  const models = forecastModels.map(([short, name, hours]) => ({ short, name, hours }));
  expect((await forecastOrder(table)).sort()).toEqual(models.map(({ short }) => short).sort());
  for (const [start, end] of [[0, 1], [2, 5], [6, 9]]) {
    const leads = Array.from({ length: end - start + 1 }, (_, index) => start + index);
    const complete = models.flatMap(({ short, name, hours }) => {
      const days = scores.get(name);
      if (hours < 24 * (end + 1) || !leads.every((day) => Number.isFinite(days?.[day]))) return [];
      return [[short, leads.reduce((sum, day) => sum + Math.abs(days[day]), 0) / leads.length]];
    });
    complete.sort((a, b) => a[1] - b[1]);
    const places = new Map();
    let leader;
    let place = 0;
    for (const [model, mean] of complete) {
      if (leader === undefined || mean > leader && mean >= leader * 1.01) {
        leader = mean;
        place += 1;
      }
      places.set(model, place);
    }
    for (const { short } of models) {
      const rowHeader = short === "IFS ENS" ? /IFS ENS.*reference/i : short;
      const cell = placeCell(table, rowHeader, `${start}-${end}`);
      if (places.has(short)) await expect(cell).toHaveText(String(places.get(short)));
      else await expect(cell).toHaveAccessibleName("No place");
    }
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
  await expect(temp.getByRole("columnheader", { name: /^Sites\b/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});

// Substitute stable synthetic rows inside the real DuckDB connection. The
// timetable's filtering, aggregation and duration conversion still run in SQL.
const DUCKDB = "https://cdn.jsdelivr.net/npm/@duckdb/duckdb-wasm@1.28.0/+esm";
const FIXTURE_DATE = "2026-12-17T16:00:00Z";

function fixtureConnection(connection, stored, stats, date, microsecondsPerDay, descendingLeads) {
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
      const initialHold = fixture.holdDays !== null && days === fixture.holdDays;
      if (initialHold || fixture.hold && days === 90) {
        const key = initialHold && observation && sql.includes("p01m AS value") ? "precipitation" : kind;
        await new Promise((resolve) => { fixture.holds[key] = resolve; });
      }
      if (fixture.fail && days === 30 && !observation) throw new Error("Fixture statistics unavailable");
      const observations = `SELECT * FROM (VALUES
        (TIMESTAMP '${since}', 'YKM', ${days}),
        (TIMESTAMP '${since}' + INTERVAL '1 day', 'YKM', ${days + 3})
      ) AS observation(t, station, value)
      ${days === 14 && sql.includes("p01m AS value") ? "WHERE false" : ""}`;
      // Give the Sites test a deterministic score order without changing inventory queries.
      const order = descendingLeads && duration ? " ORDER BY lead DESC" : "";
      const result = await connection.query(observation ? observations : sql.replaceAll(stats, stored) + order);
      fixture.completed.push({ kind, days });
      return result;
    },
  };
}

async function useFixture(page, extraRows = [], { descendingLeads = false, holdDays = null } = {}) {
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
    ["AAA", TEMP, "RMSE", "NOAA GEFS", 0, 180, 4.02],
    ["YKM", TEMP, "RMSE", "NOAA GEFS", 3, 180, 0.2],
    ["YKM", TEMP, "RMSE", "NOAA GFS", 1, 180, 0],
    ["YKM", TEMP, "RMSE", "NOAA GFS", 2, 180, 0],
    ["YKM", TEMP, "RMSE", "NOAA GFS", 3, 180, 0.1],
    ["YKM", TEMP, "RMSE", "NOAA GFS", 4, 180, 1],
    ["YKM", TEMP, "RMSE", "NOAA GFS", 5, 180, 2],
    ["YKM", TEMP, "RMSE", "ECMWF IFS ENS", 7, 180, 2],
    ["YKM", TEMP, "RMSE", "NOAA GFS", 7, 180, 1.99],
    ["YKM", TEMP, "RMSE", "NOAA GEFS", 7, 180, 1.1],
    ["AAA", TEMP, "RMSE", "NOAA GEFS", 7, 180, 1.1],
    ["YKM", TEMP, "RMSE", "NOAA GFS", 9, 180, 0],
    ["YKM", TEMP, "RMSE", "NOAA GEFS", 9, 180, 1.3],
    ["AAA", TEMP, "RMSE", "NOAA GEFS", 9, 180, 1.3],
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
    ["YKM", TEMP, "RMSE_bc", "NOAA GFS", 9, 180, 1e-16],
    ["YKM", TEMP, "RMSE_bc", "ECMWF IFS ENS", 9, 180, 2e-16],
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
    ["YKM", PRECIP, "ETS", "ECMWF IFS ENS", 2, 180, 0.8],
    ["YKM", PRECIP, "ETS", "NOAA GFS", 2, 180, 0.6],
    ["YKM", PRECIP, "ETS", "NOAA GEFS", 2, 180, 0.5999],
    ["YKM", PRECIP, "ETS", "ECMWF IFS ENS", 4, 180, 0.6],
    ["YKM", PRECIP, "ETS", "NOAA GFS", 4, 180, 0.66],
    ["YKM", PRECIP, "ETS", "NOAA GEFS", 4, 180, 0.54],
    ["YKM", PRECIP, "ETS", "ECMWF IFS ENS", 9, 180, -0.000445],
    ["YKM", PRECIP, "ETS", "NOAA GFS", 9, 180, -0.000445],
    ["YKM", PRECIP, "FSS", "NOAA HRRR", 0, 180, -3e-17],
    ["YKM", PRECIP, "FSS", "ECMWF IFS ENS", 0, 180, 0],
    ["YKM", PRECIP, "FSS", "NOAA HRRR", 1, 180, 0.475],
    ["YKM", PRECIP, "FSS", "ECMWF IFS ENS", 1, 180, 0.4],
    ["YKM", PRECIP, "HSS", "NOAA GFS", 0, 180, 0.5],
    ["YKM", PRECIP, "HSS", "ECMWF IFS ENS", 0, 180, 0.6],
    ["YKM", PRECIP, "HSS", "ECMWF IFS ENS", 5, 180, 0.5],
    ["YKM", PRECIP, "HSS", "NOAA GFS", 5, 180, 1],
    ["YKM", PRECIP, "HSS", "NOAA GEFS", 5, 180, 1 - Number.EPSILON / 2],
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
    ["YKM", PRECIP, "Bias", "NOAA GFS", 9, 180, -9.9999e-11],
    ["YKM", PRECIP, "Bias", "NOAA GEFS", 9, 180, 1.00001e-10],
    ["YKM", PRECIP, "FrequencyBias", "NOAA GFS", 0, 180, 567],
    ["YKM", PRECIP, "FrequencyBias", "NOAA GEFS", 0, 180, 1.104],
    ["YKM", PRECIP, "FrequencyBias", "ECMWF IFS ENS", 0, 180, 0.899],
    ["YKM", PRECIP, "FrequencyBias", "NOAA GFS", 1, 180, 1.014],
    ["YKM", PRECIP, "FrequencyBias", "NOAA GEFS", 1, 180, 1.004],
    ["YKM", PRECIP, "FrequencyBias", "ECMWF IFS ENS", 1, 180, 0.996],
    ["YKM", PRECIP, "FrequencyBias", "NOAA GFS", 2, 180, 1.1],
    ["YKM", PRECIP, "FrequencyBias", "ECMWF IFS ENS", 2, 180, 0.9],
    ["YKM", PRECIP, "FrequencyBias", "ECMWF IFS ENS", 3, 180, 567],
    ["YKM", PRECIP, "FrequencyBias", "NOAA GFS", 4, 180, 0.57],
    ["YKM", PRECIP, "FrequencyBias", "NOAA GEFS", 4, 180, 0.5700000000000001],
    ["YKM", PRECIP, "FrequencyBias", "ECMWF IFS ENS", 4, 180, 1.43],
    ["YKM", PRECIP, "FrequencyBias", "NOAA GFS", 5, 180, 1.999],
    ["YKM", PRECIP, "FrequencyBias", "NOAA GEFS", 5, 180, 1.9990000000000003],
    ["YKM", PRECIP, "FrequencyBias", "ECMWF IFS ENS", 5, 180, 0.001000000000000001],
    ["YKM", PRECIP, "FrequencyBias", "NOAA GFS", 6, 180, 1 + Number.EPSILON],
    ["YKM", PRECIP, "FrequencyBias", "NOAA GEFS", 6, 180, 1],
    ["YKM", PRECIP, "FrequencyBias", "ECMWF IFS ENS", 6, 180, 1],
    ["YKM", PRECIP, "FrequencyBias", "NOAA GEFS", 9, 180, 0.57],
    ["YKM", PRECIP, "FrequencyBias", "ECMWF IFS ENS", 9, 180, 1.43],
    ["YKM", PRECIP, "ETS", "NOAA GFS", 0, 30, 0.25],
    ["YKM", TEMP, "RMSE", "NOAA GFS", 0, 90, 9],
    ["YKM", TEMP, "RMSE", "ECMWF IFS ENS", 0, 90, 0],
    ["YKM", TEMP, "RMSE", "NOAA GFS", 1, 90, 1],
    ["YKM", TEMP, "RMSE", "ECMWF IFS ENS", 1, 90, 2],
    ["YKM", TEMP, "RMSE", "NOAA GFS", 0, 14, 1.4],
    ["YKM", TEMP, "RMSE", "NOAA GFS", 0, 30, 3],
    ...extraRows,
  ];
  const values = rows.map(([station, variable, metric, model, lead, days, value]) => {
    // Exercise the prior microsecond encoding for the 14-day lookback.
    const duration = days * (days === 14 ? DAY / 1000 : DAY);
    return `('${station}', '${variable}', '${metric}', '${model}', ${lead * DAY}, ${duration}, ${value === null ? "NULL" : `'${value}'`})`;
  });
  const stored = `(SELECT station_id, variable, metric, model, lead_time, "window", CAST(score AS DOUBLE) AS value
    FROM (VALUES ${values.join(",")}) AS fixture(station_id, variable, metric, model, lead_time, "window", score))`;
  await page.clock.setFixedTime(new Date(FIXTURE_DATE));
  await page.addInitScript((holdDays) => {
    window.fixture = { calls: [], holds: {}, completed: [], errors: [], hold: false, holdDays, fail: false };
    window.Sentry = { captureException: (error) => window.fixture.errors.push(error.message) };
  }, holdDays);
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
            ${JSON.stringify(FIXTURE_DATE)}, ${DAY / 1000}, ${descendingLeads}
          );
        }
      }
    `,
  }));
}

test("phone Sites includes hidden scored days and omits coverage gaps from its detail", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await useFixture(page, [], { descendingLeads: true });
  await gotoScorecard(page, COUNTRY);
  const rmse = comparison(page, "Temperature", "RMSE");
  await expectScores(rmse);
  await expect(dayCell(rmse, "GEFS", 3)).toBeHidden();
  await expect(dayCell(rmse, "GEFS", 1)).toHaveAccessibleName("Score unavailable");
  await expect(dayCell(rmse, "GEFS", 9)).toBeVisible();
  await expect(dayCell(rmse, "GEFS", 9)).toHaveAccessibleName(/2 stations$/);
  const sites = (model) => modelRow(rmse, model).getByRole("cell").last();
  const detail = expect.configure({ soft: true, timeout: 2_000 });
  await detail(rmse.getByRole("columnheader", { name: /^Sites\b.*fewest stations on any scored day/i })).toBeVisible();
  await detail(sites("GEFS")).toHaveText("1");
  await detail(sites("GEFS")).toHaveAttribute("title", "Day 0: 2, Day 3: 1, Day 7: 2, Day 9: 2");
  await detail(sites("HRRR")).toHaveText("1");
  await detail(sites("HRRR")).toHaveAttribute("title", "Day 0: 1, Day 1: 1");
  await detail(sites("AIFS")).toHaveText("—");
  await detail(sites("AIFS")).not.toHaveAttribute("title", /.+/);
  await rangeOrder(rmse, "6–9").click();
  await rmse.getByRole("button", { name: "Order by Day 9" }).click();
  expect((await forecastOrder(rmse)).slice(0, 3)).toEqual(["GFS", "IFS ENS", "GEFS"]);
  await expect(sites("GEFS")).toHaveText("1");
  await expect(sites("GEFS")).toHaveAttribute("title", "Day 0: 2, Day 3: 1, Day 7: 2, Day 9: 2");
  await page.getByRole("combobox", { name: "Lookback", exact: true }).selectOption("90");
  await expect(sites("GFS")).toHaveAttribute("title", "Day 0: 1, Day 1: 1");
  await expect(sites("GEFS")).toHaveText("—");
});

test("eligible forecasts count finite stations and CRPS excludes models without published members", async ({ page }) => {
  await useFixture(page);
  await gotoScorecard(page, COUNTRY);
  const rmse = comparison(page, "Temperature", "RMSE");
  const reference = /IFS ENS.*reference/i;
  await expectScores(rmse);
  await expect(dayCell(rmse, "GFS", 0)).toHaveAccessibleName(/2 stations$/);
  await expect(dayCell(rmse, "Fixture Forecast", 9)).toHaveAccessibleName(/^15\.00 °C.*1400% worse.*1 station/);
  await expect(page.locator("#model-key")).toContainText("Fixture Forecast");
  await expect(rmse.getByRole("rowheader", { name: "HRDPS", exact: true })).toHaveCount(0);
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
  await expect(dayCell(mae, reference, 9)).toHaveAccessibleName(/^0\.000 mm\/h.*Perfect score/i);
  await mae.getByRole("button", { name: "Order by Day 9" }).click();
  expect((await forecastOrder(mae)).slice(0, 3)).toEqual(["IFS ENS", "GFS", "GEFS"]);
  await lookback.selectOption("180");
  await expect(dayCell(mae, "GFS", 1)).toHaveAccessibleName(/^<0\.001 .*0\.001044 mm\/h better/i);
  await expect(dayCell(mae, "GEFS", 1)).toHaveAccessibleName(/^<0\.001 .*0\.00072 mm\/h better/);
  await mae.getByRole("button", { name: "Order by Day 1" }).click();
  expect((await forecastOrder(mae)).slice(0, 3)).toEqual(["GFS", "GEFS", "IFS ENS"]);
});

test("rate conversion and distance from a target preserve the signed scores and directions", async ({ page }) => {
  await useFixture(page);
  await gotoScorecard(page, COUNTRY);
  const reference = /IFS ENS.*reference/i;
  const ets = comparison(page, "Precipitation", "ETS");
  await expectScores(ets);
  await expect(dayCell(ets, reference, 0)).toHaveAccessibleName(/^−0\.010.*IFS ENS reference/);
  await expect(dayCell(ets, "GFS", 9)).toHaveAccessibleName(/^0\.000.*equal to IFS ENS/i);

  const frequency = comparison(page, "Precipitation", "Frequency Bias");
  await expect(frequency).toHaveAccessibleDescription(/Perfect · 1$/);
  await expect(dayCell(frequency, "GFS", 0)).toHaveAccessibleName(/^567\.00.*565\.9 score points worse.*beyond the scale/);
  await expect(dayCell(frequency, "GEFS", 0)).toHaveAccessibleName(/^1\.10.*0\.003 score points worse/);
  await expect(dayCell(frequency, reference, 0)).toHaveAccessibleName(/^0\.90.*IFS ENS reference/);
  await expect(dayCell(frequency, "GEFS", 1)).toHaveAccessibleName(/^1\.00.*equal to IFS ENS/i);
  await expect(dayCell(frequency, reference, 1)).toHaveAccessibleName(/^1\.00.*0\.004 score points from perfect/);
  await expect(dayCell(frequency, reference, 3).locator(":scope > :first-child")).toHaveText("567.00");

  const bias = comparison(page, "Precipitation", "Bias");
  await expect(bias).toHaveAccessibleDescription(/Perfect · 0 mm\/h$/);
  await expect(dayCell(bias, "GFS", 0)).toHaveAccessibleName(/^−<0\.0001 mm\/h.*worse/);
  await expect(dayCell(bias, "GEFS", 0)).toHaveAccessibleName(/^\+<0\.0001 mm\/h.*worse/);
  await expect(dayCell(bias, reference, 0)).toHaveAccessibleName(/^0\.0000.*Perfect score/i);
  await expect(dayCell(bias, "GFS", 1)).toHaveAccessibleName(/^−0\.0072.*0\.003564 mm\/h better/);
  await expect(dayCell(bias, "GEFS", 1)).toHaveAccessibleName(/^0\.0036.*0\.0072 mm\/h better/i);
  await expect(dayCell(bias, reference, 3).locator(":scope > :first-child")).toHaveText("−<0.0001");
  await expect(dayCell(bias, reference, 9).locator(":scope > :first-child")).toHaveText("+<0.0001");
  const tiny = dayCell(bias, "GEFS", 0);
  await expect(tiny).toHaveAccessibleName(/mm\/h worse than IFS ENS/i);
  const amount = await tiny.getByText(/worse than IFS ENS/i).textContent();
  const decimal = amount.match(/\b(\d+\.\d+) mm\/h worse/i);
  expect(decimal, amount).not.toBeNull();
  expect(Number(decimal[1]) / 3.6e-7).toBeCloseTo(1, 3);
});

test("an unavailable bar still exposes the score, distance and any comparable gap", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await useFixture(page);
  await gotoScorecard(page, COUNTRY);
  const reference = /IFS ENS.*reference/i;
  const raw = comparison(page, "Temperature", "RMSE");
  const calibrated = comparison(page, "Temperature", "RMSE", "calibrated");
  const bias = comparison(page, "Precipitation", "Bias");
  const expectSymbol = async (cell, symbol, name) => {
    await expect(cell.locator(":scope > :first-child")).toHaveText(symbol);
    await expect(cell).toHaveAccessibleName(name);
  };

  await expectScores(raw);
  await expectSymbol(dayCell(bias, "GFS", 0), "×",
    /−<0\.0001 mm\/h.*0\.00000036 mm\/h worse.*IFS ENS is perfect.*0\.00000036 mm\/h from perfect/i);
  await expectSymbol(dayCell(raw, "GFS", 4), "×", /^1\.00 °C from perfect\. IFS ENS score unavailable/);
  await expectSymbol(dayCell(raw, "GFS", 3), "×", /0\.10 °C from perfect.*IFS ENS is perfect.*1 station/);
  await expectSymbol(dayCell(raw, "GEFS", 1), "·", "Score unavailable");
  await expectSymbol(dayCell(raw, "HRRR", 2), "—", "Beyond full-day forecast horizon");
  await expect(dayCell(raw, "GFS", 2)).toHaveAccessibleName(/100% better.*Perfect score/);

  const ets = comparison(page, "Precipitation", "ETS");
  await expect(ets).toHaveAccessibleDescription(/Perfect · 1$/);
  await expect(dayCell(ets, "GFS", 0)).toHaveAccessibleName(/−0\.300.*0\.29 score points worse.*1\.3 score points from perfect/i);

  await expect(dayCell(bias, "GFS", 1)).toHaveAccessibleName(/^−0\.0072 mm\/h.*0\.007236 mm\/h from perfect/i);

  const frequency = comparison(page, "Precipitation", "Frequency Bias");
  await expect(dayCell(frequency, "GFS", 0)).toHaveAccessibleName(/^567\.00.*566 score points from perfect/i);

  for (const [variable, metric, series] of METRICS) {
    const table = comparison(page, variable, metric, series);
    await expect(table.locator("[data-reference] .score-gap")).toHaveCount(0);
  }
  await page.getByRole("combobox", { name: "Lookback", exact: true }).selectOption("90");
  await expectSymbol(dayCell(raw, "GFS", 0), "×", /^9\.00 °C from perfect\. IFS ENS is perfect/);
  await expect(calibrated).toHaveCount(0);
  const hss = comparison(page, "Precipitation", "HSS");
  const perfectTie = dayCell(hss, "GFS", 0);
  await expect(perfectTie).toHaveAccessibleName(/^1\.000.*Equal to IFS ENS.*IFS ENS is perfect.*Perfect score/);
  const ring = await measureBar(perfectTie);
  expect(ring.round && ring.barVisible).toBe(true);
  expect(ring.centerVisible || ring.perfectVisible).toBe(false);
  await expectSymbol(dayCell(hss, reference, 0), "1.000", /^1\.000.*IFS ENS reference.*Perfect score/);
});

test("unavailable symbols align with the bar and reference labels stay legible at layout breakpoints", async ({ page }) => {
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

  for (const width of [556, 600, 355, 359, 360, 515, 516, 546, 555, 680, 681, 755, 756, 773, 774, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    for (const [table, title] of [[bias, "Bias"], [ets, "ETS"], [frequency, "Frequency Bias"]]) {
      const measured = await modelRow(table, /IFS ENS.*reference/i).evaluate((row) => {
        const { left, right } = row.getBoundingClientRect();
        const labels = [...row.querySelectorAll("td[data-day] > :first-child")]
          .filter((label) => label.getClientRects().length)
          .map((label) => ({ text: label.textContent, box: label.getBoundingClientRect() }));
        const places = [...row.querySelectorAll("td[data-place]")].map((cell) => cell.firstElementChild ?? cell);
        const neighbors = [row.querySelector("th"), ...places, row.lastElementChild].flatMap((cell) => {
          const range = document.createRange();
          range.selectNodeContents(cell);
          return Array.from(range.getClientRects(), (box) => ({ text: cell.textContent, box }));
        });
        const gap = (a, b) => Math.max(a.left - b.right, b.left - a.right, a.top - b.bottom, b.top - a.bottom);
        const bounds = row.getBoundingClientRect();
        return {
          labels: labels.length,
          outside: labels.filter(({ box }) =>
            box.left < left || box.right > right || box.top < bounds.top || box.bottom > bounds.bottom)
            .map(({ text }) => text),
          crowded: labels.flatMap((a, i) => [...labels.slice(i + 1), ...neighbors]
            .filter((b) => gap(a.box, b.box) < 1)
            .map((b) => [a.text, b.text, gap(a.box, b.box)])),
        };
      });
      expect(measured.labels, `${title} at ${width}px`).toBeGreaterThanOrEqual(6);
      expect(measured.outside, `${title} at ${width}px`).toEqual([]);
      expect(measured.crowded, `${title} at ${width}px`).toEqual([]);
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
    const axis = getComputedStyle(track, "::after");
    const perfect = getComputedStyle(track, "::before");
    const cell = track.closest("td").getBoundingClientRect();
    const slash = getComputedStyle(bar, "::after");
    const pixel = document.createElement("canvas").getContext("2d");
    const brightness = (...colors) => {
      pixel.clearRect(0, 0, 1, 1);
      for (const color of colors) {
        pixel.fillStyle = color;
        pixel.fillRect(0, 0, 1, 1);
      }
      const [r, g, b] = pixel.getImageData(0, 0, 1, 1).data;
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const background = getComputedStyle(document.body).backgroundColor;
    const trackColor = getComputedStyle(track).backgroundColor;
    const contrastOnTrack = (color) =>
      Math.abs(brightness(background, trackColor, color) - brightness(background, trackColor));
    const visibleOnTrack = (style, color = style.backgroundColor) => {
      return style.display !== "none" && style.visibility === "visible" &&
        contrastOnTrack(color) * Number(style.opacity) > 10 && parseFloat(style.width) > 0 && parseFloat(style.height) > 0;
    };
    const rulePosition = (rule) => {
      const translation = new DOMMatrixReadOnly(rule.transform === "none" ? undefined : rule.transform).m41;
      return (parseFloat(rule.left) + parseFloat(rule.width) / 2 + translation) / bounds.width;
    };
    return {
      left: (mark.left - bounds.left) / bounds.width,
      right: (mark.right - bounds.left) / bounds.width,
      center: rulePosition(axis),
      perfect: rulePosition(perfect),
      centerVisible: axis.content !== "none" && visibleOnTrack(axis),
      perfectVisible: perfect.content !== "none" && visibleOnTrack(perfect),
      perfectContrast: contrastOnTrack(perfect.backgroundColor),
      barVisible: visibleOnTrack(barStyle, parseFloat(barStyle.borderTopWidth) > 0 ? barStyle.borderTopColor : barStyle.backgroundColor),
      centerOffset: bounds.top + bounds.height / 2 - (cell.top + cell.height / 2),
      leftInset: bounds.left - cell.left,
      rightInset: cell.right - bounds.right,
      width: mark.width,
      trackWidth: bounds.width,
      contrast: Math.abs(brightness(background, trackColor, barStyle.color) - brightness(background, trackColor)),
      outline: parseFloat(barStyle.borderTopWidth),
      round: parseFloat(barStyle.borderTopLeftRadius) > 0,
      clipped: slash.content !== "none",
    };
  });
}

function expectPosition(mark, edge, fraction) {
  expect(Math.abs(mark[edge] - fraction) * mark.trackWidth).toBeLessThan(0.1);
}

function expectDirectionalBar(mark, direction, proportion) {
  const half = mark.trackWidth / 2;
  const width = Math.min(half, Math.max(2.5, half * proportion)) / mark.trackWidth;
  const better = direction === "better";
  expectPosition(mark, "left", better ? 0.5 : 0.5 - width);
  expectPosition(mark, "right", better ? 0.5 + width : 0.5);
}

async function scorePaint(mark) {
  return mark.evaluate((element) => {
    const pixel = document.createElement("canvas").getContext("2d");
    const layers = [];
    for (let node = element.parentElement; node; node = node.parentElement) {
      layers.unshift(getComputedStyle(node).backgroundColor);
    }
    const luminance = (colors) => {
      pixel.clearRect(0, 0, 1, 1);
      for (const color of colors) {
        pixel.fillStyle = color;
        pixel.fillRect(0, 0, 1, 1);
      }
      const [r, g, b] = [...pixel.getImageData(0, 0, 1, 1).data].slice(0, 3).map((channel) => {
        const s = channel / 255;
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const { color, backgroundColor } = getComputedStyle(element);
    const page = luminance(layers);
    const surface = luminance([...layers, backgroundColor]);
    return {
      surfaceContrast: contrast(page, surface),
      inkContrast: contrast(luminance([...layers, backgroundColor, color]), surface),
    };
  });
}

test("Frequency Bias reflections share rings and stable day order without chaining across same-side scores", async ({ page }) => {
  await useFixture(page, [
    // At 48 h, HRRR has no full Day 2. This value shares GFS's distance from 1
    // and fails the reflection check, so including it would split the Day 2 tie.
    ["YKM", PRECIP, "FrequencyBias", "NOAA HRRR", 2, 180, 0.8999999999999999],
  ]);
  await gotoScorecard(page, COUNTRY);
  const frequency = comparison(page, "Precipitation", "Frequency Bias");
  for (const [day, model, order] of [
    [1, "GEFS", ["GEFS", "IFS ENS", "GFS"]],
    [2, "GFS", ["GFS", "IFS ENS"]],
    [4, "GEFS", ["GEFS", "IFS ENS", "GFS"]],
    [5, "GFS", ["GFS", "IFS ENS", "GEFS"]],
    [9, "GEFS", ["GEFS", "IFS ENS"]],
  ]) {
    const cell = dayCell(frequency, model, day);
    const mark = await measureBar(cell);
    expect.soft((mark.left + mark.right) / 2).toBeCloseTo(0.5, 3);
    expect.soft(mark.outline).toBeGreaterThan(0);
    expect.soft(mark.round).toBe(true);
    await expect.soft(cell).toHaveAccessibleName(/Equal to IFS ENS/i, { timeout: 1_000 });
    await expect.soft(cell).not.toHaveAccessibleName(/(?:better|worse) than IFS ENS/i, { timeout: 1_000 });
    await frequency.getByRole("button", { name: `Order by Day ${day}` }).click();
    expect.soft((await forecastOrder(frequency)).slice(0, order.length), `order for Day ${day}`).toEqual(order);
  }
  for (const [model, day] of [["GFS", 4], ["GEFS", 5]]) {
    const loss = dayCell(frequency, model, day);
    await expect(loss).toHaveAccessibleName(/worse than IFS ENS/i);
    expectDirectionalBar(await measureBar(loss), "worse", 0);
  }
  const nearPerfect = dayCell(frequency, "GFS", 6);
  await expect(nearPerfect).toHaveAccessibleName(/worse than IFS ENS, IFS ENS is perfect/i);
  await expect(nearPerfect.locator(":scope > :first-child")).toHaveText("×");
  const perfect = dayCell(frequency, "GEFS", 6);
  await expect(perfect).toHaveAccessibleName(/Equal to IFS ENS, IFS ENS is perfect.*Perfect score/);
  const ring = await measureBar(perfect);
  expect(ring.round && ring.barVisible).toBe(true);
  expect(ring.centerVisible || ring.perfectVisible).toBe(false);
  await frequency.getByRole("button", { name: "Order by Day 6" }).click();
  expect((await forecastOrder(frequency)).slice(0, 3)).toEqual(["GEFS", "IFS ENS", "GFS"]);
});

test("a near-zero skill loss and a near-perfect skill gain stay distinct on the track", async ({ page }) => {
  await useFixture(page);
  await page.setViewportSize({ width: 360, height: 800 });
  await gotoScorecard(page, COUNTRY);
  const fss = comparison(page, "Precipitation", "FSS");
  const nearZero = dayCell(fss, "HRRR", 0);
  const loss = await measureBar(nearZero);
  expect.soft(loss.round).toBe(false);
  expect.soft(loss.left).toBeLessThan(loss.center);
  await expect.soft(nearZero).toHaveAccessibleName(/0\.00000000000000003 score points worse than IFS ENS/i, { timeout: 2_000 });
  await expect(nearZero).not.toHaveAccessibleName(/equal/i);
  await fss.getByRole("button", { name: "Order by Day 0" }).click();
  expect((await forecastOrder(fss)).slice(0, 2)).toEqual(["IFS ENS", "HRRR"]);

  const hss = comparison(page, "Precipitation", "HSS");
  const perfect = dayCell(hss, "GFS", 5);
  const nearPerfect = dayCell(hss, "GEFS", 5);
  await expect(perfect).toHaveAccessibleName(/Perfect score/i);
  await expect(nearPerfect).toHaveAccessibleName(/better than IFS ENS.*from perfect/i);
  await expect(nearPerfect).not.toHaveAccessibleName(/Perfect score/i);
  const full = await measureBar(perfect);
  const short = await measureBar(nearPerfect);
  expectPosition(full, "right", 1);
  expect(full.perfectContrast).toBeGreaterThan(short.perfectContrast);
  await hss.getByRole("button", { name: "Order by Day 5" }).click();
  expect((await forecastOrder(hss)).slice(0, 3)).toEqual(["GFS", "GEFS", "IFS ENS"]);
});

test("bar geometry preserves the approved endpoints, knees, tails and minimum widths", async ({ page }) => {
  await useFixture(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await gotoScorecard(page, COUNTRY);
  const rmse = comparison(page, "Temperature", "RMSE");
  const ets = comparison(page, "Precipitation", "ETS");
  const bias = comparison(page, "Precipitation", "Bias");
  const reference = /IFS ENS.*reference/i;
  await expectScores(rmse);

  const cap = 1;
  const minimum = 2.5;
  const curve = 0.8;
  const exponent = 0.6;
  const tail = 0.2;
  const skillKnee = 0.15;
  const errorKnee = 0.30;

  for (const [table, model, day, score, baseline, target, skill] of [
    [rmse, "GFS", 2, 0, 1, 0, false],
    [rmse, "GFS", 5, 2, 1, 0, false],
    [rmse, "GEFS", 9, 1.3, 1, 0, false],
    [rmse, "GEFS", 7, 1.1, 2, 0, false],
    [ets, "GFS", 4, 0.66, 0.6, 1, true],
    [ets, "GEFS", 4, 0.54, 0.6, 1, true],
    [ets, "GEFS", 0, 0.06, -0.01, 1, true],
    [ets, "GEFS", 2, 0.5999, 0.8, 1, true],
    [comparison(page, "Precipitation", "Frequency Bias"), "GEFS", 0, 1.104, 0.899, 1, false],
    [bias, "GFS", 9, -9.9999e-11, 1e-10, 0, false],
    [comparison(page, "Precipitation", "FSS"), "HRRR", 1, 0.475, 0.4, 1, true],
    [comparison(page, "Precipitation", "HSS"), "GFS", 0, 0.5, 0.6, 1, true],
  ]) {
    const mark = await measureBar(dayCell(table, model, day));
    const referenceError = Math.abs(baseline - target);
    const gain = (referenceError - Math.abs(score - target)) / referenceError;
    const u = Math.min(Math.abs(gain), cap);
    const k = skill ? skillKnee : errorKnee;
    const f = u <= k ? curve * (u / k) ** exponent : curve + tail * (u - k) / (1 - k);
    const half = mark.trackWidth / 2;
    const endpoint = (half + Math.sign(gain) * Math.min(half, Math.max(minimum, half * f))) / mark.trackWidth;
    expectPosition(mark, gain > 0 ? "right" : "left", endpoint);
    expect(mark.clipped).toBe(gain < -1);
    expectPosition(mark, gain > 0 ? "left" : "right", 0.5);
    expectPosition(mark, "center", 0.5);
    expectPosition(mark, "perfect", 1);
  }

  const tied = await measureBar(dayCell(rmse, "GFS", 0));
  expect((tied.left + tied.right) / 2).toBeCloseTo(0.5, 3);
  expect(tied.outline).toBeGreaterThan(0);
  expect(tied.round).toBe(true);
  const biasTie = await measureBar(dayCell(comparison(page, "Precipitation", "Frequency Bias"), "GEFS", 1));
  expect(biasTie.round).toBe(true);
  expect((biasTie.left + biasTie.right) / 2).toBeCloseTo(0.5, 3);

  const worse = await measureBar(dayCell(ets, "GFS", 0));
  const better = await measureBar(dayCell(ets, "GEFS", 0));
  const best = await measureBar(dayCell(ets, "HRRR", 0));
  const tiedBest = await measureBar(dayCell(ets, "REFS", 0));
  expect(tiedBest).toEqual(best);
  expect(worse.contrast).toBeLessThan(better.contrast);
  expect(best.contrast).toBe(better.contrast);
  await expect(dayCell(ets, "HRRR", 0)).toHaveAccessibleName(/0\.14 score points better/i);
  await expect(dayCell(ets, "REFS", 0)).toHaveAccessibleName(/0\.14 score points better/i);
  for (const [metric, model, day, amount] of [
    ["FSS", "HRRR", 1, /0\.075 score points better/],
    ["HSS", "GFS", 0, /0\.1 score points worse/],
  ]) {
    await expect(dayCell(comparison(page, "Precipitation", metric), model, day)).toHaveAccessibleName(amount);
  }
  await ets.getByRole("button", { name: "Order by Day 2" }).click();
  expect((await forecastOrder(ets)).slice(0, 3)).toEqual(["IFS ENS", "GFS", "GEFS"]);
  await ets.getByRole("button", { name: "Order by Day 9" }).click();
  expect((await forecastOrder(ets)).slice(0, 2)).toEqual(["GFS", "IFS ENS"]);
});

test("indistinguishable printed scores keep a visible direction on phone and in paired tables", async ({ page }) => {
  await useFixture(page, [
    ["YKM", TEMP, "RMSE", "ECMWF IFS ENS", 6, 180, 2],
    ["YKM", TEMP, "RMSE", "NOAA GFS", 6, 180, 1.99],
  ]);
  await page.setViewportSize({ width: 360, height: 800 });
  await gotoScorecard(page, COUNTRY);
  const rmse = comparison(page, "Temperature", "RMSE");
  const bias = comparison(page, "Precipitation", "Bias");
  for (const [width, theme] of [[360, "light"], [360, "dark"], [556, "light"], [1280, "light"]]) {
    await page.setViewportSize({ width, height: 800 });
    await page.emulateMedia({ colorScheme: theme });
    for (const [table, model, day, direction] of [
      [rmse, "GFS", width === 360 ? 6 : 7, "better"],
      [rmse, "GEFS", 0, "worse"],
      [bias, "GFS", 9, "better"],
      [bias, "GEFS", 9, "worse"],
    ]) {
      const mark = await measureBar(dayCell(table, model, day));
      expect(mark.width, [model, day, width].join(", ")).toBeCloseTo(2.5, 1);
      expectDirectionalBar(mark, direction, 0);
      expect(mark.round).toBe(false);
      expect(mark.barVisible, "comparison bar").toBe(true);
      expect(mark.centerVisible, "IFS ENS center line").toBe(true);
      expect(mark.perfectVisible, "perfect end line").toBe(true);
      expectPosition(mark, "center", 0.5);
      expectPosition(mark, "perfect", 1);
      expect(Math.abs(mark.centerOffset)).toBeLessThan(0.6);
      expect(Math.min(mark.leftInset, mark.rightInset)).toBeGreaterThanOrEqual(0);
      expect(Math.abs(mark.leftInset - mark.rightInset)).toBeLessThan(0.1);
    }
  }
  const tinyRmse = dayCell(comparison(page, "Temperature", "RMSE", "calibrated"), "GFS", 9);
  await expect(tinyRmse).toHaveAccessibleName(/50% better than IFS ENS/i);
  expectDirectionalBar(await measureBar(tinyRmse), "better", 0.8 + 0.2 * (0.5 - 0.3) / 0.7);
  await expect(dayCell(bias, "GFS", 9)).toHaveAccessibleName(/0\.0000000000036 mm\/h better than IFS ENS/i);
  await expect(dayCell(bias, "GEFS", 9)).toHaveAccessibleName(/0\.0000000000036 mm\/h worse than IFS ENS/i);
  await page.addStyleTag({ content: ".score-gap { inset-inline: 4px auto; width: 4px; }" });
  expectDirectionalBar(await measureBar(dayCell(rmse, "GFS", 7)), "better", 0);
  expectDirectionalBar(await measureBar(dayCell(rmse, "GEFS", 0)), "worse", 0);
});

test("only distances beyond twice the reference get a slash at the left end", async ({ page }) => {
  await useFixture(page);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 360, height: 800 });
  await gotoScorecard(page, COUNTRY);
  const ets = comparison(page, "Precipitation", "ETS");
  // 1 − 0.6 is mathematically twice 1 − 0.8, despite floating-point rounding.
  const exact = dayCell(ets, "GFS", 2);
  const excess = dayCell(ets, "GEFS", 2);
  const atCap = await measureBar(exact);
  const clipped = await measureBar(excess);
  expect(atCap.clipped).toBe(false);
  expect(clipped.clipped).toBe(true);
  expectDirectionalBar(atCap, "worse", 1);
  expectDirectionalBar(clipped, "worse", 1);
  await expect(exact).not.toHaveAccessibleName(/beyond the scale/i);
  await expect(excess).toHaveAccessibleName(/beyond the scale/i);
  const perfect = await measureBar(dayCell(comparison(page, "Temperature", "RMSE"), "GFS", 2));
  expectDirectionalBar(perfect, "better", 1);
  expect(perfect.clipped).toBe(false);
});

test("signed temperature Bias uses the same distance from zero for station and aggregate comparisons", async ({ page }) => {
  await useFixture(page);
  const bias = comparison(page, "Temperature", "Bias");
  for (const path of [COUNTRY, YAKIMA]) {
    await gotoScorecard(page, path);
    await expect(bias).toHaveAccessibleDescription(/Perfect · 0 °C$/);
    const better = dayCell(bias, "GFS", 1);
    await expect(better).toHaveAccessibleName(/−0\.20 °C.*0\.6 °C better.*0\.2 °C from perfect/i);
    expectDirectionalBar(await measureBar(better), "better", 0.8 + 0.2 * (0.75 - 0.3) / 0.7);
  }
});

test("late scores and observations cannot replace a newer station lookback, and errors release the reserved space", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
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
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    expect((await page.locator("#temperature-rmse").boundingBox()).height, `error height at ${width}px`).toBeLessThan(100);
    expect((await page.locator("#temperature-tables").boundingBox()).height).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await expect.poll(() => page.evaluate(() => window.fixture.errors)).toContain("Fixture statistics unavailable");
  await temperature.selectOption("180");
  await expect(dayCell(temp, "GFS", 0)).toHaveAccessibleName(/^3\.00/);
});

test("the station precipitation lookback changes the score and observations together", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await useFixture(page);
  await gotoScorecard(page, YAKIMA);
  const precip = comparison(page, "Precipitation", "ETS");
  const observation = page.locator("#precipitation_surface-obs");
  const svg = observation.locator("svg");
  await expect(dayCell(precip, "GFS", 0)).toHaveAccessibleName(/^−0\.300.*0\.29 score points worse/, { timeout: 90_000 });
  await expect(svg.getByText("180", { exact: true })).toBeVisible({ timeout: 90_000 });
  const plotHeight = (await observation.boundingBox()).height;
  const oldPlot = await svg.elementHandle();
  await page.getByRole("combobox", { name: "Precipitation lookback" }).selectOption("30");
  await expect(dayCell(precip, "GFS", 0)).toHaveAccessibleName(/^0\.250.*IFS ENS score unavailable/i);
  await expect(svg.getByText("30", { exact: true })).toBeVisible();
  expect(await oldPlot.evaluate((element) => element.isConnected)).toBe(false);
  await page.getByRole("combobox", { name: "Precipitation lookback" }).selectOption("14");
  await expectShortStationWindow(page, "precipitation", precip, 14);
  await expect(precip).toHaveCount(0);
  await expect(svg).toHaveCount(0);
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    expect((await observation.boundingBox()).height, `plot height at ${width}px`).toBeCloseTo(plotHeight, 0);
    expect((await page.locator("#precipitation-tables").boundingBox()).height).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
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

test("Models maps every chart abbreviation to its catalog product and leaves unknown forecasts unlinked", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await useFixture(page, [
    ["YKM", TEMP, "RMSE", "Fixture Forecast", 0, 180, 2],
    ["YKM", TEMP, "RMSE", "ECCC HRDPS", 0, 180, 2],
  ]);
  await gotoScorecard(page, COUNTRY);
  const rmse = comparison(page, "Temperature", "RMSE");
  await expectScores(rmse);
  await expect(rmse.getByRole("rowheader", { name: "HRDPS", exact: true })).toHaveCount(0);

  const jump = page.getByRole("navigation", { name: "On this scorecard" }).getByRole("link", { name: "Models" });
  await jump.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#model-key$/);
  const models = page.getByRole("table", { name: "Models", exact: true });
  await expect(models.getByRole("columnheader")).toHaveText(["Model", "Data product ID"], { timeout: 2_000 });
  await expect(models.getByRole("link")).toHaveCount(forecastModels.length);
  await page.keyboard.press("Tab");
  await expect(models.getByRole("link").first()).toBeFocused();

  for (const [short, name, , id] of forecastModels) {
    const product = page.getByRole("link", { name: id, exact: true });
    const row = models.getByRole("row").filter({ has: product });
    const link = row.getByRole("link");
    await expect(row.getByRole("rowheader", { name: new RegExp(short) })).toBeVisible();
    if (short.startsWith("WN3")) {
      await expect(row.getByRole("rowheader")).toContainText(name.split(", ").slice(0, -1).join(", "));
    }
    await expect(link).toHaveAttribute("href", `/catalog/${id}/`);
    const status = await page.evaluate(async (path) => (await fetch(path)).status, `/catalog/${id}/`);
    expect(status, id).toBe(200);
  }
  const unknown = models.getByRole("row").filter({ has: page.getByRole("rowheader", { name: "Fixture Forecast" }) });
  await expect(unknown).toBeVisible();
  await expect(unknown.getByRole("link")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  const bounds = await models.boundingBox();
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(360);
  expect(await models.getByRole("link").evaluateAll((links) => links.every((link) =>
    link.parentElement.scrollWidth <= link.parentElement.clientWidth,
  ))).toBe(true);
});

function scorecardPositions(page) {
  return page.evaluate(() => Object.fromEntries([
    "map-container", "temperature-rmse", "precipitation-ets", "temperature-tables", "precipitation-tables", "model-key",
    "station-observations", "station-details", "temperature_2m-obs", "precipitation_surface-obs",
  ].flatMap((id) => {
    const element = document.getElementById(id);
    if (!element) return [];
    const box = element.getBoundingClientRect();
    return [[id, { top: box.top + scrollY, height: box.height }]];
  })));
}

for (const [width, path] of [[360, COUNTRY], [1280, YAKIMA]]) {
  test(`initial and repeat loading keep scorecard jump targets close to their loaded positions at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const status = page.locator("#temperature-rmse").getByRole("status");
    const statusAppearance = async () => {
      const appearance = {};
      for (const colorScheme of ["light", "dark"]) {
        await page.emulateMedia({ colorScheme });
        appearance[colorScheme] = await status.evaluate((paragraph) => {
          const { fontSize, color } = getComputedStyle(paragraph);
          return { fontSize, color };
        });
      }
      return appearance;
    };
    const station = path === YAKIMA;
    const complete = [180, 90].flatMap((days) => [
      ...["RMSE_bc", "MAE", "MAE_bc", "Bias", "CRPS", "CRPS_bc"].map((metric) => ["YKM", TEMP, metric, "ECMWF IFS ENS", 0, days, 1]),
      ...["ETS", "MAE", "Bias", "CRPS", "FrequencyBias", "HSS", "FSS"].map((metric) => ["YKM", PRECIP, metric, "ECMWF IFS ENS", 0, days, 0.2]),
    ]);
    await useFixture(page, complete, { holdDays: 180 });
    let releaseModule;
    const moduleGate = new Promise((resolve) => { releaseModule = resolve; });
    await page.route(/\/scorecard\.js\?v=/, async (route) => {
      await moduleGate;
      await route.fallback();
    });
    try {
      await page.goto(path, { waitUntil: "commit" });
      await expect(page.getByRole("heading", { name: "Models", exact: true })).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const initial = await scorecardPositions(page);
      const initialStatus = await statusAppearance();
      releaseModule();
      const pending = station ? ["observation", "precipitation", "score"] : ["score"];
      await expect.poll(() => page.evaluate(() => Object.keys(window.fixture.holds).sort()), { timeout: 60_000 }).toEqual(pending);
      await expect(status).toContainText(/loading/i);
      const loading = await scorecardPositions(page);
      await page.evaluate(() => {
        Object.values(window.fixture.holds).forEach((release) => release());
        window.fixture.holds = {};
      });
      await expectScores(comparison(page, "Precipitation", "FSS"));
      if (station) await expect(page.locator("#precipitation_surface-obs svg")).toBeVisible();
      const settled = await scorecardPositions(page);
      for (const [id, expected] of Object.entries(settled)) {
        const tolerance = id === "map-container" || id.endsWith("-obs") ? 2 : Math.max(45, expected.height * 0.07);
        for (const [phase, positions] of Object.entries({ initial, loading })) {
          expect.soft(Math.abs(positions[id].height - expected.height), `${phase} ${id} height`).toBeLessThanOrEqual(tolerance);
          expect.soft(Math.abs(positions[id].top - expected.top), `${phase} ${id} position`).toBeLessThanOrEqual(120);
        }
      }

      await page.evaluate(() => { window.fixture.hold = true; });
      const lookback = page.getByRole("combobox", { name: station ? "Temperature lookback" : "Lookback", exact: true });
      await lookback.selectOption("90");
      await expect.poll(() => page.evaluate(() => Object.keys(window.fixture.holds).sort()))
        .toEqual(station ? ["observation", "score"] : ["score"]);
      const refresh = await scorecardPositions(page);
      expect.soft(initialStatus, "initial loading status matches refresh in both themes").toEqual(await statusAppearance());
      for (const [id, expected] of Object.entries(settled)) {
        expect.soft(Math.abs(refresh[id].top - expected.top), `refresh ${id} position`).toBeLessThanOrEqual(2);
        expect.soft(Math.abs(refresh[id].height - expected.height), `refresh ${id} height`).toBeLessThanOrEqual(2);
      }
      await page.evaluate(() => Object.values(window.fixture.holds).forEach((release) => release()));
      await expect(dayCell(comparison(page, "Temperature", "RMSE"), "GFS", 0)).toHaveAccessibleName(/^9\.00/);
      await expectScores(comparison(page, "Temperature", "CRPS", "calibrated"));
    } finally {
      releaseModule();
    }
  });
}
