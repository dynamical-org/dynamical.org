// wxopticon decides which models are late. Its snapshot drives the
// status health link and Pipeline details.
const MINUTE = 60_000;
const MAX_AGE = 10 * MINUTE;
const MAX_DELAY = 365 * 24 * 60 * MINUTE;
const slug = value => typeof value === "string" && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(value);

function utc(value) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|\+00:00)$/.test(value)) return NaN;
  const time = Date.parse(value);
  // Date.parse can roll a nonexistent day into the following month.
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 19) === value.slice(0, 19) ? time : NaN;
}

// Only a fresh, explicitly empty snapshot can give the all-clear.
export function activeDelays(snapshot, now) {
  const at = utc(snapshot?.generated_at);
  if (!Number.isFinite(at) || at > now + 5 * MINUTE || now - at > MAX_AGE) return null;
  if (!Array.isArray(snapshot.delays)) return null;
  const models = new Set();
  const datasets = new Set();
  for (const delay of snapshot.delays) {
    if (!slug(delay?.model_id) || models.has(delay.model_id)) return null;
    if (typeof delay.label !== "string" || !delay.label.trim()) return null;
    const oldest = utc(delay.oldest_init);
    const normal = utc(delay.normal_at);
    if (!(oldest <= normal && normal <= at)) return null;
    if (at - normal > MAX_DELAY) return null;
    if (!Number.isSafeInteger(delay.waiting_count) || delay.waiting_count <= 0) return null;
    const lastArrived = delay.last_arrived_init;
    if (lastArrived !== undefined && !(utc(lastArrived) < oldest)) return null;
    if (!Array.isArray(delay.dataset_ids) || !delay.dataset_ids.length) return null;
    models.add(delay.model_id);
    for (const id of delay.dataset_ids) {
      if (!slug(id) || datasets.has(id)) return null;
      datasets.add(id);
    }
  }
  return snapshot.delays;
}

function modelSummary({ label, waiting_count, last_arrived_init }) {
  const summary = `${label}: waiting on ${waiting_count} ${waiting_count === 1 ? "run" : "runs"}.`;
  if (!last_arrived_init) return summary;
  const end = last_arrived_init.slice(14, 16) === "00" ? 13 : 16;
  const init = last_arrived_init.slice(0, end).replace("T", " ");
  return `${summary} Last arrived: ${init} UTC.`;
}

function modelItem({ summary, ids }, catalog) {
  const item = document.createElement("li");
  item.textContent = summary;
  const list = document.createElement("ul");
  const impact = document.createElement("li");
  impact.textContent = "Impacting: ";
  ids.forEach((id, index) => {
    // Keep punctuation attached when long IDs wrap.
    const entry = document.createElement("span");
    if (catalog.has(id)) {
      const link = document.createElement("a");
      link.href = `/catalog/${id}/`;
      link.textContent = id;
      entry.append(link);
    } else {
      entry.textContent = id;
    }
    if (index < ids.length - 1) entry.append(",");
    impact.append(entry, " ");
  });
  list.append(impact);
  item.append(list);
  return item;
}

function start(health) {
  const url = health.dataset.sourceDelaysUrl;
  const frozenSnapshot = JSON.parse(health.dataset.sourceDelayPreview || "null");
  const details = document.getElementById("source-delays");
  const catalog = details && new Set(details.dataset.catalogIds.split(" "));
  let expiry;
  let loading = false;
  let firstPaint = true;
  let displayed;
  let expires;

  function paint(snapshot) {
    clearTimeout(expiry);
    expires = null;
    const delays = activeDelays(snapshot, frozenSnapshot ? Date.parse(frozenSnapshot.generated_at) : Date.now());
    const count = delays?.length ?? 0;
    const label = `${count || "No"} active source data delay${count === 1 ? "" : "s"}`;
    if (delays && !frozenSnapshot) {
      expires = Date.parse(snapshot.generated_at) + MAX_AGE + 1;
      expiry = setTimeout(() => paint(null), expires - Date.now());
    }
    const link = health.querySelector("a");
    health.dataset.state = !delays ? "unavailable" : count ? "down" : "nominal";
    const fallback = health.querySelector("[data-health-label]");
    fallback.hidden = !!delays;
    if (firstPaint) fallback.querySelector("strong").textContent = "unavailable";
    if (!delays && link === document.activeElement) health.focus({ preventScroll: true });
    link.hidden = !delays;
    if (link.textContent !== label) link.textContent = label;
    if (details) {
      const rows = (delays ?? []).map(delay => ({
        summary: modelSummary(delay),
        ids: delay.dataset_ids,
      }));
      const next = JSON.stringify(rows);
      if (displayed === next) return;
      displayed = next;

      const list = details.querySelector("ul");
      const focused = details.contains(document.activeElement) && document.activeElement;
      const rect = focused && focused.getBoundingClientRect();
      list.replaceChildren(...rows.map(row => modelItem(row, catalog)));
      details.hidden = count === 0;
      if (focused && (details.hidden || focused.href)) {
        const retained = [...list.querySelectorAll("a")].find(link => link.href === focused.href);
        // A reader may have scrolled down to the pipeline while focus stayed here.
        (retained ?? health).focus({ preventScroll: rect.bottom <= 0 || rect.top >= innerHeight });
      }
      if (firstPaint && location.hash === "#source-delays") {
        const focusTarget = () => {
          if (document.activeElement === document.body) (details.hidden ? health : details).focus();
        };
        // A hidden fragment clears focus when the browser finishes loading.
        if (count || document.readyState === "complete") focusTarget();
        else window.addEventListener("load", focusTarget, { once: true });
      }
    }
    firstPaint = false;
  }

  async function refresh() {
    if (document.hidden || loading) return;
    loading = true;
    let snapshot;
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (response.ok) snapshot = await response.json();
    } catch { /* Missing or unreadable data means unavailable. */ }
    loading = false;
    paint(snapshot);
  }

  if (frozenSnapshot) {
    paint(frozenSnapshot);
    return;
  }
  refresh();
  setInterval(refresh, 5 * MINUTE);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return;
    if (expires && Date.now() >= expires) paint(null);
    refresh();
  });
}

if (typeof document !== "undefined") {
  const health = document.querySelector('[data-slot="source-health"]');
  if (health) start(health);
}
