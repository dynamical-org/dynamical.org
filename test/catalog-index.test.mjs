import Eleventy from "@11ty/eleventy";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const nunjucks = require("nunjucks");
const { catalogDirectory } = require("../lib/catalog-directory.js");
const { modelDatasetGroups, modelFacts } = require("../lib/catalog-format.js");

async function renderIndex(models) {
  const source = readFileSync(new URL("../content/catalog.njk", import.meta.url), "utf8");
  const template = source.replace(/^---\n[\s\S]*?\n---\n/, "");
  const env = new nunjucks.Environment(
    new nunjucks.FileSystemLoader(new URL("../_includes/", import.meta.url).pathname),
    { autoescape: true },
  );
  const eleventy = new Eleventy();
  await eleventy.initializeConfig();
  const { slugify, rejectWhere, fileHash } = eleventy.config.nunjucksFilters;
  env.addFilter("slugify", slugify);
  env.addFilter("rejectWhere", rejectWhere);
  env.addFilter("fileHash", fileHash);

  for (const model of models) model.datasetGroups ??= modelDatasetGroups(model.datasets);
  return env.renderString(template, { catalog: { models, directory: catalogDirectory(models) } });
}

test("the catalog offers one link per model, preserving fragments and experimental access", async () => {
  const html = await renderIndex([
    {
      id: "example-model",
      name: "Example model",
      datasets: [
        { id: "example-live", status: "live" },
        { id: "example-available", status: "available" },
        { id: "example-archived", status: "deprecated" },
      ],
    },
    {
      id: "archived-model",
      name: "Archived model",
      datasets: [{ id: "archived-only", status: "deprecated" }],
    },
  ]);

  const links = [...html.matchAll(/href="(\/catalog\/[^"]+)"/g)].map(([, href]) => href);
  assert.deepEqual(links, ["/catalog/models/example-model/", "/catalog/asos-parquet"]);
  assert.match(html, /id="example-model"/);
  assert.match(html, /id="experimental"/);
  assert.doesNotMatch(html, /id="archived-model"/);
  assert.match(html, /href="https:\/\/stac\.dynamical\.org\/catalog\.json"/);
});

test("only models offering both forecasts and analyses list both on the directory", async () => {
  const forecast = { id: "example-forecast", status: "live", forecast_domain: "0-18 hours" };
  const analysis = { id: "example-analysis", status: "live", dimensions: [{ name: "time" }] };
  const models = [
    { id: "mixed-model", name: "Mixed model", datasets: [forecast, analysis] },
    { id: "forecast-model", name: "Forecast model", datasets: [forecast] },
  ];
  for (const model of models) {
    model.datasetGroups = modelDatasetGroups(model.datasets);
    model.facts = modelFacts(model.datasets);
  }
  const html = await renderIndex(models);
  const [, mixedRow] = html.match(/id="mixed-model">([\s\S]*?)<\/li>/);
  const [, forecastRow] = html.match(/id="forecast-model">([\s\S]*?)<\/li>/);
  assert.match(mixedRow, /1 forecast · 1 analysis/);
  assert.doesNotMatch(forecastRow, /1 forecast/);
});
