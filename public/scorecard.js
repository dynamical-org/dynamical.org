// Client-side scorecard charts: DuckDB-WASM for parquet queries, Observable Plot for rendering.

export const STATS_URL = "https://assets.dynamical.org/scorecard/statistics.parquet";
const ASOS_BASE = "https://data.source.coop/dynamical/asos-parquet";

// Published names in producer and family order. Keep the production colors
// fixed. The horizon describes the end of the last complete daily bin.
const MODELS = new Map([
  ["NOAA GFS", { short: "GFS", color: "#56B4E9", hours: 384 }],
  ["NOAA GEFS", { short: "GEFS", color: "#0173B2", hours: 840, members: true }],
  ["NOAA HRRR", { short: "HRRR", color: "#DE8F05", hours: 48 }],
  ["NOAA RRFS, virtual", { short: "RRFS", color: "#E15759", hours: 84 }],
  ["NOAA RRFS ENS, virtual", { short: "RRFS ENS", color: "#9E1B32", hours: 60, members: true }],
  ["NOAA REFS, virtual", { short: "REFS", color: "#76B7B2", hours: 60 }],
  ["ECMWF IFS ENS", { short: "IFS ENS", color: "#029E73", hours: 360, members: true }],
  ["ECMWF AIFS Single", { short: "AIFS", color: "#D55E00", hours: 360 }],
  ["ECMWF AIFS ENS", { short: "AIFS ENS", color: "#CC79A7", hours: 360, members: true }],
  ["ECCC HRDPS", { short: "HRDPS", color: "#CA9161", hours: 48 }],
  ["Google WeatherNext 2, virtual", { short: "WN2", color: "#F0E442", hours: 360, members: true }],
  ["Google WeatherNext 3, 15 day, 0.1 degree, virtual", { short: "WN3", color: "#7B68EE", hours: 360 }],
  ["Google WeatherNext 3, 15 day, 0.05 degree, station-trained, virtual", { short: "WN3 stn", color: "#808000", hours: 360 }],
  ["Google WeatherNext 3, 48 hour, 0.1 degree, virtual", { short: "WN3 48h", color: "#767676", hours: 48 }],
  ["Google WeatherNext 3, 48 hour, 0.05 degree, station-trained, virtual", { short: "WN3 48h stn", color: "#8C564B", hours: 48 }],
]);
export const MODEL_STYLE = new Map([...MODELS].map(([name, { color }]) => [name, color]));
const MODEL_ORDER = new Map([...MODELS.keys()].map((name, i) => [name, i]));
const REFERENCE_MODEL = "ECMWF IFS ENS";
const HRDPS = "ECCC HRDPS";
const OVERVIEW_DEFAULTS = ["NOAA GFS", REFERENCE_MODEL, "ECMWF AIFS ENS", "NOAA HRRR"];
const CRPS_DEFAULTS = ["NOAA GEFS", REFERENCE_MODEL, "ECMWF AIFS ENS"];
const OBS_COLORS = { temperature_2m: "#591e71", precipitation_surface: "#253494" };
const VAR_LABELS = { temperature_2m: "Temperature", precipitation_surface: "Precipitation" };
const CHART_MARGINS = { marginLeft: 60, marginBottom: 30, marginRight: 20 };
const METRIC_HEIGHT = 252;
const OBS_HEIGHT = 300;
const PLOT_INSETS = { marginTop: 23, marginBottom: 10 };

// Whole state boundaries, not station counts: us-atlas@3 states-10m checked
// against the HRDPS rotated grid on 2026-09-21, without an edge tolerance.
const HRDPS_STATES = new Set([
  "CT", "DC", "DE", "IA", "ID", "IN", "MA", "MD", "ME", "MI", "MN", "MT",
  "ND", "NH", "NJ", "NY", "OH", "OR", "PA", "RI", "SD", "VA", "VT", "WA",
  "WI", "WV",
]);

export function modelCoversRegion(model, { scope = "country", stateAbbr } = {}) {
  if (model !== "ECCC HRDPS" && model !== "ECCC HRDPS (bc)") return true;
  return scope === "station" || (scope === "state" && HRDPS_STATES.has(stateAbbr));
}

