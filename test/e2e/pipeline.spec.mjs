import { readFileSync } from "node:fs";

import { sourceBudgetProduct } from "../fixtures/pipeline-source-budget.mjs";
import { expect, test } from "@playwright/test";

// /status/pipeline/ is drawn entirely by measurement: lead rows are sized by each
// group's share of a run and init columns by the width of the label beneath them.
// None of that is visible to `npm test`, which has no layout
// engine — and three defects found in review were geometry: an init label that
// overflowed its tier in any timezone rendered as a GMT offset, a snapshot whose
// newest run reported nothing rendering an empty field, and a negative
// `--run-width` reaching CSS. This spec is the check for that class of bug.
//
// Unlike the scorecard specs, nothing here touches the network: the payloads are
// stubbed from the repo's own fixture, so a run is fast and deterministic, and
// the page under test is the real built page rather than a harness.

const PATH = "/status/pipeline/";
const FIXTURE = JSON.parse(
  readFileSync(new URL("../fixtures/pipeline-dashboard.json", import.meta.url)),
);
// Keep exercising the payload deployed during the rollout, including rows
// whose individual run histories differ.
const LEGACY_FIXTURE = {
  ...FIXTURE,
  groups: FIXTURE.groups.filter(({ id }) => ["noaa-gfs", "eccc-hrdps"].includes(id)).map((group) => ({
    ...group,
    products: group.products.map(({ variant, ...product }) => product),
  })),
};

// [group id, full heading, TOC entry]: the TOC drops the agency (its heading),
// "forecast", domain and km resolution; the section heading keeps the full label.
const TOC_MODELS = [
  ["noaa-gfs", "NOAA GFS forecast", "GFS"],
  ["noaa-gefs-long", "NOAA GEFS forecast, 35 day", "GEFS, 35 day"],
  ["noaa-gefs-short", "NOAA GEFS forecast, 16 day", "GEFS, 16 day"],
  ["noaa-hrrr", "NOAA HRRR forecast, 48 hour", "HRRR, 48 hour"],
  ["noaa-hrrr-18h", "NOAA HRRR forecast, 18 hour", "HRRR, 18 hour"],
  ["ecmwf-aifs", "ECMWF AIFS Single forecast", "AIFS Single"],
  ["ecmwf-aifs-ens", "ECMWF AIFS ENS forecast", "AIFS ENS"],
  ["ecmwf-ifs-ens-long", "ECMWF IFS ENS forecast, 15 day, 0.25 degree", "IFS ENS, 15 day, 0.25 degree"],
  ["ecmwf-ifs-ens-short", "ECMWF IFS ENS 6-day", "IFS ENS 6-day"],
  ["dwd-icon-eu", "DWD ICON-EU forecast, 5 day", "ICON-EU, 5 day"],
  ["eccc-hrdps", "ECCC HRDPS continental 2.5 km", "HRDPS"],
];

function withAgencyModels(payload, legacy = false) {
  const existing = new Map(payload.groups.map((group) => [group.id, group]));
  const models = TOC_MODELS.map(([id, label]) => ({
    id,
    label,
    ...(legacy ? {} : { agency: label.split(" ")[0] }),
    products: existing.get(id)?.products ?? [
      { id: `${id}-source`, row_label: "Source", recent_inits: [] },
    ],
  }));
  // Interleave agencies to prove that both body and TOC actually group them,
  // while preserving first appearance and the order within each agency.
  payload.groups = [models[0], models[5], ...models.slice(1, 5), ...models.slice(6)];
  return payload;
}

const JSON_HEADERS = { "access-control-allow-origin": "*" };
const REPEATED_LEAD_LABELS = Array.from(
  { length: 5 },
  () => ["0h", "1d", "3d"],
).flat();

/* Match by filename, not by base: the dev server points the page at the published
   assets under `npm start` but at `/pipeline-preview/` under `npm run
   start:pipeline`, and a stub that only matched one of those would silently stop
   applying — leaving a test asserting against whatever the server happened to
   serve. */

/** Serve the pipeline page its data, optionally reshaped for one test. The
 * reshaping sees which request this is, counted from one, so a spec can hand
 * the poll something different from what the page loaded with. */
async function stubPipeline(page, mutate = (payload) => payload, fixture = LEGACY_FIXTURE) {
  let served = 0;
  // what the first row was served, for the chart alignment check to read
  await page.addInitScript(() => {
    window.__pipelineInits = {};
  });
  await page.route("**/forecast.json", async (route) => {
    served += 1;
    const payload = mutate(structuredClone(fixture), served);
    await page.evaluate((inits) => {
      window.__pipelineInits = Object.fromEntries(inits.map((init) => [init.init_time, init]));
    }, payload.groups[0].products[0].recent_inits ?? []).catch(() => {});
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: JSON_HEADERS,
      body: JSON.stringify(payload),
    });
  });
  // the shared health strip is a separate feed; stub it so the spec neither
  // waits on the network nor reports its failures as ours
  await page.route("**/source-delays.json", route => route.abort());
  await page.route("**/status.json", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: JSON_HEADERS,
      body: JSON.stringify({ endpoints: [{ status: "operational" }] }),
    }),
  );
}

/** Open with timestamps shifted by whole UTC days to preserve init hours.
 * Set the browser clock so the running init began `agoMs` ago and keeps ticking. */
async function withRecentRun(page, agoMs, mutate = (payload) => payload, fixture = LEGACY_FIXTURE) {
  const product = fixture.groups[0].products[0];
  const running = product.recent_inits.findLast(
    (init) => init.status === "in_flight",
  );
  const initMs = Date.parse(running.init_time);
  const dayMs = 24 * 60 * 60 * 1000;
  const shift = Math.round((Date.now() - agoMs - initMs) / dayMs) * dayMs;
  await page.clock.setSystemTime(initMs + shift + agoMs);
  return openPipeline(page, (payload, served) => JSON.parse(
    JSON.stringify(mutate(payload, served), (_key, value) =>
      typeof value === "string" &&
      /(?:Z|[+-]\d{2}:?\d{2})$/.test(value) &&
      Number.isFinite(Date.parse(value))
        ? new Date(Date.parse(value) + shift).toISOString()
        : value,
    ),
  ), fixture);
}

async function openPipeline(page, mutate, fixture) {
  await stubPipeline(page, mutate, fixture);
  const response = await page.goto(PATH);
  expect(response?.status(), `${PATH} did not return 200`).toBe(200);
  // the field is rendered from the fetched payload, not the build
  await expect(page.locator(".pipeline-row .pipeline-cell").first()).toBeVisible();
  await expect(page.locator('[data-slot="banners"]')).toHaveText("");
  return page.locator(".pipeline-row").first();
}

test("the forecast feed populates the pipeline rows", async ({ page }) => {
  await Promise.all([
    page.waitForResponse("**/forecast.json", { timeout: 5_000 }),
    openPipeline(page),
  ]);
  await expect(page.locator("#pipeline-product-external-eccc-hrdps-datamart")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Show additional mirrors" })).toBeHidden();
});

const MIRROR_ID = "fixture-gfs-mirror";
const MIRROR_HASH = `#pipeline-product-${MIRROR_ID}`;

function withAdditionalMirrors(payload) {
  const [gfs, hrdps] = payload.groups;
  const [source] = gfs.products;
  source.additional_mirror = false;
  gfs.products.splice(1, 0, {
    ...source,
    id: MIRROR_ID,
    source: "gs://fixture-gfs",
    variant: { id: "fixture-gfs-mirror-variant", label: "3 day · every 6 h" },
    additional_mirror: true,
  });
  hrdps.products[0].additional_mirror = true;
  return payload;
}

function mirrorFixture() {
  return {
    ...LEGACY_FIXTURE,
    groups: FIXTURE.groups.filter(({ id }) => ["noaa-gfs", "eccc-hrdps"].includes(id)),
  };
}

test("additional mirrors stay out of the pipeline until enabled and the choice survives reloads", async ({ page }) => {
  const source = await openPipeline(page, withAdditionalMirrors, mirrorFixture());
  const toggle = page.getByRole("checkbox", { name: "Show additional mirrors" });
  const mirror = page.locator(MIRROR_HASH);
  const mirrorOnlyHeading = page.getByRole("heading", { name: /ECCC HRDPS/ });
  const mirrorOnlyLink = page.getByRole("navigation", { name: "Pipeline groups" }).getByRole("link", { name: "HRDPS" });
  const variant = page.getByText("every 6 h, 3 day · every 6 h", { exact: true });
  const store = page.locator("#pipeline-product-noaa-gfs-forecast-virtual");

  await expect(toggle).not.toBeChecked();
  await expect(mirror).toHaveCount(0);
  await expect(mirrorOnlyHeading).toHaveCount(0);
  await expect(mirrorOnlyLink).toHaveCount(0);
  await expect(variant).toHaveCount(0);
  await expect(source).toBeVisible();
  await expect(store).toBeVisible();

  await toggle.focus();
  await page.keyboard.press("Space");
  await expect(toggle).toBeChecked();
  await expect(page.locator("#pipeline-product-external-noaa-gfs-aws + section")).toHaveAttribute("id", MIRROR_HASH.slice(1));
  await expect(mirror.getByText("Additional mirror", { exact: true })).toBeVisible();
  await expect(mirrorOnlyHeading).toBeVisible();
  await expect(mirrorOnlyLink).toHaveCount(1);
  await expect(variant).toBeVisible();

  await page.reload();
  await expect(toggle).toBeChecked();
  await expect(mirror).toBeVisible();
  await toggle.uncheck();
  await expect(mirror).toHaveCount(0);
  await page.reload();
  await expect(source).toBeVisible();
  await expect(mirror).toHaveCount(0);
});

test("a direct link to a hidden mirror reveals it and scrolls to its row", async ({ page }) => {
  await stubPipeline(page, withAdditionalMirrors, mirrorFixture());
  await page.goto(`${PATH}#pipeline-product-external-eccc-hrdps-datamart`);
  const toggle = page.getByRole("checkbox", { name: "Show additional mirrors" });
  const mirror = page.locator("#pipeline-product-external-eccc-hrdps-datamart");

  await expect(mirror).toBeInViewport();
  await expect(toggle).toBeChecked();
  await page.goto(PATH);
  await expect(toggle).not.toBeChecked();
  await expect(mirror).toHaveCount(0);

  await page.evaluate((hash) => { location.hash = hash; }, MIRROR_HASH);
  await expect(page.locator(MIRROR_HASH)).toBeInViewport();
  await expect(toggle).toBeChecked();
});

test("GEFS NOMADS keeps both horizon reports when unrelated mirrors are toggled", async ({ page }) => {
  await openPipeline(page, (payload) => {
    const { products } = payload.groups.find(({ id }) => id === "noaa-gefs-0-5");
    const [long, short] = products;
    products.push(
      { ...long, id: "external-noaa-gefs-long-ftp", row_label: "NOMADS", additional_mirror: false },
      { ...short, id: "external-noaa-gefs-short-ftp", row_label: "NOMADS", additional_mirror: false },
      { ...short, id: "fixture-gefs-other-mirror", row_label: "Other mirror", additional_mirror: true },
    );
    return payload;
  }, FIXTURE);
  const toggle = page.getByRole("checkbox", { name: "Show additional mirrors" });
  const nomads = page.locator("#pipeline-product-external-noaa-gefs-long-ftp");
  const mirror = page.locator("#pipeline-product-fixture-gefs-other-mirror");
  const shared = nomads.locator('.pipeline-field [data-init-time="2026-07-25T00:00:00Z"]').last();
  const shortOnly = nomads.locator('.pipeline-field [data-init-time="2026-07-25T06:00:00Z"]').last();
  for (const visible of [false, true, false]) {
    await toggle.setChecked(visible);
    await expect(mirror).toHaveCount(Number(visible));
    await expect(nomads.locator("#pipeline-product-external-noaa-gefs-short-ftp")).toHaveCount(1);
    await expect(shared).toHaveAttribute("title", /35 day/);
    await expect(shortOnly).toHaveAttribute("title", /16 day/);
  }
});

/** What each row of the field measures: its label, and its first cell's size.
 * In the lead grid a row is a band; in a facet grid the labels sit in a gutter
 * column and the cells in each run's clump for that facet. */
function bandGeometry(row) {
  return row.evaluate((node) => {
    const fieldNode = node.querySelector(".pipeline-field");
    const firstInit = fieldNode
      .querySelector(".pipeline-run-head")
      ?.getAttribute("data-init-time");
    const rows = fieldNode.classList.contains("pipeline-field--runs")
      ? [...fieldNode.querySelectorAll('.pipeline-band-label[data-lane="0"]')].map(
          (label, index) => ({
            label,
            cell: fieldNode
              .querySelectorAll(
                `.pipeline-clump[data-facet][data-init-time="${firstInit}"]`,
              )[index]
              .querySelector(".pipeline-cell"),
          }),
        )
      : [...fieldNode.querySelectorAll(".pipeline-band[data-kind]")].map((band) => ({
          label: band.querySelector(".pipeline-band-label"),
          cell: band.querySelector(".pipeline-cell"),
        }));
    const field = fieldNode.getBoundingClientRect();
    const body = node.querySelector(".pipeline-row-body").getBoundingClientRect();
    return {
      labels: rows.map(({ label }) => label.textContent),
      cellHeights: rows.map(
        ({ cell }) => +cell.getBoundingClientRect().height.toFixed(1),
      ),
      cellWidths: rows.map(
        ({ cell }) => +cell.getBoundingClientRect().width.toFixed(1),
      ),
      fieldHeight: Math.round(field.height),
      reserve: getComputedStyle(fieldNode).getPropertyValue("--reserve").trim(),
      overflowsColumn: field.width > body.width + 0.5,
    };
  });
}

test("matching lead bands use the first upstream scale while each row keeps its own progress", async ({ page }) => {
  await openPipeline(page, (payload) => {
    const group = payload.groups.find(({ id }) => id === "noaa-gefs-0-5");
    const [source] = group.products;
    const row = (id, rowLabel, expected, available, options = {}) => {
      const leadGroups = source.lead_groups.map((group, index) => ({
        ...group,
        name: options.names?.[index] ?? group.name,
        label: options.labels?.[index] ?? group.label,
      }));
      return {
        ...source, id, row_label: rowLabel,
        source_label: options.store ? null : rowLabel,
        additional_mirror: options.mirror ?? false,
        lead_groups: leadGroups,
        recent_inits: source.recent_inits.map((init) => ({
          ...init, status: "in_flight",
          lead_groups: leadGroups.map(({ name }, index) => ({
            name, status: index === 0 ? "complete" : "in_flight",
            leads_expected: expected[index], leads_available: available[index],
          })),
        })),
      };
    };
    group.products = [
      row("store", "dynamical.org", [6, 10], [6, 7], { store: true, names: ["short", "forecast"] }),
      row("mirror", "Optional mirror", [4, 6], [4, 5], { mirror: true }),
      row("first-source", "First source", [1, 5], [1, 3]),
      row("second-source", "Second source", [3, 4], [3, 4]),
      row("different-axis", "Different axis", [3, 4], [3, 4], { store: true, labels: ["16d", "30d"] }),
    ];
    return { ...payload, groups: [group] };
  }, FIXTURE);

  const row = (id) => page.locator(`#pipeline-product-${id}`);
  const heights = async (id) => (await bandGeometry(row(id))).cellHeights;
  const fill = (id) => row(id).locator('.pipeline-band[data-kind="lead"]').first()
    .locator(".pipeline-cell.g-in_flight").evaluate((cell) =>
      cell.querySelector(".pipeline-cell-fill").getBoundingClientRect().height / cell.clientHeight,
    );
  const toggle = page.getByRole("checkbox", { name: "Show additional mirrors" });
  for (const visible of [false, true, false]) {
    await toggle.setChecked(visible);
    await expect(row("mirror")).toHaveCount(Number(visible));
    for (const id of ["first-source", "store", "second-source", ...(visible ? ["mirror"] : [])]) {
      expect(await heights(id), id).toEqual([31.2, 16.8]);
    }
    expect(await heights("different-axis")).toEqual([18, 30]);
    expect(await fill("first-source")).toBeCloseTo(0.5, 2);
    expect(await fill("store")).toBeCloseTo(0.25, 2);
  }
});

test("the default view is lead groups by init, sized by group and labelled per column", async ({
  page,
}) => {
  const row = await openPipeline(page);
  const geometry = await bandGeometry(row);

  // rows are lead groups, longest horizon first
  expect(geometry.labels).toEqual(["3d", "1d", "0h"]);

  // each row's height is its group's share of the run: 3d covers more forecast
  // hours than 1d, which covers more than 0h. This is what main's bar segments
  // encoded, and a uniform grid would silently drop it.
  const [longest, middle, shortest] = geometry.cellHeights;
  expect(longest).toBeGreaterThan(middle);
  expect(middle).toBeGreaterThan(shortest);
  // and no group is thinner than the label it has to carry
  expect(shortest).toBeGreaterThanOrEqual(12);

  // every column names its own init, in two tiers, with the date only where it
  // turns over — and each time sits centred on the squares above it
  const offsets = await row.evaluate((node) => {
    const cells = [...node.querySelector(".pipeline-band[data-kind] .pipeline-cells").children];
    const times = [...node.querySelectorAll(".pipeline-run-label")];
    const centre = (el) => {
      const box = el.getBoundingClientRect();
      return box.left + box.width / 2;
    };
    return cells.map((cell, index) => +(centre(times[index]) - centre(cell)).toFixed(1));
  });
  expect(offsets.length).toBeGreaterThan(1);
  for (const offset of offsets) expect(Math.abs(offset)).toBeLessThan(1);

  const dates = await row.locator(".pipeline-run-date").allTextContents();
  expect(dates.filter(Boolean).length).toBeGreaterThan(0);
  expect(geometry.overflowsColumn).toBe(false);
});

test("the table of contents follows the rendered pipeline groups", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await openPipeline(page);
  const links = page.locator('[data-slot="pipeline-toc"] a');

  expect(
    await page
      .locator('[data-slot="pipeline-toc-rail"]')
      .evaluate((node) => getComputedStyle(node).position),
  ).toBe("absolute");

  await expect(links).toHaveText([
    "GFS",
    "HRDPS",
  ]);
  await expect(page.locator(".pipeline-group > h4")).toHaveCount(0);
  expect(
    await links.evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute("href")),
    ),
  ).toEqual(["#pipeline-group-noaa-gfs", "#pipeline-group-eccc-hrdps"]);

  await links.nth(1).click();
  await expect(page).toHaveURL(/#pipeline-group-eccc-hrdps$/);
  await expect(links.nth(1)).toHaveClass(/active/);
});

