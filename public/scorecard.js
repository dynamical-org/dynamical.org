// DuckDB-WASM queries for the forecast timetable and station observations.

export const STATS_URL = "https://assets.dynamical.org/scorecard/statistics.parquet";
const ASOS_BASE = "https://data.source.coop/dynamical/asos-parquet";

const OBS_COLORS = { temperature_2m: "#591e71", precipitation_surface: "#253494" };
const VAR_LABELS = { temperature_2m: "Temperature", precipitation_surface: "Precipitation" };
const CHART_MARGINS = { marginLeft: 60, marginBottom: 30, marginRight: 20 };
const OBS_HEIGHT = 300;

// Whole state boundaries, not station counts: us-atlas@3 states-10m checked
// against the HRDPS rotated grid on 2026-09-21, without an edge tolerance.
const HRDPS_STATES = new Set([
  "CT", "DC", "DE", "IA", "ID", "IN", "MA", "MD", "ME", "MI", "MN", "MT",
  "ND", "NH", "NJ", "NY", "OH", "OR", "PA", "RI", "SD", "VA", "VT", "WA",
  "WI", "WV",
]);

// Native grid centers from the HRDPS STAC collection's cube:dimensions, with
// one cell of tolerance on each edge, as in the scorecard's station sampler.
// https://stac.dynamical.org/eccc-hrdps-forecast/collection.json
function hrdpsCoversStation(latitude, longitude) {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return true;
  const radians = Math.PI / 180;
  const lat = latitude * radians;
  // CF pole (36.08852°N, 65.305142°E), with true north at rotated longitude 0.
  const pole = 36.08852 * radians;
  const delta = (longitude - 245.305142) * radians;
  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);
  const cosDelta = Math.cos(delta);
  const x = Math.atan2(cosLat * Math.sin(delta),
    sinLat * Math.cos(pole) + cosLat * Math.sin(pole) * cosDelta) / radians;
  const y = Math.asin(sinLat * Math.sin(pole) - cosLat * Math.cos(pole) * cosDelta) / radians;
  const inExtent = (value, min, max, size) => {
    const cell = (max - min) / (size - 1);
    return value >= min - cell && value <= max + cell;
  };
  return inExtent(x, -14.821220, 42.306283, 2540) && inExtent(y, -12.302501, 16.700001, 1290);
}

const GLOBAL = "Global";
const CONUS = "Continental United States";
const HRDPS_DOMAIN = "Canada and parts of the United States";
const HRDPS = "ECCC HRDPS";
const REFERENCE_MODEL = "ECMWF IFS ENS";

// Keep models from the same producer and family together in the Models key.
const MODELS = [
  {
    name: "NOAA GFS", short: "GFS", type: "point", domain: GLOBAL,
    hours: 384, catalog: "noaa-gfs-forecast",
  },
  {
    name: "NOAA GEFS", short: "GEFS", type: "members", domain: GLOBAL,
    hours: 840, catalog: "noaa-gefs-forecast-35-day",
  },
  {
    name: "NOAA HRRR", short: "HRRR", type: "point", domain: CONUS,
    hours: 48, catalog: "noaa-hrrr-forecast-48-hour",
  },
  {
    name: "NOAA RRFS, virtual", short: "RRFS", type: "point", domain: CONUS,
    hours: 84, catalog: "noaa-rrfs-forecast-84-hour-virtual",
  },
  {
    name: "NOAA RRFS ENS, virtual", short: "RRFS ENS", type: "members", domain: CONUS,
    hours: 60, catalog: "noaa-rrfs-ens-forecast-virtual",
  },
  {
    name: "NOAA REFS, virtual", short: "REFS", type: "mean", domain: CONUS,
    hours: 60, catalog: "noaa-refs-forecast-hourly-virtual",
  },
  {
    name: REFERENCE_MODEL, short: "IFS ENS", type: "members", domain: GLOBAL,
    hours: 360, catalog: "ecmwf-ifs-ens-forecast-15-day-0-25-degree",
  },
  {
    name: "ECMWF AIFS Single", short: "AIFS", type: "point", domain: GLOBAL,
    hours: 360, catalog: "ecmwf-aifs-single-forecast",
  },
  {
    name: "ECMWF AIFS ENS", short: "AIFS ENS", type: "members", domain: GLOBAL,
    hours: 360, catalog: "ecmwf-aifs-ens-forecast",
  },
  {
    name: HRDPS, short: "HRDPS", type: "point", domain: HRDPS_DOMAIN,
    hours: 48, catalog: "eccc-hrdps-forecast",
  },
  {
    name: "Google WeatherNext 2, virtual", short: "WN2", type: "members", domain: GLOBAL,
    hours: 360, catalog: "google-weathernext2-forecast-operational-virtual",
  },
  {
    name: "Google WeatherNext 3, 15 day, 0.1 degree, virtual", short: "WN3",
    type: "mean", domain: GLOBAL, hours: 360,
    catalog: "google-weathernext3-forecast-15-day-0-1-degree-virtual",
  },
  {
    name: "Google WeatherNext 3, 15 day, 0.05 degree, station-trained, virtual", short: "WN3 stn",
    type: "mean", domain: GLOBAL, hours: 360, stationTrained: true, temperatureOnly: true,
    catalog: "google-weathernext3-forecast-15-day-0-05-degree-virtual",
  },
  {
    name: "Google WeatherNext 3, 48 hour, 0.1 degree, virtual", short: "WN3 48h",
    type: "mean", domain: GLOBAL, hours: 48,
    catalog: "google-weathernext3-forecast-48-hour-0-1-degree-virtual",
  },
  {
    name: "Google WeatherNext 3, 48 hour, 0.05 degree, station-trained, virtual", short: "WN3 48h stn",
    type: "mean", domain: GLOBAL, hours: 48, stationTrained: true, temperatureOnly: true,
    catalog: "google-weathernext3-forecast-48-hour-0-05-degree-virtual",
  },
];
const MODEL_BY_NAME = new Map(MODELS.map((model) => [model.name, model]));

