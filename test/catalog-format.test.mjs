import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const {
  abbreviateDuration,
  datasetFacts,
  modelDatasetGroups,
  modelDirectoryFacts,
  modelFacts,
} = require("../lib/catalog-format.js");

test("abbreviates catalog durations", () => {
  const cases = [
    ["every hour", "every 1h"],
    ["every 6 hours", "every 6h"],
    ["1 hour", "1h"],
    ["3.0 hours", "3h"],
    ["30 minutes", "30m"],
    ["0-384 hours (0-16 days)", "0-384h (0-16 days)"],
    ["3 km", "3 km"],
    [null, ""],
  ];

  for (const [input, expected] of cases) {
    assert.equal(abbreviateDuration(input), expected);
  }
});

test("summarizes a forecast dataset as domain, variables, resolution, horizon, cadence", () => {
  assert.deepEqual(
    datasetFacts({
      spatial_domain: "Continental United States",
      optimization: "space",
      spatial_resolution: "3 km",
      forecast_domain: "Forecast lead time 0-18 hours ahead",
      time_resolution: "Forecasts initialized every hour",
    }),
    ["CONUS", "all variables", "3 km", "0-18h", "every 1h"],
  );
});

test("summarizes an analysis dataset with its record extent instead of a horizon", () => {
  assert.deepEqual(
    datasetFacts({
      spatial_domain: "Global",
      optimization: "time",
      variable_count: 25,
      spatial_resolution: "0.25 degrees (~20km)",
      time_domain: "2021-05-01 00:00:00 UTC to Present",
      time_resolution: "1 hour",
    }),
    ["Global", "25 variables", "0.25°", "2021-05-01 UTC to Present", "1h"],
  );
});

test("pluralizes dataset variable counts", () => {
  for (const [variable_count, expected] of [[0, "0 variables"], [1, "1 variable"], [2, "2 variables"]]) {
    assert.equal(datasetFacts({ variable_count })[1], expected);
    assert.equal(datasetFacts({ variable_count, optimization: "space" })[1], "all variables");
  }
});

test("does not count retired or unclassified datasets as forecasts or analyses", () => {
  const datasets = [
    { forecast_domain: "Forecast lead time 0-18 hours ahead" },
    { forecast_domain: "Forecast lead time 0-48 hours ahead" },
    { forecast_domain: "Forecast lead time 0-48 hours ahead", status: "deprecated" },
    { dimensions: [{ name: "time" }] },
    {},
  ];

  assert.deepEqual(modelFacts(datasets), ["2 forecasts", "1 analysis", "1 dataset"]);
  assert.deepEqual(modelFacts([datasets[0]]), ["1 forecast"]);
  assert.deepEqual(modelFacts([]), []);
});

test("directory uses the highest numeric lead and largest product inventory, including grouped fields", () => {
  const forecast = {
    status: "live",
    spatial_domain: "Continental United States",
    spatial_resolution: "3 km",
    forecast_domain: "Forecast lead time 0–24 hours ahead",
    dimensions: [{ name: "lead_time", units: "seconds", statistics_approximate: { max: 64800 } }],
    "cube:dimensions": { lead_time: {} },
    "cube:variables": { rain: { type: "data" }, wind: { type: "data" }, snow: { type: "data" } },
  };
  const virtual = {
    ...forecast,
    id: "example-virtual",
    spatial_domain: "Europe",
    dimensions: [{ name: "lead_time", units: "hours", statistics_approximate: { max: 12 } }],
    "cube:variables": {
      rain: { type: "data" },
      temperature: { type: "data" },
      "model_level/wind": { type: "data" },
      "model_level/snow": { type: "data" },
      lead_time: { type: "data" },
      latitude: { type: "auxiliary" },
    },
  };
  const analysis = {
    ...forecast, forecast_domain: undefined, dimensions: [{ name: "time" }],
  };
  const shorter = {
    ...forecast, forecast_domain: undefined,
    dimensions: [{ name: "lead_time", units: "hours", statistics_approximate: { max: 6 } }],
  };
  const retired = {
    ...forecast, status: "deprecated", spatial_domain: "Global", spatial_resolution: "1 km",
    dimensions: [{ name: "lead_time", units: "days", statistics_approximate: { max: 46 } }],
    "cube:variables": Object.fromEntries(Array.from({ length: 9 }, (_, i) => [i, { type: "data" }])),
  };
  assert.equal(modelDirectoryFacts([shorter, retired, forecast, virtual, analysis]).join(" • "),
    "CONUS / Europe • +18h • 3 km • 4 variables");
  assert.deepEqual(modelDirectoryFacts([retired]), []);
});

