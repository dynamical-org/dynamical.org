import {
  html,
  render,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "./vendor/preact-htm.mjs";
import {
  agencyHealth,
  renderHealth,
  systemHealth,
} from "./status-health.mjs";
import { setupTimeToggle } from "./status-time.mjs";

const POLL_INTERVAL_MS = 15_000;
const HEALTH_REFRESH_INTERVAL_MS = 5 * 60 * 1000;
const STALE_AFTER_MS = 10 * 60 * 1000;
const FETCH_TIMEOUT_MS = 10_000;
const MIRROR_MODE_KEY = "wxopticon:show-additional-mirrors";
const DASHBOARD_VERSIONS = new Set([2, 3]); // granular schemas; the lead-only shape is gone
// Field geometry. JS owns these because the run count is computed from them;
// the CSS reads them back off the field as custom properties.
const CELL_PX = 12; // one measurement, the same size in every view
const CLUMP_GAP_PX = 2; // between the lead columns within one run
const RUN_GAP_PX = 6; // between different inits
const FACET_CELL_PX = 8; // compact rows when a facet owns the vertical axis
const FACET_CLUMP_GAP_PX = 1; // lead columns remain visibly separate
const FACET_RUN_GAP_PX = 6; // separate runs after the lead columns compact
const FACET_BAND_GAP_PX = 4; // use the reserved height between compact rows
const FACET_LANES = 2; // two chronological rows show more runs without crowding
const FACET_LANE_GAP_PX = 10;
// no lead group is thinner than its own label: "0h" is two characters, which is
// exactly one cell, so every group can name itself
const MIN_LEAD_PX = 12;
const FACET_MIN_LEAD_PX = 12; // every lead group keeps room for its text label
const FACET_LEAD_ALLOWANCE_PX = 5;
const BAND_GAP_PX = 2; // between bands, inside a field
const BAND_GUTTER_GAP_PX = 6;
const FIT_SLACK_PX = 4; // room for font fallback
const LABEL_PX = 12; // one axis-label row
const CH_PX = 6; // one monospace character at the band-label size
const GUTTER_MAX_CH = 24; // long facet labels get room, but not unbounded
const RUNS_MAX = 10; // what the payload carries
const QUANTILE_ORDER_TOLERANCE_S = 1e-9;

function hasTimestamp(value) {
  return (
    typeof value === "string" &&
    /(?:Z|[+-]\d{2}:?\d{2})$/.test(value) &&
    Number.isFinite(Date.parse(value))
  );
}

function hasUtcTimestamp(value) {
  return (
    typeof value === "string" &&
    /(?:Z|\+00:?00)$/.test(value) &&
    Number.isFinite(Date.parse(value))
  );
}

function validFacets(facets) {
  return (
    Array.isArray(facets) &&
    facets.every(
      (facet) =>
        typeof facet.dimension === "string" &&
        typeof facet.name === "string" &&
        typeof facet.label === "string" &&
        Number.isInteger(facet.dependencies_available) &&
        facet.dependencies_available >= 0 &&
        Number.isInteger(facet.dependencies_expected) &&
        facet.dependencies_expected > 0 &&
        facet.dependencies_available <= facet.dependencies_expected &&
        Number.isFinite(facet.completion_pct) &&
        facet.completion_pct >= 0 &&
        facet.completion_pct <= 1 &&
        typeof facet.status === "string" &&
        (facet.completed_at == null || hasUtcTimestamp(facet.completed_at)),
    )
  );
}

function validPipelineLagStats(stats) {
  if (!stats) return false;
  const values = [stats.p50_s, stats.p95_s, stats.p99_s, stats.avg_s];
  if (
    !values.every((value) => value === null || Number.isFinite(value)) ||
    !Number.isInteger(stats.sample_init_count) ||
    stats.sample_init_count < 0 ||
    !Number.isInteger(stats.sample_day_count) ||
    stats.sample_day_count < 0 ||
    stats.sample_day_count > stats.sample_init_count
  ) {
    return false;
  }
  if (stats.sample_init_count === 0) {
    return stats.sample_day_count === 0 && values.every((value) => value === null);
  }
  return (
    stats.sample_day_count > 0 &&
    values.every(Number.isFinite) &&
    stats.p50_s <= stats.p95_s + QUANTILE_ORDER_TOLERANCE_S &&
    stats.p95_s <= stats.p99_s + QUANTILE_ORDER_TOLERANCE_S
  );
}

// a selected-families lag names the source's file families it was measured
// against: a list of them, each named once
function validFamilyNames(names) {
  return (
    Array.isArray(names) &&
    names.length > 0 &&
    names.every((name) => typeof name === "string" && name !== "") &&
    new Set(names).size === names.length
  );
}

function validPipelineLag(lag) {
  if (
    !lag ||
    !["ready", "pending"].includes(lag.status) ||
    !["shared_nat_prs_sfc", "whole_run", "selected_families"].includes(lag.basis) ||
    (lag.basis === "selected_families" && !validFamilyNames(lag.family_group_names)) ||
    !Array.isArray(lag.source_ids) ||
    lag.source_ids.length === 0 ||
    !lag.source_ids.every((sourceId) => typeof sourceId === "string" && sourceId !== "") ||
    !Number.isInteger(lag.window_days) ||
    lag.window_days <= 0
  ) {
    return false;
  }
  if (lag.status === "pending") {
    return (
      lag.window_start === null &&
      lag.window_end === null &&
      lag.generated_at === null &&
      lag.stats === null
    );
  }
  return (
    hasUtcTimestamp(lag.window_start) &&
    hasUtcTimestamp(lag.window_end) &&
    hasUtcTimestamp(lag.generated_at) &&
    Date.parse(lag.window_start) <= Date.parse(lag.window_end) &&
    validPipelineLagStats(lag.stats)
  );
}

export function validateDashboard(data) {
  if (
    !data ||
    !DASHBOARD_VERSIONS.has(data.v) ||
    !hasTimestamp(data.generated_at) ||
    !Array.isArray(data.groups) ||
    data.groups.length === 0 ||
    !Array.isArray(data.advisories)
  ) {
    throw new TypeError("Invalid pipeline dashboard");
  }
  for (const group of data.groups) {
    if (
      typeof group.id !== "string" ||
      typeof group.label !== "string" ||
      !Array.isArray(group.products) ||
      group.products.length === 0
    ) {
      throw new TypeError("Invalid pipeline group");
    }
    for (const product of group.products) {
      if (
        typeof product.id !== "string" ||
        typeof product.row_label !== "string" ||
        !Array.isArray(product.recent_inits) ||
        product.recent_inits.length > 10
      ) {
        throw new TypeError("Invalid pipeline product");
      }
      // the details table keys its rows on these names, so a product's
      // stats must each carry one, and no two the same
      if (product.lead_group_stats != null) {
        const names = new Set();
        if (
          !Array.isArray(product.lead_group_stats) ||
          !product.lead_group_stats.every(
            (stats) =>
              typeof stats.name === "string" &&
              stats.name !== "" &&
              !names.has(stats.name) &&
              names.add(stats.name) &&
              // a band only some cycles publish names their hours
              (stats.init_hours == null ||
                (Array.isArray(stats.init_hours) &&
                  stats.init_hours.every((hour) => /^\d\d$/.test(hour)))),
          )
        ) {
          throw new TypeError("Invalid pipeline lead group stats");
        }
      }
      if (product.facet_groups != null) {
        if (
          !Array.isArray(product.facet_groups) ||
          product.facet_groups.length === 0 ||
          !product.facet_groups.every(
            (facet) =>
              typeof facet.dimension === "string" &&
              typeof facet.name === "string" &&
              typeof facet.label === "string",
          )
        ) {
          throw new TypeError("Invalid pipeline facet group");
        }
      }
      for (const init of product.recent_inits) {
        if (init.facets != null && !validFacets(init.facets)) {
          throw new TypeError("Invalid pipeline facet");
        }
        // the lead × facet joint: the same facet shape, reported per lead group
        for (const group of init.lead_groups ?? []) {
          if (group.facets == null) continue;
          if (!validFacets(group.facets)) {
            throw new TypeError("Invalid pipeline facet");
          }
        }
      }
    }
  }
  return data;
}

export function agencySummary(advisories) {
  const health = agencyHealth(advisories ?? []);
  return { state: health.state, label: health.value };
}

export function displaySource(source) {
  return source?.replace(/^https?:\/\//, "") ?? "—";
}

export function displayRowLabel(label) {
  return label === "dynamical.org · virtual" ? "dynamical.org" : label;
}

/* Old section URLs. A group that absorbed others carries their ids as aliases,
   each rendered as an empty anchor beside the canonical heading. An alias is
   kept only when it names no real group and no other group claims it, so an
   id never lands twice on the page. */

const ANCHOR_ID = /^[A-Za-z0-9_-]+$/;

export function groupAliases(groups) {
  const ids = new Set(groups.map((group) => group.id));
  const claims = new Map();
  const own = groups.map((group) => {
    const aliases = Array.isArray(group.aliases)
      ? [...new Set(group.aliases.filter((alias) => typeof alias === "string" && ANCHOR_ID.test(alias)))]
      : [];
    for (const alias of aliases) claims.set(alias, (claims.get(alias) ?? 0) + 1);
    return [group.id, aliases];
  });
  return new Map(
    own.map(([id, aliases]) => [
      id,
      aliases.filter((alias) => !ids.has(alias) && claims.get(alias) === 1),
    ]),
  );
}

export function agencyGroups(groups) {
  const agencies = new Map();
  for (const group of groups) {
    const agency = group.agency ?? group.label.trim().split(/\s+/)[0];
    if (!agencies.has(agency)) agencies.set(agency, []);
    agencies.get(agency).push(group);
  }
  return Array.from(agencies, ([agency, groups]) => ({ agency, groups }));
}

/* The TOC's short name omits the agency, "forecast" and regional grid
   descriptions. Degree resolutions distinguish separate model families. */
export function tocModelLabel(label, agency) {
  const name = label.startsWith(`${agency} `) ? label.slice(agency.length + 1) : label;
  return name
    .replace(/\s+forecast\b/gi, "")
    .replace(/\s+continental\b/gi, "")
    .replace(/\s+[\d.]+\s*km\b/gi, "")
    .trim();
}

export function variantCaption(products) {
  const ids = new Set();
  const labels = new Set();
  for (const { variant } of products) {
    if (!variant) continue;
    ids.add(variant.id);
    if (variant.label) labels.add(variant.label);
  }
  return ids.size > 1 ? [...labels].join(", ") : "";
}

function variantHorizon(variant) {
  return variant?.label?.split(" · ", 1)[0];
}

export function horizonLabel(variant) {
  const match = /^(\d+) (hour|day)$/.exec(variantHorizon(variant) ?? "");
  return match ? `${match[1]}${match[2][0]}` : "";
}

function horizonHours(variant) {
  const label = horizonLabel(variant);
  return label ? Number(label.slice(0, -1)) * (label.endsWith("d") ? 24 : 1) : 0;
}

function productIds(product) {
  return product.memberIds ?? [product.id];
}

function scheduledAt(product, initTime) {
  const hour = String(new Date(initTime).getUTCHours()).padStart(2, "0");
  return !product.init_hours || product.init_hours.includes(hour);
}

/* A product whose runs differ by init cycle names, on each band only some
   cycles publish, the hours that do (`init_hours`). A run of any other hour
   has no such band, so it reads as past its own horizon, exactly like a
   shorter variant's run. Without the field nothing here applies. */

function hasCycleBands(product) {
  return (product?.lead_group_stats ?? []).some((stats) => Array.isArray(stats.init_hours));
}

function bandInCycle(stats, initTime) {
  if (!Array.isArray(stats?.init_hours)) return true;
  const ms = Date.parse(initTime);
  return !Number.isFinite(ms) ||
    stats.init_hours.includes(String(new Date(ms).getUTCHours()).padStart(2, "0"));
}

/* The bands a run of `initTime` carries, as a coverage: keyed like
   `coverage.bands` (`names` maps a merged member's own band names to the
   row's), within `coverage` when the run already has one, and ending at the
   cycle's last band. `coverage` itself when the product has no cycle bands. */

function cycleCoverage(product, initTime, names = null, coverage = undefined) {
  if (!hasCycleBands(product)) return coverage;
  const carried = (product.lead_group_stats ?? []).filter((stats) => {
    const key = names ? names.get(stats.name) : stats.name;
    return key != null && bandInCycle(stats, initTime) && (!coverage || coverage.bands.has(key));
  });
  return {
    bands: new Set(carried.map((stats) => (names ? names.get(stats.name) : stats.name))),
    lastLabel: carried.at(-1)?.label,
  };
}

/* The run that sizes the lead axis: the newest that carries every band, so a
   short cycle's run never shrinks the bands it lacks. */

function sizingRun(product) {
  const runs = product.recent_inits ?? [];
  if (!hasCycleBands(product)) return runs.at(-1);
  const names = (product.lead_group_stats ?? []).map((stats) => stats.name);
  return runs.findLast((init) =>
    names.every((name) => (init.lead_groups ?? []).some((group) => group.name === name)),
  ) ?? runs.at(-1);
}

function withCycleCoverage(product) {
  if (!hasCycleBands(product)) return product;
  return {
    ...product,
    recent_inits: product.recent_inits.map((init) => ({
      ...init,
      coverage: cycleCoverage(product, init.init_time),
    })),
    nextExpectedRun: { coverage: cycleCoverage(product, product.next_expected_init) },
    sizingLeadGroups: sizingRun(product)?.lead_groups ?? [],
  };
}

function rowMembers(row) {
  return row.members ?? [row];
}

function columnKey({ init_time, variant }) {
  return `${Date.parse(init_time)}/${variant?.id ?? ""}`;
}

/* Combine rows while retaining each variant's schedule and reports. For
   dynamical.org datasets, only distinct, known horizons share a field. */
export function mergeVariantRows(products) {
  const rows = [];
  const sourceLabels = new Map();
  const mirrorLabels = new Map();
  for (const product of products) {
    const byLabel = product.additional_mirror === true ? mirrorLabels : sourceLabels;
    let members = product.variant ? byLabel.get(product.row_label) : null;
    if (!members) {
      members = [];
      rows.push(members);
      if (product.variant) byLabel.set(product.row_label, members);
    }
    members.push(product);
  }

  const merged = rows.flatMap((rowProducts) => {
    rowProducts.sort((a, b) => horizonHours(b.variant) - horizonHours(a.variant));
    const [longest] = rowProducts;
    if (rowProducts.length === 1) return rowProducts.map(withCycleCoverage);
    if (isDynamicalRow(longest)) {
      const horizons = new Set(rowProducts.map((product) => horizonHours(product.variant)));
      const variants = new Set(rowProducts.map((product) => product.variant.id));
      if (horizons.has(0) || horizons.size !== rowProducts.length || variants.size !== rowProducts.length) {
        return rowProducts.map(withCycleCoverage);
      }
    }
    const canonical = new Map(leadAxis(longest).map(({ key, label }) => [label, key]));
    const members = rowProducts.map((product) => {
      const axis = leadAxis(product);
      const names = new Map(axis.map(({ key, label }) => [key, canonical.get(label)]));
      return {
        product,
        runs: product.recent_inits,
        names,
        variant: product.variant,
        variantTiming: {
          timing_baseline: product.timing_baseline,
          latency_stats: product.latency_stats,
          cycle_thresholds: product.cycle_thresholds,
          leadStats: new Map((product.lead_group_stats ?? []).flatMap((stats) => {
            const key = canonical.get(stats.label) ?? names.get(stats.name);
            return key == null ? [] : [[key, stats]];
          })),
        },
        coverage: {
          bands: new Set(names.values()),
          lastLabel: axis.at(-1)?.label,
        },
      };
    });
    const initHours = rowProducts.every((product) => product.init_hours)
      ? [...new Set(rowProducts.flatMap((product) => product.init_hours))].sort()
      : Array.from({ length: 24 }, (_, hour) => String(hour).padStart(2, "0"));
    // Include the gap from the last init of one UTC day to the first of the next.
    const gaps = initHours.map((hour, index) =>
      Number(initHours[index + 1] ?? initHours[0]) - Number(hour) + (index === initHours.length - 1 ? 24 : 0),
    );
    const announced = members.reduce((soonest, member) => {
      const time = Date.parse(member.product.next_expected_init);
      return time < (soonest ? Date.parse(soonest.product.next_expected_init) : Infinity)
        ? member : soonest;
    }, null);
    const nextInit = announced?.product.next_expected_init;
    const scheduled = announced && (members.find(({ product }) => scheduledAt(product, nextInit)) ?? announced);
    const next = scheduled && hasCycleBands(scheduled.product)
      ? { ...scheduled, coverage: cycleCoverage(scheduled.product, nextInit, scheduled.names, scheduled.coverage) }
      : scheduled;
    let nextCompletion = next?.product.next_expected_completion_at;
    // A completion published for a different init cannot be reused as a date.
    if (next && Date.parse(next.product.next_expected_init) !== Date.parse(nextInit)) {
      const p95 = runEtaSeconds(next.product, nextInit);
      nextCompletion = Number.isFinite(p95) ? new Date(Date.parse(nextInit) + p95 * 1000).toISOString() : null;
    }

    // Consumers reading the latest entry see the longest report at that init.
    const recent = members.flatMap(({ product, runs, names, variant, coverage, variantTiming }) =>
      runs.map((init) => {
        const lead_groups = init.lead_groups?.flatMap((group) => {
          const name = names.get(group.name);
          return name == null ? [] : [{ ...group, name }];
        });
        const sourceGroups = init.source_lead_groups;
        const source_lead_groups = validSourceLeadGroups(sourceGroups) ? Object.fromEntries(
          Object.entries(sourceGroups).flatMap(([name, value]) => {
            const key = names.get(name);
            return key == null ? [] : [[key, value]];
          }),
        ) : sourceGroups;
        return {
          ...init, variant, coverage: cycleCoverage(product, init.init_time, names, coverage),
          variantTiming, pipelineLag: product.pipeline_lag, lead_groups, source_lead_groups,
        };
      }),
    ).sort((a, b) => Date.parse(a.init_time) - Date.parse(b.init_time) ||
      horizonHours(a.variant) - horizonHours(b.variant));

    return {
      ...longest,
      members: rowProducts,
      memberIds: rowProducts.map((product) => product.id),
      reportedRuns: new Map(recent.map((init) => [columnKey(init), init])),
      variantCoverage: new Map(members.map(({ variant, coverage }) => [variant.id, coverage])),
      variantNames: new Map(members.map(({ variant, names }) => [variant.id, names])),
      init_hours: initHours,
      cadence_hours: gaps.length ? Math.min(...gaps) : longest.cadence_hours,
      memberSources: [...new Set(rowProducts.map((product) => product.source).filter(Boolean).map(displaySource))],
      next_expected_init: nextInit,
      next_expected_completion_at: nextCompletion,
      nextExpectedRun: next && {
        variant: next.variant, coverage: next.coverage, variantTiming: next.variantTiming,
        completionAt: nextCompletion,
      },
      sizingLeadGroups: sizingRun(longest)?.lead_groups ?? [],
      recent_inits: recent,
    };
  });
  const stores = merged.filter(isDynamicalRow);
  if (stores.length < 2) return merged;
  return merged.map((row) => {
    const horizon = isDynamicalRow(row) && !row.members && horizonLabel(row.variant) && variantHorizon(row.variant);
    return horizon ? { ...row, rowTitle: `${displayRowLabel(row.row_label)}, ${horizon}` } : row;
  });
}

function productsOf(dashboard) {
  return dashboard.groups.flatMap((group) => group.products);
}

function pipelineAnchorId(hash) {
  try {
    return decodeURIComponent(hash.slice(1));
  } catch {
    return hash.slice(1);
  }
}

function linksToAdditionalMirror(payload, anchorId) {
  return anchorId.startsWith("pipeline-product-") && productsOf(payload).some(
    (product) => product.additional_mirror === true && `pipeline-product-${product.id}` === anchorId,
  );
}

function formatLatency(seconds) {
  if (seconds == null || !Number.isFinite(seconds)) return "—";
  // round once, to the unit shown, then split: rounding only the remainder
  // shows 10h 59m 40s as "10h 60m"
  const wholeSeconds = Math.round(seconds);
  if (wholeSeconds < 60) return `${wholeSeconds}s`;
  const totalMinutes = Math.round(seconds / 60);
  if (totalMinutes < 60) return `${totalMinutes}m`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes ? `${hours}h ${minutes}m` : `${hours}h`;
}

// a lag can run either way: the source's completion is wxopticon's stricter
// one — every component and lead of the run — so dynamical can finish first,
// and the column has to carry a sign
export function formatSignedLatency(seconds) {
  if (seconds == null || !Number.isFinite(seconds)) return "—";
  return seconds < 0
    ? `−${formatLatency(-seconds)}`
    : formatLatency(seconds);
}

export function formatDuration(seconds) {
  if (seconds >= 3600) {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    return `${hours}h ${minutes}m`;
  }
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

/* Every square carries a hover label, so a faceted row asks for hundreds of
   formatted init times per render. Constructing an Intl formatter each time
   dominated the render; these two caches are keyed by the only things that
   vary. */

const initFormatters = new Map();
const initPartCache = new Map();
const INIT_PART_CACHE_MAX = 4096;

function initFormatter(timeZone) {
  let formatter = initFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
      timeZone,
      timeZoneName: "short",
    });
    initFormatters.set(timeZone, formatter);
  }
  return formatter;
}