function modelInfo(name) {
  return MODEL_BY_NAME.get(name) ?? { name, short: name, type: null };
}

function supportsMetric({ type }, metric) {
  // A published CRPS row is evidence for member eligibility when the model
  // has yet to be classified.
  return metric !== "CRPS" || !type || type === "members";
}

function domainExclusion(model, { scope = "country", stateAbbr, latitude, longitude } = {}) {
  if (model.domain === HRDPS_DOMAIN) {
    if (scope === "country") return "its domain does not cover the whole country";
    if (scope === "state" && !HRDPS_STATES.has(stateAbbr)) return "its domain does not cover the whole state";
    if (scope === "station" && !hrdpsCoversStation(latitude, longitude)) return "its domain does not cover this station";
  }
  if (model.domain === CONUS && ["AK", "HI", "AS", "FM", "GU", "MH", "MP", "PR", "PW", "VI"].includes(stateAbbr)) {
    return "its domain is limited to the continental United States";
  }
  return null;
}

export function modelCoversRegion(model, region) {
  return !domainExclusion(modelInfo(model), region);
}

// DuckDB exposes parquet durations as their encoded integers. The writer now
// pins both durations to nanoseconds; accept the prior microsecond window
// encoding as well so publishing the new file and deploying this query can
// happen in either order.
const MICROSECONDS_PER_DAY = 86_400_000_000n;
const NANOSECONDS_PER_DAY = 86_400_000_000_000n;

export function encodedWindowValues(windowDays) {
  const window = BigInt(windowDays);
  return [
    window * MICROSECONDS_PER_DAY,
    window * NANOSECONDS_PER_DAY,
  ];
}

// Keep the observation chart's footprint during loading, empty and error states.
function showStatus(container, height, message) {
  container.style.setProperty("--chart-height", `${height}px`);
  const p = document.createElement("p");
  p.textContent = message;
  container.replaceChildren(p);
}

// Chart failures happen inside try/catch, and Sentry's global handlers only see
// uncaught exceptions and unhandled rejections — a caught error that reaches
// `console.error` is invisible in the dashboard. Every failure here needs an
// explicit capture or nobody finds out.
//
// The layout injects Sentry only on the production host and the loader buffers
// calls made before the SDK arrives, so this is a no-op in dev and on previews.
function captureError(error, context) {
  // Log the context too, not just the error: Sentry is deliberately absent in dev
  // and on previews, so the console is the only place this information exists
  // there — and a bare stack trace does not say which chart produced it.
  console.error(error, context);
  window.Sentry?.captureException?.(error, {
    tags: { feature: "scorecard" },
    extra: context,
  });
}

let _dbReady = null;

export function initDB() {
  if (_dbReady) return _dbReady;
  _dbReady = (async () => {
    // duckdb-wasm's bundle selection references the global WebAssembly object
    // unconditionally (via wasm-feature-detect's exceptions() check), which
    // throws an uncaught ReferenceError rather than reporting "unsupported"
    // on a browser context where WebAssembly is absent entirely (e.g. Safari
    // Lockdown Mode). Fail fast with a catchable error instead.
    if (typeof WebAssembly === "undefined") {
      throw new Error("WebAssembly is not available in this browser");
    }
    const duckdb = await import(
      "https://cdn.jsdelivr.net/npm/@duckdb/duckdb-wasm@1.28.0/+esm"
    );
    const bundles = duckdb.getJsDelivrBundles();
    const bundle = await duckdb.selectBundle(bundles);
    const workerUrl = URL.createObjectURL(
      new Blob([`importScripts("${bundle.mainWorker}");`], {
        type: "text/javascript",
      })
    );
    const worker = new Worker(workerUrl);
    const logger = new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING);
    const db = new duckdb.AsyncDuckDB(logger, worker);
    await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
    URL.revokeObjectURL(workerUrl);
    return db;
  })();
  return _dbReady;
}

async function query(sql) {
  const db = await initDB();
  const conn = await db.connect();
  try {
    const table = await conn.query(sql);
    return table.toArray().map((row) => {
      const obj = {};
      for (const field of table.schema.fields) {
        let v = row[field.name];
        if (typeof v === "bigint") v = Number(v);
        obj[field.name] = v;
      }
      return obj;
    });
  } finally {
    await conn.close();
  }
}

let _Plot = null;
export async function getPlot() {
  if (!_Plot) _Plot = await import("./vendor/plot-0.6.17.mjs");
  return _Plot;
}

// ── Scorecard data ─────────────────────────────────────────────────────────