test("directory preserves exact forecast lead when the maximum is a fractional day", () => {
  for (const [max, units, expected] of [
    [48, "hours", "+2d"],
    [35, "days", "+35d"],
    [1.5, "days", "+36h"],
    [90, "minutes", "+90m"],
    [3661.5, "seconds", "+3661.5s"],
  ]) {
    const forecast = {
      status: "live", dimensions: [{ name: "lead_time", units, statistics_approximate: { max } }],
    };
    assert.equal(modelDirectoryFacts([forecast])[1], expected);
  }
});

test("directory deduplicates conditional and alternative grids without converting their native units", () => {
  const product = {
    status: "live",
    spatial_domain: "Europe",
    forecast_domain: "Forecast lead time 0-120 hours ahead",
    "cube:variables": { a: {}, b: {} },
  };
  assert.equal(modelDirectoryFacts([
    { ...product, spatial_resolution: "0–240 hours: 0.25 degrees (~25 km), 246–840 hours: 0.5 degrees (~50 km)" },
    { ...product, spatial_resolution: "0.250°" },
    { ...product, spatial_resolution: "0.0625 degrees (~7 km)" },
    { ...product, spatial_resolution: "6.5 km" },
  ]).join(" • "), "Europe • +5d • 6.5 km / 0.0625° / 0.25° / 0.5° • 2 variables");
});

test("directory names a shared sole field and does not choose a name when single fields differ", () => {
  const analysis = {
    status: "live",
    spatial_domain: "Global", spatial_resolution: "0.1°", dimensions: [{ name: "time" }],
    "cube:variables": { "surface/rain_rate": { type: "data", long_name: "Precipitation rate" } },
  };
  const noLongName = { ...analysis, "cube:variables": { "surface/rain_rate": { type: "data" } } };
  const different = { ...analysis, "cube:variables": { snow_rate: { type: "data", long_name: "Snow rate" } } };
  assert.equal(modelDirectoryFacts([noLongName, analysis]).join(" • "),
    "Global • analysis • 0.1° • Precipitation rate");
  assert.equal(modelDirectoryFacts([noLongName]).at(-1), "rain rate");
  assert.equal(modelDirectoryFacts([analysis, different]).at(-1), "1 variable per product (different fields)");
});

test("directory distinguishes missing metadata from a complete forecast or analysis comparison", () => {
  const unknown = { status: "live", dimensions: [{ name: "lead_time" }], spatial_resolution: "1377 × 657 cells" };
  const known = {
    status: "live",
    forecast_domain: "Forecast lead time 15 minutes to 18 hours ahead",
    spatial_domain: "Europe",
    spatial_resolution: "6.5 km",
    "cube:variables": { rain: { long_name: "Rain" } },
  };
  assert.equal(modelDirectoryFacts([unknown]).join(" • "),
    "Region unavailable • Horizon unavailable • Resolution unavailable • Variables unavailable");
  assert.equal(modelDirectoryFacts([known, unknown]).join(" • "),
    "Europe (region unknown for 1 product) • +18h (horizon unknown for 1 product) • "
    + "6.5 km (resolution unknown for 1 product) • 1 variable (variables unknown for 1 product)");
});

const fact = (row, label) => row.facts.flat().find((item) => item.label === label);
const lineLabels = (row) => row.facts.map((line) => line.map(({ label }) => label));

test("singleton forecasts and analyses emphasize differing shared facts", () => {
  const { forecast: [forecast], analysis: [analysis] } = modelDatasetGroups([
    {
      forecast_domain: "0–2 days",
      spatial_domain: "CONUS",
      spatial_resolution: "3 km",
      temporal_interval: ["2018-01-01", null],
      "cube:variables": { rain: {}, wind: {} },
      access_tags: [{ label: "map-optimized" }],
    },
    {
      dimensions: [{ name: "time" }],
      spatial_domain: "Global",
      spatial_resolution: "0.03 degrees",
      temporal_interval: ["2019-01-01", null],
      "cube:variables": { rain: {} },
      access_tags: [{ label: "low-latency" }],
    },
  ]);

  for (const label of ["Region", "Grid spacing", "Archive dates", "Variables", "Store trait"]) {
    assert.equal(fact(forecast, label).differs, true, `forecast: ${label}`);
    assert.equal(fact(analysis, label).differs, true, `analysis: ${label}`);
  }
});