test("family captions preserve resolution, variant order and former section links", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 700 });
  await stubPipeline(page, undefined, FIXTURE);
  const former = "#pipeline-group-ecmwf-ifs-ens-short";
  await page.goto(`${PATH}${former}`);
  const family = page.locator(".pipeline-group").filter({ has: page.locator(former) });
  await expect(page.locator(former)).toHaveCount(1);
  await expect(page).toHaveURL(`${PATH}${former}`);
  await expect(family.locator("h3")).toHaveText("ECMWF IFS ENS forecast, 0.25 degree");
  await expect(family.locator("h3")).toBeInViewport();
  await expect(family.locator("h3 + p")).toHaveText("15 day · every 12 h, 6 day · every 6 h");
  await expect(family.locator("h4")).toHaveCount(0);
  await expect(page.locator("#pipeline-group-noaa-gefs-0-25 + p")).toHaveCount(0);
  await expect(page.locator('[data-slot="pipeline-toc"] a')).toHaveText([
    "GFS", "GEFS, 0.25 degree", "GEFS, 0.5 degree", "HRRR", "IFS ENS, 0.25 degree", "HRDPS",
  ]);

  const canonical = "#pipeline-group-ecmwf-ifs-ens-0-25";
  await page.goto("about:blank");
  await page.goto(`${PATH}${canonical}`);
  await expect(page.locator(canonical)).toBeInViewport();
});

test("a merged HRRR member link scrolls to its row below the family heading", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 400 });
  await openPipeline(page, undefined, FIXTURE);
  const heading = page.locator("#pipeline-group-noaa-hrrr");
  const family = page.locator(".pipeline-group").filter({ has: heading });
  await expect(family).not.toBeInViewport();

  await page.goto("about:blank");
  const member = "#pipeline-product-external-noaa-hrrr-18h-nomads";
  await page.goto(`${PATH}${member}`);
  const row = family.locator(".pipeline-row").filter({ has: page.locator(member) });
  await expect(row).toBeInViewport();
  await expect(row).toContainText("NOMADS");
  await expect(heading).not.toBeInViewport();
});

test("HRRR shows one run per init, the healthy 48h run over the failed 18h one, in single-width columns", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 500 });
  await openPipeline(page, (payload) => {
    const hrrr = payload.groups.find(({ id }) => id === "noaa-hrrr");
    const [long, mirror, short, shortMirror] = hrrr.products;
    long.source = "s3://hrrr-long-example";
    short.source = "s3://hrrr-short-example";
    mirror.source = shortMirror.source = "s3://hrrr-shared-example";
    short.recent_inits.at(-1).lead_groups = short.recent_inits.at(-1).lead_groups.slice(0, -1);
    return payload;
  }, FIXTURE);
  const family = page.locator(".pipeline-group").filter({ has: page.locator("#pipeline-group-noaa-hrrr") });
  const rows = family.locator(".pipeline-row");
  const aws = rows.filter({ hasText: "AWS" });
  const long = '[data-init-time="2026-07-25T00:00:00Z"]';
  const short = '[data-init-time="2026-07-25T01:00:00Z"]';
  const bands = aws.locator('.pipeline-field [data-kind="lead"]');
  const top = bands.filter({ has: page.getByText("2d", { exact: true }) });
  const pair = aws.locator(".pipeline-field .pipeline-run-label").filter({ hasText: "00z" });
  await page.selectOption("#status-time-toggle", "utc");

  await expect(pair).toHaveCount(1);
  await expect(aws.locator(".pipeline-field .pipeline-run-label")).toHaveText(["00z", "01z"]);
  // at 00z both variants reported; the 18h run checks the 48h run's first files
  await expect(top.locator(long)).toHaveCount(1);
  await expect(top.locator(short)).toHaveCount(1);
  await expect(top.locator(long)).toHaveClass(/\bg-complete\b/);
  await expect(top.locator(long)).toHaveAttribute("data-variant", "noaa-hrrr");
  const shared = bands.filter({ has: page.getByText("18h", { exact: true }) }).locator(long);
  await expect(shared).toHaveCount(1);
  await expect(shared).toHaveClass(/\bg-complete\b/);
  await expect(shared).toHaveAttribute("title", /48 hour/);
  await expect(aws.locator(".pipeline-field .g-failed")).toHaveCount(0);

  const geometry = await top.locator(".pipeline-cell").evaluateAll((cells, label) => {
    const [first, second] = cells.map((cell) => cell.getBoundingClientRect());
    return {
      widths: [first.width, second.width],
      gap: Math.round(second.left - first.right),
      centered: Math.abs(label.left + label.width / 2 - (first.left + first.right) / 2) <= 1,
    };
  }, await pair.boundingBox().then(({ x, width }) => ({ left: x, width })));
  const single = page.locator('[data-product-id="noaa-gfs-forecast-virtual"] .pipeline-field .pipeline-cell').first();
  const { width } = await single.boundingBox();
  expect(geometry).toEqual({ widths: [width, width], gap: 6, centered: true });

  await expect(rows).toHaveCount(2);
  await expect(family.locator("h3 + p")).toHaveText("48 hour · every 6 h, 18 hour · hourly");
  const beyond = top.locator(short);
  await expect(beyond).toHaveClass(/\bg-beyond_horizon\b/);
  await expect(beyond).toHaveAttribute("title", "18 hour run: no leads past 18h");
  await expect(beyond.locator(".pipeline-cell-fill")).toBeHidden();
  await expect(bands.locator(`${short}.g-complete`)).toHaveCount(2);
  await expect(bands.locator(`${short}.g-unobserved`)).toHaveCount(1);

  await aws.locator('[data-slot="details-button"]').click();
  await expect(aws.getByRole("columnheader", { name: /last run.*18 hour · hourly/ })).toBeVisible();
  const beyondDetail = aws.getByRole("row").filter({ has: page.getByRole("cell", { name: "2d", exact: true }) }).getByRole("cell");
  await expect(beyondDetail.nth(1)).toHaveText("past 18h");
  await expect(beyondDetail.nth(2)).toBeEmpty();
  await expect(beyondDetail.nth(3)).toBeEmpty();
  await expect(aws.getByRole("row").filter({ has: page.getByRole("cell", { name: "18h", exact: true }) }).getByRole("cell").nth(1)).toHaveText("pending");
  const longestLane = aws.locator('.pipeline-lead-lanes [data-lane="f048"]');
  await expect(longestLane.locator(`circle${long}`)).toHaveCount(1);
  const runLane = aws.locator('.pipeline-lead-lanes [data-lane="run"]');
  await expect(runLane.locator(`circle${long}`)).toHaveCount(1);
  const cellXs = await top.locator(long).evaluateAll((nodes) => nodes.map((node) => {
    const { left, width } = node.getBoundingClientRect();
    return left + width / 2;
  }));
  const markXs = await runLane.locator(`circle${long}`).evaluateAll((nodes) => nodes.map((node) => {
    const { left, width } = node.getBoundingClientRect();
    return left + width / 2;
  }));
  markXs.forEach((x, index) => expect(Math.abs(x - cellXs[index])).toBeLessThanOrEqual(1));
  await expect(longestLane.locator('[data-slot-init="2026-07-25T01:00:00Z"]')).toHaveCount(0);
  await expect(aws.locator(".pipeline-source-meta > div").first()).toHaveText("s3://hrrr-long-example, s3://hrrr-short-example");
  await expect(rows.filter({ hasText: "NOMADS" }).locator(".pipeline-source-meta > div").first()).toHaveText("s3://hrrr-shared-example");
});

