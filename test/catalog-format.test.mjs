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

const fact = (row, label) => row.facts.find((item) => item.label === label);

test("comparison flags differences within a section and ignores equivalent, absent and retired values", () => {
  const global = {
    spatial_domain: "Global",
    spatial_resolution: "0.25 degrees (~20km)",
    temporal_interval: ["2020-10-01T00:00:00Z", null],
    variable_count: 27,
    access_tags: [{ label: "time-optimized" }],
  };
  const forecasts = [
    {
      ...global,
      spatial_resolution: "0-240 hours: 0.25 degrees (~20km), 246-840 hours: 0.5 degrees (~40km)",
      forecast_domain: "Forecast lead time 0-840 hours (0-35 days) ahead",
      forecast_resolution: "Forecast step 6 hourly",
      time_resolution: "Forecasts initialized every 24 hours",
    },
    {
      ...global,
      spatial_resolution: "0.5 degrees (~40km)",
      forecast_domain: "Forecast lead time 0-840 hours ahead",
      forecast_resolution: "6 hours",
      time_resolution: "Forecasts initialized every 24 hours (00 UTC only)",
      variable_count: 268,
      access_tags: [{ label: "map-optimized" }, { label: "low-latency" }],
    },
    { ...global, status: "deprecated", forecast_domain: "0-960 hours", spatial_domain: "Europe" },
  ];
  const analysis = {
    ...global,
    dimensions: [{ name: "time" }],
    time_resolution: "3.0 hours",
    temporal_interval: ["2000-01-01T00:00:00Z", null],
    variable_count: null,
  };

  const groups = modelDatasetGroups([...forecasts, analysis]);
  const [archive, virtual] = groups.forecast;
  const [historical] = groups.analysis;
  assert.equal(groups.forecast.length, 2);
  assert.equal(fact(archive, "Forecast reach").value, fact(virtual, "Forecast reach").value);
  assert.equal(fact(archive, "Forecast steps").value, fact(virtual, "Forecast steps").value);
  assert.match(fact(archive, "Grid spacing").value, /0–240h.*0\.25°.*246–840h.*0\.5°/);
  assert.match(fact(virtual, "Run cadence").value, /00 UTC only/);
  for (const row of [archive, virtual]) {
    for (const label of ["Grid spacing", "Run cadence", "Variables", "Access pattern"]) {
      assert.equal(fact(row, label).differs, true, label);
    }
    for (const label of ["Coverage", "Archive start", "Forecast reach", "Forecast steps"]) {
      assert.equal(fact(row, label).differs, false, label);
    }
  }
  assert.ok(historical.facts.every(({ differs }) => !differs));
  assert.equal(fact(historical, "Variables"), undefined);
  assert.equal(fact(historical, "Forecast reach"), undefined);
  assert.equal(fact(historical, "Run cadence"), undefined);
});

test("reach uses hours for comparable ranges and retains minute starts and conflicting qualifiers", () => {
  const inputs = [
    "Forecast lead time 0-18 hours ahead",
    "Forecast lead time 0-2 days ahead",
    "Forecast lead time 0-48 hours (0-2 days) ahead",
    "Forecast lead time 0-48 hours (0-3 days) ahead",
    "Forecast lead time 6-360 hours (0.25-15 days) ahead",
    "Forecast lead time 15 minutes to 18 hours ahead",
    "Forecast lead time 0-1.1 days ahead",
  ];
  const { forecast } = modelDatasetGroups(inputs.map((forecast_domain) => ({ forecast_domain })));
  const reaches = forecast.map((row) => fact(row, "Forecast reach").value);

  assert.deepEqual(reaches, ["0–18 h", "0–48 h", "0–48 h", "0–48 h (0–3 days)", "6–360 h", "15m to 18h", "0–26.4 h"]);
});

test("comparing coverage ignores capitalization and whitespace", () => {
  const { forecast } = modelDatasetGroups([
    { forecast_domain: "0-18 hours", spatial_domain: "Global land" },
    { forecast_domain: "0-18 hours", spatial_domain: "GLOBAL land" },
    { forecast_domain: "0-18 hours", spatial_domain: "Global  land" },
  ]);

  for (const row of forecast) {
    assert.equal(fact(row, "Coverage").differs, false);
  }
});

test("a forecast with missing reach remains a forecast, and one known value stays unbolded", () => {
  const withReach = {
    forecast_domain: "Forecast lead time 0-120 hours ahead",
    spatial_domain: "Europe",
    spatial_resolution: "6.5 km",
  };
  const missingReach = {
    dimensions: [{ name: "init_time" }, { name: "lead_time" }],
    spatial_domain: "Europe",
  };
  const unclassified = { time_resolution: "6 hours" };
  const groups = modelDatasetGroups([withReach, missingReach, unclassified]);

  assert.equal(groups.forecast.length, 2);
  assert.equal(groups.analysis.length, 0);
  assert.equal(groups.other.length, 1);
  assert.equal(fact(groups.other[0], "Analysis cadence"), undefined);
  assert.equal(fact(groups.forecast[0], "Forecast reach").differs, false);
  assert.equal(fact(groups.forecast[0], "Grid spacing").differs, false);
  assert.equal(fact(groups.forecast[1], "Forecast reach"), undefined);
  assert.ok(modelDatasetGroups([withReach]).forecast[0].facts.every(({ differs }) => !differs));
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
