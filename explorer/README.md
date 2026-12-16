# Catalog explorer

A map of one variable, read in the browser straight from a dataset's published
Icechunk store: no tile server, proxy or pre-rendered images. The site mounts it on
catalog pages; this package builds it.

```sh
npm --prefix explorer ci            # exact versions from explorer/package-lock.json
npm --prefix explorer run build     # → explorer/dist/explorer.js + lazy chunks
```

## On the site

Everything the site needs is in `site/`, an Eleventy plugin (`site/plugin.cjs`). The
site touches it in two places:

- `.eleventy.js` adds the plugin;
- `content/catalog-pages.njk` calls `{% explorer entry %}` where the Explore section goes.

The plugin
- builds this package when Eleventy starts its first build (`site/build.cjs`): once per
  Eleventy process, so after editing `explorer/`, restart `npm start`. It reruns `npm ci` when
  `package.json` or `package-lock.json` changes. The bundle in `dist/` is build output
  and is not committed;
- copies `dist/` to `/explorer/`;
- renders the Explore section for every catalog entry with an HTTPS `icechunk-https`
  asset, except explicit opt-outs in `site/datasets.cjs`: an empty map of the initial
  view (`site/preview.cjs`, SVG
  built from the same borders the map draws) under a "Load interactive map" button,
  the section's styles (`site/section.css`) and the click handler that imports
  `/explorer/explorer.js` (`site/loader.js`). No explorer JS or weather data loads
  before the click;
- leaves the section out when STAC lists every variable's dims and none has a
  (latitude, longitude) or (y, x) pair or a trailing `cell` dim
  (`noMapGrid` in `site/mount-options.cjs`).

`site/datasets.cjs` exports an `optOuts` list of `{ id, reason }` objects.
Add an opt-out only when a dataset cannot work, with a one-line reason;
an opt-out without a reason fails the build. Its `datasets` list contains optional
overrides, not the set of enabled datasets. A new catalog entry needs no row.
Any of `initialView`, `defaultVariable`, `virtual` and `proj4` may be omitted.
The existing rows retain their initial views and default variables, including
the chunk-based zoom described below.

Without overrides, `site/mount-options.cjs` derives:

- The initial frame from `spatial_bbox`, then `extent.spatial.bbox[0]`, then the
  spatial domain (CONUS, Europe, Canada or 60N–60S); otherwise a world frame.
  Bbox latitudes are clamped to Web Mercator's limits; longitude bounds are
  normalized, retaining domains that cross the antimeridian. Global virtual
  stores (at least 359° wide) use the world frame; otherwise a bbox containing
  CONUS opens on CONUS, and regional bboxes open on their own bounds. This keeps
  land-only global products such as CHIRPS from opening at (0, 0) in the ocean.
  Materialized stores then shrink to at most 6 × 4 spatial chunks of the default variable at desktop
  size when STAC supplies chunk metadata. Virtual stores keep the full frame.
- The first variable from drawable spatial variables, preferring `temperature_2m`,
  then `precipitation_surface`, then the first spatial variable (including nested
  group paths). Variables with no map dimensions are skipped for this default;
  the browser still checks codecs and grid metadata and disables unsupported
  choices. If no spatial candidate exists, the browser selects its first usable
  variable or reports that none can be drawn.
- `virtual: true` for an id ending in `-virtual`; an explicit boolean overrides it.
- No projection override: the browser uses the store's CF grid mapping.

RRFS/REFS therefore open on CONUS and use CF Lambert conformal mapping like HRRR.
CHIRPS uses its 60N–60S latitude/longitude domain
and opens on CONUS, shrinking to the chunk budget, with precipitation selected.
REFS 3-hourly has neither preferred variable, so its optional override selects
`total_precipitation_3_hour_surface`. Neither family needs enable-list entries.

Elsewhere, the repo's `npm test` and `playwright.config.mjs` run `explorer/test/`, the
browser-test workflow's path filter includes `explorer/**` and the two files above, and
AGENTS.md's command list names `explorer/test/`.

Vite 8 needs Node `^20.19.0 || >=22.12.0`. The Cloudflare Pages preview builds meet
that without a repo Node pin (checked 2026-09-28); the production build settings were
not inspected.

To remove the explorer: delete `explorer/`, the two lines above, and those test, CI and
AGENTS.md entries.

## API

