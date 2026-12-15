const { cleanLabel, leadSegments, namedSpatialExtent, nativeSpacing } = require("./catalog-format.js");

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
  let missing = false;
  for (const { spatial_domain, spatial_bbox, spatial_resolution, extent } of datasets) {
    const name = cleanLabel(spatial_domain);
    const domain = namedSpatialExtent(name).toLowerCase();
    const published = extent?.spatial?.bbox;
    const boxes = (Array.isArray(published) && published.length ? published : [spatial_bbox])
      .flatMap((bbox) => mapBoxes(bbox, domain, spatial_resolution));
    if (!name && !boxes.length) {
      missing = true;
      continue;
    }
    const uniqueBoxes = new Map(boxes.map((box) => [JSON.stringify(box), box]));
    const key = domain || [...uniqueBoxes.keys()].sort().join("|");
    if (!domains.has(key)) domains.set(key, { label: name || "Geographic coverage", boxes: new Map() });
    const group = domains.get(key);
    for (const [boxKey, box] of uniqueBoxes) group.boxes.set(boxKey, box);
  }
  return {
    domains: [...domains.values()].map(({ label, boxes }) => {
      const sorted = [...boxes.values()].sort((a, b) => b.width * b.height - a.width * a.height);
      return { label, boxes: sorted, bounds: sorted.map(boundsLabel).join(". ") };
    }),
    missing,
  };
}

function boundsLabel({ x, y, width, height }) {
  const degrees = (value, negative, positive) => {
    const rounded = Number(value.toFixed(2));
    const unit = Math.abs(rounded) === 1 ? "degree" : "degrees";
    return `${Math.abs(rounded)} ${unit}${rounded === 0 ? "" : rounded < 0 ? negative : positive}`;
  };
  const west = degrees(x * 2 - 180, " west", " east");
  const east = degrees((x + width) * 2 - 180, " west", " east");
  const south = degrees(90 - (y + height) * 2, " south", " north");
  const north = degrees(90 - y * 2, " south", " north");
  return `${west} to ${east}, ${south} to ${north}`;
}

const UNIT_SECONDS = {
  s: 1, sec: 1, secs: 1, second: 1, seconds: 1,
  m: 60, min: 60, mins: 60, minute: 60, minutes: 60,
  h: 3600, hr: 3600, hrs: 3600, hour: 3600, hours: 3600,
  d: 86400, day: 86400, days: 86400,
};

function horizonLabel(seconds) {
  if (seconds === 0) return "0 hours";
  const [unit, scale] = [
    ["day", 86400], ["hour", 3600], ["minute", 60], ["second", 1],
  ].find(([unit, scale]) => (unit !== "day" || seconds >= 3 * scale) && seconds % scale === 0)
    ?? ["second", 1];
  const amount = seconds / scale;
  return amount + " " + unit + (amount === 1 ? "" : "s");
}

function durationRangeEnd(text) {
  const match = /^(?:(\d+(?:\.\d+)?)\s*([a-z]+)?\s*(?:[-–]|\bto\b)\s*)?(\d+(?:\.\d+)?)\s*([a-z]+)$/i.exec(text.trim());
  if (!match) return NaN;
  const [, start, startUnit, end, endUnit] = match;
  const minimum = start === undefined ? 0 : Number(start) * UNIT_SECONDS[(startUnit || endUnit).toLowerCase()];
  const maximum = Number(end) * UNIT_SECONDS[endUnit.toLowerCase()];
  return minimum <= maximum ? maximum : NaN;
}

function forecastMaximum({ dimensions, forecast_domain }) {
  const lead = dimensions?.find(({ name }) => name === "lead_time");
  const max = lead?.statistics_approximate?.max;
  const seconds = max * UNIT_SECONDS[cleanLabel(lead?.units).toLowerCase()];
  if (Number.isFinite(max) && Number.isFinite(seconds) && seconds >= 0) return seconds;

  // Interpret only explicit durations and ranges. A parenthetical duration
  // must agree with the primary value before the two count as one reach.
  const summary = cleanLabel(forecast_domain)
    .replace(/^(?:Forecast lead time |Up to )+| ahead$/gi, "");
  const parts = /^([^()]+)(?:\(([^()]+)\))?$/.exec(summary);
  if (!parts) return null;
  const [, primary, equivalent] = parts;
  const published = durationRangeEnd(primary);
  if (Number.isFinite(published) && (!equivalent || durationRangeEnd(equivalent) === published)) return published;
  return null;
}

