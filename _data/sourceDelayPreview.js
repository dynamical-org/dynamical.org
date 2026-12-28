// Disposable #404 preview. This is the verified read-only capture.
module.exports = () => process.env.CF_PAGES_BRANCH === "preview-ecmwf-source-delay" ?
  {
    "delays": [
      {
        "dataset_ids": [
          "ecmwf-ifs-subs-forecast-46-day-6-hourly-1-5-degree",
          "ecmwf-ifs-subs-forecast-46-day-daily-1-5-degree"
        ],
        "label": "ECMWF IFS 46-day",
        "last_arrived_init": "2026-12-21T00:00:00+00:00",
        "model_id": "ecmwf-ifs-46-day",
        "normal_at": "2026-12-24T04:00:00+00:00",
        "oldest_init": "2026-12-22T00:00:00+00:00",
        "waiting_count": 5
      }
    ],
    "generated_at": "2026-12-28T18:09:45.195420+00:00"
  }
  : null;
