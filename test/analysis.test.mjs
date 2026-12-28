import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  lanesFor,
  sourceHref,
  stepClumps,
  summaryOf,
  validateAnalysis,
} from "../public/analysis.mjs";
import { agencyHealth } from "../public/status-health.mjs";

// Verbatim wxopticon golden_analysis.json from ab8fd76.
const golden = JSON.parse(readFileSync(new URL("./fixtures/analysis.json", import.meta.url)));
const edge = JSON.parse(readFileSync(new URL("./fixtures/analysis-edge.json", import.meta.url)));
const example = edge.groups[0].products[0];

test("accepts published analysis snapshots, including an empty catalog", () => {
  assert.doesNotThrow(() => validateAnalysis(golden));
  assert.doesNotThrow(() => validateAnalysis(edge));
  assert.doesNotThrow(() => validateAnalysis({ ...golden, groups: [] }));
});

test("summarizes an outstanding step while its lag baseline is pending with no counts", () => {
  const snapshot = structuredClone(edge);
  const [product] = snapshot.groups[0].products;
  product.stats.lag_behind_source.sample_step_count = null;
  product.stats.lag_behind_source.sample_day_count = null;

  const [group] = validateAnalysis(snapshot).groups;
  assert.equal(summaryOf(group.products[0]).outstanding.validTime, "2026-01-02T01:30:00Z");
});

test("summarizes an outstanding step without a latency baseline", () => {
  const snapshot = structuredClone(edge);
  const [product] = snapshot.groups[0].products;
  product.stats.latency = null;

  const [group] = validateAnalysis(snapshot).groups;
  assert.equal(summaryOf(group.products[0]).outstanding.validTime, "2026-01-02T01:30:00Z");
});

for (const [name, change] of [
  ["advisories with missing or differently typed fields", (snapshot) => {
    snapshot.advisories.push({ agency: "example", title: null }, { agency: 1 }, null);
  }],
  ["ids containing dots and colons", (_, group, product) => {
    group.id = "example.group";
    product.id = "example:analysis";
    product.source.id = "example.forecast";
  }],
  ["an empty group", (_, group) => { group.products = []; }],
  ["a null source page", (_, __, product) => { product.source.page = null; }],
  ["an unfamiliar source page", (_, __, product) => { product.source.page = "future"; }],
  ["an unfamiliar run time", (_, __, product) => { product.recent_steps[0].run_time = 123; }],
  ["a history beyond 96 steps", (_, __, product) => {
    const first = product.recent_steps[0];
    product.recent_steps.unshift(...Array.from({ length: 96 }, (_, index) => ({
      ...first,
      valid_time: new Date(Date.parse(first.valid_time) - (96 - index) * 1_800_000).toISOString(),
    })));
  }],
]) {
  test(`accepts ${name} without discarding the snapshot`, () => {
    const snapshot = structuredClone(edge);
    const [group] = snapshot.groups;
    change(snapshot, group, group.products[0]);
    assert.doesNotThrow(() => validateAnalysis(snapshot));
  });
}

for (const [name, change] of [
  ["an unsupported payload version", (snapshot) => { snapshot.v = 2; }],
  ["a non-array advisory list", (snapshot) => { snapshot.advisories = null; }],
  ["an empty id", (_, product) => { product.id = ""; }],
  ["a non-analysis product", (_, product) => { product.kind = "forecast"; }],
  ["a zero cadence", (_, product) => { product.cadence_minutes = 0; }],
  ["an unknown step status", (_, __, steps) => { steps[0].status = "waiting"; }],
  ["an unknown timing verdict", (_, __, steps) => { steps[0].timing = "early"; }],
  ["an invalid valid time", (_, __, steps) => { steps[0].valid_time = "yesterday"; }],
  ["a nonnumeric latency", (_, __, steps) => { steps[0].latency_s = "60"; }],
  ["out-of-order valid times", (_, __, steps) => { steps.reverse(); }],
]) {
  test(`rejects ${name}`, () => {
    const snapshot = structuredClone(edge);
    const [product] = snapshot.groups[0].products;
    change(snapshot, product, product.recent_steps);
    assert.throws(() => validateAnalysis(snapshot), TypeError);
  });
}

// Also a UTC boundary for the three-day lanes of 180-minute steps.
const midnight = Date.parse("2026-01-01T00:00:00Z");
function stepAt(minutes) {
  return { valid_time: new Date(midnight + minutes * 60_000).toISOString() };
}

test("anchors 96 hourly and quarter-hour steps to UTC day and six-hour lanes", () => {
  for (const cadence of [60, 15]) {
    const steps = Array.from({ length: 96 }, (_, index) => stepAt(index * cadence));
    const lanes = lanesFor(steps, cadence);
    assert.equal(lanes.length, 4);
    lanes.forEach(({ start, slots }, index) => {
      assert.equal(start, midnight + index * 24 * cadence * 60_000);
      assert.equal(slots[0], steps[index * 24]);
      assert.equal(slots[23], steps[index * 24 + 23]);
    });
  }
});

for (const cadence of [180, 60, 30, 15]) {
  test(`drops a partial first lane without losing the filling lane at ${cadence}-minute cadence`, () => {
    const steps = Array.from({ length: 26 }, (_, i) => stepAt((i - 1) * cadence));
    const lanes = lanesFor(steps, cadence);
    assert.equal(lanes.length, 2);
    assert.deepEqual(lanes[0].slots, steps.slice(1, 25));
    assert.equal(lanes[1].slots[0], steps.at(-1));
    assert.equal(lanes[1].slots[1], undefined);
  });
}

