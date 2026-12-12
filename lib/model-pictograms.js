function cleanLabel(value) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
}

function mapBoxes(bbox, domain, resolution) {
  if (!Array.isArray(bbox) || bbox.length !== 4 || !bbox.every(Number.isFinite)) return [];
  let [west, south, east, north] = bbox;
  if (Math.abs(west) > 180 || Math.abs(east) > 180 || south < -90 || north > 90 || north <= south) return [];

  // For a declared global grid, the outer cell centers can stop up to one
  // native spacing short of the world frame. Preserve narrower domains.
  if (domain === "global" && west < east) {
    const { spacings } = parseGridSummary(cleanLabel(resolution));
    const step = Math.max(0, ...spacings.filter(({ unit }) => unit === "°").map(({ amount }) => amount));
    const inset = Math.max(west + 180, 180 - east, south + 90, 90 - north);
    if (inset <= step + 1e-9) {
      [west, south, east, north] = [-180, -90, 180, 90];
    }
  }

  const spans = east < west ? [[west, 180], [-180, east]] : [[west, east]];
  return spans.filter(([left, right]) => right > left).map(([left, right]) => ({
    x: (left + 180) / 2,
    y: (90 - north) / 2,
    width: (right - left) / 2,
    height: (north - south) / 2,
  }));
}

function coverageOptions(datasets) {
  const domains = new Map();
  for (const { spatial_domain, spatial_bbox, spatial_resolution } of datasets) {
    const name = cleanLabel(spatial_domain);
    const key = name.toLowerCase();
    const boxes = mapBoxes(spatial_bbox, key, spatial_resolution);
    if (!name && !boxes.length) continue;
    if (!domains.has(key)) domains.set(key, { label: name || "Geographic coverage", boxes: new Map() });
    for (const box of boxes) domains.get(key).boxes.set(JSON.stringify(box), box);
  }
  return [...domains.values()].map(({ label, boxes }) => ({
    label,
    boxes: [...boxes.values()].sort((a, b) => b.width * b.height - a.width * a.height),
  }));
}

const UNIT_SECONDS = {
  s: 1, sec: 1, second: 1, seconds: 1,
  m: 60, min: 60, minute: 60, minutes: 60,
  h: 3600, hr: 3600, hour: 3600, hours: 3600,
  d: 86400, day: 86400, days: 86400,
};

function horizonLabel(seconds) {
  const [unit, scale] = [
    ["day", 86400], ["hour", 3600], ["minute", 60], ["second", 1],
  ].find(([unit, scale]) => (unit !== "day" || seconds >= 3 * scale) && seconds % scale === 0)
    ?? ["second", 1];
  const amount = seconds / scale;
  return amount + " " + unit + (amount === 1 ? "" : "s");
}

function forecastMaximum({ dimensions }) {
  const lead = dimensions?.find(({ name }) => name === "lead_time");
  const max = lead?.statistics_approximate?.max;
  const conversion = UNIT_SECONDS[cleanLabel(lead?.units).toLowerCase()];
  const seconds = max * conversion;
  return Number.isFinite(max) && Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
}

function forecastOptions(datasets) {
  const durations = new Set();
  const unscaled = new Set();
  for (const dataset of datasets) {
    const seconds = forecastMaximum(dataset);
    if (seconds !== null) {
      durations.add(seconds);
    } else {
      unscaled.add(cleanLabel(dataset.forecast_domain) || "Forecast reach unavailable");
    }
  }
  const sorted = [...durations].sort((a, b) => a - b);
  const longest = sorted.at(-1);
  return {
    bars: sorted.map((seconds) => ({
      label: horizonLabel(seconds),
      percent: sorted.length > 1 ? seconds / longest * 100 : null,
    })),
    unscaled: [...unscaled],
  };
}

function parseSpacing(label) {
  const match = /^(\d+(?:\.\d+)?)\s*(degrees?|°|km)(?:\s*\(~\s*\d+(?:\.\d+)?\s*km\))?$/i.exec(label);
  if (!match || Number(match[1]) <= 0 || !Number.isFinite(Number(match[1]))) return null;
  const amount = Number(match[1]);
  const unit = match[2].toLowerCase() === "km" ? "km" : "°";
  return { amount, unit, label: amount + (unit === "km" ? " km" : "°") };
}

