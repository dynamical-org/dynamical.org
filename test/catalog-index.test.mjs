import Eleventy from "@11ty/eleventy";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const nunjucks = require("nunjucks");
const { modelDirectoryFacts } = require("../lib/catalog-format.js");

async function renderIndex(models) {
  const source = readFileSync(new URL("../content/catalog.njk", import.meta.url), "utf8");
  const template = source.replace(/^---\n[\s\S]*?\n---\n/, "");
  const env = new nunjucks.Environment(
    new nunjucks.FileSystemLoader(new URL("../_includes/", import.meta.url).pathname),
    { autoescape: true },
  );
  const eleventy = new Eleventy();
  await eleventy.initializeConfig();
  env.addFilter("slugify", eleventy.config.nunjucksFilters.slugify);

  return env.renderString(template, {
    catalog: {
      models: models.map((model) => ({
        ...model,
        directoryFacts: modelDirectoryFacts(model.datasets),
      })),
    },
  });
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
