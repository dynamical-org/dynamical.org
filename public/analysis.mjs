import { html, render, useEffect, useLayoutEffect, useMemo, useRef, useState } from "./vendor/preact-htm.mjs";
import {
  Advisories,
  TimeNode,
  TocTree,
  agencyGroups,
  clockTime,
  createStore,
  displayRowLabel,
  displaySource,
  formatDuration,
  formatSignedLatency,
  initParts,
  selectedTimeZone,
  timingBaselineNote,
} from "./pipeline.mjs";
import { agencyHealth, renderHealth, systemHealth } from "./status-health.mjs";
import { setupTimeToggle } from "./status-time.mjs";

const ANALYSIS_VERSIONS = new Set([1]);
const STEP_STATES = new Set(["complete", "pending", "in_flight", "failed", "unobserved"]);
const TIMINGS = new Set([null, "on_time", "delayed"]);
const ADVISORY_LABEL = "upstream analysis sources";
const POLL_INTERVAL_MS = 15_000;
const HEALTH_REFRESH_INTERVAL_MS = 5 * 60_000;
const STALE_AFTER_MS = 10 * 60_000;
const FETCH_TIMEOUT_MS = 10_000;

const MAX_RECENT_STEPS = 96;
const LANE_SLOTS = 24;
const CELL_PX = 10;
const RUN_GAP_PX = 5;
const CLUMP_GAP_PX = 1;
const STEP_GAP_PX = 2;

function isTimestamp(value) {
  return typeof value === "string" && /(?:Z|\+00:?00)$/.test(value) && Number.isFinite(Date.parse(value));
}

const isString = (value) => typeof value === "string";
const isId = (value) => isString(value) && value.length > 0;
const nullableTimestamp = (value) => value === null || isTimestamp(value);
const nullableSeconds = (value) => value === null || Number.isFinite(value);
const nullableCount = (value) => value === null || (Number.isInteger(value) && value >= 0);

function validStats(stats) {
  return stats === null || (stats &&
    [stats.p50_s, stats.p95_s, stats.p99_s].every(nullableSeconds) &&
    [stats.sample_step_count, stats.sample_day_count].every(nullableCount));
}

function validStep(step) {
  return step &&
    isTimestamp(step.valid_time) &&
    STEP_STATES.has(step.status) && TIMINGS.has(step.timing) &&
    [step.source_at, step.completed_at].every(nullableTimestamp) &&
    [step.latency_s, step.lag_s].every(nullableSeconds) &&
    (step.due_at == null || isTimestamp(step.due_at));
}

function validSource(source) {
  return source === null ||
    (source && isId(source.id) && (source.page === null || isString(source.page)) &&
      nullableSeconds(source.budget_after_source_s));
}

function validProduct(product) {
  if (
    !product || !isId(product.id) || !isString(product.row_label) ||
    product.kind !== "analysis" ||
    !(product.source_label === null || isString(product.source_label)) ||
    !isString(product.cadence_label) || typeof product.dynamical !== "boolean" ||
    !Number.isInteger(product.cadence_minutes) || product.cadence_minutes <= 0 ||
    !validSource(product.source) || !validStats(product.stats?.latency) ||
    !(product.stats.lag_behind_source === null ||
      (validStats(product.stats.lag_behind_source) && isString(product.stats.lag_behind_source.status))) ||
    !Array.isArray(product.active_advisories) || !product.active_advisories.every(isString) ||
    !Array.isArray(product.recent_steps)
  ) return false;

  const { latest, next, recent_steps: steps } = product;
  return (latest === null ||
    (latest && isTimestamp(latest.valid_time) && nullableTimestamp(latest.completed_at) && nullableSeconds(latest.lag_s))) &&
    (next === null || (next && isTimestamp(next.valid_time) && nullableTimestamp(next.expected_at))) &&
    steps.every((step, index) => validStep(step) && (
      index === 0 || Date.parse(steps[index - 1].valid_time) < Date.parse(step.valid_time)
    ));
}