```js
const { mount } = await import("/explorer/explorer.js");
const handle = mount(element, {
  id: "noaa-gfs-forecast",                     // STAC collection id (keys the colour ranges)
  href: "https://…/v0.2.7.icechunk",           // icechunk-https asset
  variables: [{ path, name, long_name, units, dims }],
  defaultVariable: "temperature_2m",           // name or path
  initialView: { bounds: [w, s, e, n] },       // or { longitude, latitude, zoom }
  proj4: null,                                 // override the CF grid mapping
  maxTextureLayers: 128,                       // cap on slider steps per texture (tests set it low)
  maxTextureBytes: 2e9,                        // estimated GPU memory above which the status warns
  maxRequests: 4,                              // concurrent tile requests per layer (tests set it low)
  maxCacheBytes: 256e6,                        // chunk-read bytes kept (Icechunk default; a plain .zarr URL keeps none unless set)
  playDwellMs: 500,                            // how long Play shows each drawn step (tests set it high)
});
handle.project([lon, lat]);                    // → [x, y] CSS px on the map canvas
handle.destroy();
```

Nothing is fetched before `mount()`. It sets `element.dataset.state` to one of:
- `loading`;
- `ready`: the active layer's viewport has loaded, and a frame is drawn for the current
  labels;
- `empty`: loaded, but the chosen selection has no values in view (see Missing data);
- `stopped`: Stop loading was pressed;
- `error`: a read failed. Retry shows for `error` and `stopped`.

It writes a readable message into the `role="status"` line. Beside it, outside that live
region, is the data received so far ("· 12.4 MB received"), then Stop loading and Retry.

It takes its type and form controls from the page (main.css), and its colours only from
the site's CSS custom properties; the colormap is the only hard-coded colour.
`src/explorer.css` only lays the widget out. Play, Stop loading and Retry are buttons
styled as links, like the copy link on agent prompts.

The map keeps 16:9 and at least the preview's height: the catalog box's 320 px floor, less
its two 1 px borders. So on a phone the map takes the preview's place at the same size, and
the control strip sits below it. On a phone the
strip wraps to several lines, so the page's box has to let the widget grow: the Explore
section's `.explore-map` has `.explore-map.explorer { aspect-ratio: auto; min-height: 0; }`
(`site/section.css`).
In a box of fixed height the map shrinks to fit, down to that floor.

## How it works

