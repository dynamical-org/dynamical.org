import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import test from "node:test";

import { sourceBudgetProduct } from "./fixtures/pipeline-source-budget.mjs";
import * as pipeline from "../public/pipeline.mjs";
import { onRequestGet } from "../functions/pipeline-staging/[[path]].js";
import {
  agencyHealth,
  systemHealth,
} from "../public/status-health.mjs";
import { localZoneLabel } from "../public/status-time.mjs";

const {
  agencySummary,
  agencyGroups,
  tocModelLabel,
  bandsOf,
  cellOf,
  cellTitle,
  compactLeadExtents,
  facetAxisLabel,
  facetRowsOf,
  leadAxis,
  leadExtents,
  viewAt,
  viewsOf,
  facetsAt,
  gutterPx,
  alignedChartScales,
  pinnedKeyItems,
  pinnedLayout,
  pinnedText,
  runChartKey,
  runChartScales,
  runChartSeries,
  leadLaneSeries,
  runColumns,
  displayedRuns,
  runChartThreshold,
  runsThatFit,
  runsThatFitFacetRows,
  clockTime,
  detailRows,
  displayRowLabel,
  displaySource,
  isDynamicalRow,
  lagSources,
  lagBasisNote,
  groupAliases,
  resolveColumnRun,
  horizonLabel,
  sharedInitAxes,
  mergeVariantRows,
  variantCaption,
  etaLineText,
  etaTarget,
  facetRows,
  initColumnPx,
  initParts,
  selectedTimeZone,
  timingBaselineNote,
  validateDashboard,
} = pipeline;

function dashboard() {
  return {
    v: 2,
    generated_at: "2026-07-25T18:00:00Z",
    window_days: 90,
    advisories: [],
    groups: [
      {
        id: "noaa-gfs",
        label: "NOAA GFS forecast",
        products: [
          {
            id: "external-noaa-gfs-aws",
            row_label: "AWS",
            recent_inits: [],
          },
        ],
      },
    ],
  };
}

test("accepts the granular v2 dashboard contract", () => {
  assert.equal(validateDashboard(dashboard()).groups[0].id, "noaa-gfs");
});

test("groups models by agency in first-appearance order, preserving each agency's order", () => {
  const groups = [
    { id: "gfs", agency: "NOAA", label: "NOAA GFS forecast" },
    { id: "ifs", agency: "ECMWF", label: "ECMWF IFS ENS forecast, 15 day, 0.25 degree" },
    { id: "hrrr", agency: "NOAA", label: "NOAA HRRR forecast, 48 hour" },
    { id: "icon", agency: "DWD", label: "DWD ICON-EU forecast, 5 day" },
    { id: "hrdps", agency: "ECCC", label: "ECCC HRDPS continental 2.5 km" },
  ];
  const grouped = agencyGroups(groups);
  assert.deepEqual(grouped.map(({ agency }) => agency), ["NOAA", "ECMWF", "DWD", "ECCC"]);
  assert.deepEqual(grouped.flatMap(({ groups }) => groups.map(({ id }) => id)), ["gfs", "hrrr", "ifs", "icon", "hrdps"]);
  assert.equal(grouped[0].groups[0], groups[0]);
  assert.deepEqual(groups.map(({ id }) => id), ["gfs", "ifs", "hrrr", "icon", "hrdps"]);
  assert.deepEqual(agencyGroups([]), []);
  assert.deepEqual(agencyGroups([groups[4], groups[0]]).map(({ agency }) => agency), ["ECCC", "NOAA"]);
});

test("old and mixed payloads infer the agency from the first whitespace-delimited word", () => {
  const groups = [
    { id: "gfs", label: "NOAA GFS forecast" },
    { id: "ifs", label: "ECMWF\tIFS forecast" },
    { id: "hrrr", agency: "NOAA", label: "NOAA HRRR forecast, 48 hour" },
    { id: "other", agency: "DWD", label: "ICON forecast" },
  ];
  assert.deepEqual(agencyGroups(groups).map(({ agency, groups }) => [agency, groups.map(({ id }) => id)]), [
    ["NOAA", ["gfs", "hrrr"]], ["ECMWF", ["ifs"]], ["DWD", ["other"]],
  ]);
  assert.equal(validateDashboard(dashboard()).groups[0].agency, undefined);
});

test("TOC model labels distinguish degree resolutions and still shorten forecasts and km domains", () => {
  assert.equal(tocModelLabel("ECMWF IFS ENS forecast, 15 day, 0.25 degree", "ECMWF"), "IFS ENS, 15 day, 0.25 degree");
  assert.equal(tocModelLabel("NOAA GEFS forecast, 0.5 degree", "NOAA"), "GEFS, 0.5 degree");
  assert.equal(tocModelLabel("NOAA GFS forecast", "NOAA"), "GFS");
  assert.equal(tocModelLabel("NOAA GEFS forecast, 35 day", "NOAA"), "GEFS, 35 day");
  assert.equal(tocModelLabel("ECMWF AIFS Single forecast", "ECMWF"), "AIFS Single");
  assert.equal(tocModelLabel("ECMWF IFS ENS 6-day", "ECMWF"), "IFS ENS 6-day");
  assert.equal(tocModelLabel("ECCC HRDPS continental 2.5 km", "ECCC"), "HRDPS");
  // only the exact agency prefix comes off
  assert.equal(tocModelLabel("ICON forecast", "DWD"), "ICON");
  assert.equal(tocModelLabel("NOAAish forecast", "NOAA"), "NOAAish");
});

test("accepts the HRRR virtual-family v3 dashboard contract", () => {
  const familyDashboard = dashboard();
  familyDashboard.v = 3;
  assert.equal(validateDashboard(familyDashboard).groups[0].id, "noaa-gfs");
});

test("labels dynamical.org virtual datasets without the implementation detail", () => {
  assert.equal(displayRowLabel("dynamical.org · virtual"), "dynamical.org");
  assert.equal(displayRowLabel("AWS"), "AWS");
});

test("rejects the lead-only schema it replaced", () => {
  // wxopticon#158 cut the representative/lead-only writer over; this frontend
  // consumes the granular schema only, so old JSON must fail loudly rather
  // than render as though it were complete
  const legacy = dashboard();
  legacy.v = 1;
  assert.throws(() => validateDashboard(legacy), /invalid pipeline dashboard/i);
});

test("accepts a product's facets", () => {
  const current = dashboard();
  const [product] = current.groups[0].products;
  product.facet_groups = [
    { dimension: "component", name: "component:pgrb2a", label: "pgrb2a" },
  ];
  product.recent_inits = [
    {
      init_time: "2026-07-25T12:00:00Z",
      status: "in_flight",
      facets: [
        {
          dimension: "component",
          name: "component:pgrb2a",
          label: "pgrb2a",
          dependencies_available: 9,
          dependencies_expected: 10,
          completion_pct: 0.9,
          status: "in_flight",
        },
      ],
    },
  ];

  assert.equal(validateDashboard(current), current);
});

test("rejects empty, unknown, and oversized dashboards", () => {
  assert.throws(() => validateDashboard({}), /invalid pipeline dashboard/i);
  assert.throws(
    () => validateDashboard({ ...dashboard(), v: 4 }),
    /invalid pipeline dashboard/i,
  );
  assert.throws(
    () => validateDashboard({ ...dashboard(), groups: [] }),
    /invalid pipeline dashboard/i,
  );
  const tooMany = dashboard();
  tooMany.groups[0].products[0].recent_inits = Array.from(
    { length: 11 },
    (_, index) => ({ init_time: String(index) }),
  );
  assert.throws(() => validateDashboard(tooMany), /invalid pipeline product/i);

  const malformedFacet = dashboard();
  malformedFacet.groups[0].products[0].facet_groups = [
    { dimension: "component", name: "component:pgrb2a", label: "pgrb2a" },
  ];
  malformedFacet.groups[0].products[0].recent_inits = [
    { facets: [{ completion_pct: 2 }] },
  ];
  assert.throws(
    () => validateDashboard(malformedFacet),
    /invalid pipeline facet/i,
  );
});


// the details rows are keyed on these names, so a payload that omits or
// repeats one cannot be rendered with stable rows
test("rejects lead group stats without a unique name", () => {
  const unnamed = dashboard();
  unnamed.groups[0].products[0].lead_group_stats = [
    { label: "0h", p50_s: 1, p95_s: 2, p99_s: 3 },
  ];
  assert.throws(
    () => validateDashboard(unnamed),
    /invalid pipeline lead group stats/i,
  );
  const repeated = dashboard();
  repeated.groups[0].products[0].lead_group_stats = [
    { name: "f000", label: "0h", p50_s: 1, p95_s: 2, p99_s: 3 },
    { name: "f000", label: "1d", p50_s: 1, p95_s: 2, p99_s: 3 },
  ];
  assert.throws(
    () => validateDashboard(repeated),
    /invalid pipeline lead group stats/i,
  );
});

test("summarizes upstream agency advisories without changing pipeline state", () => {
  assert.deepEqual(agencySummary([]), {
    state: "nominal",
    label: "nominal",
  });
  assert.deepEqual(
    agencySummary([
      { agency: "noaa" },
      { agency: "noaa" },
      { agency: "ecmwf" },
    ]),
    {
      state: "advisory",
      label: "NOAA, ECMWF advisories",
    },
  );
});

test("summarizes shared system and agency health", () => {
  assert.deepEqual(
    systemHealth({
      endpoints: [
        { status: "operational" },
        { status: "operational" },
      ],
    }),
    { state: "operational", label: "all systems", value: "operational" },
  );
  assert.deepEqual(
    systemHealth({
      endpoints: [{ status: "operational" }, { status: "down" }],
    }),
    { state: "down", label: "systems", value: "disrupted" },
  );
  assert.deepEqual(
    systemHealth({
      endpoints: [
        {
          status: "down",
          maintenance: { kind: "planned" },
        },
      ],
    }),
    {
      state: "advisory",
      label: "systems",
      value: "planned outage",
    },
  );
  assert.deepEqual(systemHealth({ endpoints: [{ status: "new-state" }] }), {
    state: "degraded",
    label: "some systems",
    value: "degraded",
  });
  assert.deepEqual(agencyHealth([]), {
    state: "nominal",
    label: "upstream forecast sources",
    value: "nominal",
  });
  assert.deepEqual(agencyHealth([{ agency: "noaa" }]), {
    state: "advisory",
    label: "upstream forecast sources",
    value: "NOAA advisory",
  });
});

test("formats init labels in UTC and the selected local timezone", () => {
  const timestamp = "2026-07-26T00:00:00Z";
  assert.deepEqual(initParts(timestamp), { date: "07-26", time: "00z" });
  assert.deepEqual(initParts(timestamp, "America/Chicago"), {
    date: "07-25",
    time: "19 CDT",
  });
});

test("falls back to UTC when the browser reports a non-IANA local timezone", () => {
  // Some browsers resolve to non-standard zones (e.g. "Etc/Unknown") that
  // Intl.DateTimeFormat itself rejects with a RangeError when passed explicitly.
  const RealDateTimeFormat = Intl.DateTimeFormat;
  function FakeDateTimeFormat(locale, options) {
    if (options?.timeZone === "Etc/Unknown") {
      throw new RangeError("Invalid time zone specified: Etc/Unknown");
    }
    const real = new RealDateTimeFormat(locale, options);
    if (!options) {
      const resolved = real.resolvedOptions();
      real.resolvedOptions = () => ({ ...resolved, timeZone: "Etc/Unknown" });
    }
    return real;
  }
  Intl.DateTimeFormat = FakeDateTimeFormat;
  try {
    assert.equal(selectedTimeZone(true), "UTC");
  } finally {
    Intl.DateTimeFormat = RealDateTimeFormat;
  }
});

test("shortens displayed web sources without changing other schemes", () => {
  assert.equal(displaySource("https://nomads.ncep.noaa.gov"), "nomads.ncep.noaa.gov");
  assert.equal(displaySource("http://example.com/data"), "example.com/data");
  assert.equal(displaySource("s3://noaa-gfs-bdp-pds"), "s3://noaa-gfs-bdp-pds");
});

function facetedProduct() {
  return {
    id: "external-noaa-gefs-long-aws",
    row_label: "AWS",
    lead_groups: [
      { name: "f000", label: "1d" },
      { name: "f240", label: "10d" },
    ],
    facet_groups: [
      { dimension: "component", name: "component:pgrb2a", label: "pgrb2a.0p50" },
      { dimension: "member", name: "members:control", label: "control" },
    ],
    recent_inits: [
      {
        init_time: "2026-07-26T00:00:00Z",
        status: "in_flight",
        timing: "delayed",
        lead_groups: [
          {
            name: "f000",
            status: "complete",
            timing: "on_time",
            completion_pct: 1,
            leads_available: 100,
            leads_expected: 100,
          },
          {
            name: "f240",
            status: "in_flight",
            timing: "delayed",
            completion_pct: 0.25,
            leads_available: 175,
            leads_expected: 400,
          },
        ],
        facets: [
          {
            dimension: "component",
            name: "component:pgrb2a",
            label: "pgrb2a.0p50",
            status: "in_flight",
            completion_pct: 0.5,
            dependencies_available: 200,
            dependencies_expected: 400,
          },
          {
            dimension: "member",
            name: "members:control",
            label: "control",
            status: "complete",
            completion_pct: 1,
            dependencies_available: 400,
            dependencies_expected: 400,
          },
        ],
      },
    ],
  };
}

test("bands the lead grid from the floor up, and only by lead group", () => {
  // facets have their own views now, so the lead grid stays lead-only whether
  // or not a product reports them
  assert.deepEqual(
    bandsOf(facetedProduct()).map((band) => `${band.kind}:${band.label}`),
    ["lead:10d", "lead:1d"],
  );

  const noFacets = facetedProduct();
  delete noFacets.facet_groups;
  for (const init of noFacets.recent_inits) delete init.facets;
  assert.deepEqual(
    bandsOf(noFacets).map((band) => `${band.kind}:${band.label}`),
    ["lead:10d", "lead:1d"],
  );
});

function jointProduct() {
  const product = facetedProduct();
  const [init] = product.recent_inits;
  const [shortLead, longLead] = init.lead_groups;
  shortLead.facets = [
    {
      dimension: "component",
      name: "component:pgrb2a",
      label: "pgrb2a.0p50",
      status: "complete",
      completion_pct: 1,
      dependencies_available: 100,
      dependencies_expected: 100,
    },
    {
      dimension: "member",
      name: "members:control",
      label: "control",
      status: "complete",
      completion_pct: 1,
      dependencies_available: 100,
      dependencies_expected: 100,
    },
  ];
  longLead.facets = [
    // declared second in facet_groups, reported first here
    {
      dimension: "member",
      name: "members:control",
      label: "control",
      status: "in_flight",
      completion_pct: 0.5,
      dependencies_available: 150,
      dependencies_expected: 300,
    },
    {
      dimension: "component",
      name: "component:pgrb2a",
      label: "pgrb2a.0p50",
      status: "pending",
      completion_pct: 0,
      dependencies_available: 0,
      dependencies_expected: 300,
    },
  ];
  return product;
}

test("sizes the label gutter to the labels beside it", () => {
  // the lead grid's bands are lead-only, so only "10d" has to fit
  assert.equal(gutterPx(bandsOf(facetedProduct())), 18);
  assert.equal(gutterPx(bandsOf(jointProduct())), 18);
  // the facet views carry the long labels instead
  assert.equal(gutterPx(facetRowsOf(jointProduct())), 66);
});

test("orders the lead axis shortest horizon first, and the bands from the floor up", () => {
  assert.deepEqual(
    leadAxis(facetedProduct()).map((lead) => lead.label),
    ["1d", "10d"],
  );
  assert.deepEqual(
    bandsOf(facetedProduct())
      .filter((band) => band.kind === "lead")
      .map((band) => band.label),
    ["10d", "1d"],
  );
});

test("gives an init column room for its own label, in any zone", () => {
  const product = facetedProduct();
  // "08-12" is five characters, and a UTC time is three
  assert.equal(initColumnPx(product, "UTC"), 30);
  // a zone with a letter abbreviation is six: "19 CDT"
  assert.equal(initColumnPx(product, "America/Chicago"), 36);
  // en-US has no abbreviation for these, so it renders a GMT offset — the case a
  // local/UTC guess got wrong, at nearly twice the width
  assert.equal(initColumnPx(product, "Europe/Berlin"), 48);
  assert.equal(initColumnPx(product, "Asia/Kolkata"), 66);
});

test("fits the run count to the width the row actually has", () => {
  const flat = facetedProduct();

  // production middle column is 390px, less 18px of lead gutter; a UTC-labelled
  // column costs 30px plus a 6px gap. The local-zone widths are asserted
  // separately, with explicit zones — asserting them through `local: true` here
  // would only test whatever zone the test machine happens to be in.
  assert.equal(runsThatFit(flat, 390, false), 10);
  // squeeze it
  assert.equal(runsThatFit(flat, 200, false), 4);
  // never zero, however cramped, and never more than the payload carries
  assert.equal(runsThatFit(flat, 40, false), 1);
  assert.equal(runsThatFit(flat, 4000, false), 10);
  // an unmeasurable row shows everything rather than nothing
  assert.equal(runsThatFit(flat, 0, false), 10);
});

test("family columns use the narrowest row and keep the newest distinct inits", () => {
  const { rows, widths, recent } = unevenFamily();
  const axes = sharedInitAxes(rows, widths, false);
  for (const row of rows) {
    assert.deepEqual(axes.get(row.id).columns.map((column) => column.init_time), recent);
  }
});

function unevenFamily() {
  const time = (hour) => `2026-07-25T${hour}:00:00Z`;
  const product = (id, variant, hours) => ({
    id,
    variant: { id: variant },
    init_hours: variant === "long" ? ["00", "03", "12"] : ["06"],
    recent_inits: hours.map((hour) => ({ init_time: time(hour) })),
  });
  return {
    rows: [
      product("a", "long", ["00", "03", "12"]),
      product("b", "long", ["00", "12"]),
      product("c", "short", ["06"]),
    ],
    widths: new Map([["a", 210], ["b", 90], ["c", 210]]),
    recent: [time("06"), time("12")],
  };
}

test("schedule classification uses UTC even when the local label shows another hour", () => {
  const band = { kind: "lead", key: "f000" };
  const unreported = "2026-07-25T01:00:00-05:00";
  const offSchedule = "2026-07-25T06:00:00-05:00";
  const own = "2026-07-25T12:00:00Z";
  const row = {
    init_hours: ["06"],
    recent_inits: [{
      init_time: own,
      lead_groups: [{
        name: band.key, leads_available: 1, leads_expected: 1, status: "complete", timing: "on_time",
      }],
    }],
  };

  assert.equal(initParts(unreported, "America/Chicago").time, "01 CDT");
  assert.equal(cellOf(band, resolveColumnRun(row, { init_time: unreported })).state, "unobserved");
  assert.equal(initParts(offSchedule, "America/Chicago").time, "06 CDT");
  assert.equal(cellOf(band, resolveColumnRun(row, { init_time: offSchedule })).state, "not_scheduled");
  const measurement = cellOf(band, resolveColumnRun(row, { init_time: own }));
  assert.equal(measurement.state, "complete");
  assert.equal(measurement.timing, "on_time");
});

function variantPair() {
  const time = (hour) => `2026-07-25T${hour}:00:00Z`;
  const bands = [{ name: "f018", label: "18h" }, { name: "forecast", label: "2d" }];
  const group = (name, count, status) => ({
    name, status, timing: "on_time", leads_expected: count, leads_available: count,
  });
  const long = {
    id: "long",
    row_label: "Source",
    variant: { id: "48h", label: "48 hour · every 6 h" },
    init_hours: ["00", "06"],
    cadence_hours: 6,
    next_expected_init: time("12"),
    next_expected_completion_at: time("15"),
    lead_groups: bands,
    recent_inits: [{
      init_time: time("00"), status: "complete", timing: "on_time",
      lead_groups: [group("f018", 19, "complete"), group("forecast", 49, "complete")],
    }],
  };
  const short = {
    id: "short",
    row_label: "Source",
    variant: { id: "18h", label: "18 hour · hourly" },
    init_hours: ["00", "01", "06"],
    cadence_hours: 1,
    next_expected_init: time("07"),
    next_expected_completion_at: time("08"),
    lead_groups: [{ name: "forecast", label: "18h" }],
    recent_inits: ["00", "01", "06"].map((hour) => ({
      init_time: time(hour), status: hour === "00" ? "failed" : "complete", timing: hour === "00" ? null : "on_time",
      lead_groups: [group("forecast", 19, hour === "00" ? "failed" : "complete")],
    })),
  };
  return { time, long, short };
}

test("shared init columns keep one column per init, naming the variants inside their reported windows", () => {
  const { time, long, short } = variantPair();
  long.recent_inits.unshift({ ...long.recent_inits[0], init_time: "2026-07-24T18:00:00Z" });
  long.init_hours.push("18");
  short.init_hours.push("18");
  short.recent_inits[0].init_time = "2026-07-25T00:00:00+00:00";
  const columns = pipeline.familyInitColumns(mergeVariantRows([long, short]));
  assert.deepEqual(columns.map(({ init_time, variants }) => [Date.parse(init_time), [...variants].sort()]), [
    ["2026-07-24T18:00:00Z", ["48h"]], [time("00"), ["18h", "48h"]],
    [time("01"), ["18h"]], [time("06"), ["18h", "48h"]],
  ].map(([init, variants]) => [Date.parse(init), variants]));
});

// At a shared init the shorter source variant checks the same files as the
// start of the longer one, so a merged source row shows one run per init.
test("a merged source row shows its longest reported variant at an init, else its longest scheduled one", () => {
  const { time, long, short } = variantPair();
  const [row, longOnly] = mergeVariantRows([long, short, { ...long, id: "mirror", row_label: "Mirror" }]);
  const columns = pipeline.familyInitColumns([row, longOnly]);
  const at = (hour) => columns.find(({ init_time }) => init_time === time(hour));
  const [top, bottom] = bandsOf(row);
  const run = (target, hour) => pipeline.resolveColumnRun(target, at(hour));
  const statusAt = (target, hour, band) => cellOf(band, run(target, hour)).state;
  assert.deepEqual(columns.map(({ init_time }) => init_time), [time("00"), time("01"), time("06")]);
  // 00z: both variants reported; only the 48h run shows, never the failed 18h one
  assert.equal(run(row, "00").variant.id, "48h");
  assert.equal(statusAt(row, "00", top), "complete");
  assert.equal(statusAt(row, "00", bottom), "complete");
  // 01z: only the short variant is scheduled, so it fills the column
  assert.equal(run(row, "01").variant.id, "18h");
  assert.equal(statusAt(row, "01", bottom), "complete");
  assert.equal(statusAt(row, "01", top), "beyond_horizon");
  // 06z: the long run is due but unreported; the short report stands in
  assert.equal(run(row, "06").variant.id, "18h");
  assert.equal(statusAt(row, "06", bottom), "complete");
  // a row with nothing scheduled at an init leaves it blank
  assert.equal(statusAt(longOnly, "01", top), "not_scheduled");
  assert.equal(statusAt(longOnly, "06", top), "unobserved");
});