test("the HRRR facet grid shows one block per init and keeps its reported and missing cells", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openPipeline(page, (payload) => {
    const [long, nomadsLong, short, nomadsShort] = payload.groups.find(({ id }) => id === "noaa-hrrr").products;
    for (const product of [long, nomadsLong, short]) {
      for (const lead of product.recent_inits.at(-1).lead_groups) {
        lead.facets = [{
          name: "component:surface", label: "surface", dimension: "component",
          status: "complete", completion_pct: 1, dependencies_available: 1, dependencies_expected: 1,
        }];
      }
    }
    const sharedInit = "2026-07-25T12:00:00Z";
    for (const product of [long, short]) {
      product.recent_inits.push({ ...product.recent_inits.at(-1), init_time: sharedInit });
    }
    short.recent_inits.push({ ...short.recent_inits.at(-1), init_time: "2026-07-25T13:00:00Z" });
    nomadsShort.init_hours = nomadsShort.init_hours.filter((hour) => hour !== "12");
    return payload;
  }, FIXTURE);
  await page.selectOption("#status-time-toggle", "utc");
  const row = page.locator('[data-product-id="external-noaa-hrrr-aws"]');
  await row.getByRole("group", { name: /activate for component/ }).click();
  const hour = (time) => `[data-init-time="2026-07-25T${time}:00:00Z"]`;
  const at = (source, time) => source.locator(`[data-facet="component:surface"]${hour(time)}`);
  const label = row.locator(`.pipeline-run-label${hour("12")}`);
  await expect(label).toHaveText(["12z"]);
  // one block at 12z: the 48h run, whose last lead the 18h run never reaches
  const shared = at(row, "12");
  await expect(shared).toHaveCount(1);
  await expect(shared).toHaveAttribute("data-variant", "noaa-hrrr");
  await expect(shared.locator(".pipeline-cell").last()).toHaveClass(/\bg-complete\b/);
  await expect(at(row, "01").locator(".pipeline-cell").nth(2)).toHaveClass(/\bg-complete\b/);
  await expect(row.locator(".pipeline-field--runs .pipeline-run-label")).toHaveText(["00z", "01z", "12z", "13z"]);

  // NOMADS has its 48h run due at 12z and unreported: one unobserved block
  const nomads = page.locator('[data-product-id="external-noaa-hrrr-nomads"]');
  await nomads.getByRole("group", { name: /activate for component/ }).click();
  await expect(at(nomads, "12")).toHaveCount(1);
  await expect(at(nomads, "12").locator(".pipeline-cell.g-unobserved")).toHaveCount(4);

  // A narrow field keeps the newest runs, one block per init in each lane.
  await page.setViewportSize({ width: 256, height: 900 });
  await expect(at(row, "13")).toHaveCount(1);
  await expect(shared).toHaveCount(1);
  const lanes = await row.locator(".pipeline-field--runs .pipeline-run-label").evaluateAll((labels) =>
    labels.map((label) => [label.dataset.lane, label.textContent]));
  expect(new Set(lanes.map(([, time]) => time)).size).toBe(lanes.length);
  expect(lanes.at(-1)).toEqual(["1", "13z"]);
});

test("an advisory naming only a shorter HRRR member appears on its merged source row", async ({ page }) => {
  await openPipeline(page, (payload) => {
    payload.advisories[0].product_ids = ["external-noaa-hrrr-18h-aws"];
    return payload;
  }, FIXTURE);
  const family = page.locator(".pipeline-group").filter({ has: page.locator("#pipeline-group-noaa-hrrr") });
  await expect(family.locator('[data-product-id="external-noaa-hrrr-aws"]').getByText("NOAA advisory")).toBeVisible();
  await expect(family.locator('[data-product-id="external-noaa-hrrr-nomads"]').getByText("NOAA advisory")).toBeHidden();
});

test("GEFS ETA and aligned timing marks use each run's variant", async ({ page }) => {
  await page.clock.setSystemTime(Date.parse("2026-07-25T07:00:00Z"));
  await openPipeline(page, (payload) => {
    const [long, short] = payload.groups.find(({ id }) => id === "noaa-gefs-0-5").products;
    long.latency_stats = { p95_s: 101183.8307, delayed_threshold_s: 103615.6614, sample_init_count: 81 };
    short.latency_stats = { p95_s: 25903.4, delayed_threshold_s: null };
    long.lead_group_stats = [{ name: "f384", label: "16d", p95_s: 89009, delayed_threshold_s: 154099 }];
    short.lead_group_stats = [{ name: "f384", label: "16d", p95_s: 25903.4 }];
    short.timing_baseline = { status: "insufficient_history", method: "source_budget" };
    const running = short.recent_inits.at(-1);
    running.status = "in_flight";
    running.deadline_s = 27000;
    running.lead_groups[0].status = "in_flight";
    return payload;
  }, FIXTURE);
  await page.selectOption("#status-time-toggle", "utc");
  const row = page.locator('[data-product-id="fixture-gefs-35-day"]');
  await expect(row.locator('[data-slot="eta-line"]')).toContainText("ETA 13:11");
  await row.locator('[data-slot="details-button"]').click();
  await expect(row.getByRole("cell", { name: "ETA 13:11", exact: true })).toBeVisible();
  await expect(row.getByRole("columnheader", { name: /35 day history.*81 samples/ })).toBeVisible();
  const long = '[data-slot-init="2026-07-25T00:00:00Z"]';
  const short = '[data-slot-init="2026-07-25T06:00:00Z"]';
  const band = row.locator('[data-lane="f384"]');
  const run = row.locator('[data-lane="run"]');
  await expect(band.locator(`${long} [data-threshold]`)).toHaveCount(1);
  await expect(band.locator(`${short} [data-threshold], ${short} [data-deadline]`)).toHaveCount(0);
  await expect(run.locator(`${short} [data-deadline]`)).toHaveCount(1);
});

test.describe("model families with staggered schedules", () => {
  test.use({ timezoneId: "Asia/Kolkata", locale: "en-US" });

  test("IFS ENS merges store reports by init and keeps the rows aligned at phone width", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openPipeline(page, undefined, FIXTURE);
    await page.selectOption("#status-time-toggle", "utc");
    const family = page.locator(".pipeline-group").filter({ has: page.locator("#pipeline-group-ecmwf-ifs-ens-0-25") });
    const rows = family.locator(".pipeline-row");
    await expect(rows).toHaveCount(3);
    const [aws, store, gcs] = [0, 1, 2].map((index) => rows.nth(index));
    const band = (row, hour, day = "25") => row.locator('.pipeline-field [data-kind="lead"]').last().locator(
      `[data-init-time="2026-07-${day}T${hour}:00:00Z"]`,
    );
    await expect(family.locator(".pipeline-run-horizon")).toHaveCount(0);
    // AWS: the 15 day run where both report, the 6 day run between them
    await expect(band(aws, "00")).toHaveCount(1);
    await expect(band(aws, "00")).toHaveAttribute("data-variant", "ecmwf-ifs-ens-long");
    await expect(band(aws, "00")).toHaveClass(/\bg-complete\b/);
    await expect(band(aws, "06")).toHaveAttribute("data-variant", "ecmwf-ifs-ens-short");
    await expect(band(aws, "06")).toHaveClass(/\bg-complete\b/);
    await expect(band(store, "00")).toHaveAttribute("data-variant", "ecmwf-ifs-ens-long");
    await expect(band(store, "06")).toHaveAttribute("data-variant", "ecmwf-ifs-ens-short");
    await expect(band(store, "06")).toHaveClass(/\bg-complete\b/);
    await expect(band(gcs, "00")).toHaveAttribute("data-variant", "ecmwf-ifs-ens-long");
    await expect(band(gcs, "06")).toHaveClass(/\bg-complete\b/);
    await expect(gcs.locator('.pipeline-field [data-init-time="2026-07-24T12:00:00Z"]').first()).toHaveClass(/\bg-unobserved\b/);

    const positions = () => rows.evaluateAll((nodes) => nodes.map((row) =>
      [...row.querySelectorAll(".pipeline-band[data-kind]:first-child .pipeline-cell")].map((cell) => [
        cell.dataset.initTime, cell.getBoundingClientRect().x,
      ]),
    ));
    const expectAligned = async () => {
      const [sourcePositions, ...others] = await positions();
      for (const other of others) expect(other).toEqual(sourcePositions);
    };
    await expect(rows.first().locator(".pipeline-run-label")).toHaveCount(5);
    await expectAligned();

    const virtual = page.locator('[data-product-id="noaa-gfs-forecast-virtual"]');
    await expect(virtual.locator(".pipeline-field .pipeline-run-label")).toHaveCount(10);
    await virtual.locator('[data-slot="details-button"]').click();
    await expect(virtual.locator(".pipeline-lead-lanes .pipeline-run-label")).toHaveCount(10);

    await page.selectOption("#status-time-toggle", "local");
    await expect(rows.first().locator(".pipeline-run-label").first()).toContainText("GMT");
    await page.setViewportSize({ width: 390, height: 900 });
    await expect.poll(() => rows.first().locator(".pipeline-run-label").count()).toBeLessThan(5);
    await expect(band(store, "06")).toHaveClass(/\bg-complete\b/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await expectAligned();
  });

  test("unscheduled source slots stay blank and aligned with the store's scheduled runs", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openPipeline(page, (payload) => {
      const family = payload.groups.find(({ id }) => id === "ecmwf-ifs-ens-0-25");
      family.products = family.products.filter(({ id }) => id !== "fixture-ifs-6-day");
      return payload;
    }, FIXTURE);
    await page.selectOption("#status-time-toggle", "utc");
    const band = (id) => page.locator(`#pipeline-product-${id} .pipeline-band[data-kind="lead"]`).last();
    const source = band("fixture-ifs-15-day-source");
    const store = band("fixture-ifs-15-day-store");
    for (const [hour, day] of [["06", "25"], ["18", "24"]]) {
      const slot = `[data-init-time="2026-07-${day}T${hour}:00:00Z"]`;
      const blank = source.locator(slot);
      const run = store.locator(slot);
      await expect(blank).toHaveClass(/\bg-not_scheduled\b/);
      await expect(blank).toHaveCSS("background-image", "none");
      await expect(blank).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      await expect(blank).toHaveCSS("border-top-width", "0px");
      await expect(blank.locator(".pipeline-cell-fill")).toBeHidden();
      await expect(blank).toHaveAttribute("title", `6d · 15 day run · not scheduled at ${hour}z`);
      await expect(run).toHaveClass(/\bg-complete\b/);
      const [empty, scheduled] = await Promise.all([blank.boundingBox(), run.boundingBox()]);
      expect([empty.x, empty.width]).toEqual([scheduled.x, scheduled.width]);
    }
  });

  test("both store fragments reach one row with plain dataset IDs and each store's own source lag on a phone", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 700 });
    const datasets = [
      { id: "fixture-ifs-15-day-store", sourceId: "fixture-ifs-15-day-mirror", sourceArrival: 7200, lagMinutes: 5 },
      { id: "fixture-ifs-6-day-store", sourceId: "fixture-ifs-6-day-gcs", sourceArrival: 3600, lagMinutes: 12 },
    ];
    await stubPipeline(page, (payload) => {
      const { products } = payload.groups.find(({ id }) => id === "ecmwf-ifs-ens-0-25");
      for (const [index, { id, sourceId, sourceArrival, lagMinutes }] of datasets.entries()) {
        const product = products.find((product) => product.id === id);
        const source = products.find((product) => product.id === sourceId);
        // Both stores and both GCS variants completed the 12z init, at different times.
        for (const [row, arrival] of [[source, sourceArrival], [product, sourceArrival + lagMinutes * 60]]) {
          const lastRun = row.recent_inits.at(-1);
          row.lead_group_stats = row.lead_groups.map((group) => ({
            ...group,
            leads_in_group: lastRun.lead_groups.find(({ name }) => name === group.name).leads_expected,
          }));
          for (const group of lastRun.lead_groups) group.latency_s = arrival;
        }
        for (const stats of product.lead_group_stats) stats.p50_s = (index + 1) * 60;
        product.pipeline_lag = {
          status: "pending", basis: "whole_run", source_ids: [sourceId], window_days: 365,
          window_start: null, window_end: null, generated_at: null, stats: null,
        };
      }
      return payload;
    }, FIXTURE);
    const row = page.locator(`#pipeline-product-${datasets[0].id}`);
    for (const { id } of datasets) {
      await page.goto("about:blank");
      await page.goto(`${PATH}#pipeline-product-${id}`);
      await expect(row).toBeInViewport();
      await expect(page.locator(`#pipeline-product-${id}`)).toHaveCount(1);
      await expect(row.locator(".pipeline-source-meta").getByText(id, { exact: true })).toBeVisible();
      await expect(row.getByRole("link", { name: id })).toHaveCount(0);
    }
    const details = row.getByRole("button", { name: "more details" });
    await details.focus();
    await page.keyboard.press("Enter");
    await expect(row.getByRole("button", { name: "less" })).toHaveAttribute("aria-expanded", "true");
    for (const [index, { id, lagMinutes }] of datasets.entries()) {
      const dataset = row.getByRole("region", { name: id });
      await expect(dataset.getByRole("heading", { name: id, exact: true })).toBeVisible();
      await expect(dataset.getByRole("link", { name: id })).toHaveCount(0);
      await expect(dataset.getByRole("cell", { name: `${index + 1}m`, exact: true }).first()).toBeVisible();
      const table = dataset.getByRole("table").first();
      await expect(table.getByRole("columnheader", { name: "behind source", exact: true }).first()).toBeVisible();
      const sixDay = table.getByRole("row").filter({ has: page.getByRole("cell", { name: "6d", exact: true }) });
      await expect(sixDay.getByRole("cell").nth(4)).toHaveText(`${lagMinutes}m`);
      await expect(dataset.locator(".pipeline-lead-lanes svg")).toBeVisible();
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  });
});

