import Eleventy from "@11ty/eleventy";
import { Settings } from "luxon";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const nunjucks = require("nunjucks");

test("lab note labels use the UTC publication month and honor an explicit year", async (t) => {
  const defaultZone = Settings.defaultZone;
  t.after(() => { Settings.defaultZone = defaultZone; });
  Settings.defaultZone = "America/Chicago";

  const eleventy = new Eleventy();
  await eleventy.initializeConfig();
  const env = new nunjucks.Environment(
    new nunjucks.FileSystemLoader(new URL("../_includes/", import.meta.url).pathname),
    { autoescape: true },
  );
  env.addFilter("readableDate", eleventy.config.nunjucksFilters.readableDate);

  const date = new Date("2026-07-31T20:30:00-05:00");
  const render = (year) => env.renderString(
    '{% from "work-item.njk" import workItem %}{{ workItem(item) }}',
    { item: { date, data: { type: "Lab note", title: "Example", year } } },
  ).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

  assert.match(render(), /\b2026-08 · Lab note\b/);
  assert.match(render(2024), /\b2024 · Lab note\b/);
});
