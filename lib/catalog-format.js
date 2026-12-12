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
    String(entry.spatial_domain || "").replaceAll("Continental United States", "CONUS"),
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
  const reach = (value || "").trim().replace(/\s+/g, " ")
    .replace(/^Forecast lead time /i, "").replace(/ ahead$/i, "");
  const range = /^(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?) (hours?|days?)(?: \((\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?) days?\))?$/i.exec(reach);
  if (!range) return compactDurations(reach);

  const [, lower, upper, unit, equivalentLower, equivalentUpper] = range;
  const inDays = unit.toLowerCase().startsWith("day");
  const start = inDays ? daysToHours(lower) : Number(lower);
  const end = inDays ? daysToHours(upper) : Number(upper);
  const hours = `${start}–${end} h`;
  // Omit a second range only when both endpoints are equivalent.
  if (equivalentLower !== undefined
      && (start !== daysToHours(equivalentLower) || end !== daysToHours(equivalentUpper))) {
    return `${hours} (${equivalentLower}–${equivalentUpper} days)`;
  }
  return hours;
}

function daysToHours(days) {
  const [whole, fraction = ""] = days.split(".");
  return Number(whole + fraction) * 24 / 10 ** fraction.length;
}

function namedSpatialExtent(value) {
  return value?.replace(/^Continental United States$/i, "CONUS");
}

function comparisonFacts(entry, kind) {
  const grid = entry.spatial_resolution?.replace(/(\d)\s*degrees?\b(?:\s*\(~[^)]*\))?/gi, "$1°");
  const fields = [
    ["coverage", "Coverage", namedSpatialExtent(entry.spatial_domain)],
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
  for (const dataset of datasets) {
    if (dataset.status === "deprecated") continue;
    const kind = datasetKind(dataset);
    groups[kind].push({ dataset, facts: comparisonFacts(dataset, kind) });
  }
  for (const rows of Object.values(groups)) {
    const distinctValues = new Map();
    for (const { facts } of rows) {
      for (const { key, value } of facts) {
        if (!distinctValues.has(key)) distinctValues.set(key, new Set());
        distinctValues.get(key).add(value.toLowerCase());
      }
    }
    for (const { facts } of rows) {
      for (const fact of facts) fact.differs = distinctValues.get(fact.key).size > 1;
    }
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

const SECONDS_PER_UNIT = { day: 86400, hour: 3600, minute: 60, second: 1 };
const DURATION_SUFFIXES = { day: "d", hour: "h", minute: "m", second: "s" };

function maximumForecastLead(entry) {
  // The numeric extent expresses the maximum directly. Legacy prose can
  // describe lead ranges or repeat the same reach in a second unit.
  const leadTime = entry.dimensions?.find(({ name }) => name === "lead_time");
  const maximum = leadTime?.statistics_approximate?.max;
  const unit = leadTime?.units?.toLowerCase().replace(/s$/, "");
  const seconds = SECONDS_PER_UNIT[unit];
  if (Number.isFinite(maximum) && maximum >= 0 && Number.isFinite(seconds)) {
    return maximum * seconds;
  }

  const reach = entry.forecast_domain?.trim().replace(/\s+ahead$/i, "").replace(/\s*\([^()]*\)$/, "");
  const end = reach?.match(/(\d+(?:\.\d+)?)\s*(days?|hours?|minutes?|seconds?)$/i);
  if (end) return Number(end[1]) * SECONDS_PER_UNIT[end[2].toLowerCase().replace(/s$/, "")];
}

function formatHorizon(leads) {
  const lead = Math.max(...leads);
  if (lead === 0) return "+0h";
  const unit = Object.keys(SECONDS_PER_UNIT).find((unit) => lead % SECONDS_PER_UNIT[unit] === 0) ?? "second";
  return `+${lead / SECONDS_PER_UNIT[unit]}${DURATION_SUFFIXES[unit]}`;
}

function gridSpacings(entry) {
  // Read every native spacing, including grids that change with forecast lead.
  // The parentheticals are approximate conversions, not additional grids.
  const native = entry.spatial_resolution?.replace(/\s*\(\s*(?:[~≈]|approx)[^)]*\)/gi, "") ?? "";
  const spacings = [...native.matchAll(/(?:(\d+(?:\.\d+)?)\s*[-–]\s*)?(\d+(?:\.\d+)?)\s*(degrees?\b|°|km\b)/gi)];
  if (spacings.length) {
    return spacings.flatMap(([, lower, upper, unit]) =>
      (lower === undefined ? [upper] : [lower, upper]).map((value) => ({
        value: Number(value),
        unit: unit.toLowerCase() === "km" ? " km" : "°",
      })),
    );
  }
}

function formatResolution(grids) {
  const spacings = grids.flat();
  return [" km", "°"].flatMap((unit) => {
    const values = spacings.filter((spacing) => spacing.unit === unit).map(({ value }) => value);
    return [...new Set(values)].sort((a, b) => a - b).map((value) => `${value}${unit}`);
  }).join(" / ");
}

function directoryVariables(entry) {
  // Use the STAC inventory so grouped keys are counted alongside root keys.
  const dimensions = entry["cube:dimensions"] ?? {};
  const fields = Object.entries(entry["cube:variables"] ?? {}).filter(([name, variable]) =>
    !Object.hasOwn(dimensions, name) && (variable.type == null || variable.type === "data"));
  return fields.length ? fields : undefined;
}

function formatDirectoryVariables(inventories) {
  const largest = Math.max(...inventories.map(({ length }) => length));
  if (largest > 1) return `${largest} variables`;
  const singleFields = inventories.map(([field]) => field);
  const [[key]] = singleFields;
  if (singleFields.some(([name]) => name !== key)) return "1 variable per product (different fields)";
  const longName = singleFields.map(([, variable]) => variable.long_name?.trim()).find(Boolean);
  return longName || key.split("/").at(-1).replaceAll("_", " ");
}

function formatKnown(values, label, format) {
  const known = values.filter((value) => value !== undefined);
  if (!known.length) return `${label} unavailable`;
  const text = format(known);
  const missing = values.length - known.length;
  if (!missing) return text;
  return `${text} (${label.toLowerCase()} unknown for ${missing} product${missing === 1 ? "" : "s"})`;
}

function modelDirectoryFacts(datasets) {
  const active = datasets.filter(({ status }) => status !== "deprecated");
  if (!active.length) return [];

  const kinds = active.map(datasetKind);
  const areas = active.map((entry) => namedSpatialExtent(entry.spatial_domain?.trim()) || undefined);
  const leads = active.flatMap((entry, i) => {
    if (kinds[i] === "analysis") return [];
    return [kinds[i] === "forecast" ? maximumForecastLead(entry) : undefined];
  });
  const variables = active.map(directoryVariables);

  return [
    formatKnown(areas, "Region", (known) => [...new Set(known)].join(" / ")),
    leads.length ? formatKnown(leads, "Horizon", formatHorizon) : "analysis",
    formatKnown(active.map(gridSpacings), "Resolution", formatResolution),
    formatKnown(variables, "Variables", (known) =>
      known.length < variables.length && known.every(({ length }) => length === 1)
        ? "1 variable"
        : formatDirectoryVariables(known)),
  ];
}

module.exports = { abbreviateDuration, datasetFacts, modelDatasetGroups, modelDirectoryFacts, modelFacts };