for (const width of [1440, 390]) {
  for (const legacy of [false, true]) {
    test(`agency TOC shows every full model name at ${width}px (${legacy ? "legacy" : "agency"} payload)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openPipeline(page, (payload) => withAgencyModels(payload, legacy));
      const toc = page.locator('[data-slot="pipeline-toc"]');
      const agencies = toc.locator(".toc-tree > .toc-h2");
      const links = toc.locator(".toc-h3 > a");
      await expect(agencies.locator(":scope > strong")).toHaveText(["NOAA", "ECMWF", "DWD", "ECCC"]);
      await expect(toc.locator(".toc-tree > .toc-h3")).toHaveCount(0);
      await expect(links).toHaveText(TOC_MODELS.map(([, , entry]) => entry));
      await expect(page.locator(".pipeline-group > h3")).toHaveText(TOC_MODELS.map(([, label]) => label));
      expect(await links.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("href"))))
        .toEqual(TOC_MODELS.map(([id]) => `#pipeline-group-${id}`));
      expect(await agencies.evaluateAll((nodes) => nodes.map((node) => node.querySelectorAll("ul > .toc-h3").length)))
        .toEqual([5, 4, 1, 1]);
      expect(await page.locator('[data-slot="pipeline-toc-rail"]').evaluate((node) => getComputedStyle(node).position))
        .toBe(width === 1440 ? "absolute" : "static");
      for (const link of await links.all()) {
        await expect(link).toBeVisible();
        const geometry = await link.evaluate((node) => ({
          label: node.textContent,
          scrollWidth: node.scrollWidth,
          clientWidth: node.clientWidth,
        }));
        expect(geometry.scrollWidth, `${geometry.label} truncates at ${width}px`).toBeLessThanOrEqual(geometry.clientWidth);
      }
      if (process.env.PIPELINE_TOC_SCREENSHOTS === "1" && !legacy) {
        await toc.screenshot({ path: `/tmp/wxopticon-pgrb2b-toc-${width}.png` });
      }
      await links.last().click();
      await expect(page).toHaveURL(/#pipeline-group-eccc-hrdps$/);
      await expect(links.last()).toHaveClass(/active/);
      await expect(agencies.last()).toHaveClass(/expanded/);
      // Scroll-spy expansion must never hide another agency's models.
      for (const link of await links.all()) await expect(link).toBeVisible();
    });
  }
}

test("a poll that changes agency membership refreshes TOC anchors and scroll-spy", async ({ page }) => {
  await page.clock.install();
  await page.setViewportSize({ width: 1440, height: 900 });
  await openPipeline(page, (payload, served) => {
    withAgencyModels(payload);
    if (served > 1) {
      payload.groups[0].agency = "ECMWF";
      payload.groups[0].label = "ECMWF GFS forecast";
    }
    return payload;
  });
  await page.clock.fastForward(15_000);
  const toc = page.locator('[data-slot="pipeline-toc"]');
  await expect(toc.locator(".toc-tree > .toc-h2 > strong")).toHaveText(["ECMWF", "NOAA", "DWD", "ECCC"]);
  await expect(page.locator(".pipeline-group > h3").first()).toHaveText("ECMWF GFS forecast");
  const link = toc.locator('a[href="#pipeline-group-noaa-gfs"]');
  await link.click();
  await page.clock.runFor(100);
  await expect(link).toHaveClass(/active/);
  await expect(toc.locator(".toc-h2.expanded > strong")).toHaveText("ECMWF");
});

test("a source with no mirror and no facets draws one row that does not cycle", async ({
  page,
}) => {
  // HRDPS arrives as a group of one, with no facets and a baseline as short as
  // its monitoring: three lead bands, five runs, and nothing to cycle to
  await openPipeline(page);
  const group = page
    .locator(".pipeline-group")
    .filter({ hasText: "ECCC HRDPS continental 2.5 km" });
  const row = group.locator(".pipeline-row");
  await expect(row).toHaveCount(1);
  await expect(row.locator("strong").first()).toHaveText("MSC Datamart");
  await expect(row.locator(".pipeline-source-meta")).toContainText("00/06/12/18z");
  await expect(row.locator(".pipeline-run-label")).toHaveCount(5);

  const geometry = await bandGeometry(row);
  expect(geometry.labels).toEqual(["2d", "1d", "0h"]);
  // the two 24-hour groups cover the same span; only 0h's single lead is thinner,
  // and even it stays tall enough to carry its own label
  const [longest, middle, shortest] = geometry.cellHeights;
  expect(longest).toBe(middle);
  expect(shortest).toBeLessThan(middle);
  expect(shortest).toBeGreaterThanOrEqual(12);
  expect(geometry.overflowsColumn).toBe(false);

  // one view means a click is inert: no facet lanes, and the field keeps its shape
  await row.locator(".pipeline-viz").click();
  await expect(row.locator(".pipeline-facet-lane")).toHaveCount(0);
  expect(await bandGeometry(row)).toEqual(geometry);
});

test("clicking cycles the rows through content-height facet dimensions", async ({
  page,
}) => {
  const row = await openPipeline(page);
  const viz = row.locator(".pipeline-viz");

  const lead = await bandGeometry(row);

  await viz.click();
  const component = await bandGeometry(row);
  expect(component.labels).toEqual(["pgrb2a", "pgrb2b", "pgrb2s"]);

  await viz.click();
  const member = await bandGeometry(row);
  expect(member.labels).toEqual(["ctl", "pert"]);

  // lead time owns the columns in a facet view, so each lane names it there
  const columnLabels = (
    await row
      .locator('.pipeline-run-head[data-lane="0"] .pipeline-column-label')
      .allTextContents()
  ).filter(Boolean);
  expect(columnLabels).toEqual(REPEATED_LEAD_LABELS);

  // each view fits its content instead of reserving the tallest view's height
  expect(lead.reserve).toBe("");
  expect(component.reserve).toBe("");
  expect(member.reserve).toBe("");
  expect(component.fieldHeight).not.toBe(lead.fieldHeight);
  expect(member.fieldHeight).not.toBe(lead.fieldHeight);
  expect(member.overflowsColumn).toBe(false);

  // and it wraps back to where it started
  await viz.click();
  expect((await bandGeometry(row)).labels).toEqual(lead.labels);

  // the keyboard reaches it too
  await viz.focus();
  await page.keyboard.press("Enter");
  expect((await bandGeometry(row)).labels).toEqual(component.labels);
});

test("facet views use two compact lanes and show every available init", async ({ page }) => {
  const row = await openPipeline(page);
  await row.locator(".pipeline-viz").click();

  // a lane is a set of grid rows the runs are placed into, not a subtree
  for (const lane of ["0", "1"]) {
    expect(
      await row
        .locator(`.pipeline-band-label[data-kind="facet"][data-lane="${lane}"]`)
        .allTextContents(),
    ).toEqual(["pgrb2a", "pgrb2b", "pgrb2s"]);
    const heads = row.locator(`.pipeline-run-head[data-lane="${lane}"]`);
    await expect(heads).toHaveCount(5);
    const leadLabels = (
      await heads.locator(".pipeline-column-label").allTextContents()
    ).filter(Boolean);
    expect(leadLabels).toEqual(REPEATED_LEAD_LABELS);
    await expect(
      row.locator(`.pipeline-run-label[data-lane="${lane}"]`),
    ).toHaveCount(5);
  }
  // the second lane sits below the first, not beside it
  const laneTops = await row.evaluate((node) =>
    ["0", "1"].map(
      (lane) =>
        node
          .querySelector(`.pipeline-clump[data-facet][data-lane="${lane}"] .pipeline-cell`)
          .getBoundingClientRect().top,
    ),
  );
  expect(laneTops[1]).toBeGreaterThan(laneTops[0] + 8);
  const rowGaps = await row.evaluate((node) => {
    const init = node
      .querySelector(".pipeline-run-head")
      .getAttribute("data-init-time");
    const cells = [
      ...node.querySelectorAll(
        `.pipeline-clump[data-facet][data-init-time="${init}"]`,
      ),
    ].map((clump) => clump.querySelector(".pipeline-cell").getBoundingClientRect());
    return cells.slice(1).map((cell, index) => cell.top - cells[index].bottom);
  });
  // the DOM reads the way the picture does: a lane's lead labels, then each
  // facet's label followed by its squares, then the times, then the dates
  const order = await row.evaluate((node) =>
    [...node.querySelector(".pipeline-field").children].map((child) =>
      child.classList.contains("pipeline-run-head")
        ? "head"
        : child.classList.contains("pipeline-band-label")
          ? `label:${child.textContent}`
          : child.dataset.facet
            ? `cells:${child.dataset.facet}`
            : child.className,
    ),
  );
  const lane = order.slice(0, order.length / 2);
  expect(lane.slice(0, 5)).toEqual(Array(5).fill("head"));
  expect(lane[5]).toBe("label:pgrb2a");
  expect(lane.slice(6, 11).every((item) => item.startsWith("cells:"))).toBe(true);
  expect(lane.slice(-10, -5)).toEqual(Array(5).fill("pipeline-run-label"));
  expect(lane.slice(-5)).toEqual(Array(5).fill("pipeline-run-date"));
  expect(order.slice(order.length / 2)).toEqual(lane);
  expect(rowGaps.length).toBeGreaterThan(0);
  for (const gap of rowGaps) expect(gap).toBeGreaterThanOrEqual(4);

  const times = await row.locator(".pipeline-run-label").allTextContents();
  expect(times).toHaveLength(10);
  expect(times.every(Boolean)).toBe(true);
  expect(await row.locator(".pipeline-lead-dot").count()).toBe(0);
  expect(
    await row
      .locator(".pipeline-cell")
      .first()
      .evaluate((cell) => cell.offsetHeight),
  ).toBe(8);
  expect((await bandGeometry(row)).overflowsColumn).toBe(false);
});

test("progress fills along whichever axis lead time owns", async ({ page }) => {
  const row = await openPipeline(page);

  const fillShape = () =>
    row.evaluate((node) => {
      const cell = [...node.querySelectorAll(".pipeline-cell.g-in_flight")].find((candidate) => {
        const pct = parseFloat(
          candidate.querySelector(".pipeline-cell-fill")?.style.getPropertyValue("--fill"),
        );
        return pct > 5 && pct < 95;
      });
      if (!cell) return null;
      const box = cell.getBoundingClientRect();
      const fill = cell.querySelector(".pipeline-cell-fill").getBoundingClientRect();
      return {
        widthRatio: +(fill.width / (box.width - 2)).toFixed(2),
        heightRatio: +(fill.height / (box.height - 2)).toFixed(2),
      };
    });

  // the default view stacks lead time vertically, so a part-arrived cell fills
  // from its floor, as the bars did
  const stacked = await fillShape();
  if (stacked) {
    expect(stacked.widthRatio).toBe(1);
    expect(stacked.heightRatio).toBeLessThan(1);
  }

  // a facet view puts lead time across, so the same cell fills from its left edge
  await row.locator(".pipeline-viz").click();
  const across = await fillShape();
  expect(across, "no part-arrived facet cell in the fixture").not.toBeNull();
  expect(across.heightRatio).toBe(1);
  expect(across.widthRatio).toBeLessThan(1);
});