export function initParts(timestamp, timeZone = "UTC") {
  const key = `${timestamp}|${timeZone}`;
  const cached = initPartCache.get(key);
  if (cached) return cached;

  const parts = initFormatter(timeZone).formatToParts(new Date(timestamp));
  const part = (type) =>
    parts.find((candidate) => candidate.type === type)?.value;
  const hour = part("hour");
  const value = {
    date: `${part("month")}-${part("day")}`,
    time: timeZone === "UTC" ? `${hour}z` : `${hour} ${part("timeZoneName")}`,
  };
  // the rolling init window would otherwise grow this without bound
  if (initPartCache.size >= INIT_PART_CACHE_MAX) initPartCache.clear();
  initPartCache.set(key, value);
  return value;
}

const validTimeZoneCache = new Map();

// Some browsers report a non-standard IANA zone (e.g. "Etc/Unknown") from
// resolvedOptions().timeZone, which Intl.DateTimeFormat itself rejects.
function isValidTimeZone(timeZone) {
  let valid = validTimeZoneCache.get(timeZone);
  if (valid === undefined) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone });
      valid = true;
    } catch {
      valid = false;
    }
    validTimeZoneCache.set(timeZone, valid);
  }
  return valid;
}

// Resolved once, after validation: every hover label asks for the zone, and both
// resolving and validating it mean constructing a formatter.
let localZone = null;

export function selectedTimeZone(local) {
  if (!local) return "UTC";
  if (localZone === null) {
    const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone;
    localZone = isValidTimeZone(resolved) ? resolved : "UTC";
  }
  return localZone;
}

function initShort(timestamp, local) {
  const { date, time } = initParts(timestamp, selectedTimeZone(local));
  return `${date} ${time}`;
}

function formatTime(timestamp, local, includeZone = true) {
  const options = {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: local ? undefined : "UTC",
  };
  if (includeZone) options.timeZoneName = "short";
  return new Intl.DateTimeFormat(undefined, options).format(
    new Date(timestamp),
  );
}

export function clockTime(timestamp, timeZone = "UTC") {
  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
  }).format(new Date(timestamp));
}

export function TimeNode({ timestamp }) {
  return html`<span>
    <span class="pipeline-time-utc">${formatTime(timestamp, false, false)}</span>
    <span class="pipeline-time-local-only">
      ${formatTime(timestamp, true, false)}
    </span>
  </span>`;
}

/* One square per measurement. Lead-group counts arrive cumulative, so a band's
   own share is the difference from the band below it. */

function leadSlices(groups) {
  let previousAvailable = 0;
  let previousExpected = 0;
  return groups.map((group) => {
    const expected = group.leads_expected - previousExpected;
    const available = group.leads_available - previousAvailable;
    previousExpected = group.leads_expected;
    previousAvailable = group.leads_available;
    return {
      name: group.name,
      status: group.status,
      timing: group.timing,
      available,
      expected,
      completion: expected
        ? Math.max(0, Math.min(1, available / expected))
        : (group.completion_pct ?? 0),
    };
  });
}

/* The lead groups a product measures, shortest horizon first — the order the
   dashboard payload declares them in. */

export function leadAxis(product) {
  const labelOf = new Map(
    (product.lead_group_stats ?? []).map((stats) => [stats.name, stats.label]),
  );
  return (product.lead_groups ?? []).map((group) => ({
    kind: "lead",
    key: group.name,
    label: group.label ?? labelOf.get(group.name) ?? group.name,
  }));
}

/* How much of the lead axis each group takes. Main's bars sized a segment by
   the group's share of the run's expected files, and this keeps that reading:
   the cell size is constant across views, and the lead dimension stretches.
   The total stays what uniform cells would have occupied, so a view's footprint
   does not change, and a floor keeps the smallest group from vanishing — GEFS
   f000 is 0.7% of its run, which would round to nothing. */

export function leadExtents(product) {
  const leads = leadAxis(product);
  const slices = leadSlices(product.sizingLeadGroups ?? product.recent_inits?.at(-1)?.lead_groups ?? []);
  const expected = leads.map(
    (lead) => slices.find((slice) => slice.name === lead.key)?.expected ?? 0,
  );
  const total = expected.reduce((sum, count) => sum + count, 0);
  // every group starts at its label's width, then shares out an allowance the
  // size of the axis again — so the biggest group reads as biggest without the
  // smallest becoming a sliver that cannot name itself
  const allowance = leads.length * CELL_PX;
  return new Map(
    leads.map((lead, index) => [
      lead.key,
      MIN_LEAD_PX +
        (total ? expected[index] / total : 1 / leads.length) * allowance,
    ]),
  );
}

/* Matching labels share the first upstream row's proportions, even if each
   row reports its measurements under different keys. */
function sharedLeadExtents(products) {
  const axes = products.map((product) => {
    const leads = leadAxis(product);
    return { product, leads, labels: JSON.stringify(leads.map((lead) => lead.label)) };
  });
  const scales = new Map();
  for (const { product, labels } of axes) {
    if (product.additional_mirror !== true && !isDynamicalRow(product) && !scales.has(labels)) {
      scales.set(labels, [...leadExtents(product).values()]);
    }
  }
  return new Map(axes.flatMap(({ product, leads, labels }) => {
    const heights = scales.get(labels);
    return heights ? [[product.id, new Map(leads.map(({ key }, index) => [key, heights[index]]))]] : [];
  }));
}

/* Facet views keep the text scale while spending less proportional allowance
   than the lead view, so each run stays compact without ambiguous labels. */

export function compactLeadExtents(product) {
  const leads = leadAxis(product);
  const slices = leadSlices(product.sizingLeadGroups ?? product.recent_inits?.at(-1)?.lead_groups ?? []);
  const expected = leads.map(
    (lead) => slices.find((slice) => slice.name === lead.key)?.expected ?? 0,
  );
  const total = expected.reduce((sum, count) => sum + count, 0);
  const allowance = leads.length * FACET_LEAD_ALLOWANCE_PX;
  return new Map(
    leads.map((lead, index) => [
      lead.key,
      FACET_MIN_LEAD_PX +
        (total ? expected[index] / total : 1 / leads.length) * allowance,
    ]),
  );
}

function LeadLabel({ lead, width }) {
  return html`<span
    class="pipeline-column-label"
    style=${`--cell-w:${width.toFixed(2)}px`}
    title=${`lead ${lead.label}`}
  >${lead.label}</span>`;
}

/* The bands of the marginal field, top row first: longest horizon down to the
   floor, then a band per facet grouped by dimension. Bands come from the product
   rather than one run, so the field keeps its shape as runs scroll through it. */

export function bandsOf(product) {
  // the lead grid stacks bottom-up, so the longest horizon is the top row
  const leads = [...leadAxis(product)].reverse();

  return leads;
}

/* The facets of one lead group in one run, in the product's declared order.
   Empty when the payload reports no joint for that group. */

export function facetsAt(product, init, leadName, order) {
  const group = (init?.lead_groups ?? []).find(
    (entry) => entry.name === leadName,
  );
  if (!Array.isArray(group?.facets)) return [];
  const measured = new Map(group.facets.map((facet) => [facet.name, facet]));
  // the rows come from facetRowsOf, so the cells must use that same order —
  // ordering by facet_groups alone would leave a measured-but-undeclared facet
  // with a row and no squares, reading as "no monitoring data" for data that
  // did arrive
  const names = order ?? facetRowsOf(product).map((facet) => facet.name);
  // a facet absent at this lead simply has no square
  return names.map((name) => measured.get(name)).filter(Boolean);
}

/* The label gutter is only as wide as the labels beside it. Lead-only rows read
   "3d"; a facet row reads "precipitation and snow". Sizing it per product is
   what keeps the strip from starting a third of the way in. Stated in px, not
   ch: CSS resolves ch against the band's inherited font, which is not the
   font these labels are set in. */

/* An init column is as wide as the label beneath it. Measured from the labels
   this product actually formats, not guessed from a mode: `en-US` renders a zone
   without a letter abbreviation as a GMT offset, so local time is "08 CDT" in
   Chicago but "18 GMT+5:30" in Kolkata — nearly twice as wide. */

export function initColumnPx(product, zone) {
  const widest = (product.recent_inits ?? []).reduce((max, init) => {
    const { date, time } = initParts(init.init_time, zone);
    return Math.max(max, date.length, time.length);
  }, 2);
  return Math.max(CELL_PX, widest * CH_PX);
}

export function gutterPx(labelled) {
  const widest = labelled.reduce(
    (max, entry) => Math.max(max, (entry.label ?? "").length),
    2,
  );
  return Math.min(GUTTER_MAX_CH, widest) * CH_PX;
}

/* The newest runs that fit, oldest first, for a lead field and chart with
   no shared init axis. */

export function displayedRuns(product, runCount) {
  return product.recent_inits.slice(-Math.max(1, runCount || RUNS_MAX));
}

/* How many runs fit, given what one run costs. Both layouts share the whole
   calculation and differ only in that width. */

function runsFitting(availablePx, gutter, runWidth, gap) {
  // an unmeasured row shows everything rather than nothing
  if (!Number.isFinite(availablePx) || availablePx <= 0) return RUNS_MAX;
  const usable = availablePx - gutter - BAND_GUTTER_GAP_PX - FIT_SLACK_PX;
  if (usable <= 0) return 1;
  return Math.max(
    1,
    Math.min(RUNS_MAX, Math.floor((usable + gap) / (runWidth + gap))),
  );
}

export function runsThatFit(product, availablePx, local, {
  gutter = gutterPx(bandsOf(product)),
  column = initColumnPx(product, selectedTimeZone(local)),
} = {}) {
  return runsFitting(availablePx, gutter, column, RUN_GAP_PX);
}

/* One column per reported init in the family. A column names the variants
   that may fill it: any that reported the init, and any whose schedule and
   history include it. */
export function familyInitColumns(rows) {
  const times = new Map();
  const variants = new Map();
  for (const product of rows.flatMap(rowMembers)) {
    const id = product.variant?.id;
    if (!variants.has(id)) {
      variants.set(id, { oldest: Infinity, products: [], reported: new Set() });
    }
    const entry = variants.get(id);
    entry.products.push(product);
    for (const { init_time } of product.recent_inits) {
      const ms = Date.parse(init_time);
      entry.oldest = Math.min(entry.oldest, ms);
      entry.reported.add(ms);
      if (!times.has(ms)) times.set(ms, init_time);
    }
  }
  return [...times].sort(([a], [b]) => a - b).map(([ms, init_time]) => ({
    init_time,
    variants: new Set([...variants].flatMap(([id, { oldest, products, reported }]) =>
      reported.has(ms) || (ms >= oldest && products.some((product) => scheduledAt(product, init_time)))
        ? [id]
        : [],
    )),
  }));
}

/* What a row shows at an init. A merged row shows its longest variant with a
   report there, else its longest variant scheduled there.
   An unreported slot counts as scheduled only inside its variant's history,
   from the oldest report of that variant anywhere in the family (sources and
   stores share variant ids), as `column.variants` lists. A row with nothing
   scheduled leaves the slot blank. */
export function resolveColumnRun(row, column) {
  const { init_time } = column;
  const members = rowMembers(row);
  for (const member of members) {
    const own = row.reportedRuns
      ? row.reportedRuns.get(columnKey({ init_time, variant: member.variant }))
      : member.recent_inits.find((init) => Date.parse(init.init_time) === Date.parse(init_time));
    if (own) return own.init_time === init_time ? own : { ...own, init_time };
  }
  const member = members.find((product) =>
    (!column.variants || column.variants.has(product.variant?.id)) && scheduledAt(product, init_time));
  const variant = member?.variant;
  return member
    ? {
        init_time, variant, status: "unobserved", unreported: true,
        coverage: cycleCoverage(
          member, init_time, row.variantNames?.get(variant?.id), row.variantCoverage?.get(variant?.id),
        ),
      }
    : { init_time, status: "not_scheduled" };
}

/* The shared gutter, column width and fit put each init at the same position
   across the family's rows. Legacy rows keep their own axes. */
export function sharedInitAxes(products, widths, local) {
  const rows = products.filter((row) => row.variant);
  if (!rows.length) return new Map();
  const all = familyInitColumns(rows);
  const gutter = Math.max(...rows.map((row) => gutterPx(bandsOf(row))));
  const column = initColumnPx({ recent_inits: all }, selectedTimeZone(local));
  const available = Math.min(...rows.map((row) => widths.get(row.id) || Infinity));
  const columns = all.slice(-runsFitting(available, gutter, column, RUN_GAP_PX));
  const showVariants = new Set(rows.flatMap(rowMembers).map((row) => row.variant.id)).size > 1;
  const axis = { gutter, column, columns, showVariants };
  return new Map(rows.map((row) => [row.id, axis]));
}

// a run names its horizon wherever the family has more than one
function axisRuns(product, columns, sharedAxis) {
  return sharedAxis ? columns.map((column) => {
    const run = resolveColumnRun(product, column);
    return sharedAxis.showVariants && !run.variant ? { ...run, variant: product.variant } : run;
  }) : columns;
}

/* A facet grid spends its width on lead columns inside every run, and those
   columns are proportional, so the block width comes from the extents. */

function facetGridGeometry(product, dimension) {
  const leads = leadAxis(product);
  const extents = compactLeadExtents(product);
  const facets = facetRowsOf(product, dimension);
  const runWidth =
    leads.reduce(
      (sum, lead) => sum + (extents.get(lead.key) ?? FACET_CELL_PX),
      0,
    ) +
    Math.max(0, leads.length - 1) * FACET_CLUMP_GAP_PX;
  return { leads, extents, facets, runWidth, gutter: facetGutterPx(facets) };
}

