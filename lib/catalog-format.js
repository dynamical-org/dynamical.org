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

function cleanLabel(value) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
}

function compactDurations(value) {
  return abbreviateDuration(value)
    .replace(/\b(?:(\d+(?:\.\d+)?)\s+)?hourly\b/gi, (_, amount) => `${Number(amount ?? 1)}h`)
    .replace(/(\d+(?:\.\d+)?)\s+(days?|seconds?)\b/gi,
      (_, amount, unit) => `${Number(amount)}${unit[0].toLowerCase()}`)
    .replace(/(?<=\d)\s*-\s*(?=\d)/g, "–");
}

function durationComparison(value) {
  return value.toLowerCase().replace(
    /(?:(\d+(?:\.\d+)?)–)?(\d+(?:\.\d+)?)([dhms])\b/g,
    (_, start, end, unit) => {
      const scale = SECONDS_PER_UNIT[{ d: "day", h: "hour", m: "minute", s: "second" }[unit]];
      const seconds = `${Number(end) * scale}s`;
      return start === undefined ? seconds : `${Number(start) * scale}–${seconds}`;
    },
  );
}

function namedSpatialExtent(value) {
  return value?.replace(/^Continental United States$/i, "CONUS");
}

function fact(label, value = "", comparison = value.toLowerCase()) {
  return { label, value, comparison };
}

function leadSegments(summary, parseValue) {
  const segments = summary.split(/,\s*/).map((segment) => {
    const range = /^(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)\s*([a-z]+):\s*(.+)$/i.exec(segment);
    if (!range) return null;
    const [, start, end, unit, text] = range;
    const name = unit.toLowerCase().replace(/s$/, "");
    const scale = SECONDS_PER_UNIT[name];
    const value = parseValue(text);
    if (!scale || !value) return null;
    return {
      start: Number(start) * scale,
      end: Number(end) * scale,
      range: `${Number(start)}–${Number(end)}${DURATION_SUFFIXES[name]}`,
      value,
    };
  });
  if (segments.some((segment, i) => !segment || segment.end < segment.start
      || (i > 0 && segments[i - 1]?.end > segment.start))) return [];
  return segments;
}

function leadSchedule(segments) {
  return segments.map(({ range, value }) => `${value} (${range})`).join(" / ");
}

function nativeSpacing(summary) {
  const spacing = /^(\d+(?:\.\d+)?)\s*(degrees?|°|km)(?:\s*\(\s*(?:[~≈]|approx)[^)]*\))?$/i.exec(summary);
  const amount = Number(spacing?.[1]);
  if (!Number.isFinite(amount) || amount <= 0) return "";
  return amount + (spacing[2].toLowerCase() === "km" ? " km" : "°");
}

function archiveDates(interval) {
  const date = (value) => typeof value === "string"
    ? /^\d{4}-\d{2}-\d{2}(?=$|T)/.exec(value)?.[0]
    : undefined;
  const start = date(interval?.[0]);
  const end = start && interval?.[1] === null ? "Present" : date(interval?.[1]);
  if (!start && !end) return fact("Archive dates");
  const text = `${start || "Unknown start"} – ${end || "Unknown end"}`;
  return fact("Archive dates", text, start && end ? text : null);
}

function comparisonFacts(entry, kind) {
  const region = namedSpatialExtent(cleanLabel(entry.spatial_domain));
  const summary = cleanLabel(entry.spatial_resolution);
  const grid = leadSchedule(leadSegments(summary, nativeSpacing))
    || nativeSpacing(summary) || summary;
  const spatial = [fact("Region", region), fact("Grid spacing", grid, durationComparison(grid))];

  const cadence = compactDurations(cleanLabel(entry.time_resolution).replace(/^Forecasts initialized\s+/i, ""));
  const time = [];
  if (kind === "forecast") {
    const maximum = maximumForecastLead(entry);
    const reach = maximum === undefined ? cleanLabel(entry.forecast_domain) : formatHorizon([maximum], 3);
    const step = cleanLabel(entry.forecast_resolution).replace(/^Forecast step\s+/i, "");
    const schedule = leadSegments(step, compactDurations);
    const steps = schedule.length ? leadSchedule(schedule) : compactDurations(step);
    time.push(
      fact("Run cadence", cadence, durationComparison(cadence)),
      fact("Forecast reach", reach),
      fact("Forecast steps", steps, durationComparison(steps)),
    );
  }
  if (kind === "analysis") {
    time.push(fact("Product type", "analysis"), fact("Analysis cadence", cadence, durationComparison(cadence)));
  }

  const inventory = directoryVariables(entry);
  const traits = [...new Map((entry.access_tags ?? []).flatMap(({ label, icon }) => {
    const value = cleanLabel(label);
    return value ? [[value.toLowerCase(), { ...fact("Store trait", value), icon }]] : [];
  })).values()];
  return [
    spatial,
    time,
    [archiveDates(entry.temporal_interval)],
    inventory ? [fact("Variables", formatDirectoryVariables([inventory]))] : [],
    traits,
  ].map((line) => line.filter(({ value }) => value)).filter((line) => line.length);
}

function markDatasetDifferences(rows) {
  const distinct = new Map();
  const traitCounts = new Map();
  let rowsWithTraits = 0;
  for (const { facts } of rows) {
    const fields = facts.flat();
    if (fields.some(({ label }) => label === "Store trait")) rowsWithTraits++;
    for (const { label, comparison } of fields) {
      if (label === "Store trait") {
        traitCounts.set(comparison, (traitCounts.get(comparison) ?? 0) + 1);
      } else if (comparison !== null) {
        if (!distinct.has(label)) distinct.set(label, new Set());
        distinct.get(label).add(comparison);
      }
    }
  }

  for (const { facts } of rows) {
    for (const item of facts.flat()) {
      const { label, comparison } = item;
      if (label === "Store trait") item.differs = traitCounts.get(comparison) < rowsWithTraits;
      else item.differs = comparison !== null && distinct.get(label).size > 1;
    }
  }
}

function modelDatasetGroups(datasets) {
  const groups = { forecast: [], analysis: [], other: [] };
  for (const dataset of datasets) {
    if (dataset.status === "deprecated") continue;
    const kind = datasetKind(dataset);
    groups[kind].push({ dataset, facts: comparisonFacts(dataset, kind) });
  }

  // Facts compare by label. Forecast and analysis timing labels are distinct,
  // so shared facts compare across the model and timing stays within each kind.
  markDatasetDifferences(Object.values(groups).flat());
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

function formatHorizon(leads, minimumDays = 1) {
  const lead = Math.max(...leads);
  if (lead === 0) return "+0h";
  const unit = Object.keys(SECONDS_PER_UNIT).find((unit) =>
    (unit !== "day" || lead >= minimumDays * SECONDS_PER_UNIT.day) && lead % SECONDS_PER_UNIT[unit] === 0)
    ?? "second";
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

module.exports = {
  abbreviateDuration, cleanLabel, datasetFacts, leadSegments, modelDatasetGroups,
  modelDirectoryFacts, modelFacts, namedSpatialExtent, nativeSpacing,
};