test("expected-but-absent and never-observed do not look the same", async ({ page }) => {
  // one is a measurement, the other is the absence of one; rendering them alike
  // would report unknown evidence as though the data were merely late
  // both states are constructed rather than hoped for: the fixture's own runs are
  // complete, failed and in flight, so neither would appear by chance
  const row = await openPipeline(page, (payload) => {
    const product = payload.groups[0].products[0];
    // the field draws the most recent runs that fit, so both states have to be
    // put on runs that are actually displayed
    const blind = product.recent_inits.at(-2);
    blind.status = "unobserved";
    for (const group of blind.lead_groups ?? []) group.status = "unobserved";

    const newest = product.recent_inits.at(-1);
    for (const group of newest.lead_groups ?? []) {
      group.status = "pending";
      group.completion_pct = 0;
      group.leads_available = 0;
      for (const facet of group.facets ?? []) {
        facet.status = "pending";
        facet.completion_pct = 0;
        facet.dependencies_available = 0;
      }
    }
    return payload;
  });

  await expect(row.locator(".pipeline-cell.g-pending").first()).toBeVisible();
  await expect(row.locator(".pipeline-cell.g-unobserved").first()).toBeVisible();

  const [pending, unobserved] = await Promise.all([
    row.locator(".pipeline-cell.g-pending").first().evaluate((cell) => {
      const style = getComputedStyle(cell);
      return { border: style.borderStyle, background: style.backgroundImage };
    }),
    row.locator(".pipeline-cell.g-unobserved").first().evaluate((cell) => {
      const style = getComputedStyle(cell);
      return { border: style.borderStyle, background: style.backgroundImage };
    }),
  ]);
  expect(unobserved).not.toEqual(pending);
  // the unknown one is hatched; the pending one carries no pattern
  expect(unobserved.background).toContain("gradient");
  expect(pending.background).not.toContain("gradient");
});

test("scan-confirmed late pending work is visibly delayed", async ({ page }) => {
  const row = await openPipeline(page, (payload) => {
    const product = payload.groups[0].products[0];
    const newest = product.recent_inits.at(-1);
    newest.status = "pending";
    newest.timing = "delayed";
    newest.completion_pct = 0;
    for (const group of newest.lead_groups ?? []) {
      group.status = "pending";
      group.timing = "delayed";
      group.completion_pct = 0;
      group.leads_available = 0;
    }
    return payload;
  });

  const cell = row.locator('.pipeline-cell.g-pending[data-timing="delayed"]').first();
  await expect(cell).toBeVisible();
  await expect(cell).toHaveCSS("border-color", "rgb(244, 185, 66)");
  await expect(row.locator('[data-slot="eta-state"]')).toHaveText("pending · delayed");
  await expect(row.locator('[data-slot="eta-state"]')).toHaveCSS(
    "color",
    "rgb(244, 185, 66)",
  );
});

// A band in flight has no verdict until a finished scan settles it, even past
// its deadline, and no verdict is not late. Amber was every in-flight square's
// and status's unless judged on time, so a band on schedule read as delayed.
// Amber is for a "delayed" verdict alone; everything else in progress is green.
test("an in-flight band is green unless judged delayed", async ({ page }) => {
  // the status colors are the same in both themes
  const AMBER = "rgb(244, 185, 66)";
  const GREEN = "rgb(91, 197, 74)";
  const row = await openPipeline(page, (payload) => {
    const product = payload.groups[0].products[0];
    const running = product.recent_inits.findLast((init) => init.status === "in_flight");
    // the run waits on its unjudged band, so it has no verdict either
    delete running.timing;
    const verdicts = { f000: null, f024: "on_time", f072: "delayed" };
    for (const group of running.lead_groups) {
      group.status = "in_flight";
      group.completion_pct = 0.5;
      group.timing = verdicts[group.name];
    }
    return payload;
  });

  const fill = (selector) =>
    row.locator(`${selector} .pipeline-cell-fill`).first().evaluate((node) => getComputedStyle(node).backgroundColor);
  const unjudged = '.pipeline-cell.g-in_flight:not([data-timing])';
  expect(await fill(unjudged)).toBe(GREEN);
  expect(await fill('.pipeline-cell.g-in_flight[data-timing="on_time"]')).toBe(GREEN);
  expect(await fill('.pipeline-cell.g-in_flight[data-timing="delayed"]')).toBe(AMBER);
  expect(await fill('.pipeline-cell.g-complete[data-timing="delayed"]')).toBe(AMBER);
  // the summary names the run's state and no verdict it does not have
  await expect(row.locator('[data-slot="eta-state"]')).toHaveText(/^processing/);
  await expect(row.locator('[data-slot="eta-state"]')).not.toContainText("delayed");
  await expect(row.locator('[data-slot="eta-state"]')).not.toHaveCSS("color", AMBER);

  await row.locator('[data-slot="details-button"]').click();
  const readStatuses = () => row.locator(".pipeline-row-details").evaluate((node) =>
    [...node.querySelectorAll("td[data-status]")].map((cell) => ({
      state: `${cell.dataset.status}/${cell.dataset.timing ?? "none"}`,
      text: cell.textContent.trim(),
      color: getComputedStyle(cell).color,
    })),
  );
  let statuses = await readStatuses();
  const colorsOf = (state) => [...new Set(statuses.filter((cell) => cell.state === state).map((cell) => cell.color))];
  // the lead table's three bands and the facet table's in-flight facets
  expect(statuses.filter((cell) => cell.state === "in_flight/none").length).toBeGreaterThan(1);
  expect(colorsOf("in_flight/none")).toEqual([GREEN]);
  expect(colorsOf("in_flight/on_time")).toEqual([GREEN]);
  expect(colorsOf("in_flight/delayed")).toEqual([AMBER]);
  expect(colorsOf("complete/delayed")).toEqual([AMBER]);
  for (const cell of statuses.filter((entry) => entry.state === "in_flight/none")) {
    expect(cell.text).toBe("processing");
  }

  // and the same in the dark
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await fill(unjudged)).toBe(GREEN);
  expect(await fill('.pipeline-cell.g-in_flight[data-timing="on_time"]')).toBe(GREEN);
  expect(await fill('.pipeline-cell.g-in_flight[data-timing="delayed"]')).toBe(AMBER);
  expect(await fill('.pipeline-cell.g-complete[data-timing="delayed"]')).toBe(AMBER);
  statuses = await readStatuses();
  expect(colorsOf("in_flight/none")).toEqual([GREEN]);
  expect(colorsOf("in_flight/on_time")).toEqual([GREEN]);
  expect(colorsOf("in_flight/delayed")).toEqual([AMBER]);
  expect(colorsOf("complete/delayed")).toEqual([AMBER]);
});

test("details distinguish last, current or upcoming, and historical timings", async ({
  page,
}) => {
  const row = await openPipeline(page);
  await row.locator('[data-slot="details-button"]').click();
  const headings = await row
    .locator(
      ".pipeline-row-details .table-container:first-of-type thead tr:first-child th",
    )
    .allTextContents();

  expect(headings[0]).toBe("horizon");
  expect(headings[1]).toMatch(/^last run(?: · |$)/);
  expect(headings[2]).toMatch(/^(?:current|upcoming) run(?: · |$)/);
  expect(headings[3]).toMatch(/^time after init · [\d,]+ samples$/);
  // the run columns name the same reference point the stats do
  const subheadings = await row
    .locator(
      ".pipeline-row-details .table-container:first-of-type thead tr:last-child th",
    )
    .allTextContents();
  expect(subheadings).toEqual([
    "status",
    "time",
    "after init",
    "status",
    "time",
    "after init",
    "p50",
    "p95",
    "p99",
    "delayed past",
  ]);
});

test("a dynamical row reads behind source beside its arrival", async ({
  page,
}) => {
  await openPipeline(page);
  const row = page.locator(
    '.pipeline-row[data-product-id="noaa-gfs-forecast-virtual"]',
  );
  await expect(row.locator("strong").first()).toHaveText("dynamical.org");
  await row.locator('[data-slot="details-button"]').click();
  const tables = row.locator(".pipeline-row-details .table-container");
  // the lag brings no table and no note of its own
  await expect(tables).toHaveCount(1);
  await expect(row.locator(".pipeline-row-details > p")).toHaveCount(0);
  await expect(row.locator(".pipeline-row-details tfoot")).toHaveCount(0);

  // it is a column of each run group, beside that run's "after init"
  const lead = tables.first();
  await expect(lead.locator("thead tr:last-child th")).toHaveText([
    "status",
    "time",
    "after init",
    "behind source",
    "status",
    "time",
    "after init",
    "behind source",
    "p50",
    "p95",
    "p99",
    "delayed past",
  ]);
  const groups = lead.locator("thead tr:first-child th");
  await expect(groups.nth(1)).toHaveText(/^last run · /);
  await expect(groups.nth(3)).toHaveText(
    "time after init · 24 samples · insufficient history (24/30 days)",
  );

  // the fixture's virtual landed its horizon 5 minutes after the AWS row's own
  // arrival for it; the run still out has no lag to report
  const cells = lead.locator("tbody tr:first-child td");
  await expect(cells.nth(3)).toHaveText("1h 40m");
  await expect(cells.nth(4)).toHaveText("5m");
  await expect(cells.nth(8)).toHaveText("—");

  // the reader has to be able to follow a lag up to its own header
  const aligned = await lead.evaluate((node) => {
    const box = (el) => {
      const { left, right } = el.getBoundingClientRect();
      return [Math.round(left), Math.round(right)];
    };
    const heads = node.querySelectorAll("thead tr:last-child th");
    const body = node.querySelectorAll("tbody tr:first-child td");
    return {
      lastLag: [box(heads[3]), box(body[4])],
      runLag: [box(heads[7]), box(body[8])],
    };
  });
  expect(aligned.lastLag[1]).toEqual(aligned.lastLag[0]);
  expect(aligned.runLag[1]).toEqual(aligned.runLag[0]);

  // a row with no source of its own keeps the ten columns it had
  const upstream = page.locator(
    '.pipeline-row[data-product-id="external-noaa-gfs-aws"]',
  );
  await upstream.locator('[data-slot="details-button"]').click();
  await expect(
    upstream.locator(
      ".pipeline-row-details .table-container:first-of-type thead tr:last-child th",
    ),
  ).toHaveCount(10);
});

/** The virtual row's lag over selected source families, with the source's
 * arrival for its last run's horizon given by `forecast`. */
function selectedFamilies(forecast) {
  return (payload) => {
    const virtual = payload.groups[0].products.find(
      (product) => product.id === "noaa-gfs-forecast-virtual",
    );
    virtual.pipeline_lag.basis = "selected_families";
    virtual.pipeline_lag.family_group_names = [
      "component:atmos/pgrb2a.0p50",
      "component:atmos/pgrb2b.0p50",
    ];
    const last = virtual.recent_inits.find(
      (init) => init.init_time === "2026-07-25T00:00:00Z",
    );
    last.source_lead_groups = { forecast };
    return payload;
  };
}

test("a selected-families lag reads its own source map and says so", async ({
  page,
}) => {
  await openPipeline(page, selectedFamilies(5880));
  const row = page.locator(
    '.pipeline-row[data-product-id="noaa-gfs-forecast-virtual"]',
  );
  await row.locator('[data-slot="details-button"]').click();
  await expect(row.locator(".pipeline-row-details > p")).toHaveText(
    "Lag uses the source file families required by this dataset, not the source's whole run.",
  );
  const lead = row.locator(".pipeline-row-details .table-container").first();
  // 2m behind the selected families, not the 5m behind the source's whole run
  await expect(lead.locator("tbody tr:first-child td").nth(4)).toHaveText("2m");
});

test("a selected-families lag the source map leaves unknown reads no lag", async ({
  page,
}) => {
  await openPipeline(page, selectedFamilies(null));
  const row = page.locator(
    '.pipeline-row[data-product-id="noaa-gfs-forecast-virtual"]',
  );
  await row.locator('[data-slot="details-button"]').click();
  const lead = row.locator(".pipeline-row-details .table-container").first();
  await expect(lead.locator("thead tr:last-child th").nth(3)).toHaveText("behind source");
  await expect(lead.locator("tbody tr:first-child td").nth(4)).toHaveText("—");
});

test("a merged section keeps its old ids as anchors, and its heading once", async ({
  page,
}) => {
  await openPipeline(page, (payload) => {
    payload.v = 3;
    // one old id, one that names a real group, one that both groups claim
    payload.groups[0].aliases = ["noaa-gfs-old", "eccc-hrdps", "shared"];
    payload.groups[1].aliases = ["shared"];
    return payload;
  });
  await expect(page.locator("#pipeline-group-noaa-gfs-old")).toHaveCount(1);
  await expect(page.locator("#pipeline-group-shared")).toHaveCount(0);
  await expect(page.locator("#pipeline-group-eccc-hrdps")).toHaveCount(1);
  await expect(page.locator("#pipeline-group-eccc-hrdps")).toHaveJSProperty("tagName", "H3");
  // the alias sits with the section it now names
  await expect(
    page.locator(".pipeline-group:has(#pipeline-group-noaa-gfs-old) > h3"),
  ).toHaveAttribute("id", "pipeline-group-noaa-gfs");
  await expect(page.locator(".pipeline-group > h3")).toHaveCount(2);
  await expect(page.locator('a[href^="#pipeline-group-"]')).toHaveCount(2);
  const ids = await page.locator("[id]").evaluateAll((nodes) => nodes.map((node) => node.id));
  expect(new Set(ids).size).toBe(ids.length);
});