export function runsThatFitFacetRows(product, availablePx, dimension) {
  const { gutter, runWidth } = facetGridGeometry(product, dimension);
  const perLane = runsFitting(availablePx, gutter, runWidth, FACET_RUN_GAP_PX);
  return Math.min(RUNS_MAX, perLane * FACET_LANES);
}

/* Every band is the same skeleton: a gutter label, then its row of cells. */

function Band({
  className = "pipeline-band",
  kind,
  label = "",
  labelTitle,
  clumped = false,
  style,
  children,
}) {
  return html`<div class=${className} data-kind=${kind} style=${style}>
    <span class="pipeline-band-label" title=${labelTitle}>${label}</span>
    <div class="pipeline-cells" data-clumped=${clumped ? "" : null}>
      ${children}
    </div>
  </div>`;
}

function beyondHorizon(init, bandKey) {
  return init?.coverage?.lastLabel != null && !init.coverage.bands.has(bandKey);
}

/* A band outside the column's horizon is empty. An unreported measurement
   within the horizon reads as unobserved. */

export function cellOf(band, init) {
  if (!init) return { state: "unobserved" };
  if (band.kind === "lead" && beyondHorizon(init, band.key)) return { state: "beyond_horizon" };
  if (init.status === "unobserved") return { state: "unobserved" };
  if (init.status === "not_scheduled") return { state: "not_scheduled" };

  if (band.kind === "lead") {
    const slice = leadSlices(init.lead_groups ?? []).find(
      (group) => group.name === band.key,
    );
    if (!slice) return { state: "unobserved" };
    return {
      state: slice.status,
      timing: slice.timing,
      completion: slice.completion,
    };
  }

  const facet = (init.facets ?? []).find((entry) => entry.name === band.key);
  if (!facet) return { state: "unobserved" };
  return facetCell(facet, init);
}

function facetCell(facet, init, timing = init.timing) {
  return {
    state: facet.status,
    timing,
    completion: facet.completion_pct ?? 0,
    available: facet.dependencies_available,
    expected: facet.dependencies_expected,
  };
}

/* The hover label. What the square stands for comes first, then when, then how
   much of it arrived — a facet names itself and its dimension. */

export function cellTitle(band, init, cell, local, variant = init?.variant) {
  if (!init) return `${band.label} · not reported`;
  const horizon = variantHorizon(variant);
  const run = horizon ? `${horizon} run` : null;
  if (cell.state === "not_scheduled") {
    return [band.label, run, `not scheduled at ${initParts(init.init_time).time}`].filter(Boolean).join(" · ");
  }
  if (cell.state === "beyond_horizon") {
    // a single product's short cycle has no variant to name
    return `${run ?? `${initParts(init.init_time).time} run`}: no leads past ${init.coverage.lastLabel}`;
  }
  const when = initShort(init.init_time, local);
  if (cell.state === "unobserved") {
    return [band.label, run, when, "no probe visibility; not a publication failure"].filter(Boolean).join(" · ");
  }
  // the unit agrees with the total, so a band of one lead reads "1 / 1 arrival"
  const arrivals = cell.expected === 1 ? "arrival" : "arrivals";
  const volume =
    cell.expected != null
      ? `${cell.available.toLocaleString("en-US")} / ${cell.expected.toLocaleString("en-US")} ${arrivals}`
      : `${Math.round((cell.completion ?? 0) * 100)}%`;
  return [
    band.kind === "facet" ? `${band.label} (${band.dimension})` : `lead ${band.label}`,
    // a facet nested in a lead band names the lead it belongs to
    band.lead ? `lead ${band.lead}` : null,
    run,
    when,
    volume,
    statusLabel(cell.state),
    cell.timing ? cell.timing.replaceAll("_", " ") : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

function Cell({ band, init, local, measured, style, variant }) {
  const cell = measured ?? cellOf(band, init);
  return html`<div
    class=${`pipeline-cell g-${cell.state}`}
    data-init-time=${init?.init_time}
    data-variant=${(variant ?? init?.variant)?.id}
    data-timing=${cell.timing}
    title=${cellTitle(band, init, cell, local, variant)}
    style=${style}
  >
    <div
      class="pipeline-cell-fill"
      style=${`--fill:${Math.max(0, Math.min(100, (cell.completion ?? 0) * 100))}%`}
    ></div>
  </div>`;
}

/* The facet-row field spends width on lead-group columns inside every run, so
   it needs its own fit. */

export function facetRowsOf(product, dimension) {
  // every facet the joint mentions anywhere in the displayed runs: the newest
  // run may report none yet, and a rollout or rollback can leave the window
  // mixed, but those rows still have measurements in the runs beside them
  const reported = new Map();
  for (const init of product.recent_inits ?? []) {
    for (const group of init.lead_groups ?? []) {
      for (const facet of group.facets ?? []) {
        if (!reported.has(facet.name)) reported.set(facet.name, facet);
      }
    }
  }
  // the declared schema owns the order; anything it never declares still gets a
  // row, since the payload measured it
  const declared = (product.facet_groups ?? []).filter((facet) =>
    reported.has(facet.name),
  );
  const undeclared = [...reported.values()].filter(
    (facet) => !declared.some((entry) => entry.name === facet.name),
  );
  const rows = [...declared, ...undeclared];
  return dimension ? rows.filter((facet) => facet.dimension === dimension) : rows;
}

const FACET_AXIS_ABBREVIATIONS = new Map([
  ["cloud and convection", "cloud/conv"],
  ["native levels", "nat lvls"],
  ["precipitation and snow", "precip/snow"],
  ["pressure levels", "prs lvls"],
  ["solar radiation", "solar"],
  ["surface state", "sfc state"],
  ["control", "ctl"],
  ["perturbed", "pert"],
  ["perturbed members", "pert"],
]);

export function facetAxisLabel(facet) {
  return (
    FACET_AXIS_ABBREVIATIONS.get(facet.label) ??
    facet.label.replace(/^(pgrb2[abs])\.\d+p\d+$/, "$1")
  );
}

function facetGutterPx(facets) {
  return gutterPx(
    facets.map((facet) => ({ ...facet, label: facetAxisLabel(facet) })),
  );
}

/* The views a product offers, in click order: the lead grid it opens on, then
   one grid per facet dimension the joint reports. A product without a joint
   offers the lead grid alone, so clicking it does nothing. */

export function viewsOf(product) {
  const dimensions = [];
  for (const facet of facetRowsOf(product)) {
    if (!dimensions.includes(facet.dimension)) dimensions.push(facet.dimension);
  }
  return [
    { rows: "lead time", dimension: null },
    ...dimensions.map((dimension) => ({ rows: dimension, dimension })),
  ];
}

function wrapIndex(index, length) {
  return ((index % length) + length) % length;
}

export function viewAt(product, index) {
  const views = viewsOf(product);
  return views[wrapIndex(index, views.length)];
}

/* One time tick per init. Dates are shown only when they turn over. */
function InitTiers({ columns, local }) {
  const zone = selectedTimeZone(local);
  let previousDate = null;
  const ticks = columns.map(({ init_time }) => {
    const { date, time } = initParts(init_time, zone);
    const turned = date !== previousDate;
    previousDate = date;
    return { init_time, date: turned ? date : "", time };
  });
  return html`<${Band} className="pipeline-band pipeline-band--foot" clumped>
      ${ticks.map(({ init_time, time }) => html`<span key=${init_time} class="pipeline-run-label"
        title=${initShort(init_time, local)}>${time}</span>`)}
    <//>
    <${Band} clumped>
      ${ticks.map(({ init_time, date }) => html`<span key=${init_time} class="pipeline-run-date">${date}</span>`)}
    <//>`;
}

/* The joint, indexed once per render: which facets a run reported under a lead
   group, and that group's timing. Built from `facetsAt` so the declared order
   still decides, then read by name per square. */

function jointIndex(product, runs, leads) {
  const order = facetRowsOf(product).map((facet) => facet.name);
  const index = new Map();
  for (const init of runs) {
    const byLead = new Map();
    for (const lead of leads) {
      const facets = facetsAt(product, init, lead.key, order);
      if (!facets.length) continue;
      byLead.set(lead.key, {
        // the lead group's own timing is more specific than the run's
        timing:
          (init.lead_groups ?? []).find((group) => group.name === lead.key)
            ?.timing ?? init.timing,
        facets: new Map(facets.map((facet) => [facet.name, facet])),
      });
    }
    index.set(init, byLead);
  }
  return index;
}

function splitFacetLanes(columns) {
  const at = Math.ceil(columns.length / FACET_LANES);
  return at > 0 && at < columns.length ? [columns.slice(0, at), columns.slice(at)] : [columns];
}

/* The facet-row field: one row per facet, one block per run, one column per
   lead group inside a block. Same squares and same hover labels as the banded
   field — only which dimension owns which axis changes.

   One grid per field, and every node a direct child of it, emitted in the
   order the eye reads: a lane's lead labels, then each facet's gutter label
   followed by that facet's squares run by run, then the times and dates. So
   a screen reader or a text selection follows the picture. Each node is keyed
   by what it belongs to — the run's init and the facet — so when the window
   rolls forward and a run moves from the newer lane up into the older, its
   squares keep their nodes and only their grid areas change. */

function FacetRowsField({ product, local, runCount, dimension, sharedAxis, fieldWidth }) {
  const { leads, extents, facets, runWidth, gutter } = facetGridGeometry(product, dimension);
  const leadWidth = (lead) => extents.get(lead.key) ?? FACET_CELL_PX;
  const lanes = splitFacetLanes(sharedAxis
    ? sharedAxis.columns.slice(-runsFitting(fieldWidth, gutter, runWidth, FACET_RUN_GAP_PX) * FACET_LANES)
    : displayedRuns(product, runCount));
  const runs = lanes.map((columns) => axisRuns(product, columns, sharedAxis));
  const joint = jointIndex(product, runs.flat(), leads);
  const zone = selectedTimeZone(local);
  const runsPerLane = Math.max(...lanes.map((lane) => lane.length));
  const timeRow = facets.length + 1;
  const rowsPerLane = timeRow + 2;
  const rowOf = (lane, row) => lane * (rowsPerLane + 1) + row + 1;
  const laneRows = `calc(var(--label-h) + 0.2rem) repeat(${facets.length}, var(--sq)) calc(var(--label-h) + 0.3rem) var(--label-h)`;
  const templateRows = lanes.map(() => laneRows).join(
    " calc(var(--lane-gap) - 2 * var(--band-gap)) ",
  );

  const children = [];
  for (const [lane, laneRuns] of runs.entries()) {
    const at = (row, column) => `grid-area:${rowOf(lane, row)} / ${column + 2}`;
    const owned = (init) => ({
      "data-lane": String(lane),
      "data-init-time": init.init_time,
      "data-variant": init.variant?.id,
    });
    laneRuns.forEach((init, column) => {
      children.push(
        html`<div
          key=${`head/${columnKey(init)}`}
          class="pipeline-clump pipeline-run-head"
          ...${owned(init)}
          style=${at(0, column)}
        >
          ${leads.map(
            (lead) =>
              html`<${LeadLabel}
                key=${lead.key}
                lead=${lead}
                width=${leadWidth(lead)}
              />`,
          )}
        </div>`,
      );
    });
    facets.forEach((facet, index) => {
      children.push(
        html`<span
          key=${`${lane}/${facet.name}`}
          class="pipeline-band-label"
          data-kind="facet"
          data-lane=${String(lane)}
          title=${`${facet.label} (${facet.dimension})`}
          style=${`grid-area:${rowOf(lane, index + 1)} / 1`}
        >${facetAxisLabel(facet)}</span>`,
      );
      laneRuns.forEach((init, column) => {
        children.push(
          html`<div
            key=${`${facet.name}/${columnKey(init)}`}
            class="pipeline-clump"
            data-facet=${facet.name}
            ...${owned(init)}
            style=${at(index + 1, column)}
          >
            ${leads.map((lead) => {
              const measured = joint.get(init)?.get(lead.key);
              const facetAt = measured?.facets.get(facet.name);
              const band = {
                kind: "facet",
                key: facet.name,
                label: facet.label,
                dimension: facet.dimension,
                lead: lead.label,
              };
              return html`<${Cell}
                key=${lead.key}
                band=${band}
                init=${init}
                local=${local}
                measured=${facetAt
                  ? facetCell(facetAt, init, measured.timing)
                  : { state: init.status === "not_scheduled" ? "not_scheduled"
                    : beyondHorizon(init, lead.key) ? "beyond_horizon" : "unobserved" }}
                style=${`--cell-w:${leadWidth(lead).toFixed(2)}px`}
              />`;
            })}
          </div>`,
        );
      });
    });
    laneRuns.forEach((init, column) => {
      children.push(
        html`<span
          key=${`time/${columnKey(init)}`}
          class="pipeline-run-label"
          ...${owned(init)}
          style=${at(timeRow, column)}
          title=${initShort(init.init_time, local)}
        >${initParts(init.init_time, zone).time}</span>`,
      );
    });
    // Each lane starts with a date to set its first time in context.
    let previousDate = null;
    laneRuns.forEach((init, column) => {
      const { date } = initParts(init.init_time, zone);
      const turned = date !== previousDate;
      previousDate = date;
      children.push(
        html`<span
          key=${`date/${columnKey(init)}`}
          class="pipeline-run-date"
          ...${owned(init)}
          style=${at(timeRow + 1, column)}
        >${turned ? date : ""}</span>`,
      );
    });
  }

  return html`<div
    class="pipeline-field pipeline-field--runs"
    data-fill="side"
    style=${`--sq:${FACET_CELL_PX}px;--clump-gap:${FACET_CLUMP_GAP_PX}px;--clumped-run-gap:${FACET_RUN_GAP_PX}px;--lane-gap:${FACET_LANE_GAP_PX}px;--band-gutter:${gutter}px;--run-width:${runWidth}px;--band-gap:${FACET_BAND_GAP_PX}px;--label-h:${LABEL_PX}px;grid-template-columns:var(--band-gutter) repeat(${runsPerLane}, var(--run-width));grid-template-rows:${templateRows}`}
  >
    ${children}
  </div>`;
}

function LeadField({ product, local, runCount, sharedAxis, sharedExtents }) {
  const columns = sharedAxis?.columns ?? displayedRuns(product, runCount);
  const runs = axisRuns(product, columns, sharedAxis);
  const extents = sharedExtents ?? leadExtents(product);
  const bands = bandsOf(product);
  const column = sharedAxis?.column ?? initColumnPx(product, selectedTimeZone(local));
  const gutter = sharedAxis?.gutter ?? gutterPx(bands);
  return html`<div
    class="pipeline-field"
    style=${`--sq:${column}px;--run-gap:${RUN_GAP_PX}px;--clumped-run-gap:${RUN_GAP_PX}px;--run-width:${column}px;--band-gutter:${gutter}px;--band-gap:${BAND_GAP_PX}px;--label-h:${LABEL_PX}px`}
  >
    ${bands.map(
      (band) =>
        html`<${Band}
          key=${band.key}
          kind=${band.kind}
          label=${band.label}
          labelTitle=${band.label}
          style=${`--cell-h:${(band.kind === "lead" ? (extents.get(band.key) ?? CELL_PX) : CELL_PX).toFixed(2)}px`}
        >
          ${runs.map(
            (init, index) =>
              html`<${Cell}
                key=${columnKey(columns[index])}
                band=${band}
                init=${init}
                local=${local}
                variant=${sharedAxis?.showVariants ? init.variant : null}
              />`,
          )}
        <//>`,
    )}
    <${InitTiers} columns=${columns} local=${local} />
  </div>`;
}

const isFinishedRun = (init) => init.status === "complete" || init.status === "failed";

function runSeverity(init) {
  if (init.status === "failed") return 3;
  if (init.timing === "delayed") return 2;
  return init.status === "pending" || init.status === "unobserved" ? 0 : 1;
}

/* The runs the grid shows. At a shared init, the summary and ETA follow the
   longest report, just like the grid. Merged source details do the same. */
function shownRuns(product) {
  const recent = product.recent_inits ?? [];
  if (!product.memberIds) return recent;
  const longest = new Map();
  for (const init of recent) {
    const ms = Date.parse(init.init_time);
    longest.set(ms, Math.max(longest.get(ms) ?? -Infinity, horizonHours(init.variant)));
  }
  return recent.filter((init) => horizonHours(init.variant) === longest.get(Date.parse(init.init_time)));
}

function summaryRun(product, includes, latest = shownRuns(product).findLast(includes)) {
  return latest;
}

// The runs a row can be waiting on: pending ones, and those in flight that are
// not stale. A run in flight with an init strictly older than a finished
// (complete or failed) run of its own variant is stuck, not arriving, and
// would hold the summary, its ETA long past, for as long as the feed keeps it.
// Per variant, because on a merged row a shorter variant's later init can
// finish while a longer one is still arriving.
function liveRunOf(product) {
  const finishedAt = new Map();
  for (const init of product.recent_inits ?? []) {
    if (!isFinishedRun(init)) continue;
    const key = init.variant?.id;
    finishedAt.set(key, Math.max(finishedAt.get(key) ?? -Infinity, Date.parse(init.init_time)));
  }
  return (init) => init.status === "pending" || (init.status === "in_flight" &&
    !(Date.parse(init.init_time) < (finishedAt.get(init.variant?.id) ?? -Infinity)));
}

// The run in flight a row is about, of those shown and not stale. With several
// at once, one judged delayed leads, else the oldest: it is the one people
// have waited on longest and the next to finish.
function inFlightRun(product, live = liveRunOf(product)) {
  return shownRuns(product).reduce((lead, init) => {
    if (init.status !== "in_flight" || !live(init)) return lead;
    if (!lead) return init;
    return runSeverity(init) > runSeverity(lead) ? init : lead;
  }, undefined);
}

// The run the summary and the current-run column follow: the one in flight,
// else the upcoming one, the latest pending. A newer init that has passed with
// nothing arrived must not hide an older run still arriving. At an init two
// variants share, a merged row follows the longer, as its grid does.
function currentRun(product) {
  const live = liveRunOf(product);
  const running = inFlightRun(product, live);
  return running ? summaryRun(product, live, running) : summaryRun(product, live);
}

export function etaTarget(product) {
  const running = currentRun(product);
  if (running) {
    const p95 = runEtaSeconds(running.variantTiming ?? product, running.init_time);
    return {
      init: running,
      initTime: running.init_time,
      target:
        p95 == null
          ? null
          : new Date(Date.parse(running.init_time) + p95 * 1000).toISOString(),
      running: true,
    };
  }
  if (!product.next_expected_init) return null;
  return {
    init: null,
    initTime: product.next_expected_init,
    target: product.next_expected_completion_at ?? null,
    running: false,
  };
}

function statusLabel(status) {
  if (status === "in_flight") return "processing";
  if (status === "unobserved") return "pending";
  return status.replaceAll("_", " ");
}

export function etaLineText(target, now, local) {
  const seconds = Math.floor((Date.parse(target) - now) / 1000);
  const time = clockTime(target, selectedTimeZone(local));
  return seconds <= 0
    ? "ETA any moment"
    : `ETA ${time} (in ${formatDuration(seconds)})`;
}

// The percentile columns summarise every init in the historical baseline, not
// just the runs the grid draws, so the header names the sample they came from.
function statsHeader(sampleInitCount, note, title) {
  if (!sampleInitCount) return title;
  const samples = sampleInitCount === 1 ? "sample" : "samples";
  const header = `${title} · ${sampleInitCount.toLocaleString("en-US")} ${samples}`;
  // the sample is thin, so the columns beside it come with no timing verdict
  return note ? `${header} · ${note}` : header;
}

/* What a selected-families lag was measured against, in the reader's words.
   The feed's family names are its own, so the note names none of them. The
   other bases say nothing beyond the column header. */

export function lagBasisNote(lag, runLabel) {
  if (!validPipelineLag(lag) || lag.basis !== "selected_families") return null;
  if (runLabel) return `The ${runLabel} run's lag uses the source file families required by this dataset.`;
  return "Lag uses the source file families required by this dataset, not the source's whole run.";
}