// The parquet names a model after its dataset, so a virtual product arrives as
// "Google WeatherNext 2, virtual". The legend drops the access pattern; the
// color domain keeps the full name so series stay distinct.
export function legendLabel(model) {
  return model.replace(/, virtual(?=( \(bc\))?$)/, "");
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

// The perfect score, including 1 for skill scores whose no-skill score is 0.
export const METRIC_CONFIG = {
  RMSE:          { label: "RMSE",           unitType: "standard", perfect: 0, better: "lower" },
  MAE:           { label: "MAE",            unitType: "standard", perfect: 0, better: "lower" },
  Bias:          { label: "Bias",           unitType: "standard", perfect: 0, better: "target" },
  CRPS:          { label: "CRPS",           unitType: "standard", perfect: 0, better: "lower" },
  ETS:           { label: "ETS",            unitType: "unitless", perfect: 1, better: "higher" },
  FrequencyBias: { label: "Frequency Bias", unitType: "unitless", perfect: 1, better: "target" },
  HSS:           { label: "HSS",            unitType: "unitless", perfect: 1, better: "higher" },
  FSS:           { label: "FSS",            unitType: "unitless", perfect: 1, better: "higher" },
};

export const VARIABLE_METRICS = {
  temperature_2m: ["RMSE", "MAE", "Bias", "CRPS"],
  precipitation_surface: ["MAE", "Bias", "CRPS", "ETS", "FrequencyBias", "HSS", "FSS"],
};

export const DEFAULT_METRIC = { temperature_2m: "RMSE", precipitation_surface: "ETS" };
const CALIBRATED_METRICS = new Set(["RMSE", "MAE", "CRPS"]);

function canCalibrate(variable, metric) {
  return variable === "temperature_2m" && CALIBRATED_METRICS.has(metric);
}

export function metricSelection(variable, choice = "") {
  const [metric, suffix, ...rest] = choice.split("_");
  if (!rest.length && VARIABLE_METRICS[variable]?.includes(metric)) {
    if (suffix === undefined) return { metric, series: "raw" };
    if (suffix === "bc" && canCalibrate(variable, metric)) return { metric, series: "calibrated" };
  }
  return { metric: DEFAULT_METRIC[variable] ?? "RMSE", series: "raw" };
}

function metricLabel(metric, series) {
  const { label } = METRIC_CONFIG[metric];
  return series === "calibrated" ? `${label} (model-calibrated)` : label;
}

export function populateMetricSelect(select, variable) {
  const options = VARIABLE_METRICS[variable].flatMap((metric) => {
    const raw = new Option(metricLabel(metric, "raw"), metric);
    if (!canCalibrate(variable, metric)) return [raw];
    return [raw, new Option(metricLabel(metric, "calibrated"), `${metric}_bc`)];
  });
  select.replaceChildren(...options);
  select.value = DEFAULT_METRIC[variable];
}

function compareModels(a, b) {
  return (MODEL_ORDER.get(a) ?? MODELS.size) - (MODEL_ORDER.get(b) ?? MODELS.size) ||
    a.localeCompare(b);
}

function shortName(model) {
  return MODELS.get(model)?.short ?? legendLabel(model);
}

function modelColor(model) {
  if (MODEL_STYLE.has(model)) return MODEL_STYLE.get(model);
  // A name-derived color stays put across pages, metrics and switch changes.
  let hash = 2166136261;
  for (const character of model) hash = Math.imul(hash ^ character.codePointAt(0), 16777619);
  return `hsl(${(hash >>> 0) % 360}, 48%, 48%)`;
}

export function modelColors(models) {
  const domain = [...new Set(models)].sort(compareModels);
  return { domain, range: domain.map(modelColor) };
}

export function defaultOverviewModels(metric) {
  return new Set(metric === "CRPS" ? CRPS_DEFAULTS : OVERVIEW_DEFAULTS);
}

export function eligibleScores(rows, metric, region) {
  return rows.filter(({ model }) => modelCoversRegion(model, region) &&
    (metric !== "CRPS" || MODELS.get(model)?.members));
}

export function scoreDistance(value, cfg) {
  if (!Number.isFinite(value)) return Infinity;
  switch (cfg.better) {
    case "lower": return value;
    case "higher": return -value;
    case "target": return Math.abs(value - cfg.perfect);
    default: throw new Error(`unknown metric direction: ${cfg.better}`);
  }
}

export function dailyScores(rows, lead, cfg) {
  return rows.filter((row) => row.lead_time_days === lead && Number.isFinite(row.value))
    .sort((a, b) => scoreDistance(a.value, cfg) - scoreDistance(b.value, cfg) ||
      compareModels(a.model, b.model));
}

function formatTick(value) {
  return Number(value.toPrecision(3)).toString();
}

export function scoreScale(rows, perfect) {
  const values = rows.map(({ value }) => value).filter(Number.isFinite);
  const domain = [Math.min(0, perfect, ...values), Math.max(0, perfect, ...values)];
  if (domain[0] === domain[1]) domain[1] = 1;
  const targetStep = (domain[1] - domain[0]) / 5;
  const magnitude = 10 ** Math.floor(Math.log10(targetStep));
  const step = [1, 2, 2.5, 5, 10].find((factor) => factor * magnitude >= targetStep) * magnitude;
  const anchors = new Set([perfect]);
  const plotHeight = METRIC_HEIGHT - PLOT_INSETS.marginTop - PLOT_INSETS.marginBottom;
  // Give the perfect score priority when the zero label would overlap it.
  // A baseline is still drawn at zero, independently of the axis ticks.
  if (Math.abs(perfect) / (domain[1] - domain[0]) * plotHeight >= 16) anchors.add(0);
  for (let i = Math.ceil(domain[0] / step); i <= Math.floor(domain[1] / step); i++) {
    const tick = Number((i * step).toPrecision(12));
    if (tick !== 0 && tick >= domain[0] && tick <= domain[1] &&
        Math.abs(tick - perfect) > step * 0.4) anchors.add(tick);
  }
  return { domain, ticks: [...anchors].sort((a, b) => a - b) };
}

// Loading, empty, and error states all render as a message sized to the chart's
// own footprint (styled by `.scorecard-chart > p` in main.css) so a chart that
// never arrives leaves a labelled gap instead of a single line of text.
function showStatus(container, height, message) {
  container.style.setProperty("--chart-height", `${height}px`);
  const p = document.createElement("p");
  p.setAttribute("role", "status");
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

// ── Metric bar chart ────────────────────────────────────────────────────────

// An empty result is ordinary: a station that was offline for the whole lookback
// has no rows for it. What is not ordinary is the requested window being absent
// from the file altogether, because the WHERE clause reaches it by dividing a
// duration column by a fixed constant. When the publishing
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

const SLOT_FRACTION = 0.8;
const SCORE_DIRECTION = {
  lower: "Lower is better",
  higher: "Higher is better",
  target: "Closer to the perfect score is better",
};

function element(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(text, label) {
  const node = element("button", text);
  node.type = "button";
  node.setAttribute("aria-label", label);
  return node;
}

function labeledFigure(name) {
  const figure = element("figure");
  figure.className = "scorecard-comparison";
  figure.setAttribute("aria-label", name);
  return figure;
}

// Keep the y-axis out of the horizontal scroller. The two plots share the
// exact y domain, height and vertical margins so the axis and rules line up.
function scoreTrack(Plot, { domain, ticks }, label) {
  const track = element("div");
  track.className = "scorecard-track";
  const axisWidth = Math.max(...ticks.map((tick) => formatTick(tick).length)) * 8 + 10;
  const y = { axis: null, domain };
  const axis = Plot.plot({
    ...PLOT_INSETS, width: axisWidth, height: METRIC_HEIGHT, marginLeft: axisWidth - 1, marginRight: 0, y,
    marks: [Plot.axisY({ ticks, tickFormat: formatTick, tickSize: 4, tickPadding: 4, fontSize: 12 })],
  });
  axis.setAttribute("aria-label", `${label} axis`);
  const scroller = element("div");
  scroller.setAttribute("role", "region");
  scroller.setAttribute("aria-label", label);
  scroller.tabIndex = 0;
  const content = element("div");
  const drawing = element("div");
  content.append(drawing);
  scroller.append(content);
  track.append(axis, scroller);

  function draw(columns, minColumn, marks) {
    const viewWidth = scroller.clientWidth;
    const visibleColumns = Math.floor(viewWidth / minColumn);
    const width = visibleColumns > 0
      ? viewWidth * Math.max(1, columns / visibleColumns)
      : columns * minColumn;
    content.style.width = `${width}px`;
    content.style.setProperty("--columns", columns);
    const plot = Plot.plot({
      ...PLOT_INSETS, width, height: METRIC_HEIGHT, marginLeft: 0, marginRight: 0,
      x: { axis: null, domain: [0, columns] }, y, marks,
    });
    drawing.replaceChildren(plot);
    return plot;
  }

  return { track, scroller, content, drawing, draw };
}

function scoreRules(Plot, ticks, perfect) {
  return [
    Plot.ruleY(ticks.filter((tick) => tick !== 0 && tick !== perfect), { strokeOpacity: 0.12 }),
    Plot.ruleY([0], { strokeOpacity: 0.5 }),
    ...(perfect === 0 ? [] : [Plot.ruleY([perfect], { strokeOpacity: 0.5 })]),
  ];
}

function formatScore(value) {
  return value.toPrecision(3);
}

function stationCount(stations) {
  return `${stations.toLocaleString("en-US")} ${stations === 1 ? "station" : "stations"}`;
}

function mountComparison(container, Plot, rows, options, preferences) {
  const { metric, variable, scope, label, unclassified } = options;
  const cfg = METRIC_CONFIG[metric];
  const unit = cfg.unitType === "unitless" ? "" : variable === "temperature_2m" ? "°C" : "mm/s";
  const scale = scoreScale(rows, cfg.perfect);
  const { domain: models } = modelColors(rows.map(({ model }) => model));
  const values = rows.filter(({ value }) => Number.isFinite(value));
  const leads = [...new Set(rows.map(({ lead_time_days }) => lead_time_days))].sort((a, b) => a - b);
  const leadIndexes = new Map(leads.map((lead, i) => [lead, i]));
  const choiceGroup = metric === "CRPS" ? "CRPS" : "other";
  const selected = preferences.models[choiceGroup] ??= defaultOverviewModels(metric);
  let day = leads.reduce((nearest, lead) =>
    Math.abs(lead - preferences.lead) < Math.abs(nearest - preferences.lead) ? lead : nearest,
  );

  const overview = labeledFigure("Model scores by forecast day");
  const overviewHeader = element("figcaption");
  const measurement = unit ? `${label} [${unit}]` : label;
  overviewHeader.append(
    element("strong", measurement),
    element("small", `Perfect score ${cfg.perfect} · ${SCORE_DIRECTION[cfg.better]}`),
  );
  const key = element("div");
  key.className = "scorecard-models";
  key.setAttribute("role", "group");
  key.setAttribute("aria-label", "Models in overview");
  key.append(element("span", "Overview models"));
  for (const model of models) {
    const short = shortName(model);
    const full = legendLabel(model);
    const control = button(short, short === full ? short : `${short} (${full})`);
    control.setAttribute("aria-pressed", selected.has(model));
    control.style.setProperty("--model-color", modelColor(model));
    control.addEventListener("click", () => {
      if (selected.has(model)) selected.delete(model);
      else selected.add(model);
      control.setAttribute("aria-pressed", selected.has(model));
      drawOverview();
      revealDay();
    });
    key.append(control);
  }

  const overviewTrack = scoreTrack(Plot, scale, "Forecast day overview");
  const dayPicker = element("div");
  dayPicker.setAttribute("role", "group");
  dayPicker.setAttribute("aria-label", "Forecast day");
  const dayButtons = leads.map((lead) => {
    const control = button(String(lead), `Day ${lead}`);
    control.addEventListener("click", () => selectDay(lead));
    dayPicker.append(control);
    return control;
  });
  dayPicker.addEventListener("keydown", (event) => {
    const i = leadIndexes.get(day);
    const next = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: leads.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const clamped = Math.max(0, Math.min(leads.length - 1, next));
    selectDay(leads[clamped]);
    dayButtons[clamped].focus({ preventScroll: true });
  });
  overviewTrack.drawing.addEventListener("click", (event) => {
    const { left, width } = overviewTrack.drawing.getBoundingClientRect();
    const lead = leads[Math.floor((event.clientX - left) * leads.length / width)];
    if (lead !== undefined) selectDay(lead);
  });
  overviewTrack.content.append(dayPicker);

  const overviewNote = element("small");
  const names = element("details");
  const nameList = element("dl");
  for (const model of models) {
    if (shortName(model) === legendLabel(model)) continue;
    nameList.append(element("dt", shortName(model)), element("dd", legendLabel(model)));
  }
  names.append(element("summary", "Full model names"), nameList);
  overview.append(overviewHeader, key, overviewTrack.track, overviewNote);
  if (nameList.children.length) overview.append(names);

  const daily = labeledFigure("Daily comparison");
  const dailyHeader = element("figcaption");
  const stepper = element("div");
  const previous = button("‹", "Previous forecast day");
  const next = button("›", "Next forecast day");
  const dayLabel = element("output");
  previous.addEventListener("click", () => stepDay(-1));
  next.addEventListener("click", () => stepDay(1));
  stepper.append(previous, dayLabel, next);
  dailyHeader.append(element("strong", `Daily ${measurement}`), stepper);

  const dailyTrack = scoreTrack(Plot, scale, "Ranked models");
  const dailyNames = element("ol");
  dailyNames.setAttribute("role", "list");
  dailyNames.setAttribute("aria-label", "Model scores, best first");
  dailyTrack.content.append(dailyNames);
  const referenceKey = element("small");
  const dailyScroll = element("small", "Scroll for more models.");
  const missingNote = element("small");
  const dailyNote = element("small");
  const countNote = element("small", "Counts are the stations averaged for each score. Station sets can differ.");
  daily.append(dailyHeader, dailyTrack.track, referenceKey, dailyScroll, missingNote, dailyNote);
  if (scope !== "station") daily.append(countNote);
  if (metric === "CRPS") {
    overview.append(element("small", "CRPS compares ensembles scored with individual members."));
  }
  if (unclassified) overview.append(element("small", unclassified));
  container.replaceChildren(overview, daily);

  function stepDay(offset) {
    const lead = leads[leadIndexes.get(day) + offset];
    if (lead !== undefined) selectDay(lead);
  }

  function revealDay() {
    const { scroller } = overviewTrack;
    const view = scroller.getBoundingClientRect();
    const item = dayButtons[leadIndexes.get(day)].getBoundingClientRect();
    if (item.left < view.left) scroller.scrollLeft += item.left - view.left;
    else if (item.right > view.right) scroller.scrollLeft += Math.ceil(item.right - view.right);
  }

  function drawOverview() {
    const shown = models.filter((model) => selected.has(model));
    const slotWidth = SLOT_FRACTION / Math.max(1, shown.length);
    const slots = new Map(shown.map((model, i) => [model, i]));
    const plotRows = values.filter(({ model }) => slots.has(model)).map((row) => {
      const start = leadIndexes.get(row.lead_time_days) + (1 - SLOT_FRACTION) / 2 +
        slots.get(row.model) * slotWidth;
      return { ...row, x1: start + slotWidth * 0.08, x2: start + slotWidth * 0.92 };
    });
    const active = leadIndexes.get(day);
    const plot = overviewTrack.draw(leads.length, Math.max(44, shown.length * 12 + 12), [
      Plot.rect([{ x1: active, x2: active + 1 }], {
        x1: "x1", x2: "x2", fill: "currentColor", fillOpacity: 0.07,
      }),
      ...scoreRules(Plot, scale.ticks, cfg.perfect),
      Plot.ruleX(leads.slice(1).map((_, i) => i + 1), { strokeOpacity: 0.08 }),
      Plot.rectY(plotRows, {
        x1: "x1", x2: "x2", y1: 0, y2: "value", fill: (row) => modelColor(row.model),
        fillOpacity: 0.9,
        title: ({ model, value }) => `${legendLabel(model)}: ${formatScore(value)}`,
      }),
      // A true zero has no rectangle height. Retain its slot and put a short
      // mark on the baseline. Missing rows never get a mark.
      Plot.ruleY(plotRows.filter(({ value }) => value === 0), {
        x1: "x1", x2: "x2", y: "value", stroke: (row) => modelColor(row.model), strokeWidth: 2,
        title: ({ model }) => `${legendLabel(model)}: 0`,
      }),
    ]);
    plot.setAttribute("aria-label", `${measurement}, grouped model scores`);
    const instruction = shown.length
      ? "Select a forecast day in the chart or use the arrow keys."
      : "Switch on a model above to show its scores.";
    const { scroller } = overviewTrack;
    overviewNote.textContent = scroller.scrollWidth > scroller.clientWidth
      ? `${instruction} Scroll for more days.` : instruction;
    dayButtons.forEach((control, index) => {
      control.setAttribute("aria-pressed", index === active);
      control.tabIndex = index === active ? 0 : -1;
    });
  }

  function drawDaily() {
    const ranked = dailyScores(values, day, cfg);
    const reference = ranked.find(({ model }) => model === REFERENCE_MODEL);
    const scored = new Set(ranked.map(({ model }) => model));
    const expired = models.filter((model) => !scored.has(model) && (day + 1) * 24 > MODELS.get(model)?.hours);
    const available = models.filter((model) => !scored.has(model) && !expired.includes(model));
    const missing = [
      expired.length && `Past forecast horizon: ${expired.map(shortName).join(", ")}.`,
      available.length && `No score: ${available.map(shortName).join(", ")}.`,
      !modelCoversRegion(HRDPS, options) && metric !== "CRPS" && "HRDPS does not cover the whole area.",
    ].filter(Boolean);
    missingNote.textContent = missing.join(" ");
    missingNote.hidden = !missing.length;
    dailyNote.textContent = ranked.length ? "" : "No scores for this forecast day.";
    dailyNote.hidden = Boolean(ranked.length);
    dailyTrack.track.hidden = !ranked.length;
    countNote.hidden = !ranked.length;
    referenceKey.hidden = !reference;
    referenceKey.textContent = reference ? `IFS ENS reference · ${formatScore(reference.value)}` : "";
    if (!ranked.length) {
      dailyScroll.hidden = true;
      dailyNames.replaceChildren();
      dailyTrack.drawing.replaceChildren();
      return;
    }

    const rowsAtDay = ranked.map((row, i) => ({ ...row, x: i + 0.5 }));
    const minColumn = Math.max(50, ...ranked.map(({ value }) => formatScore(value).length * 7 + 8));
    const plot = dailyTrack.draw(ranked.length, minColumn, [
      ...scoreRules(Plot, scale.ticks, cfg.perfect),
      reference ? Plot.ruleY([reference.value], { strokeOpacity: 0.55, strokeDasharray: "3,3" }) : null,
      Plot.ruleX(rowsAtDay, { x: "x", y1: 0, y2: "value", strokeWidth: 5, strokeOpacity: 0.38 }),
      Plot.dot(rowsAtDay, { x: "x", y: "value", r: 2.8, fill: "currentColor" }),
      Plot.text(rowsAtDay, {
        x: "x", y: "value", text: ({ value }) => formatScore(value), dy: -10,
        fontSize: 12,
      }),
    ]);
    // The model labels also announce every numeric value and count in order.
    plot.setAttribute("aria-hidden", "true");
    dailyNames.replaceChildren(...ranked.map(({ model, value, stations }) => {
      const item = element("li");
      const short = shortName(model);
      const full = legendLabel(model);
      const identification = short === full ? "" : ` (${full})`;
      const score = `${formatScore(value)}${unit ? ` ${unit}` : ""}`;
      const count = scope === "station" ? "" : `. ${stationCount(stations)}`;
      const description = element("span", `${identification}: ${score}${count}`);
      description.className = "visually-hidden";
      item.append(element("strong", short), description);
      if (count) {
        const visibleCount = element("small", stations.toLocaleString("en-US"));
        visibleCount.setAttribute("aria-hidden", "true");
        item.append(visibleCount);
      }
      return item;
    }));
    const { scroller } = dailyTrack;
    dailyScroll.hidden = scroller.scrollWidth <= scroller.clientWidth;
  }

  function selectDay(lead) {
    day = lead;
    preferences.lead = day;
    drawOverview();
    drawDaily();
    setDayLabel();
    revealDay();
    dailyTrack.scroller.scrollLeft = 0;
  }

  function setDayLabel() {
    dayLabel.textContent = `Day ${day} · ${day * 24}–${(day + 1) * 24} hours`;
    previous.setAttribute("aria-disabled", day === leads[0]);
    next.setAttribute("aria-disabled", day === leads.at(-1));
  }

  drawOverview();
  drawDaily();
  setDayLabel();
  revealDay();
  let width = container.clientWidth;
  const resize = new ResizeObserver(() => {
    if (width === container.clientWidth) return;
    width = container.clientWidth;
    drawOverview();
    drawDaily();
    revealDay();
  });
  resize.observe(container);
  return resize;
}

const renderState = new WeakMap();

export async function renderMetric(
  container,
  { variable, metric: choice, stationIds, windowDays, scope = "country", stateAbbr }
) {
  const { metric, series } = metricSelection(variable, choice);
  const key = series === "calibrated" ? `${metric}_bc` : metric;
  const label = metricLabel(metric, series);
  const context = { variable, metric: key, windowDays, stations: stationIds?.length ?? "all" };

  const previous = renderState.get(container);
  previous?.resize?.disconnect();
  const state = { preferences: previous?.preferences ?? { lead: 1, models: {} } };
  renderState.set(container, state);
  const current = () => renderState.get(container) === state;
  const noData = `No ${label} data for the last ${windowDays} days.`;
  if (stationIds?.length === 0) {
    showStatus(container, METRIC_HEIGHT, noData);
    return;
  }

  showStatus(container, METRIC_HEIGHT, "Loading…");
  try {
    const ids = stationIds?.map((id) => `'${id.replaceAll("'", "''")}'`).join(",");
    const rows = await query(`
      SELECT
        CAST(lead_time / ${NANOSECONDS_PER_DAY} AS INTEGER) AS lead_time_days,
        model,
        AVG(value) FILTER (WHERE isfinite(value)) AS value,
        COUNT(DISTINCT station_id) FILTER (WHERE isfinite(value)) AS stations
      FROM '${STATS_URL}'
      WHERE variable = '${variable}'
        AND metric = '${key}'
        AND "window" IN (${encodedWindowValues(windowDays).join(",")})
        ${ids ? `AND station_id IN (${ids})` : ""}
      GROUP BY lead_time_days, model
      ORDER BY lead_time_days, model
    `);
    if (!current()) return;
    const unknown = metric === "CRPS"
      ? [...new Set(rows.map(({ model }) => model).filter((model) => !MODELS.has(model)))].sort()
      : [];
    const unclassified = unknown.length
      ? `Member scoring unconfirmed for ${unknown.map(shortName).join(", ")}.`
      : "";
    const options = { variable, metric, scope, stateAbbr, label, unclassified };
    const data = eligibleScores(rows, metric, options);
    if (!rows.length) {
      const published = await windowIsPublished(windowDays, context);
      if (current()) showStatus(container, METRIC_HEIGHT,
        published ? noData : "There was an error loading this plot.");
      return;
    }
    if (!data.some(({ value }) => Number.isFinite(value))) {
      const noScores = `No ${label} scores for the last ${windowDays} days.`;
      showStatus(container, METRIC_HEIGHT, unclassified ? `${noScores} ${unclassified}` : noScores);
      return;
    }

    const Plot = await getPlot();
    if (current()) state.resize = mountComparison(container, Plot, data, options, state.preferences);
  } catch (error) {
    captureError(error, { chart: "metric", ...context });
    if (!current()) return;
    showStatus(container, METRIC_HEIGHT, `Error loading the ${label} plot. Try reloading the page.`);
  }
}

// ── Observation timeseries ──────────────────────────────────────────────────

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