test("a source scheduled for a short horizon only at 06z and 18z shows its long run at the shared 00z", () => {
  const { time, long, short } = variantPair();
  long.init_hours = ["00", "12"];
  const awsShort = { ...short, init_hours: ["06", "18"], recent_inits: [short.recent_inits.at(-1)] };
  const gcsShort = { ...short, id: "gcs", row_label: "GCS", init_hours: ["00", "06", "12", "18"] };
  const [aws, gcs] = mergeVariantRows([long, awsShort, gcsShort]);
  const columns = pipeline.familyInitColumns([aws, gcs]);
  assert.deepEqual(columns.map(({ init_time }) => init_time), [time("00"), time("01"), time("06")]);
  const [at00, at01, at06] = columns;
  assert.equal(pipeline.resolveColumnRun(aws, at00).variant.id, "48h");
  assert.equal(pipeline.resolveColumnRun(aws, at00).status, "complete");
  assert.equal(pipeline.resolveColumnRun(gcs, at00).status, "failed");
  assert.equal(pipeline.resolveColumnRun(aws, at01).status, "not_scheduled");
  assert.equal(pipeline.resolveColumnRun(aws, at06).variant.id, "18h");
  assert.equal(pipeline.resolveColumnRun(gcs, at06).status, "complete");
});

/* An IFS ENS-shaped section: 15 day runs at 00z and 12z, 6 day runs every
   6 h, each from AWS, a dynamical.org store and GCS. */
function ifsEnsSection() {
  const time = (hour) => `2026-11-30T${hour}:00:00Z`;
  const horizons = {
    long: {
      variant: { id: "ifs-15d", label: "15 day · every 12 h" },
      init_hours: ["00", "12"],
      cadence_hours: 12,
      lead_groups: [{ name: "f144", label: "6d" }, { name: "forecast", label: "15d" }],
    },
    short: {
      variant: { id: "ifs-6d", label: "6 day · every 6 h" },
      init_hours: ["00", "06", "12", "18"],
      cadence_hours: 6,
      lead_groups: [{ name: "forecast", label: "6d" }],
    },
  };
  const product = (id, row_label, source_label, horizon, status = "complete") => ({
    id,
    row_label,
    source_label,
    source: source_label ? `${source_label.toLowerCase()}://${id}` : `https://example.test/${id}`,
    ...structuredClone(horizons[horizon]),
    next_expected_init: "2026-12-01T00:00:00Z",
    recent_inits: horizons[horizon].init_hours.map((hour) => ({
      init_time: time(hour),
      status,
      timing: "on_time",
      lead_groups: horizons[horizon].lead_groups.map(({ name }) => ({
        name, status, timing: "on_time", leads_expected: 1, leads_available: 1,
      })),
    })),
  });
  const products = [
    product("aws-15d", "AWS", "AWS", "long"),
    product("store-15d", "dynamical.org · virtual", null, "long"),
    product("gcs-15d", "GCS", "GCS", "long"),
    product("aws-6d", "AWS", "AWS", "short", "failed"),
    product("store-6d", "dynamical.org · virtual", null, "short"),
    product("gcs-6d", "GCS", "GCS", "short"),
  ];
  return { time, products };
}

const rowTitle = (row) => row.rowTitle ?? displayRowLabel(row.row_label);

test("dynamical.org stores keep a row each, longest first, titled by their horizon", () => {
  const { products } = ifsEnsSection();
  const rows = mergeVariantRows(products);
  assert.deepEqual(rows.map((row) => row.id), ["aws-15d", "store-15d", "store-6d", "gcs-15d"]);
  assert.deepEqual(rows.map(rowTitle), ["AWS", "dynamical.org, 15 day", "dynamical.org, 6 day", "GCS"]);
  const [aws, long, short] = rows;
  assert.deepEqual(aws.memberIds, ["aws-15d", "aws-6d"]);
  // a store row is its own product: its own source, cadence and init hours
  for (const [row, id] of [[long, "store-15d"], [short, "store-6d"]]) {
    assert.equal(row.memberIds, undefined);
    assert.equal(row.source, `https://example.test/${id}`);
  }
  assert.equal(long.cadence_hours, 12);
  assert.deepEqual(long.init_hours, ["00", "12"]);
  assert.equal(short.cadence_hours, 6);
  // a store is ordered by horizon even when the payload lists it shorter first
  assert.deepEqual(mergeVariantRows([products[4], products[1]]).map((row) => row.id), ["store-15d", "store-6d"]);
});

test("a section with one dynamical.org row keeps the plain title on the section's one axis", () => {
  const { time, products } = ifsEnsSection();
  const rows = mergeVariantRows(products.filter(({ id }) => id !== "store-6d"));
  assert.deepEqual(rows.map(rowTitle), ["AWS", "dynamical.org", "GCS"]);
  assert.equal(rows[1].rowTitle, undefined);
  const { columns } = sharedInitAxes(rows, new Map(), false).get("store-15d");
  assert.deepEqual(columns.map(({ init_time }) => init_time), ["00", "06", "12", "18"].map(time));
  assert.deepEqual(columns.map((column) => resolveColumnRun(rows[1], column).status),
    ["complete", "not_scheduled", "complete", "not_scheduled"]);
});

test("a source row shows one run per init: the longest at a shared init, the short one alone", () => {
  const { time, products } = ifsEnsSection();
  const rows = mergeVariantRows(products);
  const axes = sharedInitAxes(rows, new Map(), false);
  const { columns, showVariants } = axes.get("aws-15d");
  assert.equal(showVariants, true);
  // one column per init: no 15d and 6d pair at 00z and 12z
  assert.deepEqual(columns.map(({ init_time }) => init_time), ["00", "06", "12", "18"].map(time));
  const [aws] = rows;
  const [top, bottom] = bandsOf(aws);
  const at = (hour) => resolveColumnRun(aws, columns.find(({ init_time }) => init_time === time(hour)));
  // the 6 day run at 00z checks the same files as the 15 day run's start
  assert.equal(at("00").variant.id, "ifs-15d");
  assert.equal(cellOf(bottom, at("00")).state, "complete");
  assert.equal(cellOf(top, at("00")).state, "complete");
  assert.equal(at("06").variant.id, "ifs-6d");
  assert.equal(cellOf(bottom, at("06")).state, "failed");
  assert.equal(cellOf(top, at("06")).state, "beyond_horizon");
  // the cell still names the horizon it shows
  assert.match(cellTitle(bottom, at("06"), cellOf(bottom, at("06")), false), /6 day run/);
});

test("the 15 day store is blank at 06z and 18z on the section's one axis, and its stats ignore the gap", () => {
  const { time, products } = ifsEnsSection();
  const rows = mergeVariantRows(products);
  const axes = sharedInitAxes(rows, new Map(), false);
  const axis = axes.get("store-15d");
  for (const row of rows) assert.equal(axes.get(row.id), axis);
  const long = rows.find((row) => row.id === "store-15d");
  const short = rows.find((row) => row.id === "store-6d");
  const statuses = (row) => axis.columns.map((column) => resolveColumnRun(row, column).status);
  assert.deepEqual(statuses(long), ["complete", "not_scheduled", "complete", "not_scheduled"]);
  assert.deepEqual(statuses(short), ["complete", "complete", "complete", "complete"]);
  const blank = resolveColumnRun(long, axis.columns[1]);
  assert.equal(cellOf(bandsOf(long)[0], blank).state, "not_scheduled");
  // a blank slot is not a run of the row: its summary and details are its own 12z run
  const now = Date.parse("2026-11-30T19:00:00Z");
  assert.equal(etaTarget(long).initTime, "2026-12-01T00:00:00Z");
  assert.match(detailRows(long, now, false).lastHeader, /^last run · 11-30 12z$/);
  assert.deepEqual(long.recent_inits.map(({ init_time }) => init_time), [time("00"), time("12")]);
});

test("a split store's lag reads its own source variant on a merged source row", () => {
  const { products } = ifsEnsSection();
  const arrival = (product, seconds) => {
    for (const init of product.recent_inits) {
      init.lead_groups = init.lead_groups.map((group) => ({ ...group, latency_s: seconds }));
    }
  };
  const byId = Object.fromEntries(products.map((product) => [product.id, product]));
  for (const product of products) {
    product.lead_group_stats = product.lead_groups.map(({ name, label }) => ({
      name, label, leads_in_group: label === "15d" ? 145 : 109,
    }));
  }
  // the GCS 6 day run lands an hour before the 15 day run's first 6 days
  arrival(byId["gcs-15d"], 7200);
  arrival(byId["gcs-6d"], 3600);
  arrival(byId["store-15d"], 7500);
  arrival(byId["store-6d"], 3900);
  byId["store-15d"].pipeline_lag = readyPipelineLag({ source_ids: ["gcs-15d"] });
  byId["store-6d"].pipeline_lag = readyPipelineLag({ source_ids: ["gcs-6d"] });
  const rows = mergeVariantRows(products);
  const now = Date.parse("2026-11-30T19:00:00Z");
  const lag = (id) => {
    const row = rows.find((candidate) => candidate.id === id);
    const sources = lagSources(row, rows);
    assert.deepEqual(sources.map((source) => source.id), ["gcs-15d"]);
    return detailRows(row, now, false, sources).rows;
  };
  // each store's 12z run against the same variant's 12z run on GCS, never
  // the other horizon's run at that init
  const [sixDays, fifteenDays] = lag("store-15d");
  assert.equal(sixDays.last.lag, "5m");
  assert.equal(fifteenDays.last.lag, "5m");
  assert.equal(lag("store-6d")[0].last.lag, "5m");
});

test("legacy rows without a variant keep their own rows and axes", () => {
  const { products } = ifsEnsSection();
  const legacy = products.map(({ variant, ...product }) => product);
  const rows = mergeVariantRows(legacy);
  // nothing merges, nothing is retitled and no row joins a shared axis
  assert.deepEqual(rows, legacy);
  assert.deepEqual(rows.map(rowTitle), ["AWS", "dynamical.org", "GCS", "AWS", "dynamical.org", "GCS"]);
  assert.equal(sharedInitAxes(rows, new Map(), false).size, 0);
  // beside variant stores, a legacy row keeps its place and its own axis
  const mixed = mergeVariantRows([legacy[0], products[1], products[4]]);
  assert.deepEqual(mixed.map((row) => row.id), ["aws-15d", "store-15d", "store-6d"]);
  assert.equal(mixed[0], legacy[0]);
  assert.equal(sharedInitAxes(mixed, new Map(), false).has("aws-15d"), false);
});

test("a store whose variant names no horizon keeps the plain title", () => {
  const { products } = ifsEnsSection();
  const cadenceOnly = {
    ...products[4], id: "store-every-6h", variant: { id: "every-6h", label: "every 6 h" },
  };
  const rows = mergeVariantRows([products[1], cadenceOnly]);
  assert.deepEqual(rows.map(rowTitle), ["dynamical.org, 15 day", "dynamical.org"]);
  assert.equal(rows[1].rowTitle, undefined);
});

// The grid, the summary, the ETA and the details tell one story at an init
// two variants of a merged source row share: the longer run's.
test("a merged source row's summary and details follow the run its grid shows", () => {
  const { time, products } = ifsEnsSection();
  const [aws15, , , aws6] = products;
  const now = Date.parse("2026-11-30T19:00:00Z");
  // a failed 6 day run beside a complete 15 day run at 12z, the newest init
  aws6.recent_inits = aws6.recent_inits.filter(({ init_time }) => init_time !== time("18"));
  for (const init of aws6.recent_inits) init.status = init.init_time === time("12") ? "failed" : "complete";
  let [aws] = mergeVariantRows([aws15, aws6]);
  const at12 = resolveColumnRun(aws, { init_time: time("12") });
  assert.equal(at12.variant.id, "ifs-15d");
  assert.equal(at12.status, "complete");
  assert.match(detailRows(aws, now, false).lastHeader, /^last run · 11-30 12z · 15 day/);

  // a delayed 6 day run in flight beside an on-time 15 day run at 12z
  aws15.recent_inits.at(-1).status = "in_flight";
  aws15.recent_inits.at(-1).timing = "on_time";
  const twelve = aws6.recent_inits.find(({ init_time }) => init_time === time("12"));
  Object.assign(twelve, { status: "in_flight", timing: "delayed" });
  [aws] = mergeVariantRows([aws15, aws6]);
  const target = etaTarget(aws);
  assert.equal(target.initTime, time("12"));
  assert.equal(target.init.variant.id, "ifs-15d");
  assert.equal(target.init.timing, "on_time");
  assert.match(detailRows(aws, now, false).runHeader, /^current run · 11-30 12z · 15 day/);
  assert.equal(resolveColumnRun(aws, { init_time: time("12") }).timing, "on_time");

  // a complete 6 day run beside the 15 day run still in flight at 12z: the
  // last run is the newest finished run the grid shows, never the hidden 6 day
  Object.assign(twelve, { status: "complete", timing: "on_time" });
  [aws] = mergeVariantRows([aws15, aws6]);
  assert.equal(resolveColumnRun(aws, { init_time: time("12") }).variant.id, "ifs-15d");
  assert.match(detailRows(aws, now, false).runHeader, /^current run · 11-30 12z · 15 day/);
  assert.match(detailRows(aws, now, false).lastHeader, /^last run · 11-30 06z · 6 day/);

  // the 15 day run is due at 12z but unreported: the 6 day run in flight
  // there is what the grid shows, so it keeps the ETA and the current run
  aws15.recent_inits = aws15.recent_inits.filter(({ init_time }) => init_time !== time("12"));
  Object.assign(twelve, { status: "in_flight", timing: "on_time" });
  [aws] = mergeVariantRows([aws15, aws6]);
  assert.equal(resolveColumnRun(aws, { init_time: time("12") }).variant.id, "ifs-6d");
  assert.equal(etaTarget(aws).initTime, time("12"));
  assert.equal(etaTarget(aws).init.variant.id, "ifs-6d");
  assert.match(detailRows(aws, now, false).runHeader, /^current run · 11-30 12z · 6 day/);
});

// A variant counts as due at an unreported init only from its own first report
// in the family on: before that, its slot is blank rather than unobserved.
test("a slot before a variant's history in the family is blank, after it unobserved", () => {
  const time = (hour) => `2026-11-30T${hour}:00:00Z`;
  const product = (id, source_label, variant, hours, reported) => ({
    id,
    row_label: source_label ?? "dynamical.org · virtual",
    source_label,
    variant,
    init_hours: hours,
    lead_groups: [{ name: "forecast", label: "18h" }],
    recent_inits: reported.map((hour) => ({
      init_time: time(hour), status: "complete",
      lead_groups: [{ name: "forecast", status: "complete", leads_expected: 1, leads_available: 1 }],
    })),
  });
  const long = { id: "48h", label: "48 hour · every 6 h" };
  const short = { id: "18h", label: "18 hour · hourly" };
  const hourly = Array.from({ length: 24 }, (_, hour) => String(hour).padStart(2, "0"));
  const rows = mergeVariantRows([
    product("aws-48h", "AWS", long, ["00", "06", "12", "18"], ["06", "12"]),
    product("store-48h", null, long, ["00", "06", "12", "18"], ["06", "12"]),
    product("aws-18h", "AWS", short, hourly, ["11", "12"]),
    product("store-18h", null, short, hourly, ["12"]),
  ]);
  const store = rows.find((row) => row.id === "store-18h");
  const columns = pipeline.familyInitColumns(rows);
  const at = (hour) => resolveColumnRun(store, columns.find(({ init_time }) => init_time === time(hour))).status;
  // 06z is before any 18 hour report in the family
  assert.equal(at("06"), "not_scheduled");
  // 11z is inside the 18 hour history, so the store's missing run is unobserved
  assert.equal(at("11"), "unobserved");
  assert.equal(at("12"), "complete");
});

test("a single-variant family keeps one column for each reported init", () => {
  const { time, long } = variantPair();
  const rows = mergeVariantRows([long, {
    ...long, id: "mirror", row_label: "Mirror", recent_inits: [{ ...long.recent_inits[0], init_time: time("06") }],
  }]);
  const columns = pipeline.familyInitColumns(rows);
  assert.deepEqual(columns.map(({ init_time }) => init_time), [time("00"), time("06")]);
  assert.equal(pipeline.resolveColumnRun(rows[0], columns[0]), long.recent_inits[0]);
  assert.equal(pipeline.resolveColumnRun(rows[0], columns[1]).status, "unobserved");
});

test("a single-variant row still paints its off-schedule report", () => {
  const { time, long } = variantPair();
  long.recent_inits.push({ ...long.recent_inits[0], init_time: time("02") });
  const column = pipeline.familyInitColumns([long]).find(({ init_time }) => init_time === time("02"));
  assert.ok(column);
  assert.equal(cellOf(bandsOf(long)[0], resolveColumnRun(long, column)).state, "complete");
});

test("a merged row's shared inits each take one column in the fit", () => {
  const { time, long, short } = variantPair();
  for (const member of [long, short]) {
    member.init_hours = ["00", "06", "12"];
    member.recent_inits = member.init_hours.map((hour) => ({ ...member.recent_inits[0], init_time: time(hour) }));
  }
  const [row] = mergeVariantRows([long, short]);
  // 18px of gutter and two 30px columns with their gap fit; a third does not
  const widths = new Map([[row.id, 100]]);
  const { columns } = sharedInitAxes([row], widths, false).get(row.id);
  assert.deepEqual(columns.map(({ init_time }) => init_time), [time("06"), time("12")]);
});

test("an unreported short column still leaves its out-of-horizon band empty", () => {
  const { time, long, short } = variantPair();
  const firstBand = { name: "f006", label: "6h" };
  const firstGroup = { name: "f006", status: "complete", leads_expected: 7, leads_available: 7 };
  long.lead_groups.unshift(firstBand);
  long.recent_inits[0].lead_groups.unshift(firstGroup);
  short.lead_groups.unshift(firstBand);
  const shortest = {
    ...short,
    id: "shortest",
    variant: { id: "6h", label: "6 hour · hourly" },
    lead_groups: [firstBand],
    recent_inits: [{ init_time: time("06"), status: "complete", lead_groups: [firstGroup] }],
  };
  short.recent_inits = [short.recent_inits[0]];
  const [merged] = mergeVariantRows([long, short, shortest]);
  const [top, middle, bottom] = bandsOf(merged);
  // the 18h run is the longest scheduled at 01z, and nothing reported there
  const init = resolveColumnRun(merged, { init_time: time("01") });
  assert.equal(init.variant.id, "18h");
  assert.equal(cellOf(top, init).state, "beyond_horizon");
  assert.equal(cellOf(middle, init).state, "unobserved");
  assert.equal(cellOf(bottom, init).state, "unobserved");
  const lanes = leadLaneSeries(merged, Date.parse(time("12")), [init]);
  assert.equal(lanes.find((lane) => lane.label === "2d").slots.some(
    (slot) => slot.init.init_time === time("01"),
  ), false);
});

test("a member without configured init hours can supply a column at any hour", () => {
  const { time, long, short } = variantPair();
  delete long.init_hours;
  long.recent_inits[0].init_time = time("05");
  const [merged] = mergeVariantRows([long, short]);
  const [top] = bandsOf(merged);
  assert.equal(cellOf(top, resolveColumnRun(merged, { init_time: time("05") })).state, "complete");
  assert.equal(cellOf(top, resolveColumnRun(merged, { init_time: time("03") })).state, "unobserved");
});

test("a failed off-schedule 02z report keeps its own column and measurement", () => {
  const { time, long, short } = variantPair();
  short.recent_inits.push({ ...short.recent_inits[0], init_time: time("02") });
  const [row] = mergeVariantRows([long, short]);
  const [column, extra] = pipeline.familyInitColumns([row]).filter(({ init_time }) => init_time === time("02"));
  assert.ok(column);
  assert.equal(extra, undefined);
  assert.equal(cellOf(bandsOf(row).at(-1), resolveColumnRun(row, column)).state, "failed");
});

test("disjoint schedules retain both runs and re-key a virtual forecast band by its label", () => {
  const { time, long, short } = variantPair();
  short.init_hours = ["01"];
  short.recent_inits = [short.recent_inits[1]];
  long.recent_inits[0].init_time = time("06");
  const [merged] = mergeVariantRows([long, short]);
  const [top, bottom] = bandsOf(merged);
  const early = resolveColumnRun(merged, { init_time: time("01") });
  const late = resolveColumnRun(merged, { init_time: time("06") });
  assert.equal(cellOf(bottom, early).state, "complete");
  assert.equal(cellOf(top, early).state, "beyond_horizon");
  assert.equal(cellTitle(top, early, cellOf(top, early), false), "18 hour run: no leads past 18h");
  assert.equal(cellOf(top, late).state, "complete");
  assert.deepEqual(displayedRuns(merged, 2).map(({ init_time }) => init_time), [time("01"), time("06")]);

  short.recent_inits[0].lead_groups = [];
  const [partlyReported] = mergeVariantRows([long, short]);
  assert.equal(cellOf(bottom, resolveColumnRun(partlyReported, { init_time: time("01") })).state, "unobserved");
});

test("an active short run keeps its own ETA beside a completed long run", () => {
  const { time, long, short } = variantPair();
  short.recent_inits = [{ ...short.recent_inits[1], status: "in_flight" }];
  short.latency_stats = { p95_s: 3600 };
  const [row] = mergeVariantRows([long, short]);
  const details = detailRows(row, Date.parse(time("01")), false);
  assert.equal(etaTarget(row).target, "2026-07-25T02:00:00.000Z");
  assert.match(details.runHeader, /18 hour/);
  assert.match(details.lastHeader, /48 hour/);
});

// At an init both variants reported, a merged source row shows only the
// longer run, and its summary follows that run whatever the shorter one says.
test("an on-time long run keeps the ETA and current header over a delayed short run at its init", () => {
  const { time, long, short } = variantPair();
  long.recent_inits[0] = { ...long.recent_inits[0], status: "in_flight", timing: "on_time" };
  long.latency_stats = { p95_s: 7200 };
  short.recent_inits = [{ ...short.recent_inits[0], status: "in_flight", timing: "delayed" }];
  short.latency_stats = { p95_s: 3600 };
  const [row] = mergeVariantRows([long, short]);
  assert.equal(etaTarget(row).target, "2026-07-25T02:00:00.000Z");
  assert.match(detailRows(row, Date.parse(time("00")), false).runHeader, /48 hour/);
});

test("a pending long run keeps the ETA over an on-time short run at its init", () => {
  const { long, short } = variantPair();
  long.recent_inits[0] = { ...long.recent_inits[0], status: "pending", timing: null };
  long.latency_stats = { p95_s: 7200 };
  short.recent_inits = [{ ...short.recent_inits[0], status: "in_flight", timing: "on_time" }];
  short.latency_stats = { p95_s: 3600 };
  const [row] = mergeVariantRows([long, short]);
  assert.equal(etaTarget(row).init.variant.id, "48h");
  assert.equal(etaTarget(row).target, "2026-07-25T02:00:00.000Z");
});

test("equal on-time runs at one init keep the longest horizon in the row summary", () => {
  const { time, long, short } = variantPair();
  const now = Date.parse(time("00"));
  long.latency_stats = { p95_s: 7200 };
  short.latency_stats = { p95_s: 3600 };
  for (const member of [long, short]) {
    member.recent_inits = [{ ...member.recent_inits[0], status: "in_flight", timing: "on_time" }];
  }
  const [active] = mergeVariantRows([long, short]);
  assert.equal(etaTarget(active).target, "2026-07-25T02:00:00.000Z");
  assert.match(detailRows(active, now, false).runHeader, /48 hour/);

  for (const member of [long, short]) member.recent_inits[0].status = "complete";
  const [complete] = mergeVariantRows([long, short]);
  assert.match(detailRows(complete, now, false).lastHeader, /48 hour/);
});

test("the last-run header names the long run the grid shows, not a failed short run at its init", () => {
  const { time, long, short } = variantPair();
  short.recent_inits = [short.recent_inits[0]];
  const [row] = mergeVariantRows([long, short]);
  assert.match(detailRows(row, Date.parse(time("06")), false).lastHeader, /^last run · 07-25 00z · 48 hour/);
});