function forecastOptions(datasets) {
  const durations = new Set();
  const unscaled = new Map();
  let missing = false;
  for (const dataset of datasets) {
    const seconds = forecastMaximum(dataset);
    const summary = cleanLabel(dataset.forecast_domain);
    if (seconds !== null) {
      durations.add(seconds);
    } else if (summary) {
      unscaled.set(summary.toLowerCase(), summary);
    } else {
      missing = true;
    }
  }
  const sorted = [...durations].sort((a, b) => a - b);
  const longest = sorted.at(-1);
  return {
    bars: sorted.map((seconds) => ({
      label: horizonLabel(seconds),
      percent: longest ? seconds / longest * 100 : 0,
    })),
    unscaled: [...unscaled.values()],
    missing,
  };
}

function parseSpacing(label) {
  const normalized = nativeSpacing(label);
  return normalized ? {
    amount: Number.parseFloat(normalized),
    unit: normalized.endsWith("°") ? "°" : "km",
    label: normalized,
  } : null;
}

function parseGridSummary(summary) {
  const segments = leadSegments(summary, cleanLabel);
  const values = segments.length ? segments.map(({ value }) => value) : [summary];
  const spacings = [];
  const unscaled = [];
  for (const value of values) {
    const spacing = parseSpacing(value);
    if (spacing) spacings.push(spacing);
    else if (value) unscaled.push(value);
  }
  return { spacings, unscaled, segments };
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
  const transitions = [];
  const unscaled = new Map();
  let missing = false;
  for (const dataset of datasets) {
    const { spatial_resolution, title, id } = dataset;
    const summary = cleanLabel(spatial_resolution);
    if (!summary) {
      missing = true;
      continue;
    }
    const { spacings: options, unscaled: unparsed, segments } = parseGridSummary(summary);
    const { qualifier, lattice } = gridTopology(dataset);
    for (const spacing of options) {
      if (!spacings.has(spacing.label)) spacings.set(spacing.label, { ...spacing, topologies: new Map() });
      spacings.get(spacing.label).topologies.set(qualifier, lattice);
    }
    for (const value of unparsed) unscaled.set(value.toLowerCase(), value);
    if (segments.length) {
      transitions.push({
        dataset: title || id || "Lead-dependent grid spacing",
        ranges: segments.map(({ range, value }) =>
          range.replace(/[dhms]$/, (unit) => " " + { d: "days", h: "hours", m: "minutes", s: "seconds" }[unit])
          + " · " + (nativeSpacing(value) || value)),
      });
    }
  }

  const options = [...spacings.values()];
  const qualifiers = new Set(options.flatMap(({ topologies }) => [...topologies.keys()]));
  return {
    samples: options.sort((a, b) => a.unit.localeCompare(b.unit) || a.amount - b.amount)
      .map(({ amount, unit, label, topologies }) => {
        const [qualifier, lattice] = topologies.entries().next().value;
        // Bounded schematic scales shared across models within each native unit.
        const reference = unit === "°" ? 0.3 : 3;
        const regular = topologies.size === 1 && lattice;
        const pitch = regular ? 4 + 24 * (amount / (amount + reference)) : null;
        const shownQualifier = qualifiers.size === 1 && qualifier === "latitude–longitude grid"
          ? ""
          : [...topologies.keys()].map((name) => name || (qualifiers.size > 1 ? "grid type unspecified" : "")).join(" / ");
        return {
          label, qualifier: shownQualifier, pitch,
          triangular: topologies.size === 1 && qualifier === "triangular mesh",
        };
      }),
    transitions,
    unscaled: [...unscaled.values()],
    missing,
  };
}

function modelPictograms(groups) {
  const datasets = Object.values(groups).flat().map(({ dataset }) => dataset);
  const { domains, missing } = coverageOptions(datasets);
  return {
    coverage: domains,
    coverageMissing: missing,
    forecasts: forecastOptions(groups.forecast.map(({ dataset }) => dataset)),
    hasAnalysis: groups.analysis.length > 0,
    analysisOnly: groups.analysis.length > 0 && !groups.forecast.length && !groups.other.length,
    grid: gridOptions(datasets),
  };
}

module.exports = { modelPictograms };