export function validateAnalysis(data) {
  if (
    !ANALYSIS_VERSIONS.has(data?.v) || !isTimestamp(data.generated_at) ||
    !Array.isArray(data.groups) || !Array.isArray(data.advisories)
  ) throw new TypeError("Invalid analysis dashboard");

  for (const group of data.groups) {
    if (!group || !isId(group.id) || !isString(group.label) || !isString(group.agency) ||
      !Array.isArray(group.products)) {
      throw new TypeError("Invalid analysis group");
    }
    if (!group.products.every(validProduct)) throw new TypeError("Invalid analysis product or step");
  }
  return data;
}

function dashboardForDisplay(data) {
  return {
    ...data,
    // The shared banner and health strip both need a displayable agency.
    advisories: data.advisories.filter((advisory) => isString(advisory?.agency)),
    groups: data.groups.filter(({ products }) => products.length > 0).map((group) => ({
      ...group,
      products: group.products.map((product) => ({
        ...product,
        recent_steps: product.recent_steps.slice(-MAX_RECENT_STEPS),
      })),
    })),
  };
}

function timeBounds(steps) {
  if (!steps.length) return null;
  const times = steps.map((step) => Date.parse(step.valid_time));
  return [Math.min(...times), Math.max(...times)];
}

export function lanesFor(steps, cadenceMinutes, bounds = timeBounds(steps)) {
  if (!bounds) return [];
  const slotMs = cadenceMinutes * 60_000;
  const span = slotMs * LANE_SLOTS;
  const first = Math.floor(bounds[0] / span) * span;
  const last = Math.floor(bounds[1] / span) * span;
  const lanes = Array.from({ length: (last - first) / span + 1 }, (_, index) => ({
    start: first + index * span,
    slots: Array.from({ length: LANE_SLOTS }),
  }));
  for (const step of steps) {
    const offset = Date.parse(step.valid_time) - first;
    const lane = Math.floor(offset / span);
    const slot = Math.floor((offset % span) / slotMs);
    lanes[lane].slots[slot] = step;
  }
  // Trim by the group's window, so a missing step in one product stays visible.
  if (first < bounds[0] && lanes.length > 1) lanes.shift();
  return lanes;
}

export function stepClumps(steps) {
  const clumps = [];
  for (const step of steps) {
    const clump = clumps.at(-1);
    if (isTimestamp(step.run_time) && clump?.[0].run_time === step.run_time) clump.push(step);
    else clumps.push([step]);
  }
  return clumps;
}

function stepGaps(steps) {
  const clumps = stepClumps(steps);
  const grouped = steps.some(({ run_time }) => isTimestamp(run_time));
  return new Map(clumps.flatMap((clump) => clump.map((step, index) => [
    step, grouped ? (index === clump.length - 1 ? RUN_GAP_PX : CLUMP_GAP_PX) : STEP_GAP_PX,
  ])));
}

function stepsThatFit(steps, gaps, width) {
  let start = steps.length;
  let used = 0;
  while (start > 0) {
    const gap = start === steps.length ? 0 : gaps.get(steps[start - 1]);
    if (used + CELL_PX + gap > width) break;
    used += CELL_PX + gap;
    start -= 1;
  }
  return steps.slice(start);
}

export function sourceHref(source) {
  if (source.page === "analysis") return `#analysis-product-${encodeURIComponent(source.id)}`;
  if (source.page === "forecasts") return `/status/pipeline/#pipeline-product-${encodeURIComponent(source.id)}`;
  return null;
}

function outstandingState(product, step) {
  if (product.dynamical && product.source) return step.source_at === null ? "waiting on source" : "processing";
  return step.status === "pending" ? "not yet published" : "in flight";
}

export function summaryOf(product) {
  const { latest } = product;
  const step = product.recent_steps.find(({ status }) => status === "pending" || status === "in_flight");
  const latestStep = latest && product.recent_steps.find(
    ({ valid_time }) => valid_time === latest.valid_time,
  );
  const latency = latestStep ? latestStep.latency_s : (
    latest?.completed_at ? (Date.parse(latest.completed_at) - Date.parse(latest.valid_time)) / 1000 : null
  );
  return {
    latest: latest && {
      validTime: latest.valid_time,
      seconds: latest.lag_s ?? latency,
      reference: latest.lag_s === null ? "after valid time" : "behind source",
    },
    outstanding: step ? {
      validTime: step.valid_time,
      state: outstandingState(product, step),
      timing: step.timing,
      dueAt: step.due_at ?? null,
    } : null,
    next: step ? null : product.next,
  };
}