// A newer init whose time has passed with nothing arrived must not hide the
// older run still arriving: the summary and current column follow the run in
// flight, and fall back to the upcoming one only when nothing is.
test("an older run in flight, not a newer pending one, is the current run", () => {
  const { time, long, short } = variantPair();
  long.recent_inits.push({ init_time: time("06"), status: "pending", timing: null });
  short.recent_inits = [
    { ...short.recent_inits[0], status: "complete", timing: "on_time" },
    { ...short.recent_inits[1], status: "in_flight", timing: "on_time" },
  ];
  short.latency_stats = { p95_s: 3600 };
  const [row] = mergeVariantRows([long, short]);
  const now = Date.parse("2026-07-25T06:30:00Z");
  const target = etaTarget(row);
  assert.equal(target.initTime, time("01"));
  assert.equal(target.init.variant.id, "18h");
  assert.equal(target.target, "2026-07-25T02:00:00.000Z");
  const details = detailRows(row, now, false);
  assert.match(details.runHeader, /^current run · 07-25 01z · 18 hour/);
  // the last run is the newest finished at or before it, the longer at a tie
  assert.match(details.lastHeader, /^last run · 07-25 00z · 48 hour/);
});

test("with nothing in flight the current run is the upcoming one, as before", () => {
  const recent = [
    { init_time: "2026-07-24T18:00:00Z", status: "complete", timing: "on_time", latency_s: 3500 },
    { init_time: "2026-07-25T00:00:00Z", status: "complete", timing: "on_time", latency_s: 3600 },
    { init_time: "2026-07-25T06:00:00Z", status: "pending" },
  ];
  const now = Date.parse("2026-07-25T06:30:00Z");
  const pending = chartProduct({ recent_inits: recent, next_expected_init: "2026-07-25T12:00:00Z" });
  assert.equal(etaTarget(pending).initTime, "2026-07-25T06:00:00Z");
  assert.equal(etaTarget(pending).running, true);
  assert.match(detailRows(pending, now, false).runHeader, /^current run · 07-25 06z/);
  assert.match(detailRows(pending, now, false).lastHeader, /^last run · 07-25 00z/);
  const idle = chartProduct({ recent_inits: recent.slice(0, 2), next_expected_init: "2026-07-25T12:00:00Z" });
  assert.equal(etaTarget(idle).initTime, "2026-07-25T12:00:00Z");
  assert.equal(etaTarget(idle).running, false);
  assert.match(detailRows(idle, now, false).runHeader, /^upcoming run · 07-25 12z/);
});

// Several runs in flight at once: one judged delayed leads, else the oldest,
// the run waited on longest and the next to finish. The facet table follows
// the same run, and the last run is still one that has finished.
test("of several runs in flight the delayed one leads, else the oldest", () => {
  const facets = (label) => [{
    dimension: "component", label, status: "in_flight",
    completion_pct: 0.5, dependencies_available: 2, dependencies_expected: 4,
  }];
  const recent = (timing) => [
    { init_time: "2026-07-24T18:00:00Z", status: "complete", timing: "on_time", latency_s: 3500 },
    { init_time: "2026-07-25T00:00:00Z", status: "in_flight", timing: "on_time", facets: facets("older") },
    { init_time: "2026-07-25T06:00:00Z", status: "in_flight", timing, facets: facets("newer") },
    { init_time: "2026-07-25T12:00:00Z", status: "pending" },
  ];
  const now = Date.parse("2026-07-25T12:30:00Z");
  const both = chartProduct({ recent_inits: recent("on_time") });
  assert.equal(etaTarget(both).initTime, "2026-07-25T00:00:00Z");
  assert.match(detailRows(both, now, false).runHeader, /^current run · 07-25 00z/);
  assert.match(detailRows(both, now, false).lastHeader, /^last run · 07-24 18z/);
  assert.deepEqual(facetRows(both).map((facet) => facet.label), ["older"]);
  const late = chartProduct({ recent_inits: recent("delayed") });
  assert.equal(etaTarget(late).initTime, "2026-07-25T06:00:00Z");
  assert.match(detailRows(late, now, false).runHeader, /^current run · 07-25 06z/);
  // the older run still in flight is not a last run
  assert.match(detailRows(late, now, false).lastHeader, /^last run · 07-24 18z/);
  assert.deepEqual(facetRows(late).map((facet) => facet.label), ["newer"]);
});

// A run left in flight after a newer run of its own variant has finished is
// stuck, not arriving: it would otherwise hold the summary, ETA in the past,
// for as long as it stays in the feed.
test("a run in flight older than a finished run of its variant is not the current run", () => {
  const done = (day, hour) => ({ init_time: `2026-07-${day}T${hour}:00:00Z`, status: "complete", timing: "on_time", latency_s: 3600 });
  const stuck = { init_time: "2026-07-20T06:00:00Z", status: "in_flight", timing: "delayed" };
  const finished = [done("20", "12"), done("20", "18"), done("21", "00"), done("21", "06")];
  const now = Date.parse("2026-07-21T08:00:00Z");
  const idle = chartProduct({ recent_inits: [stuck, ...finished], next_expected_init: "2026-07-21T12:00:00Z" });
  assert.equal(etaTarget(idle).initTime, "2026-07-21T12:00:00Z");
  assert.equal(etaTarget(idle).running, false);
  assert.match(detailRows(idle, now, false).runHeader, /^upcoming run · 07-21 12z/);
  assert.match(detailRows(idle, now, false).lastHeader, /^last run · 07-21 06z/);
  const waiting = chartProduct({
    recent_inits: [stuck, ...finished, { init_time: "2026-07-21T12:00:00Z", status: "pending" }],
  });
  assert.equal(etaTarget(waiting).initTime, "2026-07-21T12:00:00Z");
  const arriving = chartProduct({
    recent_inits: [stuck, ...finished, { init_time: "2026-07-21T12:00:00Z", status: "in_flight", timing: "on_time" }],
  });
  assert.equal(etaTarget(arriving).initTime, "2026-07-21T12:00:00Z");
});

// On a merged row a shorter variant's later init can finish while a longer
// one is still arriving: that run is not stuck, and the last run, with nothing
// finished at or before it, is the newest that has.
test("a merged row's long run in flight stays current past a shorter variant's finished run", () => {
  const { time, long, short } = variantPair();
  long.recent_inits = [
    { ...long.recent_inits[0], status: "in_flight", timing: "delayed" },
    { init_time: time("06"), status: "pending", timing: null },
  ];
  short.recent_inits = [short.recent_inits[1]];
  const [row] = mergeVariantRows([long, short]);
  const details = detailRows(row, Date.parse(time("05")), false);
  assert.equal(etaTarget(row).initTime, time("00"));
  assert.match(details.runHeader, /^current run · 07-25 00z · 48 hour/);
  assert.match(details.lastHeader, /^last run · 07-25 01z · 18 hour/);
});

// The last run is one that finished, complete or failed; an init never
// observed, or never scheduled, is not a run that came in.
test("the last run skips unobserved and unscheduled inits", () => {
  const recent = [
    { init_time: "2026-07-24T18:00:00Z", status: "failed" },
    { init_time: "2026-07-25T00:00:00Z", status: "unobserved" },
    { init_time: "2026-07-25T06:00:00Z", status: "not_scheduled" },
  ];
  const now = Date.parse("2026-07-25T12:30:00Z");
  const idle = chartProduct({ recent_inits: recent, next_expected_init: "2026-07-25T18:00:00Z" });
  assert.match(detailRows(idle, now, false).lastHeader, /^last run · 07-24 18z/);
  const active = chartProduct({
    recent_inits: [...recent, { init_time: "2026-07-25T12:00:00Z", status: "in_flight", timing: "on_time" }],
  });
  assert.match(detailRows(active, now, false).lastHeader, /^last run · 07-24 18z/);
});

// Facets follow the current run whenever it is the one in flight. At an init
// both variants reported, that is the longer run, as the grid shows.
test("facet rows follow the current run in flight on a merged row", () => {
  const { time, long, short } = variantPair();
  const facets = (label) => [{
    dimension: "component", label, status: "in_flight",
    completion_pct: 0.5, dependencies_available: 2, dependencies_expected: 4,
  }];
  long.recent_inits = [{ ...long.recent_inits[0], status: "in_flight", timing: "on_time", facets: facets("long") }];
  short.recent_inits = [{ ...short.recent_inits[0], status: "in_flight", timing: "delayed", facets: facets("short") }];
  const [row] = mergeVariantRows([long, short]);
  assert.equal(etaTarget(row).init.variant.id, "48h");
  assert.deepEqual(facetRows(row).map((facet) => facet.label), ["long"]);
  long.recent_inits[0] = { ...long.recent_inits[0], status: "pending", timing: "delayed" };
  const [pendingLong] = mergeVariantRows([long, short]);
  assert.equal(etaTarget(pendingLong).init.variant.id, "48h");
  assert.deepEqual(facetRows(pendingLong).map((facet) => facet.label), ["long"]);
});

test("compact horizon labels keep two-digit hour and day variants within three glyphs", () => {
  const names = ["48 hour", "18 hour", "84 hour", "35 day", "16 day", "15 day", "6 day"];
  assert.deepEqual(names.map((name) => horizonLabel({ label: `${name} · every 6 h` })),
    ["48h", "18h", "84h", "35d", "16d", "15d", "6d"]);
});

test("shorter or missing runs at the end of the axis cannot shrink the longest bands", () => {
  const { long, short } = variantPair();
  const [merged] = mergeVariantRows([long, short]);
  for (const extents of [leadExtents, compactLeadExtents]) {
    assert.deepEqual(extents(merged), extents(long));
  }
});

test("a single variant or legacy row keeps its own history even with the same source label", () => {
  const { time, long, short } = variantPair();
  const legacy = { ...short, variant: undefined };
  const standalone = { ...short, row_label: "Mirror" };
  const [longRow, legacyRow, mirrorRow] = mergeVariantRows([long, legacy, standalone]);
  assert.equal(cellOf(bandsOf(longRow)[0], resolveColumnRun(longRow, { init_time: time("00") })).state, "complete");
  for (const row of [legacyRow, mirrorRow]) {
    assert.equal(cellOf(bandsOf(row)[0], resolveColumnRun(row, { init_time: time("00") })).state, "failed");
  }
});

test("family captions show each distinct variant once in payload order and omit lone labels", () => {
  const { long, short } = variantPair();
  const mirror = { ...long, row_label: "Mirror" };
  assert.equal(variantCaption([long, mirror, short, {}]), `${long.variant.label}, ${short.variant.label}`);
  assert.equal(variantCaption([long, mirror]), "");
  assert.equal(variantCaption([{}]), "");
  short.variant.label = long.variant.label;
  assert.equal(variantCaption([long, short]), long.variant.label);
});

test("lag pairing resolves source ids that belong to shorter merged rows", () => {
  const { long, short } = variantPair();
  const mirror = { ...long, id: "long-mirror", row_label: "Mirror" };
  const shortMirror = { ...short, id: "short-mirror", row_label: "Mirror" };
  const virtual = {
    ...lagProduct([], selectedFamiliesLag({ source_ids: [short.id, shortMirror.id] })),
    id: "virtual",
  };
  const init = short.recent_inits[1];
  virtual.recent_inits = [{
    ...lagInit(init.init_time, undefined, "complete", 4300),
    source_lead_groups: { forecast: 4000 },
  }];
  assert.equal(lagAt(virtual, lagSources(virtual, [long, mirror])).rows[0].last.lag, "—");
  const rows = mergeVariantRows([long, virtual, mirror, short, shortMirror]);
  const row = rows.find((product) => product.id === virtual.id);
  assert.equal(lagAt(row, lagSources(row, rows)).rows[0].last.lag, "5m");
});

function gefsVariantPair() {
  const [long, short] = ["35 day", "16 day"].map((label, index) => {
    const p95_s = index ? 25903.4 : 101183.8307;
    return {
      id: label,
      row_label: "AWS",
      variant: { id: label, label },
      init_hours: index ? ["00", "06", "12", "18"] : ["00"],
      latency_stats: { p95_s, delayed_threshold_s: index ? null : 103615.6614 },
      timing_baseline: { status: index ? "insufficient_history" : "established" },
      lead_groups: index
        ? [{ name: "forecast", label: "16d" }]
        : [{ name: "f384", label: "16d" }, { name: "forecast", label: "35d" }],
      lead_group_stats: index
        ? [{ name: "forecast", label: "16d", p95_s }]
        : [
            { name: "f384", label: "16d", p95_s: 89009, delayed_threshold_s: 154099 },
            { name: "forecast", label: "35d", p95_s, delayed_threshold_s: 103615.6614 },
          ],
      recent_inits: [{
        init_time: `2026-11-20T${index ? "18" : "00"}:00:00Z`,
        status: index ? "in_flight" : "complete",
        latency_s: index ? undefined : 100000,
        lead_groups: [{ name: index ? "forecast" : "f384", status: index ? "in_flight" : "complete", latency_s: index ? undefined : 90000 }],
      }],
    };
  });
  return { long, short };
}

test("a GEFS 16-day 18z run uses its own ETA and never inherits the 35-day cutoff", () => {
  const { long, short } = gefsVariantPair();
  const [row] = mergeVariantRows([long, short]);
  const now = Date.parse("2026-11-20T23:00:00Z");
  const [group] = detailRows(row, now, false).rows;
  assert.equal(group.run.time, "ETA 01:11");
  assert.equal(group.run.timingReference, undefined);
  assert.equal(etaLineText(etaTarget(row).target, now, false), "ETA 01:11 (in 2h 11m)");
});

test("latencies round once to the shown unit, so a minute or hour never reads 60", () => {
  const cases = [
    [39599.6, "11h"],
    [39580, "11h"],
    [39560, "10h 59m"],
    [3600, "1h"],
    [3570, "1h"],
    [3540, "59m"],
    [59.6, "1m"],
    [59.4, "59s"],
    [0, "0s"],
    [null, "—"],
    [Number.NaN, "—"],
  ];
  for (const [seconds, label] of cases) {
    const product = { lead_group_stats: [{ name: "f000", label: "0h", p50_s: seconds }], recent_inits: [] };
    assert.equal(detailRows(product, Date.now(), false).rows[0].p50, label, String(seconds));
  }
});

test("GEFS stores each keep their own lag measurement and explain only a selected-family lag", () => {
  const { long, short } = gefsVariantPair();
  const [longSource, shortSource] = [long, short].map((product, index) => {
    const stats = product.lead_group_stats[0];
    stats.leads_in_group = 105;
    return {
      ...product,
      id: `aws-${product.id}`,
      recent_inits: [{
        init_time: product.recent_inits[0].init_time,
        status: "complete",
        lead_groups: [{ name: stats.name, status: "complete", latency_s: index ? 4200 : 4000 }],
      }],
    };
  });
  for (const [product, source] of [[long, longSource], [short, shortSource]]) {
    product.source_label = null;
    product.row_label = "dynamical.org · virtual";
    Object.assign(product.recent_inits[0].lead_groups[0], { status: "complete", latency_s: 4217 });
    product.pipeline_lag = product === long
      ? selectedFamiliesLag({ source_ids: [source.id] })
      : readyPipelineLag({ source_ids: [source.id] });
  }
  long.recent_inits[0].source_lead_groups = { f384: 4205 };
  const rows = mergeVariantRows([long, longSource, short, shortSource]);
  const [longRow, shortRow] = rows.filter(isDynamicalRow);
  const now = Date.parse("2026-11-20T23:00:00Z");
  // each store is its own row, measured against its own source variant
  const longDetails = detailRows(longRow, now, false, lagSources(longRow, rows));
  assert.equal(longDetails.rows[0].last.lag, "12s");
  assert.ok(longDetails.lagNote);
  const shortDetails = detailRows(shortRow, now, false, lagSources(shortRow, rows));
  assert.equal(shortDetails.rows[0].run.lag, "17s");
  assert.equal(shortDetails.lagNote, undefined);
});

test("a missing in-horizon lead in the current merged run still has a pending ETA", () => {
  const { long, short } = gefsVariantPair();
  short.recent_inits[0].lead_groups = [];
  const [row] = mergeVariantRows([long, short]);
  const [group] = detailRows(row, Date.parse("2026-11-20T23:00:00Z"), false).rows;
  assert.equal(group.run.state, "pending");
  assert.equal(group.run.time, "ETA 01:11");
});

test("a scheduled shorter run uses its published completion estimate and its own cutoff", () => {
  const { long, short } = gefsVariantPair();
  short.recent_inits[0].status = "complete";
  long.next_expected_init = "2026-11-22T00:00:00Z";
  short.next_expected_init = "2026-11-21T06:00:00Z";
  short.next_expected_completion_at = "2026-11-21T13:12:00Z";
  short.timing_baseline.status = "established";
  short.lead_group_stats[0].delayed_threshold_s = 28000;
  const [row] = mergeVariantRows([long, short]);
  const [group] = detailRows(row, Date.parse("2026-11-21T00:00:00Z"), false).rows;
  assert.equal(group.run.time, "ETA 13:12");
  assert.equal(group.run.timingReference, "delayed past 13:46");
  assert.equal(etaTarget(row).target, short.next_expected_completion_at);
});

test("tied upcoming announcements use the longest variant scheduled at that hour", () => {
  const { long, short } = gefsVariantPair();
  short.recent_inits[0].status = "complete";
  long.next_expected_init = short.next_expected_init = "2026-11-21T00:00:00Z";
  long.next_expected_completion_at = "2026-11-22T04:06:00Z";
  short.next_expected_completion_at = "2026-11-21T07:12:00Z";
  const [row] = mergeVariantRows([long, short]);
  const now = Date.parse("2026-11-20T23:00:00Z");
  const [, fullHorizon] = detailRows(row, now, false).rows;
  assert.equal(fullHorizon.run.time, "ETA 04:06");
  assert.equal(etaTarget(row).target, long.next_expected_completion_at);

  long.next_expected_init = short.next_expected_init = "2026-11-21T06:00:00Z";
  short.next_expected_completion_at = "2026-11-21T13:12:00Z";
  const [shortRun] = mergeVariantRows([long, short]);
  assert.equal(detailRows(shortRun, now, false).rows[1].run.state, "beyond_horizon");
  assert.equal(etaTarget(shortRun).target, short.next_expected_completion_at);
});

test("a shorter member's early announcement uses the scheduled longer run's horizon and ETA", () => {
  const { long, short } = gefsVariantPair();
  short.recent_inits[0].status = "complete";
  short.next_expected_init = "2026-11-21T00:00:00Z";
  short.next_expected_completion_at = "2026-11-21T07:12:00Z";
  long.next_expected_init = "2026-11-22T00:00:00Z";
  long.next_expected_completion_at = "2026-11-23T04:06:00Z";
  const [row] = mergeVariantRows([long, short]);
  const [, fullHorizon] = detailRows(row, Date.parse("2026-11-20T23:00:00Z"), false).rows;
  assert.equal(fullHorizon.run.state, "upcoming");
  assert.equal(fullHorizon.run.time, "ETA 04:06");
  assert.equal(etaTarget(row).target, "2026-11-22T04:06:23.830Z");
});

test("a source-budget lead never borrows the run deadline when its own deadline is absent", () => {
  const { long, short } = gefsVariantPair();
  short.timing_baseline = { method: "source_budget" };
  short.recent_inits[0].deadline_s = 27000;
  const [row] = mergeVariantRows([long, short]);
  const now = Date.parse("2026-11-20T23:00:00Z");
  assert.equal(detailRows(row, now, false).rows[0].run.timingReference, undefined);
  short.recent_inits[0].lead_groups[0].deadline_s = 26000;
  const [withDeadline] = mergeVariantRows([long, short]);
  const [group] = detailRows(withDeadline, now, false).rows;
  assert.equal(group.run.timingReference, "deadline 01:13");
});

test("a merged variant's run is marked and named by its own threshold over its variant's pooled one", () => {
  const { long, short } = gefsVariantPair();
  short.timing_baseline.status = "established";
  short.lead_group_stats[0].delayed_threshold_s = 28000;
  const now = Date.parse("2026-11-20T23:00:00Z");
  const [pooled] = mergeVariantRows([long, short]);
  assert.equal(detailRows(pooled, now, false).rows[0].run.timingReference, "delayed past 01:46");

  long.recent_inits[0].delayed_threshold_s = 90000;
  long.recent_inits[0].lead_groups[0].delayed_threshold_s = 80000;
  short.recent_inits[0].lead_groups[0].delayed_threshold_s = 25200;
  const [row] = mergeVariantRows([long, short]);
  assert.equal(detailRows(row, now, false).rows[0].run.timingReference, "delayed past 01:00");
  // the short run has no run-level threshold of its own, and its variant none pooled
  assert.deepEqual(runChartSeries(row, now).timingMarks.map((mark) => mark.threshold), [90000, null]);
  const lead = leadLaneSeries(row, now).find((lane) => lane.name === "f384");
  assert.deepEqual(lead.slots.map((slot) => slot.threshold), [80000, 25200]);

  // a variant without the history for a threshold still draws none
  short.timing_baseline.status = "insufficient_history";
  const [unjudged] = mergeVariantRows([long, short]);
  assert.equal(detailRows(unjudged, now, false).rows[0].run.timingReference, undefined);
  assert.deepEqual(leadLaneSeries(unjudged, now).find((lane) => lane.name === "f384").slots
    .map((slot) => slot.threshold), [80000, null]);
});

test("merged cadence accounts for interleaved init hours and the gap across midnight", () => {
  const { long, short } = variantPair();
  long.init_hours = ["00", "12"];
  short.init_hours = ["06", "18"];
  long.cadence_hours = short.cadence_hours = 12;
  assert.equal(mergeVariantRows([long, short])[0].cadence_hours, 6);
  short.init_hours = ["23"];
  short.cadence_hours = 24;
  assert.equal(mergeVariantRows([long, short])[0].cadence_hours, 1);
});

test("moves facets out of their own bands once the joint is published", () => {
  const flat = facetedProduct();
  assert.deepEqual(facetRowsOf(flat), []);

  const joint = jointProduct();
  assert.ok(facetRowsOf(joint).length > 0);
  // facets own their own rows now, so a band of their own would only repeat
  // the run total the details table already carries
  assert.deepEqual(
    bandsOf(joint).map((band) => `${band.kind}:${band.label}`),
    ["lead:10d", "lead:1d"],
  );
});

test("sizes a lead group by its share of the run, never below its label", () => {
  // counts arrive cumulative: f000 owns 100 of the run's 400, f240 the other
  // 300. Each group starts at the 12px a two-character label needs, then shares
  // an allowance the size of the axis again.
  const extents = leadExtents(facetedProduct());
  assert.equal(extents.get("f000"), 12 + 0.25 * 24);
  assert.equal(extents.get("f240"), 12 + 0.75 * 24);
  assert.ok(extents.get("f240") > extents.get("f000"));

  // even a group that is a rounding error keeps room to name itself
  const lopsided = facetedProduct();
  const [init] = lopsided.recent_inits;
  init.lead_groups[0].leads_expected = 1;
  init.lead_groups[0].leads_available = 1;
  init.lead_groups[1].leads_expected = 4000;
  init.lead_groups[1].leads_available = 1;
  const floored = leadExtents(lopsided);
  assert.ok(floored.get("f000") >= 12);
  assert.ok(floored.get("f240") > floored.get("f000") * 2);

  // a product that reports no counts splits the allowance evenly
  const uncounted = facetedProduct();
  for (const group of uncounted.recent_inits[0].lead_groups) {
    delete group.leads_expected;
    delete group.leads_available;
  }
  assert.deepEqual([...leadExtents(uncounted).values()], [24, 24]);
});

test("compacts lead columns when facets own the rows", () => {
  const product = facetedProduct();
  const regular = leadExtents(product);
  const compact = compactLeadExtents(product);

  assert.ok(compact.get("f000") < regular.get("f000"));
  assert.ok(compact.get("f000") >= 12);
  assert.ok(compact.get("f240") < regular.get("f240"));
  assert.ok(compact.get("f240") > compact.get("f000"));
});