// An empty result is ordinary: a station that was offline for the whole lookback
// has no rows for it. What is not ordinary is the requested window being absent
// from the file altogether, because the WHERE clause reaches it by dividing a
// duration column by a fixed constant (see WINDOW_PER_DAY). When the publishing
// side changes that column's precision every query still succeeds and every
// chart quietly empties — which is exactly what shipped on 2026-07-19 and went
// unnoticed for nine days.
//
// So the probe asks which windows the file actually holds rather than re-running
// the query without its station filter. Testing for the window value globally is
// what keeps it quiet: a stale station legitimately has rows for the long windows
// and none for the short ones, and re-querying per station would report that as
// drift on every visit.
// The inventory is memoized, so asking on every empty result costs one query per
// page rather than one per chart.
let _windowDaysInFile = null;
const _reportedWindows = new Set();
let _probeFailureReported = false;

async function windowIsPublished(windowDays, context) {
  try {
    // Memoize the promise, but never the rejection: caching a failed probe would
    // leave every later empty chart answering from it, which both disables drift
    // detection for the rest of the page's life and re-reports the same transient
    // failure once per chart and per selector change.
    let inventory = _windowDaysInFile;
    if (!inventory) {
      inventory = query(
        `SELECT DISTINCT CASE
          WHEN "window" > ${365n * MICROSECONDS_PER_DAY}
            THEN "window" / ${NANOSECONDS_PER_DAY}
          ELSE "window" / ${MICROSECONDS_PER_DAY}
        END AS days FROM '${STATS_URL}'`
      );
      inventory.catch(() => {
        if (_windowDaysInFile === inventory) _windowDaysInFile = null;
      });
      _windowDaysInFile = inventory;
    }
    const available = (await inventory).map((row) => row.days);
    // Coerce: the SQL above tolerates a string window, `includes` does not, and a
    // caller passing "180" would otherwise be reported as drift.
    if (available.includes(Number(windowDays))) return true;

    // Claim the window after the await, not before it. Every chart on the page
    // probes concurrently and they all reach this point before any one of them
    // resolves, so checking here is what keeps a drifted file to one report per
    // window rather than one per chart.
    if (!_reportedWindows.has(windowDays)) {
      _reportedWindows.add(windowDays);
      captureError(
        new Error(
          `scorecard: statistics.parquet holds no ${windowDays}-day window`
        ),
        { ...context, windowDays, windowDaysInFile: available.join(", ") }
      );
    }
    return false;
  } catch (e) {
    // The probe is diagnostics. When it cannot answer, claim nothing about our
    // own data and leave the ordinary empty-result message in place. Report it
    // once: a broken probe is one fact, not one per chart.
    if (!_probeFailureReported) {
      _probeFailureReported = true;
      captureError(e, { ...context, windowDays, probe: "window inventory" });
    }
    return true;
  }
}

const reportedModels = new Set();

function reportUnknownModels(rows, context) {
  for (const { model } of rows) {
    if (MODEL_BY_NAME.has(model) || reportedModels.has(model)) continue;
    reportedModels.add(model);
    captureError(new Error(`scorecard: no model metadata for ${model}`), { ...context, model });
  }
}

