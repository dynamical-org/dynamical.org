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

// Verbatim wxopticon golden_analysis.json from fba5ac7.
const golden = JSON.parse(readFileSync(new URL("./fixtures/analysis.json", import.meta.url)));
const edge = JSON.parse(readFileSync(new URL("./fixtures/analysis-edge.json", import.meta.url)));
const example = edge.groups[0].products[0];

test("accepts published analysis snapshots and rejects unsupported versions or malformed steps", () => {
  assert.doesNotThrow(() => validateAnalysis(golden));
  assert.doesNotThrow(() => validateAnalysis(edge));
  assert.doesNotThrow(() => validateAnalysis({ ...golden, groups: [] }));
  assert.throws(() => validateAnalysis({ ...edge, v: 2 }), TypeError);
  for (const invalid of [{ status: "waiting" }, { valid_time: "yesterday" }, { latency_s: "60" }]) {
    const snapshot = structuredClone(edge);
    Object.assign(snapshot.groups[0].products[0].recent_steps[0], invalid);
    assert.throws(() => validateAnalysis(snapshot), TypeError);
  }
});

const midnight = Date.parse("2026-01-02T00:00:00Z");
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

test("keeps partial lanes and missing valid times aligned across rows", () => {
  const steps = [stepAt(22 * 60), stepAt(25 * 60), stepAt(27 * 60)];
  const lanes = lanesFor(steps, 60);
  assert.equal(lanes[0].start, midnight);
  assert.equal(lanes[0].slots[0], undefined);
  assert.equal(lanes[0].slots[22], steps[0]);
  assert.equal(lanes[0].slots[23], undefined);
  assert.equal(lanes[1].slots[1], steps[1]);
  assert.equal(lanes[1].slots[2], undefined);
  assert.equal(lanes[1].slots[3], steps[2]);
  const sibling = lanesFor([steps[1]], 60, [Date.parse(steps[0].valid_time), Date.parse(steps.at(-1).valid_time)]);
  assert.equal(sibling[0].start, lanes[0].start);
  assert.equal(sibling[1].slots[1], steps[1]);
});

test("groups consecutive steps from one run and keeps steps without run times separate", () => {
  const steps = example.recent_steps;
  assert.deepEqual(stepClumps(steps), [steps.slice(0, 2), [steps[2]], [steps[3]]]);
  assert.deepEqual(stepClumps(golden.groups[0].products[0].recent_steps.slice(0, 2)).map((run) => run.length), [1, 1]);
  assert.deepEqual(stepClumps([steps[0], steps[2], steps[1]]).map((run) => run.length), [1, 1, 1]);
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
  assert.equal(summaryOf(downstream).outstanding.dueAt, null);
  const finished = { ...example, recent_steps: example.recent_steps.slice(0, 2) };
  assert.equal(summaryOf(finished).next, example.next);
  assert.equal(summaryOf(finished).outstanding, null);
});

test("links sources to the row on their published page and leaves unknown pages unlinked", () => {
  const source = golden.groups[0].products[1].source;
  assert.equal(sourceHref(source), "#analysis-product-external-noaa-rtma-aws");
  assert.equal(sourceHref(example.source), "/status/pipeline/#pipeline-product-example-forecast");
  assert.equal(sourceHref({ ...source, page: "future" }), null);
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
