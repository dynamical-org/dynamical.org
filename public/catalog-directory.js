const directory = document.querySelector(".catalog-browser");
const panel = directory.querySelector(".catalog-filter");
const options = [...panel.querySelectorAll("button[data-dimension]")];
const dimensions = ["kind", "forecast-type", "coverage", "reach", "grid"];
const forecastOnly = panel.querySelectorAll("[data-forecast-only]");
const analysisNotice = panel.querySelector("[data-analysis-only]");
const exactFilters = panel.querySelector("[data-exact-filters]");
const clear = panel.querySelector("[data-clear]");
const count = panel.querySelector("[data-model-count]");
const inspection = panel.querySelector("[data-inspection]");
const [inspectedName, inspectedOptions] = inspection.querySelectorAll("span");
const unpin = panel.querySelector("[data-unpin]");
const empty = directory.querySelector("[data-no-matches]");
const models = [...directory.querySelectorAll("[data-datasets]")].map((row) => ({
  row,
  name: row.querySelector("a strong").textContent,
  datasets: JSON.parse(row.dataset.datasets),
  inspect: row.querySelector("[data-inspect]"),
}));
const datasets = models.flatMap((model) => model.datasets);
const reachLabel = (value) => value === "analysis" ? "Analyses" : value.replaceAll("-", " ");
const exact = {
  reach: new Map(datasets.filter(({ reach }) => reach).map(({ reach }) => [reach, reachLabel(reach)])),
  grid: new Map(datasets.flatMap(({ grids }) => grids).map(({ value }) => [value, value])),
};
const allowed = Object.fromEntries(dimensions.map((dimension) => [dimension, new Set(exact[dimension]?.keys())]));
for (const option of options) allowed[option.dataset.dimension].add(option.value);

let hovered;
let focused;
let pinned;

function matches(dataset, selected) {
  return (!selected.kind.size || selected.kind.has(dataset.kind))
    && (!selected["forecast-type"].size || selected["forecast-type"].has(typeFilter(dataset)))
    && (!selected.coverage.size || selected.coverage.has(dataset.coverage))
    && (!selected.reach.size || selected.reach.has(dataset.reachBand) || selected.reach.has(dataset.reach))
    && (!selected.grid.size || dataset.grids.some(({ band, value, from, through }) =>
      (selected.grid.has(band) || selected.grid.has(value))
        && (!selected.reach.size || dataset.kind !== "forecast" || from === undefined
          || (dataset.maxLead !== null && dataset.maxLead >= from && dataset.maxLead <= through)),
    ));
}

function typeFilter({ forecastType }) {
  if (forecastType === "single") return "single";
  return forecastType ? "ensemble" : null;
}

function offers(dataset, dimension, value) {
  if (dimension === "grid") return dataset.grids.some(({ band }) => band === value);
  if (dimension === "reach") return dataset.reachBand === value;
  if (dimension === "forecast-type") return typeFilter(dataset) === value;
  return dataset[dimension] === value;
}

function inspectionDetails(datasets) {
  const headings = {
    members: "Ensemble members",
    statistics: "Ensemble statistics",
    single: "Single forecast",
  };
  const types = new Set(datasets.map(({ forecastType }) => headings[forecastType]).filter(Boolean));
  const leads = new Set(datasets.filter(({ maxLead }) => maxLead !== null)
    .sort((a, b) => a.maxLead - b.maxLead).map(({ reach }) => reachLabel(reach)));
  const grids = new Set(datasets.flatMap(({ grids }) => grids.map(({ value }) => value)));
  const notes = new Set(datasets.flatMap((dataset) => dataset.notes));
  return [
    [...types].join(", "),
    leads.size && "Max leads " + [...leads].join(", "),
    grids.size && "Native grids " + [...grids].join(", "),
    ...notes,
  ].filter(Boolean).join(" · ");
}

function showInspection() {
  const model = [pinned, hovered, focused].find((entry) => entry && !entry.row.hidden);
  for (const option of options) {
    const offered = model?.datasets.some((dataset) =>
      offers(dataset, option.dataset.dimension, option.value),
    );
    option.toggleAttribute("data-offered", Boolean(offered));
  }
  inspectedName.textContent = model ? model.name : "Hover, focus or inspect a model.";
  inspectedOptions.textContent = model ? inspectionDetails(model.datasets) : "";
  for (const entry of models) entry.inspect.setAttribute("aria-pressed", String(pinned === entry));
  unpin.hidden = !pinned;
}

function selectedFilters(params) {
  return Object.fromEntries(dimensions.map((dimension) => [
    dimension, new Set(params.getAll(dimension).filter((value) => allowed[dimension].has(value))),
  ]));
}

