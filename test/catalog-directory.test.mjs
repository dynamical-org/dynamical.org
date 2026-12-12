import assert from "node:assert/strict";
import test from "node:test";
import directory from "../lib/catalog-directory.js";

const { forecastType, reachBand, spacingBand } = directory;

test("the 3-day and 16-day maxima stay in their inclusive reach bands", () => {
  const day = 86400;
  assert.equal(reachBand(3 * day), "short");
  assert.equal(reachBand(3 * day + 1), "medium");
  assert.equal(reachBand(16 * day), "medium");
  assert.equal(reachBand(16 * day + 1), "extended");
  assert.equal(reachBand(null), null);
});

test("both spacing cutoffs are intermediate in each native unit", () => {
  for (const [unit, values] of [
    ["°", [0.099, 0.1, 0.25, 0.251]],
    ["km", [9.99, 10, 25, 25.01]],
  ]) {
    assert.deepEqual(values.map((amount) => spacingBand({ amount, unit })),
      ["fine", "intermediate", "intermediate", "coarse"]);
  }
});

test("a statistic axis alone or an undocumented run does not imply a forecast type", () => {
  const dimensions = [{ name: "init_time" }, { name: "lead_time" }];
  const statistic = { name: "statistic", values: ["mean", "p90"] };
  assert.equal(forecastType({ dimensions }, "forecast"), null);
  assert.equal(forecastType({ model_id: "noaa-gfs", dimensions: [{ name: "lead_time" }] }, "forecast"), null);
  assert.equal(forecastType({ dimensions: [...dimensions, statistic] }, "forecast"), null);
  assert.equal(forecastType({
    model_id: "noaa-gfs",
    dimensions: [...dimensions, statistic],
  }, "forecast"), null);
  assert.equal(forecastType({
    dimensions: [...dimensions, statistic],
    description_summary: "The mean and 90th percentile come from the ensemble.",
  }, "forecast"), "statistics");
  assert.equal(forecastType({
    dimensions,
    description_summary: "The mean and 90th percentile come from the ensemble.",
  }, "forecast"), null);
  assert.equal(forecastType({
    dimensions: [...dimensions, { name: "ensemble_member" }],
  }, "analysis"), null);
});
