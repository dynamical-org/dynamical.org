const { cleanLabel, coverageOptions, forecastMaximum, horizonLabel, parseGridSummary } = require("./model-pictograms.js");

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

function catalogDirectory(models) {
  const namedDomains = [];
  const byModel = {};
  const maxima = new Set();
  const spacingOptions = new Map();
  const notes = new Set();
  let hasAnalysis = false;
  let hasConditionalGrid = false;

  for (const { id, datasetGroups } of models) {
    const options = [];
    for (const [kind, rows] of Object.entries(datasetGroups)) {
      for (const { dataset } of rows) {
        const summary = cleanLabel(dataset.spatial_resolution);
        const grid = parseGridSummary(summary);
        const option = datasetOptions(dataset, kind, summary, grid);
        options.push(option);
        if (option.coverage) namedDomains.push(dataset);
        if (option.maxLead !== null) maxima.add(option.maxLead);
        if (option.reach === "analysis") hasAnalysis = true;
        if (option.grids.some(({ from }) => from !== undefined)) hasConditionalGrid = true;
        for (const spacing of grid.spacings) spacingOptions.set(spacing.label, spacing);
        for (const note of option.notes) notes.add(note);
      }
    }
    byModel[id] = options;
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

  return { byModel, coverage, reach, grid, notes: [...notes], hasConditionalGrid };
}

module.exports = { catalogDirectory };
