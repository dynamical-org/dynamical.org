import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Fast, offline companions to test/e2e/scorecard.spec.mjs. The e2e specs render
// real charts and are the only thing that can catch the published parquet drifting
// out from under the queries, but they need a browser and minutes of network, so
// they run on demand. These checks cover the mistakes that are pure bookkeeping —
// a metric named in one table and not the other, or lookback windows that differ
// between pages — and they run in milliseconds on every `npm test`.

const WEATHER_NEXT_3 = [
  "Google WeatherNext 3, 15 day, 0.1 degree, virtual",
  "Google WeatherNext 3, 15 day, 0.05 degree, station-trained, virtual",
  "Google WeatherNext 3, 48 hour, 0.1 degree, virtual",
  "Google WeatherNext 3, 48 hour, 0.05 degree, station-trained, virtual",
];

const SCORECARD_JS = new URL("../public/scorecard.js", import.meta.url);

// scorecard.js is browser ESM served as a static asset, so it is not reachable by
// a bare `import` from a CommonJS package. Its module scope is only constants and
// function declarations — the CDN imports live inside the render functions — so
// evaluating it as a data URL is side-effect free and gives us the real exports
// instead of a copy of them.
const {
  METRIC_CONFIG,
  dailyScores,
  defaultOverviewModels,
  eligibleScores,
  encodedWindowValues,
  initDB,
  legendLabel,
  modelColors,
  metricSelection,
  modelCoversRegion,
  scoreDistance,
  scoreScale,
} = await import(
  `data:text/javascript,${encodeURIComponent(readFileSync(SCORECARD_JS, "utf8"))}`
);

test("HRDPS and its bias correction are excluded from country plots", () => {
  for (const model of ["ECCC HRDPS", "ECCC HRDPS (bc)"]) {
    assert.equal(modelCoversRegion(model), false);
    assert.equal(modelCoversRegion(model, { scope: "country" }), false);
    assert.equal(modelCoversRegion(model, { scope: "station" }), true);
  }
  assert.equal(modelCoversRegion("NOAA GFS"), true);
});

test("HRDPS state coverage requires the whole state, not just some stations", () => {
  for (const model of ["ECCC HRDPS", "ECCC HRDPS (bc)"]) {
    for (const stateAbbr of ["IN", "OR", "VA", "NY", "DC"]) {
      assert.equal(modelCoversRegion(model, { scope: "state", stateAbbr }), true);
    }
    for (const stateAbbr of ["IL", "AK", "WY", "NC", "CA", undefined]) {
      assert.equal(modelCoversRegion(model, { scope: "state", stateAbbr }), false);
    }
    assert.equal(modelCoversRegion(model, { scope: "country", stateAbbr: "NY" }), false);
  }
  assert.equal(modelCoversRegion("NOAA GFS", { scope: "state", stateAbbr: "IL" }), true);
});

test("legend labels drop the virtual suffix and leave other names alone", () => {
  assert.equal(legendLabel("Google WeatherNext 2, virtual"), "Google WeatherNext 2");
  assert.equal(legendLabel("ECMWF AIFS Single, virtual (bc)"), "ECMWF AIFS Single (bc)");
  for (const model of ["NOAA GFS", "ECCC HRDPS (bc)", "Example, virtual-analysis"]) {
    assert.equal(legendLabel(model), model);
  }
});

const rows = (lead, values) => Object.entries(values).map(([model, value]) => ({
  lead_time_days: lead, model, value,
}));

test("daily errors rank lowest first without sorting another day into the result", () => {
  const input = [
    ...rows(0, { "NOAA GFS": 0.4, "NOAA GEFS": 0.1 }),
    ...rows(1, { "NOAA GFS": 2.4, "NOAA HRRR": 1.8, "ECMWF IFS ENS": 2.0 }),
  ];
  assert.deepEqual(dailyScores(input, 1, METRIC_CONFIG.RMSE).map(({ model }) => model),
    ["NOAA HRRR", "ECMWF IFS ENS", "NOAA GFS"]);
  for (const metric of ["MAE", "CRPS"]) {
    assert.ok(scoreDistance(1.8, METRIC_CONFIG[metric]) < scoreDistance(2.4, METRIC_CONFIG[metric]), metric);
  }
});

