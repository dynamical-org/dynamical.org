---
layout: base
title: Scorecard Observation Data
socialTitle: Observations behind the weather forecast scorecard
description: How dynamical.org processes and aligns ASOS weather-station observations to evaluate forecast accuracy.
permalink: /scorecard/observation-data/
---

<div class="content">

# Scorecard Observation Data

The [scorecard](/scorecard/) compares model forecasts with US weather station reports, many from airports. We use the [ASOS archive](/catalog/asos-parquet/) of observations collected by the [Iowa Environmental Mesonet](https://mesonet.agron.iastate.edu/) at Iowa State University.

The plots on a station page show individual reports. The scores use reports grouped into hours. This distinction matters most for precipitation, where two reports can include some of the same rain.

## Which hour does a report represent?

We group reports by UTC hour and label each group with the hour it ends. For example, reports after 14:00 through 15:00 UTC belong to the 15:00 group. A routine report at 14:53 is therefore a few minutes earlier than the forecast time it represents.

### Temperature

The forecast is the air temperature two meters above the ground at a particular time. We compare it with the mean of the available temperature reports in that hour, in °C. A [reported ASOS temperature](https://www.weather.gov/lox/asostemperature) can itself be a five-minute average. More frequent reports during changing weather can influence the hourly mean.

When one or two consecutive hourly values are missing between two observed values, we interpolate along a straight line between them. For example, readings of 8 °C at 14:00 and 12 °C at 16:00 give an estimate of 10 °C at 15:00. In new calculations we leave longer gaps and gaps without observations on both sides empty. Older temperature scores can still include estimates for up to two hours at each end of a longer gap.

### Precipitation

The archive stores precipitation in millimeters. Each amount covers the time since the [hourly gauge reset](https://mesonet.agron.iastate.edu/ASOS/precipnote.phtml). The reset can be several minutes before the clock hour. An extra report between two routine reports can contain part of the next hourly total. Adding all the bars in a station plot can therefore count the same rain twice.

The scorecard currently uses the largest reported amount in each hour. If a report after the reset exceeds the preceding total, that choice can count some rain again in the next hour. An hour without an amount stays missing. In a US sample from July 5 through December 31, 2026, a report after the station’s usual reporting minute raised the hourly maximum in about 2 of every 10,000 station-hours with a reported amount, or 3 of every 1,000 with a nonzero amount.

For scoring, we compare six-hour intervals. A forecast step ending at 18:00 that covers three hours needs observations for the hours ending at 16:00, 17:00 and 18:00. The preceding three hours complete the six-hour interval. We divide the total by six to get a mean rate in mm/h. We leave out intervals with a missing hour. We never fill missing precipitation with zero or interpolate it.

A reported zero is dry. The archive can encode a trace as 0.0001 mm. A trace alone falls below the [event threshold](/scorecard/metrics/#precipitation-events) of 0.6 mm over six hours. Negative amounts are excluded.

## What happens when a sensor fails?

When we confirm a sensor failure, we exclude that sensor’s readings from the scores for the whole affected period. The readings can still appear in station plots. For example, a faulty rain gauge can leave a station without precipitation scores while its temperature reports still count.

The exclusion stays in place until we verify that the sensor has recovered. We don’t automatically reject a reading just because it’s extreme. A failure we haven’t identified can still affect the scores.

Historical temperature scores can combine several runs into one daily result at a station. When correcting those records, we check the period from midnight UTC on the date assigned to each [forecast day](/scorecard/metrics/) through 22:00 UTC the next day. If that period overlaps a known temperature sensor outage, we remove the station’s raw and adjusted temperature results for that day. We use the same period for every model, so we can lose a whole result even when all its readings were good.

A later [adjusted temperature score](/scorecard/metrics/#model-calibrated-metrics) can still reflect an earlier faulty reading if it helped determine the correction.

## What if reports arrive late?

For some models, daily scoring waits until the latest observation anywhere in the network is at least six hours past the last forecast time for that day. A temperature report can satisfy this check while rain reports are still missing. Once a result is saved, routine updates skip it, so late reports can remain absent from the scores.

## Matching a station to a model

For each model we select the nearest grid point in its own grid coordinates. A grid cell can represent different terrain from the station, even when their locations are close. Raw temperature scores include this difference. We apply no elevation adjustment. The [rolling temperature correction](/scorecard/metrics/#model-calibrated-metrics) can account for a persistent offset.

A station contributes when the model covers its location and there are usable forecast and observation pairs for the metric. Missing reports, forecast schedules and model boundaries can all change which stations and hours contribute. A short record can still yield a score. The **Sites** column on state and national pages lets you check the number of stations by day.

</div>
