---
layout: base
title: Scorecard Metrics
socialTitle: How the weather forecast scorecard is computed
description: Definitions and implementation details for every forecast-verification metric in the dynamical.org scorecard.
permalink: /scorecard/metrics/
---

<div class="content">

# How Metrics Are Computed

Scorecard metrics compare forecast values against surface observations at each station and lead time. All metrics use daily lead-time bins and the initialization times within the selected lookback of 7, 14, 30, 90 or 180 days.

## Reading the scorecard tables

Day 0 is the first 24 hours after initialization. Day 1 is the following 24 hours. The three place columns cover Days 0–1, 2–5 and 6–9. A model needs a score for every day in a range to earn a place, including days hidden at narrow widths.

Select a range or day heading to sort all tables, best first for each metric. The default order is Days 0–1. Models without a place for the selected range or an eligible score for the selected day appear last.

For RMSE, MAE and CRPS, places use the mean of the daily errors. Bias uses the mean of the daily absolute deviations from 0, and Frequency Bias uses the mean of the daily absolute deviations from 1. Models share a place when their means are equal or less than 1% higher than the best mean in that place. The threshold is measured from that best mean for every model. Only another perfect mean can share a perfect place. For the skill scores ETS, HSS and FSS, only equal unrounded means share a place.

Place numbers count distinct places consecutively. For example, a shared first is followed by second. Places 1, 2 and 3 are highlighted, including ties.

The shaded row shows the IFS ENS scores. The center of each track represents that day’s IFS ENS score. Bars extend right toward the metric’s perfect value and left toward twice the IFS ENS distance from perfect. For example, with an IFS ENS RMSE of 2 °C, the right end is 0 °C and the left end is 4 °C. With IFS ENS at 0.6 ETS, the right end is 1 and the left end is 0.2. Bias and Frequency Bias use absolute distance from their perfect value, so values on either side of the target can tie.

Compare lengths within a day. The scale varies with each day’s reference and magnifies small gaps, so lengths are not proportional to the differences. The first 80% of either half track covers gaps up to 15% of the reference error for ETS, HSS and FSS, or 30% for the other metrics. The remaining gaps up to the endpoint are spaced linearly. Nonzero bars have a 2.5 px minimum, capped at half the track width, and losses beyond the left end stop there. Gains use a stronger tone than losses.

For a model and reference with scores at the same lead, let <var>e</var> be the model’s absolute distance from perfect and <var>r</var> be the ECMWF IFS ENS distance. When <var>r</var> > 0, let <var>g</var> = (<var>r</var> − <var>e</var>)/<var>r</var>, <var>u</var> = min(|<var>g</var>|, 1), and <var>k</var> = 0.15 for ETS, HSS and FSS or 0.30 otherwise. The fraction <var>f</var> of a half track depends on whether <var>u</var> exceeds <var>k</var>.

- 0.8(<var>u</var>/<var>k</var>)<sup>0.6</sup> when <var>u</var> ≤ <var>k</var>
- 0.8 + 0.2(<var>u</var> − <var>k</var>)/(1 − <var>k</var>) when <var>u</var> > <var>k</var>

With half-track width <var>H</var>, a nonzero bar extends min(<var>H</var>, max(2.5 px, <var>Hf</var>)) from the center, right for positive <var>g</var> and left for negative <var>g</var>.

| Mark | Meaning |
| --- | --- |
| Ring | Tied with IFS ENS. An eligible perfect tie appears without scale ticks when IFS ENS is perfect. |
| Slash on a bar | Score beyond the left end |
| — in a place column | Forecast ends early or a score is missing in that range |
| — in a day column | Beyond the full-day forecast horizon |
| · | Score unavailable |
| × | The model has a score, but IFS ENS is missing or already perfect and a bar cannot be drawn |
| +&lt; or −&lt; before a value | Small nonzero bias |

On country and state scorecards, the Sites column shows the fewest stations contributing to any scored day for that model, including scored days hidden at narrow widths. Hover over the count to see the daily totals. The contributing stations can differ by model and day.

The Models table on each scorecard lists full model names and links each data product ID to the catalog. Which models appear in the scores depends on geographic coverage.

## Data and forecasts

Station and observation data are from [asos-parquet](/catalog/asos-parquet/). See the [observation data details](/scorecard/observation-data/).

Deterministic metrics (RMSE, MAE, Bias, ETS, Frequency Bias, HSS, FSS) are applied to the ensemble mean for ensemble models, or directly for deterministic models. The scorecard publishes CRPS only for ensembles with individual members. Point forecasts and products that provide only an ensemble mean are excluded from CRPS.

