import assert from "node:assert/strict";
import test from "node:test";
import { activeDelays } from "../public/source-delays.mjs";

const generated_at = "2026-12-28T12:00:00Z";
const now = Date.parse(generated_at);
const model = {
  model_id: "example",
  label: "Example",
  oldest_init: "2026-12-27T00:00:00+00:00",
  normal_at: "2026-12-27T12:00:00.000000+00:00",
  waiting_count: 1,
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

test("a valid count with unknown last arrival is still an active delay", () => {
  assert.ok(activeDelays({ generated_at, delays: [model] }, now));
});

test("an invalid run count makes the snapshot unavailable", () => {
  for (const waiting_count of [undefined, null, 0, -1, 1.5, "2", Number.MAX_SAFE_INTEGER + 1]) {
    const delay = { ...model, waiting_count };
    assert.equal(activeDelays({ generated_at, delays: [delay] }, now), null, String(waiting_count));
  }
});

test("a last arrival must be a real UTC initialization strictly before the gap", () => {
  for (const last_arrived_init of [
    null,
    "2026-11-31T23:30:00Z",
    "2026-12-26T23:30:00-01:00",
    "2026-12-27T00:00:00Z",
    "2026-12-27T01:00:00Z",
  ]) {
    const delay = { ...model, last_arrived_init };
    assert.equal(activeDelays({ generated_at, delays: [delay] }, now), null, String(last_arrived_init));
  }
});

test("an ancient normal arrival invalidates the snapshot without imposing a minimum delay", () => {
  const oldest_init = "0001-01-01T00:00:00Z";
  const snapshot = normal_at => ({ generated_at, delays: [{ ...model, oldest_init, normal_at }] });
  assert.equal(activeDelays(snapshot(oldest_init), now), null);
  assert.equal(activeDelays(snapshot("2025-12-28T11:59:59Z"), now), null);
  assert.ok(activeDelays(snapshot("2025-12-28T12:00:00Z"), now));
  assert.ok(activeDelays(snapshot("2026-12-28T11:30:00Z"), now));
});