test("offers one view per facet dimension, opening on the lead grid", () => {
  // nothing to cycle without a joint: the lead grid is the only view
  assert.deepEqual(
    viewsOf(facetedProduct()).map((view) => view.rows),
    ["lead time"],
  );

  const joint = jointProduct();
  assert.deepEqual(
    viewsOf(joint).map((view) => view.rows),
    ["lead time", "component", "member"],
  );
  // clicking wraps back to the lead grid, in both directions
  assert.equal(viewAt(joint, 0).dimension, null);
  assert.equal(viewAt(joint, 1).dimension, "component");
  assert.equal(viewAt(joint, 2).dimension, "member");
  assert.equal(viewAt(joint, 3).dimension, null);
  assert.equal(viewAt(joint, -1).dimension, "member");
});

test("a facet view shows only its own dimension's rows", () => {
  const joint = jointProduct();
  assert.deepEqual(
    facetRowsOf(joint, "component").map((facet) => facet.label),
    ["pgrb2a.0p50"],
  );
  assert.deepEqual(
    facetRowsOf(joint, "member").map((facet) => facet.label),
    ["control"],
  );
  // both gutters leave enough room for all ten compact run blocks
  assert.equal(runsThatFitFacetRows(joint, 390, "component"), 10);
  assert.equal(runsThatFitFacetRows(joint, 390, "member"), 10);
});

test("abbreviates long facet axis labels without changing their data labels", () => {
  const abbreviations = new Map([
    ["cloud and convection", "cloud/conv"],
    ["native levels", "nat lvls"],
    ["pgrb2a.0p50", "pgrb2a"],
    ["precipitation and snow", "precip/snow"],
    ["pressure levels", "prs lvls"],
    ["solar radiation", "solar"],
    ["surface state", "sfc state"],
    ["control", "ctl"],
    ["perturbed members", "pert"],
  ]);
  for (const [label, abbreviation] of abbreviations) {
    assert.equal(facetAxisLabel({ label }), abbreviation);
  }
  assert.equal(facetAxisLabel({ label: "wind" }), "wind");
});

test("gives every facet in the joint its own labelled row", () => {
  const joint = jointProduct();
  assert.deepEqual(
    facetRowsOf(joint).map((facet) => facet.label),
    ["pgrb2a.0p50", "control"],
  );

  // a facet the joint never reports gets no row
  const partial = jointProduct();
  for (const group of partial.recent_inits[0].lead_groups) {
    group.facets = group.facets.filter((facet) => facet.dimension === "component");
  }
  assert.deepEqual(
    facetRowsOf(partial).map((facet) => facet.label),
    ["pgrb2a.0p50"],
  );
});

test("keeps the lead grid usable when a joint reports nothing", () => {
  // the validator accepts an empty facets array, so this is supported input
  const empty = jointProduct();
  for (const group of empty.recent_inits[0].lead_groups) group.facets = [];
  assert.deepEqual(facetRowsOf(empty), []);
  // no facet views to cycle to, and the lead measurements still render
  assert.deepEqual(
    viewsOf(empty).map((view) => view.rows),
    ["lead time"],
  );
  assert.deepEqual(
    bandsOf(empty).map((band) => `${band.kind}:${band.label}`),
    ["lead:10d", "lead:1d"],
  );

  // a rollback drops the key entirely
  const rolledBack = jointProduct();
  for (const group of rolledBack.recent_inits[0].lead_groups) delete group.facets;
  assert.deepEqual(
    viewsOf(rolledBack).map((view) => view.rows),
    ["lead time"],
  );
  assert.equal(bandsOf(rolledBack).length, 2);
});

test("draws a facet row for anything the joint reported in the window", () => {
  // a rollout leaves the window mixed: the newest run has not reported yet
  const mixed = jointProduct();
  const older = mixed.recent_inits[0];
  const newest = JSON.parse(JSON.stringify(older));
  newest.init_time = "2026-07-26T06:00:00Z";
  for (const group of newest.lead_groups) group.facets = [];
  mixed.recent_inits = [older, newest];

  assert.ok(facetRowsOf(mixed).length > 0);
  // rows come from the whole window, not just the newest run
  assert.deepEqual(
    facetRowsOf(mixed).map((facet) => facet.label),
    ["pgrb2a.0p50", "control"],
  );
  // and the newest run's own cells read as unobserved rather than vanishing
  assert.deepEqual(facetsAt(mixed, newest, "f240"), []);

  // a facet the schema never declared still earns a row, since it was measured
  const undeclared = jointProduct();
  undeclared.facet_groups = undeclared.facet_groups.filter(
    (facet) => facet.dimension === "component",
  );
  assert.deepEqual(
    facetRowsOf(undeclared).map((facet) => facet.label),
    ["pgrb2a.0p50", "control"],
  );
});

test("fits run blocks of lead columns to the width, once facets own the rows", () => {
  const joint = jointProduct();
  // each lane keeps the text floor; two lanes double the fitted run count
  assert.equal(runsThatFitFacetRows(joint, 390), 10);
  assert.equal(runsThatFitFacetRows(joint, 240), 8);
  assert.equal(runsThatFitFacetRows(joint, 200), 6);
  assert.equal(runsThatFitFacetRows(joint, 1200), 10);
  // never zero, and an unmeasured row shows everything rather than nothing
  assert.equal(runsThatFitFacetRows(joint, 80), 2);
  assert.equal(runsThatFitFacetRows(joint, 0), 10);
});

test("orders a lead group's facets as the product declares them", () => {
  const joint = jointProduct();
  const init = joint.recent_inits[0];
  assert.deepEqual(
    facetsAt(joint, init, "f240").map((facet) => facet.label),
    ["pgrb2a.0p50", "control"],
  );
  assert.deepEqual(
    facetsAt(joint, init, "f000").map((facet) => facet.label),
    ["pgrb2a.0p50", "control"],
  );
  // a product without the joint has nothing to nest
  const flat = facetedProduct();
  assert.deepEqual(facetsAt(flat, flat.recent_inits[0], "f240"), []);
});

test("a nested square names its facet and the lead it arrived under", () => {
  const joint = jointProduct();
  const init = joint.recent_inits[0];
  const [facet] = facetsAt(joint, init, "f240");
  const band = {
    kind: "facet",
    key: facet.name,
    label: facet.label,
    dimension: facet.dimension,
    lead: "10d",
  };
  assert.equal(
    cellTitle(band, init, cellOf({ ...band, kind: "facet" }, init), false),
    "pgrb2a.0p50 (component) · lead 10d · 07-26 00z · 200 / 400 arrivals · processing · delayed",
  );
});

test("rejects a malformed joint the same way as run-level facets", () => {
  const current = dashboard();
  current.v = 2;
  const [product] = current.groups[0].products;
  product.facet_groups = [
    { dimension: "component", name: "component:pgrb2a", label: "pgrb2a" },
  ];
  product.recent_inits = [
    {
      init_time: "2026-07-25T12:00:00Z",
      status: "in_flight",
      lead_groups: [
        {
          name: "f000",
          status: "in_flight",
          facets: [
            {
              dimension: "component",
              name: "component:pgrb2a",
              label: "pgrb2a",
              status: "in_flight",
              completion_pct: 0.5,
              dependencies_available: 5,
              dependencies_expected: 10,
            },
          ],
        },
      ],
    },
  ];
  assert.equal(validateDashboard(current), current);

  const broken = JSON.parse(JSON.stringify(current));
  broken.groups[0].products[0].recent_inits[0].lead_groups[0].facets[0].dependencies_available = 99;
  assert.throws(() => validateDashboard(broken), /invalid pipeline facet/i);

  // the schema itself is checked before its facets, so old JSON carrying a
  // joint is still rejected as the wrong schema
  const wrongVersion = JSON.parse(JSON.stringify(current));
  wrongVersion.v = 1;
  assert.throws(
    () => validateDashboard(wrongVersion),
    /invalid pipeline dashboard/i,
  );
});

test("measures a lead band by its own share, not the cumulative count", () => {
  const product = facetedProduct();
  const [longest] = bandsOf(product);
  const cell = cellOf(longest, product.recent_inits[0]);
  // 175/400 cumulative becomes 75/300 once the band below it is taken out
  assert.equal(cell.state, "in_flight");
  assert.equal(cell.timing, "delayed");
  assert.equal(cell.completion, 0.25);
});

test("preserves delayed timing on an empty pending lead band", () => {
  const product = facetedProduct();
  const init = product.recent_inits[0];
  init.status = "pending";
  init.timing = "delayed";
  init.completion_pct = 0;
  for (const group of init.lead_groups) {
    group.status = "pending";
    group.timing = "delayed";
    group.completion_pct = 0;
    group.leads_available = 0;
  }

  const cell = cellOf(bandsOf(product)[0], init);
  assert.equal(cell.state, "pending");
  assert.equal(cell.timing, "delayed");
  assert.equal(cell.completion, 0);
});

test("names what a square measured, facet first, in its hover label", () => {
  const product = facetedProduct();
  const init = product.recent_inits[0];
  const facetBand = {
    kind: "facet",
    key: "component:pgrb2a",
    label: "pgrb2a.0p50",
    dimension: "component",
  };
  assert.equal(
    cellTitle(facetBand, init, cellOf(facetBand, init), false),
    "pgrb2a.0p50 (component) · 07-26 00z · 200 / 400 arrivals · processing · delayed",
  );

  const leadBand = bandsOf(product).find((band) => band.label === "1d");
  assert.equal(
    cellTitle(leadBand, init, cellOf(leadBand, init), false),
    "lead 1d · 07-26 00z · 100% · complete · on time",
  );

  // the unit agrees with the total: a band holding one arrival is not "1 arrivals",
  // and an empty one is still "0 / 1 arrival"
  assert.match(
    cellTitle(facetBand, init, { ...cellOf(facetBand, init), available: 1, expected: 1 }, false),
    /1 \/ 1 arrival ·/,
  );
  assert.match(
    cellTitle(facetBand, init, { ...cellOf(facetBand, init), available: 0, expected: 1 }, false),
    /0 \/ 1 arrival ·/,
  );
});

test("reads an unreported band as unobserved rather than a failure", () => {
  const product = facetedProduct();
  const band = {
    kind: "facet",
    key: "component:pgrb2a",
    label: "pgrb2a.0p50",
    dimension: "component",
  };
  const blind = { ...product.recent_inits[0], status: "unobserved" };
  assert.equal(cellOf(band, blind).state, "unobserved");
  assert.match(
    cellTitle(band, blind, cellOf(band, blind), false),
    /no probe visibility; not a publication failure/,
  );

  const missing = { ...product.recent_inits[0], facets: [] };
  assert.equal(cellOf(band, missing).state, "unobserved");
});

test("shows exact and relative ETA in the selected timezone", () => {
  assert.equal(
    etaLineText(
      "2026-07-26T14:45:00Z",
      Date.parse("2026-07-26T13:00:00Z"),
      false,
    ),
    "ETA 14:45 (in 1h 45m)",
  );
  assert.equal(
    clockTime("2026-07-26T14:45:00Z", "America/Chicago"),
    "09:45",
  );
});

test("retains live horizon status, time, and duration in details", () => {
  const product = {
    recent_inits: [
      {
        init_time: "2026-07-26T06:00:00Z",
        status: "complete",
        lead_groups: [
          { status: "complete", latency_s: 1200 },
          { status: "complete", latency_s: 2700 },
        ],
      },
      {
        init_time: "2026-07-26T12:00:00Z",
        status: "in_flight",
        lead_groups: [
          { status: "complete", latency_s: 1800 },
          { status: "in_flight" },
        ],
      },
    ],
    lead_group_stats: [
      { name: "f024", label: "1d", p50_s: 1200, p95_s: 1800, p99_s: 2400 },
      { name: "f072", label: "3d", p50_s: 2400, p95_s: 3600, p99_s: 4800 },
    ],
  };
  assert.deepEqual(
    detailRows(product, Date.parse("2026-07-26T12:30:00Z"), false),
    {
      lastHeader: "last run · 07-26 06z",
      runHeader: "current run · 07-26 12z",
      statsHeader: "time after init",
      rows: [
        {
          name: "f024",
          label: "1d",
          last: {
            status: "complete",
            state: "complete",
            timing: null,
            time: "06:20",
            duration: "20m",
            lag: "—",
          },
          run: {
            status: "complete",
            state: "complete",
            timing: null,
            time: "12:30",
            duration: "30m",
            lag: "—",
          },
          p50: "20m",
          p95: "30m",
          p99: "40m",
          threshold: "—",
        },
        {
          name: "f072",
          label: "3d",
          last: {
            status: "complete",
            state: "complete",
            timing: null,
            time: "06:45",
            duration: "45m",
            lag: "—",
          },
          run: {
            status: "processing",
            state: "in_flight",
            timing: null,
            time: "ETA 13:00",
            duration: "30m 0s",
            lag: "—",
          },
          p50: "40m",
          p95: "1h",
          p99: "1h 20m",
          threshold: "—",
        },
      ],
      lagged: false,
    },
  );
});

test("treats a delayed pending init as the current run in details", () => {
  const product = {
    recent_inits: [
      {
        init_time: "2026-07-26T12:00:00Z",
        status: "pending",
        timing: "delayed",
        lead_groups: [{ status: "pending", timing: "delayed" }],
      },
    ],
    lead_group_stats: [{ label: "1d", p50_s: 1200, p95_s: 1800, p99_s: 2400 }],
  };

  const details = detailRows(product, Date.parse("2026-07-26T12:45:00Z"), false);
  assert.equal(details.runHeader, "current run · 07-26 12z");
  assert.equal(details.rows[0].run.status, "pending");
  assert.equal(details.rows[0].run.duration, "45m 0s");
});

test("names the init sample the percentile columns summarise", () => {
  const product = {
    recent_inits: [
      {
        init_time: "2026-07-26T06:00:00Z",
        status: "complete",
        lead_groups: [{ status: "complete", latency_s: 1200 }],
      },
    ],
    latency_stats: {
      p50_s: 1200,
      p95_s: 1800,
      p99_s: 2400,
      sample_init_count: 1394,
    },
    lead_group_stats: [{ label: "1d", p50_s: 1200, p95_s: 1800, p99_s: 2400 }],
  };

  assert.equal(
    detailRows(product, Date.parse("2026-07-26T07:00:00Z"), false).statsHeader,
    "time after init · 1,394 samples",
  );

  // a product monitored since its first init has a sample of exactly one
  product.latency_stats.sample_init_count = 1;
  assert.equal(
    detailRows(product, Date.parse("2026-07-26T07:00:00Z"), false).statsHeader,
    "time after init \u00b7 1 sample",
  );

  product.latency_stats.sample_init_count = 0;
  assert.equal(
    detailRows(product, Date.parse("2026-07-26T07:00:00Z"), false).statsHeader,
    "time after init",
  );
});

test("shows the last and upcoming runs while waiting for the next init", () => {
  const product = {
    recent_inits: [
      {
        init_time: "2026-07-26T06:00:00Z",
        status: "complete",
        lead_groups: [
          { status: "complete", latency_s: 1200 },
          { status: "complete", latency_s: 2700 },
        ],
      },
    ],
    lead_group_stats: [
      { label: "1d", p50_s: 1200, p95_s: 1800, p99_s: 2400 },
      { label: "3d", p50_s: 2400, p95_s: 3600, p99_s: 4800 },
    ],
    next_expected_init: "2026-07-26T12:00:00Z",
  };

  const details = detailRows(
    product,
    Date.parse("2026-07-26T07:00:00Z"),
    false,
  );

  assert.equal(details.lastHeader, "last run · 07-26 06z");
  assert.equal(details.runHeader, "upcoming run · 07-26 12z");
  assert.deepEqual(
    details.rows.map(({ last, run }) => ({ last, run })),
    [
      {
        last: {
          status: "complete",
          state: "complete",
          timing: null,
          time: "06:20",
          duration: "20m",
          lag: "—",
        },
        run: {
          status: "upcoming",
          state: "upcoming",
          timing: null,
          time: "ETA 12:30",
          duration: "—",
          lag: "—",
        },
      },
      {
        last: {
          status: "complete",
          state: "complete",
          timing: null,
          time: "06:45",
          duration: "45m",
          lag: "—",
        },
        run: {
          status: "upcoming",
          state: "upcoming",
          timing: null,
          time: "ETA 13:00",
          duration: "—",
          lag: "—",
        },
      },
    ],
  );
});

test("groups component and member readiness for the displayed init", () => {
  const product = {
    recent_inits: [
      {
        init_time: "2026-07-26T12:00:00Z",
        status: "in_flight",
        facets: [
          {
            dimension: "component",
            label: "pgrb2a",
            status: "in_flight",
            completion_pct: 0.75,
            dependencies_available: 3,
            dependencies_expected: 4,
          },
          {
            dimension: "member",
            label: "control",
            status: "complete",
            completion_pct: 1,
            dependencies_available: 4,
            dependencies_expected: 4,
          },
        ],
      },
    ],
  };

  assert.deepEqual(facetRows(product), [
    {
      name: undefined,
      dimension: "component",
      label: "pgrb2a",
      status: "processing",
      state: "in_flight",
      timing: null,
      completion: 0.75,
      count: "3 / 4 observed",
    },
    {
      name: undefined,
      dimension: "member",
      label: "control",
      status: "complete",
      state: "complete",
      timing: null,
      completion: 1,
      count: "4 / 4 observed",
    },
  ]);
});

// A facet reports no timing of its own, so its row inherits the run's — the
// grid's facet squares already do, and the two must not disagree about whether
// the same in-flight work is on time.
test("facet rows take the timing of the run they describe", () => {
  const product = {
    recent_inits: [
      {
        init_time: "2026-07-26T12:00:00Z",
        status: "in_flight",
        timing: "on_time",
        facets: [
          {
            dimension: "component",
            label: "pgrb2a",
            status: "in_flight",
            completion_pct: 0.5,
            dependencies_available: 2,
            dependencies_expected: 4,
          },
        ],
      },
    ],
  };

  assert.deepEqual(
    facetRows(product).map(({ status, timing }) => ({ status, timing })),
    [{ status: "processing", timing: "on_time" }],
  );
});

function readyPipelineLag(overrides = {}) {
  return {
    status: "ready",
    basis: "whole_run",
    source_ids: ["external-noaa-gfs-aws"],
    window_days: 365,
    window_start: "2025-07-25T18:00:00Z",
    window_end: "2026-07-25T18:00:00Z",
    generated_at: "2026-07-25T18:00:00Z",
    stats: {
      p50_s: 900,
      p95_s: 1800,
      p99_s: 2700,
      avg_s: 1200,
      sample_init_count: 1204,
      sample_day_count: 301,
    },
    ...overrides,
  };
}

function lagProduct(recentInits, pipelineLag = readyPipelineLag()) {
  return {
    source_label: null,
    row_label: "dynamical.org · virtual",
    recent_inits: recentInits,
    pipeline_lag: pipelineLag,
    lead_group_stats: [
      {
        name: "forecast",
        label: "3d",
        leads_in_group: 13,
        p50_s: 4100,
        p95_s: 5000,
        p99_s: 6100,
      },
    ],
    latency_stats: { p50_s: 4100, p95_s: 5000, p99_s: 6100, sample_init_count: 24 },
  };
}

test("identifies dynamical rows without deriving lag from their siblings", () => {
  assert.equal(isDynamicalRow({ source_label: null }), true);
  assert.equal(isDynamicalRow({ source_label: "AWS" }), false);
});

const HRRR_FAMILIES = ["nat", "prs", "sfc"];

function hrrrFacets(completedAt, overrides = {}) {
  return [...HRRR_FAMILIES, "subh"].map((family, index) => {
    const override = overrides[family] ?? {};
    const at = new Date(Date.parse(completedAt) + index * 60_000).toISOString();
    return {
      dimension: "component",
      name: `component:conus/${family}`,
      label: family,
      status: "complete",
      completion_pct: 1,
      dependencies_available: 1,
      dependencies_expected: 1,
      completed_at: at,
      ...override,
    };
  });
}

test("validates optional facet completion timestamps while accepting old payloads", () => {
  const old = dashboard();
  old.groups[0].products[0].recent_inits = [
    {
      init_time: "2026-07-25T12:00:00Z",
      facets: hrrrFacets("2026-07-25T12:30:00Z").map(
        ({ completed_at: _completedAt, ...facet }) => facet,
      ),
    },
  ];
  assert.equal(validateDashboard(old), old);

  const current = structuredClone(old);
  current.groups[0].products[0].recent_inits[0].facets = hrrrFacets(
    "2026-07-25T12:30:00Z",
  );
  current.groups[0].products[0].recent_inits[0].facets[0].completed_at =
    "2026-07-25T12:30:00+00:00";
  assert.equal(validateDashboard(current), current);

  for (const completedAt of ["not-a-timestamp", "2026-07-25T07:30:00-05:00"]) {
    const invalid = structuredClone(current);
    invalid.groups[0].products[0].recent_inits[0].facets[0].completed_at =
      completedAt;
    assert.throws(() => validateDashboard(invalid), /invalid pipeline facet/i);
  }
});

function lagInit(init_time, pipeline_lag_s, status = "complete", latency_s) {
  const arrived = latency_s ?? (status === "complete" ? 4000 : null);
  const init = {
    init_time,
    status,
    latency_s: arrived,
    lead_groups: [{ name: "forecast", status, latency_s: arrived }],
  };
  if (pipeline_lag_s !== undefined) init.pipeline_lag_s = pipeline_lag_s;
  return init;
}

/* A source row beside the virtual: the same horizon, under the name the source
   gives it. Its arrivals are what the "behind source" column subtracts. */

function lagSourceRow(inits, overrides = {}) {
  return {
    id: "external-noaa-gfs-aws",
    source_label: "AWS",
    lead_group_stats: [
      { name: "f072", label: "3d", leads_in_group: 13, p50_s: 3600 },
    ],
    // a source names the horizon after its own last lead, where the store
    // names it after the forecast it publishes
    recent_inits: inits.map((init) => ({
      ...init,
      lead_groups: init.lead_groups.map((group) => ({ ...group, name: "f072" })),
    })),
    ...overrides,
  };
}

function lagAt(product, sources, now = "2026-07-25T14:00:00Z") {
  const details = detailRows(product, Date.parse(now), false, sources);
  return { lagged: details.lagged, rows: details.rows };
}

test("validates ready and pending published pipeline lag", () => {
  const current = dashboard();
  const [product] = current.groups[0].products;
  product.pipeline_lag = readyPipelineLag({
    stats: {
      p50_s: -60,
      p95_s: 0,
      p99_s: 30,
      avg_s: -10,
      sample_init_count: 2,
      sample_day_count: 1,
    },
  });
  product.recent_inits = [
    { init_time: "2026-07-25T06:00:00Z", pipeline_lag_s: 0 },
    { init_time: "2026-07-25T12:00:00Z", pipeline_lag_s: -30 },
  ];
  assert.equal(validateDashboard(current), current);

  product.pipeline_lag = {
    ...readyPipelineLag(),
    status: "pending",
    window_start: null,
    window_end: null,
    generated_at: null,
    stats: null,
  };
  assert.equal(validateDashboard(current), current);

  product.pipeline_lag = readyPipelineLag({
    stats: {
      p50_s: 0.828933,
      p95_s: 3600.828933,
      p99_s: 3600.8289329999993,
      avg_s: 1800.828933,
      sample_init_count: 12,
      sample_day_count: 3,
    },
  });
  assert.equal(validateDashboard(current), current);
});