/* When the source landed each of this run's horizons, as the feed measured it
   over the selected families: target horizon name -> seconds after init, or
   null for not known. A missing or malformed map is not known either, and
   nothing falls back to the source's whole run. */

function validSourceLeadGroups(groups) {
  return groups != null && typeof groups === "object" && !Array.isArray(groups) &&
    Object.values(groups).every((value) => value === null || Number.isFinite(value));
}

function selectedSourceArrival(init, name) {
  const groups = init?.source_lead_groups;
  return validSourceLeadGroups(groups) && Object.hasOwn(groups, name) ? groups[name] : null;
}

/* The sources the published lag is measured against, as rows of this group.
   All or nothing: a lag whose source has no row here cannot be compared
   against the sources that do — that would measure the wrong distance rather
   than fail to measure one — and a malformed lag block names nothing. */

export function lagSources(product, groupProducts = []) {
  if (!isDynamicalRow(product) || !validPipelineLag(product.pipeline_lag)) {
    return [];
  }
  const byId = new Map(groupProducts.flatMap((sibling) =>
    productIds(sibling).map((id) => [id, sibling]),
  ));
  const sources = product.pipeline_lag.source_ids.map((id) => byId.get(id));
  return sources.every(Boolean) ? sources : [];
}

/* A horizon, as both sides name it. The two products do not share group names —
   the store keeps the lead's own name for its last group where the source keeps
   the lead hour's — so the join is the label the horizon column prints plus the
   leads the group covers. Two groups of one product that share that key are not
   a horizon this page can match, and neither is a live group whose name has no
   shape beside it: both drop out rather than be guessed at, because the harm
   here is a number against the wrong horizon, not a missing one. */

// a horizon this page can print and count is one it can match; a shape short
// of either says nothing that identifies it across two products
const identified = (stats) =>
  typeof stats.label === "string" &&
  stats.label !== "" &&
  Number.isInteger(stats.leads_in_group) &&
  stats.leads_in_group > 0;

const horizonKey = (stats) => `${stats.label}/${stats.leads_in_group}`;

function horizonIndex(product) {
  const keyByName = new Map();
  const ambiguous = new Set();
  const seen = new Set();
  for (const stats of product.lead_group_stats ?? []) {
    if (!identified(stats)) continue;
    const key = horizonKey(stats);
    if (seen.has(key)) ambiguous.add(key);
    seen.add(key);
    keyByName.set(stats.name, key);
  }
  return { keyByName, ambiguous };
}

/* The live group a shape names. One match is an identification; none or
   several is not, and a run read under the wrong horizon is worse than a run
   not read at all. */

function namedGroup(init, name) {
  const matches = (init?.lead_groups ?? []).filter(
    (group) => group.name === name,
  );
  return matches.length === 1 ? matches[0] : undefined;
}

/* What a horizon's row reads. A payload that names its groups is read by name,
   as the rest of the page reads it, so the row's cells all describe the same
   group however the payload ordered them; one that names none is read in
   order, which is all it offers — and a lag, which crosses two products, is
   never read that way. */

function liveGroupOf(init, stats, index) {
  const groups = init?.lead_groups ?? [];
  if (!groups.some((group) => group.name != null)) return groups[index];
  return namedGroup(init, stats.name);
}

function arrivedAt(init, name) {
  const group = namedGroup(init, name);
  return group?.status === "complete" && group.latency_s != null
    ? group.latency_s
    : null;
}

/* When an init's horizons landed on the source. Several sources means the
   earliest of them, which is the comparison the feed's own lag statistics
   make. On a merged source row, only the run of the store's own variant. */

function sourceArrivals(sources, target, variant) {
  const arrivals = new Map();
  if (!target) return arrivals;
  for (const source of sources) {
    const { keyByName, ambiguous } = horizonIndex(source);
    const init = (source.recent_inits ?? []).find(
      (candidate) => Date.parse(candidate.init_time) === Date.parse(target.init_time) &&
        (!source.members || !variant || candidate.variant?.id === variant.id),
    );
    for (const [name, key] of keyByName) {
      if (ambiguous.has(key)) continue;
      const seconds = arrivedAt(init, name);
      if (seconds == null) continue;
      const first = arrivals.get(key);
      if (first == null || seconds < first) arrivals.set(key, seconds);
    }
  }
  return arrivals;
}

const NO_RUN = Object.freeze({
  status: "—",
  state: null,
  timing: null,
  time: "—",
  duration: "—",
  lag: "—",
});

function beyondHorizonDetail(init) {
  return { ...NO_RUN, status: `past ${init.coverage.lastLabel}`, state: "beyond_horizon", time: "", duration: "", lag: "" };
}

function runTimingReference(initMs, local, threshold, deadline = null) {
  const seconds = deadline ?? threshold;
  if (seconds == null) return null;
  return `${deadline == null ? "delayed past" : "deadline"} ${clockTime(initMs + seconds * 1000, selectedTimeZone(local))}`;
}

function observedRunDetail(init, live, stats, now, local, active, lagSeconds, product) {
  if (!init) return NO_RUN;
  if (beyondHorizon(init, stats.name)) return beyondHorizonDetail(init);
  const baseline = init.variantTiming;
  const bandStats = baseline ? baseline.leadStats.get(stats.name) : stats;
  const eta = groupEtaSeconds(baseline ?? product, init.init_time, bandStats);
  const initMs = Date.parse(init.init_time);
  let time = "—";
  let duration = "—";
  if (live?.status === "complete" && live.latency_s != null) {
    time = clockTime(
      initMs + live.latency_s * 1000,
      selectedTimeZone(local),
    );
    duration = formatLatency(live.latency_s);
  } else if (live?.status === "complete") {
    time = "done";
  } else if (active && eta != null) {
    const target = initMs + eta * 1000;
    if (target > now) {
      time = `ETA ${clockTime(target, selectedTimeZone(local))}`;
    }
    const elapsed = Math.floor((now - initMs) / 1000);
    if (elapsed > 0) duration = formatDuration(elapsed);
  }
  const timingReference = active && baseline && runTimingReference(
    initMs, local, judgedThreshold(baseline, bandStats, live), leadDeadline(baseline, init, live),
  );
  return {
    status: statusLabel(live?.status ?? "pending"),
    state: live?.status ?? "pending",
    timing: live?.timing ?? null,
    time,
    duration,
    // a horizon has a lag once both sides have landed it, and not before
    lag: formatSignedLatency(lagSeconds),
    ...(timingReference ? { timingReference } : {}),
  };
}

function upcomingRunDetail(initTime, stats, local, next, product) {
  if (!initTime) return NO_RUN;
  if (beyondHorizon(next, stats.name)) return beyondHorizonDetail(next);
  const baseline = next?.variantTiming;
  const bandStats = baseline ? baseline.leadStats.get(stats.name) : stats;
  const eta = groupEtaSeconds(baseline ?? product, initTime, bandStats);
  const initMs = Date.parse(initTime);
  // The published completion time estimates the whole run, so only its final
  // band takes it. Earlier bands still have their own historical estimates.
  const completion = next?.coverage.lastLabel === stats.label ? next?.completionAt : null;
  const target = completion ?? (eta == null ? null : initMs + eta * 1000);
  const timingReference = baseline && runTimingReference(initMs, local, cycleGroupThreshold(baseline, initTime, bandStats));
  return {
    status: "upcoming",
    state: "upcoming",
    timing: null,
    time:
      target == null
        ? "—"
        : `ETA ${clockTime(target, selectedTimeZone(local))}`,
    duration: "—",
    lag: "—",
    ...(timingReference ? { timingReference } : {}),
  };
}

function labelledRun(label, initTime, local, variant) {
  return initTime ? [label, initShort(initTime, local), variant?.label].filter(Boolean).join(" · ") : label;
}

export function isDynamicalRow(product) {
  return product.source_label === null;
}

export function detailRows(product, now, local, sources = []) {
  const active = currentRun(product);
  // the newest run that has finished, complete or failed, at or before the
  // current one; on a merged row a shorter variant's later run can be the
  // only one that has, and is then the last run
  const last = summaryRun(product, (init) => isFinishedRun(init) &&
      (!active || Date.parse(init.init_time) <= Date.parse(active.init_time))) ??
    summaryRun(product, isFinishedRun);
  const upcoming = active ? null : product.next_expected_init;
  const afterLast = sourceArrivals(sources, last, product.variant);
  const afterActive = sourceArrivals(sources, active, product.variant);
  const horizons = horizonIndex(product);
  const historyTitle = product.memberIds ? `${variantHorizon(product.variant)} history` : "time after init";
  const lastLag = product.memberIds ? last?.pipelineLag : product.pipeline_lag;
  const activeLag = product.memberIds ? active?.pipelineLag : product.pipeline_lag;
  const lastLagNote = lagBasisNote(lastLag);
  const activeLagNote = lagBasisNote(activeLag);
  const lagNote = lastLagNote === activeLagNote
    ? lastLagNote
    : lastLagNote ? lagBasisNote(lastLag, "last") : lagBasisNote(activeLag, "current");
  // A band neither column's run carries (a cycle without it) has no row.
  const upcomingRun = product.nextExpectedRun;
  const carried = (name) => !hasCycleBands(product) ||
    (last && !beyondHorizon(last, name)) ||
    (active ? !beyondHorizon(active, name) : upcoming && !beyondHorizon(upcomingRun, name));
  // this run's horizon, less the source's own arrival for the same horizon
  const lagOf = (init, lag, arrivals, stats) => {
    if (lag?.basis === "selected_families") {
      // A selected-families lag never falls back to the source's whole run.
      if (!sources.length || !validPipelineLag(lag)) return null;
      const ours = arrivedAt(init, stats.name);
      const theirs = selectedSourceArrival(init, stats.name);
      return ours == null || theirs == null ? null : ours - theirs;
    }
    if (product.memberIds && !validPipelineLag(lag)) return null;
    const key = horizons.keyByName.get(stats.name);
    if (key == null || horizons.ambiguous.has(key)) return null;
    const ours = arrivedAt(init, stats.name);
    const theirs = arrivals.get(key);
    return ours == null || theirs == null ? null : ours - theirs;
  };
  return {
    // a row measures its lag against the source the feed pairs it with; every
    // other row has no source to be late after
    lagged: sources.length > 0,
    ...(sources.length && lagNote ? { lagNote } : {}),
    lastHeader: labelledRun("last run", last?.init_time, local, last?.variant),
    runHeader: active
      ? labelledRun("current run", active.init_time, local, active.variant)
      : labelledRun("upcoming run", upcoming, local, product.nextExpectedRun?.variant),
    statsHeader: statsHeader(product.latency_stats?.sample_init_count, timingBaselineNote(product), historyTitle),
    rows: (product.lead_group_stats ?? []).map((stats, index) => ({
      name: stats.name,
      label: stats.label,
      last: observedRunDetail(
        last,
        liveGroupOf(last, stats, index),
        stats,
        now,
        local,
        false,
        lagOf(last, lastLag, afterLast, stats),
        product,
      ),
      run: active
        ? observedRunDetail(
            active,
            liveGroupOf(active, stats, index),
            stats,
            now,
            local,
            true,
            lagOf(active, activeLag, afterActive, stats),
            product,
          )
        : upcomingRunDetail(upcoming, stats, local, product.nextExpectedRun, product),
      p50: formatLatency(stats.p50_s),
      p95: formatLatency(stats.p95_s),
      p99: formatLatency(stats.p99_s),
      // the cutoff an in-flight run's bubbled delay names: the current run's
      // own for this group once each init cycle has one, else the group's pooled one
      threshold: formatLatency(
        judgedThreshold(product, stats, active ? liveGroupOf(active, stats, index) : null),
      ),
    })).filter((row) => carried(row.name)),
  };
}

export function facetRows(product) {
  // the current run while it is in flight, so facets and summary name the
  // same run; the current run is the shown run in flight whenever there is
  // one, so otherwise the newest report
  const current = currentRun(product);
  const running = current?.status === "in_flight" ? current : inFlightRun(product);
  const displayed = running ?? product.recent_inits.at(-1);
  return (displayed?.facets ?? []).map((facet) => ({
    name: facet.name,
    dimension: facet.dimension,
    label: facet.label,
    status: statusLabel(facet.status),
    state: facet.status,
    // a facet reports no timing of its own; its square takes the run's, so the
    // row must too, or one word reads in two colors across the two tables
    timing: displayed.timing ?? null,
    completion: facet.completion_pct,
    count: `${facet.dependencies_available.toLocaleString("en-US")} / ${facet.dependencies_expected.toLocaleString("en-US")} observed`,
  }));
}

// a status reads in the color its square would take on the grid
// a status reads in the color its square would take on the grid
function StatusCell({ detail }) {
  return html`<td data-status=${detail.state} data-timing=${detail.timing}>
    ${detail.status}
  </td>`;
}

/* How far a product is from its delayed threshold: the distinct UTC days
   with a completed run it has, and the days it needs. Null once it has one,
   or when the feed says nothing countable. */

function timingBaselineShortfall(product) {
  const baseline = product.timing_baseline;
  if (
    baseline?.status !== "insufficient_history" ||
    !Number.isInteger(baseline.history_days) ||
    !Number.isInteger(baseline.required_history_days)
  ) {
    return null;
  }
  return { days: baseline.history_days, required: baseline.required_history_days };
}

export function timingBaselineNote(product) {
  const shortfall = timingBaselineShortfall(product);
  return shortfall && `insufficient history (${shortfall.days}/${shortfall.required} days)`;
}

/* The chart points mark completion time after init, or the time elapsed so
   far for a run still arriving, against the current threshold for its variant.
   The timing verdicts come from the summarizer and use the threshold of the
   day the run was observed.

   The lead-group view draws a lane per group plus the whole run under the
   field's columns. An arrival-group view keeps the proportional run chart. */

const CHART_HEIGHT_PX = 160;
const CHART_MARK_R = 3.5;
// a delayed run is larger as well as amber, so the verdict does not rest on
// telling amber from green
const CHART_DELAYED_MARK_R = 5;
// room for the widest tick label ("12h 30m") in the chart's own 10px monospace,
// and for the threshold label to clear the right edge
const CHART_MARGIN = { top: 16, right: 8, bottom: 30, left: 50 };
const CHART_TICK_STEPS_S = [
  60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400, 172800,
];
// how far past the landed runs and the line a run still arriving may stretch
// the axis: a run merely late is drawn at its own time; one three times the
// slowest landed run is stuck or stale, and is parked at the top edge with its
// time written beside it rather than flattening every landed run
const CHART_ELAPSED_REACH = 3;

function positiveSeconds(value) {
  return Number.isFinite(value) && value > 0 ? value : null;
}

function delayedThreshold(product, stats) {
  if (product.timing_baseline?.status === "insufficient_history") return null;
  return positiveSeconds(stats?.delayed_threshold_s);
}

// The threshold a run or lead group was judged against: its own, once each
// init cycle is judged on its own history, else the pooled one.
function judgedThreshold(baseline, pooled, entry) {
  return delayedThreshold(baseline, entry && Object.hasOwn(entry, "delayed_threshold_s") ? entry : pooled);
}

