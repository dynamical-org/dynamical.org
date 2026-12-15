export async function blockCatalogDoiBadge(page) {
  // The remote citation badge can hold up the load event on every dataset page.
  await page.route(/^https:\/\/zenodo\.org\/badge\/DOI\/.*\.svg$/, (route) => route.abort());
}