test("malformed optional lag fields degrade only the affected lag", () => {
  const malformed = [
    null,
    readyPipelineLag({ status: "stale" }),
    readyPipelineLag({ basis: "recent_runs" }),
    readyPipelineLag({ source_ids: [] }),
    readyPipelineLag({ window_days: 0 }),
    readyPipelineLag({ window_start: "2025-07-25T13:00:00-05:00" }),
    readyPipelineLag({ stats: null }),
    readyPipelineLag({ stats: { sample_init_count: 0, sample_day_count: 0 } }),
    readyPipelineLag({
      stats: {
        p50_s: null,
        p95_s: null,
        p99_s: null,
        avg_s: null,
        sample_init_count: 1,
        sample_day_count: 1,
      },
    }),
    readyPipelineLag({
      stats: {
        p50_s: 3,
        p95_s: 2,
        p99_s: 1,
        avg_s: 2,
        sample_init_count: 3,
        sample_day_count: 3,
      },
    }),
    { ...readyPipelineLag(), status: "pending", stats: null },
  ];
  for (const pipelineLag of malformed) {
    const invalid = dashboard();
    const [affected] = invalid.groups[0].products;
    affected.source_label = null;
    affected.pipeline_lag = pipelineLag;
    const sibling = {
      ...lagProduct([lagInit("2026-07-25T12:00:00Z", 60)]),
      id: "noaa-gfs-forecast-virtual",
    };
    invalid.groups[0].products.push(sibling);

    assert.equal(validateDashboard(invalid), invalid);
    // a malformed lag block names no source, so the row gets no column at all
    assert.deepEqual(lagSources(affected, invalid.groups[0].products), []);
    assert.equal(
      lagSources(sibling, [...invalid.groups[0].products, lagSourceRow([])])
        .length,
      1,
    );
  }
});

test("a horizon reads its lag against the source's own arrival for it", () => {
  const product = lagProduct([
    lagInit("2026-07-25T06:00:00Z", undefined, "complete", 3900),
    lagInit("2026-07-25T12:00:00Z", undefined, "complete", 4300),
  ]);
  const sources = [
    lagSourceRow([
      lagInit("2026-07-25T06:00:00Z", undefined, "complete", 3600),
      lagInit("2026-07-25T12:00:00Z", undefined, "complete", 4000),
    ]),
  ];

  const { lagged, rows } = lagAt(product, sources);
  assert.equal(lagged, true);
  // the last run is the one the horizon row reports, and its lag is that run's
  // own arrival less the source's for the same horizon
  assert.equal(rows[0].last.lag, "5m");
  assert.equal(rows[0].last.duration, "1h 12m");

  // a source that landed after us keeps its sign, and an identical pair is 0s
  const ahead = [
    lagSourceRow([lagInit("2026-07-25T12:00:00Z", undefined, "complete", 4600)]),
  ];
  assert.equal(lagAt(product, ahead).rows[0].last.lag, "−5m");
  const together = [
    lagSourceRow([lagInit("2026-07-25T12:00:00Z", undefined, "complete", 4300)]),
  ];
  assert.equal(lagAt(product, together).rows[0].last.lag, "0s");
});

function selectedFamiliesLag(overrides = {}) {
  return readyPipelineLag({
    basis: "selected_families",
    family_group_names: ["component:atmos/pgrb2a.0p50", "component:atmos/pgrb2b.0p50"],
    ...overrides,
  });
}

test("a selected-families lag needs its families named, each once", () => {
  const valid = dashboard();
  const [product] = valid.groups[0].products;
  product.source_label = null;
  const source = lagSourceRow([], { row_label: "AWS" });
  valid.groups[0].products.push(source);

  product.pipeline_lag = selectedFamiliesLag();
  assert.equal(validateDashboard(valid), valid);
  assert.deepEqual(lagSources(product, valid.groups[0].products), [source]);

  for (const names of [undefined, null, [], [""], [1], ["a", "a"], "a"]) {
    product.pipeline_lag = selectedFamiliesLag({ family_group_names: names });
    assert.equal(validateDashboard(valid), valid);
    assert.deepEqual(lagSources(product, valid.groups[0].products), []);
  }

  // the older bases neither need nor read the list
  product.pipeline_lag = readyPipelineLag();
  assert.deepEqual(lagSources(product, valid.groups[0].products), [source]);
  product.pipeline_lag = readyPipelineLag({ basis: "shared_nat_prs_sfc" });
  assert.deepEqual(lagSources(product, valid.groups[0].products), [source]);
});

test("only a selected-families lag explains what it was measured against", () => {
  assert.equal(lagBasisNote(readyPipelineLag()), null);
  assert.equal(lagBasisNote(readyPipelineLag({ basis: "shared_nat_prs_sfc" })), null);
  const note = lagBasisNote(selectedFamiliesLag());
  assert.equal(
    note,
    "Lag uses the source file families required by this dataset, not the source's whole run.",
  );
  // the feed's own family names never reach the reader
  assert.doesNotMatch(note, /component|pgrb2/);
  assert.equal(lagBasisNote(selectedFamiliesLag({ family_group_names: [] })), null);
});

test("a selected-families lag reads the source's arrival from its own run's map", () => {
  const ours = (sourceLeadGroups) => {
    const init = lagInit("2026-07-25T12:00:00Z", 999, "complete", 4300);
    if (sourceLeadGroups !== undefined) init.source_lead_groups = sourceLeadGroups;
    return init;
  };
  // the source's whole run straggled in an hour later, on a family this
  // dataset does not read; its row keeps saying so
  const straggler = lagSourceRow([
    lagInit("2026-07-25T12:00:00Z", undefined, "complete", 8000),
  ]);
  const at = (sourceLeadGroups, lag = selectedFamiliesLag()) =>
    lagAt(lagProduct([ours(sourceLeadGroups)], lag), [straggler]);

  const measured = at({ forecast: 4000 });
  assert.equal(measured.lagged, true);
  assert.equal(measured.rows[0].last.lag, "5m");
  assert.equal(at({ forecast: 4600 }).rows[0].last.lag, "−5m");
  // the source row itself is left as it was
  assert.equal(straggler.recent_inits[0].lead_groups[0].latency_s, 8000);

  // not known: explicit null, a missing key, a missing map, a malformed one —
  // none falls back to the source's whole run or to the run's scalar lag
  for (const unknown of [
    { forecast: null },
    { other: 4000 },
    undefined,
    null,
    { forecast: "4000" },
    { forecast: true },
    { forecast: Number.NaN },
    { forecast: 4000, other: "late" },
    [4000],
    "4000",
  ]) {
    const { lagged, rows } = at(unknown);
    assert.equal(lagged, true);
    assert.equal(rows[0].last.lag, "—", JSON.stringify(unknown));
  }

  // our own horizon still out has no lag, whatever the map says
  const running = lagProduct(
    [{ ...ours({ forecast: 4000 }), status: "in_flight", lead_groups: [{ name: "forecast", status: "in_flight", latency_s: null }] }],
    selectedFamiliesLag(),
  );
  assert.equal(lagAt(running, [straggler]).rows[0].run.lag, "—");

  // malformed selected-families metadata computes nothing, even when a caller
  // hands detailRows a source directly — and never falls back to the source row
  for (const lag of [
    selectedFamiliesLag({ family_group_names: undefined }),
    selectedFamiliesLag({ family_group_names: [] }),
    selectedFamiliesLag({ family_group_names: ["a", "a"] }),
    selectedFamiliesLag({ family_group_names: [""] }),
    selectedFamiliesLag({ status: "stale" }),
  ]) {
    const { rows } = at({ forecast: 4000 }, lag);
    assert.equal(rows[0].last.lag, "—", JSON.stringify(lag));
  }

  // the older bases ignore the map and keep subtracting the source row
  assert.equal(at({ forecast: 4000 }, readyPipelineLag()).rows[0].last.lag, "−1h 2m");
});

test("group aliases keep old section ids without colliding", () => {
  const groups = [
    { id: "noaa-gefs", aliases: ["noaa-gefs-long", "noaa-gefs-short", "noaa-gefs-long"] },
    { id: "noaa-gfs", aliases: ["noaa-gefs", "shared", "bad id", "", 7] },
    { id: "noaa-hrrr", aliases: ["shared"] },
    { id: "ecmwf-ifs", aliases: "noaa-gefs-long" },
    { id: "dwd-icon-eu" },
  ];
  assert.deepEqual(
    Object.fromEntries(groupAliases(groups)),
    {
      "noaa-gefs": ["noaa-gefs-long", "noaa-gefs-short"],
      // a real group's id, and one two groups claim, belong to neither
      "noaa-gfs": [],
      "noaa-hrrr": [],
      "ecmwf-ifs": [],
      "dwd-icon-eu": [],
    },
  );
  const current = dashboard();
  current.v = 3;
  current.groups[0].aliases = ["noaa-gfs-old"];
  assert.equal(validateDashboard(current), current);
});

test("a lag needs the same horizon, landed on both sides", () => {
  const product = lagProduct([
    lagInit("2026-07-25T12:00:00Z", undefined, "complete", 4300),
  ]);
  const arrived = lagInit("2026-07-25T12:00:00Z", undefined, "complete", 4000);

  // the source labels the horizon the same way but over a different span
  const widerGroup = lagSourceRow([arrived], {
    lead_group_stats: [
      { name: "f072", label: "3d", leads_in_group: 9, p50_s: 3600 },
    ],
  });
  assert.equal(lagAt(product, [widerGroup]).rows[0].last.lag, "—");

  // the source has no run for this init
  const elsewhere = lagSourceRow([
    lagInit("2026-07-25T06:00:00Z", undefined, "complete", 4000),
  ]);
  assert.equal(lagAt(product, [elsewhere]).rows[0].last.lag, "—");

  // the source's own horizon is still out
  const running = lagSourceRow([
    lagInit("2026-07-25T12:00:00Z", undefined, "in_flight"),
  ]);
  assert.equal(lagAt(product, [running]).rows[0].last.lag, "—");

  // and our horizon is still out
  const waiting = lagProduct([
    lagInit("2026-07-25T12:00:00Z", undefined, "in_flight"),
  ]);
  assert.equal(lagAt(waiting, [lagSourceRow([arrived])]).rows[0].run.lag, "—");
});

test("a horizon the payload cannot identify is not measured", () => {
  const product = lagProduct([
    lagInit("2026-07-25T12:00:00Z", undefined, "complete", 4300),
  ]);
  const arrived = lagInit("2026-07-25T12:00:00Z", undefined, "complete", 4000);

  // the source's groups arrive in a different order than its own shapes: the
  // name each group carries is what says which horizon it is, not its position
  const reordered = lagSourceRow([arrived], {
    lead_group_stats: [
      { name: "f000", label: "0h", leads_in_group: 1, p50_s: 900 },
      { name: "f072", label: "3d", leads_in_group: 13, p50_s: 3600 },
    ],
    recent_inits: [
      {
        ...arrived,
        lead_groups: [
          { name: "f072", status: "complete", latency_s: 4000 },
          { name: "f000", status: "complete", latency_s: 900 },
        ],
      },
    ],
  });
  assert.equal(lagAt(product, [reordered]).rows[0].last.lag, "5m");

  // two of the source's groups print the same horizon: neither can be the one
  // this row means, so it reads no lag rather than the sooner of the two
  const collided = lagSourceRow([arrived], {
    lead_group_stats: [
      { name: "f000", label: "3d", leads_in_group: 13, p50_s: 900 },
      { name: "f072", label: "3d", leads_in_group: 13, p50_s: 3600 },
    ],
    recent_inits: [
      {
        ...arrived,
        lead_groups: [
          { name: "f000", status: "complete", latency_s: 900 },
          { name: "f072", status: "complete", latency_s: 4000 },
        ],
      },
    ],
  });
  assert.equal(lagAt(product, [collided]).rows[0].last.lag, "—");

  // a group of ours with no shape beside it, and a horizon of ours printed
  // twice, are both unmatchable
  const unnamed = lagProduct([
    {
      init_time: "2026-07-25T12:00:00Z",
      status: "complete",
      latency_s: 4300,
      lead_groups: [{ status: "complete", latency_s: 4300 }],
    },
  ]);
  assert.equal(lagAt(unnamed, [lagSourceRow([arrived])]).rows[0].last.lag, "—");

  const twice = lagProduct([
    lagInit("2026-07-25T12:00:00Z", undefined, "complete", 4300),
  ]);
  twice.lead_group_stats = [
    ...twice.lead_group_stats,
    { name: "shadow", label: "3d", leads_in_group: 13, p50_s: 4100 },
  ];
  for (const row of lagAt(twice, [lagSourceRow([arrived])]).rows) {
    assert.equal(row.last.lag, "—");
  }
});

test("a row reads one horizon in every cell, whatever order the payload used", () => {
  // two horizons, and an init that lists them the other way round
  const product = lagProduct([
    {
      init_time: "2026-07-25T12:00:00Z",
      status: "complete",
      latency_s: 4300,
      lead_groups: [
        { name: "forecast", status: "complete", latency_s: 4300 },
        { name: "short", status: "complete", latency_s: 900 },
      ],
    },
  ]);
  product.lead_group_stats = [
    { name: "short", label: "0h", leads_in_group: 1, p50_s: 900 },
    ...product.lead_group_stats,
  ];
  const source = lagSourceRow([], {
    lead_group_stats: [
      { name: "f000", label: "0h", leads_in_group: 1, p50_s: 800 },
      { name: "f072", label: "3d", leads_in_group: 13, p50_s: 3600 },
    ],
    recent_inits: [
      {
        init_time: "2026-07-25T12:00:00Z",
        status: "complete",
        latency_s: 4000,
        lead_groups: [
          { name: "f072", status: "complete", latency_s: 4000 },
          { name: "f000", status: "complete", latency_s: 780 },
        ],
      },
    ],
  });

  const [short, forecast] = lagAt(product, [source]).rows;
  // the lag has to sit beside the arrival it is a lag on: both cells of a row
  // describe that row's horizon, not the group that happened to be listed there
  assert.deepEqual([short.label, short.last.duration, short.last.lag], [
    "0h",
    "15m",
    "2m",
  ]);
  assert.deepEqual([forecast.label, forecast.last.duration, forecast.last.lag], [
    "3d",
    "1h 12m",
    "5m",
  ]);
});

test("a horizon neither side can identify is not measured either", () => {
  const arrived = lagInit("2026-07-25T12:00:00Z", undefined, "complete", 4000);

  // shapes that print no horizon and count no leads say nothing that could
  // match across two products, so they must not match each other
  const nameless = lagProduct([
    lagInit("2026-07-25T12:00:00Z", undefined, "complete", 4300),
  ]);
  nameless.lead_group_stats = [{ name: "forecast", p50_s: 4100 }];
  const bare = lagSourceRow([arrived], {
    lead_group_stats: [{ name: "f072", p50_s: 3600 }],
  });
  assert.equal(lagAt(nameless, [bare]).rows[0].last.lag, "—");

  // the same horizon reported twice in one run is not one arrival
  const product = lagProduct([
    lagInit("2026-07-25T12:00:00Z", undefined, "complete", 4300),
  ]);
  const twiceOnSource = lagSourceRow([arrived], {
    recent_inits: [
      {
        ...arrived,
        lead_groups: [
          { name: "f072", status: "complete", latency_s: 1000 },
          { name: "f072", status: "complete", latency_s: 4000 },
        ],
      },
    ],
  });
  assert.equal(lagAt(product, [twiceOnSource]).rows[0].last.lag, "—");

  const twiceOnOurs = lagProduct([
    {
      init_time: "2026-07-25T12:00:00Z",
      status: "complete",
      latency_s: 4300,
      lead_groups: [
        { name: "forecast", status: "complete", latency_s: 4300 },
        { name: "forecast", status: "complete", latency_s: 900 },
      ],
    },
  ]);
  const row = lagAt(twiceOnOurs, [lagSourceRow([arrived])]).rows[0];
  assert.equal(row.last.lag, "—");
  // and the row reports no arrival either, rather than picking one of the two
  assert.equal(row.last.duration, "—");
});

test("the current run reports a lag for each horizon that has landed", () => {
  const product = lagProduct([
    lagInit("2026-07-25T06:00:00Z", undefined, "complete", 4000),
    lagInit("2026-07-25T12:00:00Z", undefined, "complete", 4200),
  ]);
  product.recent_inits[1].status = "in_flight";
  const sources = [
    lagSourceRow([
      lagInit("2026-07-25T06:00:00Z", undefined, "complete", 3800),
      lagInit("2026-07-25T12:00:00Z", undefined, "complete", 4020),
    ]),
  ];

  const { rows } = lagAt(product, sources, "2026-07-25T13:20:00Z");
  assert.equal(rows[0].last.lag, "3m");
  assert.equal(rows[0].run.lag, "3m");
});

test("several sources compare against whichever published first", () => {
  const product = lagProduct(
    [lagInit("2026-07-25T12:00:00Z", undefined, "complete", 4300)],
    readyPipelineLag({
      source_ids: ["external-noaa-gfs-aws", "external-noaa-gfs-ftp"],
    }),
  );
  const mirrors = [
    lagSourceRow([lagInit("2026-07-25T12:00:00Z", undefined, "complete", 4200)]),
    lagSourceRow([lagInit("2026-07-25T12:00:00Z", undefined, "complete", 3400)], {
      id: "external-noaa-gfs-ftp",
      source_label: "NOMADS",
    }),
  ];

  assert.equal(lagAt(product, mirrors).rows[0].last.lag, "15m");
});

test("a lag whose source has no row here is not measured at all", () => {
  const product = lagProduct([
    lagInit("2026-07-25T12:00:00Z", undefined, "complete", 4300),
  ]);
  const aws = lagSourceRow([
    lagInit("2026-07-25T12:00:00Z", undefined, "complete", 4200),
  ]);
  assert.equal(lagSources(product, [aws, product]).length, 1);

  // one of two mirrors missing would measure the wrong distance, not a shorter
  // one, so the whole comparison goes
  const paired = lagProduct(
    [lagInit("2026-07-25T12:00:00Z", undefined, "complete", 4300)],
    readyPipelineLag({
      source_ids: ["external-noaa-gfs-aws", "external-noaa-gfs-ftp"],
    }),
  );
  assert.deepEqual(lagSources(paired, [aws, paired]), []);
  assert.equal(lagAt(paired, lagSources(paired, [aws, paired])).lagged, false);
});

test("leaves upstream rows without a lag column", () => {
  const upstream = {
    ...lagProduct([lagInit("2026-07-25T00:00:00Z", 60)]),
    source_label: "AWS",
  };
  assert.deepEqual(lagSources(upstream, [lagSourceRow([]), upstream]), []);
  assert.equal(lagAt(upstream, []).lagged, false);
});

test("a product without enough history says so, and an established one says nothing", () => {
  assert.equal(
    timingBaselineNote({
      timing_baseline: {
        status: "insufficient_history",
        history_days: 23,
        required_history_days: 30,
      },
    }),
    "insufficient history (23/30 days)",
  );
  assert.equal(
    timingBaselineNote({
      timing_baseline: { status: "established", history_days: 41, required_history_days: 30 },
    }),
    null,
  );
  // a payload from before the baseline was published, or a malformed one,
  // renders as it always has rather than as "undefined/undefined days"
  assert.equal(timingBaselineNote({}), null);
  assert.equal(
    timingBaselineNote({ timing_baseline: { status: "insufficient_history" } }),
    null,
  );
});

test("local preview fixture carries a dynamical row lagging its source", () => {
  const fixture = JSON.parse(
    readFileSync(
      new URL("./fixtures/pipeline-dashboard.json", import.meta.url),
      "utf8",
    ),
  );
  validateDashboard(fixture);
  const group = fixture.groups.find(({ id }) => id === "noaa-gfs");
  const product = group.products.find(({ source_label }) => source_label == null);
  assert.equal(product.row_label, "dynamical.org · virtual");

  const sources = lagSources(product, group.products);
  assert.deepEqual(
    sources.map(({ source_label }) => source_label),
    ["AWS"],
  );

  const details = detailRows(
    product,
    Date.parse("2026-07-25T18:00:00Z"),
    false,
    sources,
  );
  // the note sits on the baseline it describes, not on the lag sample
  assert.equal(
    details.statsHeader,
    "time after init · 24 samples · insufficient history (24/30 days)",
  );
  // the fixture's virtual labels one horizon the way its AWS row does, and
  // landed it 5 minutes after that row's own arrival for it
  assert.equal(details.lagged, true);
  assert.deepEqual(
    details.rows.map(({ label, last }) => [label, last.duration, last.lag]),
    [["3d", "1h 40m", "5m"]],
  );
});

test("local preview fixture exercises dashboard v2 facet rendering", () => {
  const fixture = JSON.parse(
    readFileSync(
      new URL("./fixtures/pipeline-dashboard.json", import.meta.url),
      "utf8",
    ),
  );
  validateDashboard(fixture);
  const [product] = fixture.groups[0].products;
  assert.equal(fixture.v, 2);
  assert.equal(product.facet_groups.length, 5);
  assert.equal(facetRows(product).length, 5);
});

// A source with no mirror and no facets is the other shape the payload carries:
// one row under its group, one view, and a baseline as short as its monitoring.
test("local preview fixture carries a source-only group", () => {
  const fixture = JSON.parse(
    readFileSync(
      new URL("./fixtures/pipeline-dashboard.json", import.meta.url),
      "utf8",
    ),
  );
  const group = fixture.groups.find(({ id }) => id === "eccc-hrdps");
  assert.equal(group.products.length, 1);

  const [product] = group.products;
  assert.equal(product.row_label, "MSC Datamart");
  assert.equal(displaySource(product.source), "dd.weather.gc.ca");
  assert.equal(product.facet_groups, undefined);
  assert.equal(viewsOf(product).length, 1);
  assert.deepEqual(
    (product.lead_group_stats ?? []).map(({ label }) => label),
    ["0h", "1d", "2d"],
  );
  // one sample is no baseline: the header says so where the percentiles sit,
  // the one place the product explains itself between runs
  assert.equal(
    detailRows(product, Date.parse("2026-07-25T18:00:00Z"), false).statsHeader,
    "time after init \u00b7 1 sample \u00b7 insufficient history (1/30 days)",
  );
});

test("preview pipeline route exposes only allowlisted staging JSON", async () => {
  const requested = [];
  const bucket = {
    async get(key) {
      requested.push(key);
      return key === "wxopticon/dashboard.json"
        ? { body: '{"v":2}', httpEtag: '"etag"' }
        : null;
    },
  };

  const response = await onRequestGet({
    env: { WXOPTICON_STAGING: bucket },
    params: { path: ["wxopticon", "dashboard.json"] },
  });
  assert.equal(response.status, 200);
  assert.equal(await response.text(), '{"v":2}');
  assert.equal(
    response.headers.get("content-type"),
    "application/json; charset=utf-8",
  );
  assert.deepEqual(requested, ["wxopticon/dashboard.json"]);

  const unavailable = await onRequestGet({
    env: {},
    params: { path: ["wxopticon", "dashboard.json"] },
  });
  assert.equal(unavailable.status, 503);

  const denied = await onRequestGet({
    env: { WXOPTICON_STAGING: bucket },
    params: { path: ["wxopticon", "events.jsonl"] },
  });
  assert.equal(denied.status, 404);
  assert.deepEqual(requested, ["wxopticon/dashboard.json"]);

  const history = await onRequestGet({
    env: { WXOPTICON_STAGING: bucket },
    params: { path: ["wxopticon", "history", "index.json"] },
  });
  assert.equal(history.status, 404);
  assert.deepEqual(requested, ["wxopticon/dashboard.json"]);
});

test("preview pipeline route serves the staging analysis snapshot", async () => {
  const analysis = '{"v":1,"groups":[]}';
  const bucket = {
    async get(key) {
      return key === "wxopticon/analysis.json" ? { body: analysis } : null;
    },
  };

  const response = await onRequestGet({
    env: { WXOPTICON_STAGING: bucket },
    params: { path: ["wxopticon", "analysis.json"] },
  });
  assert.equal(response.status, 200);
  assert.equal(await response.text(), analysis);
});