- **Store** (`src/store.js`, the one place stores are opened). The repo is opened
  on `main` once. That pins the session to one snapshot, and every read after
  that (metadata, coordinates, shard indexes, chunks) goes through it. The
  mutable `repo` object is fetched with `cache: "no-cache"`, so a reload never
  opens a snapshot that a stale cached copy points at. Content-addressed objects
  (`snapshots/`, `manifests/`, `chunks/`, `transactions/`) use the normal HTTP
  cache. A plain zarr v3 URL, i.e. one ending in `.zarr`, opens with zarrita's
  `FetchStore` instead; the test harness uses this for synthetic
  grids. Virtual chunks (the `*-virtual` stores' GRIB messages on NOAA's and
  ECMWF's buckets) are read through a retrying fetch client
  (`src/grib/retry-fetch.js`): `ecmwf-forecasts` intermittently answers with a
  503 that has no CORS headers. The status line says "Upstream request failed
  (host), retrying (attempt n)…". A CORS-hidden failure can't be diagnosed, so it
  doesn't guess why. icechunk-js uses that client only for virtual chunks; reads from the
  dynamical buckets are unchanged.
  - Failed metadata, coordinate and grid reads are not cached (`src/lib/cache.js`),
    so Retry reads them again.
- **Codecs** (`src/codecs.js`). This is the single registration point. zarrita's
  defaults cover the materialized stores (sharding, blosc/zstd, crc32c,
  scale_offset).
  - The virtual stores add `gribberish`: gribberish (Rust) compiled to wasm, in
    `src/grib/`. It is built from `explorer/gribwasm/`; see its README.
  - Its factory imports the codec and its wasm (~150 KB gzip, one lazy chunk)
    only when an array that declares it is first read, so a materialized page
    never fetches it.
  - A variable whose codecs have no browser decoder stays in the select,
    disabled, with the reason.
- **Grid** (`src/lib/grid.js`, pure). GeoZarr attributes are built from the
  store's 1-D coordinate arrays:
  - The spacing must be uniform (relative tolerance 1e-3 of a step), otherwise it
    throws an error naming the coordinate.
  - Coordinates are cell centres, so `spatial:registration` is `"node"`.
  - Descending and ascending latitude are just the sign of the y step.
  - A 0..360 longitude grid keeps its origin and is drawn twice: once as-is and
    once shifted by −360, so its eastern half appears west of Greenwich.
  - Latitude/longitude grids are declared EPSG:4326. Our CF CRS is often a WMO
    sphere (r = 6,371,229 m); those degrees are drawn as WGS84 degrees on
    purpose, because a sphere→ellipsoid datum shift would move the field off its
    own coordinates.
  - Projected grids get a proj4 string, either `options.proj4` or one built from
    the CF grid mapping (`lambert_conformal_conic`, `rotated_latitude_longitude`
    via `ob_tran`), with x/y in the grid's own units. No datum shift here either.
  - `src/crs.js` resolves both locally. There is no epsg.io fetch.
- **Dims** (`src/lib/dims.js`, pure):
  - `init_time` opens on the newest run whose chunk at the domain centre
    exists. At most 4 candidates are checked, and each check reads only that
    shard's index (~2 KB suffix range). The index layout is validated against the
    array's codec metadata, and an unexpected layout is a clear error. "Present"
    means that chunk exists, not that the run is complete.
  - Virtual stores have no shard index. Instead, `init_time` is the newest run
    whose **final** lead's chunk exists, so the whole slider has data. Each check
    is a 1-byte read of that chunk's GRIB message; an unwritten chunk has no
    reference, and the read comes back empty. At most 8 runs are checked, newest
    first. Their analyses probe `time` the same way.
    - A probe read that fails (e.g. an upstream outage) is reported as "the
      upstream probe failed", not as "no run with data".
  - `lead_time`, or `time` for analyses, drives the slider. Analyses start at the
    newest time whose chunk the same probe finds, and show a no-data state if
    none is found.
  - When that chunk exists but its newest texture window is empty, the rest of
    the chunk is searched, then up to 3 earlier chunks. If all are empty, the
    explorer reports no data rather than a blank "Ready".
  - A forecast whose opening block is empty searches the following blocks, at most
    6 reads: e.g. an accumulation at +0 h, where a virtual store's block is that
    one step. Labels, reference read and colour range move to the step found
    together. If none has data, the explorer says so.
  - **Init time** (forecasts): a select listing the newest 20 values of the variable's
    decoded `init_time` coordinate, newest first, plus the default run if it is older
    than those. Options are not marked as available; nothing is probed until one is
    chosen.
    - A chosen init keeps the variable, member, levels and lead index. It never falls
      back to another run, and never moves to another lead to find data. (Opening a
      variable still may: see the opening-step searches above.)
    - The init is part of the selection, so it is in the layer ids and the tile
      facade's keys. It is kept across a variable switch when the new variable has that
      init time.
    - A read that fails is an error that names the choice. Retry applies that exact
      selection. A run with no values at the chosen lead is the `empty` state (Missing
      data), not an error.
  - `ensemble_member` gets a select like every other dim. It opens on the member whose
    coordinate value is 0, or the first if none is. Its options are labelled from
    coordinate values ("member 5"). Other dims are labelled with their coordinate values
    and units (e.g. "500 hPa").
- **Texture blocks.** The ECMWF-example technique: one data layer per
  (variable, run, pinned indices, block). Every step of the block goes into one
  `r32float` 2D-array texture, and the shader picks the step, so scrubbing inside
  a block costs no requests.
  - A block is at most `min(maxTextureLayers ?? 128, MAX_ARRAY_TEXTURE_LAYERS)`
    steps and never crosses an inner chunk.
  - Analyses with 648–2,160-step chunks therefore upload a window, and
    re-upload when the slider leaves it.
  - Leaving a block replaces the layer, so an old field is never drawn under new
    labels.
  - **Native cells** (ICON-EU) draw the triangles from the variable's UGRID mesh.
    - The node positions and connectivity are read once per snapshot. A half-degree
      index lists the chunks with faces in each bin. The bins keep the index small
      and avoid fetching the long, interleaved chunks whose overall bounding boxes
      overlap the view even when their faces do not.
    - One visible native inner chunk is one tile. The reader pads that chunk's
      cells into a square texture plane per lead, preserving the face order.
      The triangle shader samples the selected lead and discards missing values.
      The colour range comes from the chunk nearest the opening view's centre.
    - Position buffers are built when first visible and reused across variable
      and run changes. Panning off a chunk unloads its texture. A later pan can
      use the store's byte cache. Meshes with faces crossing the antimeridian
      are unsupported.
    - ICON-EU opens on central Germany, about three chunks in the desktop frame.
      Each chunk uses about 0.58 MB for vertices and 8.94 MB for all 93 leads.
      The full domain can load all 32 chunks, about 64 MB compressed for
      temperature data and 304 MB of GPU buffers and textures.
  - **Whole-grid chunks** (the virtual stores: one GRIB message per chunk,
    e.g. 721×1440) go through the tile facade (`src/grib/tile-facade.js`).
    - ZarrLayer is given a view of the array with small tiles: 121 cells, and on
      lat/lon grids at most ~30° of latitude, so 61 on 0.5° grids.
    - deck.gl-raster's mesh refinement stops at 10,000 iterations, and a
      globe-sized tile then renders 1–3 cells off at mid-latitudes.
    - Each real chunk is read and decoded once and cut into tiles.
    - Reads in flight (deduplicated) are kept apart from decoded grids (a 4-entry
      LRU). Keys are the snapshot, the variable path and every non-spatial index.
    - Each read has its own abort controller and counts the tiles waiting for it.
      A tile that aborts stops waiting at once; the read is aborted only when no
      tile waits any more, and a queued read that nobody needs never starts.
    - `clear()` (a variable, init, member or level change, or destroy) aborts running reads,
      drops queued ones and discards late results.
    - Each clear starts a new generation with its own concurrency limiter, so reads
      it abandoned can't hold up the next generation.
    - Within a generation, a running read gives its slot back exactly once, on its
      settle or its abort, whichever is first. So a read that never settles can't
      keep a slot.
    - Slots refill after the current task, so a burst of tile aborts removes the
      queued reads it leaves unwanted before they can start.
    - A result or failure is only ever recorded for the entry still registered
      under its key.
    - The view also moves a level dim that follows the grid, e.g. `(…, latitude,
      longitude, pressure_level)`, in front of it, because deck.gl-zarr needs the
      spatial dims last.
    - A block is one step here, so each slider move reads one message
      (0.14–1.2 MB).
    - A new variable, init, member or level, and destroy, empty the LRU.
- **Resources:**
  - 4 concurrent tile requests per layer, or `maxRequests` (each decodes a whole inner chunk on the
    main thread) and 64 cached tiles.
  - Textures are destroyed on tile unload *and* when a layer is retired. deck's
    `Tileset2D.finalize` aborts requests but never calls `onTileUnload`, so the
    explorer tracks textures per layer itself.
  - A tile that resolves after its layer was replaced creates no texture.
  - Changing variable, init, member or level:
    - One selection (variable, init, member and other dims, step) drives the layer ids,
      the facade keys, the labels, the reference read and Retry.
    - On a variable switch, the old variable's selects and slider are removed or
      disabled at once. Init, level and step events count only for the selection being
      loaded (`requested`), which is tracked apart from what is drawn. The status
      doesn't say `ready` or `empty` until the change lands.
    - If a change fails, what was drawn stays. The dropdown, controls, labels and legend
      return to it, and the error says so. Retry retries the failed choice.
    - The dropdown always shows the selection being applied.
    - A slider move while an init, member or level change of the same variable loads
      becomes part of that change, which starts again. So its reference read, the step
      it commits and a Retry after it fails all follow the last move.
  - **Stop loading** shows only while loading, as a link beside the status.
    - It aborts every read in flight (the tiles' reads join their own signal with the
      explorer's abort controller) and clears the tile facade's queued reads.
    - Until a resume, the explorer is stopped. A tile that deck had queued for a request
      slot, or that a pan asks for, is refused before it reads, and a reply that lands
      late isn't uploaded.
    - A change being applied is dropped, and the controls go back to what is drawn.
      What had loaded stays on the map.
    - Startup checks for Stop after each step (device, store, variable metadata), so a
      Stop during startup holds.
    - Retry resumes, as does any new choice (variable, init, member, level or step).
      Resuming makes a fresh controller and fresh layers, so refused tiles load. Retry
      runs startup again if it hadn't finished, applies a stopped change, or reloads the
      layers.
  - The retry client's backoff wait ends as soon as its request is aborted.
  - A GPU-memory estimate, advisory only:
    - Tiles in view × block steps × tile cells × 4 B is estimated from the view's
      corners.
    - Above `maxTextureBytes` (2 GB, an application heuristic), a warning line
      appears beside the status (`[data-warning="gpu"]`) and the view keeps
      loading. It never sets the error state and never withholds layers.
    - IMERG at the global view is estimated at about 2.5 GB, so it warns; GFS at
      the global view is about 0.44 GB, so it doesn't.
    - The estimate doesn't bound network or decode.
  - The actual device limits are enforced: blocks never exceed
    `MAX_ARRAY_TEXTURE_LAYERS`, and a tile wider than `MAX_TEXTURE_SIZE` is a
    named error.
- **Missing data.** Each tile's content records which steps of its block hold any finite
  value.
  - `onViewportLoad` reports the tiles the viewport selected. It is called each time
    that set changes and has loaded, including pans served from the cache.
  - When none of those tiles has a value at the chosen step, the state is `empty`.
    It is judged again when the view changes or the step moves. The message names the selection, and says where values in view
    end if they stop earlier in the block.
  - This is the case of a run that is still being written. Found on staging with GEFS
    35-day: the default run had its lead-0 chunk, but values only through +384 h. Its
    later lead chunks exist and are all NaN, so every later step was drawn blank under
    "Ready".
  - The unit is the whole tile: a tile at the edge of the view whose values lie only in
    its off-screen part counts as having data.
- **Play** (hidden with fewer than 2 steps) steps the slider forward, one drawn frame at a
  time. It is one loop: it asks for the next step, and shows "Buffering…" while that step
  loads. Once the step has drawn (the `ready` or `empty` judgement for that selection), it
  keeps it on screen for 500 ms, then asks for the next.
  - A slow step holds the loop. There is no catching up afterwards, and no step is asked
    for before the one before it has drawn.
  - An empty step is a drawn frame: its No data message shows for the dwell, and play
    continues.
  - A pan that starts loading during the dwell cancels it. Once the panned view has drawn,
    it gets a full dwell of its own. The timer also checks again when it fires.
  - It stops at the last step. From the last step (where an analysis opens), Play starts
    again at the first step and plays through once.
  - Any manual change (slider, variable, init, member, level), Stop, an error, a hidden
    tab and destroy pause it. Play is disabled while an error is shown (an error view never
    settles, so it couldn't advance): Retry is the way out, and doesn't restart play. A pause invalidates the pending
    timer, so a frame that draws after it doesn't advance anything.
  - Nothing is prefetched: each step is read when Play asks for it, through the same
    paths as a slider move.
  - Each step gets the same wall-clock time, so irregular lead spacing plays unevenly in
    forecast hours.
- **Data received.** The total of response bodies read this mount, in decimal MB, counted
  as they stream in (so a large snapshot counts up while it downloads). The readout
  updates at most every 250 ms, and it keeps its value through variable changes, Stop,
  Retry and errors.
  - It is counted on every path the store reads through (`src/lib/meter.js`, wired in
    `src/store.js`):
    - the store's own objects (repo, snapshot, manifests, native chunks), through an
      `HttpStorage` whose fetch is metered;
    - upstream virtual chunks, through the retrying fetch client, where a retried read
      counts again;
    - a plain `.zarr` URL, through `FetchStore`'s fetch option.
  - A read served from the tile facade's cache, or a step within a drawn block, reads
    nothing and adds nothing.
  - It is the body as fetch delivers it: after content decoding, and possibly from the
    browser's HTTP cache. It excludes headers, the explorer's JS and WASM, the colormap
    and the borders. So it is data received, not exact network transfer.
- **Colour.** One colormap for every variable: cubehelix (Green 2011, matplotlib's
  defaults), dark to light. NaN and missing sentinels (`_FillValue`,
  `missing_value`, or a finite zarr `fill_value`) are transparent.
  - Units that are recognisably Celsius use a fixed −40..50.
  - Shortwave and solar fluxes in W m⁻² (not UV-B) use a fixed 0..1000: they run from
    0 at night to ~1000 by day, so any one step's sample misdraws the others.
  - Precipitation rates use a fixed square-root scale from 0 to 10 mm/h (0..0.00278 kg m⁻² s⁻¹).
    The legend shows rates in mm/h.
    Accumulated precipitation stays sampled.
  - Everything else uses the 2nd–98th percentile of one fixed reference read: the
    block and chunk at the initial view's centre, sampled at a stride (≤100k
    values). For whole-grid chunks (the virtual stores) that is the whole grid at the
    opening step, already decoded for the centre tile, not the one ~121-cell tile.
    The range is frozen per dataset + variable + pinned indices, so it holds
    through Play.
  - When the percentiles coincide but the values don't (a few rainy cells among zeros),
    the sample's full range is used instead.
  - A sample that is empty or all one value (e.g. no rain at the initial view) is
    **not** frozen. The first loaded tile block whose values vary, after a pan,
    zoom or step, sets the range and freezes it.
  - That reference read is handed to the tile that needs the same chunk, so it
    isn't fetched twice.
  - The legend is the low value, the colour bar and the high value with units, printed
    with enough digits that the two differ. A constant sample shows its one value
    ("0 kg m⁻² s⁻¹"), and a sample with no values says "No data"; either updates when a
    varying tile arrives.
  - It shares the slider's row, at its end: the slider gives up room, down to 12rem. Past
    that (phones) it takes its own line under the slider, from the left, with the bar
    shrinking before the numbers wrap. The times row ("Init … · Lead … · Valid …") is
    below, so a longer lead label can't move it. A variable with no time dim hides the
    slider and keeps the legend.
  - Units are shown as written, without conversion: exponents as superscripts
    (`kg m-2 s-1` → kg m⁻² s⁻¹), `percent` as %, Celsius as °C, and nothing for the
    dimensionless `1`.
- **Basemap.** world-atlas `countries-50m` borders from jsdelivr, fetched lazily,
  drawn in the page's text colour with `wrapLongitude`.

## Upstream workarounds

- **EPSG:3857 `+over`** (`defineWebMercatorOver` in `src/crs.js`). With node
  registration, a global grid's west edge is at −180.125°, and stock 3857 wraps
  it to +179.875°. The result was a globe-wide smeared tile column and a mesh
  refinement that never converges. `+over` keeps longitudes unwrapped. It is
  applied once to the proj4 instance deck.gl-zarr shares (one deduped copy, per
  the lockfile).
- **`minZoom` 0.** deck.gl-raster 0.8.1 selects no tiles below zoom 0, and
  `minZoom ≤ −1` hangs `Tileset2D` in an infinite parent walk. So the camera
  stops at 0, and a narrow phone can't show the whole globe.
- **Local EPSG resolver.** `ZarrLayer`'s default fetches `epsg.io`. Projected
  grids use a placeholder `EPSG:0` that the resolver maps to the grid's own proj4
  definition, because geozarr only accepts `AUTHORITY:NUMBER` codes.
- **Texture disposal on layer removal.** See Resources above.
- **`process.env.NODE_ENV`.** It is defined at build time because Vite library
  mode leaves it in dependencies.

## Tests

`npm test` at the repo root runs `explorer/test/*.test.mjs` offline. They import
`src/lib/*.js` and `site/*.cjs` directly, so they need no build and no
`explorer/node_modules`. They cover:
- the grid transforms: descending and ascending latitude, 0..360, non-uniform
  coordinates;
- proj4 strings from CF;
- dims classification and block math;
- CF time labels;
- Float32 conversion, fill values and the colour range;
- the shard-index probe on a byte fixture;
- missing-step detection (`stepFlags`, `viewData`), the init list, the member default,
  and control changes against the requested selection (`pending.js`);
- the empty-tail analysis search and the virtual latest-chunk walk-back;
- layouts with a trailing level dim or UGRID cell dim;
- the failure-evicting promise cache;
- the GRIB codec against gribberish's Python codec, on fixtures for DRS 5.0,
  5.0 + bitmap, 5.3, 5.3 + bitmap and 5.42, plus REFS zero-group constant
  fields and RRFS implicit group descriptors with a bitmap;
- the retrying fetch client;
- the data-received meter, alone and through the retrying client;
- the legend text: units, close bounds, constant, sparse and empty samples;
- the tile facade;
- native face coverage, connectivity, and padded reads;
- the byte cache: ranges, eviction, failed and missing reads, copies;
- the site plugin: automatic HTTPS Icechunk eligibility, reasoned opt-outs, optional
  overrides, preserved existing defaults, derived views and variables, the
  chunk-derived first view, leaving out unsupported grids, the Explore section's
  markup and escaping, the preview's projection and clipping, and when the build hook
  installs and builds.

`npm run test:e2e` at the repo root also runs `explorer/test/e2e/` (the `explorer`
Playwright project): offline specs against the small raster and native-cell
Icechunk stores in `explorer/test/fixtures/`, plus a live
GFS and GFS-virtual smoke test.
