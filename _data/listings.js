// Where each catalog dataset is also listed, keyed by catalog id. Catalog pages
// link only the platforms named here, so leave a platform out until its listing
// is live — never fill in a URL by pattern.
//
// Full sweep 2026-09-28: every URL loads and names its dataset (evidence and the
// known gaps are in dynamical-org/dynamical.org#253). Move this date only after
// rechecking every entry. Sources, when adding or rechecking:
// - earthmover: the dynamical.org cards on https://app.earthmover.io/marketplace
//   (no public listing API found). A missing id renders "Listing Not Found".
// - source_coop: https://source.coop/api/v1/products/dynamical — match a product to
//   the catalog id by its mirror prefix, not its product id. Most catalog ids
//   over 40 characters drop their first "forecast-" in the product id.
// - aws: the model's awslabs/open-data-registry datasets/dynamical-<model>.yaml,
//   which must list https://dynamical.org/catalog/<id>/. The registry page is per model.
module.exports = {
  "noaa-gfs-analysis": {
    earthmover: "https://app.earthmover.io/marketplace/698e959a27b60023f8d1d478",
    source_coop: "https://source.coop/dynamical/noaa-gfs-analysis",
    aws: "https://registry.opendata.aws/dynamical-noaa-gfs/",
  },
  "noaa-gfs-forecast": {
    earthmover: "https://app.earthmover.io/marketplace/697056d6fe533c1523faf4ca",
    source_coop: "https://source.coop/dynamical/noaa-gfs-forecast",
    aws: "https://registry.opendata.aws/dynamical-noaa-gfs/",
  },
  "noaa-gfs-analysis-virtual": {
    earthmover: "https://app.earthmover.io/marketplace/6ac6a11151d708605e5a28c3",
    source_coop: "https://source.coop/dynamical/noaa-gfs-analysis-virtual",
    aws: "https://registry.opendata.aws/dynamical-noaa-gfs/",
  },
  "noaa-gfs-forecast-virtual": {
    earthmover: "https://app.earthmover.io/marketplace/6ac6a14e01721a49772844fa",
    source_coop: "https://source.coop/dynamical/noaa-gfs-forecast-virtual",
    aws: "https://registry.opendata.aws/dynamical-noaa-gfs/",
  },
  "noaa-gefs-forecast-35-day": {
    earthmover: "https://app.earthmover.io/marketplace/697055dd0ddd53afe1329ca7",
    source_coop: "https://source.coop/dynamical/noaa-gefs-forecast-35-day",
    aws: "https://registry.opendata.aws/dynamical-noaa-gefs/",
  },
  "noaa-gefs-analysis": {
    earthmover: "https://app.earthmover.io/marketplace/6970566255e09e23d5bcbbc0",
    source_coop: "https://source.coop/dynamical/noaa-gefs-analysis",
    aws: "https://registry.opendata.aws/dynamical-noaa-gefs/",
  },
  "noaa-gefs-analysis-0-25-degree-virtual": {
    earthmover: "https://app.earthmover.io/marketplace/6ac6a182bd810c4c0dbec05a",
    source_coop: "https://source.coop/dynamical/noaa-gefs-analysis-0-25-degree-virtual",
    aws: "https://registry.opendata.aws/dynamical-noaa-gefs/",
  },
  "noaa-gefs-forecast-10-day-0-25-degree-virtual": {
    earthmover: "https://app.earthmover.io/marketplace/6ac6a1ae494b854e9e3bad25",
    source_coop: "https://source.coop/dynamical/noaa-gefs-10-day-0-25-degree-virtual",
    aws: "https://registry.opendata.aws/dynamical-noaa-gefs/",
  },
  "noaa-gefs-forecast-16-day-0-5-degree-virtual": {
    earthmover: "https://app.earthmover.io/marketplace/6ac6a1d8709a9697d934bd6b",
    source_coop: "https://source.coop/dynamical/noaa-gefs-16-day-0-5-degree-virtual",
    aws: "https://registry.opendata.aws/dynamical-noaa-gefs/",
  },
  "noaa-gefs-forecast-35-day-0-5-degree-virtual": {
    earthmover: "https://app.earthmover.io/marketplace/6ac6a20540cffca72070e1bc",
    source_coop: "https://source.coop/dynamical/noaa-gefs-35-day-0-5-degree-virtual",
    aws: "https://registry.opendata.aws/dynamical-noaa-gefs/",
  },
  "noaa-hrrr-forecast-18-hour-virtual": {
    earthmover: "https://app.earthmover.io/marketplace/6a735ce39e5d7646dc8c52cd",
    source_coop: "https://source.coop/dynamical/noaa-hrrr-forecast-18-hour-virtual",
    aws: "https://registry.opendata.aws/dynamical-noaa-hrrr/",
  },
  "noaa-hrrr-forecast-48-hour": {
    earthmover: "https://app.earthmover.io/marketplace/6970586155e09e23d5bcbbf2",
    source_coop: "https://source.coop/dynamical/noaa-hrrr-forecast-48-hour",
    aws: "https://registry.opendata.aws/dynamical-noaa-hrrr/",
  },
  "noaa-hrrr-forecast-48-hour-virtual": {
    earthmover: "https://app.earthmover.io/marketplace/6a591f63810bac7ca3d77def",
    source_coop: "https://source.coop/dynamical/noaa-hrrr-forecast-48-hour-virtual",
    aws: "https://registry.opendata.aws/dynamical-noaa-hrrr/",
  },
  "noaa-hrrr-analysis": {
    earthmover: "https://app.earthmover.io/marketplace/6970589fe0cf33d466e36682",
    source_coop: "https://source.coop/dynamical/noaa-hrrr-analysis",
    aws: "https://registry.opendata.aws/dynamical-noaa-hrrr/",
  },
  "noaa-hrrr-analysis-virtual": {
    earthmover: "https://app.earthmover.io/marketplace/6a97156057cc94d6d159c0ea",
    source_coop: "https://source.coop/dynamical/noaa-hrrr-analysis-virtual",
    aws: "https://registry.opendata.aws/dynamical-noaa-hrrr/",
  },
  "noaa-rrfs-forecast-sub-hourly-virtual": {
    earthmover: "https://app.earthmover.io/marketplace/6acff762cfdcfca228e0205a",
    source_coop: "https://source.coop/dynamical/noaa-rrfs-forecast-sub-hourly-virtual",
  },
  "noaa-rrfs-forecast-18-hour-virtual": {
    earthmover: "https://app.earthmover.io/marketplace/6acff7f389cf2fe3bfece288",
    source_coop: "https://source.coop/dynamical/noaa-rrfs-forecast-18-hour-virtual",
  },
  "noaa-rrfs-forecast-84-hour-virtual": {
    earthmover: "https://app.earthmover.io/marketplace/6acff823ab692f42b53ba8a3",
    source_coop: "https://source.coop/dynamical/noaa-rrfs-forecast-84-hour-virtual",
  },
  "noaa-rrfs-ens-forecast-virtual": {
    earthmover: "https://app.earthmover.io/marketplace/6acff853cbec9a659f5138cc",
    source_coop: "https://source.coop/dynamical/noaa-rrfs-ens-forecast-virtual",
  },
  "noaa-refs-forecast-hourly-virtual": {
    earthmover: "https://app.earthmover.io/marketplace/6acff880a843853c313af96a",
    source_coop: "https://source.coop/dynamical/noaa-refs-forecast-hourly-virtual",
  },
  "noaa-refs-forecast-3-hourly-virtual": {
    earthmover: "https://app.earthmover.io/marketplace/6acff8b2444308a163f0ba58",
    source_coop: "https://source.coop/dynamical/noaa-refs-forecast-3-hourly-virtual",
  },
  "noaa-rtma-analysis-virtual": {
    earthmover: "https://app.earthmover.io/marketplace/6b0509848b4c0d9e021da1e9",
    source_coop: "https://source.coop/dynamical/noaa-rtma-analysis-virtual",
  },
  "noaa-rtma-ru-analysis-virtual": {
    earthmover: "https://app.earthmover.io/marketplace/6b0509c0e214672eec8a812f",
    source_coop: "https://source.coop/dynamical/noaa-rtma-ru-analysis-virtual",
  },
  "noaa-urma-analysis-virtual": {
    earthmover: "https://app.earthmover.io/marketplace/6b050bba48f41edfad861451",
    source_coop: "https://source.coop/dynamical/noaa-urma-analysis-virtual",
  },
  "noaa-mrms-conus-analysis-hourly": {
    earthmover: "https://app.earthmover.io/marketplace/69b17d6d9b47e3348aeb99dc",
    source_coop: "https://source.coop/dynamical/noaa-mrms-conus-analysis-hourly",
    aws: "https://registry.opendata.aws/dynamical-noaa-mrms/",
  },
  "ecmwf-aifs-single-forecast": {
    earthmover: "https://app.earthmover.io/marketplace/69cad4f4209facf5e7b737ac",
    source_coop: "https://source.coop/dynamical/ecmwf-aifs-single-forecast",
    aws: "https://registry.opendata.aws/dynamical-ecmwf-aifs-single/",
  },
  "ecmwf-aifs-single-forecast-virtual": {
    earthmover: "https://app.earthmover.io/marketplace/6aba9885a0d400265b871f84",
    source_coop: "https://source.coop/dynamical/ecmwf-aifs-single-forecast-virtual",
    aws: "https://registry.opendata.aws/dynamical-ecmwf-aifs-single/",
  },
  "ecmwf-aifs-ens-forecast": {
    earthmover: "https://app.earthmover.io/marketplace/6a10729e8a69e6bcaeae0f90",
    source_coop: "https://source.coop/dynamical/ecmwf-aifs-ens-forecast",
    aws: "https://registry.opendata.aws/dynamical-ecmwf-aifs-ens/",
  },
  "ecmwf-aifs-ens-forecast-virtual": {
    source_coop: "https://source.coop/dynamical/ecmwf-aifs-ens-forecast-virtual",
  },
  "ecmwf-ifs-ens-forecast-6-day-0-1-degree-virtual": {
    source_coop: "https://source.coop/dynamical/ecmwf-ifs-ens-6-day-0-1-degree-virtual",
  },
  "ecmwf-ifs-ens-forecast-6-day-0-25-degree-virtual": {
    source_coop: "https://source.coop/dynamical/ecmwf-ifs-ens-6-day-0-25-degree-virtual",
  },
  "ecmwf-ifs-ens-forecast-15-day-0-25-degree": {
    earthmover: "https://app.earthmover.io/marketplace/6970578f0ddd53afe1329ccb",
    source_coop: "https://source.coop/dynamical/ecmwf-ifs-ens-forecast-15-day-0-25-degree",
    aws: "https://registry.opendata.aws/dynamical-ecmwf-ifs-ens/",
  },
  "ecmwf-ifs-ens-forecast-15-day-0-1-degree-virtual": {
    source_coop: "https://source.coop/dynamical/ecmwf-ifs-ens-15-day-0-1-degree-virtual",
  },
  "ecmwf-ifs-ens-forecast-15-day-0-25-degree-virtual": {
    source_coop: "https://source.coop/dynamical/ecmwf-ifs-ens-15-day-0-25-degree-virtual",
  },
  "ecmwf-ifs-ens-forecast-46-day-daily-1-5-degree": {
    earthmover: "https://app.earthmover.io/marketplace/6ab40994761cf0c365482acc",
    source_coop: "https://source.coop/dynamical/ecmwf-ifs-ens-46-day-daily-1-5-degree",
    aws: "https://registry.opendata.aws/dynamical-ecmwf-ifs-ens/",
  },
  "ecmwf-ifs-ens-forecast-46-day-6-hourly-1-5-degree": {
    earthmover: "https://app.earthmover.io/marketplace/6ab413e28d0664cded8d4c84",
    source_coop: "https://source.coop/dynamical/ecmwf-ifs-ens-46-day-6-hourly-1-5-degree",
    aws: "https://registry.opendata.aws/dynamical-ecmwf-ifs-ens/",
  },
  "dwd-icon-eu-forecast-5-day": {
    earthmover: "https://app.earthmover.io/marketplace/69eae67968ef2387158671a1",
    source_coop: "https://source.coop/dynamical/dwd-icon-eu-forecast-5-day",
    aws: "https://registry.opendata.aws/dynamical-dwd-icon-eu/",
  },
  "dwd-icon-eu-forecast-5-day-icosahedral": {
    source_coop: "https://source.coop/dynamical/dwd-icon-eu-forecast-5-day-icosahedral",
  },
  "nasa-imerg-analysis-early": {
    earthmover: "https://app.earthmover.io/marketplace/6a66c1bdcc4cfeb1baa60d09",
    source_coop: "https://source.coop/dynamical/nasa-imerg-analysis-early",
    aws: "https://registry.opendata.aws/dynamical-nasa-imerg/",
  },
  "nasa-imerg-analysis-late": {
    earthmover: "https://app.earthmover.io/marketplace/6a66c1f0d47dd72777c2f833",
    source_coop: "https://source.coop/dynamical/nasa-imerg-analysis-late",
    aws: "https://registry.opendata.aws/dynamical-nasa-imerg/",
  },
  "ucsb-chc-chirps-analysis-final": {
    earthmover: "https://app.earthmover.io/marketplace/6ad111f3549593cb0581ec6f",
    source_coop: "https://source.coop/dynamical/ucsb-chc-chirps-analysis-final",
  },
  "ucsb-chc-chirps-analysis-preliminary": {
    earthmover: "https://app.earthmover.io/marketplace/6ad1121f3ba11e1128b688ca",
    source_coop: "https://source.coop/dynamical/ucsb-chc-chirps-analysis-preliminary",
  },
  "eccc-hrdps-forecast": {
    earthmover: "https://app.earthmover.io/marketplace/6a9716dc243cda5a26c7f728",
    source_coop: "https://source.coop/dynamical/eccc-hrdps-forecast",
    aws: "https://registry.opendata.aws/dynamical-eccc-hrdps/",
  },
};
