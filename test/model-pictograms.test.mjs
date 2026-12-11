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

test("converted forecast maxima dedupe and rank in order, with no bar for an isolated maximum", () => {
  const { forecasts } = modelPictograms(modelDatasetGroups([
    forecast("short", 10800, "seconds"),
    forecast("short-virtual", 180, "minutes"),
    forecast("long", 12, "hours"),
    forecast("a-day", 1, "day"),
    forecast("retired", 3, "days", { status: "deprecated" }),
    forecast("unscaled", 2, "runs", { forecast_domain: "Two model runs ahead" }),
    forecast("missing", null, "hours"),
  ]));
  assert.deepEqual(forecasts.bars.map(({ label }) => parseInt(label)), [3, 12, 24]);
  assert.ok(forecasts.bars.every(({ percent }, i, bars) => percent > (bars[i - 1]?.percent ?? 0)));
  assert.ok(forecasts.unscaled.includes("Two model runs ahead"));
  const single = modelPictograms(modelDatasetGroups([forecast("only", 2, "days")]));
  assert.equal(single.forecasts.bars[0].percent, null);
});

test("variants of one named domain share a map without joining disjoint or invalid bounds", () => {
  const { coverage } = modelPictograms(modelDatasetGroups([
    { spatial_domain: "Pacific", spatial_bbox: [170, -10, -160, 20] },
    { spatial_domain: "Pacific", spatial_bbox: [170, -10, -160, 20] },
    { spatial_domain: "  pacific ", spatial_bbox: [-45, 5, -20, 10] },
    { spatial_domain: "Offshore", spatial_bbox: [185, 10, 190, 20] },
  ]));
  const pacific = coverage.filter(({ label }) => label.toLowerCase() === "pacific");
  assert.equal(pacific.length, 1);
  const [leftEdge, island, rightEdge] = [...pacific[0].boxes].sort((a, b) => a.x - b.x);
  assert.ok(leftEdge.x + leftEdge.width < island.x && island.x + island.width < rightEdge.x);
  assert.equal(rightEdge.x + rightEdge.width, 180);
  assert.equal(leftEdge.x, 0);
  assert.equal(coverage.find(({ label }) => label === "Offshore").boxes.length, 0);
});

test("global cell centers reach the world frame while a latitude-limited domain stays inside it", () => {
  const { coverage } = modelPictograms(modelDatasetGroups([
    { spatial_domain: "Global", spatial_bbox: [-180, -90, 178.5, 90], spatial_resolution: "1.5 degrees (~165km)" },
    { spatial_domain: "global", spatial_bbox: [-179.25, -89.25, 179.25, 89.25], spatial_resolution: "1.5 degrees" },
    { spatial_domain: "Global land, 60N-60S", spatial_bbox: [-179.975, -59.975, 179.975, 59.975], spatial_resolution: "0.05 degrees" },
  ]));
  const world = coverage.find(({ label }) => label === "Global").boxes;
  assert.equal(world.length, 1);
  assert.equal(world[0].width, 180);
  const band = coverage.find(({ label }) => label.includes("60")).boxes[0];
  assert.ok(band.y > world[0].y && band.y + band.height < world[0].height);

  const decimalGrid = modelPictograms(modelDatasetGroups([
    { spatial_domain: "Global", spatial_bbox: [-180, -90, 179.89999999999998, 90], spatial_resolution: "0.1 degrees" },
  ]));
  assert.equal(decimalGrid.coverage[0].boxes[0].width, world[0].width);
});

const latLon = [
  { name: "latitude", units: "degree_north" },
  { name: "longitude", units: "degree_east" },
];

test("grid samples merge equal spacings while preserving dataset-specific lead ranges and unfamiliar labels", () => {
  const { grid } = modelPictograms(modelDatasetGroups([
    {
      title: "Changing grid",
      dimensions: latLon,
      spatial_resolution: "0-240 hours: 0.25 degrees (~20km), 246-840 hours: 0.5 degrees (~40km)",
    },
    { spatial_resolution: "0.5 degrees", dimensions: latLon },
    { spatial_resolution: "0–200 hours: variable mesh" },
  ]));
  assert.deepEqual(grid.samples.map(({ label }) => label), ["0.25°", "0.5°"]);
  assert.ok(grid.samples[0].pitch > 0 && grid.samples[0].pitch < grid.samples[1].pitch);
  const anotherModel = modelPictograms(modelDatasetGroups([
    { spatial_resolution: "0.1 degrees", dimensions: latLon },
    {
      spatial_resolution: "0.25 degrees",
      dimensions: [{ name: "x", units: "degree_east" }, { name: "y", units: "degree_north" }],
    },
  ])).grid;
  assert.equal(anotherModel.samples[1].pitch, grid.samples[0].pitch);
  const schedule = grid.transitions.find(({ dataset }) => dataset === "Changing grid");
  assert.match(schedule.ranges[0], /0\D+240\b.*0\.25°/);
  assert.match(schedule.ranges[1], /246\D+840\b.*0\.5°/);
  assert.ok(grid.unscaled.includes("0–200 hours: variable mesh"));
});

test("matching spacings on an indexed mesh, projected grid and unspecified grid remain distinct", () => {
  const { samples } = modelPictograms(modelDatasetGroups([
    { spatial_resolution: "3 km", dimensions: [{ name: "cell" }], description_summary: "Uses a triangular grid" },
    { spatial_resolution: "3 km", dimensions: [{ name: "x", units: "m" }, { name: "y", units: "m" }] },
    { spatial_resolution: "3 km", dimensions: [{ name: "row" }, { name: "column" }] },
  ])).grid;
  assert.equal(samples.length, 3);
  assert.ok(samples.some(({ qualifier }) => /triangular/.test(qualifier)));
  assert.ok(samples.some(({ qualifier }) => /projected/.test(qualifier)));
  assert.ok(samples.every(({ pitch }) => pitch === null));
});