test("negative skill remains below zero and positive skill", () => {
  const input = rows(1, { "NOAA GFS": 0, "NOAA HRRR": -0.2, "ECMWF IFS ENS": 0.3 });
  for (const metric of ["ETS", "HSS", "FSS"]) {
    assert.deepEqual(dailyScores(input, 1, METRIC_CONFIG[metric]).map(({ value }) => value),
      [0.3, 0, -0.2]);
  }
});

test("bias ranks on both sides of the target with stable ties at full precision", () => {
  const bias = rows(1, { "NOAA HRRR": -0.5, "NOAA GFS": 0.5, "ECMWF IFS ENS": -0.50001 });
  const expected = ["NOAA GFS", "NOAA HRRR", "ECMWF IFS ENS"];
  for (const input of [bias, [...bias].reverse()]) {
    assert.deepEqual(dailyScores(input, 1, METRIC_CONFIG.Bias).map(({ model }) => model), expected);
  }
  const frequency = rows(1, { "NOAA GFS": 2, "NOAA HRRR": 0.5, "ECMWF IFS ENS": 1 });
  assert.deepEqual(dailyScores(frequency, 1, METRIC_CONFIG.FrequencyBias).map(({ value }) => value),
    [1, 0.5, 2]);
});

test("daily scores retain real zero and its station count without making bars for non-finite values", () => {
  const zero = { model: "NOAA HRRR", value: 0, lead_time_days: 1, stations: 2 };
  const input = [zero, ...rows(1, {
    "NOAA GFS": null, "NOAA GEFS": NaN, "ECMWF IFS ENS": Infinity, "ECMWF AIFS ENS": -Infinity,
  })];
  for (const metric of ["MAE", "Bias", "ETS"]) {
    assert.deepEqual(dailyScores(input, 1, METRIC_CONFIG[metric]), [zero]);
    assert.deepEqual(dailyScores(input, 2, METRIC_CONFIG[metric]), []);
  }
});

test("score axes include the perfect score, the zero baseline and signed extremes", () => {
  const scores = rows(1, { "NOAA GFS": -0.25, "NOAA GEFS": 0.57 });
  for (const metric of ["ETS", "HSS", "FSS", "FrequencyBias"]) {
    const scale = scoreScale(scores, METRIC_CONFIG[metric].perfect);
    assert.deepEqual(scale.domain, [-0.25, 1]);
    assert.ok(scale.ticks.includes(0));
    assert.ok(scale.ticks.includes(1));
  }
  for (const metric of ["RMSE", "MAE", "Bias", "CRPS"]) {
    const scale = scoreScale(scores, METRIC_CONFIG[metric].perfect);
    assert.deepEqual(scale.domain, [-0.25, 0.57]);
    assert.ok(scale.ticks.includes(0));
  }
});

test("tiny and all-zero rates keep usable distinct ticks", () => {
  const small = scoreScale(rows(1, { "NOAA GFS": -0.00000125, "NOAA GEFS": 0.0000045 }), 0);
  assert.deepEqual(small.domain, [-0.00000125, 0.0000045]);
  assert.ok(small.ticks.includes(0));
  assert.ok(small.ticks.some((tick) => tick > 0));
  assert.ok(small.ticks.every((tick) => tick >= small.domain[0] && tick <= small.domain[1]));
  const zero = scoreScale(rows(1, { "NOAA GFS": 0 }), 0);
  assert.ok(zero.domain[1] > zero.domain[0]);
});

test("CRPS keeps ensembles with individual scores and excludes means and unclassified products", () => {
  const input = rows(1, {
    "NOAA GFS": 1, "NOAA GEFS": 2, "NOAA RRFS ENS, virtual": 3, "NOAA REFS, virtual": 4,
    "ECMWF IFS ENS": 5, "ECMWF AIFS ENS": 6, "Google WeatherNext 2, virtual": 7,
    [WEATHER_NEXT_3[0]]: 8, "Future Model": 9,
  });
  const region = { scope: "country" };
  const metric = metricSelection("temperature_2m", "CRPS_bc").metric;
  assert.deepEqual(eligibleScores(input, metric, region).map(({ model }) => model), [
    "NOAA GEFS", "NOAA RRFS ENS, virtual", "ECMWF IFS ENS", "ECMWF AIFS ENS", "Google WeatherNext 2, virtual",
  ]);
  assert.equal(eligibleScores(input, "MAE", region).length, input.length);
});

