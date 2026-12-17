// Client-side scorecard charts: DuckDB-WASM for parquet queries, Observable Plot for rendering.

export const STATS_URL = "https://assets.dynamical.org/scorecard/statistics.parquet";
const ASOS_BASE = "https://data.source.coop/dynamical/asos-parquet";

const OBS_COLORS = { temperature_2m: "#591e71", precipitation_surface: "#253494" };
const VAR_LABELS = { temperature_2m: "Temperature", precipitation_surface: "Precipitation" };
const CHART_MARGINS = { marginLeft: 60, marginBottom: 30, marginRight: 20 };
const METRIC_HEIGHT = 360;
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
const DEFAULT_REFERENCE = "ECMWF IFS ENS";

// Keep models from the same producer and family together in the Models key.
const MODELS = [
  {
    name: "NOAA GFS", short: "GFS", producer: "NOAA", type: "point", domain: GLOBAL,
    hours: 384, catalog: "noaa-gfs-forecast",
  },
  {
    name: "NOAA GEFS", short: "GEFS", producer: "NOAA", type: "members", domain: GLOBAL,
    hours: 840, catalog: "noaa-gefs-forecast-35-day",
  },
  {
    name: "NOAA HRRR", short: "HRRR", producer: "NOAA", type: "point", domain: CONUS,
    hours: 48, catalog: "noaa-hrrr-forecast-48-hour",
  },
  {
    name: "NOAA RRFS, virtual", short: "RRFS", producer: "NOAA", type: "point", domain: CONUS,
    hours: 84, catalog: "noaa-rrfs-forecast-84-hour-virtual",
  },
  {
    name: "NOAA RRFS ENS, virtual", short: "RRFS ENS", producer: "NOAA", type: "members", domain: CONUS,
    hours: 60, catalog: "noaa-rrfs-ens-forecast-virtual",
  },
  {
    name: "NOAA REFS, virtual", short: "REFS", producer: "NOAA", type: "mean", domain: CONUS,
    hours: 60, catalog: "noaa-refs-forecast-hourly-virtual",
  },
  {
    name: DEFAULT_REFERENCE, short: "IFS ENS", producer: "ECMWF", type: "members", domain: GLOBAL,
    hours: 360, catalog: "ecmwf-ifs-ens-forecast-15-day-0-25-degree",
  },
  {
    name: "ECMWF AIFS Single", short: "AIFS", producer: "ECMWF", type: "point", domain: GLOBAL,
    hours: 360, catalog: "ecmwf-aifs-single-forecast",
  },
  {
    name: "ECMWF AIFS ENS", short: "AIFS ENS", producer: "ECMWF", type: "members", domain: GLOBAL,
    hours: 360, catalog: "ecmwf-aifs-ens-forecast",
  },
  {
    name: HRDPS, short: "HRDPS", producer: "ECCC", type: "point", domain: HRDPS_DOMAIN,
    hours: 48, catalog: "eccc-hrdps-forecast",
  },
  {
    name: "Google WeatherNext 2, virtual", short: "WN2", producer: "Google", type: "members", domain: GLOBAL,
    hours: 360, catalog: "google-weathernext2-forecast-operational-virtual",
  },
  {
    name: "Google WeatherNext 3, 15 day, 0.1 degree, virtual", short: "WN3",
    producer: "Google", type: "mean", domain: GLOBAL, hours: 360,
    catalog: "google-weathernext3-forecast-15-day-0-1-degree-virtual",
  },
  {
    name: "Google WeatherNext 3, 15 day, 0.05 degree, station-trained, virtual", short: "WN3 stn",
    producer: "Google", type: "mean", domain: GLOBAL, hours: 360, stationTrained: true, temperatureOnly: true,
    catalog: "google-weathernext3-forecast-15-day-0-05-degree-virtual",
  },
  {
    name: "Google WeatherNext 3, 48 hour, 0.1 degree, virtual", short: "WN3 48h",
    producer: "Google", type: "mean", domain: GLOBAL, hours: 48,
    catalog: "google-weathernext3-forecast-48-hour-0-1-degree-virtual",
  },
  {
    name: "Google WeatherNext 3, 48 hour, 0.05 degree, station-trained, virtual", short: "WN3 48h stn",
    producer: "Google", type: "mean", domain: GLOBAL, hours: 48, stationTrained: true, temperatureOnly: true,
    catalog: "google-weathernext3-forecast-48-hour-0-05-degree-virtual",
  },
];
const MODEL_BY_NAME = new Map(MODELS.map((model) => [model.name, model]));

