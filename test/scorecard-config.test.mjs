import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const SCORECARD_JS = new URL("../public/scorecard.js", import.meta.url);

// scorecard.js is browser ESM served as a static asset, so it is not reachable by
// a bare `import` from a CommonJS package. Its module scope is only constants and
// function declarations — the CDN imports live inside the render functions — so
// evaluating it as a data URL is side-effect free and gives us the real exports
// instead of a copy of them.
const {
  METRIC_CONFIG,
  compareForecasts,
  encodedWindowValues,
  metricKey,
  metricSelection,
  initDB,
  modelCoversRegion,
  rankWithinLead,
  scoreDistance,
} = await import(
  `data:text/javascript,${encodeURIComponent(readFileSync(SCORECARD_JS, "utf8"))}`
);

test("HRDPS is excluded from country plots", () => {
  assert.equal(modelCoversRegion("ECCC HRDPS"), false);
  assert.equal(modelCoversRegion("ECCC HRDPS", { scope: "country", stateAbbr: "NY" }), false);
  assert.equal(modelCoversRegion("NOAA GFS"), true);
});

test("HRDPS state coverage requires the whole state, not just some stations", () => {
  for (const stateAbbr of ["IN", "OR", "VA", "NY", "DC"]) {
    assert.equal(modelCoversRegion("ECCC HRDPS", { scope: "state", stateAbbr }), true);
  }
  for (const stateAbbr of ["IL", "AK", "WY", "NC", "CA", undefined]) {
    assert.equal(modelCoversRegion("ECCC HRDPS", { scope: "state", stateAbbr }), false);
  }
  assert.equal(modelCoversRegion("NOAA GFS", { scope: "state", stateAbbr: "IL" }), true);
});

test("HRDPS keeps the scorer's one-cell tolerance in both rotated grid directions", () => {
  // Inverse-projected with the CF mapping: y just below the southern edge,
  // then x just beyond the western edge, each inside and outside one cell.
  for (const [latitude, longitude, covered] of [
    [41.59648, -114.694858, true],
    [41.58148, -114.694858, false],
    [51.3662953, -138.9139391, true],
    [51.3629792, -138.9290493, false],
  ]) {
    assert.equal(modelCoversRegion("ECCC HRDPS", { scope: "station", latitude, longitude }), covered);
  }
});

test("CONUS models are excluded in Alaska and territories at state and station scope", () => {
  for (const scope of ["state", "station"]) {
    for (const stateAbbr of ["AK", "PR", "GU"]) {
      assert.equal(modelCoversRegion("NOAA HRRR", { scope, stateAbbr }), false);
      assert.equal(modelCoversRegion("NOAA GFS", { scope, stateAbbr }), true);
    }
    assert.equal(modelCoversRegion("NOAA HRRR", { scope, stateAbbr: "WA" }), true);
  }
});

const rows = (lead, values) =>
  Object.entries(values).map(([model, value]) => ({
    lead_time_days: lead,
    model,
    value,
  }));

// Each model's rank at one lead; a missing value maps to null.
const ranksAt = (ranked, lead) =>
  Object.fromEntries(
    ranked.filter((r) => r.lead_time_days === lead).map((r) => [r.model, r.rank]),
  );

test("errors rank lowest first", () => {
  const ranked = rankWithinLead(
    rows(0, { "NOAA GFS": 2.4, "NOAA HRRR": 1.8, "ECMWF IFS ENS": 2.0, "NOAA GEFS": 2.6 }),
    METRIC_CONFIG.RMSE,
  );
  assert.deepEqual(ranksAt(ranked, 0), {
    "NOAA GFS": 3,
    "NOAA HRRR": 1,
    "ECMWF IFS ENS": 2,
    "NOAA GEFS": 4,
  });
});

