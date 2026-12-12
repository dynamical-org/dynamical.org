const directory = document.querySelector(".catalog-browser");
const panel = directory.querySelector(".catalog-filter");
const options = [...panel.querySelectorAll("button[data-dimension]")];
const dimensions = ["coverage", "reach", "grid"];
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

let hovered;
let focused;
let pinned;

function matches(dataset, selected) {
  return (!selected.coverage.size || selected.coverage.has(dataset.coverage))
    && (!selected.reach.size || selected.reach.has(dataset.reach))
    && (!selected.grid.size || dataset.grids.some(({ value, from, through }) =>
      selected.grid.has(value) && (!selected.reach.size || from === undefined
        || (dataset.maxLead !== null && dataset.maxLead >= from && dataset.maxLead <= through)),
    ));
}

function offers(dataset, dimension, value) {
  return dimension === "grid" ? dataset.grids.some((grid) => grid.value === value)
    : dataset[dimension] === value;
}

function showInspection() {
  const model = [pinned, hovered, focused].find((entry) => entry && !entry.row.hidden);
  const labels = [];
  for (const option of options) {
    const offered = model?.datasets.some((dataset) =>
      offers(dataset, option.dataset.dimension, option.value),
    );
    option.toggleAttribute("data-offered", Boolean(offered));
    if (offered) labels.push(option.textContent.trim());
  }
  inspectedName.textContent = model ? model.name : "Hover, focus or inspect a model.";
  const notes = model ? new Set(model.datasets.flatMap((dataset) => dataset.notes)) : [];
  inspectedOptions.textContent = [...labels, ...notes].join(", ");
  for (const entry of models) entry.inspect.setAttribute("aria-pressed", String(pinned === entry));
  unpin.hidden = !pinned;
}

function render() {
  const params = new URL(location.href).searchParams;
  const selected = Object.fromEntries(dimensions.map((dimension) => [dimension, new Set()]));
  for (const option of options) {
    const { dimension } = option.dataset;
    const active = params.getAll(dimension).includes(option.value);
    option.setAttribute("aria-pressed", String(active));
    if (active) selected[dimension].add(option.value);
  }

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
  if (url.href === location.href) return;
  history.pushState(history.state, "", url);
  render();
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
  } else if (button.hasAttribute("data-clear")) {
    for (const dimension of dimensions) url.searchParams.delete(dimension);
    updateUrl(url);
  } else if (button.dataset.dimension) {
    const { dimension } = button.dataset;
    if (button.getAttribute("aria-pressed") === "true") {
      url.searchParams.delete(dimension, button.value);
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
