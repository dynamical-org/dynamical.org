import Eleventy from "@11ty/eleventy";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const nunjucks = require("nunjucks");

test("the catalog offers one link per model, preserving fragments and experimental access", async () => {
  const source = readFileSync(new URL("../content/catalog.njk", import.meta.url), "utf8");
  const template = source.replace(/^---\n[\s\S]*?\n---\n/, "");
  const env = new nunjucks.Environment(
    new nunjucks.FileSystemLoader(new URL("../_includes/", import.meta.url).pathname),
    { autoescape: true },
  );
  const eleventy = new Eleventy();
  await eleventy.initializeConfig();
  const { slugify, rejectWhere } = eleventy.config.nunjucksFilters;
  env.addFilter("slugify", slugify);
  env.addFilter("rejectWhere", rejectWhere);

  const html = env.renderString(template, {
    catalog: {
      models: [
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
      ],
    },
  });

  const links = [...html.matchAll(/href="(\/catalog\/[^"]+)"/g)].map(([, href]) => href);
  assert.deepEqual(links, ["/catalog/models/example-model/", "/catalog/asos-parquet"]);
  assert.match(html, /id="example-model"/);
  assert.match(html, /id="experimental"/);
  assert.doesNotMatch(html, /id="archived-model"/);
  assert.match(html, /href="https:\/\/stac\.dynamical\.org\/catalog\.json"/);
});