test("skill scores rank highest first, negative scores included", () => {
  const ranked = rankWithinLead(
    rows(0, { "NOAA GFS": -0.05, "NOAA HRRR": 0.3, "ECMWF IFS ENS": 0.01 }),
    METRIC_CONFIG.ETS,
  );
  assert.deepEqual(ranksAt(ranked, 0), { "NOAA GFS": 3, "NOAA HRRR": 1, "ECMWF IFS ENS": 2 });
  // A lead where every model has negative skill still ranks them.
  const negative = rankWithinLead(
    rows(0, { "NOAA GFS": -0.05, "NOAA HRRR": -0.3 }),
    METRIC_CONFIG.HSS,
  );
  assert.deepEqual(ranksAt(negative, 0), { "NOAA GFS": 1, "NOAA HRRR": 2 });
});

test("bias ranks closest to zero first, whatever its sign", () => {
  const ranked = rankWithinLead(
    rows(0, { "NOAA GFS": -0.5, "NOAA HRRR": 0.3, "ECMWF IFS ENS": -0.1, "NOAA GEFS": 0 }),
    METRIC_CONFIG.Bias,
  );
  // A perfect zero is a real score, not a missing one.
  assert.deepEqual(ranksAt(ranked, 0), {
    "NOAA GFS": 4,
    "NOAA HRRR": 3,
    "ECMWF IFS ENS": 2,
    "NOAA GEFS": 1,
  });
});

test("frequency bias ranks closest to one first, on either side of it", () => {
  const ranked = rankWithinLead(
    rows(0, { "NOAA GFS": 0.5, "NOAA HRRR": 1.2, "ECMWF IFS ENS": 0.9, "NOAA GEFS": 2 }),
    METRIC_CONFIG.FrequencyBias,
  );
  // |0.5 − 1| beats |2 − 1|: the distance is linear, not a ratio.
  assert.deepEqual(ranksAt(ranked, 0), {
    "NOAA GFS": 3,
    "NOAA HRRR": 2,
    "ECMWF IFS ENS": 1,
    "NOAA GEFS": 4,
  });
});

test("each lead is ranked on its own", () => {
  const ranked = rankWithinLead(
    [
      ...rows(0, { "NOAA GFS": 1, "ECMWF IFS ENS": 2, "NOAA HRRR": 3 }),
      ...rows(5, { "NOAA GFS": 4, "ECMWF IFS ENS": 3 }),
    ],
    METRIC_CONFIG.MAE,
  );
  assert.deepEqual(ranksAt(ranked, 0), { "NOAA GFS": 1, "ECMWF IFS ENS": 2, "NOAA HRRR": 3 });
  assert.deepEqual(ranksAt(ranked, 5), { "NOAA GFS": 2, "ECMWF IFS ENS": 1 });
});

test("tied scores share a rank and the next rank skips", () => {
  const twoPairs = rankWithinLead(
    rows(0, { A: 1, B: 1, C: 2, D: 2, E: 3 }),
    METRIC_CONFIG.RMSE,
  );
  assert.deepEqual(ranksAt(twoPairs, 0), { A: 1, B: 1, C: 3, D: 3, E: 5 });
  const all = rankWithinLead(rows(0, { A: 1.7, B: 1.7, C: 1.7 }), METRIC_CONFIG.RMSE);
  assert.deepEqual(ranksAt(all, 0), { A: 1, B: 1, C: 1 });
  const bias = rankWithinLead(rows(0, { A: 0.2, B: -0.2, C: 0.3 }), METRIC_CONFIG.Bias);
  assert.deepEqual(ranksAt(bias, 0), { A: 1, B: 1, C: 3 });
  const fb = rankWithinLead(rows(0, { A: 0.5, B: 1.5, C: 2 }), METRIC_CONFIG.FrequencyBias);
  assert.deepEqual(ranksAt(fb, 0), { A: 1, B: 1, C: 3 });
  const nearTie = rankWithinLead(rows(0, { A: 0.9, B: 1.1 }), METRIC_CONFIG.FrequencyBias);
  assert.deepEqual(Object.values(ranksAt(nearTie, 0)), [1, 1]);
});

