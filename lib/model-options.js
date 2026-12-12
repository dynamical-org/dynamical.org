const { coverageOptions } = require("./model-pictograms.js");

function modelOptions(model, directory) {
  const datasets = directory.byModel[model.id];
  if (!datasets.length) return null;

  const coverage = model.pictograms.coverage
    .map(({ label, boxes }) => ({ value: label.toLowerCase(), label, boxes }))
    .filter(({ value }) => datasets.some((dataset) => dataset.coverage === value));
  const maxima = new Map(datasets.map(({ reach, maxLead }) => [reach, maxLead]));
  const longest = Math.max(1, ...maxima.values());
  const reach = directory.reach.filter(({ value }) => maxima.has(value)).map(({ value, label }) =>
    value === "analysis"
      ? { value, label: "Analysis", fullLabel: "Analysis · no forecast lead" }
      : { value, label, percent: maxima.get(value) / longest * 100 },
  );
  const grid = directory.grid.filter(({ value }) => datasets.some(({ grids }) =>
    grids.some(({ value: spacing }) => value === spacing),
  ));

  const source = new Map(model.datasets.map((dataset) => [dataset.id, dataset]));
  const byId = Object.fromEntries(datasets.map((dataset) => [dataset.id, {
    coverage: coverage.filter(({ value }) => value === dataset.coverage).map((domain) => ({
      ...domain,
      boxes: coverageOptions([source.get(dataset.id)])[0].boxes,
    })),
    reach: reach.filter(({ value }) => value === dataset.reach)
      .map((option) => ({ ...option, label: option.fullLabel ?? option.label })),
    grid: dataset.grids.map(({ value, from, through }) => ({
      ...grid.find((spacing) => spacing.value === value),
      range: from === undefined ? "" : `${from / 3600}–${through / 3600} h`,
    })),
    notes: dataset.notes,
  }]));

  return {
    byId,
    axes: [
      { key: "coverage", label: "Spatial domain", shortLabel: "Domain", options: coverage },
      { key: "reach", label: "Forecast reach", shortLabel: "Reach", options: reach },
      { key: "grid", label: "Native grid spacing", shortLabel: "Spacing", options: grid },
    ],
  };
}

module.exports = { modelOptions };
