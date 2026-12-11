import assert from "node:assert/strict";
import test from "node:test";
import { modelDatasetGroups } from "../lib/catalog-format.js";
import { modelPictograms } from "../lib/model-pictograms.js";

function forecast(id, max, units, extra = {}) {
  return {
    id,
    dimensions: [{ name: "lead_time", units, statistics_approximate: { max } }],
    ...extra,
  };
}

test("forecast bars share a time scale, merge equivalent maxima and exclude retired products", () => {
  const { forecasts } = modelPictograms(modelDatasetGroups([
    forecast("short", 10800, "seconds"),
    forecast("short-virtual", 180, "minutes"),
    forecast("long", 12, "hours"),
    forecast("a-day", 1, "day"),
    forecast("retired", 3, "days", { status: "deprecated" }),
    forecast("unscaled", 2, "runs", { forecast_domain: "Two model runs ahead" }),
    forecast("missing", null, "hours"),
  ]));
  assert.deepEqual(forecasts.bars.map(({ label }) => label), ["3 h", "12 h", "24 h"]);
  assert.deepEqual(forecasts.bars.map(({ percent }) => percent), [12.5, 50, 100]);
  assert.ok(forecasts.unscaled.includes("Two model runs ahead"));
});

test("wrapped domain bounds cover both edges without drawing an invalid envelope", () => {
  const { coverage } = modelPictograms(modelDatasetGroups([
    { spatial_domain: "Pacific", spatial_bbox: [170, -10, -160, 20] },
    { spatial_domain: "Pacific", spatial_bbox: [170, -10, -160, 20] },
    { spatial_domain: "Offshore", spatial_bbox: [185, 10, 190, 20] },
  ]));
  const pacific = coverage.filter(({ label }) => label === "Pacific");
  assert.equal(pacific.length, 1);
  const [rightEdge, leftEdge] = pacific[0].boxes;
  assert.equal(rightEdge.x + rightEdge.width, 180);
  assert.equal(leftEdge.x, 0);
  assert.equal(rightEdge.width + leftEdge.width, 15);
  assert.equal(coverage.find(({ label }) => label === "Offshore").boxes.length, 0);
});

test("grid samples merge equal spacings while preserving dataset-specific lead ranges and unfamiliar labels", () => {
  const { grid } = modelPictograms(modelDatasetGroups([
    forecast("range", 840, "hours", {
      title: "Changing grid",
      spatial_resolution: "0-240 hours: 0.25 degrees (~20km), 246-840 hours: 0.5 degrees (~40km)",
    }),
    forecast("fixed", 384, "hours", { spatial_resolution: "0.5 degrees" }),
    forecast("unfamiliar", 200, "hours", { spatial_resolution: "0–200 hours: variable mesh" }),
  ]));
  assert.deepEqual(grid.samples.map(({ label }) => label), ["0.25°", "0.5°"]);
  assert.equal(grid.samples[0].pitch * 2, grid.samples[1].pitch);
  const schedule = grid.transitions.find(({ dataset }) => dataset === "Changing grid");
  assert.deepEqual(schedule.ranges, ["0–240 h · 0.25°", "246–840 h · 0.5°"]);
  assert.ok(grid.unscaled.includes("0–200 hours: variable mesh"));
});
