---
layout: base
title: Scorecard Metrics
socialTitle: How the weather forecast scorecard is computed
description: Definitions and implementation details for every forecast-verification metric in the dynamical.org scorecard.
permalink: /scorecard/metrics/
---

<div class="content">

# How Metrics Are Computed

The [scorecard](/scorecard/) compares forecasts with [station observations](/scorecard/observation-data/) for each day of a forecast. A model can score well at predicting how often it rains and still miss when it rains. Use the event scores alongside the errors in the amount of precipitation.

## Which forecasts count?

**Forecast days** start when the model run starts. Day 0 covers the first 24 hours and Day 1 the next 24. A temperature forecast for exactly 24 hours ahead starts Day 1. Precipitation accumulated from hour 18 through hour 24 finishes Day 0.

**Lookback** selects 7, 14, 30, 90 or 180 days of scores. Each forecast day gets a date by adding the day number to the model run’s UTC start date. For example, a run starting on March 1 contributes its Day 9 score to March 10. A seven-day window ending March 10 therefore includes that score. For runs starting later than midnight, some observations can fall on the following UTC date.

**At a station**, we combine the available forecast and observation pairs for each model and forecast day. A run with more valid pairs contributes more to the mean error. Missing pairs are left out. The fractions skill score uses one pair of fractions per run.

**For a state or the country**, we average the available station scores for each model, metric and day. Each station gets equal weight. For example, if two stations have MAEs of 1 and 3 °C, their average is 2 °C even if one has ten times as many observations. Signed biases can cancel across stations. Models can cover different stations, runs and hours, so the comparison can change with the sample.

## Reading the scorecard tables

The three place columns cover Days 0–1, 2–5 and 6–9. A model needs a score for every day in a range to earn a place, including days hidden at narrow widths.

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

## Forecasts and ensembles

Temperature errors are in °C. For precipitation we compare mean rates over six hours, with forecast and observation covering the same [nominal interval](/scorecard/observation-data/). MAE, Bias and CRPS for precipitation are in mm/h. A rate error of 1 mm/h over six hours corresponds to a 6 mm difference in that interval’s total.

For all metrics except CRPS, we use a single forecast value. For ensembles, this is the mean of the available members, or the published mean when the product supplies one. For rain, each member needs a complete six-hour interval to contribute. CRPS requires all members, so it can use fewer cases.

## RMSE (Root Mean Square Error)

Square each temperature error, average those squares and take the square root. Large errors have more influence on RMSE than on MAE. A perfect forecast has RMSE 0.

## MAE (Mean Absolute Error)

Average the absolute differences between the forecasts and observations. Errors of +2 and −2 °C both contribute 2 °C. A perfect forecast has MAE 0.

## Bias

Average the signed errors, calculated as forecast minus observation. A positive bias means the forecasts are too warm or too wet on average. The same +2 and −2 °C errors give a bias of zero.

## CRPS (Continuous Ranked Probability Score)

CRPS evaluates the whole ensemble. For each observation, take the mean absolute error of the members and subtract half the average absolute difference between members. Average the result across complete cases. Lower is better. If every member predicts the observation exactly, CRPS is zero.

We use the empirical score. An ensemble of <var>m</var> members contributes all <var>m</var>² ordered pairs, including each member paired with itself. This means ensemble size can affect the score even when members sample the same distribution. Only products with individual members receive a CRPS.

<h2 id="precipitation-events">Precipitation events</h2>

A six-hour interval is **wet** when its mean rate is at least **0.1 mm/h**, equivalent to 0.6 mm over six hours. We apply the threshold separately to the forecast and the observation. For a gauge reporting in hundredths of an inch, two increments total about 0.51 mm (dry) and three about 0.76 mm (wet).

| | Observed wet | Observed dry |
|---|---|---|
| **Forecast wet** | Hit (H) | False alarm (F) |
| **Forecast dry** | Miss (M) | Correct negative (C) |

At each station we add these counts across runs for the same forecast day. Let N = H + F + M + C. A score with a zero denominator is unavailable. For example, if every observation and forecast is dry, all four event scores below are unavailable even though the rate error can be zero.

## ETS (Equitable Threat Score)

ETS measures how well forecasts identify the wet intervals after accounting for chance. The expected number of chance hits is R = (H + M)(H + F) / N.

**ETS = (H − R) / (H + M + F − R)**

A score of 1 means perfect agreement, 0 means no improvement over chance, and a negative value means worse than chance.

## Frequency Bias

**Frequency Bias = (H + F) / (H + M)**

A ratio of 1 means the forecast and observation have the same number of wet intervals. Values above 1 mean the model forecasts rain too often. Values below 1 mean it forecasts rain too rarely. The ratio can be 1 even if the model misses every wet interval.

## HSS (Heidke Skill Score)

HSS gives credit for both wet and dry forecasts that verify, after accounting for chance agreement. As with ETS, 1 means perfect agreement and 0 means no improvement over chance.

**HSS = 2(HC − FM) / [(H + M)(M + C) + (H + F)(F + C)]**

## FSS (Fractions Skill Score)

This score compares **fractions of time** with precipitation at one station. Within each run and forecast day, count the fraction of paired six-hour intervals that are wet in the forecast (<var>f</var>) and in the observations (<var>o</var>). Each run with at least one pair supplies one fraction of each kind. Sum the squared terms across runs at that station.

**FSS = 1 − Σ(f − o)² / Σ(f² + o²)**

For example, if rain is forecast in the morning and observed in the evening, each in one of four intervals, both fractions are ¼. For that run alone FSS is 1 even though ETS records a miss and a false alarm. Nearby stations play no part in the calculation.

<h2 id="model-calibrated-metrics">Model-Calibrated Metrics</h2>

Raw scores are the default. The model-calibrated temperature scores (RMSE_bc, MAE_bc and CRPS_bc) show what happens when we subtract a model’s average temperature error at a station. We estimate one offset over a rolling 180-day window, pooling forecast hours and lead days. Shifting each ensemble member by the same amount preserves the spread. We report Bias only for raw forecasts.

The adjustment can help with persistent differences between a grid cell and a station, such as a difference in elevation. **It can also increase error at longer leads.** For example, if a model tends to run warm early and cool later, subtracting a positive offset can make its later forecasts colder still.

**Adjusted scores are retrospective.** Daily updates can apply a correction fitted with observations from the period being scored, including observations that arrived after the forecast started. Historical batches use earlier observations to estimate the offset. A station needs an available correction to contribute, so raw and adjusted scores can cover different samples.

</div>
