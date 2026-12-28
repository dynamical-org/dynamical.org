import assert from "node:assert/strict";
import test from "node:test";
import { activeDelays, duration } from "../public/source-delays.mjs";

const generated_at = "2026-12-28T12:00:00Z";
const now = Date.parse(generated_at);
const model = {
  model_id: "example",
  label: "Example",
  oldest_init: "2026-12-27T00:00:00+00:00",
  normal_at: "2026-12-27T12:00:00.000000+00:00",
  started_at: "2026-12-27T14:00:00Z",
  dataset_ids: ["example-forecast"],
};

test("an expired or implausibly future snapshot cannot give an all-clear", () => {
  const empty = { generated_at, delays: [] };
  assert.ok(activeDelays(empty, now + 600_000));
  assert.equal(activeDelays(empty, now + 600_001), null);
  assert.equal(activeDelays(empty, now - 300_001), null);
});

test("one unusable catalog link or duplicate model invalidates the whole count", () => {
  const other = { ...model, model_id: "other" };
  for (const delay of [
    { ...model, dataset_ids: ["other-forecast"] },
    other,
    { ...other, dataset_ids: ["../about"] },
    { ...other, dataset_ids: [] },
  ]) {
    assert.equal(activeDelays({ generated_at, delays: [model, delay] }, now), null);
  }
});

test("a missing UTC offset or impossible arrival time cannot produce a delay", () => {
  for (const normal_at of ["2026-12-27T12:00:00", "2026-11-31T12:00:00Z", "2026-12-28T13:00:00Z"]) {
    assert.equal(activeDelays({ generated_at, delays: [{ ...model, normal_at }] }, now), null);
  }
});

test("the clock switches from whole hours to whole days at 24 hours past normal", () => {
  assert.ok(activeDelays({ generated_at, delays: [model] }, now));
  const elapsed = normal => Number.parseInt(duration(generated_at, normal), 10);
  assert.equal(elapsed("2026-12-27T12:00:01Z"), 23);
  assert.equal(elapsed(model.normal_at), 1);
  assert.equal(elapsed("2026-12-26T12:00:01Z"), 1);
  assert.equal(elapsed("2026-12-26T12:00:00Z"), 2);
});

test("an ancient normal arrival invalidates the snapshot without imposing a minimum delay", () => {
  const oldest_init = "0001-01-01T00:00:00Z";
  const snapshot = normal_at => ({ generated_at, delays: [{ ...model, oldest_init, normal_at }] });
  assert.equal(activeDelays(snapshot(oldest_init), now), null);
  assert.equal(activeDelays(snapshot("2025-12-28T11:59:59Z"), now), null);
  assert.ok(activeDelays(snapshot("2025-12-28T12:00:00Z"), now));
  assert.ok(activeDelays(snapshot("2026-12-28T11:30:00Z"), now));
});