test("each details table scrolls itself, under a header that names its column", async ({
  page,
}) => {
  const row = await openPipeline(page);
  await row.locator('[data-slot="details-button"]').click();

  const measured = await row
    .locator(".pipeline-row-details")
    .evaluate((node) => {
      const [lead, facets] = node.querySelectorAll(".table-container");
      const subHeader = node.querySelector("thead tr + tr th:first-child");
      const statusColor = (state) => {
        const cell = node.querySelector(`td[data-status="${state}"]`);
        return cell && getComputedStyle(cell).color;
      };
      return {
        leadScrolls: lead.scrollWidth > lead.clientWidth,
        facetsFit: facets.scrollWidth <= facets.clientWidth,
        pageFits:
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth,
        subHeader: [subHeader.textContent, getComputedStyle(subHeader).textAlign],
        complete: statusColor("complete"),
        failed: statusColor("failed"),
      };
    });

  // the lead table is wider than the column, so it scrolls in its own container
  // rather than widening the row or the page; the facet table needs no scroll
  expect(measured.leadScrolls).toBe(true);
  expect(measured.facetsFit).toBe(true);
  expect(measured.pageFits).toBe(true);
  // "horizon" spans both header rows, so this cell heads the last run's status
  expect(measured.subHeader).toEqual(["status", "right"]);
  expect(measured.complete).toBe("rgb(91, 197, 74)");
  expect(measured.failed).toBe("rgb(197, 34, 31)");
});

// The fixture's running init is delayed, which colors both tables amber and so
// hides a disagreement. On an on-time run the lead table read green while the
// facet table stayed amber, because a facet reports no timing of its own.
test("the same status reads the same color in both details tables", async ({
  page,
}) => {
  const row = await openPipeline(page, (payload) => {
    const product = payload.groups[0].products[0];
    const running = product.recent_inits.findLast(
      (init) => init.status === "in_flight",
    );
    running.timing = "on_time";
    for (const group of running.lead_groups) group.timing = "on_time";
    return payload;
  });
  await row.locator('[data-slot="details-button"]').click();

  const colors = await row
    .locator(".pipeline-row-details")
    .evaluate((node) =>
      [...node.querySelectorAll('td[data-status="in_flight"]')].map(
        (cell) => getComputedStyle(cell).color,
      ),
    );

  expect(colors.length).toBeGreaterThan(1);
  expect(new Set(colors)).toEqual(new Set(["rgb(91, 197, 74)"]));
});

// Open details re-render once a second so their elapsed durations tick. The
// rebuild used to recreate each table's scroll box and so snap it back to the
// left edge every tick, which made a wide table impossible to read. Now the
// keyed diff keeps the box, so the check holds on to the node itself: the same
// element, still connected, still scrolled, after the tick has visibly happened.
test("details keep their horizontal scroll across the live refresh", async ({
  page,
}) => {
  const row = await withRecentRun(page, 20 * 60 * 1000);
  await row.locator('[data-slot="details-button"]').click();
  const table = row.locator(".pipeline-row-details .table-container").first();
  const container = await table.elementHandle();

  const scrolled = await container.evaluate((node) => {
    node.scrollLeft = 120;
    return node.scrollLeft;
  });
  expect(scrolled).toBeGreaterThan(0);

  // the 3d horizon is the one the current run is still working on, so its
  // duration counts up from the init: wait for the countdown to have actually
  // changed it, rather than for the clock
  const duration = table.locator("tbody tr:last-child td").nth(6);
  const before = await duration.textContent();
  expect(before).toMatch(/^\d+m \d+s$/);
  await expect(duration).not.toHaveText(before);
  expect(await container.evaluate((node) => node.isConnected)).toBe(true);
  expect(await container.evaluate((node) => node.scrollLeft)).toBe(scrolled);

  // view cycling re-renders the row through the same path as the dashboard
  // poll, a resize, and the time-zone toggle
  await row.locator(".pipeline-viz").click();
  await expect(row).toHaveAttribute("data-view", "1");
  expect(await container.evaluate((node) => node.isConnected)).toBe(true);
  expect(await container.evaluate((node) => node.scrollLeft)).toBe(scrolled);
});

// Every refresh — the countdown each second, the poll every fifteen — used to
// rebuild subtrees, and whatever the reader had done to them went with the old
// nodes. These specs hold on to the nodes and check that the same ones are
// still there afterwards, carrying the same state: nothing restores it by hand.
test.describe("what the reader has done survives a refresh", () => {
  // a fake clock makes the refresh happen on demand rather than by waiting
  test.beforeEach(async ({ page }) => {
    await page.clock.install();
  });

  /** Open the first row's details, scroll its table, focus the button that
   * opened it, and select the row's source line. */
  async function settleIn(page, row) {
    await row.locator('[data-slot="details-button"]').click();
    const table = row.locator(".pipeline-row-details .table-container").first();
    const container = await table.elementHandle();
    const scrolled = await container.evaluate((node) => {
      node.scrollLeft = 120;
      return node.scrollLeft;
    });
    expect(scrolled).toBeGreaterThan(0);
    const button = await row
      .locator('[data-slot="details-button"]')
      .elementHandle();
    await button.focus();
    const selected = await row
      .locator(".pipeline-source-meta > div")
      .first()
      .evaluate((node) => {
        getSelection().selectAllChildren(node);
        return getSelection().toString();
      });
    expect(selected).not.toBe("");
    return { container, scrolled, button, selected };
  }

  async function stillSettled(page, row, { container, scrolled, button, selected }) {
    expect(await container.evaluate((node) => node.isConnected)).toBe(true);
    expect(await container.evaluate((node) => node.scrollLeft)).toBe(scrolled);
    expect(
      await button.evaluate((node) => node === document.activeElement),
    ).toBe(true);
    await expect(row.locator('[data-slot="details-button"]')).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await expect(row.locator('[data-slot="details"]')).toBeVisible();
    expect(await page.evaluate(() => getSelection().toString())).toBe(selected);
  }

  test("a countdown tick", async ({ page }) => {
    const row = await withRecentRun(page, 20 * 60 * 1000);
    const settled = await settleIn(page, row);
    // the 3d horizon is the one the current run is still working on
    const duration = row
      .locator(".pipeline-row-details .table-container")
      .first()
      .locator("tbody tr:last-child td")
      .nth(6);
    const before = await duration.textContent();
    expect(before).toMatch(/^\d+m \d+s$/);

    await page.clock.runFor(1000);

    await expect(duration).not.toHaveText(before);
    await stillSettled(page, row, settled);
  });

  test("a poll that brings new data", async ({ page }) => {
    const row = await openPipeline(page, (payload, served) => {
      if (served > 1) payload.groups[0].label = "NOAA GFS forecast · refreshed";
      return payload;
    });
    const settled = await settleIn(page, row);

    await page.clock.runFor(15_000);

    // the second response was rendered, not just requested
    await expect(page.locator(".pipeline-group h3").first()).toHaveText(
      "NOAA GFS forecast · refreshed",
    );
    await stillSettled(page, row, settled);
  });

  // the facet table comes and goes with the run that is showing: a run that
  // has reported no facets yet, then does, must not hand the lead table a new
  // scroll box
  test("a poll whose run starts reporting facets", async ({ page }) => {
    const row = await openPipeline(page, (payload, served) => {
      if (served === 1) {
        const product = payload.groups[0].products[0];
        for (const init of product.recent_inits) delete init.facets;
      }
      return payload;
    });
    await expect(row.locator(".pipeline-row-details table")).toHaveCount(0);
    const settled = await settleIn(page, row);
    await expect(row.locator(".pipeline-row-details table")).toHaveCount(1);

    await page.clock.runFor(15_000);

    await expect(row.locator(".pipeline-row-details table")).toHaveCount(2);
    // the held box is still the one the lead table scrolls in
    expect(
      await settled.container.evaluate((node) =>
        node.contains(node.parentNode.querySelector("table:not(.pipeline-facets)")),
      ),
    ).toBe(true);
    await stillSettled(page, row, settled);
  });

  // the window rolls forward one run per cadence; every run still in it keeps
  // its squares — in the lead grid, and in the facet grid even for the run
  // that moves from the newer lane up into the older one
  test("a poll that rolls the window forward", async ({ page }) => {
    const roll = (payload) => {
      const product = payload.groups[0].products[0];
      const [, ...rest] = product.recent_inits;
      const newest = structuredClone(rest.at(-1));
      newest.init_time = new Date(
        Date.parse(newest.init_time) + 6 * 3600 * 1000,
      ).toISOString();
      newest.status = "pending";
      product.recent_inits = [...rest, newest];
      return payload;
    };
    // each poll rolls one run further than the one before it
    const row = await openPipeline(page, (payload, served) => {
      for (let turn = 1; turn < served; turn += 1) roll(payload);
      return payload;
    });
    const running = FIXTURE.groups[0].products[0].recent_inits.findLast(
      (init) => init.status === "in_flight",
    ).init_time;
    const square = (lane) =>
      row
        .locator(`${lane} .pipeline-cell[data-init-time="${running}"]`)
        .first()
        .elementHandle();
    const labels = () => row.locator(".pipeline-run-label").allTextContents();

    const leadCell = await square(".pipeline-field");
    const before = await labels();
    await page.clock.runFor(15_000);
    // the window moved on, and the held square is the same node
    await expect.poll(labels).not.toEqual(before);
    expect(await leadCell.evaluate((node) => node.isConnected)).toBe(true);

    await row.locator(".pipeline-viz").click();
    await expect(row).toHaveAttribute("data-view", "1");
    const facetCell = await square('.pipeline-clump[data-lane="1"]');
    // the run that opens the newer lane is the one the next roll moves up:
    // hold one of its squares, not just a container
    const crossingInit = await row
      .locator('.pipeline-run-head[data-lane="1"]')
      .first()
      .getAttribute("data-init-time");
    const crossing = await row
      .locator(`.pipeline-clump[data-facet][data-init-time="${crossingInit}"] .pipeline-cell`)
      .first()
      .elementHandle();
    const between = await labels();
    await page.clock.runFor(15_000);
    await expect.poll(labels).not.toEqual(between);
    expect(await facetCell.evaluate((node) => node.isConnected)).toBe(true);
    expect(await crossing.evaluate((node) => node.isConnected)).toBe(true);
    expect(
      await crossing.evaluate((node) => node.parentNode.dataset.lane),
    ).toBe("0");
    await expect(
      row.locator('.pipeline-run-head[data-lane="0"]').last(),
    ).toHaveAttribute("data-init-time", crossingInit);
  });

  // the run count is fitted to the measured row body, which is watched by a
  // ResizeObserver: the body alone gets narrower here, with no window resize
  // for a resize listener to hear
  test("a column that changes width re-fits the runs", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const row = await openPipeline(page);
    const before = await row.locator(".pipeline-run-label").count();
    expect(before).toBeGreaterThan(3);

    await row
      .locator(".pipeline-row-body")
      .evaluate((node) => {
        node.style.maxWidth = "240px";
      });

    await expect
      .poll(() => row.locator(".pipeline-run-label").count())
      .toBeLessThan(before);
    expect((await bandGeometry(row)).overflowsColumn).toBe(false);
  });

  // a view that the payload stops offering and later offers again does not
  // reappear on its own: the row stays on the grid it fell back to, and it
  // falls back the way the old page did — from the view it showed, not from
  // however many times the field was clicked to get there
  test("a poll that takes a view away and one that brings it back", async ({
    page,
  }) => {
    const row = await openPipeline(page, (payload, served) => {
      if (served === 2) {
        // only the member dimension goes; component stays, so two views remain
        const product = payload.groups[0].products[0];
        for (const init of product.recent_inits) {
          for (const group of init.lead_groups ?? []) {
            group.facets = group.facets?.filter(
              (facet) => facet.dimension !== "member",
            );
          }
        }
      }
      return payload;
    });
    // five clicks through three views: one full turn and then two more
    for (let click = 0; click < 5; click += 1) {
      await row.locator(".pipeline-viz").click();
    }
    await expect(row).toHaveAttribute("data-view", "2");

    await page.clock.runFor(15_000);
    await expect(row).toHaveAttribute("data-view", "0");
    await expect(row.locator(".pipeline-viz")).toHaveAttribute(
      "aria-label",
      /activate for component$/,
    );

    await page.clock.runFor(15_000);
    await expect(row).toHaveAttribute("data-view", "0");
    await expect(row.locator(".pipeline-viz")).toHaveAttribute(
      "aria-label",
      /activate for component$/,
    );
  });

  test("a poll that adds a product above an expanded one", async ({ page }) => {
    await openPipeline(page, (payload, served) => {
      if (served > 1) {
        const [group] = payload.groups;
        const twin = structuredClone(group.products[0]);
        twin.id = "external-noaa-gfs-twin";
        twin.row_label = "twin";
        group.products.unshift(twin);
      }
      return payload;
    });
    // by id, not position: the point is that this row is about to move
    const row = page.locator('.pipeline-row[data-product-id="external-noaa-gfs-aws"]');
    const settled = await settleIn(page, row);

    await page.clock.runFor(15_000);

    await expect(page.locator(".pipeline-row").first()).toHaveAttribute(
      "data-product-id",
      "external-noaa-gfs-twin",
    );
    // the row moved down a slot; it is the same row, in the same state
    await stillSettled(page, row, settled);
    await expect(
      page.locator(".pipeline-row").first().locator('[data-slot="details"]'),
    ).toBeHidden();
  });
});