function leadSpacings(summary) {
  const segments = summary.split(/,\s*/).map((segment) => {
    const range = /^(\d+)\s*[-–]\s*(\d+) hours?:\s*(.+)$/i.exec(segment);
    if (!range) return null;
    const [, start, end, value] = range;
    const spacing = parseSpacing(value);
    return spacing && { start: Number(start), end: Number(end), spacing };
  });
  if (segments.some((segment, i) => !segment || segment.end < segment.start
      || (i > 0 && segments[i - 1]?.end >= segment.start))) return [];
  return segments;
}

function parseGridSummary(summary) {
  const single = parseSpacing(summary);
  const segments = single ? [] : leadSpacings(summary);
  return { spacings: single ? [single] : segments.map(({ spacing }) => spacing), segments };
}

function gridTopology({ dimensions = [], title = "", description_summary = "" }) {
  const units = new Map(dimensions.map(({ name, units }) => [name, cleanLabel(units).toLowerCase()]));
  const north = units.get("latitude") ?? units.get("y");
  const east = units.get("longitude") ?? units.get("x");
  if (north === "degree_north" && east === "degree_east") {
    return { qualifier: "latitude–longitude grid", lattice: true };
  }
  if (units.get("x") === "m" && units.get("y") === "m") {
    return { qualifier: "projected grid", lattice: true };
  }
  if (["degree", "degrees"].includes(units.get("x")) && ["degree", "degrees"].includes(units.get("y"))) {
    return { qualifier: "angular x/y axes", lattice: true };
  }
  if (units.has("cell")) {
    const triangular = /\b(?:icosahedral|triangular grid)\b/i.test(title + " " + description_summary);
    return { qualifier: triangular ? "triangular mesh" : "cell-indexed grid", lattice: false };
  }
  return { qualifier: "", lattice: false };
}

function gridOptions(datasets) {
  const spacings = new Map();
  const transitions = new Map();
  const unscaled = new Set();
  for (const dataset of datasets) {
    const { spatial_resolution, title, id } = dataset;
    const summary = cleanLabel(spatial_resolution);
    if (!summary) continue;
    const { spacings: options, segments } = parseGridSummary(summary);
    const { qualifier, lattice } = gridTopology(dataset);
    for (const spacing of options) {
      spacings.set(spacing.label + qualifier, { ...spacing, qualifier, lattice });
    }
    if (segments.length) {
      transitions.set(title || id, segments.map(({ start, end, spacing }) =>
        start + "–" + end + " hours · " + spacing.label,
      ));
    } else if (!options.length) {
      unscaled.add(summary);
    }
  }

  const options = [...spacings.values()];
  const qualifiers = new Set(options.map(({ qualifier }) => qualifier));
  return {
    samples: options.sort((a, b) => a.unit.localeCompare(b.unit) || a.amount - b.amount)
      .map(({ amount, unit, label, qualifier, lattice }) => {
        const comparable = lattice && options.some((other) =>
          other.unit === unit && other.qualifier === qualifier && other.amount !== amount,
        );
        // Bounded schematic scales shared across models within each unit.
        const reference = unit === "°" ? 0.3 : 3;
        const pitch = comparable ? 4 + 24 * (amount / (amount + reference)) : null;
        const shownQualifier = qualifiers.size > 1
          ? qualifier || "grid type unspecified"
          : qualifier === "latitude–longitude grid" ? "" : qualifier;
        return { label, qualifier: shownQualifier, pitch };
      }),
    transitions: [...transitions].map(([dataset, ranges]) => ({ dataset, ranges })),
    unscaled: [...unscaled],
  };
}

function modelPictograms(groups) {
  const datasets = Object.values(groups).flat().map(({ dataset }) => dataset);
  return {
    coverage: coverageOptions(datasets),
    forecasts: forecastOptions(groups.forecast.map(({ dataset }) => dataset)),
    hasAnalysis: groups.analysis.length > 0,
    analysisOnly: groups.analysis.length > 0 && !groups.forecast.length && !groups.other.length,
    grid: gridOptions(datasets),
  };
}

module.exports = { cleanLabel, coverageOptions, forecastMaximum, horizonLabel, modelPictograms, parseGridSummary };