function modelInfo(name) {
  return MODEL_BY_NAME.get(name) ?? { name, short: name, type: null };
}

function isRegional({ domain }) {
  return domain !== undefined && domain !== GLOBAL;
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

function hiddenByFilter(model, { regional, stationTrained }) {
  if (!regional && isRegional(model)) return "Regional models";
  if (!stationTrained && model.stationTrained) return "Station-trained models";
  return null;
}

export const METRIC_CONFIG = {
  RMSE:          { label: "RMSE",           unitType: "standard", better: "lower" },
  MAE:           { label: "MAE",            unitType: "standard", better: "lower" },
  Bias:          { label: "Bias",           unitType: "standard", better: "target", refValue: 0 },
  CRPS:          { label: "CRPS",           unitType: "standard", better: "lower" },
  ETS:           { label: "ETS",            unitType: "unitless", better: "higher" },
  FrequencyBias: { label: "Frequency Bias", unitType: "unitless", better: "target", refValue: 1 },
  HSS:           { label: "HSS",            unitType: "unitless", better: "higher" },
  FSS:           { label: "FSS",            unitType: "unitless", better: "higher" },
};

const CALIBRATED_METRICS = new Set(["RMSE", "MAE", "CRPS"]);
const TEMPERATURE_METRICS = ["RMSE", "MAE", "Bias", "CRPS"];
const PRECIPITATION_METRICS = ["MAE", "Bias", "CRPS", "ETS", "FrequencyBias", "HSS", "FSS"];

function metricsFor(variable) {
  return variable === "precipitation_surface" ? PRECIPITATION_METRICS : TEMPERATURE_METRICS;
}

function defaultMetric(variable) {
  return variable === "precipitation_surface" ? "ETS" : "RMSE";
}

function canCalibrate(variable, metric) {
  return variable === "temperature_2m" && CALIBRATED_METRICS.has(metric);
}

// Translate a UI choice into two independent selections. Only the parquet
// query and diagnostics need the published key.
export function metricSelection(variable, choice = "") {
  const [metric, suffix, ...extra] = choice.split("_");
  if (extra.length === 0 && metricsFor(variable).includes(metric)) {
    if (suffix === undefined) return { metric, series: "raw" };
    if (suffix === "bc" && canCalibrate(variable, metric)) return { metric, series: "calibrated" };
  }
  return { metric: defaultMetric(variable), series: "raw" };
}

export function metricKey(variable, metric, series) {
  return series === "calibrated" && canCalibrate(variable, metric) ? `${metric}_bc` : metric;
}

function metricLabel(metric, series) {
  const { label } = METRIC_CONFIG[metric];
  return series === "calibrated" ? `${label} (model-calibrated)` : label;
}

export function populateMetricSelect(select, variable) {
  const options = metricsFor(variable).flatMap((metric) => {
    const raw = new Option(metricLabel(metric, "raw"), metric);
    if (!canCalibrate(variable, metric)) return [raw];
    return [raw, new Option(metricLabel(metric, "calibrated"), `${metric}_bc`)];
  });
  select.replaceChildren(...options);
  select.value = defaultMetric(variable);
}

function scoreUnit(cfg, variable) {
  if (cfg.unitType === "unitless") return "";
  return variable === "temperature_2m" ? "°C" : "mm/s";
}

function formatScore(value, unit) {
  if (unit === "mm/s") return value.toPrecision(3);
  const text = value.toFixed(2);
  return text === "-0.00" ? "0.00" : text;
}

function formatDifference(value, unit) {
  const amount = formatScore(Math.abs(value), unit);
  if (Number(amount) === 0) return amount;
  return `${value < 0 ? "−" : "+"}${amount}`;
}

export function scoreDistance(value, cfg) {
  if (!Number.isFinite(value)) return Infinity;
  if (cfg.better === "target") return Math.abs(value - cfg.refValue);
  return cfg.better === "higher" ? -value : value;
}

export function rankWithinLead(rows, cfg, variable) {
  const unit = scoreUnit(cfg, variable ?? "temperature_2m");
  const distances = rows.map(({ value }) => {
    if (!Number.isFinite(value)) return Infinity;
    const displayed = Number(formatScore(value, unit));
    return Number(formatScore(scoreDistance(displayed, cfg), unit));
  });
  const byLead = new Map();
  for (const [index, { lead_time_days: lead }] of rows.entries()) {
    if (!byLead.has(lead)) byLead.set(lead, []);
    if (Number.isFinite(distances[index])) byLead.get(lead).push(distances[index]);
  }
  return rows.map((row, index) => ({
    ...row,
    rank: Number.isFinite(distances[index])
      ? 1 + byLead.get(row.lead_time_days).filter((distance) => distance < distances[index]).length
      : null,
  }));
}

function horizonText(hours) {
  return hours >= 240 && hours % 24 === 0 ? `${hours / 24} days` : `${hours} hours`;
}

function comparisonLeads(rows) {
  const last = Math.max(-1, ...rows.map(({ lead_time_days }) => lead_time_days));
  return Array.from({ length: last + 1 }, (_, lead) => lead);
}

export function compareForecasts(rows, {
  variable, metric, lead, reference = DEFAULT_REFERENCE, regional = true, stationTrained = true,
  scope = "country", stateAbbr, latitude, longitude,
}) {
  const cfg = METRIC_CONFIG[metric];
  const unit = scoreUnit(cfg, variable);
  const modelsInFile = new Set(rows.map(({ model }) => model));
  const modelList = [
    ...MODELS,
    ...[...modelsInFile].filter((name) => !MODEL_BY_NAME.has(name)).sort().map(modelInfo),
  ].filter((model) => !hiddenByFilter(model, { regional, stationTrained }) &&
    (!model.temperatureOnly || variable === "temperature_2m" || modelsInFile.has(model.name)));

  const excluded = [];
  const outOfDomain = [];
  const eligible = [];
  for (const model of modelList) {
    const reason = domainExclusion(model, { scope, stateAbbr, latitude, longitude });
    if (reason) outOfDomain.push({ ...model, reason });
    else if (!supportsMetric(model, metric)) excluded.push(model);
    else eligible.push(model);
  }

  const leads = comparisonLeads(rows);
  const names = new Set(eligible.map(({ name }) => name));
  const ranked = rankWithinLead(rows.filter(({ model }) => names.has(model)), cfg, variable);
  const byModel = new Map(eligible.map(({ name }) => [name, new Map()]));
  const bestCoverage = new Map();
  for (const score of ranked) {
    byModel.get(score.model).set(score.lead_time_days, score);
    if (score.rank !== null) {
      bestCoverage.set(score.lead_time_days,
        Math.max(bestCoverage.get(score.lead_time_days) ?? 0, score.stations ?? 0));
    }
  }
  const referenceCells = cfg.better === "target" ? undefined : byModel.get(reference);
  const models = eligible.map((model) => {
    const cells = new Map(leads.map((day) => {
      const score = byModel.get(model.name).get(day);
      if (score?.rank == null) {
        // A published score takes precedence. Otherwise only the documented
        // horizon can explain the absence of a complete daily bin.
        const horizon = model.hours !== undefined && (day + 1) * 24 > model.hours;
        return [day, { state: horizon ? "horizon" : "missing", rank: null }];
      }
      const baseline = referenceCells?.get(day)?.value;
      return [day, {
        ...score,
        state: "score",
        difference: Number.isFinite(baseline)
          ? Number(formatScore(score.value, unit)) - Number(formatScore(baseline, unit))
          : null,
        lowCoverage: score.stations < bestCoverage.get(day) * 0.97,
      }];
    }));
    return { ...model, cells, selected: cells.get(lead) };
  });
  const slot = (cell) => cell?.rank ?? (cell?.state === "horizon" ? Infinity : Number.MAX_VALUE);
  models.sort((a, b) => slot(a.selected) - slot(b.selected));
  const baseline = referenceCells?.get(lead)?.value;
  const rule = cfg.better === "target" ? cfg.refValue : Number.isFinite(baseline) ? baseline : null;
  return { models, outOfDomain, excluded, rule };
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

// Loading, empty, and error states all render as a message sized to the chart's
// own footprint (styled by `.scorecard-chart > p` in main.css) so a chart that
// never arrives leaves a labelled gap instead of a single line of text.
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

async function metricRows({ variable, metric, series, stationIds, windowDays }) {
  const key = metricKey(variable, metric, series);
  const quotedId = (id) => `'${id.replaceAll("'", "''")}'`;
  const stationFilter = stationIds ? `AND station_id IN (${stationIds.map(quotedId).join(",")})` : "";
  return query(`
    SELECT
      CAST(lead_time / ${NANOSECONDS_PER_DAY} AS INTEGER) AS lead_time_days,
      model,
      AVG(value) AS value,
      COUNT(DISTINCT station_id) FILTER (WHERE value IS NOT NULL) AS stations
    FROM '${STATS_URL}'
    WHERE variable = '${variable}'
      AND metric = '${key}'
      AND "window" IN (${encodedWindowValues(windowDays).join(",")})
      ${stationFilter}
    GROUP BY lead_time_days, model
    ORDER BY lead_time_days, model
  `);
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

const MODEL_TYPES = {
  point: "Point forecast",
  members: "Ensemble with individual members",
  mean: "Scored on the supplied ensemble mean",
};

export function renderModelsKey(details) {
  const list = element("dl");
  for (const model of MODELS) {
    const name = element("a", model.name);
    name.href = `/catalog/${model.catalog}/`;
    const description = [
      model.producer, MODEL_TYPES[model.type], model.domain, horizonText(model.hours),
      ...(model.stationTrained ? ["Station-trained", "Temperature only"] : []),
    ].join(" · ");
    const item = element("dd");
    item.append(name, element("span", description));
    list.append(element("dt", model.short), item);
  }
  details.append(list);
}

function tags(model) {
  return [
    model.type === "point" ? "Point" : model.type === "members" ? "Ensemble" :
      model.type === "mean" ? "Mean" : "Unclassified",
    ...(isRegional(model) ? ["Regional"] : []),
    ...(model.stationTrained ? ["Station-trained"] : []),
  ].join(" · ");
}

function stationCount(stations) {
  return `${stations} ${stations === 1 ? "station" : "stations"}`;
}

function fitRateTicks(track, { left, right }) {
  const labels = [...track.querySelectorAll('[aria-label="x-axis tick label"] text')];
  const candidates = labels.map((label) => ({
    bounds: label.getBoundingClientRect(),
    value: Number(label.textContent),
  })).sort((a, b) => a.bounds.right - b.bounds.right);
  const ticks = [];
  let nextLeft = left + 1;
  // Picking the first label to end leaves the most room for the rest.
  for (const { bounds, value } of candidates) {
    if (bounds.left < nextLeft || bounds.right > right - 1) continue;
    ticks.push(value);
    nextLeft = bounds.right + 2;
  }
  return ticks.length < labels.length ? ticks : null;
}

function plotTrack(Plot, track, models, rule, unit, title, rowHeights) {
  const bounds = track.getBoundingClientRect();
  const { width } = bounds;
  if (width === 0) return;
  let offset = 0;
  const scores = models.flatMap((model, row) => {
    const height = rowHeights[row];
    const center = offset + height / 2;
    offset += height;
    return model.selected.state === "score"
      ? [{ row: center, value: model.selected.value, hollow: model.stationTrained }]
      : [];
  });
  const positions = scores.map(({ value }) => value);
  if (rule !== null) positions.push(rule);
  const min = Math.min(...positions);
  const max = Math.max(...positions);
  const pad = (max - min) * 0.06 || Math.abs(min) * 0.02 || 0.01;
  const height = 30 + offset;
  if (!Number.isFinite(min)) {
    // The HTML rows still identify the missing scores at this lead.
    const placeholder = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    placeholder.setAttribute("role", "img");
    placeholder.setAttribute("aria-label", title);
    placeholder.setAttribute("width", String(width));
    placeholder.setAttribute("height", String(height));
    track.replaceChildren(placeholder);
    return;
  }
  const compact = width < 180;
  const rate = unit === "mm/s";
  const tickFormat = rate ? (value) => {
    const decimal = String(value);
    const exponential = value.toExponential();
    return compact && exponential.length < decimal.length ? exponential : decimal;
  } : undefined;
  const tickCount = compact ? 2 : width < 360 ? 4 : 6;
  const options = {
    width, height, marginTop: 30, marginBottom: 0, marginLeft: 13, marginRight: 13,
    ariaLabel: title,
    x: {
      axis: "top", label: null, domain: [min - pad, max + pad], grid: true,
      ticks: rate ? Math.max(5, tickCount) : tickCount,
      tickFormat,
    },
    y: { axis: null, domain: [offset || 1, 0] },
    marks: [
      Plot.ruleX(rule === null ? [] : [rule], {
        stroke: "var(--border-muted-color)", strokeDasharray: "3,3",
      }),
      Plot.dot(scores, {
        x: "value", y: "row", r: 4,
        fill: ({ hollow }) => hollow ? "var(--bg-color)" : "currentColor",
        stroke: "currentColor", strokeWidth: 1.5,
      }),
    ],
  };
  track.replaceChildren(Plot.plot(options));
  // Fit the actual labels and pass the retained tick values back to Plot so the
  // ticks and grid use the same positions on the original scale.
  const ticks = rate ? fitRateTicks(track, bounds) : null;
  if (ticks) {
    options.x.ticks = ticks;
    track.replaceChildren(Plot.plot(options));
  }
}

function buildPlotRows(list, models, unit, reference, showDifference) {
  list.replaceChildren(...models.map((model) => {
    const row = element("li");
    row.dataset.model = model.name;
    row.title = `${model.name} · ${tags(model)}`;
    const label = element("div");
    label.append(element("span", model.selected.rank ?? "–"), element("strong", model.short));
    label.append(element("small", tags(model)));
    const numbers = element("div");
    const score = model.selected;
    if (score.state === "score") {
      numbers.append(element("span", formatScore(score.value, unit)));
      if (showDifference) {
        numbers.append(element("span", model.name === reference ? "ref." : formatDifference(score.difference, unit)));
      }
      const count = element("small", stationCount(score.stations));
      if (score.lowCoverage) {
        count.dataset.lowCoverage = "";
        count.title = "Under 97% of the highest station count at this lead";
        count.append(" ↓");
      }
      numbers.append(count);
    } else {
      numbers.append(element("span", "No score"));
    }
    row.append(label, numbers);
    return row;
  }));
}

function buildTableRows(body, models, leads, selectedLead, mode, unit) {
  const hadFocus = body.contains(document.activeElement);
  const previous = body.querySelector('th[tabindex="0"]')?.closest("tr").dataset.model;
  body.replaceChildren(...models.map((model) => {
    const row = element("tr");
    row.dataset.model = model.name;
    const name = element("th", model.short);
    name.scope = "row";
    name.tabIndex = -1;
    name.title = model.name;
    row.append(name);
    for (const lead of leads) {
      const score = model.cells.get(lead);
      const cell = element("td");
      if (lead === selectedLead) cell.dataset.selected = "";
      if (score.state !== "score") {
        cell.textContent = score.state === "horizon" ? "—" : "·";
        cell.title = score.state === "horizon" ? "Beyond forecast horizon" : "No score";
      } else {
        const value = formatScore(score.value, unit);
        if (mode === "rank") cell.textContent = score.rank;
        else if (mode === "difference") {
          cell.textContent = score.difference === null ? "·" : formatDifference(score.difference, unit);
        } else cell.textContent = value;
        const note = mode === "difference" && score.difference === null ? "Reference unavailable. " : "";
        const coverage = score.lowCoverage ? " · lower coverage" : "";
        cell.title = `${note}${value}${unit ? " " + unit : ""} · ${stationCount(score.stations)}${coverage} · rank ${score.rank}${score.rank === 1 ? " (best)" : ""}`;
        if (score.rank === 1) cell.dataset.best = "";
      }
      row.append(cell);
    }
    return row;
  }));
  const active = [...body.rows].find((row) => row.dataset.model === previous) ?? body.rows[0];
  if (active) {
    active.cells[0].tabIndex = 0;
    if (hadFocus) active.cells[0].focus({ preventScroll: true });
  }
}

function connectModelKeys(body) {
  body.addEventListener("focusin", ({ target }) => {
    const previous = body.querySelector('th[tabindex="0"]');
    if (previous) previous.tabIndex = -1;
    target.tabIndex = 0;
  });
  body.addEventListener("keydown", (event) => {
    const index = event.target.parentElement.sectionRowIndex;
    const next = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: body.rows.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    body.rows[next]?.cells[0].focus();
  });
}

function selectControl(name, options) {
  const select = element("select");
  select.append(...options.map(([label, value]) => new Option(label, value)));
  const label = element("label", name);
  label.append(select);
  return { label, select };
}

function filterControl(name, checked, change) {
  const input = element("input");
  input.type = "checkbox";
  input.checked = checked;
  input.addEventListener("change", () => change(input.checked));
  const label = element("label");
  label.append(input, name);
  return label;
}

function leadButton(name, label = name) {
  const button = element("button", label);
  button.type = "button";
  button.setAttribute("aria-label", name);
  return button;
}

function connectHighlight(section) {
  let hovered;
  let focused;
  function highlight() {
    for (const row of section.querySelectorAll("[data-model]")) {
      row.toggleAttribute("data-highlighted", row.dataset.model === (hovered ?? focused));
    }
  }
  for (const [enter, leave, set] of [
    ["pointerover", "pointerout", (model) => { hovered = model; }],
    ["focusin", "focusout", (model) => { focused = model; }],
  ]) {
    section.addEventListener(enter, (event) => {
      set(event.target.closest("[data-model]")?.dataset.model);
      highlight();
    });
    section.addEventListener(leave, (event) => {
      set(event.relatedTarget instanceof Element ?
        event.relatedTarget.closest("[data-model]")?.dataset.model : undefined);
      highlight();
    });
  }
}

function referenceMessage(model, comparison, options, settings, scoredModels) {
  const name = `${model.short} reference`;
  if (comparison.rule !== null) return `Differences from ${model.short}.`;
  if (!supportsMetric(model, options.metric)) return `${name} cannot be scored for CRPS.`;
  const filter = hiddenByFilter(model, settings);
  if (filter) return `${name} hidden by the ${filter} filter.`;
  const domain = domainExclusion(model, options);
  if (domain) return `${name} outside the scoring domain because ${domain}.`;
  if (!scoredModels.has(model.name)) return `${name} has no ${options.metric} scores for this window and location.`;
  const selected = comparison.models.find(({ name }) => name === model.name)?.selected;
  if (selected?.state === "horizon") {
    return `${name} unavailable at this lead (beyond its ${horizonText(model.hours)} forecast horizon).`;
  }
  return `${name} unavailable at this lead.`;
}

function mountComparison(container, Plot, rows, options, settings, label) {
  const cfg = METRIC_CONFIG[options.metric];
  const unit = scoreUnit(cfg, options.variable);
  const target = cfg.better === "target";
  const title = unit ? `${label} (${unit})` : label;
  const leads = comparisonLeads(rows);
  if (!leads.includes(settings.lead)) settings.lead = leads.at(-1);

  const section = element("section");
  section.className = "scorecard-comparison";
  section.setAttribute("aria-label", `${VAR_LABELS[options.variable]} forecast comparison`);

  const controls = element("div");
  controls.className = "scorecard-controls";
  const previous = leadButton("Previous day", "‹");
  const next = leadButton("Next day", "›");
  const day = element("output");
  const stepper = element("div");
  stepper.setAttribute("role", "group");
  stepper.setAttribute("aria-label", "Lead day");
  stepper.append(previous, day, next);
  controls.append(stepper);

  const referenceControl = target ? null : selectControl("Reference", []);
  const scoredModels = new Set(rows.filter(({ value }) => Number.isFinite(value)).map(({ model }) => model));
  if (referenceControl) {
    referenceControl.select.addEventListener("change", () => {
      settings.reference = referenceControl.select.value;
      draw();
    });
    controls.append(referenceControl.label);
  }
  controls.append(
    filterControl("Regional models", settings.regional, (checked) => {
      settings.regional = checked;
      draw();
    }),
    filterControl("Station-trained models", settings.stationTrained, (checked) => {
      settings.stationTrained = checked;
      draw();
    }),
  );

  const figure = element("figure");
  const caption = element("figcaption");
  const plot = element("div");
  plot.className = "scorecard-dot-plot";
  const track = element("div");
  const plotRows = element("ol");
  plotRows.setAttribute("role", "list");
  plotRows.setAttribute("aria-label", "Ranked models");
  plot.append(track, plotRows);
  const notes = element("ul");
  figure.append(caption, plot, notes);

  const viewOptions = [["Scores", "score"], ["Ranks", "rank"]];
  if (!target) viewOptions.splice(1, 0, ["Differences", "difference"]);
  const view = selectControl("Table view", viewOptions);
  const tableControls = element("div");
  tableControls.className = "scorecard-controls";
  tableControls.append(view.label);
  const table = element("table");
  table.setAttribute("aria-label", `${label} by lead day`);
  const scroller = element("div");
  scroller.className = "scorecard-leads";
  scroller.append(table);
  const header = table.createTHead().insertRow();
  const corner = element("th", "Model");
  corner.scope = "col";
  header.append(corner);
  const body = table.createTBody();
  connectModelKeys(body);
  const headers = new Map(leads.map((lead) => {
    const button = leadButton(`Day ${lead}`, lead);
    const cell = element("th");
    cell.scope = "col";
    cell.append(button);
    header.append(cell);
    button.addEventListener("click", () => selectLead(lead));
    button.addEventListener("keydown", (event) => {
      const index = leads.indexOf(lead);
      const move = {
        ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: leads.length - 1,
      }[event.key];
      if (move === undefined) return;
      event.preventDefault();
      if (leads[move] === undefined) return;
      selectLead(leads[move]);
      headers.get(leads[move]).focus({ preventScroll: true });
    });
    return [lead, button];
  }));
  const tableNote = element("small");
  section.append(controls, figure, tableControls, scroller, tableNote);

  let shownModels = [];
  let rule = null;
  let modelRows = [];
  const drawTrack = () => plotTrack(
    Plot, track, modelRows, rule, unit, title,
    [...plotRows.children].map((row) => row.getBoundingClientRect().height),
  );
  const drawTable = () => {
    const mode = settings.mode === "difference" && target
      ? (container.clientWidth < 540 ? "rank" : "score")
      : settings.mode ?? (container.clientWidth < 540 ? "rank" : "score");
    view.select.value = mode;
    table.dataset.view = mode;
    buildTableRows(body, shownModels, leads, settings.lead, mode, unit);
    const rankNote = mode === "rank" ? " Ranks are among models with scores at each lead." : "";
    const differenceNote = mode === "difference" ? " A dot also marks an unavailable reference." : "";
    tableNote.textContent = `Bold marks the best score at each lead. — Beyond horizon. · No score.${rankNote}${differenceNote}`;
  };
  view.select.addEventListener("change", () => {
    settings.mode = view.select.value;
    drawTable();
  });

  function draw() {
    const { lead, reference } = settings;
    const comparison = compareForecasts(rows, { ...options, ...settings });
    shownModels = comparison.models;
    modelRows = shownModels.filter((model) => model.selected.state !== "horizon");
    rule = comparison.rule;
    if (referenceControl) {
      const choices = shownModels.filter(({ name }) => scoredModels.has(name))
        .sort((a, b) => a.short.localeCompare(b.short))
        .map(({ short, name }) => new Option(short, name));
      if (!choices.some(({ value }) => value === reference)) {
        const unavailable = new Option(`${modelInfo(reference).short} (unavailable)`, reference);
        unavailable.disabled = true;
        choices.unshift(unavailable);
      }
      referenceControl.select.replaceChildren(...choices);
      referenceControl.select.value = reference;
    }
    day.textContent = `Day ${lead}`;
    previous.setAttribute("aria-disabled", String(lead === leads[0]));
    next.setAttribute("aria-disabled", String(lead === leads.at(-1)));
    for (const [value, button] of headers) {
      button.tabIndex = value === lead ? 0 : -1;
      button.setAttribute("aria-pressed", String(value === lead));
      button.parentElement.toggleAttribute("data-selected", value === lead);
    }
    const direction = cfg.better === "lower" ? "Lower is better." : "Higher is better.";
    const rankNote = target ? `Closest to the target of ${cfg.refValue} ranks first.` :
      `${direction} ${referenceMessage(modelInfo(reference), comparison, options, settings, scoredModels)}`;
    caption.replaceChildren(
      element("strong", `${title} · ${lead * 24}–${(lead + 1) * 24} hours`),
      element("span", rankNote),
    );

    const messages = [];
    if (modelRows.every((model) => model.selected.state !== "score")) messages.push("No scores for the selected lead.");
    if (options.scope !== "station" && modelRows.some((model) => model.selected.state === "score")) {
      messages.push("Each score averages the stations shown for that model. Station sets can differ. ↓ marks coverage under 97% of the highest station count at this lead.");
    }
    if (comparison.outOfDomain.length) {
      messages.push(`Outside the scoring domain: ${comparison.outOfDomain
        .map((model) => `${model.short} (${model.reason})`).join(", ")}.`);
    }
    const beyond = shownModels.filter((model) => model.selected.state === "horizon");
    if (beyond.length) {
      messages.push(`Beyond forecast horizon: ${beyond.map((model) => `${model.short} (${horizonText(model.hours)})`).join(", ")}.`);
    }
    if (comparison.excluded.length) {
      messages.push(`CRPS requires individual ensemble members. Excluded models: ${comparison.excluded.map((model) => model.short).join(", ")}.`);
    }
    notes.replaceChildren(...messages.map((message) => element("li", message)));

    buildPlotRows(plotRows, modelRows, unit, reference, !target && rule !== null);
    drawTrack();
    drawTable();
  }

  function selectLead(lead) {
    if (lead === undefined || settings.lead === lead) return;
    settings.lead = lead;
    draw();
    // Bring the selected header into view within the table's scroller.
    const button = headers.get(lead);
    const bounds = scroller.getBoundingClientRect();
    const left = corner.getBoundingClientRect().right;
    const selected = button.getBoundingClientRect();
    if (selected.right > bounds.right) scroller.scrollLeft += selected.right - bounds.right;
    if (selected.left < left) scroller.scrollLeft -= left - selected.left;
  }

  previous.addEventListener("click", () => selectLead(leads[leads.indexOf(settings.lead) - 1]));
  next.addEventListener("click", () => selectLead(leads[leads.indexOf(settings.lead) + 1]));
  connectHighlight(section);
  container.replaceChildren(section);
  draw();

  let width = track.clientWidth;
  let height = plotRows.clientHeight;
  let compact = container.clientWidth < 540;
  const resize = new ResizeObserver(() => {
    if (track.clientWidth !== width || plotRows.clientHeight !== height) {
      width = track.clientWidth;
      height = plotRows.clientHeight;
      drawTrack();
    }
    if (compact !== (container.clientWidth < 540)) {
      compact = container.clientWidth < 540;
      if (!settings.mode || (target && settings.mode === "difference")) drawTable();
    }
  });
  resize.observe(plotRows);
  return resize;
}

const renderState = new WeakMap();

export async function renderMetric(container, {
  variable, metric, series = "raw", stationIds, windowDays, scope = "country", stateAbbr, latitude, longitude,
}) {
  metric ??= defaultMetric(variable);
  if (!metricsFor(variable).includes(metric)) metric = defaultMetric(variable);
  if (!canCalibrate(variable, metric)) series = "raw";
  const label = metricLabel(metric, series);
  const context = {
    variable, metric: metricKey(variable, metric, series), windowDays, stations: stationIds?.length ?? "all",
  };

  const previous = renderState.get(container);
  previous?.resize?.disconnect();
  const state = {
    settings: previous?.settings ?? {
      lead: 1, reference: DEFAULT_REFERENCE, regional: true, stationTrained: true, mode: null,
    },
  };
  renderState.set(container, state);

  const noData = `No ${label} data for the last ${windowDays} days.`;
  if (stationIds?.length === 0) {
    showStatus(container, METRIC_HEIGHT, noData);
    return;
  }

  showStatus(container, METRIC_HEIGHT, "Loading…");
  try {
    const options = { variable, metric, series, stationIds, windowDays, scope, stateAbbr, latitude, longitude };
    const rows = await metricRows(options);
    if (renderState.get(container) !== state) return;
    reportUnknownModels(rows, context);

    const data = rows.filter(({ model }) =>
      modelCoversRegion(model, options) && supportsMetric(modelInfo(model), metric),
    );
    if (data.length === 0) {
      const published = await windowIsPublished(windowDays, context);
      if (renderState.get(container) !== state) return;
      showStatus(container, METRIC_HEIGHT, published ? noData : "There was an error loading this plot.");
      return;
    }
    if (!data.some(({ value }) => Number.isFinite(value))) {
      showStatus(container, METRIC_HEIGHT, `No ${label} scores for the last ${windowDays} days.`);
      return;
    }

    const Plot = await getPlot();
    if (renderState.get(container) !== state) return;
    state.resize = mountComparison(container, Plot, rows, options, state.settings, label);
  } catch (error) {
    if (renderState.get(container) !== state) return;
    captureError(error, { chart: "metric", ...context });
    showStatus(container, METRIC_HEIGHT, `Error loading the ${label} plot. Try reloading the page.`);
  }
}

// ── Observation timeseries ──────────────────────────────────────────────────

export async function renderObs(
  container,
  { station, variable, windowDays }
) {
  const varLabel = VAR_LABELS[variable] || variable;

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
    showStatus(
      container,
      OBS_HEIGHT,
      `Error loading the ${varLabel.toLowerCase()} observation plot. Try reloading the page.`
    );
  }
}