For precipitation, both forecast and observed values are resampled to 6-hour mean rates before any metric is computed. Precipitation MAE, Bias and CRPS are shown in mm/h.

## RMSE (Root Mean Square Error)

Square root of the mean of squared differences between forecast and observed values. RMSE penalizes large errors more heavily than MAE. Units match the variable. A perfect forecast has RMSE = 0. Applied to temperature only.

```python
def rmse(forecast, observed):
    se = (forecast - observed) ** 2
    daily_mean = se.resample(lead_time="1d").mean().mean(dim="init_time")
    return np.sqrt(daily_mean)
```

## MAE (Mean Absolute Error)

Mean of the absolute differences between forecast and observed values. MAE treats all error magnitudes equally. Units match the variable. A perfect forecast has MAE = 0.

```python
def mae(forecast, observed):
    ae = abs(forecast - observed)
    return ae.resample(lead_time="1d").mean().mean(dim="init_time")
```

## Bias

Mean signed difference (forecast minus observed). Positive bias means the model over-predicts; negative means it under-predicts. Units match the variable. A perfect forecast has Bias = 0.

```python
def bias(forecast, observed):
    err = forecast - observed
    return err.resample(lead_time="1d").mean().mean(dim="init_time")
```

## CRPS (Continuous Ranked Probability Score)

CRPS measures how well the full forecast probability distribution matches the observation. It decomposes into an accuracy term (mean absolute error of each ensemble member against the observation) minus a spread term (mean absolute difference between ensemble member pairs), rewarding ensembles that are both accurate and well-calibrated. Published CRPS scores require individual ensemble members, so they exclude point forecasts and ensemble-mean-only products. Units match the variable. A perfect forecast has CRPS = 0.

The spread term uses an efficient O(n log n) rank-weighted formulation rather than computing all O(n²) pairwise differences.

```python
def crps_ensemble(forecast, observed):
    # For point forecasts, CRPS reduces to MAE.
    # The scorecard excludes point forecasts from its published CRPS scores.
    if "ensemble_member" not in forecast.dims:
        return mae(forecast, observed)

    n_ens = forecast.sizes["ensemble_member"]

    # Term 1: E|X - y| — mean absolute error of each member vs obs
    abs_err = abs(forecast - observed).mean(dim="ensemble_member")

    # Term 2: E|X - X'| — mean absolute spread between all member pairs
    # Efficient O(n log n) form using sorted ensemble members:
    # E|X-X'| = (2 / n²) * sum_i (2i - n - 1) * x_{(i)}
    sorted_fc = forecast.copy(data=np.sort(forecast.values, axis=...))
    ranks = np.arange(1, n_ens + 1)
    weights = 2.0 * ranks - n_ens - 1
    spread = (2.0 / (n_ens ** 2)) * (sorted_fc * weights).sum(dim="ensemble_member")

    crps = abs_err - 0.5 * spread
    return crps.resample(lead_time="1d").mean().mean(dim="init_time")
```

## ETS (Equitable Threat Score)

Measures skill at predicting precipitation occurrence after removing hits expected by chance. A precipitation event is defined as a rate at or above 0.1 mm/h. ETS ranges from &minus;1/3 to 1, where 1 is a perfect forecast, 0 indicates no skill beyond random chance, and negative values indicate worse-than-random performance. Applied to precipitation only.

ETS is computed from a contingency table of hits (H), misses (M), false alarms (F), and correct negatives (CN):

```python
PRECIP_THRESHOLD_MM_S = 0.1 / 3600.0  # 0.1 mm/h in model units (mm/s)

def ets(forecast, observed):
    h, m, f, cn = _contingency(forecast, observed, PRECIP_THRESHOLD_MM_S)
    # Sum counts over daily lead-time bins and init_times
    h, m, f, cn = [_daily_sum(x) for x in (h, m, f, cn)]
    n = h + m + f + cn
    h_random = (h + m) * (h + f) / n
    return (h - h_random) / (h + m + f - h_random)
```

## Frequency Bias

Ratio of the number of forecast precipitation events to the number of observed precipitation events, using the same 0.1 mm/h threshold as ETS. A value of 1 means the model predicts precipitation as often as it actually occurs. Values above 1 indicate over-forecasting; below 1 indicate under-forecasting. Applied to precipitation only.

