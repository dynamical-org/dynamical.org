# dynamical.org

This repo generates a static site that's served by GitHub pages at https://dynamical.org.

## Setup

```
npm install
```

## Editing the Catalog

1. Edit [_data/catalog.js](_data/catalog.js)
1. Run `npm run build` to render HTML and/or `npm start` to run a local development server to preview changes live.

## Previewing Source Delays

Run `npm run start:pipeline` and open [Uptime](http://localhost:8081/status/). Follow the source health link to Pipeline to see how many runs each model is waiting for, its last known source initialization in UTC, and the affected archives. Restart the preview after ten minutes to refresh the sample snapshot.

## Deploying Changes

1. `npm run build`
1. Commit & push the changes
1. Commits on main are automatically deployed to GitHub pages