test("opposing timing lines stay plain across singleton kinds when earlier facts are omitted", () => {
  const { forecast: [forecast], analysis: [analysis], other: [fallback] } = modelDatasetGroups([
    {
      forecast_domain: "0–2 days",
      forecast_resolution: "Hourly",
      time_resolution: "Forecasts initialized every 6 hours",
      temporal_interval: ["2018-01-01", null],
    },
    {
      dimensions: [{ name: "time" }],
      time_resolution: "15 minutes",
      temporal_interval: ["2018-01-01", null],
    },
    { temporal_interval: ["2018-01-01", null] },
  ]);

  for (const label of ["Run cadence", "Forecast reach", "Forecast steps"]) {
    assert.equal(fact(forecast, label).differs, false, label);
  }
  for (const label of ["Product type", "Analysis cadence"]) {
    assert.equal(fact(analysis, label).differs, false, label);
  }
  for (const row of [forecast, analysis, fallback]) {
    assert.equal(fact(row, "Archive dates").differs, false);
  }
});

test("differing forecast cadences, reach and steps are marked while singleton analysis timing stays plain", () => {
  const { forecast, analysis: [analysis] } = modelDatasetGroups([
    {
      forecast_domain: "0–2 days",
      forecast_resolution: "Hourly",
      time_resolution: "Forecasts initialized every 6 hours",
    },
    {
      forecast_domain: "0–5 days",
      forecast_resolution: "3 hours",
      time_resolution: "Forecasts initialized every 24 hours",
    },
    { dimensions: [{ name: "time" }], time_resolution: "Hourly" },
  ]);

  for (const label of ["Run cadence", "Forecast reach", "Forecast steps"]) {
    const [first, second] = forecast.map((row) => fact(row, label));
    assert.notEqual(first.value, second.value, label);
    assert.equal(first.differs, true, `first forecast: ${label}`);
    assert.equal(second.differs, true, `second forecast: ${label}`);
  }
  assert.equal(fact(analysis, "Analysis cadence").differs, false);
  assert.equal(fact(analysis, "Product type").value, "analysis");
  assert.equal(fact(analysis, "Product type").differs, false);
});

test("model comparisons ignore equivalent units, aliases, missing values and deprecated products", () => {
  const common = {
    spatial_domain: "Continental United States",
    spatial_resolution: "3.0 km",
    temporal_interval: ["2018-01-01T00:00:00Z", null],
    "cube:variables": { "surface/rain": { type: "data" } },
    access_tags: [{ label: "map-optimized" }],
  };
  const { forecast: [archive, equivalent, sparse], analysis: [historical, current] } = modelDatasetGroups([
    { ...common, forecast_domain: "0–2 days", forecast_resolution: "Hourly", time_resolution: "Forecasts initialized every hour" },
    { ...common, spatial_domain: "  conus  ", spatial_resolution: "3 km", forecast_domain: "0–48 hours", forecast_resolution: "60 minutes", time_resolution: "Forecasts initialized every 60 minutes" },
    { dimensions: [{ name: "lead_time" }], spatial_domain: "CONUS", temporal_interval: ["2019-01-01"], "cube:variables": common["cube:variables"] },
    {
      ...common,
      dimensions: [{ name: "time" }],
      temporal_interval: ["2018-01-01T00:00:00Z", "2023-12-31T23:45:00Z"],
      access_tags: [{ label: "map-optimized" }, { label: "low-latency" }],
      time_resolution: "15 minutes",
    },
    { ...common, dimensions: [{ name: "time" }], spatial_resolution: "3 km", time_resolution: "Hourly" },
    { ...common, status: "deprecated", forecast_domain: "0–4 days", spatial_domain: "Europe" },
  ]);

  for (const row of [archive, equivalent, sparse, historical, current]) {
    assert.equal(fact(row, "Region").differs, false);
    assert.equal(fact(row, "Variables").differs, false);
  }
  for (const row of [archive, equivalent, historical, current]) {
    assert.equal(fact(row, "Grid spacing").differs, false);
    assert.equal(fact(row, "Archive dates").differs, true);
    assert.equal(row.facts.flat().find(({ value }) => value === "map-optimized").differs, false);
  }
  assert.equal(fact(sparse, "Archive dates").differs, false);
  for (const row of [historical, current]) {
    assert.equal(fact(row, "Analysis cadence").differs, true);
    assert.equal(fact(row, "Product type").differs, false);
  }
  assert.equal(historical.facts.flat().find(({ value }) => value === "low-latency").differs, true);
  assert.equal(fact(archive, "Forecast steps").differs, false);
  assert.equal(fact(archive, "Run cadence").differs, false);
  assert.equal(fact(archive, "Forecast reach").value, "+48h");
  assert.equal(fact(equivalent, "Forecast reach").differs, false);
  assert.deepEqual(lineLabels(archive), [
    ["Region", "Grid spacing"],
    ["Run cadence", "Forecast reach", "Forecast steps"],
    ["Archive dates"],
    ["Variables"],
    ["Store trait"],
  ], "full forecast line order");
  assert.deepEqual(lineLabels(historical), [
    ["Region", "Grid spacing"],
    ["Product type", "Analysis cadence"],
    ["Archive dates"],
    ["Variables"],
    ["Store trait", "Store trait"],
  ], "analysis line order and grouped store traits");
  assert.deepEqual(lineLabels(sparse), [["Region"], ["Archive dates"], ["Variables"]], "sparse forecast line order");
});