```python
def frequency_bias(forecast, observed):
    h, m, f, _ = _contingency(forecast, observed, PRECIP_THRESHOLD_MM_S)
    h, m, f = [_daily_sum(x) for x in (h, m, f)]
    return (h + f) / (h + m)
```

## HSS (Heidke Skill Score)

Measures the fraction of correct forecasts (both wet and dry) after removing those expected by random chance. Uses the same 0.1 mm/h precipitation threshold as ETS and Frequency Bias. HSS ranges from &minus;1 to 1, where 1 is a perfect forecast, 0 indicates no skill beyond random chance, and negative values indicate worse-than-random performance. Unlike ETS, HSS gives equal credit for correctly forecasting both wet and dry events. Applied to precipitation only.

```python
def hss(forecast, observed):
    h, m, f, cn = _contingency(forecast, observed, PRECIP_THRESHOLD_MM_S)
    h, m, f, cn = [_daily_sum(x) for x in (h, m, f, cn)]
    numer = 2 * (h * cn - f * m)
    denom = (h + m) * (m + cn) + (h + f) * (f + cn)
    return numer / denom
```

## FSS (Fractions Skill Score)

Measures forecast skill by comparing the fractional coverage of precipitation events within a spatial neighborhood, rather than requiring exact grid-point matches. Uses the same 0.1 mm/h precipitation threshold as ETS, Frequency Bias, and HSS. FSS ranges from 0 to 1, where 1 is a perfect forecast and 0 indicates no skill. Unlike point-based categorical metrics, FSS gives credit for forecasts that are close in space, making it more forgiving of small spatial displacement errors. Applied to precipitation only.

FSS is computed by comparing the observed and forecast fractions of precipitation events within a neighborhood:

```python
def fss(forecast, observed):
    f_binary = (forecast >= PRECIP_THRESHOLD_MM_S).astype(float)
    o_binary = (observed >= PRECIP_THRESHOLD_MM_S).astype(float)

    # Compute fractions over the neighborhood (spatial smoothing)
    f_frac = uniform_filter(f_binary, size=neighborhood_size)
    o_frac = uniform_filter(o_binary, size=neighborhood_size)

    # Sum counts over daily lead-time bins and init_times
    f_frac, o_frac = [_daily_mean(x) for x in (f_frac, o_frac)]

    mse = ((f_frac - o_frac) ** 2).mean()
    ref = (f_frac ** 2).mean() + (o_frac ** 2).mean()
    return 1 - mse / ref
```

<h2 id="model-calibrated-metrics">Model-Calibrated Metrics</h2>

Raw scores are the default. Temperature also has model-calibrated variants (RMSE_bc, MAE_bc, CRPS_bc) that apply a mean shift before scoring. The scorecard offers Bias only for raw forecasts.

NWP grid cells represent area-averages, but weather stations measure point values. A station in the upland corner of a grid cell can systematically read cooler than the cell average.

The correction is each model's mean forecast error (forecast minus observed) at a station over a rolling 180-day window, pooled across all lead times.

```
correction = mean(forecast - observed)  # per station, per model, 180 days
```

The correction is subtracted from every forecast value before scoring. For an ensemble, subtracting the same offset from every member leaves the spread unchanged. The shift can remove persistent forecast bias as well as the systematic mismatch between the model grid cell and the station.

Daily updates recompute recent scores as observations arrive. The rolling correction for these updates can use observations from the period being scored. Historical backfills fit the correction using observations from before each batch.

Model-calibrated metrics are available for temperature only. Precipitation bias is multiplicative rather than additive, so a constant offset correction does not apply.

## Contingency Table

The categorical precipitation metrics (ETS, Frequency Bias, HSS) are built on a contingency table. For each forecast-observation pair, both values are classified as "wet" (>= 0.1 mm/h) or "dry" (< 0.1 mm/h), producing four counts:

| | Observed wet | Observed dry |
|---|---|---|
| **Forecast wet** | Hit (H) | False alarm (F) |
| **Forecast dry** | Miss (M) | Correct negative (CN) |

NaN values in either forecast or observation are excluded from all four cells.

```python
def _contingency(forecast, observed, threshold):
    valid = forecast.notnull() & observed.notnull()
    f_yes = (forecast >= threshold) & valid
    o_yes = (observed >= threshold) & valid
    hits = (f_yes & o_yes).astype(float)
    misses = (~f_yes & o_yes).astype(float)
    false_alarms = (f_yes & ~o_yes).astype(float)
    correct_neg = (~f_yes & ~o_yes & valid).astype(float)
    return hits, misses, false_alarms, correct_neg
```

</div>
