function abbreviateDuration(value) {
  const duration = value == null ? "" : String(value);
  const withExplicitCadence = duration.replace(
    /\bevery\s+(hour|minute)\b/gi,
    (_match, unit) => `every 1${unit.toLowerCase() === "hour" ? "h" : "m"}`,
  );

  return withExplicitCadence.replace(
    /(\d+(?:\.\d+)?)\s+(hours?|minutes?)\b/gi,
    (_match, amount, unit) =>
      `${Number(amount)}${unit.toLowerCase().startsWith("hour") ? "h" : "m"}`,
  );
}

// The one-line fact summary for a dataset: spatial domain, variable count,
// spatial resolution, then either the forecast horizon and init cadence
// (forecasts) or the record extent and step (analyses). Used as the dataset
// social-card subtitle.
function datasetFacts(entry) {
  const variableSummary = entry.optimization === "space"
    ? "all variables"
    : entry.variable_count == null
      ? ""
      : `${entry.variable_count} variable${entry.variable_count === 1 ? "" : "s"}`;
  const head = [
    String(entry.spatial_domain || "").replaceAll(
      "Continental United States",
      "CONUS",
    ),
    ...(variableSummary ? [variableSummary] : []),
    abbreviateDuration(
      String(entry.spatial_resolution || "")
        .replace(/\s*\(~[^)]*\)/g, "")
        .replaceAll(" degrees", "°"),
    ),
  ];

  if (entry.forecast_domain) {
    return [
      ...head,
      abbreviateDuration(
        String(entry.forecast_domain)
          .replaceAll("Forecast lead time ", "")
          .replaceAll(" ahead", ""),
      ),
      abbreviateDuration(
        String(entry.time_resolution || "").replaceAll(
          "Forecasts initialized ",
          "",
        ),
      ),
    ];
  }

  return [
    ...head,
    String(entry.time_domain || "").replace(/ \d{2}:\d{2}:\d{2}/g, ""),
    abbreviateDuration(entry.time_resolution),
  ];
}

function datasetKind(entry) {
  if (entry.forecast_domain || entry.forecast_resolution
      || entry.dimensions?.some(({ name }) => name === "lead_time")) return "forecast";
  if (entry.dimensions?.some(({ name }) => name === "time")) return "analysis";
  return "other";
}

function compactDurations(value = "") {
  return abbreviateDuration(value)
    .replace(/\b(?:(\d+(?:\.\d+)?)\s+)?hourly\b/gi, (_, amount) => `${Number(amount ?? 1)}h`)
    .replace(/(?<=\d)\s*-\s*(?=\d)/g, "–");
}

function forecastReach(value) {
  const reach = (value || "").trim().replace(/^Forecast lead time\s+/i, "").replace(/\s+ahead$/i, "");
  const range = /^(\d+(?:\.\d+)?)[-–](\d+(?:\.\d+)?) (hours?|days?)(?: \((\d+(?:\.\d+)?)[-–](\d+(?:\.\d+)?) days?\))?$/i.exec(reach);
  if (!range) return compactDurations(reach);

  const [, lower, upper, unit, equivalentLower, equivalentUpper] = range;
  const hoursPerUnit = unit.toLowerCase().startsWith("day") ? 24 : 1;
  const start = Number(lower) * hoursPerUnit;
  const end = Number(upper) * hoursPerUnit;
  // Some collections print the same range twice, in hours and days.
  if (equivalentLower !== undefined
      && (start !== Number(equivalentLower) * 24 || end !== Number(equivalentUpper) * 24)) {
    return compactDurations(reach);
  }
  if (start % 24 === 0 && end % 24 === 0) return `${start / 24}–${end / 24} days`;
  return `${start}–${end}h`;
}

function comparisonFacts(entry, kind) {
  const grid = entry.spatial_resolution?.replace(/(\d)\s*degrees?\b(?:\s*\(~[^)]*\))?/gi, "$1°");
  const fields = [
    ["coverage", "Coverage", entry.spatial_domain?.replace(/^Continental United States$/i, "CONUS")],
    ["grid", "Grid spacing", compactDurations(grid)],
  ];
  if (kind === "forecast") {
    fields.push(
      ["reach", "Forecast reach", forecastReach(entry.forecast_domain)],
      ["runCadence", "Run cadence", compactDurations(entry.time_resolution?.replace(/^Forecasts initialized\s+/i, ""))],
      ["forecastSteps", "Forecast steps", compactDurations(entry.forecast_resolution?.replace(/^Forecast step\s+/i, ""))],
    );
  }
  if (kind === "analysis") {
    fields.push(["analysisCadence", "Analysis cadence", compactDurations(entry.time_resolution)]);
  }
  fields.push(
    ["archiveStart", "Archive start", entry.temporal_interval?.[0]?.slice(0, 10)],
    ["variables", "Variables", entry.variable_count == null ? "" : String(entry.variable_count)],
    ["access", "Access pattern", entry.access_tags?.map(({ label }) => label).join(" · ")],
  );
  return fields
    .map(([key, label, value]) => ({ key, label, value: value?.replace(/\s+/g, " ").trim() }))
    .filter(({ value }) => value);
}

function modelDatasetGroups(datasets) {
  const groups = { forecast: [], analysis: [], other: [] };
  const distinctValues = new Map();
  for (const dataset of datasets) {
    if (dataset.status === "deprecated") continue;
    const kind = datasetKind(dataset);
    const facts = comparisonFacts(dataset, kind);
    groups[kind].push({ dataset, facts });

    // Run cadence and forecast steps occur only on forecasts. The analysis
    // interval is its own attribute; the remaining facts compare model-wide.
    for (const { key, value } of facts) {
      if (!distinctValues.has(key)) distinctValues.set(key, new Set());
      distinctValues.get(key).add(value.toLowerCase());
    }
  }
  for (const { facts } of Object.values(groups).flat()) {
    for (const fact of facts) fact.differs = distinctValues.get(fact.key).size > 1;
  }
  return groups;
}

// The model card counts the same kinds as the model page.
function modelFacts(datasets) {
  const counts = { forecast: 0, analysis: 0, other: 0 };
  for (const dataset of datasets) {
    if (dataset.status !== "deprecated") counts[datasetKind(dataset)]++;
  }
  const { forecast, analysis, other } = counts;

  return [
    ...(forecast ? [`${forecast} forecast${forecast === 1 ? "" : "s"}`] : []),
    ...(analysis ? [`${analysis} analys${analysis === 1 ? "is" : "es"}`] : []),
    ...(other ? [`${other} dataset${other === 1 ? "" : "s"}`] : []),
  ];
}

module.exports = { abbreviateDuration, datasetFacts, modelDatasetGroups, modelFacts };
