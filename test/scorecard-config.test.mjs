import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Load the browser module without downloading DuckDB or Plot.
const source = readFileSync(new URL("../public/scorecard.js", import.meta.url), "utf8");
const { formatScore, initDB, modelCoversRegion } = await import(
  `data:text/javascript,${encodeURIComponent(source)}`
);

test("whole-state HRDPS coverage and individual stations use different boundaries", () => {
  const model = "ECCC HRDPS";
  assert.equal(modelCoversRegion(model), false);
  assert.equal(modelCoversRegion(model, { scope: "state", stateAbbr: "WA" }), true);
  assert.equal(modelCoversRegion(model, { scope: "state", stateAbbr: "IL" }), false);
  assert.equal(modelCoversRegion(model, {
    scope: "station", stateAbbr: "IL", latitude: 41.98, longitude: -87.9,
  }), true);
  assert.equal(modelCoversRegion(model, {
    scope: "station", stateAbbr: "TX", latitude: 30.19, longitude: -97.67,
  }), false);
  assert.equal(modelCoversRegion("NOAA HRRR", { scope: "state", stateAbbr: "AK" }), false);
  assert.equal(modelCoversRegion("NOAA GFS", { scope: "state", stateAbbr: "AK" }), true);
});

test("scores below the printed step preserve the distinction between magnitude, sign and zero", () => {
  assert.equal(formatScore(-0.000000002, 4, true), "−<0.0001");
  assert.equal(formatScore(0.000049, 4, true), "+<0.0001");
  assert.equal(formatScore(-0, 4, true), "0.0000");
  assert.equal(formatScore(0.000049, 3, false, { direction: "lower" }), "<0.001");
  assert.equal(formatScore(-2.220446e-16, 3, false, { direction: "higher" }), "0.000");
});

test("a browser without WebAssembly gets a catchable error before loading DuckDB", async () => {
  const original = globalThis.WebAssembly;
  delete globalThis.WebAssembly;
  try {
    await assert.rejects(initDB(), /WebAssembly/);
  } finally {
    globalThis.WebAssembly = original;
  }
});