// A product too new for a statistical delayed threshold publishes no timing at
// all; the state line says why rather than reading as if the run were on time.
test("a product without enough history says so instead of a timing", async ({
  page,
}) => {
  const row = await openPipeline(page, (payload) => {
    const product = payload.groups[0].products[0];
    product.timing_baseline = {
      status: "insufficient_history",
      history_days: 23,
      required_history_days: 30,
    };
    const running = product.recent_inits.findLast(
      (init) => init.status === "in_flight",
    );
    delete running.timing;
    for (const group of running.lead_groups ?? []) delete group.timing;
    return payload;
  });

  const state = row.locator('[data-slot="eta-state"]');
  await expect(state).toHaveText(
    "processing · insufficient history (23/30 days)",
  );
  await expect(state).not.toHaveAttribute("data-timing");
});

test("pipeline exposes no history scrubber", async ({ page }) => {
  await openPipeline(page);
  await expect(page.locator("#pipeline-history-toggle")).toHaveCount(0);
  await expect(page.locator("#pipeline-history-panel")).toHaveCount(0);
});

test("a run that reported nothing does not empty the field", async ({ page }) => {
  // a newest run can report no lead groups while the product and runs beside it
  // carry full data; that must not empty the axis or make --run-width negative
  const row = await openPipeline(page, (payload) => {
    const product = payload.groups[0].products[0];
    const newest = product.recent_inits.at(-1);
    newest.status = "unobserved";
    delete newest.lead_groups;
    return payload;
  });

  const geometry = await bandGeometry(row);
  expect(geometry.labels.length).toBeGreaterThan(0);
  await expect(row.locator(".pipeline-cell").first()).toBeVisible();

  const runWidth = await row.evaluate((node) =>
    getComputedStyle(node.querySelector(".pipeline-field")).getPropertyValue("--run-width").trim(),
  );
  expect(parseFloat(runWidth)).toBeGreaterThan(0);
  expect(geometry.overflowsColumn).toBe(false);
});

test.describe("in a timezone rendered as a GMT offset", () => {
  // `en-US` has no letter abbreviation for these zones, so it formats them as
  // "18 GMT+5:30" — nearly twice the width of "08 CDT". Budgeting a fixed number
  // of characters overflowed the label tier for every reader outside the zones
  // that happen to have abbreviations.
  test.use({ timezoneId: "Asia/Kolkata", locale: "en-US" });

  test("init labels still fit their tier", async ({ page }) => {
    const row = await openPipeline(page);
    await page.selectOption("#status-time-toggle", "local");
    await expect(row.locator(".pipeline-run-label").first()).toContainText("GMT");

    const labels = await row.evaluate((node) => {
      const spans = [...node.querySelectorAll(".pipeline-run-label")];
      const cells = [...node.querySelector(".pipeline-band[data-kind] .pipeline-cells").children];
      return {
        sample: spans[0].textContent,
        clipped: spans.filter((span) => span.scrollWidth > span.clientWidth + 0.5).length,
        wrapped: spans.filter((span) => span.getBoundingClientRect().height > 13).length,
        widthMatchesColumn:
          Math.abs(
            spans[0].getBoundingClientRect().width - cells[0].getBoundingClientRect().width,
          ) < 0.5,
      };
    });

    expect(labels.clipped, `"${labels.sample}" is clipped`).toBe(0);
    expect(labels.wrapped, `"${labels.sample}" wrapped onto a second line`).toBe(0);
    expect(labels.widthMatchesColumn).toBe(true);
    expect((await bandGeometry(row)).overflowsColumn).toBe(false);
  });
});

test("family lead lanes align by init and leave gaps for runs the row lacks", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await withRecentRun(page, 60 * 60 * 1000, undefined, FIXTURE);
  await page.selectOption("#status-time-toggle", "utc");
  const row = page.locator('[data-product-id="noaa-gfs-forecast-virtual"]');
  await row.locator('[data-slot="details-button"]').click();
  const figure = row.locator(".pipeline-lead-lanes");
  await expect(figure).toBeVisible();

  const geometry = await row.evaluate((node) => {
    const field = node.querySelector(".pipeline-field");
    const chart = node.querySelector(".pipeline-lead-lanes");
    const center = (el) => { const rect = el.getBoundingClientRect(); return rect.left + rect.width / 2; };
    const labels = (container) => [...container.querySelectorAll(".pipeline-run-label")].map(
      (label) => [label.title, center(label)],
    );
    const offsets = [...chart.querySelectorAll("circle")].map((circle) => {
      const cell = field.querySelector(`.pipeline-cell[data-init-time="${circle.dataset.initTime}"]`);
      return cell ? Math.abs(center(circle) - center(cell)) : Infinity;
    });
    const slots = new Set([...chart.querySelectorAll("[data-slot-init]")].map(
      (slot) => slot.dataset.slotInit,
    ));
    const gaps = [...field.querySelectorAll(".g-unobserved")].filter(
      (cell) => !slots.has(cell.dataset.initTime),
    );
    return {
      field: labels(field),
      chart: labels(chart),
      offsets,
      gaps: new Set(gaps.map((cell) => cell.dataset.initTime)).size,
    };
  });
  expect(geometry.chart.map(([init]) => init)).toEqual(geometry.field.map(([init]) => init));
  geometry.chart.forEach(([, x], index) => expect(Math.abs(x - geometry.field[index][1])).toBeLessThanOrEqual(1));
  expect(geometry.offsets.length).toBeGreaterThan(0);
  for (const offset of geometry.offsets) expect(offset).toBeLessThanOrEqual(1);
  expect(geometry.gaps).toBe(2);
});

// Lead lanes use the field's init columns and lead order, followed by a
// distinct whole-run verdict. Every historical slot remains available.
test("lead lanes share the field's columns and expose each group's history", async ({ page }) => {
  const row = await withRecentRun(page, 60 * 60 * 1000);
  await row.locator('[data-slot="details-button"]').click();
  const figure = row.locator(".pipeline-lead-lanes");
  await expect(figure.locator("svg")).toHaveCount(1);
  await expect(figure.locator('[data-lane]')).toHaveCount(4);
  await expect(figure.locator('[data-lane]').first()).toHaveAttribute("role", "group");
  await expect(figure.locator(".pipeline-lane-labels span")).toHaveText(["3d", "1d", "0h", "run"]);
  const geometry = await row.evaluate((node) => {
    const field = node.querySelector(".pipeline-field");
    const figure = node.querySelector(".pipeline-lead-lanes");
    const center = (el) => { const rect = el.getBoundingClientRect(); return rect.left + rect.width / 2; };
    const fieldCell = (init) => field.querySelector(`.pipeline-cell[data-init-time="${init}"]`);
    return {
      offsets: [...figure.querySelectorAll('[data-lane] circle')].map((circle) =>
        center(circle) - center(fieldCell(circle.dataset.initTime))),
      labels: [...figure.querySelectorAll('.pipeline-run-label')].map((el) => [el.textContent, center(el)]),
      fieldLabels: [...field.querySelectorAll('.pipeline-run-label')].map((el) => [el.textContent, center(el)]),
      fits: document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    };
  });
  expect(geometry.offsets.every((offset) => Math.abs(offset) <= 1)).toBe(true);
  expect(geometry.labels.map(([text]) => text)).toEqual(geometry.fieldLabels.map(([text]) => text));
  geometry.labels.forEach(([, x], index) => expect(Math.abs(x - geometry.fieldLabels[index][1])).toBeLessThanOrEqual(1));
  expect(geometry.fits).toBe(true);
  await expect(figure.locator(".sr-only li")).toHaveCount(4);
  await expect(figure.locator('[data-lane="run"]')).toHaveAttribute("aria-label", /on time.*delayed.*not judged.*missing/);
});

test("mixed lead history keeps delayed, missing, unjudged, and run verdicts distinct", async ({ page }) => {
  await withRecentRun(page, 60 * 60 * 1000);
  const row = page.locator('[data-product-id="fixture-mixed-lead-lanes"]');
  await row.locator('[data-slot="details-button"]').click();
  const figure = row.locator(".pipeline-lead-lanes");
  const group = figure.locator('[data-lane="f024"] circle').first();
  const run = figure.locator('[data-lane="run"] circle').first();
  await expect(group).toHaveAttribute("data-timing", "delayed");
  await expect(run).toHaveAttribute("data-timing", "on_time");
  expect(+await group.getAttribute("r")).toBeGreaterThan(+await run.getAttribute("r"));
  await expect(figure.locator('[data-lane="f072"] [data-slot-marker="missing"]')).toHaveCount(1);
  await expect(figure.locator('[data-lane="f072"] [data-slot-marker="missing"] title')).toContainText("no measurement for 3d");
  const failed = figure.locator('[data-lane="f072"] circle[data-status="failed"]');
  await expect(failed).toHaveCount(1);
  expect(await failed.evaluate((element) => getComputedStyle(element).fill)).toBe("rgb(197, 34, 31)");
  const runLane = figure.locator('[data-lane="run"]');
  const failedInit = await failed.getAttribute("data-init-time");
  const failedRunSlot = runLane.locator(`[data-slot-init="${failedInit}"]`);
  const failedRun = failedRunSlot.locator('circle[data-status="failed"]');
  await expect(failedRun).toHaveCount(1);
  expect(await failedRun.evaluate((element) => getComputedStyle(element).fill)).toBe("rgb(197, 34, 31)");
  expect(await failedRun.getAttribute("cy")).toBe(await runLane.locator('[data-axis="x"]').getAttribute("y1"));
  await expect(failedRunSlot).toHaveAttribute("aria-label", /run.*no completion time recorded.*failed/);
  await failedRunSlot.focus();
  await failedRunSlot.press("Enter");
  await expect(figure.locator('[role="status"]')).toContainText("no completion time recorded");
  await expect(figure.locator('[role="status"]')).toContainText("failed");
  await expect(figure.locator(".sr-only li").last()).toContainText(/no completion time recorded, failed, not judged/);
  await expect(figure.locator('[data-lane="f000"] circle[data-timing=""]')).toHaveCount(0);
  const ink = figure.locator('[data-lane="f000"] circle[data-status="complete"]').nth(2);
  await expect(ink.locator("title")).toContainText("not judged");
  await expect(figure.locator('li[data-mark="missing"]')).toHaveText("no measurement");
  await group.click();
  await expect(figure.locator('[role="status"]')).toContainText("delayed");
});

test("per-init deadlines remain ticks and null thresholds have no line", async ({ page }) => {
  await withRecentRun(page, 60 * 60 * 1000, (payload) => {
    const product = payload.groups[0].products.find((entry) => entry.id === "fixture-mixed-lead-lanes");
    product.lead_group_stats.find((entry) => entry.name === "f024").delayed_threshold_s = null;
    product.latency_stats.delayed_threshold_s = null;
    return payload;
  });
  const row = page.locator('[data-product-id="fixture-mixed-lead-lanes"]');
  await row.locator('[data-slot="details-button"]').click();
  const chart = row.locator(".pipeline-lead-lanes");
  await expect(chart.locator('[data-lane="f024"] [data-threshold]')).toHaveCount(0);
  await expect(chart.locator('[data-lane="run"] [data-threshold]')).toHaveCount(0);
  await expect(chart.locator('[data-lane="f024"] [data-deadline]')).toHaveCount(1);
  await expect(chart.locator('[data-lane="run"] [data-deadline]')).toHaveCount(1);
  await expect(chart.locator('[data-lane="f000"] [data-threshold]')).toHaveCount(1);
});

test("a deadline equal to its measurement stays visible and readable from the slot", async ({ page }) => {
  await withRecentRun(page, 60 * 60 * 1000, (payload) => {
    const product = payload.groups[0].products.find((entry) => entry.id === "fixture-mixed-lead-lanes");
    const init = product.recent_inits.find((entry) => entry.lead_groups?.some((group) => group.name === "f024" && group.deadline_s != null));
    const group = init.lead_groups.find((entry) => entry.name === "f024");
    group.deadline_s = group.latency_s;
    return payload;
  });
  const row = page.locator('[data-product-id="fixture-mixed-lead-lanes"]');
  await row.locator('[data-slot="details-button"]').click();
  const figure = row.locator(".pipeline-lead-lanes");
  const slot = figure.locator('[data-lane="f024"] [data-slot-init]:has([data-deadline])');
  const geometry = await slot.evaluate((node) => {
    const tick = node.querySelector('[data-deadline]');
    const point = node.querySelector('circle');
    return { tickRight: +tick.getAttribute('x2'), pointLeft: +point.getAttribute('cx') - +point.getAttribute('r') };
  });
  expect(geometry.tickRight).toBeLessThan(geometry.pointLeft);
  await expect(slot).toHaveAttribute("aria-label", /deadline .* after init/);
  await slot.click();
  await expect(figure.locator('[role="status"]')).toContainText(/deadline .* after init/);
  await expect(figure.locator(".sr-only li").filter({ hasText: "1d:" })).toContainText(/deadline .* after init/);
});