// The cycle entry an init is judged under: its UTC init hour, zero-padded.
function cycleOf(baseline, initTime) {
  const initMs = Date.parse(initTime);
  if (!Number.isFinite(initMs)) return null;
  const hour = String(new Date(initMs).getUTCHours()).padStart(2, "0");
  return baseline?.cycle_thresholds?.[hour] ?? null;
}

// An ETA reads the p95 beside the threshold the run is judged by: its cycle's
// once the summary publishes one, else the pooled p95.
function runEtaSeconds(baseline, initTime) {
  const p95 = cycleOf(baseline, initTime)?.p95_s;
  return Number.isFinite(p95) ? p95 : baseline?.latency_stats?.p95_s;
}

// The same for one lead band; `bandStats.name` is the publishing product's own
// group name, which is what its cycle entry is keyed by.
function groupEtaSeconds(baseline, initTime, bandStats) {
  const p95 = cycleOf(baseline, initTime)?.lead_group_p95_s?.[bandStats?.name];
  return Number.isFinite(p95) ? p95 : bandStats?.p95_s;
}

// The bar an init that has not reported yet will be judged against for one
// lead band: its cycle's, once the summary publishes one, else the pooled one.
function cycleGroupThreshold(baseline, initTime, bandStats) {
  const groups = cycleOf(baseline, initTime)?.lead_group_thresholds_s;
  return groups && Object.hasOwn(groups, bandStats?.name)
    ? delayedThreshold(baseline, { delayed_threshold_s: groups[bandStats.name] })
    : delayedThreshold(baseline, bandStats);
}

function initRunThreshold(product, init) {
  // a merged row's init is judged under its variant; a placeholder has none
  const baseline = product.memberIds ? init.variantTiming : product;
  return baseline ? judgedThreshold(baseline, baseline.latency_stats, init) : null;
}

function leadDeadline(product, init, entry) {
  // Source-budget deadlines belong to this grain. Older payloads can have
  // a run deadline without a lead-level deadline.
  if (product.timing_baseline?.method === "source_budget") return positiveSeconds(entry?.deadline_s);
  return positiveSeconds(entry && Object.hasOwn(entry, "deadline_s") ? entry.deadline_s : init.deadline_s);
}

export function runChartThreshold(product) {
  return delayedThreshold(product, product.latency_stats);
}

export function runChartSeries(product, now, inits = product.recent_inits ?? []) {
  const runs = [];
  const timingMarks = [];
  const seen = new Set();
  for (const init of inits) {
    const ms = Date.parse(init.init_time);
    if (!Number.isFinite(ms) || init.status === "unobserved" || init.status === "not_scheduled") continue;
    const key = columnKey(init);
    if (seen.has(key)) continue;
    seen.add(key);
    if (init.variantTiming || !product.memberIds) {
      timingMarks.push({
        init, ms, threshold: initRunThreshold(product, init),
        // only a merged row's chart marks run deadlines
        deadline: product.memberIds ? positiveSeconds(init.deadline_s) : null,
      });
    }
    const run = {
      init,
      ms,
      status: init.status,
      timing: init.timing ?? null,
      seconds: null,
      elapsed: false,
    };
    // the marker follows the status: a run still arriving is hollow at its
    // elapsed time whatever else it reports
    if (init.status === "pending" || init.status === "in_flight") {
      run.seconds = Math.max(0, (now - ms) / 1000);
      run.elapsed = true;
    } else if (Number.isFinite(init.latency_s)) {
      run.seconds = init.latency_s;
    } else {
      // no completion time, so no place on the axis
      continue;
    }
    runs.push(run);
  }
  if (product.memberIds) return { runs, threshold: null, timingMarks };
  // one line while every init drawn was judged against the pooled threshold;
  // per-cycle thresholds that differ from it are marked per init instead
  const threshold = runChartThreshold(product);
  return timingMarks.every((mark) => mark.threshold === threshold)
    ? { runs, threshold }
    : { runs, threshold: null, timingMarks };
}

/* The expanded lead view keeps the field's columns. Within each variant's
   horizon, a missing measurement and an explicit unobserved entry have
   different titles. */
export function leadLaneSeries(product, now, inits = product.recent_inits ?? []) {
  const stats = new Map((product.lead_group_stats ?? []).map((entry) => [entry.name, entry]));
  const leads = bandsOf(product).map((band) => {
    const pooled = product.memberIds ? null : delayedThreshold(product, stats.get(band.key));
    const laneSlots = inits.filter((init) => !beyondHorizon(init, band.key)).map((init) => {
      const entry = init.lead_groups?.find((group) => group.name === band.key);
      const baseline = init.variantTiming;
      const timing = {
        deadline: leadDeadline(baseline ?? product, init, entry),
        threshold: baseline ? judgedThreshold(baseline, baseline.leadStats.get(band.key), entry)
          : product.memberIds ? null : judgedThreshold(product, stats.get(band.key), entry),
      };
      if (init.unreported || entry?.status === "unobserved") return { init, state: "unobserved", ...timing };
      if (!entry) return { init, state: "missing", ...timing };
      const ms = Date.parse(init.init_time);
      if (!Number.isFinite(ms)) return { init, state: "missing", ...timing };
      const elapsed = entry.status === "pending" || entry.status === "in_flight";
      const seconds = elapsed ? Math.max(0, (now - ms) / 1000)
        : Number.isFinite(entry.latency_s) ? entry.latency_s
        : entry.status === "failed" ? 0 : null;
      if (seconds == null) return { init, state: "missing", ...timing };
      return { init, state: "point", ...timing, run: {
        init, ms, status: entry.status, timing: entry.timing ?? null, seconds, elapsed,
        noTime: entry.status === "failed" && !Number.isFinite(entry.latency_s),
      } };
    });
    // as on the run chart: one line unless an init's own threshold differs
    const shared = !product.memberIds && laneSlots.every((slot) => slot.threshold === pooled);
    const slots = shared ? laneSlots.map((slot) => ({ ...slot, threshold: null })) : laneSlots;
    return { name: band.key, label: band.label, slots, threshold: shared ? pooled : null,
      runs: slots.filter((slot) => slot.run).map((slot) => slot.run) };
  });
  const runSeries = runChartSeries(product, now, inits);
  const runByInit = new Map(runSeries.runs.map((run) => [run.init, run]));
  for (const init of inits) {
    const ms = Date.parse(init.init_time);
    if (init.status !== "failed" || !Number.isFinite(ms) || runByInit.has(init)) continue;
    const run = {
      init, ms, status: init.status, timing: init.timing ?? null,
      seconds: 0, elapsed: false, noTime: true,
    };
    runByInit.set(init, run);
    runSeries.runs.push(run);
  }
  const runLane = {
    name: "run", label: "run", ...runSeries,
    slots: inits.map((init) => ({ init,
      state: runByInit.has(init) ? "point" : init.status === "unobserved" ? "unobserved" : "missing",
      run: runByInit.get(init),
      deadline: positiveSeconds(init.deadline_s),
      threshold: runSeries.timingMarks ? initRunThreshold(product, init) : null,
    })),
  };
  const lanes = [...leads, runLane];
  lanes.domain = latencyDomain({
    runs: lanes.flatMap((lane) => lane.runs),
    thresholds: lanes.map((lane) => lane.threshold).filter((value) => value != null),
    timingMarks: lanes.flatMap((lane) => lane.slots),
  });
  return lanes;
}

// a tick of two days or more reads in days ("16d"), not hours ("384h"):
// a run in flight that long stretches the axis to that scale
function tickText(seconds) {
  return seconds >= 172800 && seconds % 86400 === 0
    ? `${seconds / 86400}d`
    : formatLatency(seconds);
}

// what a run parked at the top edge says beside it: its time so far, in
// days once it has been going for two
function pinnedTime(seconds) {
  return seconds >= 172800 ? `${Math.floor(seconds / 86400)}d` : formatLatency(seconds);
}

export function pinnedText(seconds) {
  return `${pinnedTime(seconds)} so far ↑`;
}

function niceTicks(lo, hi) {
  let step =
    CHART_TICK_STEPS_S.find((candidate) => (hi - lo) / candidate <= 5) ??
    CHART_TICK_STEPS_S.at(-1);
  // a run that has waited weeks spans further than the steps go
  while ((hi - lo) / step > 5) step *= 2;
  const ticks = [];
  for (let tick = Math.ceil(lo / step) * step; tick <= hi; tick += step) {
    ticks.push(tick);
  }
  return ticks;
}

/* The latency domain, shared by both charts. Zoomed to the runs and the
   line rather than drawn from zero: a threshold sits a few percent above the
   median, and from zero that gap would be a pixel. A run still arriving is
   drawn at its own time while it is within reach of the landed runs and the
   line — a run merely late stretches the axis to hold it. One past that (a
   stuck init, a stale feed's weeks-old run) would flatten every landed run
   onto the floor, so it is parked at the top edge with its time written
   beside it instead. A run still arriving only ever raises the top: one an
   hour in would otherwise drag the floor towards zero, moving it every
   minute and squashing the landed runs into the top, so once a run has
   landed the floor is the landed runs' and the lines', and a run not yet
   that far in sits on it.
   The floor is padded by the landed runs' spread, not the whole span. */

export function latencyDomain(series) {
  const landed = series.runs
    .filter((run) => !run.elapsed && !run.noTime)
    .map((run) => run.seconds);
  // a line alone is not a landed run: with none, the elapsed times keep the
  // floor they set before, rather than all sitting on a line's
  const anyLanded = landed.length > 0;
  if (series.threshold != null) landed.push(series.threshold);
  landed.push(...(series.thresholds ?? []), ...(series.deadlines ?? []));
  for (const { threshold, deadline } of series.timingMarks ?? []) {
    if (threshold != null) landed.push(threshold);
    if (deadline != null) landed.push(deadline);
  }
  // with nothing landed there is nothing to flatten, so the elapsed times
  // take the axis themselves
  const reach = landed.length ? Math.max(...landed) * CHART_ELAPSED_REACH : Infinity;
  const elapsed = series.runs
    .filter((run) => run.elapsed && run.seconds <= reach)
    .map((run) => run.seconds);
  const values = [...landed, ...elapsed];
  const lo = anyLanded ? Math.min(...landed) : values.length ? Math.min(...values) : 0;
  const hi = values.length ? Math.max(...values) : 1;
  // two runs a second apart are not a spread worth filling the plot with:
  // the floor is the spreadf floor, fifteen minutes
  const spread = Math.max(hi - lo, 900);
  const floorSpread = landed.length ? Math.max(Math.max(...landed) - lo, 900) : spread;
  return {
    yMin: Math.max(0, lo - floorSpread * 0.15),
    yMax: hi + spread * 0.15,
    // nothing landed, nothing arriving, no line: an axis would be invented
    empty: values.length === 0,
  };
}

/* The scales of the chart across the row. Time is proportional, so a missed
   init leaves a gap rather than closing up. */

export function runChartScales(series, width, cadenceHours, labelPx = CH_PX * 3) {
  const plotWidth = width - CHART_MARGIN.left - CHART_MARGIN.right;
  const plotHeight = CHART_HEIGHT_PX - CHART_MARGIN.top - CHART_MARGIN.bottom;
  const { yMin, yMax } = latencyDomain(series);

  const times = [...new Set([...series.runs.map((run) => run.ms), ...(series.timingMarks ?? []).map((mark) => mark.ms)])];
  const first = times.length ? Math.min(...times) : 0;
  const last = times.length ? Math.max(...times) : 0;
  const gaps = [...times]
    .sort((a, b) => a - b)
    .map((ms, index, sorted) => (index ? ms - sorted[index - 1] : 0))
    .filter((gap) => gap > 0);
  // a lone run is padded by its cadence, so the axis has an extent
  const cadenceMs =
    (Number.isFinite(cadenceHours) && cadenceHours > 0 ? cadenceHours : 6) *
    3600 *
    1000;
  const pad = (gaps.length ? Math.min(...gaps) : cadenceMs) / 2;
  const xMin = first - pad;
  const xMax = last + pad;

  return {
    width,
    height: CHART_HEIGHT_PX,
    left: CHART_MARGIN.left,
    right: CHART_MARGIN.left + plotWidth,
    top: CHART_MARGIN.top,
    bottom: CHART_MARGIN.top + plotHeight,
    x: (ms) => CHART_MARGIN.left + ((ms - xMin) / (xMax - xMin)) * plotWidth,
    y: (seconds) =>
      CHART_MARGIN.top +
      plotHeight -
      ((Math.min(Math.max(seconds, yMin), yMax) - yMin) / (yMax - yMin)) *
        plotHeight,
    pinned: (seconds) => seconds > yMax,
    yTicks: niceTicks(yMin, yMax),
    // every run names itself when the label fits between neighbours; otherwise
    // every other one, or every third — measured on the closest pair, since
    // time is proportional and a gap elsewhere does not make room here
    labelEvery: Math.max(
      1,
      Math.ceil(
        (labelPx + 6) / ((gaps.length ? Math.min(...gaps) : cadenceMs) * (plotWidth / (xMax - xMin))),
      ),
    ),
  };
}

function runTitle(run, local) {
  const how = run.noTime ? "no completion time recorded" : run.elapsed
    ? `${pinnedTime(run.seconds)} elapsed`
    : `${formatLatency(run.seconds)} after init`;
  return [
    initShort(run.init.init_time, local),
    variantHorizon(run.init.variant),
    how,
    statusLabel(run.status),
    run.timing?.replaceAll("_", " "),
  ]
    .filter(Boolean)
    .join(" · ");
}

function markRadius(run) {
  return run.timing === "delayed" ? CHART_DELAYED_MARK_R : CHART_MARK_R;
}

/* The key names the marks the chart draws, and only those, each drawn as it
   is on the chart: a verdict's color filled for a run that landed and hollow
   for one still arriving. Ink marks have no verdict; they are named once a
   hollow or a colored mark sits beside them. A product short of history has no
   verdicts to draw, and the key says why rather than leaving the reader to
   wonder at a chart with no color and no line. */

export function runChartKey(product, runs) {
  const key = [];
  const drawn = (timing, elapsed) =>
    runs.some((run) => run.elapsed === elapsed && (run.timing ?? null) === timing);
  const unjudged = (elapsed) =>
    runs.some(
      (run) => run.elapsed === elapsed && run.timing !== "on_time" && run.timing !== "delayed",
    );
  const judged = runs.some((run) => run.timing === "on_time" || run.timing === "delayed");
  // a complete run judged on time needs no key: green for on time is the
  // language of every square and pill on the page
  if (drawn("on_time", true)) {
    key.push({ mark: "on-time-elapsed", text: "judged on time, not yet complete" });
  }
  // an ink run is also complete, as a green one is: beside verdicts it is
  // named for what sets it apart
  if (unjudged(false) && (judged || runs.some((run) => run.elapsed))) {
    key.push({ mark: "complete", text: judged ? "complete, not judged" : "complete" });
  }
  if (unjudged(true)) key.push({ mark: "elapsed", text: "not yet complete: time so far" });
  // "judged": a verdict is the summarizer's, made against the threshold of its
  // day or a lead group's own, so one can sit below today's run-level line
  if (drawn("delayed", false)) key.push({ mark: "delayed", text: "judged delayed" });
  if (drawn("delayed", true)) {
    key.push({ mark: "delayed-elapsed", text: "judged delayed, not yet complete" });
  }
  const baselines = product.memberIds
    ? new Map(runs.filter(({ init }) => init?.variantTiming).map(({ init }) => [init.variant.label, init.variantTiming]))
    : new Map([["", product]]);
  for (const [label, baseline] of baselines) {
    const shortfall = timingBaselineShortfall(baseline);
    if (!shortfall) continue;
    key.push({
      mark: null,
      // the gate counts distinct UTC days with a completed run, not calendar age
      text: `${label ? `${label} · ` : ""}no delayed threshold yet: ${shortfall.days} of ${shortfall.required} days with a completed run`,
    });
  }
  return key;
}

function RunKey({ items }) {
  if (!items.length) return null;
  return html`<ul>
    ${items.map((item) => html`<li key=${item.text} data-mark=${item.mark}>${item.text}</li>`)}
  </ul>`;
}

function timingMarksKey(marks) {
  const items = [];
  if (marks.some(({ threshold }) => threshold != null)) {
    items.push({ mark: "threshold", text: "delayed threshold for this init" });
  }
  if (marks.some(({ deadline }) => deadline != null)) {
    items.push({ mark: "deadline", text: "deadline for this init" });
  }
  return items;
}

function timingMarkText({ deadline, threshold }) {
  return [
    deadline == null ? null : `deadline ${formatLatency(deadline)} after init`,
    threshold == null ? null : `delayed past ${formatLatency(threshold)} after init`,
  ].filter(Boolean);
}

function TimingMarks({ mark, x, scale, label }) {
  const { deadline, threshold } = mark;
  return html`
    ${threshold == null ? null : html`<g data-threshold="run">
      <line x1=${x - 6} x2=${x + 8} y1=${scale.y(threshold)} y2=${scale.y(threshold)}>
        <title>${label} · delayed past ${formatLatency(threshold)} after init</title>
      </line>
    </g>`}
    ${deadline == null ? null : html`<line data-deadline="" x1=${x - 12} x2=${x - 7}
      y1=${scale.y(deadline)} y2=${scale.y(deadline)}>
      <title>${label} · deadline ${formatLatency(deadline)} after init</title>
    </line>`}
  `;
}

/* The chart across the row. Its width is measured, as the field's is: the
   details span the whole row, and an SVG scaled through a viewBox would scale
   its text too. */