function element(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

// Metric names and series stay independent until the parquet boundary.
const TEMPERATURE = "temperature_2m";
const PRECIPITATION = "precipitation_surface";
const LEAD_DAYS = 10;
const COMPACT_DAYS = new Set([0, 1, 2, 5, 6, 9]);
const PLACE_RANGES = {
  "0-1": [0, 1],
  "2-5": [2, 3, 4, 5],
  "6-9": [6, 7, 8, 9],
};
const DEFAULT_ORDER = "0-1";
const scoreMagnitude = new Intl.NumberFormat("en", { maximumSignificantDigits: 4, useGrouping: false });
const METRICS = {
  RMSE:          { perfect: 0, direction: "lower", percent: true },
  MAE:           { perfect: 0, direction: "lower" },
  Bias:          { perfect: 0, direction: "target" },
  CRPS:          { perfect: 0, direction: "lower" },
  ETS:           { perfect: 1, direction: "higher", unitless: true },
  FrequencyBias: { perfect: 1, direction: "target", unitless: true, label: "Frequency Bias" },
  HSS:           { perfect: 1, direction: "higher", unitless: true },
  FSS:           { perfect: 1, direction: "higher", unitless: true },
};
const COMPARISONS = {
  [TEMPERATURE]: [
    ["RMSE", "raw"], ["RMSE", "calibrated"], ["Bias", "raw"],
    ["MAE", "raw"], ["MAE", "calibrated"], ["CRPS", "raw"], ["CRPS", "calibrated"],
  ],
  [PRECIPITATION]: [
    ["ETS", "raw"], ["MAE", "raw"], ["Bias", "raw"], ["CRPS", "raw"],
    ["FrequencyBias", "raw"], ["HSS", "raw"], ["FSS", "raw"],
  ],
};

const parquetMetric = (metric, series) => series === "calibrated" ? `${metric}_bc` : metric;
const sqlString = (value) => `'${value.replaceAll("'", "''")}'`;

async function scoreRows(variables, { stationIds, windowDays }) {
  const selection = variables.map((variable) => {
    const keys = COMPARISONS[variable].map(([metric, series]) => sqlString(parquetMetric(metric, series)));
    return `(variable = ${sqlString(variable)} AND metric IN (${keys.join(",")}))`;
  });
  const stations = stationIds ? `AND station_id IN (${stationIds.map(sqlString).join(",")})` : "";
  return query(`
    SELECT variable, metric, CAST(lead_time / ${NANOSECONDS_PER_DAY} AS INTEGER) AS lead,
      model, AVG(value) FILTER (WHERE isfinite(value)) AS value,
      COUNT(DISTINCT station_id) FILTER (WHERE isfinite(value)) AS stations
    FROM '${STATS_URL}'
    WHERE "window" IN (${encodedWindowValues(windowDays).join(",")})
      AND (${selection.join(" OR ")})
      ${stations}
    GROUP BY variable, metric, lead, model
  `);
}

export function formatScore(value, decimals, signed = false, { direction } = {}) {
  const fixed = value.toFixed(decimals);
  const displayed = Number(fixed) || 0;
  if (displayed === 0 && (signed ? value !== 0 : direction === "lower" && value > 0)) {
    const step = 10 ** -decimals;
    const sign = value < 0 ? "−" : signed ? "+" : "";
    return `${sign}<${step.toFixed(decimals)}`;
  }
  return (displayed === 0 ? (0).toFixed(decimals) : fixed).replace("-", "−");
}

function scoreDistance(value, { perfect, direction }) {
  if (direction === "target") return Math.abs(value - perfect);
  return direction === "higher" ? -value : value;
}

function formatPerfectDistance(distance, { gapUnit, config }) {
  const amount = scoreMagnitude.format(distance);
  const unit = config.unitless && amount === "1" ? "score point" : gapUnit;
  return `${amount} ${unit}`;
}

const dayRank = (score) => score.tiedRank ?? score.rank;

function groupFrequencyBiasTies(scores) {
  const byDistance = new Map();
  for (const score of scores) {
    if (!byDistance.has(score.rank)) byDistance.set(score.rank, []);
    byDistance.get(score.rank).push(score);
  }
  let group = [];
  for (const [distance, bucket] of [...byDistance].sort(([a], [b]) => a - b)) {
    // Keep equal distances together. A new distance can join only if every
    // pair reflects across 1, so a third score cannot chain two distinct
    // same-side distances into a tie.
    if (group.length && distance - group[0].rank <= Number.EPSILON / 2 &&
        bucket.every((a) => group.every((b) =>
          Math.min(a.value, b.value) < 1 && Math.max(a.value, b.value) > 1 && a.value + b.value === 2))) {
      for (const score of bucket) score.tiedRank = group[0].rank;
      group.push(...bucket);
    } else {
      group = bucket;
    }
  }
}

function drawComparison(cell, fraction, knee, clipped, direction, perfect) {
  const track = decorative(element("span"));
  track.className = "score-gap";
  const bar = element("span");
  bar.dataset.direction = direction;
  if (direction !== "equal") {
    const magnitude = Math.min(Math.abs(fraction), 1);
    const width = magnitude <= knee
      ? 0.8 * (magnitude / knee) ** 0.6
      : 0.8 + 0.2 * (magnitude - knee) / (1 - knee);
    bar.style.setProperty("--gap", width);
    if (clipped) bar.dataset.clipped = "";
    if (perfect) bar.dataset.perfect = "";
  }
  track.append(bar);
  cell.append(track);
}

function placeModels(models, byModel, { direction }) {
  const exactPlaces = direction === "higher";
  const rows = models.map((model) => ({ model, scores: byModel.get(model.name), places: {} }));
  const byRange = new Map();
  for (const [range, days] of Object.entries(PLACE_RANGES)) {
    const complete = rows.filter(({ model, scores }) => days.every((day) =>
      !pastHorizon(model, day) && scores?.has(day)));
    const means = complete.map((row) => ({
      row,
      mean: days.reduce((sum, day) => {
        const score = row.scores.get(day);
        return sum + (exactPlaces ? score.rank : score.perfectDistance);
      }, 0) / days.length,
    }));
    // Stable sorting preserves Models key order when the means are equal.
    means.sort((a, b) => a.mean - b.mean);
    let best = 0;
    let place = 0;
    for (const [index, { row, mean }] of means.entries()) {
      // Allow rounding noise at the 1% boundary in the ratio. A perfect mean
      // shares its place only with another perfect mean.
      const sharesPlace = mean === best ||
        (!exactPlaces && best > 0 && mean / best < 1.01 - 4 * Number.EPSILON);
      if (index === 0 || !sharesPlace) {
        best = mean;
        place = index + 1;
      }
      row.places[range] = place;
    }
    byRange.set(range, means.map(({ row }) => row));
  }
  const defaultRows = [
    ...byRange.get(DEFAULT_ORDER),
    ...rows.filter(({ places }) => places[DEFAULT_ORDER] === undefined),
  ];
  const byDay = (day) => rows
    .filter(({ model, scores }) => !pastHorizon(model, day) && scores?.has(day))
    .sort((a, b) => dayRank(a.scores.get(day)) - dayRank(b.scores.get(day)));
  return { defaultRows, byRange, byDay };
}

const MODEL_TYPES = {
  point: "Point forecast",
  members: "Ensemble with individual members",
  mean: "Supplied ensemble mean",
};

function addModelKeyEntry(list, model, region) {
  const { name, short, type, hours, catalog, stationTrained, temperatureOnly, domain } = model;
  const fullName = catalog ? element("a", name.replace(/, virtual$/, "")) : element("span", name);
  if (catalog) fullName.href = `/catalog/${catalog}/`;
  const forecastLength = hours && (hours % 24 === 0 && hours >= 240 ? `${hours / 24} days` : `${hours} hours`);
  const excluded = domainExclusion(model, region);
  const details = [
    MODEL_TYPES[type], domain, forecastLength,
    stationTrained && "Station-trained", temperatureOnly && "Temperature only",
    name === REFERENCE_MODEL && "Reference",
    excluded && `Excluded here because ${excluded}`,
  ].filter(Boolean);
  const description = element("dd");
  description.append(fullName);
  if (details.length) description.append(element("small", details.join(" · ")));
  list.append(element("dt", short), description);
}

const modelKeys = new WeakMap();

function updateModelKey(root, region, rows = []) {
  let added = modelKeys.get(root);
  const list = root.querySelector("#model-key dl");
  if (!added) {
    added = new Set(MODEL_BY_NAME.keys());
    modelKeys.set(root, added);
    for (const model of MODELS) addModelKeyEntry(list, model, region);
    const excluded = MODELS.filter((model) => domainExclusion(model, region)).map(({ short }) => short);
    if (excluded.length) {
      const note = root.querySelector("#scorecard-coverage");
      note.prepend(`The scoring domain excludes ${excluded.join(", ")}. `);
      note.hidden = false;
    }
  }
  const unknown = [...new Set(rows.map(({ model }) => model))].filter((name) => !added.has(name));
  for (const name of unknown.sort()) {
    added.add(name);
    addModelKeyEntry(list, modelInfo(name), region);
  }
}

function prepareTimetables(variable, rows, region) {
  const present = new Set(rows.map(({ model }) => model));
  const models = [
    ...MODELS,
    ...[...present].filter((name) => !MODEL_BY_NAME.has(name)).sort().map(modelInfo),
  ].filter((model) =>
    !domainExclusion(model, region) &&
    (!model.temperatureOnly || variable === TEMPERATURE || present.has(model.name)),
  );
  const eligible = new Set(models.map(({ name }) => name));
  return COMPARISONS[variable].map(([metric, series]) => {
    const config = METRICS[metric];
    const rate = variable === PRECIPITATION && !config.unitless;
    const displayScale = rate ? 3600 : 1;
    const signed = metric === "Bias";
    const decimals = variable === TEMPERATURE || metric === "FrequencyBias" ? 2 : signed ? 4 : 3;
    const format = (value) => formatScore(value, decimals, signed, config);
    const unit = config.unitless ? "Unitless" : rate ? "mm/h" : "°C";
    const gapUnit = config.unitless ? "score points" : unit;
    const key = parquetMetric(metric, series);
    const scores = rows.filter((row) => row.metric === key && eligible.has(row.model) &&
      supportsMetric(modelInfo(row.model), metric));
    const byModel = new Map();
    const scoredDays = Array.from({ length: LEAD_DAYS }, () => []);
    for (const row of scores) {
      if (row.lead < 0 || !Number.isInteger(row.lead) || row.lead >= LEAD_DAYS || !Number.isFinite(row.value)) continue;
      // Convert the aggregated rate at presentation time.
      const value = row.value * displayScale;
      const rank = scoreDistance(row.value, config);
      const perfectDistance = Math.abs(value - config.perfect);
      const score = { value, text: format(value), rank, perfectDistance, stations: row.stations };
      if (!pastHorizon(modelInfo(row.model), row.lead)) scoredDays[row.lead].push(score);
      if (!byModel.has(row.model)) byModel.set(row.model, new Map());
      byModel.get(row.model).set(row.lead, score);
    }
    const best = scoredDays.map((scores) => {
      if (metric === "FrequencyBias") groupFrequencyBiasTies(scores);
      return scores.reduce((best, score) => !best || dayRank(score) < dayRank(best) ? score : best, null);
    });
    const title = `${VAR_LABELS[variable]} ${config.label ?? metric}${series === "calibrated" ? " (model-calibrated)" : ""}`;
    const available = models.filter((model) => supportsMetric(model, metric) &&
      (model.type || byModel.has(model.name)));
    const reference = byModel.get(REFERENCE_MODEL);
    const places = placeModels(available, byModel, config);
    return { title, unit, gapUnit, signed, config, displayScale, hasScores: byModel.size > 0, places, reference, best };
  });
}

function visuallyHidden(text) {
  const span = element("span", text);
  span.className = "visually-hidden";
  return span;
}

function header(text, scope) {
  const th = element("th", text);
  th.scope = scope;
  return th;
}

function decorative(node) {
  node.setAttribute("aria-hidden", "true");
  return node;
}

function pastHorizon(model, day) {
  return (day + 1) * 24 > model.hours;
}

function gapCell(score, panel, model, day, aggregate) {
  const { best, unit, gapUnit, config, displayScale } = panel;
  const cell = dayColumn(element("td"), day);
  const isReference = model.name === REFERENCE_MODEL;
  if (!score) {
    const beyond = pastHorizon(model, day);
    cell.append(decorative(element("span", beyond ? "—" : "·")),
      visuallyHidden(beyond ? "Beyond full-day forecast horizon" : "Score unavailable"));
    return cell;
  }
  const baseline = panel.reference?.get(day);
  const relativeGap = baseline && dayRank(score) !== dayRank(baseline) ? baseline.rank - score.rank : 0;
  const leading = !pastHorizon(model, day) && dayRank(score) === dayRank(best[day]);
  if (leading) cell.dataset.best = "";
  let comparison;
  if (isReference) {
    cell.append(decorative(element(leading ? "strong" : "span", score.text)));
    comparison = "IFS ENS reference";
  } else if (!baseline) {
    cell.append(decorative(element(leading ? "strong" : "span", "×")));
    comparison = "IFS ENS score unavailable";
  } else {
    const referenceDistance = baseline.perfectDistance;
    const difference = relativeGap * displayScale;
    const gap = config.percent && referenceDistance > 0 ? 100 * (difference / referenceDistance) : difference;
    const direction = gap === 0 ? "equal" : gap > 0 ? "better" : "worse";
    if (referenceDistance === 0) {
      cell.append(decorative(element(leading ? "strong" : "span", "×")));
      comparison = config.percent ? "IFS ENS is perfect, so no percent gap" : "IFS ENS is perfect";
    } else {
      const fraction = config.percent ? gap / 100 : gap / referenceDistance;
      // Allow rounding through the target subtraction and division at the left endpoint.
      const clipped = fraction < -1 - 4 * Number.EPSILON;
      drawComparison(cell, fraction, config.direction === "higher" ? 0.15 : 0.30, clipped, direction, score.perfectDistance === 0);
      if (clipped) comparison = "beyond the scale";
    }
    if (!config.percent || referenceDistance > 0) {
      const size = scoreMagnitude.format(Math.abs(gap));
      const amount = config.percent
        ? `${direction === "better" && size === "100" && score.perfectDistance > 0 ? "<" : ""}${size}%`
        : `${size} ${gapUnit}`;
      const relative = gap === 0 ? "Equal to IFS ENS" : `${amount} ${direction} than IFS ENS`;
      comparison = comparison ? `${relative}, ${comparison}` : relative;
    }
  }
  const { perfectDistance } = score;
  const scoreText = unit === "Unitless" ? score.text : `${score.text} ${unit}`;
  const combineDistance = config.direction === "lower" && config.perfect === 0 && score.value > 0;
  const details = [
    combineDistance ? `${scoreText} from perfect` : scoreText,
    comparison,
    !combineDistance && (perfectDistance === 0 ? "Perfect score" : `${formatPerfectDistance(perfectDistance, panel)} from perfect`),
    leading && "Best at this lead",
    aggregate && `${score.stations} ${score.stations === 1 ? "station" : "stations"}`,
  ];
  cell.append(visuallyHidden(details.filter(Boolean).join(". ")));
  return cell;
}

function countCell(scores) {
  if (!scores?.size) return element("td", "—");
  const days = [...scores].sort(([a], [b]) => a - b);
  const minimum = Math.min(...days.map(([, { stations }]) => stations));
  const cell = element("td", String(minimum));
  cell.title = days.map(([day, { stations }]) => `Day ${day}: ${stations}`).join(", ");
  return cell;
}

function dayColumn(cell, day) {
  cell.dataset.day = day;
  if (!COMPACT_DAYS.has(day)) cell.dataset.extraDay = "";
  return cell;
}

const tableOrders = new WeakMap();
const pageOrders = new WeakMap();
const orderLabel = (range) => `Days ${range.replace("-", "–")}`;
const orderDay = (order) => /^day-\d$/.test(order) ? Number(order.slice(4)) : null;
const dayOrderLabel = (day) => `Ordered by Day ${day}`;

function timetable(panel, aggregate, windowDays, order) {
  const { title, unit, signed, config, hasScores, places } = panel;
  const wrapper = element("div");
  wrapper.className = "scorecard-table";
  if (!hasScores) {
    wrapper.append(element("h3", title));
    const status = element("p", `No ${title} scores for the last ${windowDays} days.`);
    status.setAttribute("role", "status");
    wrapper.append(status);
    return wrapper;
  }
  const id = title.toLowerCase().replace(/[^a-z]+/g, "-").replace(/-$/, "");
  const table = element("table");
  const caption = element("caption", title);
  const compactOrder = decorative(element("small"));
  caption.append(compactOrder);
  table.append(caption);
  const ranges = Object.keys(PLACE_RANGES);
  const placeGroup = element("colgroup");
  placeGroup.span = ranges.length;
  table.append(element("colgroup"), placeGroup);
  const columns = table.createTHead().insertRow();
  const modelHeader = header("Model", "col");
  modelHeader.rowSpan = 2;
  const placeHeader = header("Place", "colgroup");
  placeHeader.colSpan = ranges.length;
  columns.append(modelHeader, placeHeader);
  const dayHeaders = [];
  for (let day = 0; day < LEAD_DAYS; day++) {
    const head = dayColumn(header(undefined, "col"), day);
    head.rowSpan = 2;
    head.setAttribute("aria-label", `Day ${day}`);
    const button = element("button");
    button.type = "button";
    button.value = `day-${day}`;
    button.setAttribute("aria-label", `Order by Day ${day}`);
    button.setAttribute("aria-pressed", "false");
    button.append(element("span", "Day "), String(day));
    head.append(button);
    columns.append(head);
    dayHeaders.push(head);
  }
  if (aggregate) {
    const sites = header("Sites", "col");
    sites.rowSpan = 2;
    sites.setAttribute("aria-label", "Sites, fewest stations on any scored day");
    columns.append(sites);
  }
  const rangeHeaders = new Map();
  const placeColumns = table.tHead.insertRow();
  for (const range of ranges) {
    const head = header(range.replace("-", "–"), "col");
    head.dataset.place = range;
    head.setAttribute("aria-label", `Place for ${orderLabel(range)}`);
    placeColumns.append(head);
    rangeHeaders.set(range, head);
  }
  const body = table.createTBody();
  const rows = new Map();
  for (const entry of places.defaultRows) {
    const { model, scores } = entry;
    const row = element("tr");
    const name = header(model.short, "row");
    if (model.name === REFERENCE_MODEL) {
      row.dataset.reference = "";
      name.append(element("small", "reference"));
    }
    row.append(name);
    for (const range of ranges) {
      const cell = element("td");
      cell.dataset.place = range;
      const place = entry.places[range];
      if (place === undefined) cell.append(decorative(element("span", "—")), visuallyHidden("No place"));
      else if (place <= 3) cell.append(element("mark", String(place)));
      else cell.textContent = String(place);
      row.append(cell);
    }
    for (let day = 0; day < LEAD_DAYS; day++) row.append(gapCell(scores?.get(day), panel, model, day, aggregate));
    if (aggregate) row.append(countCell(scores));
    rows.set(entry, row);
  }
  let activeHeader;
  const daySortDirection = { lower: "ascending", higher: "descending", target: "other" };
  const reorder = (nextOrder) => {
    if (nextOrder === table.dataset.order) return;
    activeHeader?.removeAttribute("aria-sort");
    activeHeader?.querySelector("button")?.setAttribute("aria-pressed", "false");
    const day = orderDay(nextOrder);
    activeHeader = day === null ? rangeHeaders.get(nextOrder) : dayHeaders[day];
    activeHeader.setAttribute("aria-sort", day === null ? "ascending" : daySortDirection[config.direction]);
    activeHeader.querySelector("button")?.setAttribute("aria-pressed", "true");
    table.dataset.order = nextOrder;
    table.setAttribute("aria-describedby", day === null ? `${id}-scale` : `${id}-scale scorecard-day-order`);
    compactOrder.textContent = day !== null && !COMPACT_DAYS.has(day) ? dayOrderLabel(day) : "";
    const ranked = day === null ? places.byRange.get(nextOrder) : places.byDay(day);
    const placed = new Set(ranked);
    const missing = places.defaultRows.filter((entry) => !placed.has(entry));
    body.replaceChildren(...[...ranked, ...missing].map((entry) => rows.get(entry)));
  };
  tableOrders.set(table, reorder);
  reorder(order);
  const target = config.unitless ? config.perfect : `${config.perfect} ${unit}`;
  const left = config.direction === "lower"
    ? "Left is twice the IFS ENS error"
    : `Left is twice as far from ${target} as IFS ENS`;
  const scale = element("p", `${left}, center is IFS ENS, right is perfect (${target}). Small gaps are enlarged.`);
  if (signed) scale.append(" A sign before < marks a small nonzero bias.");
  scale.id = `${id}-scale`;
  wrapper.append(table, scale);
  return wrapper;
}

const scoreRequests = new WeakMap();

function scoreTargets(root, variable) {
  return variable === TEMPERATURE
    ? { primary: root.querySelector("#temperature-rmse"), others: root.querySelector("#temperature-tables") }
    : { primary: root.querySelector("#precipitation-ets"), others: root.querySelector("#precipitation-tables") };
}

function showScoreStatus(container, message) {
  const status = element("p", message);
  status.setAttribute("role", "status");
  container.replaceChildren(status);
}

export async function renderTimetables(root, { variables = [TEMPERATURE, PRECIPITATION], windowDays, ...region }) {
  const { scope = "country", stationIds } = region;
  updateModelKey(root, region);
  const request = {};
  const targets = new Map(variables.map((variable) => [variable, scoreTargets(root, variable)]));
  const current = (primary) => scoreRequests.get(primary) === request;
  const emptySelection = (scope !== "country" || stationIds !== undefined) && !stationIds?.length;
  for (const { primary, others } of targets.values()) {
    scoreRequests.set(primary, request);
    showScoreStatus(primary, emptySelection ? "No stations selected." : "Loading…");
    others.replaceChildren();
  }
  if (emptySelection) return;
  const context = { chart: "timetable", windowDays, stations: stationIds?.length ?? "all" };
  try {
    const rows = await scoreRows(variables, { stationIds, windowDays });
    if (![...targets.values()].some(({ primary }) => current(primary))) return;
    const published = rows.length > 0 || await windowIsPublished(windowDays, context);
    const comparisons = [];
    for (const [variable, { primary, others }] of targets) {
      if (!current(primary)) continue;
      const local = rows.filter((row) => row.variable === variable);
      reportUnknownModels(local, { ...context, variable });
      updateModelKey(root, region, local);
      if (!local.some(({ model }) => modelCoversRegion(model, region))) {
        showScoreStatus(primary, published
          ? `No ${VAR_LABELS[variable].toLowerCase()} data for the last ${windowDays} days.`
          : "There was an error loading these scores.");
        continue;
      }
      const panels = prepareTimetables(variable, local, region);
      const render = (panel) => timetable(panel, scope !== "station", windowDays, pageOrders.get(root) ?? DEFAULT_ORDER);
      primary.replaceChildren(render(panels[0]));
      comparisons.push({ primary, others, tables: panels.slice(1), render });
    }
    if (comparisons.length === 0) return;
    // Let the two primary comparisons paint before building the tables further down.
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    for (const { primary, others, tables, render } of comparisons) {
      if (current(primary)) others.replaceChildren(...tables.map(render));
    }
  } catch (error) {
    captureError(error, context);
    for (const [variable, { primary, others }] of targets) {
      if (!current(primary)) continue;
      others.replaceChildren();
      showScoreStatus(primary, `Error loading the ${VAR_LABELS[variable].toLowerCase()} scores. Try reloading the page.`);
    }
  }
}

export function mountScorecard(root, region) {
  const order = root.querySelector("#scorecard-order");
  if (order) {
    const dayStatus = root.querySelector("#scorecard-day-order");
    const choices = order.querySelectorAll("input");
    const showOrder = (nextOrder) => {
      pageOrders.set(root, nextOrder);
      for (const choice of choices) choice.checked = choice.value === nextOrder;
      const day = orderDay(nextOrder);
      dayStatus.textContent = day === null ? "" : dayOrderLabel(day);
    };
    const requestedOrder = new URL(location.href).searchParams.get("order");
    const validOrder = Object.hasOwn(PLACE_RANGES, requestedOrder) || orderDay(requestedOrder) !== null;
    showOrder(validOrder ? requestedOrder : DEFAULT_ORDER);
    const changeOrder = (nextOrder) => {
      if (pageOrders.get(root) === nextOrder) return;
      showOrder(nextOrder);
      const url = new URL(location.href);
      if (nextOrder === DEFAULT_ORDER) url.searchParams.delete("order");
      else url.searchParams.set("order", nextOrder);
      history.replaceState(history.state, "", url);
      for (const table of root.querySelectorAll(".scorecard-table table")) tableOrders.get(table)(nextOrder);
    };
    order.addEventListener("change", (event) => changeOrder(event.target.value));
    root.addEventListener("click", (event) => {
      const button = event.target.closest("th[data-day] button");
      if (button) changeOrder(button.value);
    });
  }
  const update = (variables, windowDays) => {
    renderTimetables(root, { variables, windowDays, ...region });
    if (region.scope !== "station") return;
    for (const variable of variables) {
      renderObs(document.getElementById(`${variable}-obs`), { station: region.stationIds[0], variable, windowDays });
    }
  };
  const all = root.querySelector("#window");
  if (all) {
    const change = () => update([TEMPERATURE, PRECIPITATION], Number(all.value));
    all.addEventListener("change", change);
    change();
    return;
  }
  const temp = root.querySelector("#temp-window");
  const precip = root.querySelector("#precip-window");
  const changeTemp = () => update([TEMPERATURE], Number(temp.value));
  const changePrecip = () => update([PRECIPITATION], Number(precip.value));
  temp.addEventListener("change", changeTemp);
  precip.addEventListener("change", changePrecip);
  if (temp.value === precip.value) update([TEMPERATURE, PRECIPITATION], Number(temp.value));
  else {
    changeTemp();
    changePrecip();
  }
}

// Station observations

const renderState = new WeakMap();

export async function renderObs(
  container,
  { station, variable, windowDays }
) {
  const varLabel = VAR_LABELS[variable] || variable;

  const request = {};
  renderState.set(container, request);
  const current = () => renderState.get(container) === request;
  showStatus(container, OBS_HEIGHT, "Loading…");
  try {
    const Plot = await getPlot();
    const now = new Date();
    const startDate = new Date(now);
    startDate.setDate(startDate.getDate() - windowDays);
    const urls = [];
    for (let y = startDate.getFullYear(); y <= now.getFullYear(); y++) {
      urls.push(`'${ASOS_BASE}/year=${y}/data.parquet'`);
    }
    const col = variable === "temperature_2m" ? "tmpc" : "p01m";
    const data = await query(`
      SELECT valid AS t, station, ${col} AS value
      FROM read_parquet([${urls.join(", ")}])
      WHERE station = '${station}'
        AND valid >= '${startDate.toISOString()}'
      ORDER BY valid
    `);

    if (!current()) return;
    if (data.length === 0) {
      showStatus(
        container,
        OBS_HEIGHT,
        `No ${varLabel.toLowerCase()} observations for the last ${windowDays} days.`
      );
      return;
    }

    data.forEach((d) => {
      d.t = new Date(d.t);
    });

    const color = OBS_COLORS[variable] || "#333";
    let marks;
    let yLabel;

    if (variable === "temperature_2m") {
      yLabel = "Temperature [°C]";
      marks = [
        Plot.line(data, { x: "t", y: "value", stroke: color, strokeWidth: 1 }),
      ];
    } else {
      yLabel = "Precipitation [mm]";
      const wet = data.filter((d) => d.value > 0);
      marks = [
        Plot.ruleX(wet, { x: "t", y: "value", stroke: color }),
        Plot.ruleY([0]),
      ];
    }

    const chart = Plot.plot({
      width: container.clientWidth || 600,
      height: OBS_HEIGHT,
      ...CHART_MARGINS,
      x: { label: null },
      y: { label: yLabel, grid: true, labelArrow: "none" },
      marks,
    });

    container.replaceChildren(chart);
  } catch (e) {
    captureError(e, { chart: "observations", variable, station, windowDays });
    if (!current()) return;
    showStatus(
      container,
      OBS_HEIGHT,
      `Error loading the ${varLabel.toLowerCase()} observation plot. Try reloading the page.`
    );
  }
}