const labelOf = (value) => value?.replaceAll("_", " ") ?? "—";
const dateTimeFormats = new Map();

function localZoneSuffix(timestamp, zone) {
  return initParts(timestamp, zone).time.slice(2);
}

function dateTime(timestamp, zone) {
  if (timestamp == null) return "—";
  if (!dateTimeFormats.has(zone)) {
    dateTimeFormats.set(zone, new Intl.DateTimeFormat("en-GB", {
      day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit",
      hourCycle: "h23", timeZone: zone,
    }));
  }
  const date = dateTimeFormats.get(zone).format(new Date(timestamp));
  return date + (zone === "UTC" ? " UTC" : localZoneSuffix(timestamp, zone));
}

function cellTitle(step, zone) {
  return [
    `Valid time: ${dateTime(step.valid_time, zone)}`,
    `Status: ${labelOf(step.status)}`,
    `Timing: ${labelOf(step.timing)}`,
    `Source: ${dateTime(step.source_at, zone)}`,
    `Completed: ${dateTime(step.completed_at, zone)}`,
    `Latency: ${formatSignedLatency(step.latency_s)}`,
    `Lag: ${formatSignedLatency(step.lag_s)}`,
    ...(step.due_at ? [`Due: ${dateTime(step.due_at, zone)}`] : []),
  ].join("\n");
}

function StepCell({ step, zone, column, gap }) {
  const style = {
    gridColumn: column,
    "--step-gap": `${gap}px`,
    "--cell-width": `calc(100% - ${gap}px)`,
    "--fill": step.status === "complete" || step.status === "in_flight" ? "100%" : "0%",
  };
  return html`<div class=${`pipeline-cell g-${step.status}`}
    data-valid-time=${step.valid_time} data-timing=${step.timing}
    title=${cellTitle(step, zone)} style=${style}>
    <div class="pipeline-cell-fill"></div>
  </div>`;
}

function laneTicks(cadence) {
  const spanMinutes = LANE_SLOTS * cadence;
  const interval = Math.max(4 * cadence, spanMinutes <= 360 ? 60 : spanMinutes < 1440 ? 180 : 360);
  return Array.from({ length: LANE_SLOTS }, (_, slot) => {
    const minutes = slot * cadence;
    if (minutes % interval) return null;
    const hours = minutes / 60;
    const label = spanMinutes === 1440 ? String(hours).padStart(2, "0") : `+${hours}h`;
    return html`<span key=${slot} style=${{ gridColumn: slot + 2 }}>${label}</span>`;
  });
}

function LaneField({ steps, bounds, cadence, zone, rowName }) {
  const lanes = lanesFor(steps, cadence, bounds);
  if (!lanes.length) return null;
  const gaps = stepGaps(lanes.flatMap(({ slots }) => slots.filter(Boolean)));
  return html`<div class="analysis-field" role="group" aria-label=${`${rowName}: recent steps`}>
    <div aria-hidden="true">
      <span>UTC</span>
      ${laneTicks(cadence)}
    </div>
    ${lanes.map(({ start, slots }) => {
      const iso = new Date(start).toISOString();
      const midnight = iso.slice(11, 16) === "00:00";
      const label = cadence * LANE_SLOTS >= 1440 || midnight ? iso.slice(5, 10) : `${iso.slice(11, 13)}Z`;
      return html`<div key=${start}>
        <time datetime=${iso} title=${dateTime(start, "UTC")}>${label}</time>
        ${slots.map((step, slot) => step && html`<${StepCell}
          key=${step.valid_time} step=${step} zone=${zone} column=${slot + 2} gap=${gaps.get(step)}
        />`)}
      </div>`;
    })}
  </div>`;
}

