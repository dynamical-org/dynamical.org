import Eleventy from "@11ty/eleventy";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const nunjucks = require("nunjucks");

test("the catalog index hides deprecated forecasts and links to live forecasts", async () => {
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
      models: [{
        id: "example-model",
        name: "Example model",
        datasets: [
          { id: "example-live", title: "Example live forecast", status: "live" },
          { id: "example-archived", title: "Example archived forecast", status: "deprecated" },
        ],
      }],
    },
  });

  assert.ok(html.includes('href="/catalog/example-live"'), "the live forecast is linked");
  assert.ok(!html.includes("Example archived forecast"), "the deprecated forecast is absent even as plain text");
});
