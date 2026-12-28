const byId = (id) => document.getElementById(id);
const setRect = (node, x, y, width, height) => {
  for (const [key, value] of Object.entries({ x, y, width, height })) {
    node.setAttribute(key, value);
  }
};

// STAC dynamical-org:chunking for precipitation_rate_surface. The two
// PARDIG-LR stores both start at 90° S, 0° E and increase by 0.1°.
const layouts = {
  series: { id: "google-pardig-lr-analysis", shape: [2400, 45, 45], bytes: 19440000 },
  map: { id: "google-pardig-lr-analysis-virtual", shape: [4, 1801, 3600], bytes: 103737600 },
};
const map = byId("map");
const width = 3600;
const height = 1801;
let start = [2260, 1195];
let end = [2590, 1410];

function selectAxis(a, b, step) {
  const min = Math.min(a, b);
  const max = Math.max(a, b);
  const first = Math.floor(min / step);
  const count = Math.floor(max / step) - first + 1;
  return {
    origin: first * step,
    size: count * step,
    count,
    code: a === b ? String(a) : `slice(${min}, ${max + 1})`,
  };
}

function drawSelection() {
  const layout = document.querySelector("[name=layout]:checked").value;
  const { id, shape, bytes } = layouts[layout];
  const [x, y] = end;
  const lon = selectAxis(start[0], x, shape[2]);
  const lat = selectAxis(start[1], y, shape[1]);
  const count = lon.count * lat.count;
  byId("lines").style.display = layout === "map" ? "none" : "";
  byId("read").setAttribute("fill", layout === "map" ? "var(--link-color)" : "url(#active)");
  byId("read").setAttribute("fill-opacity", layout === "map" ? ".38" : ".95");
  setRect(byId("read"), lon.origin, height - lat.origin - lat.size, lon.size, lat.size);
  const dx = Math.abs(x - start[0]);
  const dy = Math.abs(y - start[1]);
  setRect(byId("box"), Math.min(start[0], x), height - 1 - Math.max(start[1], y), dx + 1, dy + 1);
  byId("point").style.display = dx || dy ? "none" : "";
  byId("point").setAttribute("cx", x + 0.5);
  byId("point").setAttribute("cy", height - y - 0.5);
  byId("location").textContent = `${(Math.abs(y - 900) / 10).toFixed(1)}°${y < 900 ? "S" : "N"}  ${(x / 10).toFixed(1)}°E`;
  byId("size").textContent = `${(count * bytes / 1e6).toFixed(2)} MB`;
  byId("count").textContent = count === 1 ? "1 chunk" : `${count} chunks`;
  byId("shape").textContent = shape.join(" × ");
  byId("source").href = `https://stac.dynamical.org/${id}/collection.json`;
  byId("archive").textContent = id;
  byId("coords").textContent = `latitude=${lat.code}, longitude=${lon.code}`;
}

function select(x, y, extend) {
  end = [Math.max(0, Math.min(width - 1, x)), Math.max(0, Math.min(height - 1, y))];
  if (!extend) start = end;
  drawSelection();
}

function pick(event, extend) {
  const bounds = map.getBoundingClientRect();
  select(
    Math.floor(width * (event.clientX - bounds.left) / bounds.width),
    height - 1 - Math.floor(height * (event.clientY - bounds.top) / bounds.height),
    extend,
  );
}

map.addEventListener("pointerdown", (event) => {
  if (!event.isPrimary || event.button !== 0) return;
  map.setPointerCapture(event.pointerId);
  pick(event, false);
});
map.addEventListener("pointermove", (event) => {
  if (map.hasPointerCapture(event.pointerId)) pick(event, true);
});
const moves = { ArrowUp: [0, 45], ArrowDown: [0, -45], ArrowRight: [45, 0], ArrowLeft: [-45, 0] };
map.addEventListener("keydown", (event) => {
  const delta = moves[event.key];
  if (!delta) return;
  event.preventDefault();
  select(end[0] + delta[0], end[1] + delta[1], event.shiftKey);
});
byId("chunks").addEventListener("change", drawSelection);
drawSelection();

// Project the same land outline onto a stationary, stippled globe.
const ctx = document.createElement("canvas").getContext("2d");
const land = new Path2D(document.querySelector("#land path").getAttribute("d"));
let dots = "";
for (let y = -105; y <= 105; y += 3) {
  for (let x = -105; x <= 105; x += 3) {
    const z = Math.sqrt(106 ** 2 - x ** 2 - y ** 2);
    if (!Number.isFinite(z)) continue;
    const lon = 90 + Math.atan2(x, z) * 90 / Math.PI;
    const lat = 45 + Math.asin(y / 106) * 90 / Math.PI;
    const size = ctx.isPointInPath(land, lon, lat, "evenodd") ? 2.3 : 0.65;
    dots += `M${112 + x} ${110 + y}h${size}v${size}h-${size}Z`;
  }
}
const globe = document.createElementNS(map.namespaceURI, "path");
globe.setAttribute("d", dots);
byId("earth").append(globe);

// STAC lead_time maxima in days. Prefer the shortest virtual forecast
// covering the requested day. The materialized 35-day store interpolates
// its coarser source to 0.25° after hour 240.
const forecasts = [
  [10, "10-day-0-25-degree-virtual", "0.25°"],
  [16, "16-day-0-5-degree-virtual", "0.5°"],
  [35, "35-day-0-5-degree-virtual", "0.5°"],
  [35, "35-day", null],
];
const range = document.querySelector("#gefs input");
const rows = forecasts.map(([days, suffix, spacing]) => {
  const item = document.createElement("li");
  const link = document.createElement("a");
  link.textContent = `${days} d · ${suffix.endsWith("virtual") ? "virtual" : "stored"}`;
  item.style.setProperty("--reach", `${100 * days / 35}%`);
  const resolution = document.createElement("span");
  item.append(link, document.createElement("i"), resolution);
  document.querySelector("#gefs ul").append(item);
  return { days, id: "noaa-gefs-forecast-" + suffix, link, spacing, resolution };
});

function updateForecast() {
  const day = range.valueAsNumber;
  const best = rows.find((row) => day <= row.days);
  range.setAttribute("aria-valuetext", `Day ${day}`);
  byId("day").textContent = `Day ${day}`;
  byId("hours").textContent = `${day * 24} h`;
  byId("spacing").textContent = best.spacing;
  const step = best.days === 10 ? 9 : 18;
  byId("mesh").setAttribute("width", step);
  byId("mesh").setAttribute("height", step);
  for (const { days, link, id, resolution, spacing } of rows) {
    resolution.textContent = spacing ?? best.spacing;
    if (day <= days) link.href = `/catalog/${id}/`;
    else link.removeAttribute("href");
  }
  byId("forecast").textContent = best.id;
  byId("lead").textContent = `lead_time="${day * 24}h"`;
}
range.addEventListener("input", updateForecast);
updateForecast();