function isAnalysisOnly({ kind }) {
  return kind.has("analysis") && !kind.has("forecast");
}

function normalize(url) {
  const { searchParams } = url;
  const selected = selectedFilters(searchParams);
  // The former index put analyses on the reach axis. Retain the exact legacy
  // OR when a link combines analyses with one or more forecast endpoints.
  if (!selected.kind.size && selected.reach.size === 1 && selected.reach.has("analysis")) {
    searchParams.set("kind", "analysis");
    selected.kind.add("analysis");
  }
  if (isAnalysisOnly(selected)) {
    searchParams.delete("reach");
    searchParams.delete("forecast-type");
  }
}

function showExactFilters(selected) {
  const buttons = [];
  for (const [dimension, name] of [["reach", "reach"], ["grid", "resolution"]]) {
    for (const value of selected[dimension]) {
      const label = exact[dimension].get(value);
      if (!label) continue;
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.exact = dimension;
      button.value = value;
      button.textContent = label + " ×";
      button.setAttribute("aria-label", "Remove exact " + name + ": " + label);
      buttons.push(button);
    }
  }
  exactFilters.querySelector("div").replaceChildren(...buttons);
  exactFilters.hidden = buttons.length === 0;
}

function render() {
  const url = new URL(location.href);
  normalize(url);
  if (url.href !== location.href) history.replaceState(history.state, "", url);
  const selected = selectedFilters(url.searchParams);
  const analysisOnly = isAnalysisOnly(selected);
  for (const fieldset of forecastOnly) fieldset.disabled = analysisOnly;
  analysisNotice.hidden = !analysisOnly;

  for (const option of options) {
    const { dimension } = option.dataset;
    option.setAttribute("aria-pressed", String(selected[dimension].has(option.value)));
  }
  showExactFilters(selected);

  let visible = 0;
  for (const model of models) {
    model.row.hidden = !model.datasets.some((dataset) => matches(dataset, selected));
    if (!model.row.hidden) visible++;
  }
  count.textContent = `${visible} ${visible === 1 ? "model" : "models"}`;
  empty.hidden = visible !== 0;
  if (pinned?.row.hidden) pinned = null;
  if (hovered?.row.hidden) hovered = null;
  if (focused?.row.hidden) focused = null;
  showInspection();
}

function updateUrl(url) {
  normalize(url);
  if (url.href === location.href) return;
  history.pushState(history.state, "", url);
  render();
}

function removeFilter(params, dimension, value) {
  const remaining = params.getAll(dimension).filter((entry) => entry !== value);
  params.delete(dimension);
  for (const entry of remaining) params.append(dimension, entry);
}

function releasePin() {
  pinned = hovered = focused = undefined;
  showInspection();
}

panel.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;

  const url = new URL(location.href);
  if (button === unpin) {
    pinned.inspect.focus();
    releasePin();
  } else if (button === clear) {
    for (const dimension of dimensions) url.searchParams.delete(dimension);
    updateUrl(url);
  } else if (button.dataset.exact) {
    removeFilter(url.searchParams, button.dataset.exact, button.value);
    updateUrl(url);
    (exactFilters.querySelector("button") ?? clear).focus();
  } else if (button.dataset.dimension) {
    const { dimension } = button.dataset;
    if (button.getAttribute("aria-pressed") === "true") {
      removeFilter(url.searchParams, dimension, button.value);
    } else {
      url.searchParams.append(dimension, button.value);
    }
    updateUrl(url);
  }
});

for (const model of models) {
  const { row, inspect } = model;
  row.addEventListener("pointerenter", (event) => {
    if (event.pointerType === "touch") return;
    hovered = model;
    showInspection();
  });
  row.addEventListener("pointerleave", () => {
    if (hovered !== model) return;
    hovered = null;
    showInspection();
  });
  row.addEventListener("focusin", () => {
    hovered = null;
    focused = model;
    showInspection();
  });
  row.addEventListener("focusout", (event) => {
    if (row.contains(event.relatedTarget)) return;
    focused = null;
    showInspection();
  });
  inspect.addEventListener("click", () => {
    if (pinned === model) {
      releasePin();
      return;
    }
    pinned = model;
    showInspection();
    panel.open = true;
    inspection.scrollIntoView({ block: "nearest" });
  });
}

window.addEventListener("popstate", render);
panel.open = !matchMedia("(max-width: 680px)").matches;
render();
for (const { inspect } of models) inspect.hidden = false;
directory.setAttribute("data-ready", "");
panel.hidden = false;
