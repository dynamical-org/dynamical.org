const views = document.querySelector("[data-comparison-views]");
const comparison = document.querySelector(".model-options");
const overview = document.querySelector("[data-model-overview]");
const destinations = [...views.querySelectorAll("a")].map((link) => ({
  link,
  view: new URL(link.href).searchParams.get("view"),
}));
const view = new URL(location.href).searchParams.get("view");

function updateViewLinks() {
  const url = new URL(location.href);
  for (const { link, view: destination } of destinations) {
    url.searchParams.set("view", destination);
    link.href = url;
    if (destination === view) link.setAttribute("aria-current", "page");
  }
}

function startMinimap() {
  const panel = comparison.querySelector("[data-minimap]");
  const heading = panel.querySelector("h2");
  const clear = panel.querySelector("[data-clear-pin]");
  const [status, spokenOptions] = panel.querySelectorAll('[role="status"] span');
  const detail = panel.querySelector("[data-inspection-detail]");
  const results = panel.querySelector("[data-matching-datasets]");
  const resultList = results.querySelector("ul");
  const modelName = views.closest(".content").querySelector("h1").textContent;
  const rows = [...comparison.querySelectorAll("[data-model-dataset]")].map((element) => ({
    element,
    title: element.querySelector('strong[id^="dataset-"]'),
    inspect: element.querySelector("[data-inspect-dataset]"),
    matchLabel: element.querySelector("[data-match-label]"),
    marks: [...element.querySelectorAll("[data-row-marks] [data-mark]")].map((mark) => ({
      dimension: mark.dataset.mark,
      value: mark.dataset.value,
      range: mark.dataset.range,
      label: mark.querySelector("[data-option-label]").textContent,
    })),
  }));

  const options = [...panel.querySelectorAll("button[data-mark]")].map((button) => ({
    element: button,
    label: button.querySelector("[data-option-label]").textContent,
    matching: new Map(rows.flatMap((row) => {
      const marks = row.marks.filter(({ dimension, value }) =>
        dimension === button.dataset.mark && value === button.value,
      );
      return marks.length ? [[row, marks]] : [];
    })),
  }));

  let hovered;
  let focused;
  let pinned;
  let previousDataset;
  let previousOption;

  function showResults(option) {
    if (option === previousOption) return;
    previousOption = option;
    results.hidden = !option;
    if (!option) results.open = false;
    const items = [];
    for (const [row, marks] of option?.matching ?? []) {
      const item = document.createElement("li");
      const link = document.createElement("a");
      link.href = "#" + row.title.id;
      const title = row.title.textContent;
      const short = title.startsWith(modelName + " ") ? title.slice(modelName.length + 1) : title;
      link.textContent = short.charAt(0).toUpperCase() + short.slice(1);
      item.append(link);
      const ranges = marks.flatMap(({ range }) => range ? [range] : []);
      if (ranges.length) item.append(" · " + ranges.join(", "));
      items.push(item);
    }
    resultList.replaceChildren(...items);
  }

  function showDataset(dataset) {
    if (dataset === previousDataset) return;
    previousDataset = dataset;
    const ranges = dataset?.marks.filter(({ range }) => range) ?? [];
    const notes = dataset?.element.dataset.notes;
    const pieces = ranges.map(({ label, range }) => {
      const value = document.createElement("span");
      const lead = document.createElement("span");
      lead.textContent = range;
      value.append(label + " · ", lead);
      return value;
    });
    if (notes) pieces.push(notes);
    detail.replaceChildren(...pieces.flatMap((piece, index) => index ? [" / ", piece] : [piece]));
    detail.hidden = !pieces.length;
  }

  function renderInspection() {
    // Keep the current links in place while focus is in the match list.
    const active = results.contains(document.activeElement) && focused
      ? focused : hovered ?? focused ?? pinned;
    // A pinned relationship stays visible during a preview in the other direction.
    const dataset = active?.marks ? active : pinned?.marks ? pinned : undefined;
    const option = active?.matching ? active : pinned?.matching ? pinned : undefined;

    for (const row of rows) {
      const matches = option?.matching.has(row) ?? false;
      row.element.toggleAttribute("data-inspected", dataset === row);
      row.element.toggleAttribute("data-option-match", matches);
      row.matchLabel.hidden = !matches;
      row.inspect.setAttribute("aria-pressed", String(pinned === row));
    }
    for (const item of options) {
      item.element.toggleAttribute("data-offered", Boolean(dataset && item.matching.has(dataset)));
      item.element.toggleAttribute("data-previewed", active === item && pinned !== item);
      item.element.setAttribute("aria-pressed", String(pinned === item));
    }

    const count = option?.matching.size;
    const label = active?.marks ? active.title.textContent
      : option ? `${option.label} · ${count} matching ${count === 1 ? "dataset" : "datasets"}`
        : "Inspect a dataset or choose an option.";
    if (status.textContent !== label) status.textContent = label;
    const spoken = dataset?.marks.map(({ label, range }) =>
      range ? `${label}, ${range}` : label,
    ).join("; ") ?? "";
    if (spokenOptions.textContent !== spoken) spokenOptions.textContent = spoken;
    clear.hidden = !pinned;
    showDataset(dataset);
    showResults(option);
  }

  function releasePin() {
    pinned = hovered = focused = undefined;
    renderInspection();
  }

  function preview(item, trigger) {
    const { element } = item;
    element.addEventListener("pointerenter", (event) => {
      if (event.pointerType === "touch") return;
      hovered = item;
      renderInspection();
    });
    element.addEventListener("pointerleave", () => {
      if (hovered !== item) return;
      hovered = undefined;
      renderInspection();
    });
    element.addEventListener("focusin", (event) => {
      // A touch-induced preview can shift the row before the tap becomes a click.
      if (!event.target.matches(":focus-visible")) return;
      hovered = undefined;
      focused = item;
      renderInspection();
    });
    element.addEventListener("focusout", (event) => {
      if (focused !== item || element.contains(event.relatedTarget)
        || results.contains(event.relatedTarget)) return;
      focused = undefined;
      renderInspection();
    });
    trigger.addEventListener("click", () => {
      if (pinned === item) {
        releasePin();
      } else {
        pinned = item;
        renderInspection();
      }
    });
  }

  results.addEventListener("focusin", (event) => {
    if (results.contains(event.relatedTarget)) return;
    focused = previousOption;
    hovered = undefined;
    renderInspection();
  });
  results.addEventListener("focusout", (event) => {
    if (results.contains(event.relatedTarget) || event.relatedTarget === focused?.element) return;
    focused = undefined;
    renderInspection();
  });

  for (const row of rows) {
    preview(row, row.inspect);
    row.inspect.closest("[data-row-controls]").hidden = false;
  }
  for (const option of options) preview(option, option.element);
  clear.addEventListener("click", () => {
    heading.focus({ preventScroll: true });
    releasePin();
  });
  panel.hidden = false;
}

updateViewLinks();
window.addEventListener("hashchange", updateViewLinks);
views.hidden = false;

if (destinations.some((destination) => destination.view === view)) {
  comparison.dataset.view = view;
  overview.hidden = true;
  if (view === "rows") {
    for (const marks of comparison.querySelectorAll("[data-row-marks]")) marks.hidden = false;
  } else {
    startMinimap();
  }

  // The enhanced layout changes where existing dataset fragments land.
  if (location.hash) {
    requestAnimationFrame(() => document.querySelector(":target")?.scrollIntoView());
  }
}