test("fallback datasets contribute shared differences to forecast rows and receive them", () => {
  const { forecast: [forecast], other: [global, regional] } = modelDatasetGroups([
    { forecast_domain: "0–2 days", spatial_domain: "Global", spatial_resolution: "1 degree" },
    { spatial_domain: "Global", spatial_resolution: "3 km" },
    { spatial_domain: "Europe", spatial_resolution: "3 km" },
  ]);

  for (const row of [forecast, global, regional]) {
    assert.equal(fact(row, "Region").differs, true);
    assert.equal(fact(row, "Grid spacing").differs, true);
  }
  assert.equal(fact(forecast, "Forecast reach").differs, false);
});

test("model rows use the numeric maximum and retain lead-dependent and run qualifiers", () => {
  const { forecast: [row] } = modelDatasetGroups([{
    spatial_resolution: "0-240 hours: 0.25 degrees (~20km), 246-840 hours: 0.5 degrees (~40km)",
    forecast_domain: "Forecast lead time 0-35 hours ahead",
    forecast_resolution: "Forecast step 0-240 hours: 3 hourly, 246-840 hours: 6 hourly",
    dimensions: [{ name: "lead_time", units: "hours", statistics_approximate: { max: 840 } }],
    time_resolution: "Forecasts initialized every 24 hours (00 UTC only)",
    "cube:dimensions": { time: {} },
    "cube:variables": { time: {}, "surface/rain": {}, "levels/wind": {}, latitude: { type: "auxiliary" } },
  }]);

  assert.equal(fact(row, "Forecast reach").value, "+35d");
  assert.equal(fact(row, "Grid spacing").value, "0.25° (0–240h) / 0.5° (246–840h)");
  assert.equal(fact(row, "Forecast steps").value, "3h (0–240h) / 6h (246–840h)");
  assert.equal(fact(row, "Run cadence").value, "every 24h (00 UTC only)");
  assert.equal(fact(row, "Variables").value, "2 variables");
});

test("archive dates omit unknown intervals and preserve known open, closed and partial bounds", () => {
  const { analysis: [open, closed, noEnd, noStart, ...undated] } = modelDatasetGroups([
    ["1999-01-01", null],
    ["1999-01-01", "2023-12-31T23:45:00Z"],
    ["1999-01-01"],
    [null, "2023-12-31T23:45:00Z"],
    undefined,
    [],
    [null, null],
    ["unknown", null],
  ].map((temporal_interval) => ({
    dimensions: [{ name: "time" }],
    temporal_interval,
    "cube:variables": { "surface/precipitation_rate": { long_name: "Precipitation rate" } },
  })));

  assert.equal(fact(open, "Archive dates").value, "1999-01-01 – Present");
  assert.equal(fact(closed, "Archive dates").value, "1999-01-01 – 2023-12-31");
  assert.equal(fact(noEnd, "Archive dates").value, "1999-01-01 – Unknown end");
  assert.equal(fact(noStart, "Archive dates").value, "Unknown start – 2023-12-31");
  assert.equal(fact(noEnd, "Archive dates").differs, false);
  assert.equal(fact(noStart, "Archive dates").differs, false);
  for (const row of undated) {
    assert.deepEqual(lineLabels(row), [["Product type"], ["Variables"]], "undated products have no date line");
  }
  assert.equal(fact(closed, "Variables").value, "Precipitation rate");
  assert.equal(fact(closed, "Product type").differs, false);
});