test("missing values are never ranked, in any direction", () => {
  for (const metric of ["RMSE", "ETS", "Bias", "FrequencyBias"]) {
    const cfg = METRIC_CONFIG[metric];
    for (const missing of [null, undefined, NaN, Infinity, -Infinity]) {
      assert.equal(scoreDistance(missing, cfg), Infinity, `${metric} ${missing}`);
    }
    // -Infinity would otherwise win RMSE and +Infinity would win ETS.
    const ranked = rankWithinLead(
      [
        ...rows(0, {
          "ECMWF IFS ENS": null,
          "NOAA GEFS": NaN,
          "NOAA GFS": 0.5,
          "NOAA HRRR": Infinity,
          "ECMWF AIFS ENS": -Infinity,
          "ECMWF AIFS Single": undefined,
        }),
        // A lead with no real score ranks nothing.
        ...rows(1, { "ECMWF IFS ENS": null, "NOAA GEFS": NaN, "NOAA HRRR": Infinity }),
      ],
      cfg,
    );
    assert.deepEqual(
      ranksAt(ranked, 0),
      {
        "ECMWF IFS ENS": null,
        "NOAA GEFS": null,
        "NOAA GFS": 1,
        "NOAA HRRR": null,
        "ECMWF AIFS ENS": null,
        "ECMWF AIFS Single": null,
      },
      metric,
    );
    assert.deepEqual(
      Object.values(ranksAt(ranked, 1)),
      [null, null, null],
      metric,
    );
  }
  assert.deepEqual(rankWithinLead([], METRIC_CONFIG.RMSE), []);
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

test("default choices read raw scores and calibration only applies to supported temperature metrics", () => {
  for (const [variable, choice, expected] of [
    ["temperature_2m", undefined, "RMSE"],
    ["precipitation_surface", undefined, "ETS"],
    ["temperature_2m", "RMSE_bc", "RMSE_bc"],
    ["temperature_2m", "MAE_bc", "MAE_bc"],
    ["temperature_2m", "CRPS_bc", "CRPS_bc"],
    ["temperature_2m", "Bias_bc", "RMSE"],
    ["precipitation_surface", "MAE_bc", "ETS"],
  ]) {
    const { metric, series } = metricSelection(variable, choice);
    assert.equal(metricKey(variable, metric, series), expected);
  }
});

test("scores that look equal share a rank and small precipitation scores still differ", () => {
  const rmse = rankWithinLead(rows(1, { A: 1.5303, B: 1.531, C: 1.5355 }), METRIC_CONFIG.RMSE);
  assert.deepEqual(ranksAt(rmse, 1), { A: 1, B: 1, C: 3 });
  const precip = rankWithinLead(
    rows(1, { A: 0.00001232, B: 0.00001234, C: 0.0000125 }),
    METRIC_CONFIG.MAE,
    "precipitation_surface",
  );
  assert.deepEqual(ranksAt(precip, 1), { A: 1, B: 1, C: 3 });
});

const IFS = "ECMWF IFS ENS";
const GFS = "NOAA GFS";
const GEFS = "NOAA GEFS";
const HRRR = "NOAA HRRR";
const HRDPS = "ECCC HRDPS";
const REFS = "NOAA REFS, virtual";
const TRAINED = "Google WeatherNext 3, 15 day, 0.05 degree, station-trained, virtual";
const score = (model, lead_time_days, value, stations) => ({ model, lead_time_days, value, stations });

test("a change of reference preserves order, computes signed differences and handles a missing reference", () => {
  const input = [
    score(IFS, 1, 2, 100), score(GFS, 1, 1.5, 100), score(GEFS, 1, 2.2, 94),
    score(GFS, 5, 3.7, 100), score(GEFS, 5, 3.5, 98),
  ];
  const options = { variable: "temperature_2m", metric: "RMSE", lead: 1 };
  const first = compareForecasts(input, options);
  const second = compareForecasts(input, { ...options, reference: GFS });
  for (const comparison of [first, second]) {
    assert.deepEqual(comparison.models.filter((m) => m.selected.rank).map((m) => m.name), [GFS, IFS, GEFS]);
  }
  assert.equal(first.models[0].selected.difference, -0.5);
  assert.ok(Math.abs(first.models[2].selected.difference - 0.2) < 1e-10);
  assert.equal(second.models[0].selected.difference, 0);
  assert.equal(second.models[1].selected.difference, 0.5);

  const later = compareForecasts(input, { ...options, lead: 5 });
  assert.equal(later.rule, null);
  assert.equal(later.models[0].selected.difference, null);
  assert.equal(later.models.find((model) => model.name === IFS).selected.state, "missing");
});

test("tied displayed scores have equal differences across a rounding boundary", () => {
  const input = [score(IFS, 1, 0.2751, 100), score(GFS, 1, 0.2749, 100), score(GEFS, 1, 0.2700, 100)];
  const { models } = compareForecasts(input, { variable: "precipitation_surface", metric: "ETS", lead: 1 });
  const gfs = models.find(({ name }) => name === GFS).selected;
  const gefs = models.find(({ name }) => name === GEFS).selected;
  assert.equal(gfs.rank, gefs.rank);
  assert.equal(gfs.difference, gefs.difference);
  assert.equal(gfs.difference.toFixed(2), "-0.01");
  assert.equal(gfs.value, 0.2749);
});

test("reference differences retain significant small precipitation changes", () => {
  const input = [score(IFS, 1, 0.00001232, 100), score(GFS, 1, 0.0000125, 100)];
  const { models } = compareForecasts(input, { variable: "precipitation_surface", metric: "MAE", lead: 1 });
  const gfs = models.find(({ name }) => name === GFS).selected;
  assert.equal(gfs.difference.toPrecision(3), "2.00e-7");
});

test("coverage uses the best covered visible score on each lead and preserves earlier counts", () => {
  const input = [
    score(GFS, 1, 3, 100), score(IFS, 1, 4, 96), score(HRRR, 1, 2, 97),
    score(GFS, 5, 3, 95), score(IFS, 5, 4, 93),
  ];
  const comparison = compareForecasts(input, { variable: "temperature_2m", metric: "RMSE", lead: 5 });
  const ifs = comparison.models.find((model) => model.name === IFS);
  const hrrr = comparison.models.find((model) => model.name === HRRR);
  assert.equal(ifs.selected.stations, 93);
  assert.equal(ifs.selected.lowCoverage, false);
  assert.equal(ifs.cells.get(1).stations, 96);
  assert.equal(ifs.cells.get(1).lowCoverage, true);
  assert.equal(hrrr.cells.get(1).lowCoverage, false);
  assert.equal(hrrr.selected.state, "horizon");
});

test("known horizons and domains explain different gaps while null scores remain missing", () => {
  const input = [
    score(HRRR, 1, 2, 85), score(HRRR, 5, null, 0), score(HRDPS, 1, 1, 25),
    score(GFS, 5, 3, 100), score(IFS, 5, null, 0),
  ];
  const comparison = compareForecasts(input, { variable: "temperature_2m", metric: "RMSE", lead: 5 });
  const model = (name) => comparison.models.find((m) => m.name === name);
  assert.equal(model(HRRR).selected.state, "horizon");
  assert.equal(model(IFS).selected.state, "missing");
  assert.equal(model(HRRR).cells.get(1).value, 2);
  assert.deepEqual(comparison.outOfDomain.map((m) => m.name), [HRDPS]);
});

test("CRPS excludes point and mean-only forecasts, and a target metric ranks without reference differences", () => {
  const input = [
    score(GFS, 1, 0.1, 100), score(REFS, 1, 0.2, 90), score(IFS, 1, 0.4, 100),
    score(GEFS, 1, 0.3, 100), score(TRAINED, 1, 0.05, 100),
  ];
  const crps = compareForecasts(input, { variable: "temperature_2m", metric: "CRPS", lead: 1 });
  assert.deepEqual(crps.models.filter((m) => m.selected.rank).map((m) => m.name), [GEFS, IFS]);
  assert.ok(crps.excluded.some((m) => m.name === REFS));
  assert.ok(crps.excluded.some((m) => m.name === GFS));

  const bias = compareForecasts(input, { variable: "temperature_2m", metric: "Bias", lead: 1, reference: IFS });
  assert.equal(bias.rule, 0);
  assert.equal(bias.models[0].name, TRAINED);
  assert.equal(bias.models[0].selected.difference, null);
});
