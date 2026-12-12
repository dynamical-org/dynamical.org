const { cleanLabel, coverageOptions, forecastMaximum, horizonLabel, parseGridSummary } = require("./model-pictograms.js");

const DAY = 86400;
const REACH_BANDS = [
  { value: "short", label: "Short-range", bounds: "≤3 days", percent: 20 },
  { value: "medium", label: "Medium-range", bounds: ">3 to 16 days", percent: 55 },
  { value: "extended", label: "Extended-range", bounds: ">16 days", percent: 100 },
];
const GRID_BANDS = [
  { value: "fine", label: "Fine", bounds: "<0.1° or <10 km", gap: 7 },
  { value: "intermediate", label: "Intermediate", bounds: "0.1–0.25° or 10–25 km", gap: 14 },
  { value: "coarse", label: "Coarse", bounds: ">0.25° or >25 km", gap: 23 },
];

function reachBand(seconds) {
  if (seconds === null) return null;
  if (seconds <= 3 * DAY) return "short";
  return seconds <= 16 * DAY ? "medium" : "extended";
}

function spacingBand({ amount, unit }) {
  const [lower, upper] = unit === "°" ? [0.1, 0.25] : [10, 25];
  if (amount < lower) return "fine";
  return amount <= upper ? "intermediate" : "coarse";
}

// The collection payload identifies these configurations by model_id and has
// init_time and lead_time axes. The providers identify them as single forecasts.
// NOAA NBM v4.2 model inputs list one member each for GFS and HRRR:
// https://www.weather.gov/media/mdl/nbm/docs_v42/NBM_v4.2_Quantile_Mapped_Model_Inputs_for_Probabilistic_10m_Wind_Speeds_and_Wind_Gusts.pdf
// DWD's ICON Model Tutorial describes the deterministic ICON-EU nest:
// https://www.dwd.de/DE/leistungen/nwv_icon_tutorial/pdf_einzelbaende/icon_tutorial2024.pdf?__blob=publicationFile&v=3
const SINGLE_MODELS = new Set(["noaa-gfs", "noaa-hrrr", "dwd-icon-eu"]);

function forecastType(dataset, kind) {
  if (kind !== "forecast") return null;
  const axes = new Map(dataset.dimensions?.map((axis) => [axis.name, axis]));
  if (axes.has("ensemble_member")) return "members";

  const summary = [dataset.description, dataset.description_summary, dataset.description_details].join(" ");
  const ensembleStatistics = /\b(?:ensemble (?:means?|percentiles?|statistics|standard deviations?|spread|quantiles?)|from (?:the |an )?ensemble)\b/i.test(summary);
  if (axes.has("statistic") || ensembleStatistics) {
    return axes.get("statistic")?.values?.length && ensembleStatistics ? "statistics" : null;
  }

  // With no member or statistic axis, require a documented single configuration.
  if (!axes.has("init_time") || !axes.has("lead_time")) return null;
  if (/\b(?:ensemble|probabilistic)\b/i.test(summary)) return null;
  const singleDescription = /\b(?:this deterministic forecast|deterministic prediction system|produces a single forecast)\b/i;
  return SINGLE_MODELS.has(dataset.model_id)
    || singleDescription.test([summary, dataset.description_model].join(" ")) ? "single" : null;
}

function datasetOptions(dataset, kind, summary, { spacings, segments }) {
  const { id, spatial_domain, forecast_domain } = dataset;
  const coverage = cleanLabel(spatial_domain).toLowerCase();
  const maxLead = kind === "forecast" ? forecastMaximum(dataset) : null;
  const reach = maxLead !== null ? horizonLabel(maxLead).replace(/ /g, "-")
    : kind === "analysis" ? "analysis" : null;
  const grids = segments.length
    ? segments.map(({ start, end, spacing }) => ({
      value: spacing.label,
      from: start * 3600,
      through: end * 3600,
    }))
    : spacings.map(({ label }) => ({ value: label }));
  const notes = [];
  if (!coverage) notes.push("Spatial domain unavailable");
  if (kind === "forecast" && maxLead === null) {
    notes.push(cleanLabel(forecast_domain) || "Forecast reach unavailable");
  }
  if (kind === "other") notes.push("Forecast or analysis type unavailable");
  if (!grids.length) notes.push(summary || "Native grid spacing unavailable");
  return { id, coverage, reach, maxLead, grids, notes };
}

function indexOptions(option, dataset, kind, spacings) {
  const { coverage, reach, maxLead, grids, notes } = option;
  const type = forecastType(dataset, kind);
  return {
    kind, coverage, reach, maxLead,
    reachBand: reachBand(maxLead),
    forecastType: type,
    grids: grids.map((grid, index) => ({ ...grid, band: spacingBand(spacings[index]) })),
    notes: kind === "forecast" && !type ? [...notes, "Forecast type unavailable"] : notes,
  };
}

function catalogDirectory(models) {
  const namedDomains = [];
  const byModel = {};
  const indexByModel = {};
  const maxima = new Set();
  const spacingOptions = new Map();
  const notes = new Set();
  let hasAnalysis = false;
  let hasConditionalGrid = false;

  for (const { id, datasetGroups } of models) {
    const options = [];
    const grouped = [];
    for (const [kind, rows] of Object.entries(datasetGroups)) {
      for (const { dataset } of rows) {
        const summary = cleanLabel(dataset.spatial_resolution);
        const grid = parseGridSummary(summary);
        const option = datasetOptions(dataset, kind, summary, grid);
        options.push(option);
        grouped.push(indexOptions(option, dataset, kind, grid.spacings));
        if (option.coverage) namedDomains.push(dataset);
        if (option.maxLead !== null) maxima.add(option.maxLead);
        if (option.reach === "analysis") hasAnalysis = true;
        if (option.grids.some(({ from }) => from !== undefined)) hasConditionalGrid = true;
        for (const spacing of grid.spacings) spacingOptions.set(spacing.label, spacing);
        for (const note of option.notes) notes.add(note);
      }
    }
    byModel[id] = options;
    indexByModel[id] = grouped;
  }

  const longest = Math.max(1, ...maxima);
  const reach = [...maxima].sort((a, b) => a - b).map((seconds) => {
    const label = horizonLabel(seconds);
    return { value: label.replace(/ /g, "-"), label, percent: seconds / longest * 100 };
  });
  if (hasAnalysis) reach.push({ value: "analysis", label: "Analyses (no forecast lead)" });

  const coverage = coverageOptions(namedDomains).map(({ label, boxes }) => ({
    value: label.toLowerCase(),
    label,
    boxes,
  }));

  const grid = [...spacingOptions.values()]
    .sort((a, b) => a.unit.localeCompare(b.unit) || a.amount - b.amount)
    .map(({ amount, unit, label }) => {
      // Schematic distance between two marks, compared within each native unit.
      const reference = unit === "°" ? 0.3 : 3;
      return { value: label, label, gap: 3 + 18 * amount / (amount + reference) };
    });

  return {
    byModel, coverage, reach, grid,
    index: {
      byModel: indexByModel,
      coverage,
      reach: REACH_BANDS,
      grid: GRID_BANDS,
      notes: [...notes],
      hasConditionalGrid,
    },
  };
}

module.exports = { catalogDirectory, forecastType, reachBand, spacingBand };