function SingleStrip({ steps, zone, rowName }) {
  const strip = useRef(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const node = strip.current;
    const measure = () => setWidth(node.clientWidth);
    const observer = new ResizeObserver(measure);
    measure();
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const gaps = stepGaps(steps);
  return html`<div class="analysis-field" data-strip="single" ref=${strip}
    role="group" aria-label=${`${rowName}: recent steps`}>
    ${stepsThatFit(steps, gaps, width).map((step) => html`<${StepCell}
      key=${step.valid_time} step=${step} zone=${zone} gap=${gaps.get(step)}
    />`)}
  </div>`;
}

function StepField({ product, bounds, zone, singleStrip, rowName }) {
  const steps = product.recent_steps;
  return singleStrip
    ? html`<${SingleStrip} steps=${steps} zone=${zone} rowName=${rowName} />`
    : html`<${LaneField} steps=${steps} bounds=${bounds} cadence=${product.cadence_minutes}
      zone=${zone} rowName=${rowName} />`;
}

function fieldOf(product) {
  switch (product.kind) {
    case "analysis": return StepField;
  }
}

function timeLabel(timestamp, zone) {
  return clockTime(timestamp, zone) + (zone === "UTC" ? "Z" : localZoneSuffix(timestamp, zone));
}

function StepTime({ timestamp, zone, withDate }) {
  const prefix = withDate ? `${initParts(timestamp, zone).date} ` : "";
  return html`<time datetime=${timestamp} title=${dateTime(timestamp, zone)}>
    ${prefix + timeLabel(timestamp, zone)}
  </time>`;
}

function Countdown({ timestamp, now, past, prefix = "" }) {
  const seconds = Math.ceil((Date.parse(timestamp) - now) / 1000);
  if (seconds <= 0 && !past) return null;
  return html`<span aria-live="off">
    ${seconds > 0 ? `${prefix}in ${formatDuration(seconds)}` : `${formatDuration(-seconds)} ago`}
  </span>`;
}

function Summary({ summary, zone, now }) {
  const { latest, outstanding, next } = summary;
  return html`
    <strong>Latest ${latest ? html`<${StepTime} timestamp=${latest.validTime} zone=${zone} withDate />` : "—"}</strong>
    ${latest?.seconds != null && html`<span>${formatSignedLatency(latest.seconds)} ${latest.reference}</span>`}
    ${outstanding && html`
      <span><${StepTime} timestamp=${outstanding.validTime} zone=${zone} withDate /></span>
      <span>${outstanding.state}</span>
      ${outstanding.timing && html`<span data-timing=${outstanding.timing}>${labelOf(outstanding.timing)}</span>`}
      ${outstanding.dueAt && html`<span>due <${StepTime} timestamp=${outstanding.dueAt} zone=${zone} /></span>
        <${Countdown} timestamp=${outstanding.dueAt} now=${now} past />`}
    `}
    ${next && html`
      <span>next step <${StepTime} timestamp=${next.valid_time} zone=${zone} />${next.expected_at &&
        html` · typically ~<${StepTime} timestamp=${next.expected_at} zone=${zone} />`}</span>
      ${isTimestamp(next.due_at) && html`<span>due <${StepTime} timestamp=${next.due_at} zone=${zone} /></span>`}
      <${Countdown} timestamp=${next.valid_time} now=${now} prefix="step " />
    `}
  `;
}

function StatsRow({ label, stats, budget }) {
  return html`<tr>
    <th scope="row">${label}</th>
    ${[stats.p50_s, stats.p95_s, stats.p99_s].map((value) => html`<td>${formatSignedLatency(value)}</td>`)}
    <td>${stats.sample_step_count ?? "—"}</td>
    <td>${stats.sample_day_count ?? "—"}</td>
    <td>${labelOf(stats.status)}</td>
    <td>${formatSignedLatency(budget)}</td>
  </tr>`;
}

function StepChart({ product, zone }) {
  const svg = useRef(null);
  const [width, setWidth] = useState(300);
  const steps = product.recent_steps;
  const label = product.source ? "Lag behind source" : "Latency after valid time";
  const metric = product.source ? "lag_s" : "latency_s";
  const budget = product.source?.budget_after_source_s;
  const measured = steps.filter((step) => step[metric] !== null);
  const mounted = measured.length > 0 || budget != null;
  useLayoutEffect(() => {
    const node = svg.current;
    if (!node) return;
    const measure = () => setWidth(node.getBoundingClientRect().width);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [mounted]);
  if (!mounted) return null;

  const values = measured.map((step) => step[metric]);
  if (budget != null) values.push(budget);
  const min = Math.min(0, ...values);
  const max = Math.max(min + 1, ...values);
  const y = (seconds) => 73 - (seconds - min) * 56 / (max - min);
  const [first, last] = timeBounds(steps) ?? [0, 0];
  const right = width - 10;
  const left = 46;
  const x = (timestamp) => first === last
    ? (left + right) / 2
    : left + (Date.parse(timestamp) - first) * (right - left) / (last - first);
  const timeTicks = steps.length ? [...new Set([steps[0].valid_time, steps.at(-1).valid_time])] : [];

  return html`<figure class="pipeline-runs">
    <figcaption>${label}${budget != null && ` · budget ${formatSignedLatency(budget)}`}</figcaption>
    <svg ref=${svg} viewBox=${`0 0 ${width} 92`} role="img" aria-label=${`${label} over recent steps`}>
      <line x1="43" x2=${width - 6} y1=${y(0)} y2=${y(0)} />
      <text x="38" y=${y(0) + 3} text-anchor="end">0s</text>
      <text x="38" y=${y(max) + 3} text-anchor="end">${formatSignedLatency(max)}</text>
      ${min < 0 && html`<text x="38" y=${y(min) + 3} text-anchor="end">${formatSignedLatency(min)}</text>`}
      ${budget != null && html`<line data-budget="" x1="43" x2=${width - 6} y1=${y(budget)} y2=${y(budget)} />`}
      ${timeTicks.map((timestamp, index) => html`<text key=${timestamp} x=${x(timestamp)} y="89"
        text-anchor=${timeTicks.length === 1 ? "middle" : index === 0 ? "start" : "end"}>
        ${initParts(timestamp, zone).date} ${timeLabel(timestamp, zone)}
      </text>`)}
      ${measured.map((step) => html`<circle key=${step.valid_time} cx=${x(step.valid_time)}
        cy=${y(step[metric])} r=${step.timing === "delayed" ? 3.5 : 2} data-timing=${step.timing}>
        <title>${dateTime(step.valid_time, zone)} · ${formatSignedLatency(step[metric])}</title>
      </circle>`)}
    </svg>
  </figure>`;
}

function Details({ product, zone, rowName }) {
  const { latency, lag_behind_source: lag } = product.stats;
  const note = timingBaselineNote(product);
  const statsName = `${rowName}: timing statistics`;
  return html`
    <div class="table-container" tabindex="0" role="region" aria-label=${statsName}>
      <table aria-label=${statsName}>
        <thead><tr>
          <th scope="col">Measure</th><th scope="col">p50</th><th scope="col">p95</th><th scope="col">p99</th>
          <th scope="col">Steps</th><th scope="col">Days</th><th scope="col">Status</th><th scope="col">Budget</th>
        </tr></thead>
        <tbody>
          ${latency && html`<${StatsRow} label="Latency after valid time" stats=${latency} />`}
          ${lag && html`<${StatsRow} label="Lag behind source" stats=${lag} budget=${product.source?.budget_after_source_s} />`}
        </tbody>
      </table>
    </div>
    ${note && html`<p class="pipeline-source-meta">Timing baseline · ${note}</p>`}
    <${StepChart} product=${product} zone=${zone} />
  `;
}

function Row({ product, groupLabel, sourceName, advisory, bounds, zone, now, singleStrip }) {
  const [expanded, setExpanded] = useState(false);
  const id = `analysis-product-${product.id}`;
  const href = product.source && sourceHref(product.source);
  const label = displayRowLabel(product.row_label);
  const rowName = `${groupLabel} · ${label}`;
  const field = useMemo(() => {
    const Field = fieldOf(product);
    return html`<${Field} product=${product} bounds=${bounds} zone=${zone} singleStrip=${singleStrip} rowName=${rowName} />`;
  }, [product, bounds, zone, singleStrip, rowName]);
  const summary = useMemo(() => summaryOf(product), [product]);
  const details = useMemo(
    () => expanded && html`<${Details} product=${product} zone=${zone} rowName=${rowName} />`,
    [expanded, product, zone, rowName],
  );

  return html`<section class="pipeline-row" id=${id}>
    <header>
      <strong>${label}</strong>
      <div class="pipeline-source-meta">
        ${product.source_label && product.source_label !== product.row_label &&
          html`<div>${displaySource(product.source_label)}</div>`}
        <div>${product.cadence_label}</div>
        ${product.source && html`<div>${"timed against "}
          ${href ? html`<a href=${href}>${sourceName}</a>` : sourceName}
        </div>`}
        ${advisory && html`<div class="pipeline-row-advisory">⚠ ${advisory}</div>`}
      </div>
    </header>
    <div class="pipeline-row-body">
      <div class="pipeline-viz" data-slot="field">${field}</div>
    </div>
    <div class="pipeline-stats">
      <${Summary} summary=${summary} zone=${zone} now=${now} />
      <button type="button" class="pipeline-details-button" aria-expanded=${String(expanded)}
        aria-controls=${`${id}-details`} onClick=${() => setExpanded(!expanded)}>
        ${expanded ? "less" : "more details"}
      </button>
    </div>
    <div class="pipeline-row-details" id=${`${id}-details`} hidden=${!expanded}>${details}</div>
  </section>`;
}

function Group({ group, sourceNames, advisories, zone, now, singleStrip }) {
  const bounds = useMemo(
    () => timeBounds(group.products.flatMap(({ recent_steps }) => recent_steps)),
    [group.products],
  );
  return html`<section class="pipeline-group">
    <h3 id=${`pipeline-group-${group.id}`}>${group.label}</h3>
    ${group.products.map((product) => {
      const agencies = [...new Set(product.active_advisories
        .map((id) => advisories.get(id)?.agency.toUpperCase())
        .filter(Boolean))];
      return html`<${Row} key=${product.id} product=${product} groupLabel=${group.label}
        sourceName=${sourceNames.get(product.source?.id) ?? product.source?.id}
        advisory=${agencies.length ? `${agencies.join(", ")} advisory` : null}
        bounds=${bounds} zone=${zone} now=${now} singleStrip=${singleStrip}
      />`;
    })}
  </section>`;
}

function Groups({ dashboard, failed, zone, now, singleStrip }) {
  const initialHash = useRef(location.hash);
  const groups = dashboard?.groups;
  const signature = groups && JSON.stringify(groups.map(({ id, products }) => [id, products.map((product) => product.id)]));
  useEffect(() => {
    if (!signature) return;
    if (initialHash.current && initialHash.current === location.hash) {
      const fragment = initialHash.current.slice(1);
      let id = fragment;
      try {
        id = decodeURIComponent(fragment);
      } catch {
        // A fragment may contain a literal percent sign.
      }
      const target = document.getElementById(id);
      if (target) {
        target.scrollIntoView();
        initialHash.current = "";
      }
    }
    document.dispatchEvent(new Event("md-toc:refresh"));
  }, [signature]);

  const sourceNames = useMemo(() => new Map((groups ?? []).flatMap(({ products }) =>
    products.map((product) => [product.id, displayRowLabel(product.row_label)]))), [groups]);
  const advisories = useMemo(() => new Map((dashboard?.advisories ?? []).map((advisory) =>
    [advisory.incident_id, advisory])), [dashboard]);

  if (!groups) return failed ? null : html`<p data-slot="loading">Loading analysis status…</p>`;
  if (!groups.length) return html`<p>No analysis products are reporting yet.</p>`;
  return groups.map((group) => html`<${Group} key=${group.id} group=${group}
    sourceNames=${sourceNames} advisories=${advisories} zone=${zone} now=${now} singleStrip=${singleStrip}
  />`);
}

async function fetchJson(url) {
  const response = await fetch(url, {
    cache: "no-cache",
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

function start(app) {
  const slot = (name) => app.querySelector(`[data-slot="${name}"]`);
  const analysisUrl = `${app.dataset.assetsBase.replace(/\/$/, "")}/analysis.json`;
  const statusUrl = app.querySelector(".status-health").dataset.statusUrl;
  const singleStrip = new URLSearchParams(location.search).get("strip") === "single";
  const toggle = app.querySelector("#status-time-toggle");
  const timeControl = slot("time-control");
  const generatedAt = slot("generated-at");
  const banners = slot("banners");
  const tocRail = slot("pipeline-toc-rail");
  const tocTree = slot("pipeline-toc-tree");
  const ribbon = slot("ribbon");
  const advisories = slot("advisories");
  const groups = slot("groups");

  let painted = {};
  const store = createStore({ dashboard: null, error: null, local: false, now: Date.now() }, (state) => {
    const { dashboard, error, local, now } = state;
    document.body.classList.toggle("pipeline-time-local", local);
    timeControl.hidden = !dashboard;
    ribbon.hidden = !dashboard || now - Date.parse(dashboard.generated_at) <= STALE_AFTER_MS;
    if (dashboard !== painted.dashboard) {
      const publishedAdvisories = dashboard?.advisories;
      tocRail.hidden = !dashboard?.groups.length;
      render(dashboard ? html`<${TimeNode} timestamp=${dashboard.generated_at} />` : "—", generatedAt);
      render(html`<${Advisories} advisories=${publishedAdvisories ?? []} />`, advisories);
      render(html`<${TocTree} agencies=${agencyGroups(dashboard?.groups ?? [])} />`, tocTree);
    }
    if (dashboard !== painted.dashboard || error !== painted.error) {
      if (dashboard || error) renderHealth(app, "agency-health", agencyHealth(dashboard?.advisories, ADVISORY_LABEL));
    }
    if (error !== painted.error) {
      render(error && html`<div class="pipeline-banner pipeline-banner--error">${error}</div>`, banners);
    }
    render(html`<${Groups} dashboard=${dashboard} failed=${Boolean(error)} zone=${selectedTimeZone(local)}
      now=${now} singleStrip=${singleStrip}
    />`, groups);
    painted = state;
  });

  let polling = false;
  async function tick() {
    if (document.hidden || polling) return;
    polling = true;
    try {
      const dashboard = dashboardForDisplay(validateAnalysis(await fetchJson(analysisUrl)));
      store.update({ dashboard, error: null, now: Date.now() });
    } catch (error) {
      const message = store.get().dashboard
        ? `Couldn't refresh analysis status (${error.message}). Showing last-known state.`
        : `Couldn't load analysis status (${error.message}).`;
      store.update({ error: message, now: Date.now() });
    } finally {
      polling = false;
    }
  }

  async function loadSystemHealth() {
    let data;
    try {
      data = await fetchJson(statusUrl);
    } catch {
      data = null;
    }
    renderHealth(app, "system-health", systemHealth(data));
  }

  let pollTimer;
  let countdownTimer;
  function onVisibilityChange() {
    if (document.hidden) {
      clearInterval(pollTimer);
      clearInterval(countdownTimer);
      pollTimer = undefined;
      countdownTimer = undefined;
      return;
    }
    tick();
    store.update({ now: Date.now() });
    pollTimer ??= setInterval(tick, POLL_INTERVAL_MS);
    countdownTimer ??= setInterval(() => {
      if (store.get().dashboard) store.update({ now: Date.now() });
    }, 1000);
  }

  store.update({ local: setupTimeToggle(toggle, (local) => store.update({ local, now: Date.now() })) });
  document.addEventListener("visibilitychange", onVisibilityChange);
  onVisibilityChange();
  loadSystemHealth();
  setInterval(loadSystemHealth, HEALTH_REFRESH_INTERVAL_MS);
}

if (typeof document !== "undefined") {
  const app = document.querySelector("#analysis-app");
  if (app) start(app);
}