test("regular and CRPS overview defaults do not share edited choices", () => {
  const regular = defaultOverviewModels("MAE");
  assert.deepEqual([...regular], ["NOAA GFS", "ECMWF IFS ENS", "ECMWF AIFS ENS", "NOAA HRRR"]);
  regular.delete("NOAA GFS");
  assert.ok(defaultOverviewModels("MAE").has("NOAA GFS"));
  assert.deepEqual([...defaultOverviewModels("CRPS")], ["NOAA GEFS", "ECMWF IFS ENS", "ECMWF AIFS ENS"]);
});

test("unsupported calibrated options fall back to the variable's raw default", () => {
  assert.deepEqual(metricSelection("temperature_2m", "CRPS_bc"), { metric: "CRPS", series: "calibrated" });
  assert.deepEqual(metricSelection("temperature_2m", "Bias_bc"), { metric: "RMSE", series: "raw" });
  assert.deepEqual(metricSelection("precipitation_surface", "MAE_bc"), { metric: "ETS", series: "raw" });
});

test("new and established model colors stay fixed as the available models change", () => {
  const models = [
    "NOAA GFS", "NOAA GEFS", "NOAA HRRR", "NOAA RRFS, virtual", "NOAA RRFS ENS, virtual",
    "NOAA REFS, virtual", "ECMWF IFS ENS", "ECMWF AIFS Single", "ECMWF AIFS ENS",
    "ECCC HRDPS", "Google WeatherNext 2, virtual", ...WEATHER_NEXT_3,
  ];
  const available = [...models, "New Model A", "New Model B"];
  const { domain, range } = modelColors(available.toReversed());
  const colors = new Map(domain.map((model, i) => [model, range[i]]));
  assert.equal(new Set(models.map((model) => colors.get(model))).size, models.length);
  const fixed = { "NOAA GFS": "#56B4E9", "ECMWF IFS ENS": "#029E73", "NOAA HRRR": "#DE8F05" };
  for (const [model, color] of Object.entries(fixed)) {
    assert.equal(colors.get(model), color);
  }
  for (const model of available) {
    assert.equal(modelColors([model]).range[0], colors.get(model), model);
  }
});

test("rejects with a catchable error, without reaching the CDN, when WebAssembly is unavailable", async () => {
  // A browser context without WebAssembly at all (e.g. Safari Lockdown Mode)
  // must not reach duckdb-wasm's unconditional feature-detection, which
  // throws an uncaught ReferenceError instead of reporting "unsupported".
  const originalWebAssembly = globalThis.WebAssembly;
  delete globalThis.WebAssembly;
  try {
    await assert.rejects(initDB(), /WebAssembly/);
  } finally {
    globalThis.WebAssembly = originalWebAssembly;
  }
});

test("window filters accept both published duration encodings", () => {
  assert.deepEqual(encodedWindowValues(180), [
    15_552_000_000_000n,
    15_552_000_000_000_000n,
  ]);
});

// Each scorecard template hardcodes its own lookback options. The e2e specs walk
// the selector on a station page only — station-filtered queries are cheap enough
// to re-run a dozen times — so the other pages are covered by that run only for
// as long as they offer the same windows. A window the pipeline does not publish
// silently renders an empty chart.
const WINDOW_SELECT_PAGES = [
  ["content/scorecard.njk", "window"],
  ["content/scorecard-state.njk", "window"],
  ["content/scorecard-station.njk", "temp-window"],
  ["content/scorecard-station.njk", "precip-window"],
];

function windowOptions(file, selectId) {
  const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  const open = source.indexOf(`id="${selectId}"`);
  assert.notEqual(open, -1, `${file} has no <select id="${selectId}">`);
  const close = source.indexOf("</select>", open);
  assert.notEqual(close, -1, `${file}'s ${selectId} select is unterminated`);
  return [
    ...source.slice(open, close).matchAll(/<option value="(\d+)"/g),
  ].map((m) => Number(m[1]));
}

test("every page offers the same lookback windows", () => {
  const [first, ...rest] = WINDOW_SELECT_PAGES;
  const expected = windowOptions(...first);
  assert.ok(expected.length > 1, `${first[0]} lists no window options`);

  for (const page of rest) {
    assert.deepEqual(
      windowOptions(...page),
      expected,
      `${page[1]} in ${page[0]} offers different lookback windows than ` +
        `${first[1]} in ${first[0]}; only the windows the e2e specs walk are ` +
        "known to return data",
    );
  }
});