test("shared seconds ticks are labelled without covering marks", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const row = await withRecentRun(page, 60 * 60 * 1000);
  await row.locator('[data-slot="details-button"]').click();
  const chart = row.locator(".pipeline-lead-lanes");
  const result = await chart.evaluate((node) => {
    const labels = [...node.querySelectorAll('[data-axis="y"] text')];
    const points = [...node.querySelectorAll('[data-lane] circle')];
    return {
      labels: labels.map((label) => label.textContent),
      overlaps: labels.some((label) => points.some((point) => {
        const a = label.getBoundingClientRect();
        const b = point.getBoundingClientRect();
        return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      })),
      // Ticks one label height apart near a lane's top would print over each
      // other; the lane keeps only the lower label of such a pair.
      labelOverlaps: labels.some((label, i) => labels.slice(i + 1).some((other) => {
        const a = label.getBoundingClientRect();
        const b = other.getBoundingClientRect();
        return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      })),
    };
  });
  expect(result.labels.length).toBeGreaterThan(0);
  expect(result.labels.every((label) => /\d/.test(label))).toBe(true);
  expect(result.overlaps).toBe(false);
  expect(result.labelOverlaps).toBe(false);
});

test("stale in-flight groups park without compressing completed points", async ({ page }) => {
  const row = await openPipeline(page);
  await row.locator('[data-slot="details-button"]').click();
  const chart = row.locator(".pipeline-lead-lanes");
  await expect(chart.locator("circle[data-pinned]").first()).toBeVisible();
  await expect(chart.locator("svg")).toHaveAttribute("aria-label", /above the chart's range/);
  await expect(chart.locator("li").filter({ hasText: /above .* lane/ }).first()).toContainText(/\d+d so far/);
});

test("lead lanes fit a phone and keep threshold labels inside", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const row = await withRecentRun(page, 60 * 60 * 1000);
  await row.locator('[data-slot="details-button"]').click();
  const chart = row.locator(".pipeline-lead-lanes");
  await expect(chart.locator('[data-lane]')).toHaveCount(4);
  const geometry = await page.evaluate(() => ({
    pageFits: document.documentElement.scrollWidth === document.documentElement.clientWidth,
    labelsFit: [...document.querySelectorAll('.pipeline-lead-lanes [data-threshold] text')].every((el) =>
      el.getBoundingClientRect().right <= el.closest('svg').getBoundingClientRect().right + 1),
  }));
  expect(geometry).toEqual({ pageFits: true, labelsFit: true });
});

test("arrival-group view keeps the original run chart", async ({ page }) => {
  const row = await withRecentRun(page, 60 * 60 * 1000);
  await row.locator(".pipeline-viz").click();
  await row.locator('[data-slot="details-button"]').click();
  const chart = row.locator(".pipeline-row-details .pipeline-runs");
  await expect(chart).not.toHaveAttribute("data-aligned", "");
  await expect(chart.locator("circle")).toHaveCount(9);
  await expect(chart.locator('[data-axis="x"] text').first()).toBeVisible();
  await row.locator(".pipeline-viz").click();
  while ((await row.getAttribute("data-view")) !== "0") await row.locator(".pipeline-viz").click();
  await expect(chart).toHaveAttribute("data-aligned", "");
  await expect(chart.locator('[data-lane]')).toHaveCount(4);
});

test("a row gaining its first run while open gains its lanes", async ({ page }) => {
  await page.clock.install();
  await withRecentRun(page, 20 * 60 * 1000, (payload, served) => {
    if (served === 1) payload.groups[0].products[0].recent_inits = [];
    return payload;
  });
  const row = page.locator(".pipeline-row").first();
  await row.locator('[data-slot="details-button"]').click();
  await expect(row.locator(".pipeline-runs")).toHaveCount(0);
  await page.clock.runFor(15_000);
  await expect(row.locator(".pipeline-lead-lanes svg")).toBeVisible();
  await expect(row.locator('[data-lane]')).toHaveCount(4);
});

test.describe("in a zone with wider init labels", () => {
  test.use({ timezoneId: "America/Chicago", locale: "en-US" });

  test("changing column width refits the lanes with the field", async ({ page }) => {
    const row = await withRecentRun(page, 60 * 60 * 1000);
    await row.locator('[data-slot="details-button"]').click();
    const counts = () => row.evaluate((node) => ({
      field: new Set([...node.querySelectorAll('.pipeline-field [data-init-time]')]
        .map((entry) => entry.dataset.initTime)).size,
      chart: node.querySelectorAll('.pipeline-lead-lanes .pipeline-run-label').length,
    }));
    const wide = await counts();
    expect(wide.field).toBeLessThan(10);
    expect(wide.chart).toBe(wide.field);
    await page.setViewportSize({ width: 700, height: 900 });
    await expect.poll(async () => (await counts()).field).toBe(10);
    expect(await counts()).toEqual({ field: 10, chart: 10 });
  });
});

test("an omitted threshold leaves measured points and no constant lines", async ({ page }) => {
  const row = await withRecentRun(page, 60 * 60 * 1000, (payload) => {
    const product = payload.groups[0].products[0];
    delete product.latency_stats.delayed_threshold_s;
    for (const stats of product.lead_group_stats) delete stats.delayed_threshold_s;
    return payload;
  });
  await row.locator('[data-slot="details-button"]').click();
  const lanes = row.locator('.pipeline-lead-lanes');
  await expect(lanes.locator('[data-threshold]')).toHaveCount(0);
  expect(await lanes.locator('circle').count()).toBeGreaterThan(0);
  await expect(lanes.locator('[data-lane="run"] circle').first()).toBeVisible();
});

test("a manual threshold is labelled on its group and run lanes", async ({ page }) => {
  const row = await withRecentRun(page, 60 * 60 * 1000, (payload) => {
    payload.groups[0].products[0].timing_baseline.method = 'manual';
    return payload;
  });
  await row.locator('[data-slot="details-button"]').click();
  const lanes = row.locator('.pipeline-lead-lanes');
  await expect(lanes.locator('[data-threshold]')).toHaveCount(4);
  await expect(lanes.locator('[data-lane="run"] [data-threshold] text')).toHaveText('delayed past 2h');
});

test("the insufficient-history product shows ink measurements without a threshold", async ({ page }) => {
  await openPipeline(page);
  const row = page.locator('[data-product-id="noaa-gfs-forecast-virtual"]');
  await row.locator('[data-slot="details-button"]').click();
  const lanes = row.locator('.pipeline-lead-lanes');
  await expect(lanes.locator('[data-threshold]')).toHaveCount(0);
  const fills = await lanes.locator('circle:not([data-elapsed])').evaluateAll((circles) =>
    [...new Set(circles.map((circle) => getComputedStyle(circle).fill))]);
  expect(fills).toEqual(['rgb(17, 17, 17)']);
  await expect(lanes.locator('li').filter({ hasText: 'no delayed threshold yet' })).toHaveCount(1);
});

test("no recorded completion times leave an empty plot and named slots", async ({ page }) => {
  const row = await openPipeline(page, (payload) => {
    const product = payload.groups[0].products[0];
    product.recent_inits = product.recent_inits.slice(-3);
    delete product.latency_stats.delayed_threshold_s;
    for (const stats of product.lead_group_stats) delete stats.delayed_threshold_s;
    for (const init of product.recent_inits) {
      init.status = 'complete';
      delete init.latency_s;
      for (const group of init.lead_groups) {
        group.status = 'complete';
        delete group.latency_s;
      }
    }
    return payload;
  });
  await row.locator('[data-slot="details-button"]').click();
  const lanes = row.locator('.pipeline-lead-lanes');
  await expect(lanes.locator('circle')).toHaveCount(0);
  await expect(lanes.locator('svg')).toContainText('no completion time recorded');
  await expect(lanes.locator('[data-axis="y"]')).toHaveCount(0);
  await expect(lanes.locator('.pipeline-run-label')).toHaveCount(3);
});

test("a sparse chart places its threshold label beside its columns", async ({ page }) => {
  const row = await withRecentRun(page, 60 * 60 * 1000, (payload) => {
    payload.groups[0].products[0].recent_inits = payload.groups[0].products[0].recent_inits.slice(-1);
    return payload;
  });
  await row.locator('[data-slot="details-button"]').click();
  const result = await row.locator('.pipeline-lead-lanes').evaluate((node) => {
    const text = node.querySelector('[data-lane="run"] [data-threshold] text');
    const svg = node.querySelector('svg').getBoundingClientRect();
    return { anchor: text.getAttribute('text-anchor'), left: text.getBoundingClientRect().left, right: svg.right };
  });
  expect(result.anchor).toBe('start');
  expect(result.left).toBeGreaterThan(result.right);
});

test("two parked runs are named below the lanes by init", async ({ page }) => {
  const row = await openPipeline(page, (payload) => {
    const product = payload.groups[0].products[0];
    const failed = product.recent_inits.at(-2);
    failed.status = 'in_flight';
    delete failed.latency_s;
    return payload;
  });
  await row.locator('[data-slot="details-button"]').click();
  const lanes = row.locator('.pipeline-lead-lanes');
  await expect(lanes.locator('[data-lane="run"] circle[data-pinned]')).toHaveCount(2);
  await expect(lanes.locator('[data-lane="run"] text[data-pinned]')).toHaveCount(0);
  await expect(lanes.locator('li').filter({ hasText: 'above run lane:' })).toContainText(/\d+d so far.*\d+d so far/);
});

test("an explicit unobserved group has different evidence wording from an absent group", async ({ page }) => {
  await withRecentRun(page, 60 * 60 * 1000, (payload) => {
    const product = payload.groups[0].products.find((entry) => entry.id === 'fixture-mixed-lead-lanes');
    product.recent_inits[2].lead_groups.find((group) => group.name === 'f000').status = 'unobserved';
    return payload;
  });
  const row = page.locator('[data-product-id="fixture-mixed-lead-lanes"]');
  await row.locator('[data-slot="details-button"]').click();
  const lanes = row.locator('.pipeline-lead-lanes');
  await expect(lanes.locator('[data-lane="f000"] [data-slot-marker="unobserved"] title'))
    .toContainText('no probe visibility; not a publication failure');
  await expect(lanes.locator('[data-lane="f072"] [data-slot-marker="missing"] title'))
    .toContainText('no measurement for 3d');
});

test("a pending group is a hollow ring and keyboard activation shows its value", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await withRecentRun(page, 60 * 60 * 1000, (payload) => {
    const product = payload.groups[0].products.find((entry) => entry.id === 'fixture-mixed-lead-lanes');
    const pending = product.recent_inits.at(-1).lead_groups.find((group) => group.name === 'f072');
    pending.status = 'pending';
    delete pending.timing;
    return payload;
  });
  const row = page.locator('[data-product-id="fixture-mixed-lead-lanes"]');
  await row.locator('[data-slot="details-button"]').click();
  const slot = row.locator('.pipeline-lead-lanes [data-lane="f072"] [data-slot-init]').last();
  await expect(slot.locator('circle')).toHaveAttribute('data-status', 'pending');
  await expect(slot.locator('circle')).toHaveAttribute('data-elapsed', '');
  await slot.focus();
  await page.keyboard.press('Enter');
  await expect(row.locator('.pipeline-lane-selection')).toContainText('pending');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

for (const hours of [18, 48]) {
  test(`HRRR ${hours}h source budgets show grain deadlines and unjudged inits`, async ({ page }) => {
    await withRecentRun(page, 60 * 60 * 1000, (payload) => {
      payload.groups[0].products.push(sourceBudgetProduct(payload.groups[0].products[0], hours));
      return payload;
    });
    const row = page.locator(`[data-product-id="noaa-hrrr-forecast-${hours}-hour-virtual"]`);
    await row.locator('[data-slot="details-button"]').click();
    const chart = row.locator(".pipeline-lead-lanes");
    await expect(chart.locator('[data-threshold]')).toHaveCount(0);
    const lead = chart.locator('[data-lane="f018"]');
    const run = chart.locator('[data-lane="run"]');
    await expect(lead.locator('[data-deadline]')).toHaveCount(1);
    await expect(run.locator('[data-deadline]')).toHaveCount(2);
    await expect(lead.locator('circle[data-status="complete"]').first()).toHaveAttribute("data-timing", "delayed");
    await expect(run.locator('circle[data-status="complete"]').first()).toHaveAttribute("data-timing", "on_time");
    await expect(lead.locator('circle[data-status="complete"]').nth(1).locator('title')).toContainText("not judged");
    await expect(lead.locator('circle[data-status="pending"] title')).not.toContainText("deadline");
    await lead.locator('[data-slot-init]:has([data-deadline])').click();
    await expect(chart.locator('[role="status"]')).toContainText("deadline 1h after init");
    await expect(chart.locator('.sr-only')).toContainText("deadline 1h after init");
  });
}
