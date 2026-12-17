import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Load the browser module without downloading DuckDB or Plot.
const source = readFileSync(new URL("../public/scorecard.js", import.meta.url), "utf8");
const { formatScore, initDB, modelCoversRegion, scoreDistance, scoreDomain } = await import(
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

test("tiny signed rates and temperatures keep their sign without becoming zero", () => {
  for (const [value, unit] of [[-0.00000000062, "mm/s"], [0.0000314, "mm/s"], [-0.004, "°C"]]) {
    assert.equal(Math.sign(Number(formatScore(value, unit))), Math.sign(value));
  }
  assert.equal(Number(formatScore(0, "mm/s")), 0);
  assert.equal(Number(formatScore(567, "")), 567);
});

test("opposite sides of a displayed target tie even with floating point subtraction", () => {
  const frequencyBias = { direction: "target", perfect: 1 };
  assert.equal(scoreDistance(0.90, frequencyBias), scoreDistance(1.10, frequencyBias));
  assert.ok(scoreDistance(0.5, frequencyBias) < scoreDistance(2, frequencyBias));
  assert.ok(scoreDistance(0, { direction: "target", perfect: 0 }) <
    scoreDistance(-0.1, { direction: "target", perfect: 0 }));
  assert.equal(scoreDistance(null, frequencyBias), Infinity);
  assert.equal(scoreDistance(NaN, frequencyBias), Infinity);
});

test("dot domains contain perfect skill, symmetric signed bias and outlying frequency bias", () => {
  assert.deepEqual(scoreDomain([-0.3, -0.2, 0.1], { direction: "higher", perfect: 1 }), [-0.3, 1]);
  assert.deepEqual(scoreDomain([-0.002, 0.009], { direction: "target", perfect: 0 }), [-0.009, 0.009]);
  assert.deepEqual(scoreDomain([1.2, 567], { direction: "target", perfect: 1 }), [0, 567]);
  assert.deepEqual(scoreDomain([0], { direction: "lower", perfect: 0 }), [0, 1]);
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