test("keeps a partial lane when it is the only history", () => {
  const steps = [stepAt(22 * 60), stepAt(23 * 60)];
  const lanes = lanesFor(steps, 60);
  assert.equal(lanes.length, 1);
  assert.equal(lanes[0].start, midnight);
  assert.equal(lanes[0].slots[22], steps[0]);
  assert.equal(lanes[0].slots[23], steps[1]);
});

test("keeps a real gap and a later-starting sibling aligned after trimming", () => {
  const steps = [stepAt(-60), stepAt(0), stepAt(120), stepAt(1440)];
  const bounds = [Date.parse(steps[0].valid_time), Date.parse(steps.at(-1).valid_time)];
  const lanes = lanesFor(steps, 60, bounds);
  const sibling = lanesFor(steps.slice(2), 60, bounds);
  assert.equal(lanes[0].start, midnight);
  assert.equal(lanes[0].slots[0], steps[1]);
  assert.equal(lanes[0].slots[1], undefined);
  assert.equal(sibling[0].slots[0], undefined);
  assert.equal(sibling[0].start, midnight);
  assert.equal(sibling[0].slots[2], lanes[0].slots[2]);
  assert.equal(sibling[1].slots[0], steps[3]);
});

test("groups consecutive steps from one run and keeps steps without run times separate", () => {
  const steps = example.recent_steps;
  assert.deepEqual(stepClumps(steps), [steps.slice(0, 2), [steps[2]], [steps[3]]]);
  assert.deepEqual(stepClumps(golden.groups[0].products[0].recent_steps.slice(0, 2)).map((run) => run.length), [1, 1]);
  assert.deepEqual(stepClumps([steps[0], steps[2], steps[1]]).map((run) => run.length), [1, 1, 1]);
});

test("keeps adjacent steps with the same invalid run time in separate clumps", () => {
  const steps = example.recent_steps.slice(0, 2).map((step) => ({ ...step, run_time: "unknown" }));
  assert.deepEqual(stepClumps(steps).map((run) => run.length), [1, 1]);
});

test("shows the oldest outstanding step ahead of the next schedule and uses published due times", () => {
  const [upstream, downstream] = golden.groups[0].products;
  const latestUpstream = summaryOf(upstream).latest;
  assert.equal(latestUpstream.validTime, upstream.latest.valid_time);
  assert.equal(latestUpstream.seconds, 1500);
  const precise = structuredClone(upstream);
  precise.recent_steps.find(({ valid_time }) => valid_time === upstream.latest.valid_time).latency_s = 1500.75;
  assert.equal(summaryOf(precise).latest.seconds, 1500.75);
  assert.equal(summaryOf({ ...upstream, recent_steps: [] }).latest.seconds, 1500);
  assert.equal(summaryOf(downstream).latest.seconds, 40);
  assert.equal(summaryOf(example).latest, null);
  const { outstanding, next } = summaryOf(example);
  assert.equal(outstanding.validTime, example.recent_steps[2].valid_time);
  assert.equal(outstanding.state, "processing");
  assert.equal(outstanding.timing, "on_time");
  assert.equal(outstanding.dueAt, example.recent_steps[2].due_at);
  assert.equal(next, null);
  const withoutDue = { ...example, recent_steps: example.recent_steps.slice(-1) };
  assert.equal(summaryOf(withoutDue).outstanding.state, "waiting on source");
  assert.equal(summaryOf(withoutDue).outstanding.dueAt, null);
  assert.equal(summaryOf(withoutDue).outstanding.timing, "delayed");
  assert.equal(summaryOf(downstream).outstanding.dueAt, "2026-12-02T20:30:06Z");
  const finished = { ...example, recent_steps: example.recent_steps.slice(0, 2) };
  assert.equal(summaryOf(finished).next, example.next);
  assert.equal(summaryOf(finished).outstanding, null);
});

test("reports publication status for a Dynamical dataset without an upstream row", () => {
  const pending = example.recent_steps.at(-1);
  const product = { ...example, source: null, recent_steps: [pending] };
  assert.equal(summaryOf(product).outstanding.state, "not yet published");
  product.recent_steps = [{ ...pending, status: "in_flight" }];
  assert.equal(summaryOf(product).outstanding.state, "in flight");
});

test("links sources to the row on their published page and leaves unknown pages unlinked", () => {
  const source = golden.groups[0].products[1].source;
  assert.equal(sourceHref(source), "#analysis-product-external-noaa-rtma-aws");
  assert.equal(sourceHref(example.source), "/status/pipeline/#pipeline-product-example-forecast");
  assert.equal(sourceHref({ ...source, page: "future" }), null);
  assert.equal(sourceHref({ ...source, page: null }), null);
});

test("analysis health uses its supplied label for nominal, advisory, and unavailable states", () => {
  for (const advisories of [[], edge.advisories, null]) {
    const defaultHealth = agencyHealth(advisories);
    assert.equal(defaultHealth.label, "upstream forecast sources");
    const analysisHealth = agencyHealth(advisories, "upstream analysis sources");
    assert.equal(analysisHealth.label, "upstream analysis sources");
    assert.equal(analysisHealth.state, defaultHealth.state);
    assert.equal(analysisHealth.value, defaultHealth.value);
  }
});
