function cleanLabel(value) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
}

function coverageOptions(datasets) {
  const domains = new Map();
  for (const { spatial_domain, spatial_bbox } of datasets) {
    const name = cleanLabel(spatial_domain);
    let boxes = [];
    if (Array.isArray(spatial_bbox) && spatial_bbox.length === 4 && spatial_bbox.every(Number.isFinite)) {
      let [west, south, east, north] = spatial_bbox;
      // Global grids often publish the centers of the outermost cells.
      // Merge their visually equivalent envelopes on this small world map.
      if (name.toLowerCase() === "global" && west >= -180 && west <= -179
          && east >= 179 && east <= 180 && south >= -90 && south <= -89
          && north >= 89 && north <= 90) {
        [west, south, east, north] = [-180, -90, 180, 90];
      }
      if (west >= -180 && west <= 180 && east >= -180 && east <= 180
          && north <= 90 && south >= -90 && north > south) {
        const spans = east < west ? [[west, 180], [-180, east]] : [[west, east]];
        boxes = spans.filter(([left, right]) => right > left).map(([left, right]) => ({
          x: (left + 180) / 2,
          y: (90 - north) / 2,
          width: (right - left) / 2,
          height: (north - south) / 2,
        }));
      }
    }
    if (!name && !boxes.length) continue;
    const label = name || "Geographic coverage";
    domains.set(JSON.stringify([label.toLowerCase(), boxes]), { label, boxes });
  }
  const options = [...domains.values()];
  // A duplicate label without bounds adds nothing once the named domain is drawn.
  const mapped = new Set(options.filter(({ boxes }) => boxes.length).map(({ label }) => label.toLowerCase()));
  return options.filter(({ label, boxes }) => boxes.length || !mapped.has(label.toLowerCase()));
}

const UNIT_SECONDS = {
  s: 1, sec: 1, second: 1, seconds: 1,
  m: 60, min: 60, minute: 60, minutes: 60,
  h: 3600, hr: 3600, hour: 3600, hours: 3600,
  d: 86400, day: 86400, days: 86400,
};

function horizonLabel(seconds) {
  if (seconds >= 3 * 86400 && seconds % 86400 === 0) return seconds / 86400 + " d";
  if (seconds % 3600 === 0) return seconds / 3600 + " h";
  if (seconds % 60 === 0) return seconds / 60 + " m";
  return seconds + " s";
}

function forecastOptions(datasets) {
  const durations = new Set();
  const unscaled = new Set();
  for (const { dimensions, forecast_domain } of datasets) {
    const lead = dimensions?.find(({ name }) => name === "lead_time");
    const max = lead?.statistics_approximate?.max;
    const conversion = UNIT_SECONDS[cleanLabel(lead?.units).toLowerCase()];
    const seconds = max * conversion;
    if (Number.isFinite(max) && Number.isFinite(seconds) && seconds >= 0) {
      durations.add(seconds);
    } else {
      unscaled.add(cleanLabel(forecast_domain) || "Forecast reach unavailable");
    }
  }
  const sorted = [...durations].sort((a, b) => a - b);
  const longest = sorted.at(-1) || 1;
  return {
    bars: sorted.map((seconds) => ({ label: horizonLabel(seconds), percent: seconds / longest * 100 })),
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

function gridOptions(datasets) {
  const spacings = new Map();
  const transitions = new Map();
  const unscaled = new Set();
  for (const { spatial_resolution, dimensions, title, id } of datasets) {
    const summary = cleanLabel(spatial_resolution);
    if (!summary) continue;
    const single = parseSpacing(summary);
    const segments = single ? [] : leadSpacings(summary);
    const projected = ["x", "y"].every((axis) =>
      dimensions?.some(({ name, units }) => name === axis && units === "m"),
    );
    const options = single ? [single] : segments.map(({ spacing }) => spacing);
    for (const spacing of options) {
      const previous = spacings.get(spacing.label);
      spacings.set(spacing.label, {
        ...spacing,
        projected: spacing.unit === "km" && projected && (previous?.projected ?? true),
      });
    }
    if (segments.length) {
      transitions.set(title || id, segments.map(({ start, end, spacing }) => start + "–" + end + " h · " + spacing.label));
    } else if (!single) {
      unscaled.add(summary);
    }
  }
  const largest = new Map();
  for (const { amount, unit } of spacings.values()) {
    largest.set(unit, Math.max(amount, largest.get(unit) || 0));
  }
  return {
    samples: [...spacings.values()].sort((a, b) => a.unit.localeCompare(b.unit) || a.amount - b.amount)
      .map((sample) => ({
        ...sample,
        // Each unit has its own schematic scale. Bound the pitch for legibility.
        pitch: Math.max(4, 18 * sample.amount / largest.get(sample.unit)),
      })),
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

module.exports = { modelPictograms };
