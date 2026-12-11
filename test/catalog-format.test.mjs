import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const {
  abbreviateDuration,
  datasetFacts,
  modelDatasetGroups,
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

const fact = (row, key) => row.facts.find((item) => item.key === key);
const emphasized = (row) => row.facts.filter((item) => item.differs).map((item) => item.key);

test("comparison ignores equivalent units, absent values and retired variants while flagging real differences", () => {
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
  assert.equal(fact(archive, "reach").value, fact(virtual, "reach").value);
  assert.equal(fact(archive, "forecastSteps").value, fact(virtual, "forecastSteps").value);
  assert.match(fact(archive, "grid").value, /0–240h.*0\.25°.*246–840h.*0\.5°/);
  assert.match(fact(virtual, "runCadence").value, /00 UTC only/);
  assert.deepEqual(emphasized(archive), ["grid", "runCadence", "archiveStart", "variables", "access"]);
  assert.deepEqual(emphasized(virtual), emphasized(archive));
  assert.deepEqual(emphasized(historical), ["grid", "archiveStart", "access"]);
  assert.equal(fact(historical, "variables"), undefined);
  assert.equal(fact(historical, "reach"), undefined);
  assert.equal(fact(historical, "runCadence"), undefined);
  assert.equal(fact(historical, "analysisCadence").differs, false);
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
  assert.equal(fact(groups.other[0], "analysisCadence"), undefined);
  assert.equal(fact(groups.forecast[0], "reach").differs, false);
  assert.equal(fact(groups.forecast[0], "grid").differs, false);
  assert.equal(fact(groups.forecast[1], "reach"), undefined);
  assert.deepEqual(emphasized(modelDatasetGroups([withReach]).forecast[0]), []);
});
