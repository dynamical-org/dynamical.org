import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

// The third-party snippets in base.njk are inline, so they can't be imported. Pull each
// one out of the template and run it against a stub DOM to assert what it does per host.
//
// This exists because the previous Sentry gate read correctly but did the opposite of what
// it claimed: it returned early from `sentryOnLoad` without calling `Sentry.init()`, and the
// loader then ran `isInitialized() || Sentry.init()` and initialized itself with the
// dashboard's default config. Only an end-to-end "what actually happens on localhost" check
// catches that class of bug.

const BASE = readFileSync(new URL("../_includes/base.njk", import.meta.url), "utf8");
const KEY = "testkey123";

function inlineScript(marker) {
  const blocks = [...BASE.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const found = blocks.filter((b) => b.includes(marker));
  assert.equal(found.length, 1, `expected exactly one inline script containing "${marker}"`);
  return found[0]
    .replaceAll("{{ metadata.sentryPublicKey }}", KEY)
    .replaceAll("{{ metadata.posthogKey }}", KEY);
}

// Records every <script> the snippet injects, by either appendChild or insertBefore.
function run(source, hostname) {
  const injected = [];
  const scriptStub = () => ({ parentNode: { insertBefore: (el) => injected.push(el) } });
  const sandbox = {
    location: { hostname },
    console,
    document: {
      createElement: () => ({}),
      head: { appendChild: (el) => injected.push(el) },
      getElementsByTagName: () => [scriptStub()],
    },
  };
  sandbox.window = sandbox;
  vm.runInContext(source, vm.createContext(sandbox));
  return { sandbox, injected };
}

const OFF_PRODUCTION = ["localhost", "127.0.0.1", "dynamical-org.pages.dev", "dynamical.org.evil.com"];

test("sentry loader is not injected off production", () => {
  const source = inlineScript("sentryLoader");
  for (const hostname of OFF_PRODUCTION) {
    const { sandbox, injected } = run(source, hostname);
    assert.deepEqual(injected, [], `injected a script on ${hostname}`);
    assert.equal(sandbox.sentryOnLoad, undefined, `defined sentryOnLoad on ${hostname}`);
  }
});

test("sentry loader is injected on production and initializes itself", () => {
  const { sandbox, injected } = run(inlineScript("sentryLoader"), "dynamical.org");

  assert.equal(injected.length, 1);
  assert.equal(injected[0].src, `https://js.sentry-cdn.com/${KEY}.min.js`);
  assert.equal(injected[0].crossOrigin, "anonymous");

  // The gate is only safe because sentryOnLoad calls init. If it ever stops doing so, the
  // loader falls through to its own `Sentry.init()` with the dashboard defaults (tracing
  // and session replay included) instead of the config declared here.
  assert.equal(typeof sandbox.sentryOnLoad, "function");
  const initCalls = [];
  sandbox.Sentry = { init: (opts) => initCalls.push(opts) };
  sandbox.sentryOnLoad();
  assert.equal(initCalls.length, 1);
  assert.equal(initCalls[0].environment, "production");
});

test("sentry init keeps tracing and session replay off", () => {
  // Errors only. The loader merges these over its dashboard-supplied defaults and adds the
  // BrowserTracing and Replay integrations whenever the matching rate is truthy, so the
  // zeros have to be explicit — omitting them re-enables whatever the dashboard says, which
  // for this DSN previously meant 100% trace sampling and 10% session replay.
  const { sandbox } = run(inlineScript("sentryLoader"), "dynamical.org");
  const initCalls = [];
  sandbox.Sentry = { init: (opts) => initCalls.push(opts) };
  sandbox.sentryOnLoad();

  for (const option of ["tracesSampleRate", "replaysSessionSampleRate", "replaysOnErrorSampleRate"]) {
    assert.equal(initCalls[0][option], 0, `${option} must be an explicit 0`);
  }
});

test("sentry ignores the masked cross-origin error and keeps actionable errors", () => {
  const { sandbox } = run(inlineScript("sentryLoader"), "dynamical.org");
  const initCalls = [];
  sandbox.Sentry = { init: (opts) => initCalls.push(opts) };
  sandbox.sentryOnLoad();

  const patterns = initCalls[0].ignoreErrors ?? [];
  const isIgnored = (message) => patterns.some((pattern) =>
    typeof pattern === "string" ? message.includes(pattern) : pattern.test(message),
  );
  const wrapped = "Event `ErrorEvent` captured as exception with message `Script error.`";
  assert.ok(isIgnored(wrapped), "the wrapped cross-origin error should be ignored");
  for (const message of [
    "SyntaxError: Failed to execute 'matches' on 'Element': ':popover-open' is not a valid selector.",
    "Error: Script error. in loader",
    `${wrapped} in loader`,
    `Loader failed after ${wrapped}`,
  ]) {
    assert.ok(!isIgnored(message), `should keep ${message}`);
  }
});

test("posthog is not loaded off production", () => {
  const source = inlineScript("posthog.init");
  for (const hostname of OFF_PRODUCTION) {
    const { sandbox, injected } = run(source, hostname);
    assert.deepEqual(injected, [], `injected a script on ${hostname}`);
    assert.equal(sandbox.posthog, undefined, `defined posthog on ${hostname}`);
  }
});

test("posthog is loaded on production", () => {
  const { sandbox, injected } = run(inlineScript("posthog.init"), "dynamical.org");

  assert.equal(injected.length, 1);
  assert.match(injected[0].src, /posthog\.com\/static\/array\.js$/);

  // The stub snippet queues calls until array.js swaps in the real client; init must be
  // queued with the project key so the queued pageview is attributed correctly.
  const init = sandbox.posthog._i.at(-1);
  assert.equal(init[0], KEY);
  assert.equal(init[1].api_host, "https://us.i.posthog.com");
  assert.equal(init[1].person_profiles, "identified_only");
  // Only pageviews and track() events are sent; the high-volume automatic ones stay off.
  assert.equal(init[1].autocapture, false);
  assert.equal(init[1].capture_pageleave, false);
  assert.equal(init[1].capture_performance.web_vitals, false);
  assert.equal(init[1].enable_heatmaps, false);
});