test("preview branches default to the production forecast assets", () => {
  const base = execFileSync(
    process.execPath,
    ["--print", 'require("./_data/pipelineAssetsBase.js")'],
    {
      cwd: new URL("../", import.meta.url),
      env: { CF_PAGES_BRANCH: "preview" },
      encoding: "utf8",
    },
  );
  assert.equal(base.trim(), "https://assets.dynamical.org/wxopticon");
});

test("vendored module imports resolve and cache rules distinguish the shim", () => {
  const vendorDir = new URL("../public/vendor/", import.meta.url);
  const modules = readdirSync(vendorDir).filter((name) => name.endsWith(".mjs"));

  for (const name of modules) {
    const moduleUrl = new URL(name, vendorDir);
    const source = readFileSync(moduleUrl, "utf8");
    const specifiers = [
      ...source.matchAll(
        /\b(?:import|export)\s+(?:[^;]*?\s+from\s*)?["'](\.[^"']+)["']/g,
      ),
      ...source.matchAll(
        /\bimport\s*\(\s*["'](\.[^"']+)["']\s*\)/g,
      ),
    ].map((match) => match[1]);

    for (const specifier of specifiers) {
      assert.ok(
        existsSync(new URL(specifier, moduleUrl)),
        `${name} imports missing ${specifier}`,
      );
    }
  }

  const headers = readFileSync(
    new URL("../public/_headers", import.meta.url),
    "utf8",
  );
  // a rule is a path line followed by its indented directives; a blank line
  // ends it, so a rule cannot borrow the next rule's directives
  const rules = new Map(
    headers
      .split(/\n\s*\n/)
      .map((block) => block.split("\n").filter((line) => !line.startsWith("#")))
      .filter((lines) => lines.length > 0)
      .map(([path, ...directives]) => [path.trim(), directives.join("\n")]),
  );
  const rule = (path) => rules.get(path);
  // every version-named library is immutable; nothing else in the directory
  // is, since its name does not change when its contents do
  for (const name of modules) {
    const versioned = /-\d+\.\d+\.\d+\.mjs$/.test(name);
    const cacheRule = rule(`/vendor/${name}`);
    if (versioned) {
      assert.match(
        cacheRule ?? "",
        /Cache-Control: public, max-age=31536000, immutable/,
        `${name} is not cached immutably`,
      );
    } else {
      assert.equal(cacheRule, undefined, `${name} must not have a cache rule`);
    }
  }
  assert.doesNotMatch(headers, /^\/vendor\/\*$/m);
  assert.doesNotMatch(headers, /^\/\*\.mjs$/m);
});

// A deploy must not pair fresh HTML with a stale stylesheet or script, so
// every first-party .css, .js, or .mjs the templates reference directly
// carries a content hash in its URL. What a module imports itself is
// revalidated on every load instead (see public/_headers).
test("the HTML versions every stylesheet and script it references", () => {
  const roots = ["content", "_includes"];
  const templates = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(file);
      else if (/\.(?:njk|html|md)$/.test(entry.name)) templates.push(file);
    }
  };
  for (const root of roots) walk(new URL(`../${root}`, import.meta.url).pathname);

  // a page names its own stylesheet in front matter, and the layout links it
  const pageStylesheets = [];
  const references = [];
  for (const file of templates) {
    const source = readFileSync(file, "utf8");
    const declared = source.match(/^pageStylesheet:\s*(\S+)$/m)?.[1];
    if (declared) pageStylesheets.push({ file, url: declared });
    for (const match of source.matchAll(
      // a versioned query is one Nunjucks expression, which may quote a path
      /(?:src|href)="(\/[^"?]+\.(?:css|js|mjs)|\{\{ pageStylesheet \}\})(\?v=\{\{[^}]*\}\}|\?[^"]*)?"/g,
    )) {
      references.push({ file, url: match[1], query: match[2] ?? "" });
    }
  }
  assert.ok(pageStylesheets.length >= 1, "expected a page with its own stylesheet");
  for (const { file, url } of pageStylesheets) {
    assert.ok(
      existsSync(new URL(`../public${url}`, import.meta.url)),
      `${file} declares pageStylesheet ${url}, which is not in public/`,
    );
  }
  assert.ok(
    references.some(({ url }) => url === "{{ pageStylesheet }}"),
    "expected the layout to link the page stylesheet",
  );
  assert.ok(references.length >= 6, "expected to find the site's asset tags");
  for (const { file, url, query } of references) {
    if (url.startsWith("/")) {
      assert.ok(
        existsSync(new URL(`../public${url}`, import.meta.url)),
        `${file} references ${url}, which is not in public/`,
      );
    }
    assert.match(
      query,
      url === "{{ pageStylesheet }}"
        ? /^\?v=\{\{ \("public" ~ pageStylesheet\) \| fileHash \}\}$/
        : /^\?v=\{\{ (?:"public\/[^"]+" \| fileHash|assets\.mainCss) \}\}$/,
      `${file} references ${url} without a content hash`,
    );
  }
});
test("a row re-fits its runs whenever its body changes size", () => {
  const script = readFileSync("public/pipeline.mjs", "utf8");
  // each row watches its own body, so a font landing or the toc rail
  // appearing re-fits it as a window resize does
  assert.match(script, /new ResizeObserver\(measure\)/);
  assert.match(script, /observer\.disconnect\(\)/);
  assert.doesNotMatch(script, /addEventListener\("resize"/);
});

test("status pages share the uptime, pipeline, and pipeline webhooks subnav", () => {
  const base = readFileSync(
    new URL("../_includes/base.njk", import.meta.url),
    "utf8",
  );
  const status = readFileSync(
    new URL("../content/status.njk", import.meta.url),
    "utf8",
  );
  const pipeline = readFileSync(
    new URL("../content/status-pipeline.njk", import.meta.url),
    "utf8",
  );
  const subnav = readFileSync(
    new URL("../_includes/status-subnav.njk", import.meta.url),
    "utf8",
  );

  assert.match(status, /from "status-subnav\.njk" import statusSubnav/);
  assert.match(status, /call statusSubnav\(statusSection, statusFeed, pipelineAssetsBase\)/);
  assert.match(status, /statusSection: uptime/);
  assert.match(status, /href="\/status\/pipeline\/"/);
  assert.doesNotMatch(status, /noindex: true|sitemap: false/);
  assert.match(pipeline, /from "status-subnav\.njk" import statusSubnav/);
  assert.match(pipeline, /call statusSubnav\(statusSection, statusFeed, pipelineAssetsBase\)/);
  assert.doesNotMatch(pipeline, /noindex: true|sitemap: false/);
  assert.match(subnav, /class="status-subnav-row"/);
  assert.match(subnav, /class="status-subnav" role="navigation" aria-label="Status"/);
  assert.doesNotMatch(subnav, /<nav class="status-subnav"/);
  assert.match(subnav, /\{\{ caller\(\) \}\}/);
  assert.match(subnav, />uptime</);
  assert.match(subnav, /pipeline/);
  assert.match(subnav, /https:\/\/status\.dynamical\.org\/webhooks/);
  assert.match(
    subnav,
    /href="https:\/\/status\.dynamical\.org\/webhooks" target="_blank" rel="noopener"/,
  );
  assert.match(subnav, />pipeline webhooks<\/a>/);
  assert.match(subnav, /data-slot="system-health"/);
  assert.match(subnav, /data-slot="agency-health"/);
  assert.match(subnav, /upstream forecast sources/);
  assert.doesNotMatch(subnav, /weather agencies/);
  assert.doesNotMatch(subnav, /pipeline-history-toggle|pipeline-history-panel/);
  assert.doesNotMatch(subnav, /pipeline-controls-actions/);
  assert.match(status, /id="status-time-toggle"/);
  assert.match(pipeline, /id="status-time-toggle"/);
  assert.equal((base.match(/href="\/status\/"/g) ?? []).length, 2);
});

test("pipeline exposes no time-travel history controls or requests", () => {
  const script = readFileSync("public/pipeline.mjs", "utf8");
  const template = readFileSync("content/status-pipeline.njk", "utf8");

  assert.doesNotMatch(script, /history\/index|historyIndex|showSnapshot|openHistory/);
  assert.doesNotMatch(template, /pipeline-history|scrub-label|return-live/);
});

test("primary navigation styles the current section like the status subnav", () => {
  const base = readFileSync(
    new URL("../_includes/base.njk", import.meta.url),
    "utf8",
  );
  const mainCss = readFileSync(
    new URL("../public/main.css", import.meta.url),
    "utf8",
  );

  assert.match(base, /class="primary-nav"/);
  for (const section of ["catalog", "research", "updates", "about", "podcast", "status"]) {
    assert.match(base, new RegExp(`>${section}<`));
  }
  assert.equal((base.match(/aria-current="page"/g) ?? []).length, 6);
  assert.match(
    mainCss,
    /\.primary-nav \[aria-current="page"\],[\s\S]*\.status-subnav \[aria-current="page"\][\s\S]*font-weight: 700;[\s\S]*text-decoration: none;/,
  );
});

test("the shared time control shows only the browser's local zone", () => {
  const label = localZoneLabel(new Date("2026-07-26T12:00:00Z"));
  assert.ok(label.length > 0);
  assert.doesNotMatch(label, /local time/i);
});

test("either local status preview serves both fixture feeds", () => {
  const { scripts } = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  );
  for (const name of ["start:status", "start:pipeline"]) {
    assert.match(scripts[name], /STATUS_FIXTURE=1/);
    assert.match(scripts[name], /PIPELINE_FIXTURE=1/);
  }
});