function RunChart({ product, now, local }) {
  const box = useRef(null);
  const [width, setWidth] = useState(null);
  const count = product.recent_inits.length;
  // the figure exists only while there are runs, so the measurement follows
  // it: a product that gains its first run while the details are open is
  // measured then, not on a later reopen
  const mounted = count > 0;
  useLayoutEffect(() => {
    const node = box.current;
    if (!node) return undefined;
    const measure = () => setWidth(node.getBoundingClientRect().width);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [mounted]);

  if (!mounted) return null;
  const series = runChartSeries(product, now);
  const timingMarks = series.timingMarks ?? [];
  const timingKey = timingMarksKey(timingMarks);
  const zone = selectedTimeZone(local);

  let chart = null;
  let key = [];
  if ((series.runs.length > 0 || timingKey.length > 0) && width != null && width > CHART_MARGIN.left + CHART_MARGIN.right + 40) {
    const scale = runChartScales(
      series,
      width,
      product.cadence_hours,
      initColumnPx(product, zone),
    );
    const em = chartEm();
    const parked = pinnedLayout(
      series.runs.filter((run) => run.elapsed && scale.pinned(run.seconds)),
      (run) => scale.x(run.ms),
      {
        em,
        titleRight: scale.left + "time after init".length * 0.6 * em,
        right: scale.right,
        top: scale.top,
      },
    );
    key = [...runChartKey(product, series.runs), ...timingKey, ...pinnedKeyItems(parked.overflow, local)];
    // the threshold label hangs at its line's right end; a parked ring there
    // would sit on it, so the label moves to the line's left end, under the
    // line where above it would reach the title row
    const thresholdText =
      series.threshold == null ? "" : `delayed past ${formatLatency(series.threshold)}`;
    const thresholdY = series.threshold == null ? 0 : scale.y(series.threshold);
    const thresholdLeft = parked.runs.some(
      (run) =>
        scale.x(run.ms) + CHART_DELAYED_MARK_R + 2 > scale.right - thresholdText.length * 0.6 * em,
    );
    const thresholdAttrs = thresholdLeft
      ? {
          x: scale.left + 2,
          y: thresholdY - 4 - em < scale.top ? thresholdY + 12 : thresholdY - 4,
          "text-anchor": "start",
        }
      : { x: scale.right, y: thresholdY - 4, "text-anchor": "end" };
    // the date shows where it turns over among the labelled runs, so a day
    // that begins at a run thinned out of the labels is still named
    let previousDate = null;
    chart = html`<svg
      width=${width}
      height=${scale.height}
      role="img"
      aria-label=${[
        `Completion time after init for ${series.runs.filter((run) => !run.elapsed).length} of the last ${count} runs`,
        series.runs.some((run) => run.elapsed)
          ? `time so far for ${series.runs.filter((run) => run.elapsed).length} not yet complete`
          : null,
        series.runs.some((run) => run.timing === "delayed")
          ? `${series.runs.filter((run) => run.timing === "delayed").length} judged delayed`
          : null,
        pinnedAria(parked.runs, local),
        series.threshold == null
          ? null
          : `against the current delayed threshold of ${formatLatency(series.threshold)}`,
      ]
        .filter(Boolean)
        .join("; ")}
    >
      <text x=${scale.left} y=${scale.top - 6}>time after init</text>
      ${scale.yTicks.map(
        (tick) => html`<g key=${`y/${tick}`} data-axis="y">
          <line x1=${scale.left} x2=${scale.right} y1=${scale.y(tick)} y2=${scale.y(tick)} />
          <text x=${scale.left - 6} y=${scale.y(tick)} dy="0.35em" text-anchor="end">${tickText(tick)}</text>
        </g>`,
      )}
      <line data-axis="x" x1=${scale.left} x2=${scale.right} y1=${scale.bottom} y2=${scale.bottom} />
      ${(series.timingMarks ?? series.runs).map((run, index) => {
        const { date, time } = initParts(run.init.init_time, zone);
        const x = scale.x(run.ms);
        const labelled = index % scale.labelEvery === 0;
        const turned = labelled && date !== previousDate;
        if (labelled) previousDate = date;
        return html`<g key=${`x/${run.init.init_time}`} data-axis="x">
          <line x1=${x} x2=${x} y1=${scale.bottom} y2=${scale.bottom + 3} />
          ${labelled
            ? html`<text x=${x} y=${scale.bottom + 13} text-anchor="middle">${time}</text>`
            : null}
          ${turned
            ? html`<text x=${x} y=${scale.bottom + 25} text-anchor="middle">${date}</text>`
            : null}
        </g>`;
      })}
      ${series.threshold == null
        ? null
        : html`<g data-threshold="run">
            <line x1=${scale.left} x2=${scale.right} y1=${scale.y(series.threshold)} y2=${scale.y(series.threshold)} />
            <text ...${thresholdAttrs}>${thresholdText}</text>
          </g>`}
      ${timingMarks.map((mark) => html`<${TimingMarks} key=${mark.init.init_time}
        mark=${mark} x=${scale.x(mark.ms)} scale=${scale} label=${initShort(mark.init.init_time, local)} />`)}
      ${series.runs.map((run) => {
        return html`<circle
          key=${run.init.init_time}
          data-status=${run.status}
          data-timing=${run.timing}
          data-elapsed=${run.elapsed ? "" : null}
          data-pinned=${run.elapsed && scale.pinned(run.seconds) ? "" : null}
          cx=${scale.x(run.ms)}
          cy=${run.elapsed && scale.pinned(run.seconds) ? parkedY(scale) : scale.y(run.seconds)}
          r=${markRadius(run)}
        ><title>${runTitle(run, local)}</title></circle>`;
      })}
      ${parked.labels.map(
        ({ run, text, attrs }) =>
          html`<text key=${`pinned/${run.init.init_time}`} data-pinned="" ...${attrs}>${text}</text>`,
      )}
    </svg>`;
  }

  return html`<figure
    class="pipeline-runs"
    ref=${box}
    style=${`--plot-left:${CHART_MARGIN.left}px`}
  >
    ${chart}
    ${chart ? html`<${RunKey} items=${key} />` : null}
  </figure>`;
}

/* The aligned plot's own height and margins: room above for its title; the
   init labels are HTML tiers beneath it, not SVG text. */

const ALIGNED_HEIGHT_PX = 140;
const ALIGNED_MARGIN = { top: 16, bottom: 4 };
// the tick and threshold labels hang off the plot's right edge, where the
// row usually has room, rather than over a column of points; when the plot
// fills the row they move inside it, above their lines
const CHART_LABEL_GAP_PX = 6;

export function alignedChartScales(series, domain = latencyDomain(series), height = ALIGNED_HEIGHT_PX) {
  const plotHeight = height - ALIGNED_MARGIN.top - ALIGNED_MARGIN.bottom;
  const { yMin, yMax, empty } = domain;
  return {
    height,
    top: ALIGNED_MARGIN.top,
    bottom: ALIGNED_MARGIN.top + plotHeight,
    empty,
    y: (seconds) =>
      ALIGNED_MARGIN.top +
      plotHeight -
      ((Math.min(Math.max(seconds, yMin), yMax) - yMin) / (yMax - yMin)) *
        plotHeight,
    pinned: (seconds) => seconds > yMax,
    yTicks: niceTicks(yMin, yMax),
  };
}

/* The init axis is the field's: every run shown owns a column as wide as its
   square, and a point sits at the column's centre — whether or not the runs
   around it have a time to plot. */

export function runColumns(count, runWidth, gap) {
  const centers = [];
  let width = 0;
  for (let index = 0; index < count; index += 1) {
    if (index) width += gap;
    centers.push(width + runWidth / 2);
    width += runWidth;
  }
  return {
    width,
    x: (index) => centers[index],
  };
}

/* The chart's text is set in the root size, so what fits is measured in it:
   a character of the monospace is 0.6em wide, a line 1em tall. */

function chartEm() {
  const px = parseFloat(getComputedStyle(document.documentElement).fontSize);
  return Number.isFinite(px) && px > 0 ? px : 10;
}

/* Where a line's label goes: off the right edge, or inside the plot above
   the line when the plot leaves no room beside it — ticks at the left, where
   an axis is read, the threshold at the right. The title hangs over the top
   of the plot, and over the room beside a plot narrower than it: a label
   that would meet it moves below its line. */

function lineLabel(y, inside, columns, scale, { em, end = false, titlePx = 0 }) {
  // a label above its line reaches 1.4em over it; the title hangs 0.3em under
  // its baseline, six px over the plot
  const underTitle =
    (inside || columns.width + CHART_LABEL_GAP_PX < titlePx) && y < scale.top + 1.5 * em;
  if (!inside) {
    return {
      x: columns.width + CHART_LABEL_GAP_PX,
      y: underTitle ? y + em : y,
      dy: "0.35em",
      "text-anchor": "start",
    };
  }
  return end
    ? { x: columns.width - 2, y: underTitle ? y + 1.2 * em : y - 0.4 * em, dy: "0", "text-anchor": "end" }
    : { x: 2, y: underTitle ? y + 1.2 * em : y - 0.4 * em, dy: "0", "text-anchor": "start" };
}

/* The box a label occupies, in the monospace's 0.6em characters and 1em
   lines: a label on its baseline reaches an em above it, one centred on its
   line half an em either side. */

function labelBox(label, text, em) {
  const width = text.length * 0.6 * em;
  const centred = label.dy !== "0";
  return {
    left: label["text-anchor"] === "end" ? label.x - width : label.x,
    right: label["text-anchor"] === "end" ? label.x : label.x + width,
    top: centred ? label.y - 0.5 * em : label.y - em,
    bottom: centred ? label.y + 0.5 * em : label.y + 0.3 * em,
  };
}

function boxesMeet(a, b) {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

/* Where parked runs say their time. A lone parked run whose words fit between
   the title and the plot's right edge says them in the title row, ending at its
   mark. When they don't fit, or more than one run is parked, words in that row
   would collide, so each parked run is named under the chart instead, by its
   init. The chart's accessible name names every one either way. */

export function pinnedLayout(runs, xOf, { em, titleRight, right, top }) {
  if (runs.length === 1) {
    const [run] = runs;
    const text = pinnedText(run.seconds);
    const least = titleRight + CHART_LABEL_GAP_PX + text.length * 0.6 * em;
    const end = xOf(run) + CHART_DELAYED_MARK_R;
    // the words end at their mark, so a mark under or just past the title
    // leaves them no room in that row
    if (least <= right && end >= least) {
      const x = Math.min(end, right);
      return { runs, labels: [{ run, text, attrs: { x, y: top - 6, "text-anchor": "end" } }], overflow: [] };
    }
  }
  return { runs, labels: [], overflow: runs };
}

function parkedNames(runs, local) {
  return runs
    .map(({ init, seconds }) => [
      initShort(init.init_time, local), variantHorizon(init.variant), `${pinnedTime(seconds)} so far`,
    ].filter(Boolean).join(", "))
    .join("; ");
}

export function pinnedKeyItems(runs, local) {
  return runs.length ? [{ mark: null, text: `above the chart: ${parkedNames(runs, local)}` }] : [];
}

// a parked ring sits just inside the plot's top edge, below the title row,
// whatever its radius
function parkedY(scale) {
  return scale.top + CHART_DELAYED_MARK_R + 1;
}

function pinnedAria(runs, local) {
  return runs.length ? `not yet complete and above the chart's range: ${parkedNames(runs, local)}` : null;
}

function AlignedPlot({ runs, plotted, scale, series, columns, inside, em, local, parked }) {
  const lineY = series.threshold == null ? null : scale.y(series.threshold);
  const shown = runs
    .map((init, index) => ({ init, index, run: plotted.get(init) }))
    .filter((entry) => entry.run);
  const span =
    runs.length > 1
      ? `${initShort(runs[0].init_time, local)} to ${initShort(runs.at(-1).init_time, local)}`
      : initShort(runs[0].init_time, local);
  const title = "time after init";
  const titlePx = title.length * 0.6 * em;
  const thresholdText = lineY == null ? null : `delayed past ${formatLatency(series.threshold)}`;
  // a parked ring at the right end of the line would sit on its label, so
  // the label moves to the line's left end
  const columnOf = new Map(runs.map((init, index) => [init, index]));
  const rings = parked.runs.map((run) => {
    const cx = columns.x(columnOf.get(run.init));
    const r = markRadius(run) + 1;
    return { left: cx - r, right: cx + r, top: parkedY(scale) - r, bottom: parkedY(scale) + r };
  });
  const endLabel =
    lineY == null ? null : lineLabel(lineY, inside, columns, scale, { em, end: true, titlePx });
  const thresholdLabel =
    endLabel && rings.some((ring) => boxesMeet(ring, labelBox(endLabel, thresholdText, em)))
      ? lineLabel(lineY, inside, columns, scale, { em, end: false, titlePx })
      : endLabel;
  // a tick label gives way to the threshold label where the two would meet,
  // to the threshold line itself, to the title, and to a point it would
  // cover inside the plot
  const tickLabel = (y, text) => {
    if (y < scale.top + 1.5 * em && (inside || columns.width + CHART_LABEL_GAP_PX < titlePx)) {
      return null;
    }
    const label = lineLabel(y, inside, columns, scale, { em, titlePx });
    const box = labelBox(label, text, em);
    if (thresholdLabel && boxesMeet(box, labelBox(thresholdLabel, thresholdText, em))) return null;
    // nor may it be written across the line itself
    if (lineY != null && lineY > box.top && lineY < box.bottom) return null;
    const covered =
      inside &&
      shown.some(({ index, run }) => {
        const cx = columns.x(index);
        const cy = scale.y(run.seconds);
        const r = markRadius(run);
        return (
          cx - r < box.right + 0.3 * em &&
          cx + r > box.left &&
          cy + r > box.top &&
          cy - r < box.bottom
        );
      });
    return covered ? null : label;
  };
  return html`<${Band} clumped>
      <svg
        width=${columns.width}
        height=${scale.height}
        role="img"
        aria-label=${[
          `Completion time after init for ${shown.filter(({ run }) => !run.elapsed).length} of the ${runs.length} runs shown`,
          shown.some(({ run }) => run.elapsed)
            ? `time so far for ${shown.filter(({ run }) => run.elapsed).length} not yet complete`
            : null,
          shown.some(({ run }) => run.timing === "delayed")
            ? `${shown.filter(({ run }) => run.timing === "delayed").length} judged delayed`
            : null,
          pinnedAria(parked.runs, local),
          span,
          series.threshold == null
            ? null
            : `against the current delayed threshold of ${formatLatency(series.threshold)}`,
        ]
          .filter(Boolean)
          .join("; ")}
      >
        <text x="0" y=${scale.top - 6}>${title}</text>
        ${scale.empty
          ? html`<text x="0" y=${(scale.top + scale.bottom) / 2} dy="0.35em">no completion time recorded</text>`
          : scale.yTicks.map((tick) => {
              const label = tickLabel(scale.y(tick), tickText(tick));
              return html`<g key=${`y/${tick}`} data-axis="y">
                <line x1="0" x2=${columns.width} y1=${scale.y(tick)} y2=${scale.y(tick)} />
                ${label ? html`<text ...${label}>${tickText(tick)}</text>` : null}
              </g>`;
            })}
        <line data-axis="x" x1="0" x2=${columns.width} y1=${scale.bottom} y2=${scale.bottom} />
        ${lineY == null
          ? null
          : html`<g data-threshold="run">
              <line x1="0" x2=${columns.width} y1=${lineY} y2=${lineY} />
              <text ...${thresholdLabel}>${thresholdText}</text>
            </g>`}
        ${series.timingMarks?.map((mark) => html`<${TimingMarks} key=${columnKey(mark.init)}
          mark=${mark} x=${columns.x(columnOf.get(mark.init))}
          scale=${scale} label=${labelledRun("run", mark.init.init_time, local, mark.init.variant)} />`)}
        ${shown.map(({ init, index, run }) => {
          return html`<circle
            key=${columnKey(init)}
            data-init-time=${init.init_time}
            data-variant=${init.variant?.id}
            data-status=${run.status}
            data-timing=${run.timing}
            data-elapsed=${run.elapsed ? "" : null}
            data-pinned=${run.elapsed && scale.pinned(run.seconds) ? "" : null}
            cx=${columns.x(index)}
            cy=${run.elapsed && scale.pinned(run.seconds) ? parkedY(scale) : scale.y(run.seconds)}
            r=${markRadius(run)}
          ><title>${runTitle(run, local)}</title></circle>`;
        })}
        ${parked.labels.map(
          ({ run, text, attrs }) =>
            html`<text key=${`pinned/${columnKey(run.init)}`} data-pinned="" ...${attrs}>${text}</text>`,
        )}
      </svg>
    <//>`;
}

function AlignedRunChart({ product, now, local, runCount, fieldWidth, sharedAxis }) {
  // the figure follows the field: nothing until the row is measured, and
  // nothing for a product with no runs
  if (runCount == null || !product.recent_inits.length) return null;
  const axis = sharedAxis?.columns ?? displayedRuns(product, runCount);
  if (!axis.length) return null;
  const runs = axisRuns(product, axis, sharedAxis);
  const series = runChartSeries(product, now, runs);
  const scale = alignedChartScales(series);
  const plotted = new Map(series.runs.map((run) => [run.init, run]));
  const runWidth = sharedAxis?.column ?? initColumnPx(product, selectedTimeZone(local));
  const gutter = sharedAxis?.gutter ?? gutterPx(bandsOf(product));
  const columns = runColumns(axis.length, runWidth, RUN_GAP_PX);
  // the labels hang off the right edge while the field's column has room
  // for the widest of them beside the plot; the gutter and its gap are the
  // field's own
  const em = chartEm();
  const widestLabel = Math.max(
    ...scale.yTicks.map((tick) => tickText(tick).length),
    series.threshold == null ? 0 : `delayed past ${formatLatency(series.threshold)}`.length,
  );
  const inside =
    columns.width + CHART_LABEL_GAP_PX + widestLabel * 0.6 * em >
    fieldWidth - gutter - RUN_GAP_PX;
  const columnOf = new Map(runs.map((init, index) => [init, index]));
  const parked = pinnedLayout(
    series.runs.filter((run) => run.elapsed && scale.pinned(run.seconds)),
    (run) => columns.x(columnOf.get(run.init)),
    { em, titleRight: "time after init".length * 0.6 * em, right: columns.width, top: scale.top },
  );
  // the key starts where the plot does: past the gutter and the band's gap
  return html`<figure
    class="pipeline-runs"
    data-aligned=""
    style=${`--run-width:${runWidth}px;--clumped-run-gap:${RUN_GAP_PX}px;--band-gutter:${gutter}px;--label-h:${LABEL_PX}px;--plot-left:calc(${gutter}px + 0.6rem)`}
  >
    <${AlignedPlot}
      runs=${runs}
      plotted=${plotted}
      scale=${scale}
      series=${series}
      columns=${columns}
      inside=${inside}
      em=${em}
      local=${local}
      parked=${parked}
    />
    <${InitTiers} columns=${axis} local=${local} />
    <${RunKey} items=${[
      ...runChartKey(product, series.runs),
      ...timingMarksKey(series.timingMarks ?? []),
      ...pinnedKeyItems(parked.overflow, local),
    ]} />
  </figure>`;
}

function LeadLanes({ product, now, local, runCount, fieldWidth, sharedAxis }) {
  const [selected, setSelected] = useState(null);
  if (runCount == null || !product.recent_inits.length) return null;
  const axis = sharedAxis?.columns ?? displayedRuns(product, runCount);
  if (!axis.length) return null;
  const runs = axisRuns(product, axis, sharedAxis);
  const columnOf = new Map(runs.map((init, index) => [init, index]));
  const laneRuns = runs.filter((init) => !init.unreported && init.status !== "not_scheduled");
  const lanes = leadLaneSeries(product, now, laneRuns);
  const gutter = sharedAxis?.gutter ?? gutterPx(bandsOf(product));
  const runWidth = sharedAxis?.column ?? initColumnPx(product, selectedTimeZone(local));
  const columns = runColumns(axis.length, runWidth, RUN_GAP_PX);
  const em = chartEm();
  const height = Math.max(44, CHART_HEIGHT_PX / 2);
  const scale = alignedChartScales({ runs: [] }, lanes.domain, height);
  const widestLabel = Math.max(
    ...scale.yTicks.map((tick) => tickText(tick).length),
    ...lanes.map((lane) => lane.threshold == null ? 0 : `delayed past ${formatLatency(lane.threshold)}`.length),
  );
  const inside = columns.width + CHART_LABEL_GAP_PX + widestLabel * 0.6 * em >
    fieldWidth - gutter - RUN_GAP_PX;
  const clipWidth = Math.max(columns.width, fieldWidth - gutter - RUN_GAP_PX);
  const allPoints = lanes.flatMap((lane) => lane.runs);
  const parked = lanes.map((lane) => ({ lane, layout: pinnedLayout(
    lane.runs.filter((run) => run.elapsed && scale.pinned(run.seconds)),
    (run) => columns.x(columnOf.get(run.init)),
    { em, titleRight: columns.width, right: columns.width, top: scale.top },
  ) }));
  const parkedItems = parked.flatMap(({ lane, layout }) => layout.overflow.length
    ? [{ mark: null, text: `above ${lane.label} lane: ${parkedNames(layout.overflow, local)}` }]
    : []);
  const key = runChartKey(product, allPoints.filter((run) => run.status !== "failed"));
  if (lanes.some((lane) => lane.slots.some((slot) => slot.state === "missing" || slot.state === "unobserved"))) {
    key.push({ mark: "missing", text: "no measurement" });
  }
  key.push(...timingMarksKey(lanes.flatMap((lane) => lane.slots)));
  if (allPoints.some((run) => run.status === "failed")) {
    key.push({ mark: "failed", text: "failed" });
  }
  const span = runs.length > 1
    ? `${initShort(runs[0].init_time, local)} to ${initShort(runs.at(-1).init_time, local)}`
    : initShort(runs[0].init_time, local);
  return html`<figure class="pipeline-runs pipeline-lead-lanes" data-aligned=""
    style=${`--run-width:${runWidth}px;--clumped-run-gap:${RUN_GAP_PX}px;--band-gutter:${gutter}px;--label-h:${LABEL_PX}px;--plot-left:calc(${gutter}px + 0.6rem);--lane-height:${height}px`}
  >
    <p class="pipeline-lane-scale">time after init, same scale for every lane</p>
    <div class="pipeline-lanes-grid">
      <div class="pipeline-lane-labels">${lanes.map((lane, index) => html`<span key=${lane.name}
        title=${index === lanes.length - 1 ? "whole run verdict" : `${lane.label} lead group verdict`}
      >${lane.label}</span>`)}</div>
      <svg width=${columns.width} height=${height * lanes.length} role="img"
        aria-label=${[
          `Completion time after init by lead group and whole run; ${span}; ${lanes.length} lanes on a shared seconds scale`,
          ...parked.map(({ lane, layout }) => layout.runs.length
            ? `${lane.label}: ${pinnedAria(layout.runs, local)}` : null).filter(Boolean),
        ].join("; ")}
      >
        <defs>${lanes.map((lane) => html`<clipPath key=${lane.name}
          id=${`pipeline-lane-clip-${product.id}-${lane.name}`}>
          <rect x="0" y="0" width=${clipWidth} height=${height} />
        </clipPath>`)}</defs>
        ${lanes.map((lane, laneIndex) => {
          const offset = laneIndex * height;
          const lineY = lane.threshold == null ? null : scale.y(lane.threshold);
          const thresholdText = lineY == null ? null : `delayed past ${formatLatency(lane.threshold)}`;
          const label = lineY == null ? null : {
            x: inside ? columns.width - 2 : columns.width + CHART_LABEL_GAP_PX,
            y: Math.max(12, lineY - 6),
            "text-anchor": inside ? "end" : "start",
          };
          const parkedLabels = parked[laneIndex].layout.labels;
          const tickLabel = (tick) => {
            const y = scale.y(tick);
            const text = tickText(tick);
            const attrs = lineLabel(y, inside, columns, scale, { em });
            const box = labelBox(attrs, text, em);
            if (lineY != null && lineY > box.top && lineY < box.bottom) return null;
            if (label && boxesMeet(box, labelBox(label, thresholdText, em))) return null;
            if (inside && lane.runs.some((run) => {
              const cx = columns.x(columnOf.get(run.init));
              const cy = run.elapsed && scale.pinned(run.seconds) ? parkedY(scale) : scale.y(run.seconds);
              const r = markRadius(run);
              return boxesMeet(box, { left: cx - r, right: cx + r, top: cy - r, bottom: cy + r });
            })) return null;
            return attrs;
          };
          // Two ticks can land within one label height of each other near a
          // lane's top, where labels clamp to the same y; keep the lower one.
          const tickAttrs = new Map();
          const keptTickBoxes = [];
          for (const tick of scale.yTicks) {
            if (!(scale.y(tick) < scale.bottom - 8)) continue;
            const attrs = tickLabel(tick);
            if (!attrs) continue;
            const box = labelBox(attrs, tickText(tick), em);
            if (keptTickBoxes.some((kept) => boxesMeet(box, kept))) continue;
            keptTickBoxes.push(box);
            tickAttrs.set(tick, attrs);
          }
          const counts = {
            onTime: lane.runs.filter((run) => run.timing === "on_time").length,
            delayed: lane.runs.filter((run) => run.timing === "delayed").length,
            unjudged: lane.runs.filter((run) => run.timing == null).length,
            missing: lane.slots.filter((slot) => slot.state !== "point").length,
          };
          return html`<g key=${lane.name} data-lane=${lane.name} role="group"
            aria-label=${`${lane.label}: ${counts.onTime} on time, ${counts.delayed} delayed, ${counts.unjudged} not judged, ${counts.missing} missing`}
            transform=${`translate(0 ${offset})`}
          >
            ${scale.empty && laneIndex === 0
              ? html`<text x="0" y=${(scale.top + scale.bottom) / 2}>no completion time recorded</text>`
              : null}
            ${scale.empty ? null : scale.yTicks.filter((tick) => scale.y(tick) < scale.bottom - 8).map((tick) => {
              const attrs = tickAttrs.get(tick);
              return html`<g key=${tick} data-axis="y">
                <line x1="0" x2=${columns.width} y1=${scale.y(tick)} y2=${scale.y(tick)} />
                ${attrs ? html`<text ...${attrs}>${tickText(tick)}</text>` : null}
              </g>`;
            })}
            <line data-axis="x" x1="0" x2=${columns.width} y1=${scale.bottom} y2=${scale.bottom} />
            ${lineY == null ? null : html`<g data-threshold="run"
              clip-path=${`url(#pipeline-lane-clip-${product.id}-${lane.name})`}>
              <line x1="0" x2=${columns.width} y1=${lineY} y2=${lineY} />
              <text ...${label}>${thresholdText}</text>
            </g>`}
            ${lane.slots.map((slot) => {
              const x = columns.x(columnOf.get(slot.init));
              const detail = slot.state === "missing"
                ? `no measurement for ${lane.label} at ${initShort(slot.init.init_time, local)}${slot.init.variant ? ` · ${variantHorizon(slot.init.variant)}` : ""}`
                : slot.state === "unobserved"
                  ? cellTitle({ kind: "lead", label: lane.label }, slot.init, { state: "unobserved" }, local)
                  : `${lane.label} · ${runTitle(slot.run, local)}${slot.run.timing == null ? " · not judged" : ""}`;
              const title = [detail, ...timingMarkText(slot)].join(" · ");
              return html`<g key=${columnKey(slot.init)} data-slot-init=${slot.init.init_time}
                data-variant=${slot.init.variant?.id}
                tabindex="0" role="button" aria-label=${title}
                onClick=${() => setSelected(title)}
                onKeyDown=${(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    setSelected(title);
                  }
                }}>
                <${TimingMarks} mark=${slot} x=${x} scale=${scale} label=${`${lane.label} · ${initShort(slot.init.init_time, local)}`} />
                ${slot.state === "point" ? html`<circle data-init-time=${slot.init.init_time}
                  data-variant=${slot.init.variant?.id}
                  data-status=${slot.run.status} data-timing=${slot.run.timing}
                  data-elapsed=${slot.run.elapsed ? "" : null}
                  data-pinned=${slot.run.elapsed && scale.pinned(slot.run.seconds) ? "" : null}
                  cx=${x} cy=${slot.run.elapsed && scale.pinned(slot.run.seconds) ? parkedY(scale) : scale.y(slot.run.seconds)}
                  r=${markRadius(slot.run)}><title>${title}</title></circle>`
                  : html`<line data-slot-marker=${slot.state} x1=${x} x2=${x}
                    y1=${scale.bottom - 8} y2=${scale.bottom}><title>${title}</title></line>`}
              </g>`;
            })}
            ${parkedLabels.map(({ run, text, attrs }) => html`<text key=${columnKey(run.init)}
              data-pinned="" ...${attrs}>${text}</text>`)}
          </g>`;
        })}
      </svg>
    </div>
    <${InitTiers} columns=${axis} local=${local} />
    ${selected ? html`<p class="pipeline-lane-selection" role="status">${selected}</p>` : null}
    <${RunKey} items=${[...key, ...parkedItems]} />
    <ul class="sr-only">${lanes.map((lane) => html`<li key=${lane.name}>${lane.label}: ${lane.slots.map((slot) => {
      const when = [initShort(slot.init.init_time, local), variantHorizon(slot.init.variant)].filter(Boolean).join(", ");
      const detail = slot.run ? `${when}, ${slot.run.noTime ? "no completion time recorded" : `${slot.run.elapsed ? "elapsed " : ""}${formatLatency(slot.run.seconds)}`}, ${slot.run.status}, ${slot.run.timing?.replaceAll("_", " ") ?? "not judged"}`
        : `${when}, ${slot.state === "unobserved" ? "unobserved" : "no measurement"}`;
      return [detail, ...timingMarkText(slot)].join(", ");
    }).join("; ")}</li>`)}</ul>
  </figure>`;
}

/* The details tables. Open details re-render once a second so their durations
   tick; the keyed diff keeps every node, so a table's own scroll box — and the
   reader's place in it — survives the tick. Every wide table on the site scrolls
   inside its own .table-container. */

function Details({
  product,
  now,
  local,
  sources,
  runCount,
  dimension,
  fieldWidth,
  sharedAxis,
}) {
  const details = detailRows(product, now, local, sources);
  // Keep a multi-variant family's chart on its shared init axis when
  // switching views, so it plots the run each column shows.
  const chart = dimension
    ? sharedAxis?.showVariants
      ? html`<${AlignedRunChart} key="chart" product=${product} now=${now} local=${local}
          runCount=${runCount} fieldWidth=${fieldWidth} sharedAxis=${sharedAxis} />`
      : html`<${RunChart} key="chart" product=${product} now=${now} local=${local} />`
    : html`<${LeadLanes}
        key="chart"
        product=${product}
        now=${now}
        local=${local}
        runCount=${runCount}
        fieldWidth=${fieldWidth}
        sharedAxis=${sharedAxis}
      />`;
  // A row paired with a source measures each horizon against that source's own
  // arrival for the same horizon, so the lag reads beside the time it is a lag
  // on. Every other row has no source and no column.
  const afterSource = details.lagged;
  const runSpan = afterSource ? "4" : "3";
  // keyed siblings, no wrapper: a facet table that arrives or leaves with a
  // later run must not change what node the lead table scrolls in
  const leadTable = html`<div key="lead" class="table-container">
    <table>
      <thead>
        <tr>
          <th rowspan="2">horizon</th>
          <th colspan=${runSpan}>${details.lastHeader}</th>
          <th colspan=${runSpan}>${details.runHeader}</th>
          <th colspan="4">${details.statsHeader}</th>
        </tr>
        <tr>
          <th>status</th>
          <th>time</th>
          <th>after init</th>
          ${afterSource && html`<th>behind source</th>`}
          <th>status</th>
          <th>time</th>
          <th>after init</th>
          ${afterSource && html`<th>behind source</th>`}
          <th>p50</th>
          <th>p95</th>
          <th>p99</th>
          <th>delayed past</th>
        </tr>
      </thead>
      <tbody>
        ${details.rows.map(
          (row) => html`<tr key=${row.name}>
            <td>${row.label}</td>
            <${StatusCell} detail=${row.last} />
            <td>${row.last.time}</td>
            <td>${row.last.duration}</td>
            ${afterSource && html`<td>${row.last.lag}</td>`}
            <${StatusCell} detail=${row.run} />
            <td>${row.run.time}${row.run.timingReference && html`<small>${row.run.timingReference}</small>`}</td>
            <td>${row.run.duration}</td>
            ${afterSource && html`<td>${row.run.lag}</td>`}
            <td>${row.p50}</td>
            <td>${row.p95}</td>
            <td>${row.p99}</td>
            <td>${row.threshold}</td>
          </tr>`,
        )}
      </tbody>
    </table>
  </div>`;
  // a lag over the source's selected families says what it was measured against
  const note = afterSource && details.lagNote && html`<p key="lag-note">${details.lagNote}</p>`;
  const facets = facetRows(product);
  if (facets.length === 0) return html`${chart}${note}${leadTable}`;

  return html`${chart}${note}${leadTable}
    <div key="facets" class="table-container">
      <table class="pipeline-facets">
        <thead>
          <tr>
            <th colspan="5">arrival facets</th>
          </tr>
          <tr>
            <th>dimension</th>
            <th>group</th>
            <th>status</th>
            <th>arrivals</th>
            <th>complete</th>
          </tr>
        </thead>
        <tbody>
          ${facets.map(
            (facet) => html`<tr key=${`${facet.dimension}/${facet.name}`}>
              <td>${facet.dimension}</td>
              <td>${facet.label}</td>
              <${StatusCell} detail=${facet} />
              <td>${facet.count}</td>
              <td>
                <progress
                  max="1"
                  value=${String(facet.completion)}
                  aria-label=${`${Math.round(facet.completion * 100)}% complete`}
                ></progress>
                <span class="pipeline-facet-pct"><span class="pipeline-facet-num">${String(Math.round(facet.completion * 100))}</span>%</span>
              </td>
            </tr>`,
          )}
        </tbody>
      </table>
    </div>`;
}

function InitSchedule({ product }) {
  return html`<div>${`${product.cadence_hours ?? "—"}h init cadence`}</div>
    <div>${`${product.init_hours?.join("/") || "—"}z`}</div>`;
}

function DatasetDetails({ member, groupProducts, ...props }) {
  const product = useMemo(() => withCycleCoverage(member), [member]);
  return html`<section aria-label=${product.id}>
    <header>
      <h4>${product.id}</h4>
      <div class="pipeline-source-meta"><${InitSchedule} product=${product} /></div>
    </header>
    <${Details} ...${props} product=${product} sources=${lagSources(product, groupProducts)} />
  </section>`;
}

/* A row's summary column: the init it is waiting on, its state, and the ETA.
   These are the nodes the countdown owns, so they read `now`. */

function Eta({ product, now, local }) {
  const target = etaTarget(product);
  if (!target) {
    return html`<strong data-slot="eta-init">—</strong>
      <span data-slot="eta-state" hidden></span>
      <span data-slot="eta-line" hidden></span>`;
  }
  let state;
  let timing = null;
  if (target.running) {
    const observed = (target.init?.completion_pct ?? 0) > 0;
    state = observed ? "processing" : "pending";
    if (target.init?.timing) {
      state += ` · ${target.init.timing.replace("_", " ")}`;
      timing = target.init.timing;
    } else {
      const note = timingBaselineNote(target.init.variantTiming ?? product);
      if (note) state += ` · ${note}`;
    }
  } else {
    const seconds = Math.floor((Date.parse(target.initTime) - now) / 1000);
    state = seconds <= 0 ? "processing" : `init in ${formatDuration(seconds)}`;
  }
  const horizon = horizonLabel(target.init?.variant ?? product.nextExpectedRun?.variant);
  return html`<strong data-slot="eta-init">${[initShort(target.initTime, local), horizon].filter(Boolean).join(" · ")}</strong>
    <span data-slot="eta-state" data-timing=${timing}>${state}</span>
    <span data-slot="eta-line" hidden=${!target.target}>${target.target ? etaLineText(target.target, now, local) : ""}</span>`;
}

/* One product. The field is memoised on what it draws from — the product, the
   time mode, the measured width, and the view — so the countdown's `now` never
   touches it; only the ETA and any open details re-render each second. */

function Row({
  product,
  advisory,
  local,
  now,
  width,
  sharedAxis,
  sharedExtents,
  groupProducts,
  viewIndex,
  expanded,
  onCycle,
  onToggle,
}) {
  // the lead grid is the view a row opens on; the facet grids are a click away
  const views = viewsOf(product);
  const index = wrapIndex(viewIndex, views.length);
  const view = views[index];
  // the row's own fit is used for facet fields and lead fields without a shared axis
  const runCount =
    width == null
      ? null
      : view.dimension
        ? runsThatFitFacetRows(product, width, view.dimension)
        : runsThatFit(product, width, local);
  const field = useMemo(() => {
    if (runCount == null) return null;
    return view.dimension
      ? html`<${FacetRowsField}
          product=${product}
          local=${local}
          runCount=${runCount}
          dimension=${view.dimension}
          sharedAxis=${sharedAxis}
          fieldWidth=${width}
        />`
      : html`<${LeadField}
          product=${product}
          local=${local}
          runCount=${runCount}
          sharedAxis=${sharedAxis}
          sharedExtents=${sharedExtents}
        />`;
  }, [product, local, runCount, index, sharedAxis, sharedExtents, width]);

  // the cycle is only reachable, and only worth announcing, when a product has
  // more than the one view
  const cycles = views.length > 1;
  const next = views[(index + 1) % views.length];
  const datasets = isDynamicalRow(product) ? product.members : undefined;
  const hasDetails = Boolean(datasets || product.lead_group_stats?.length || facetRows(product).length);
  const open = hasDetails && expanded;
  const detailProps = { now, local, runCount, dimension: view.dimension, fieldWidth: width, sharedAxis };

  return html`<section
    class="pipeline-row"
    id=${`pipeline-product-${product.id}`}
    data-product-id=${product.id}
    data-view=${String(index)}
  >
    <div>
      ${product.memberIds?.slice(1).map(
        (id) => html`<span key=${id} id=${`pipeline-product-${id}`}></span>`,
      )}
      <strong>${product.rowTitle ?? displayRowLabel(product.row_label)}</strong>
      <div class="pipeline-source-meta">
        ${product.additional_mirror === true && html`<div>Additional mirror</div>`}
        ${datasets ? datasets.map((member) => html`<div key=${member.id}>${member.id}</div>`)
          : html`<div>${product.memberSources?.join(", ") || displaySource(product.source)}</div>`}
        <${InitSchedule} product=${product} />
        <div
          class="pipeline-row-advisory"
          data-slot="row-advisory"
          hidden=${!advisory}
        >${advisory ? `⚠ ${advisory.agency.toUpperCase()} advisory` : ""}</div>
      </div>
    </div>
    <div class="pipeline-row-body">
      <div
        class="pipeline-viz"
        data-slot="field"
        role=${cycles ? "group" : null}
        tabindex=${cycles ? "0" : null}
        aria-label=${cycles
          ? `${view.rows} by ${view.dimension ? "lead group" : "init"}; activate for ${next.rows}`
          : null}
        onClick=${(event) => {
          // the details button and any link keep their own behaviour
          if (event.target.closest("button, a, summary")) return;
          onCycle();
        }}
        onKeyDown=${(event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          onCycle();
        }}
      >${field}</div>
    </div>
    <div class="pipeline-stats">
      <${Eta} product=${product} now=${now} local=${local} />
      <button
        type="button"
        class="pipeline-details-button"
        data-slot="details-button"
        aria-expanded=${String(open)}
        hidden=${!hasDetails}
        onClick=${onToggle}
      >${open ? "less" : "more details"}</button>
    </div>
    <div class="pipeline-row-details" data-slot="details" hidden=${!open}>
      ${open && (datasets
        ? datasets.map((member) => html`<${DatasetDetails} key=${member.id}
            ...${detailProps} member=${member} groupProducts=${groupProducts} />`)
        : html`<${Details} ...${detailProps} product=${product} sources=${lagSources(product, groupProducts)} />`)}
    </div>
  </section>`;
}

export function Advisories({ advisories }) {
  if (advisories.length === 0) return null;
  return html`<div class="pipeline-advisories">
    <strong>${`${advisories.length} active upstream dissemination advisor${advisories.length === 1 ? "y" : "ies"}`}</strong>
    ${advisories.map((advisory) => {
      const description = `${advisory.agency.toUpperCase()} — ${advisory.title}`;
      return html`<p key=${advisory.incident_id ?? `${advisory.agency}\n${advisory.title}`}>
        ${advisory.url
          ? html`<a href=${advisory.url}>${description}</a>`
          : description}
      </p>`;
    })}
  </div>`;
}

export function TocTree({ agencies }) {
  return agencies.map(
    ({ agency, groups }) => html`<li key=${agency} class="toc-h2">
      <strong>${agency}</strong>
      <ul>${groups.map(
        (group) => html`<li key=${group.id} class="toc-h3">
          <a href=${`#pipeline-group-${group.id}`}>${tocModelLabel(group.label, agency)}</a>
        </li>`,
      )}</ul>
    </li>`,
  );
}

/* The groups and their rows, keyed by id so a poll that reorders or adds a
   product moves nodes rather than rebuilding them. */

function Group({ group, aliases, advisories, state, actions }) {
  const section = useRef(null);
  const [widths, setWidths] = useState(() => new Map());
  const { products } = group;
  useLayoutEffect(() => {
    // The row bodies have a grid track independent of their fields. Measure
    // them together so one resize produces a fit for the whole scope.
    const bodies = Array.from(section.current.querySelectorAll(":scope > .pipeline-row > .pipeline-row-body"));
    const measure = () => {
      const measured = new Map(bodies.map((body) => [
        body.parentElement.dataset.productId, body.getBoundingClientRect().width,
      ]));
      setWidths((previous) =>
        previous.size === measured.size && [...measured].every(([id, width]) => previous.get(id) === width)
          ? previous
          : measured,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const body of bodies) observer.observe(body);
    return () => observer.disconnect();
  }, [products]);

  const axes = useMemo(() => sharedInitAxes(products, widths, state.local), [products, widths, state.local]);
  const extents = useMemo(() => sharedLeadExtents(products), [products]);
  return html`<section class="pipeline-group" ref=${section}>
    ${aliases.map(
      (alias) => html`<span key=${alias} id=${`pipeline-group-${alias}`}></span>`,
    )}
    <h3 key="heading" id=${`pipeline-group-${group.id}`}>${group.label}</h3>
    ${group.variantCaption && html`<p key="variants">${group.variantCaption}</p>`}
    ${products.map(
      (product) => html`<${Row}
        key=${product.id}
        product=${product}
        advisory=${advisories.findLast((advisory) =>
          productIds(product).some((id) => advisory.product_ids?.includes(id)),
        )}
        local=${state.local}
        now=${state.now}
        width=${widths.get(product.id)}
        sharedAxis=${axes.get(product.id)}
        sharedExtents=${extents.get(product.id)}
        groupProducts=${products}
        viewIndex=${state.views[product.id] ?? 0}
        expanded=${state.expanded[product.id] ?? false}
        onCycle=${() => actions.cycleView(product)}
        onToggle=${() => actions.toggleDetails(product.id)}
      />`,
    )}
  </section>`;
}

function Groups({ state, actions, agencies }) {
  const { dashboard } = state;
  const anchorId = dashboard ? state.anchorId : "";
  useEffect(() => {
    if (!anchorId) return;
    // Direct links can arrive before the corresponding row has been rendered.
    const anchor = document.getElementById(anchorId);
    const target = anchor?.closest(".pipeline-row") ?? anchor?.closest(".pipeline-group")?.querySelector("h3");
    target?.scrollIntoView();
  }, [anchorId]);

  // the toc script caches the group headings and their links, so it is told
  // when they first exist and whenever the set of groups changes — nothing
  // below a group is its business
  const signature = dashboard
    ? JSON.stringify(agencies.map(({ agency, groups }) => [
        agency,
        groups.map((group) => group.id),
      ]))
    : null;
  useEffect(() => {
    if (signature !== null) document.dispatchEvent(new Event("md-toc:refresh"));
  }, [signature]);

  if (!dashboard) {
    return html`<p data-slot="loading">Loading pipeline status…</p>`;
  }
  const advisories = dashboard.advisories ?? [];
  const aliases = groupAliases(dashboard.groups);
  return agencies.flatMap(({ groups }) => groups).map(
    (group) => html`<${Group} key=${group.id}
      group=${group}
      aliases=${aliases.get(group.id)}
      advisories=${advisories}
      state=${state}
      actions=${actions}
    />`,
  );
}

/* The page's one state object. The poll writes the dashboard and any error,
   the countdown writes only `now`, and user actions write the view and
   expanded maps. Every change repaints from the whole state; Preact's keyed
   diff decides what the DOM needs. */

export function createStore(initial, paint) {
  let state = initial;
  let queued = false;
  return {
    get: () => state,
    update(patch) {
      state = {
        ...state,
        ...(typeof patch === "function" ? patch(state) : patch),
      };
      if (queued) return;
      queued = true;
      // one paint per task, however many updates it made
      queueMicrotask(() => {
        queued = false;
        paint(state);
      });
    },
  };
}

function start(app) {
  const base = app.dataset.assetsBase.replace(/\/$/, "");
  const dashboardUrl = `${base}/forecast.json`;
  const ribbon = app.querySelector('[data-slot="ribbon"]');
  const timeControl = app.querySelector('[data-slot="time-control"]');
  const mirrorControl = app.querySelector('[data-slot="mirror-control"]');
  const mirrorToggle = mirrorControl.querySelector("input");
  const tocRail = app.querySelector('[data-slot="pipeline-toc-rail"]');
  const timeToggle = app.querySelector("#status-time-toggle");
  const statusUrl = app.querySelector(".status-health").dataset.statusUrl;
  const slots = {
    generatedAt: app.querySelector('[data-slot="generated-at"]'),
    banners: app.querySelector('[data-slot="banners"]'),
    advisories: app.querySelector('[data-slot="advisories"]'),
    groups: app.querySelector('[data-slot="groups"]'),
    tocTree: app.querySelector('[data-slot="pipeline-toc-tree"]'),
  };

  // what the last paint drew, for the writes that should not repeat
  let painted = {};
  function paint(state) {
    const { dashboard } = state;
    const agencies = agencyGroups(dashboard?.groups ?? []);
    document.body.classList.toggle("pipeline-time-local", state.local);
    timeToggle.value = state.local ? "local" : "utc";
    timeControl.hidden = !dashboard;
    mirrorControl.hidden = !state.hasAdditionalMirrors;
    mirrorToggle.checked = state.showMirrors;
    tocRail.hidden = !dashboard;
    ribbon.hidden =
      !dashboard ||
      state.now - Date.parse(dashboard.generated_at) <= STALE_AFTER_MS;
    render(
      dashboard ? html`<${TimeNode} timestamp=${dashboard.generated_at} />` : "—",
      slots.generatedAt,
    );
    render(
      state.error
        ? html`<div class="pipeline-banner pipeline-banner--error">
            ${state.error}
          </div>`
        : null,
      slots.banners,
    );
    render(
      html`<${Advisories} advisories=${dashboard?.advisories ?? []} />`,
      slots.advisories,
    );
    render(html`<${TocTree} agencies=${agencies} />`, slots.tocTree);
    render(
      html`<${Groups} state=${state} actions=${actions} agencies=${agencies} />`,
      slots.groups,
    );
    // the health strip is a polite live region outside any root; it is written
    // only when what it says can have changed, not on every countdown tick
    if (dashboard && dashboard !== painted.dashboard) {
      renderHealth(app, "agency-health", agencyHealth(dashboard.advisories));
    }
    if (state.systemHealth && state.systemHealth !== painted.systemHealth) {
      renderHealth(app, "system-health", state.systemHealth);
    }
    painted = state;
  }

  const store = createStore(
    {
      dashboard: null,
      anchorId: pipelineAnchorId(location.hash),
      hasAdditionalMirrors: false,
      showMirrors: localStorage.getItem(MIRROR_MODE_KEY) === "true",
      error: null,
      systemHealth: null,
      local: false,
      now: Date.now(),
      views: {},
      expanded: {},
    },
    paint,
  );
  let payload = null;

  /* Clicking a product's field cycles its rows: lead time, then one grid per
     facet dimension. The view index lives in the state, keyed by product. */

  const actions = {
    cycleView(product) {
      const count = viewsOf(product).length;
      if (count < 2) return;
      // stored wrapped, as the old row attribute was, so the index never
      // outruns the views and a later change in their number reads the same
      store.update((state) => ({
        views: {
          ...state.views,
          [product.id]: wrapIndex((state.views[product.id] ?? 0) + 1, count),
        },
        now: Date.now(),
      }));
    },
    toggleDetails(productId) {
      store.update((state) => ({
        expanded: { ...state.expanded, [productId]: !state.expanded[productId] },
      }));
    },
  };

  async function fetchJson(url, cache = "default") {
    const response = await fetch(url, {
      cache,
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  }

  // the DOM shows the index wrapped to the views a product offers; store the
  // wrapped value, or a view that went away and came back would jump the row
  // from the lead grid it had settled on straight to the returned view
  function wrappedViews(views, dashboard) {
    const wrapped = {};
    for (const product of productsOf(dashboard)) {
      if (!(product.id in views)) continue;
      wrapped[product.id] = wrapIndex(
        views[product.id],
        viewsOf(product).length,
      );
    }
    return wrapped;
  }

  function updateDashboard(showMirrors, patch = {}) {
    const groups = payload.groups.flatMap((group) => {
      const products = showMirrors
        ? group.products
        : group.products.filter((product) => product.additional_mirror !== true);
      return products.length ? [{
        ...group,
        variantCaption: variantCaption(products),
        products: mergeVariantRows(products),
      }] : [];
    });
    const dashboard = { ...payload, groups };
    store.update((state) => ({
      ...patch,
      showMirrors,
      dashboard,
      views: wrappedViews(state.views, dashboard),
    }));
  }

  mirrorToggle.addEventListener("change", () => {
    localStorage.setItem(MIRROR_MODE_KEY, String(mirrorToggle.checked));
    updateDashboard(mirrorToggle.checked);
  });

  window.addEventListener("hashchange", () => {
    const anchorId = pipelineAnchorId(location.hash);
    if (payload && !store.get().showMirrors && linksToAdditionalMirror(payload, anchorId)) {
      updateDashboard(true, { anchorId });
    } else {
      store.update({ anchorId });
    }
  });

  async function tick() {
    try {
      payload = validateDashboard(
        await fetchJson(dashboardUrl, "no-cache"),
      );
      const state = store.get();
      const followMirrorLink = !state.dashboard && linksToAdditionalMirror(payload, state.anchorId);
      updateDashboard(state.showMirrors || followMirrorLink, {
        hasAdditionalMirrors: productsOf(payload).some((product) => product.additional_mirror === true),
        error: null,
        now: Date.now(),
      });
    } catch (error) {
      store.update((state) => ({
        error: state.dashboard
          ? `Couldn't refresh pipeline status (${error.message}). Showing last-known state.`
          : `Couldn't load pipeline status (${error.message}).`,
        now: Date.now(),
      }));
    }
  }

  async function loadSystemHealth() {
    let health;
    try {
      health = systemHealth(await fetchJson(statusUrl, "no-cache"));
    } catch {
      health = systemHealth(null);
    }
    store.update({ systemHealth: health });
  }

  function updateLiveCountdowns() {
    if (!store.get().dashboard) return;
    store.update({ now: Date.now() });
  }

  let pollTimer = null;
  let countdownTimer = null;
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      clearInterval(pollTimer);
      pollTimer = null;
      clearInterval(countdownTimer);
      countdownTimer = null;
    } else {
      tick();
      pollTimer ??= setInterval(tick, POLL_INTERVAL_MS);
      countdownTimer ??= setInterval(updateLiveCountdowns, 1000);
    }
  });

  store.update({
    local: setupTimeToggle(timeToggle, (local) =>
      store.update({ local, now: Date.now() }),
    ),
  });
  loadSystemHealth();
  tick();
  setInterval(loadSystemHealth, HEALTH_REFRESH_INTERVAL_MS);
  pollTimer = setInterval(tick, POLL_INTERVAL_MS);
  countdownTimer = setInterval(updateLiveCountdowns, 1000);
}

if (typeof document !== "undefined") {
  const app = document.querySelector("#pipeline-app");
  if (app) start(app);
}