test("pipeline page uses the shared subnav without a separate footer", () => {
  const template = readFileSync(
    new URL("../content/status-pipeline.njk", import.meta.url),
    "utf8",
  );
  const subnav = readFileSync(
    new URL("../_includes/status-subnav.njk", import.meta.url),
    "utf8",
  );
  const pipelineCss = readFileSync(
    new URL("../public/pipeline.css", import.meta.url),
    "utf8",
  );
  const pipelineScript = readFileSync(
    new URL("../public/pipeline.mjs", import.meta.url),
    "utf8",
  );
  const mainCss = readFileSync(
    new URL("../public/main.css", import.meta.url),
    "utf8",
  );

  assert.match(subnav, /https:\/\/status\.dynamical\.org\/webhooks/);
  // the migration notice and the page legend are gone: a cell's hover says
  // what it measured, and the squares and marks carry their own colors
  assert.doesNotMatch(template, /pipeline-notice|increasing the granularity/);
  assert.doesNotMatch(template, /pipeline-legend|part arrived|still expected/);
  assert.doesNotMatch(template, /no monitoring data|hover a cell/);
  assert.doesNotMatch(pipelineCss, /\.pipeline-notice|\.pipeline-legend/);
  assert.doesNotMatch(template, /pipeline-footer|window-days/);
  assert.doesNotMatch(pipelineScript, /window-days/);
  assert.match(template, /style="margin-top: 4rem;"/);
  assert.match(template, /status-page-updated[\s\S]*status-time-toggle/);
  assert.doesNotMatch(template, /Local time|Coordinated Universal Time/);
  assert.doesNotMatch(template, /Data product pipeline|Forecast-run arrival/);
  // "expected, nothing yet" and "no evidence either way" must not look alike
  assert.match(
    pipelineCss,
    /\.pipeline-cell\.g-pending\s*{\s*border: 1px solid var\(--pipeline-unobserved\);\s*}/,
  );
  assert.match(
    pipelineCss,
    /\.pipeline-cell\.g-pending\[data-timing="delayed"\]\s*{\s*border-color: var\(--pipeline-progress\);\s*}/,
  );
  assert.match(
    pipelineCss,
    /\.pipeline-cell\.g-unobserved\s*{[\s\S]*?repeating-linear-gradient/,
  );
  assert.doesNotMatch(
    pipelineCss,
    /\.pipeline-cell\.g-pending,\s*\.pipeline-cell\.g-unobserved/,
  );
  assert.match(
    pipelineCss,
    /\.pipeline-cell\.g-failed \.pipeline-cell-fill\s*{\s*height: 100%/,
  );
  assert.doesNotMatch(pipelineCss, /pipeline-bar|pipeline-lead-labels/);
  assert.doesNotMatch(
    mainCss,
    /\.status-subnav\s*{[^}]*font-size:/s,
  );
  assert.match(
    mainCss,
    /:where\(\.content\) :is\(ul, ol\):not\(\[class\]\) > li \+ li/,
  );
  assert.doesNotMatch(mainCss, /\.content \.status-health li \+ li/);
});

test("uptime uses light section headings without subtitles or rules", () => {
  const template = readFileSync(
    new URL("../content/status.njk", import.meta.url),
    "utf8",
  );
  const script = readFileSync(
    new URL("../public/status.mjs", import.meta.url),
    "utf8",
  );
  assert.match(template, />Core</);
  assert.match(template, /--index-row-border: 0/);
  assert.doesNotMatch(template, /class="status-(?:overall|groups)"/);
  assert.doesNotMatch(
    script,
    /All monitored public endpoints and tools are reporting normally\./,
  );
  assert.doesNotMatch(template, />Endpoints</);
  assert.doesNotMatch(template, /Data-serving and website/);
  assert.doesNotMatch(template, /Built on top of the data/);
  assert.doesNotMatch(template, /The data-serving path/);
  assert.doesNotMatch(template, /\.status-groups section > header/);
});

/* The run chart draws what the summarizer published: a point per run, and
   the current delayed threshold. */

function chartProduct(overrides = {}) {
  return {
    cadence_hours: 6,
    latency_stats: { p50_s: 3600, p95_s: 5400, delayed_threshold_s: 7200 },
    timing_baseline: { status: "established", history_days: 40, required_history_days: 30 },
    lead_group_stats: [
      { name: "f000", label: "0h", p50_s: 900, p95_s: 1200, delayed_threshold_s: 2100 },
      { name: "f072", label: "3d", p50_s: 3600, p95_s: 5400, delayed_threshold_s: 7200 },
    ],
    recent_inits: [
      { init_time: "2026-07-24T12:00:00Z", status: "complete", timing: "on_time", latency_s: 3500 },
      { init_time: "2026-07-24T18:00:00Z", status: "complete", timing: "delayed", latency_s: 7500 },
      { init_time: "2026-07-25T00:00:00Z", status: "failed" },
      { init_time: "2026-07-25T06:00:00Z", status: "unobserved" },
      { init_time: "2026-07-25T12:00:00Z", status: "in_flight", timing: "delayed" },
    ],
    ...overrides,
  };
}

test("run chart series: a point per landed run, elapsed for the run still arriving", () => {
  const now = Date.parse("2026-07-25T14:30:00Z");
  const series = runChartSeries(chartProduct(), now);
  assert.equal(series.threshold, 7200);
  assert.deepEqual(
    series.runs.map(({ init, seconds, elapsed, timing, status }) => ({
      init: init.init_time,
      seconds,
      elapsed,
      timing,
      status,
    })),
    [
      { init: "2026-07-24T12:00:00Z", seconds: 3500, elapsed: false, timing: "on_time", status: "complete" },
      { init: "2026-07-24T18:00:00Z", seconds: 7500, elapsed: false, timing: "delayed", status: "complete" },
      // two and a half hours into the run, drawn as elapsed time
      { init: "2026-07-25T12:00:00Z", seconds: 9000, elapsed: true, timing: "delayed", status: "in_flight" },
    ],
  );
  // the failure has no completion time, so it is not plotted; the unobserved
  // run is neither
});

test("lead lanes keep every init, group state, deadlines, and the unchanged run series", () => {
  const now = Date.parse("2026-07-25T14:30:00Z");
  const product = chartProduct({
    lead_groups: [{ name: "f000", label: "0h" }, { name: "f072", label: "3d" }],
    lead_group_stats: [
      { name: "f000", delayed_threshold_s: null },
      { name: "f072", delayed_threshold_s: 7200 },
    ],
    recent_inits: [
      { init_time: "2026-07-25T00:00:00Z", status: "complete", latency_s: 2000, lead_groups: [{ name: "f000", status: "complete", latency_s: 900, deadline_s: 1200 }, { name: "f072", status: "complete", timing: "delayed", latency_s: 2100 }] },
      { init_time: "2026-07-25T06:00:00Z", status: "complete", latency_s: 2500, deadline_s: 3000, lead_groups: [{ name: "f000", status: "unobserved" }] },
      { init_time: "2026-07-25T12:00:00Z", status: "pending", lead_groups: [{ name: "f000", status: "pending" }] },
    ],
  });
  const lanes = leadLaneSeries(product, now);
  assert.deepEqual(lanes.map((lane) => lane.name), ["f072", "f000", "run"]);
  assert.deepEqual(lanes[1].slots.map((slot) => slot.state), ["point", "unobserved", "point"]);
  assert.equal(lanes[1].slots[0].run.timing, null);
  assert.equal(lanes[1].slots[2].run.elapsed, true);
  assert.equal(lanes[1].threshold, null);
  assert.deepEqual(lanes[1].slots.map((slot) => slot.deadline), [1200, 3000, null]);
  assert.equal(lanes[0].slots[1].state, "missing");
  assert.deepEqual(lanes.at(-1).runs, runChartSeries(product, now).runs);
  assert.ok(lanes.domain.yMax >= 7200);
});

test("HRRR source budgets use each grain's deadline and preserve unjudged inits", () => {
  for (const hours of [18, 48]) {
    const product = sourceBudgetProduct(chartProduct(), hours);
    const lanes = leadLaneSeries(product, Date.parse("2026-07-25T14:30:00Z"));
    assert.ok(lanes.every((lane) => lane.threshold === null));
    assert.deepEqual(lanes[0].slots.map((slot) => slot.deadline), [3600, null, null]);
    assert.deepEqual(lanes[1].slots.map((slot) => slot.deadline), [4200, 4500, null]);
    assert.deepEqual(lanes[0].runs.map((run) => run.timing), ["delayed", null, null]);
    assert.equal(lanes[1].runs[0].timing, "on_time");
    assert.equal(lanes[0].slots[2].run.elapsed, true);
    // An absent grain must not inherit the whole run's deadline either.
    delete product.recent_inits[0].lead_groups;
    const missing = leadLaneSeries(product, Date.parse("2026-07-25T14:30:00Z"))[0].slots[0];
    assert.equal(missing.state, "missing");
    assert.equal(missing.deadline, null);
  }
});

// a product judged per init cycle: each init and lead group carries the
// threshold it was judged against
function perCycleProduct(runThresholds, leadThresholds, overrides = {}) {
  const base = chartProduct({
    lead_groups: [{ name: "f000", label: "0h" }],
    lead_group_stats: [{ name: "f000", label: "0h", delayed_threshold_s: 2100 }],
    ...overrides,
  });
  return {
    ...base,
    recent_inits: base.recent_inits.map((init, index) => ({
      ...init,
      delayed_threshold_s: runThresholds[index],
      lead_groups: [{ name: "f000", status: "complete", latency_s: 1000, delayed_threshold_s: leadThresholds[index] }],
    })),
  };
}

test("per-cycle thresholds: an old payload keeps the single pooled lines", () => {
  const now = Date.parse("2026-07-25T14:30:00Z");
  const series = runChartSeries(chartProduct(), now);
  assert.equal(series.threshold, 7200);
  assert.equal(series.timingMarks, undefined);
  const lanes = leadLaneSeries(chartProduct({ lead_groups: [{ name: "f000", label: "0h" }] }), now);
  assert.deepEqual(lanes.map((lane) => lane.threshold), [2100, 7200]);
  assert.ok(lanes.every((lane) => lane.slots.every((slot) => slot.threshold === null)));
});

test("per-cycle thresholds: differing ones are marked per init, with no single line", () => {
  const now = Date.parse("2026-07-25T14:30:00Z");
  const product = perCycleProduct([6000, 8000, 6500, 7200, 6000], [1800, 2400, 2100, 2100, 1800]);
  const series = runChartSeries(product, now);
  assert.equal(series.threshold, null);
  // the unobserved init is not on the chart; the failed one keeps its mark
  assert.deepEqual(series.timingMarks.map((mark) => [mark.init.init_time, mark.threshold, mark.deadline]), [
    ["2026-07-24T12:00:00Z", 6000, null],
    ["2026-07-24T18:00:00Z", 8000, null],
    ["2026-07-25T00:00:00Z", 6500, null],
    ["2026-07-25T12:00:00Z", 6000, null],
  ]);
  assert.ok(pipeline.latencyDomain(series).yMax >= 8000);
  const [lead, run] = leadLaneSeries(product, now);
  assert.equal(lead.threshold, null);
  assert.deepEqual(lead.slots.map((slot) => slot.threshold), [1800, 2400, 2100, 2100, 1800]);
  assert.equal(run.threshold, null);
  assert.deepEqual(run.slots.map((slot) => slot.threshold), [6000, 8000, 6500, 7200, 6000]);
});

test("per-cycle thresholds: all equal to the pooled ones keep the single lines", () => {
  const now = Date.parse("2026-07-25T14:30:00Z");
  const product = perCycleProduct(Array(5).fill(7200), Array(5).fill(2100));
  const series = runChartSeries(product, now);
  assert.equal(series.threshold, 7200);
  assert.equal(series.timingMarks, undefined);
  const lanes = leadLaneSeries(product, now);
  assert.deepEqual(lanes.map((lane) => lane.threshold), [2100, 7200]);
  assert.ok(lanes.every((lane) => lane.slots.every((slot) => slot.threshold === null)));
  // one lane can differ while the other keeps its line
  const mixed = perCycleProduct(Array(5).fill(7200), [1800, 2100, 2100, 2100, 2100]);
  const [lead, run] = leadLaneSeries(mixed, now);
  assert.equal(lead.threshold, null);
  assert.equal(lead.slots[0].threshold, 1800);
  assert.equal(run.threshold, 7200);
});

test("per-cycle thresholds: none are drawn without the history for one", () => {
  const now = Date.parse("2026-07-25T14:30:00Z");
  const product = perCycleProduct([6000, 8000, 6500, 7200, 6000], [1800, 2400, 2100, 2100, 1800], {
    timing_baseline: { status: "insufficient_history", history_days: 12, required_history_days: 30 },
  });
  const series = runChartSeries(product, now);
  assert.equal(series.threshold, null);
  assert.equal(series.timingMarks, undefined);
  const lanes = leadLaneSeries(product, now);
  assert.ok(lanes.every((lane) => lane.threshold === null && lane.slots.every((slot) => slot.threshold === null)));
});

test("per-cycle thresholds leave source-budget deadlines as they were", () => {
  const now = Date.parse("2026-07-25T14:30:00Z");
  const product = sourceBudgetProduct(chartProduct());
  const series = runChartSeries(product, now);
  assert.equal(series.threshold, null);
  assert.equal(series.timingMarks, undefined);
  const [lead, run] = leadLaneSeries(product, now);
  assert.deepEqual(lead.slots.map((slot) => [slot.deadline, slot.threshold]), [[3600, null], [null, null], [null, null]]);
  assert.deepEqual(run.slots.map((slot) => [slot.deadline, slot.threshold]), [[4200, null], [4500, null], [null, null]]);
});

test("failed groups and whole runs have red-mark state without inventing a latency", () => {
  const product = chartProduct({
    lead_groups: [{ name: "f000", label: "0h" }],
    lead_group_stats: [],
    latency_stats: {},
    recent_inits: [
      { init_time: "2026-07-25T00:00:00Z", status: "complete", lead_groups: [{ name: "f000", status: "complete", latency_s: 3600 }] },
      { init_time: "2026-07-25T06:00:00Z", status: "failed", lead_groups: [{ name: "f000", status: "failed" }] },
    ],
  });
  const lanes = leadLaneSeries(product, Date.parse("2026-07-25T07:00:00Z"));
  assert.equal(lanes[0].slots[1].run.noTime, true);
  const runLane = lanes.at(-1);
  assert.equal(runLane.slots[1].state, "point");
  assert.deepEqual(runLane.slots[1].run, lanes[0].slots[1].run);
  assert.deepEqual(runLane.runs, [runLane.slots[1].run]);
  assert.deepEqual(runChartSeries(product, Date.parse("2026-07-25T07:00:00Z")).runs, []);
  assert.ok(lanes.domain.yMin > 0);
});

test("run chart series: the marker follows the status, and a landed run without a time is left out", () => {
  const now = Date.parse("2026-07-25T14:30:00Z");
  const series = runChartSeries(
    chartProduct({
      recent_inits: [
        // a run still arriving is hollow at its elapsed time, whatever it reports
        { init_time: "2026-07-25T12:00:00Z", status: "in_flight", latency_s: 600 },
        { init_time: "2026-07-25T06:00:00Z", status: "complete" },
      ],
    }),
    now,
  );
  assert.deepEqual(
    series.runs.map(({ seconds, elapsed }) => ({ seconds, elapsed })),
    [{ seconds: 9000, elapsed: true }],
  );
});

test("run chart threshold: none without history, none when the feed omits it", () => {
  assert.equal(runChartThreshold(chartProduct()), 7200);
  assert.equal(
    runChartThreshold(
      chartProduct({
        timing_baseline: { status: "insufficient_history", history_days: 12, required_history_days: 30 },
      }),
    ),
    null,
  );
  assert.equal(
    runChartThreshold(chartProduct({ latency_stats: { p50_s: 3600, p95_s: 5400 } })),
    null,
  );
  assert.equal(
    runChartThreshold(chartProduct({ latency_stats: { delayed_threshold_s: null } })),
    null,
  );
  // the series still carries the points, so the chart draws without its line
  const series = runChartSeries(chartProduct({ latency_stats: {} }), Date.parse("2026-07-25T14:30:00Z"));
  assert.equal(series.threshold, null);
  assert.equal(series.runs.length, 3);
});

test("run chart key: names only the marks drawn", () => {
  const now = Date.parse("2026-07-25T14:30:00Z");
  const key = (product) =>
    runChartKey(product, runChartSeries(product, now).runs).map(({ mark, text }) => ({
      mark,
      text,
    }));
  // a landed on-time run, a landed delayed run, and a delayed run in flight:
  // each delayed mark is keyed as it is drawn, filled or hollow
  assert.deepEqual(key(chartProduct()), [
    { mark: "delayed", text: "judged delayed" },
    { mark: "delayed-elapsed", text: "judged delayed, not yet complete" },
  ]);
  // the only delayed run still arriving: no filled amber mark to name
  assert.deepEqual(
    key(
      chartProduct({
        recent_inits: [
          { init_time: "2026-07-24T12:00:00Z", status: "complete", timing: "on_time", latency_s: 3500 },
          { init_time: "2026-07-25T12:00:00Z", status: "in_flight", timing: "delayed" },
        ],
      }),
    ),
    [{ mark: "delayed-elapsed", text: "judged delayed, not yet complete" }],
  );
  // every run landed and none late: green for on time is the page's own
  // language, so there is nothing left to key
  assert.deepEqual(
    key(
      chartProduct({
        recent_inits: [
          { init_time: "2026-07-24T12:00:00Z", status: "complete", timing: "on_time", latency_s: 3500 },
          { init_time: "2026-07-24T18:00:00Z", status: "complete", timing: "on_time", latency_s: 3600 },
        ],
      }),
    ),
    [],
  );
  // a run arriving on time is a green ring beside the ink ring of one too
  // early to judge, and each is keyed as drawn
  assert.deepEqual(
    key(
      chartProduct({
        recent_inits: [
          { init_time: "2026-07-24T12:00:00Z", status: "complete", timing: "on_time", latency_s: 3500 },
          { init_time: "2026-07-25T06:00:00Z", status: "in_flight", timing: "on_time" },
          { init_time: "2026-07-25T12:00:00Z", status: "pending", timing: null },
        ],
      }),
    ),
    [
      { mark: "on-time-elapsed", text: "judged on time, not yet complete" },
      { mark: "elapsed", text: "not yet complete: time so far" },
    ],
  );
  // an ink run beside a green one is complete too; it is named for its
  // missing verdict, and the green one it stands apart from is not
  assert.deepEqual(
    key(
      chartProduct({
        recent_inits: [
          { init_time: "2026-07-24T12:00:00Z", status: "complete", timing: null, latency_s: 3500 },
          { init_time: "2026-07-24T18:00:00Z", status: "complete", timing: "on_time", latency_s: 3600 },
        ],
      }),
    ),
    [{ mark: "complete", text: "complete, not judged" }],
  );
  // a run too early to judge on a product with a baseline is only "not yet
  // complete"; its missing verdict is not a kind of run
  assert.deepEqual(
    key(
      chartProduct({
        recent_inits: [{ init_time: "2026-07-25T12:00:00Z", status: "pending", timing: null }],
      }),
    ),
    [{ mark: "elapsed", text: "not yet complete: time so far" }],
  );
  // a product short of history says why it has no verdicts and no line
  assert.deepEqual(
    key(
      chartProduct({
        timing_baseline: { status: "insufficient_history", history_days: 7, required_history_days: 30 },
        recent_inits: [
          { init_time: "2026-07-25T06:00:00Z", status: "complete", timing: null, latency_s: 5200 },
          { init_time: "2026-07-25T12:00:00Z", status: "in_flight", timing: null },
        ],
      }),
    ),
    [
      { mark: "complete", text: "complete" },
      { mark: "elapsed", text: "not yet complete: time so far" },
      { mark: null, text: "no delayed threshold yet: 7 of 30 days with a completed run" },
    ],
  );
});

// the computed colors are the e2e spec's to check; this keeps the on-time
// verdict colored and a grey for no verdict from coming back
test("run chart marks: green for on time, no grey for no verdict", () => {
  const css = readFileSync(new URL("../public/pipeline.css", import.meta.url), "utf8");
  assert.match(css, /\.pipeline-runs \[data-timing="on_time"\]\s*{[^}]*--pipeline-ok/);
  assert.doesNotMatch(css, /\.pipeline-runs circle\s*{[^}]*--muted-text/);
});

// a band in flight has no verdict until a finished scan settles it, and no
// verdict is not late: amber is for "delayed" alone, and everything else in
// progress is green, on squares and in details
test("in flight is green unless judged delayed", () => {
  const css = readFileSync(new URL("../public/pipeline.css", import.meta.url), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "");
  // every rule as its selectors, its declarations, and where it starts
  const rules = [...css.matchAll(/([^{}]+){([^}]*)}/g)].map((match) => ({
    selectors: match[1].split(",").map((selector) => selector.trim()),
    body: match[2],
    at: match.index,
  }));
  const ruleOf = (selector) => rules.find((rule) => rule.selectors.includes(selector));
  const selectorsUsing = (token) =>
    rules.filter((rule) => rule.body.includes(`var(${token})`)).flatMap((rule) => rule.selectors);

  // a square or a status in flight is amber only with a "delayed" verdict
  const amber = selectorsUsing("--pipeline-progress");
  const inFlightAmber = amber.filter((selector) => /in_flight/.test(selector));
  assert.ok(inFlightAmber.length > 0, "an in-flight band judged delayed is still amber");
  for (const selector of inFlightAmber) assert.match(selector, /\[data-timing="delayed"\]/);
  assert.ok(amber.includes('.pipeline-cell.g-complete[data-timing="delayed"] .pipeline-cell-fill'));
  assert.ok(amber.includes('.pipeline-cell.g-in_flight[data-timing="delayed"] .pipeline-cell-fill'));
  assert.ok(amber.includes('.pipeline-row-details [data-timing="delayed"]'));

  // with no verdict, in flight is green, as on time is: no timing qualifier
  const green = selectorsUsing("--pipeline-ok");
  assert.ok(green.includes(".pipeline-cell.g-in_flight .pipeline-cell-fill"));
  assert.ok(green.includes('.pipeline-row-details [data-status="in_flight"]'));
  // and no third color for it
  assert.doesNotMatch(css, /--pipeline-processing/);
  for (const rule of rules.filter((candidate) => /background/.test(candidate.body))) {
    for (const selector of rule.selectors.filter((s) => /g-in_flight.*\.pipeline-cell-fill/.test(s))) {
      assert.match(rule.body, /var\(--pipeline-(ok|progress)\)/, `${selector} fills in flight with neither green nor amber`);
    }
  }
  assert.match(css, /\.pipeline-page\s*{[^}]*--pipeline-ok: #5bc54a;[^}]*--pipeline-progress: #f4b942;/);

  // the square's amber rule outranks its green one by its attribute; the
  // details' rules share a specificity, so the amber one must come later
  const greenText = ruleOf('.pipeline-row-details [data-status="in_flight"]');
  const amberText = ruleOf('.pipeline-row-details [data-timing="delayed"]');
  assert.ok(greenText.at < amberText.at, "the delayed details rule comes after the green one");
  // nothing after the delayed rule turns an in-flight status back from amber
  for (const rule of rules.filter((candidate) => candidate.at > amberText.at)) {
    for (const selector of rule.selectors) {
      if (/^\.pipeline-row-details/.test(selector) && /color:/.test(rule.body)) {
        assert.doesNotMatch(selector, /in_flight|data-timing/, `${selector} overrides the delayed color`);
      }
    }
  }
});

test("run chart scales: every value inside the plot, the late run above the line", () => {
  const now = Date.parse("2026-07-25T14:30:00Z");
  const series = runChartSeries(chartProduct(), now);
  const scale = runChartScales(series, 600, 6);
  // y grows downward, so a longer latency sits higher on the page
  const line = scale.y(series.threshold);
  const [onTime, delayed, running] = series.runs.map((run) => scale.y(run.seconds));
  assert.ok(onTime > line, "an on-time run sits below the line");
  assert.ok(delayed < line, "a delayed run sits above the line");
  assert.ok(running < line, "a run past its threshold sits above the line");
  for (const y of [line, onTime, delayed, running]) {
    assert.ok(y >= scale.top && y <= scale.bottom, `${y} inside the plot`);
  }
  // time is proportional: the missing 00z and 06z leave a gap twice the step
  const [x0, x1, x2] = series.runs.map((run) => scale.x(run.ms));
  assert.ok(Math.abs((x2 - x1) / (x1 - x0) - 3) < 1e-9);
  assert.ok(x0 > scale.left && x2 < scale.right);
  // ticks are round latencies inside the domain, few enough to read
  assert.ok(scale.yTicks.length >= 2 && scale.yTicks.length <= 5, String(scale.yTicks));
  for (const tick of scale.yTicks) {
    assert.equal(tick % 900, 0);
    assert.ok(scale.y(tick) >= scale.top && scale.y(tick) <= scale.bottom);
  }
  assert.equal(scale.labelEvery, 1);
});

test("run chart scales: one run, or runs all alike, still draw", () => {
  const now = Date.parse("2026-07-25T14:30:00Z");
  const one = runChartSeries(
    chartProduct({
      latency_stats: {},
      recent_inits: [
        { init_time: "2026-07-25T06:00:00Z", status: "complete", latency_s: 3600 },
      ],
    }),
    now,
  );
  const scale = runChartScales(one, 400, 24);
  const y = scale.y(3600);
  const x = scale.x(one.runs[0].ms);
  assert.ok(Number.isFinite(x) && Number.isFinite(y));
  assert.ok(y >= scale.top && y <= scale.bottom);
  assert.ok(Math.abs(x - (scale.left + scale.right) / 2) < 1e-9);
});

test("run chart scales: labels thin to what fits between the closest inits", () => {
  const fixture = JSON.parse(
    readFileSync(
      new URL("./fixtures/pipeline-dashboard.json", import.meta.url),
      "utf8",
    ),
  );
  const [product] = fixture.groups[0].products;
  const series = runChartSeries(product, Date.parse(fixture.generated_at));
  const labelPx = initColumnPx(product, "UTC");
  assert.equal(labelPx, 30);
  // ten six-hourly runs: every init names itself across a row, every other
  // one in a phone column
  assert.equal(runChartScales(series, 600, 6, labelPx).labelEvery, 1);
  assert.equal(runChartScales(series, 300, 6, labelPx).labelEvery, 2);
});

test("run chart scales: a spread of seconds does not fill the plot, and weeks do not flood the axis", () => {
  const now = Date.parse("2026-07-25T14:30:00Z");
  const tight = runChartSeries(
    chartProduct({
      latency_stats: {},
      recent_inits: [
        { init_time: "2026-07-25T00:00:00Z", status: "complete", latency_s: 3600 },
        { init_time: "2026-07-25T06:00:00Z", status: "complete", latency_s: 3601 },
      ],
    }),
    now,
  );
  const scale = runChartScales(tight, 600, 6);
  // a second apart reads as a second apart, on an axis that still has ticks
  assert.ok(Math.abs(scale.y(3600) - scale.y(3601)) < 1);
  assert.ok(scale.yTicks.length >= 2);
  const stale = runChartSeries(
    chartProduct({
      latency_stats: {},
      recent_inits: [
        { init_time: "2026-06-01T00:00:00Z", status: "in_flight" },
        { init_time: "2026-06-08T00:00:00Z", status: "in_flight" },
      ],
    }),
    now,
  );
  assert.ok(runChartScales(stale, 600, 24).yTicks.length <= 5);
});

// A feed that has stalled, or an init that is stuck, leaves a run in flight for
// days. It is parked at the top edge with its time written beside it, so the
// landed runs keep the plot; a run merely late is drawn at its own time.
test("run chart scales: a run in flight for weeks is parked at the top, a late one drawn at its time", () => {
  const now = Date.parse("2026-08-14T12:00:00Z");
  const product = chartProduct({
    recent_inits: [
      { init_time: "2026-07-24T12:00:00Z", status: "complete", timing: "on_time", latency_s: 3500 },
      { init_time: "2026-07-24T18:00:00Z", status: "complete", timing: "delayed", latency_s: 7500 },
      { init_time: "2026-07-25T00:00:00Z", status: "in_flight", timing: "delayed" },
    ],
  });
  const series = runChartSeries(product, now);
  const scale = runChartScales(series, 600, 6);
  const [onTime, delayed, running] = series.runs;
  assert.equal(running.seconds, 20.5 * 86400);
  // the stale run is parked at the top edge, and says its time in words
  assert.ok(scale.pinned(running.seconds));
  assert.equal(scale.y(running.seconds), scale.top);
  assert.equal(pinnedText(running.seconds), "20d so far ↑");
  assert.equal(pinnedText(30000), "8h 20m so far ↑");
  // the landed runs keep the plot, either side of the line and off the floor
  const line = scale.y(series.threshold);
  assert.ok(scale.y(onTime.seconds) - line > 20, "on-time run well below the line");
  assert.ok(line - scale.y(delayed.seconds) > 2, "delayed run above the line");
  assert.ok(scale.bottom - scale.y(onTime.seconds) > 10, "not on the baseline");
  assert.ok(scale.yTicks.every((tick) => tick <= 7500 * 1.5));
  // a run merely late, twice the slowest landed one, costs the landed runs
  // little: they keep clear room either side of the line
  const late = runChartSeries(product, Date.parse("2026-07-25T04:10:00Z"));
  assert.equal(late.runs[2].seconds, 15000);
  const lateScale = runChartScales(late, 600, 6);
  assert.ok(!lateScale.pinned(15000));
  assert.ok(lateScale.y(15000) > lateScale.top);
  const lateLine = lateScale.y(late.threshold);
  assert.ok(lateScale.y(3500) - lateLine > 20, "on-time run well below the line");
  assert.ok(lateLine - lateScale.y(7500) > 2, "delayed run above the line");
  // with nothing landed, the elapsed times take the axis themselves
  const only = runChartSeries(
    chartProduct({
      latency_stats: {},
      recent_inits: [{ init_time: "2026-07-25T00:00:00Z", status: "pending" }],
    }),
    now,
  );
  const alone = runChartScales(only, 600, 6);
  assert.ok(alone.y(only.runs[0].seconds) > alone.top);
  assert.ok(alone.y(only.runs[0].seconds) < alone.bottom);
});

// A run an hour in would drag the floor towards zero and move it every minute,
// squashing the landed runs into the top: a run still arriving only ever
// raises the top, and one earlier than the floor sits on it.
test("latency domain: a run still arriving raises the top but never lowers the floor", () => {
  const landed = [
    { seconds: 25200, elapsed: false },
    { seconds: 30600, elapsed: false },
  ];
  const settled = pipeline.latencyDomain({ runs: landed, threshold: 28800 });
  const early = pipeline.latencyDomain({ runs: [...landed, { seconds: 3600, elapsed: true }], threshold: 28800 });
  assert.deepEqual(early, settled);
  assert.ok(early.yMin > 3600);
  const scale = alignedChartScales({ runs: [] }, early);
  assert.equal(scale.y(3600), scale.bottom);
  assert.equal(scale.pinned(3600), false);
  // a run running late still stretches the axis up, and the floor stays put
  const late = pipeline.latencyDomain({ runs: [...landed, { seconds: 40000, elapsed: true }], threshold: 28800 });
  assert.equal(late.yMin, settled.yMin);
  assert.ok(late.yMax > 40000);
  // past reach it is parked at the top instead, leaving the domain as it was
  assert.deepEqual(pipeline.latencyDomain({ runs: [...landed, { seconds: 30600 * 4, elapsed: true }], threshold: 28800 }), settled);
  // with nothing landed the elapsed times still take the axis themselves
  const alone = pipeline.latencyDomain({ runs: [{ seconds: 3600, elapsed: true }] });
  assert.ok(alone.yMin < 3600 && alone.yMax > 3600);
  assert.equal(alone.empty, false);
  // a line alone is not a landed run: the elapsed times still set the floor
  const lined = pipeline.latencyDomain({
    runs: [{ seconds: 3600, elapsed: true }, { seconds: 10800, elapsed: true }],
    threshold: 28800,
  });
  assert.ok(lined.yMin < 3600, String(lined.yMin));
  assert.ok(lined.yMax > 28800);
});

// A parked run says its time in the title row only when it is alone and its
// words fit beside the title; otherwise the words would collide, so every
// parked run is named under the chart by its init.
test("run chart parked runs: labelled beside the mark when alone and it fits, else named under the chart", () => {
  const run = (hour, seconds) => ({ init: { init_time: `2026-07-25T${hour}:00:00Z` }, seconds, elapsed: true });
  const opts = { em: 10, titleRight: 90, right: 400, top: 16 };
  const one = pinnedLayout([run("12", 51 * 86400)], () => 380, opts);
  assert.equal(one.labels.length, 1);
  assert.equal(one.labels[0].text, "51d so far ↑");
  assert.equal(one.labels[0].attrs["text-anchor"], "end");
  // its left edge clears the title and the gap after it, and it stays in the plot
  assert.ok(one.labels[0].attrs.x - one.labels[0].text.length * 6 >= 90 + 6);
  assert.ok(one.labels[0].attrs.x <= 400);
  assert.deepEqual(one.overflow, []);
  // a mark under the title: words ending at it would run into the title
  const underTitle = pinnedLayout([run("12", 51 * 86400)], () => 60, opts);
  assert.deepEqual(underTitle.labels, []);
  assert.equal(underTitle.overflow.length, 1);
  // a plot too narrow for the words beside the title
  const narrow = pinnedLayout([run("12", 51 * 86400)], () => 60, { ...opts, right: 100 });
  assert.deepEqual(narrow.labels, []);
  assert.equal(narrow.overflow.length, 1);
  // two parked runs would write over each other
  const two = pinnedLayout([run("06", 52 * 86400), run("12", 51 * 86400)], () => 380, opts);
  assert.deepEqual(two.labels, []);
  assert.deepEqual(pinnedKeyItems(two.overflow, false), [
    { mark: null, text: "above the chart: 07-25 06z, 52d so far; 07-25 12z, 51d so far" },
  ]);
  assert.deepEqual(pinnedKeyItems([], false), []);
});

test("run chart scales: repeated inits and a zero cadence still draw finite coordinates", () => {
  const now = Date.parse("2026-07-25T14:30:00Z");
  const one = { init_time: "2026-07-25T06:00:00Z", status: "complete", latency_s: 3600 };
  // a repeated timestamp is one point, not two on the same x with the same key
  const twice = runChartSeries(chartProduct({ recent_inits: [one, { ...one }] }), now);
  assert.equal(twice.runs.length, 1);
  for (const cadence of [0, null, undefined, -6]) {
    const scale = runChartScales(twice, 600, cadence);
    assert.ok(Number.isFinite(scale.x(twice.runs[0].ms)), `cadence ${cadence}`);
    assert.ok(Number.isFinite(scale.labelEvery) && scale.labelEvery >= 1);
  }
});

/* The aligned plot shares the latency domain and adds nothing but its own
   height; with nothing to plot and no line, the axis is not invented. */

test("aligned chart scales: the row chart's domain at the plot's own height", () => {
  const now = Date.parse("2026-07-25T14:30:00Z");
  const series = runChartSeries(chartProduct(), now);
  const across = runChartScales(series, 600, 6);
  const aligned = alignedChartScales(series);
  assert.deepEqual(aligned.yTicks, across.yTicks);
  assert.equal(aligned.pinned(1e6), across.pinned(1e6));
  assert.equal(aligned.empty, false);
  for (const run of series.runs) {
    assert.ok(aligned.y(run.seconds) >= aligned.top && aligned.y(run.seconds) <= aligned.bottom);
  }
  const none = runChartSeries(
    chartProduct({
      latency_stats: {},
      recent_inits: [{ init_time: "2026-07-25T06:00:00Z", status: "failed" }],
    }),
    now,
  );
  assert.equal(alignedChartScales(none).empty, true);
});

/* The aligned chart's columns are the lead field's: it draws the field's own
   slice of runs, a run width and gap apart. */

test("run chart columns: a point sits at the centre of its run's square", () => {
  const columns = runColumns(4, 30, 6);
  assert.equal(columns.width, 4 * 30 + 3 * 6);
  assert.deepEqual([0, 1, 2, 3].map(columns.x), [15, 51, 87, 123]);
  // a lone run is one column; no runs is no width, not a negative gap
  assert.equal(runColumns(1, 30, 6).width, 30);
  assert.equal(runColumns(0, 30, 6).width, 0);
});

test("run chart series: only the runs the field shows, kept in their columns", () => {
  const now = Date.parse("2026-07-25T14:30:00Z");
  const product = chartProduct();
  // the field shows the newest three: failed, unobserved, in flight
  const shown = displayedRuns(product, 3);
  assert.deepEqual(
    shown.map((init) => init.init_time),
    ["2026-07-25T00:00:00Z", "2026-07-25T06:00:00Z", "2026-07-25T12:00:00Z"],
  );
  const series = runChartSeries(product, now, shown);
  // only the run in flight has a time; the two before it keep their columns
  // (the chart looks each point up by init, never by its place in the series)
  assert.deepEqual(series.runs.map((run) => run.init.init_time), ["2026-07-25T12:00:00Z"]);
  assert.equal(displayedRuns(product, 0).length, 5);
  assert.equal(displayedRuns(product, null).length, 5);
});

test("details name each group's own delayed threshold beside its percentiles", () => {
  const product = chartProduct();
  const rows = detailRows(product, Date.parse("2026-07-25T14:30:00Z"), false).rows;
  assert.deepEqual(rows.map((row) => row.threshold), ["35m", "2h"]);
  // and none while the product is short of history, whatever the feed says
  product.timing_baseline.status = "insufficient_history";
  assert.deepEqual(
    detailRows(product, Date.parse("2026-07-25T14:30:00Z"), false).rows.map((row) => row.threshold),
    ["—", "—"],
  );
});

test("details name the current run's own group threshold when it has one", () => {
  const now = Date.parse("2026-07-25T14:30:00Z");
  const product = perCycleProduct([6000, 8000, 6500, 7200, 6000], [1800, 2400, 2100, 2100, 1800]);
  // the in-flight 12Z run was judged against 30m, not the pooled 35m
  assert.deepEqual(detailRows(product, now, false).rows.map((row) => row.threshold), ["30m"]);
  // with no run in flight the column keeps the pooled cutoff
  product.recent_inits.at(-1).status = "complete";
  product.recent_inits.at(-1).latency_s = 3000;
  assert.deepEqual(detailRows(product, now, false).rows.map((row) => row.threshold), ["35m"]);
  product.recent_inits.at(-1).status = "in_flight";
  product.timing_baseline.status = "insufficient_history";
  assert.deepEqual(detailRows(product, now, false).rows.map((row) => row.threshold), ["—"]);
});

// The fixture is what the browser spec and the local preview draw, so its
// threshold has to be the one its percentiles imply, and its delayed run has
// to sit past it — or the chart would contradict the caption beside it.
test("local preview fixture carries a coherent delayed threshold and a run past it", () => {
  const fixture = JSON.parse(
    readFileSync(
      new URL("./fixtures/pipeline-dashboard.json", import.meta.url),
      "utf8",
    ),
  );
  const [product] = fixture.groups[0].products;
  const { p50_s, p95_s, delayed_threshold_s } = product.latency_stats;
  assert.equal(delayed_threshold_s, p95_s + Math.max(p95_s - p50_s, 900));
  for (const stats of product.lead_group_stats) {
    assert.equal(
      stats.delayed_threshold_s,
      stats.p95_s + Math.max(stats.p95_s - stats.p50_s, 900),
      stats.name,
    );
  }
  for (const init of product.recent_inits) {
    if (init.status !== "complete") continue;
    assert.equal(
      init.timing,
      init.latency_s > delayed_threshold_s ? "delayed" : "on_time",
      init.init_time,
    );
  }
  const series = runChartSeries(product, Date.parse(fixture.generated_at));
  assert.equal(series.threshold, delayed_threshold_s);
  assert.ok(series.runs.some((run) => !run.elapsed && run.timing === "delayed"));
  // the products short of history publish no threshold, and draw no line
  for (const group of fixture.groups) {
    for (const other of group.products) {
      if (other.timing_baseline?.status !== "insufficient_history") continue;
      assert.equal(other.latency_stats.delayed_threshold_s, null, other.id);
      assert.equal(runChartThreshold(other), null, other.id);
    }
  }
});

// --- ETAs read the init cycle's own p95 ---------------------------------------

function cycleEtaProduct() {
  const at = (hour) => `2026-11-24T${hour}:00:00Z`;
  return {
    at,
    product: {
      id: "cycle-eta",
      init_hours: ["06", "18"],
      cadence_hours: 12,
      timing_baseline: { status: "established", method: "historical" },
      latency_stats: { p50_s: 5400, p95_s: 7200, p99_s: 7500, delayed_threshold_s: 9000 },
      lead_group_stats: [
        { name: "f000", label: "0h", p50_s: 1800, p95_s: 3600, p99_s: 3700, delayed_threshold_s: 5400 },
        { name: "forecast", label: "2d", p50_s: 5400, p95_s: 7200, p99_s: 7500, delayed_threshold_s: 9000 },
      ],
      cycle_thresholds: {
        "18": {
          delayed_threshold_s: 6000,
          lead_group_thresholds_s: { f000: 3000, forecast: 6000 },
          p50_s: 3000,
          p95_s: 4500,
          lead_group_p50_s: { f000: 900, forecast: 3000 },
          lead_group_p95_s: { f000: 1800, forecast: 4500 },
          basis: "cycle",
        },
      },
      next_expected_init: at("18"),
      next_expected_completion_at: "2026-11-24T19:15:00Z",
      recent_inits: [{
        init_time: at("18"),
        status: "in_flight",
        delayed_threshold_s: 6000,
        lead_groups: [
          { name: "f000", status: "in_flight", delayed_threshold_s: 3000 },
          { name: "forecast", status: "pending", delayed_threshold_s: 6000 },
        ],
      }],
    },
  };
}

test("a running ETA reads its init cycle's p95", () => {
  const { product } = cycleEtaProduct();
  assert.equal(etaTarget(product).target, "2026-11-24T19:15:00.000Z");
});

test("a running ETA falls back to the pooled p95 without a cycle p95", () => {
  const { at, product } = cycleEtaProduct();
  const pooled = "2026-11-24T20:00:00.000Z";
  product.cycle_thresholds["18"].p95_s = null;
  assert.equal(etaTarget(product).target, pooled);
  // a payload from before cycle percentiles, and one from before cycle thresholds
  const { p95_s, ...older } = cycleEtaProduct().product.cycle_thresholds["18"];
  product.cycle_thresholds["18"] = older;
  assert.equal(etaTarget(product).target, pooled);
  delete product.cycle_thresholds;
  assert.equal(etaTarget(product).target, pooled);
  // another cycle's entry never applies
  product.cycle_thresholds = { "06": { p95_s: 60 } };
  assert.equal(etaTarget(product).target, pooled);
  product.recent_inits[0].init_time = at("06");
  assert.equal(etaTarget(product).target, "2026-11-24T06:01:00.000Z");
});

test("details-table band ETAs read the cycle's lead_group_p95_s; history columns stay pooled", () => {
  const { product } = cycleEtaProduct();
  const now = Date.parse("2026-11-24T18:10:00Z");
  const [f000, forecast] = detailRows(product, now, false).rows;
  assert.equal(f000.run.time, "ETA 18:30");
  assert.equal(forecast.run.time, "ETA 19:15");
  assert.equal(f000.p95, "1h");
  assert.equal(forecast.p95, "2h");

  // a band missing from the cycle entry takes its pooled p95
  delete product.cycle_thresholds["18"].lead_group_p95_s.f000;
  assert.equal(detailRows(product, now, false).rows[0].run.time, "ETA 19:00");
  delete product.cycle_thresholds;
  assert.equal(detailRows(product, now, false).rows[1].run.time, "ETA 20:00");
});

test("an upcoming band ETA reads the next init's cycle", () => {
  const { product } = cycleEtaProduct();
  product.recent_inits = [];
  const [f000] = detailRows(product, Date.parse("2026-11-24T17:00:00Z"), false).rows;
  assert.equal(f000.run.state, "upcoming");
  assert.equal(f000.run.time, "ETA 18:30");
});

test("a merged-row variant reads its own cycle, not the longest member's", () => {
  const { time, long, short } = variantPair();
  short.recent_inits = [{ ...short.recent_inits[1], status: "in_flight" }];
  long.latency_stats = { p95_s: 7200 };
  short.latency_stats = { p95_s: 3600 };
  long.cycle_thresholds = { "01": { p95_s: 600 } };
  short.cycle_thresholds = { "01": { p95_s: 1800 } };
  const [row] = mergeVariantRows([long, short]);
  assert.equal(etaTarget(row).target, "2026-07-25T01:30:00.000Z");
  assert.match(detailRows(row, Date.parse(time("01")), false).runHeader, /18 hour/);
});

test("a merged row's recomputed next completion reads that init's cycle p95", () => {
  const { long, short } = gefsVariantPair();
  short.recent_inits[0].status = "complete";
  short.next_expected_init = "2026-11-21T00:00:00Z";
  short.next_expected_completion_at = "2026-11-21T07:12:00Z";
  long.next_expected_init = "2026-11-22T00:00:00Z";
  long.next_expected_completion_at = "2026-11-23T04:06:00Z";
  long.cycle_thresholds = { "00": { p95_s: 90000 } };
  const [row] = mergeVariantRows([long, short]);
  assert.equal(etaTarget(row).target, "2026-11-22T01:00:00.000Z");
});

test("a fast cycle's band ETA lands before its own delayed-past time", () => {
  // The short-horizon 18z run: pooled f000 p95 27,603 s put the ETA (01:40)
  // after the cycle's own f000 bar (26,344 s, 01:19).
  const variant = (id, label, hours, cycle) => ({
    id,
    row_label: "AWS",
    variant: { id, label },
    init_hours: hours,
    timing_baseline: { status: "established", method: "historical" },
    latency_stats: { p50_s: 26000, p95_s: 28800, delayed_threshold_s: 31600 },
    lead_group_stats: [
      { name: "f000", label: "0h", p50_s: 25000, p95_s: 27603, delayed_threshold_s: 30206 },
      { name: "f144", label: "6d", p50_s: 26000, p95_s: 28800, delayed_threshold_s: 31600 },
    ],
    cycle_thresholds: cycle,
    recent_inits: [],
  });
  const long = variant("15d", "15 day", ["00", "12"], {});
  long.lead_group_stats.push({ name: "forecast", label: "15d", p50_s: 30000, p95_s: 33000, delayed_threshold_s: 36000 });
  long.lead_groups = long.lead_group_stats.map(({ name, label }) => ({ name, label }));
  const short = variant("6d", "6 day", ["06", "18"], {
    "18": {
      delayed_threshold_s: 27500,
      lead_group_thresholds_s: { f000: 26344, f144: 27500 },
      p50_s: 24500,
      p95_s: 26000,
      lead_group_p50_s: { f000: 23600, f144: 24500 },
      lead_group_p95_s: { f000: 24972, f144: 26000 },
      basis: "cycle",
    },
  });
  short.lead_groups = short.lead_group_stats.map(({ name, label }) => ({ name, label }));
  short.recent_inits = [{
    init_time: "2026-11-23T18:00:00Z",
    status: "in_flight",
    delayed_threshold_s: 27500,
    lead_groups: [
      { name: "f000", status: "in_flight", delayed_threshold_s: 26344 },
      { name: "f144", status: "pending", delayed_threshold_s: 27500 },
    ],
  }];
  const [row] = mergeVariantRows([long, short]);
  const [f000] = detailRows(row, Date.parse("2026-11-24T00:00:00Z"), false).rows;
  assert.equal(f000.run.timingReference, "delayed past 01:19");
  assert.equal(f000.run.time, "ETA 00:56");

  delete short.cycle_thresholds["18"].lead_group_p95_s;
  const [legacy] = detailRows(mergeVariantRows([long, short])[0], Date.parse("2026-11-24T00:00:00Z"), false).rows;
  assert.equal(legacy.run.time, "ETA 01:40");
  assert.equal(legacy.run.timingReference, "delayed past 01:19");
});

test("an upcoming run's band ETA and delayed-past time come from its cycle", () => {
  const variant = (id, label, hours, cycle) => ({
    id,
    row_label: "AWS",
    variant: { id, label },
    init_hours: hours,
    timing_baseline: { status: "established", method: "historical" },
    latency_stats: { p50_s: 26000, p95_s: 28800, delayed_threshold_s: 31600 },
    lead_group_stats: [
      { name: "f000", label: "0h", p50_s: 25000, p95_s: 27603, delayed_threshold_s: 30206 },
      { name: "f144", label: "6d", p50_s: 26000, p95_s: 28800, delayed_threshold_s: 31600 },
    ],
    cycle_thresholds: cycle,
    recent_inits: [],
  });
  const long = variant("15d", "15 day", ["00", "12"], {});
  long.lead_group_stats.push({ name: "forecast", label: "15d", p50_s: 30000, p95_s: 33000, delayed_threshold_s: 36000 });
  long.lead_groups = long.lead_group_stats.map(({ name, label }) => ({ name, label }));
  long.next_expected_init = "2026-11-25T00:00:00Z";
  long.next_expected_completion_at = "2026-11-25T09:10:00Z";
  const short = variant("6d", "6 day", ["06", "18"], {
    "18": {
      delayed_threshold_s: 27500,
      lead_group_thresholds_s: { f000: 26344, f144: 27500 },
      p50_s: 24500,
      p95_s: 26000,
      lead_group_p50_s: { f000: 23600, f144: 24500 },
      lead_group_p95_s: { f000: 24972, f144: 26000 },
      basis: "cycle",
    },
  });
  short.lead_groups = short.lead_group_stats.map(({ name, label }) => ({ name, label }));
  short.next_expected_init = "2026-11-24T18:00:00Z";
  short.next_expected_completion_at = "2026-11-25T01:13:20Z";
  short.recent_inits = [{
    init_time: "2026-11-24T06:00:00Z",
    status: "complete",
    delayed_threshold_s: 27500,
    lead_groups: [
      { name: "f000", status: "complete", latency_s: 20000 },
      { name: "f144", status: "complete", latency_s: 21000 },
    ],
  }];
  const now = Date.parse("2026-11-24T17:00:00Z");
  const [f000, f144] = detailRows(mergeVariantRows([long, short])[0], now, false).rows;
  assert.equal(f000.run.state, "upcoming");
  assert.equal(f000.run.time, "ETA 00:56");
  assert.equal(f000.run.timingReference, "delayed past 01:19");
  assert.equal(f144.run.time, "ETA 01:13");
  assert.equal(f144.run.timingReference, "delayed past 01:38");

  // without a cycle entry the band keeps the pooled bar, as before
  delete short.cycle_thresholds["18"];
  short.next_expected_completion_at = "2026-11-25T02:00:00Z";
  const [legacy] = detailRows(mergeVariantRows([long, short])[0], now, false).rows;
  assert.equal(legacy.run.time, "ETA 01:40");
  assert.equal(legacy.run.timingReference, "delayed past 02:23");
});

// -- products whose runs differ by cycle (wxopticon `cycle_leads`) ------------

// One model: 0h/6d/15d at 00z and 12z, 0h/6d only at 06z and 18z. The 15d band
// names its cycles (`init_hours`); the others are in every cycle.
function cycleLeadsProduct() {
  const time = (day, hour) => `2026-11-${day}T${hour}:00:00Z`;
  const group = (name, expected, status, latency_s) => ({
    name, status, timing: status === "complete" ? "on_time" : null,
    leads_expected: expected, leads_available: status === "complete" ? expected : 0,
    ...(latency_s ? { latency_s } : {}),
  });
  const longRun = (hour) => ({
    init_time: time(25, hour), status: "complete", timing: "on_time", latency_s: 20000,
    lead_groups: [group("f000", 2, "complete", 18000), group("f144", 218, "complete", 19000),
      group("f360", 290, "complete", 20000)],
  });
  const shortRun = (hour, status = "complete") => ({
    init_time: time(25, hour), status, timing: status === "complete" ? "on_time" : null,
    ...(status === "complete" ? { latency_s: 19500 } : {}),
    lead_groups: [group("f000", 2, status, status === "complete" ? 18500 : null),
      group("f144", 218, status, status === "complete" ? 19500 : null)],
  });
  const product = {
    id: "per-cycle",
    row_label: "R2",
    source: "s3://example",
    init_hours: ["00", "06", "12", "18"],
    cadence_hours: 6,
    cycle_expected_lead_counts: { "00": 145, "06": 109, "12": 145, "18": 109 },
    lead_groups: [{ name: "f000", label: "0h" }, { name: "f144", label: "6d" }, { name: "f360", label: "15d" }],
    lead_group_stats: [
      { name: "f000", label: "0h", leads_in_group: 1, p50_s: 18000, p95_s: 18600, delayed_threshold_s: 19500 },
      { name: "f144", label: "6d", leads_in_group: 109, p50_s: 19000, p95_s: 19800, delayed_threshold_s: 20700 },
      { name: "f360", label: "15d", leads_in_group: 145, init_hours: ["00", "12"],
        p50_s: 20000, p95_s: 21000, delayed_threshold_s: 22000 },
    ],
    latency_stats: { p50_s: 19500, p95_s: 20500, delayed_threshold_s: 21500, sample_init_count: 120 },
    timing_baseline: { status: "established" },
    cycle_thresholds: {
      "00": { delayed_threshold_s: 22000, p50_s: 20000, p95_s: 21000, basis: "cycle",
        lead_group_thresholds_s: { f000: 19000, f144: 20000, f360: 22000 },
        lead_group_p95_s: { f000: 18000, f144: 19200, f360: 21000 } },
      "06": { delayed_threshold_s: 21000, p50_s: 19000, p95_s: 19800, basis: "cycle",
        lead_group_thresholds_s: { f000: 19600, f144: 21000 },
        lead_group_p95_s: { f000: 18600, f144: 19800 } },
    },
    recent_inits: [longRun("00"), shortRun("06", "in_flight")],
    next_expected_init: time(25, "12"),
    next_expected_completion_at: "2026-11-25T17:50:00Z",
  };
  return { time, product, longRun, shortRun };
}

test("a current payload without cycle fields renders exactly as before", () => {
  const fixture = JSON.parse(
    readFileSync(new URL("./fixtures/pipeline-dashboard.json", import.meta.url), "utf8"),
  );
  validateDashboard(fixture);
  for (const group of fixture.groups) {
    const rows = mergeVariantRows(group.products);
    for (const row of rows) {
      if (!row.memberIds) {
        // a single row is the product itself, untouched but for a store's title
        const product = group.products.find(({ id }) => id === row.id);
        if (row.rowTitle) assert.deepEqual(row, { ...product, rowTitle: row.rowTitle });
        else assert.equal(row, product);
        continue;
      }
      for (const init of row.recent_inits) {
        assert.equal(init.coverage, row.variantCoverage.get(init.variant.id));
      }
      if (row.nextExpectedRun) {
        assert.equal(row.nextExpectedRun.coverage, row.variantCoverage.get(row.nextExpectedRun.variant.id));
      }
    }
  }
  // and the long/short variant pair keeps its shared shapes
  const { long, short } = variantPair();
  const [row] = mergeVariantRows([long, short]);
  assert.equal(row.sizingLeadGroups, long.recent_inits.at(-1).lead_groups);
  assert.equal(resolveColumnRun(row, { init_time: "2026-07-25T12:00:00Z" }).status, "not_scheduled");
});

test("a 06z run of a per-cycle product shows only its own bands", () => {
  const { time, product } = cycleLeadsProduct();
  const [row] = mergeVariantRows([product]);
  const now = Date.parse("2026-11-25T11:00:00Z");
  const [f000, f144, f360] = bandsOf(row).reverse();
  const short = row.recent_inits.at(-1);

  assert.equal(cellOf(f360, short).state, "beyond_horizon");
  assert.equal(cellTitle(f360, short, cellOf(f360, short), false), "06z run: no leads past 6d");
  assert.equal(cellOf(f144, short).state, "in_flight");
  assert.equal(cellOf(f360, row.recent_inits[0]).state, "complete");
  // the 15d lane skips the 06z run instead of drawing it pending
  const lane = leadLaneSeries(row, now).find((entry) => entry.name === "f360");
  assert.deepEqual(lane.slots.map((slot) => slot.init.init_time), [time(25, "00")]);
  // the lead axis keeps the long run's proportions while the short run is newest
  assert.equal(row.sizingLeadGroups, row.recent_inits[0].lead_groups);

  const details = detailRows(row, now, false);
  assert.equal(details.runHeader, "current run · 11-25 06z");
  const byName = Object.fromEntries(details.rows.map((entry) => [entry.name, entry]));
  assert.equal(byName.f360.last.state, "complete");
  assert.equal(byName.f360.run.state, "beyond_horizon");
  assert.equal(byName.f360.run.status, "past 6d");
  // the band ETAs read the 06z cycle's own p95s
  assert.equal(byName.f144.run.time, "ETA 11:30");
  assert.equal(byName.f000.run.time, "ETA 11:10");
  assert.equal(etaTarget(row).target, "2026-11-25T11:30:00.000Z");

  // an unreported column takes its own cycle's bands
  const at = (hour) => resolveColumnRun(row, { init_time: time(25, hour) });
  assert.equal(cellOf(f360, at("12")).state, "unobserved");
  assert.equal(cellOf(f360, at("18")).state, "beyond_horizon");
  assert.equal(cellOf(f000, at("18")).state, "unobserved");
});

test("an upcoming run of a per-cycle product carries the bands of its hour", () => {
  const { time, product, longRun, shortRun } = cycleLeadsProduct();
  const now = Date.parse("2026-11-25T23:00:00Z");

  // last 18z (short), next 00z (long): the 15d row stays for the upcoming run
  product.recent_inits = [longRun("12"), shortRun("18")];
  product.next_expected_init = time(26, "00");
  product.next_expected_completion_at = "2026-11-26T05:50:00Z";
  let details = detailRows(mergeVariantRows([product])[0], now, false);
  let byName = Object.fromEntries(details.rows.map((entry) => [entry.name, entry]));
  assert.equal(details.runHeader, "upcoming run · 11-26 00z");
  assert.equal(byName.f360.last.state, "beyond_horizon");
  assert.equal(byName.f360.run.state, "upcoming");
  assert.equal(byName.f360.run.time, "ETA 05:50");
  assert.equal(byName.f144.run.time, "ETA 05:20");

  // last 00z (long), next 06z (short): the 06z run has no 15d band
  product.recent_inits = [longRun("00")];
  product.next_expected_init = time(25, "06");
  details = detailRows(mergeVariantRows([product])[0], Date.parse("2026-11-25T05:00:00Z"), false);
  byName = Object.fromEntries(details.rows.map((entry) => [entry.name, entry]));
  assert.equal(byName.f360.last.state, "complete");
  assert.equal(byName.f360.run.state, "beyond_horizon");
  assert.equal(byName.f144.run.time, "ETA 11:30");

  // neither the last (18z) nor the upcoming (06z) run has it: no 15d row
  product.recent_inits = [shortRun("18")];
  product.next_expected_init = time(26, "06");
  details = detailRows(mergeVariantRows([product])[0], now, false);
  assert.deepEqual(details.rows.map(({ name }) => name), ["f000", "f144"]);
});

test("a per-cycle member of a merged row keeps its cycles inside its variant", () => {
  const { time, product, shortRun } = cycleLeadsProduct();
  product.variant = { id: "15d", label: "15 day · every 6 h" };
  const sixDay = {
    ...product,
    id: "six-day",
    variant: { id: "6d", label: "6 day · every 6 h" },
    lead_groups: product.lead_groups.slice(0, 2),
    lead_group_stats: product.lead_group_stats.slice(0, 2),
    cycle_thresholds: undefined,
    cycle_expected_lead_counts: undefined,
    recent_inits: [{ ...shortRun("00"), init_time: time(25, "00") }],
    next_expected_init: time(25, "12"),
  };
  const [row] = mergeVariantRows([product, sixDay]);
  const [f000, , f360] = bandsOf(row).reverse();
  const run = (hour, id) => row.recent_inits.find(
    (init) => init.init_time === time(25, hour) && init.variant.id === id,
  );

  assert.equal(cellOf(f360, run("00", "15d")).state, "complete");
  assert.equal(cellOf(f360, run("06", "15d")).state, "beyond_horizon");
  assert.equal(run("06", "15d").coverage.lastLabel, "6d");
  assert.equal(cellOf(f360, run("00", "6d")).state, "beyond_horizon");
  assert.equal(cellOf(f000, run("06", "15d")).state, "in_flight");
  const unreported = resolveColumnRun(row, { init_time: time(25, "18") });
  assert.equal(cellOf(f360, unreported).state, "beyond_horizon");
  assert.equal(unreported.coverage.lastLabel, "6d");
  const twelve = resolveColumnRun(row, { init_time: time(25, "12") });
  assert.equal(cellOf(f360, twelve).state, "unobserved");
});

test("rejects lead group cycles that are not zero-padded hours", () => {
  const { product } = cycleLeadsProduct();
  const payload = dashboard();
  payload.groups[0].products = [{ ...product, row_label: "R2" }];
  validateDashboard(structuredClone(payload));
  payload.groups[0].products[0].lead_group_stats[2].init_hours = [0, 12];
  assert.throws(() => validateDashboard(payload), /Invalid pipeline lead group stats/);
});
