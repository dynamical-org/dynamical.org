---
type: "Lab note"
status: "Outline"
title: "Knowing the moment a forecast is ready, part 2"
date: 2026-12-19T00:00:00Z
areas:
  - weather-product-design
summary: >-
  Forecast arrival timetables show when you can start a job, when to check a
  different mirror, and how waiting changes the time a forecast gives you.
---

<p id="ifs-bucket-question">Which mirror can get your 15-day forecast job started by noon UTC?</p>

<figure style="margin-top: 1rem;">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/ifs-mirrors-narrow.png" width="750" height="1394">
<img src="/assets/notes/forecast-readiness-part-two/ifs-mirrors.png" width="1560" height="1368" alt="Three paths descend from forecast hour 0 to 360. At every step AWS is earliest, followed by estimated Azure and then GCS. The GCS path repeatedly folds left as later forecast steps arrive ahead of earlier ones.">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/ifs-mirrors.png">Open full-size IFS railway graph</a>. IFS ENS 0.1°, December 11, 2026, 00 UTC. Each dot marks when all eight required objects (data files and indexes) for one forecast step were ready. On Google Cloud Storage (GCS), hour 108 was ready nearly 11 minutes before hour 105.</figcaption>
</figure>

## Which IFS mirror should I check first?

If your noon job needs the midnight IFS ENS 0.1° run through hour 360, check AWS first and confirm every required file and index is ready before you start. Across ten midnight runs from December 8–17, 2026, AWS made that cutoff ten times, Azure an estimated five, and GCS zero.

*Prose to come.*

Read the same UTC clock along the top and bottom. The 85 forecast steps are three hours apart through hour 144 and six hours apart after that through hour 360. Straight lines connect the dots in forecast-hour order. A steeper line covers more forecast hours in less time. A fold to the left shows that a later forecast step arrived earlier. To find when an interval was ready, look for the rightmost dot among the steps you need.

In this run, hour 360 was the last step to arrive on all three mirrors. It landed at 10:02 UTC on AWS and 13:21 UTC on GCS. Azure’s estimated 10:59 UTC was its earliest finish in the midnight sample. AWS and GCS use recorded arrival times. Azure uses the Last-Modified times of the blobs still listed on December 18.

## Can the RRFS animation start yet?

Could you publish a six-member RRFS animation through hour 16 at 02:15 UTC?

<figure style="margin-top: 1rem;">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/rrfs-members-narrow.png" width="750" height="1288">
<img src="/assets/notes/forecast-readiness-part-two/rrfs-members.png" width="1560" height="1312" alt="Six paths show when each RRFS member had the inputs for each forecast hour. Member 0’s hour 14 dot is to the right of its hour 16 dot. Member 0 and member 1 cross between hours 18 and 19.">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/rrfs-members.png">Open full-size RRFS railway graph</a>. RRFS on AWS, November 10, 2026, 00 UTC, showing forecast hours 0–24. Each dot marks when one member had both data files and both indexes for that hour. Member 1 leads member 0 at hour 18 and trails it at hour 19. The crossing shows that change in order between the two measured hours.</figcaption>
</figure>

Every member had both file pairs for hour 16 by 02:14:38 UTC. Member 0 still needed an index for hour 14. You could publish the hour-16 snapshot at 02:15 UTC and wait until 02:15:51 UTC, when every hour from 0 through 16 was ready, to publish the animation.

*Prose to come.*

[Open the interactive RRFS arrival replay](/assets/notes/forecast-readiness-part-two/rrfs-arrivals.html) to see the six members fill in, including a slower run that stayed at hour 21 for 104 minutes.

## Can switching mirrors rescue AIFS?

Say your noon update needs the 06 UTC AIFS Single run from forecast hour 0 through 360 (f000–f360). On October 20, 2026, hour 0 arrived last on both AWS and GCS, after 16:25 UTC. Switching mirrors would have missed the noon deadline either way. Keep the previous complete run available for the update if it covers the times you need, and label which run you used.

*Prose to come.*

Both AIFS Single mirrors slowed around the time [ECMWF opened 0.1° IFS ENS](https://www.ecmwf.int/en/forecasts/datasets/open-data). The timing alone leaves the cause open. On each mirror, the number of runs ready within six hours of initialization fell from 28 of 28 to zero of 28, then recovered to 27 of 28. These were directly observed mirror runs, grouped into three weeks starting October 13, 20 and 27 at 06 UTC each Tuesday.

## Does the HRRR mirror matter?

If you need the whole CONUS 48-hour HRRR run by 01:50 UTC and can read either source, use the mirror that has all your inputs. For the November 2, 2026 00 UTC run, NOMADS listed the full run at 01:47. AWS finished shortly before 01:53 UTC, when an earlier forecast hour’s pressure index arrived. For a 02:00 UTC deadline, either mirror met the cutoff on that run.

*Prose to come.*

If you only need surface files and indexes, both mirrors were ready in the 01:47 UTC minute. NOMADS lists times to the minute, which leaves the order for surface files uncertain in this example. The full run finished earlier on NOMADS in all 120 matched November runs, with a recorded median lead of 5 minutes 35 seconds. Both mirrors met the two-hour cutoff in every pair. If your pipeline reads only AWS, use AWS’s own completion time.

The old virtual HRRR signal tracked a single surface variable, `temperature_2m`. This mirror comparison uses the last required file or index for each set of inputs.

## Do you need GEFS through day 16 or 35?

If you’ve set 06:40 UTC for a day-16 outlook, start as soon as that portion of the midnight GEFS run is ready. Source timestamps put all eight midnight runs from December 10–17, 2026 within that cutoff on NOMADS and AWS. For a day-35 update by 03:30 UTC the next morning, check the extension separately. NOMADS met that cutoff eight times and AWS twice.

*Prose to come.*

Allow time to detect the last batch. On AWS, wxopticon received the last batch by 06:40 UTC for six of the eight day-16 runs. For the December 14 run on AWS, the last day-16 batch had a source timestamp of 06:39:39 UTC. wxopticon received it at 06:40:01.645 UTC, just past the cutoff. The day-35 portion finished at 03:08 UTC the next day on NOMADS and about 03:54 UTC on AWS. If the extension is still filling in at your cutoff, publish the shorter outlook and label its coverage.

## Can GFS meet a tight cutoff?

Across 29 paired runs from December 11 at 18 UTC through December 18 at 18 UTC, 21 AWS runs were ready by five hours and 25 minutes after initialization, compared with all 29 on NOMADS. If your 05:25 UTC comparison needs both GFS pressure file families and their indexes through hour 384 from the midnight run, give AWS more time or check NOMADS before your cutoff. For the December 14, 2026 00 UTC run, NOMADS was ready at 05:13 UTC and AWS at about 05:29 UTC.

*Prose to come.*

The recorded median gap was under three minutes (169 seconds). The recorded gap exceeded ten minutes on 12 of 29 runs.

## Which AIFS ENS feed finishes first?

Suppose your 15-day temperature outlook needs both AIFS ENS groups and you’ve given yourself six hours and 15 minutes from initialization to start. Check when all 122 temperature markers are present. The public [AIFS ENS virtual feed](/catalog/ecmwf-aifs-ens-forecast-virtual/) uses references to ECMWF’s open-data files. For the December 14, 2026 00 UTC run, virtual recorded the first marker around 05:56 UTC, about a minute and a half ahead of preschedule. Preschedule had all the markers at 06:01 UTC, and virtual at 06:42 UTC. If you have access to the restricted [preschedule preview](/updates/2026-11-20/), check it first. Otherwise, give the virtual feed more time or use an earlier run that covers the dates you need.

*Prose to come.*

Across 14 paired 00 and 12 UTC runs from December 12–18, the virtual feed recorded the first marker earlier on eight. The restricted preschedule feed recorded the last marker earlier in all 14 and met that cutoff every time. The virtual feed missed it every time. In the December 14 run, virtual started with control at hours 42, 48, 66 and 72 together. Preschedule started with control at hour 0. Both feeds still needed the perturbed group at hour 0.

## How much forecast skill is left?

Say you want to start a rain outlook by 06:00 UTC for a target 144 hours after the midnight run. As in the earlier GEFS example, check how far your job needs to go. In this separate sample, the ten-day GEFS source files on AWS were ready through hour 237, the last hour needed for scoring, after a median 5.51 hours. If your job can read the GRIB files directly, check that feed first. The 35-day dataset’s single completion signal came at a median 30.77 hours, which misses the same-morning 06:00 UTC start by about a day. At the deadline, a ready run has 138 hours left to the target. If you start when each route is ready at its median time, you’d have about 138 hours on AWS or 113 hours after the full-run signal, before download and processing.

*Prose to come.*

The chart asks a different question. If you need a forecast for 144 to 168 hours still ahead of you when you start, which model scores better? The [US scorecard](/scorecard/) calls that window day 6, counting from zero. We move the score lookup later on the forecast curve by the wait so the target window stays the same at decision time.

<figure>
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/scorecard-rain-narrow.png" width="750" height="816">
<img src="/assets/notes/forecast-readiness-part-two/scorecard-rain.png" width="1560" height="892" alt="GEFS leads AIFS Single in nominal day 6 rain scores and with the estimated AWS adjustment. With the scored datasets’ completion clocks, AIFS Single leads at about 0.0669 to 0.0536. Both adjustments are interpolated estimates.">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/scorecard-rain.png">Open full-size rain score comparison</a>. GEFS leads AIFS Single at nominal lead and when we use the AWS waits through the scored hours. AIFS Single leads when we use the scored datasets’ completion clocks. Lines connect the three scenarios for comparison. Read the scores at the marked points. The adjusted values interpolate the 180-day US equitable threat scores, where higher is better.</figcaption>
</figure>

Across nine timed models, shifting by the scored datasets’ median waits reversed 2 of 117 temperature and 15 of 117 rain comparisons. Each comparison is one model pair on one day. The [ten-day virtual GEFS catalog dataset](/catalog/noaa-gefs-forecast-10-day-0-25-degree-virtual/) serves references to the AWS files. In a separate test, using its median wait of 5.52 hours and keeping the other clocks removed 13 of those 17 reversals and increased the number of comparable pairs to 121 per metric. Some margins were tiny, WeatherNext had no clocks in the sample, and the 30-day score window showed no first-place changes. The best model at a real deadline remains an open question.

To judge which forecast works best at a decision deadline, record when each run and forecast hour can actually be used, including processing. Fill the gaps in the arrival clocks, then replay the latest usable runs at a common deadline. Score hourly temperature errors and six-hour rain counts for matched stations and valid times, with uncertainty estimated across dates.

*A question for a possible part 3. If a more accurate forecast arrives hours later, how much of its advantage is left when you have to make a decision?*

[Part 1](/research/when-the-forecast-is-ready/) · [Methods and exclusions](#methods-and-exclusions)

<details>
<summary>Timetable comparisons</summary>

<figure>
<img src="/assets/notes/forecast-readiness-part-two/rrfs-comparison.png" alt="Six RRFS member paths compare a typical run with a slow run whose continuous coverage stalls at hour 21." loading="lazy">
<figcaption><a href="/assets/notes/forecast-readiness-part-two/rrfs-comparison.png">Open full-size six-member RRFS comparison</a>. RRFS on AWS, November 10 at 00 UTC and December 7 at 18 UTC, 2026. The examples are nearest the median and 95th-percentile completion times. Both panels use the same forecast-hour and elapsed-time scales.</figcaption>
</figure>

<figure>
<img src="/assets/notes/forecast-readiness-part-two/december-1.png" alt="The December 1 HRRR and GFS paths start later and finish about 105 minutes after their November 22 counterparts." loading="lazy">
<figcaption><a href="/assets/notes/forecast-readiness-part-two/december-1.png">Open full-size December 1 timetable</a>. The December 1 and November 22 12 UTC cycles on AWS. November 22 is the day closest to the prior 28 days’ typical first and last pair times across both products. NOAA reported a production disruption on December 1, and the plotted times are AWS source timestamps for complete file-and-index pairs.</figcaption>
</figure>

<figure>
<img src="/assets/notes/forecast-readiness-part-two/gefs-batches.png" alt="The GEFS control batch reaches hour 384 about 30 minutes before the combined perturbed batch." loading="lazy">
<figcaption><a href="/assets/notes/forecast-readiness-part-two/gefs-batches.png">Open full-size GEFS batch timetable</a>. GEFS on AWS, August 13, 2026, 00 UTC. Each dot uses the later of two 0.5° batch records, including index evidence. The grouped records show batch timing only.</figcaption>
</figure>

</details>

<details id="methods-and-exclusions" open>
<summary>Methods and exclusions</summary>

- **IFS ENS 0.1°.** The AWS and GCS dots use directly observed file and index times from the December 11 wxopticon archives. Each Azure dot uses the latest Last-Modified time among the eight corresponding control and perturbed data and index blobs in the December 18 listing. A rewrite or metadata change can move that timestamp. The listing alone leaves first visibility and readability unknown. The noon cutoff uses the unrounded through-hour-360 times of the ten midnight runs. AWS and GCS milestone times for those runs come from the December 17 wxopticon summary, which has no per-file provenance.
- **AIFS Single and HRRR.** The public wxopticon arrival archive gives directly observed times for required files and indexes on each mirror. AIFS Single counts 61 forecast hours at six-hour intervals in the three weeks from October 13 to November 3. The HRRR sample matches the 120 complete runs initialized November 1–30, with 332 files and indexes per mirror per run across native, pressure, surface and subhourly data. The surface comparison uses only surface files and their indexes. NOMADS’s minute precision limits the measured lead and leaves the order unresolved for arrivals in the same minute.
- **GEFS, GFS and AIFS ENS.** We matched complete runs by initialization time in the December 19, 2026 wxopticon summary. GEFS uses its through-day-16 and through-day-35 completion times based on grouped batch records (1,342 for the full run), and GFS uses its full 836-file-and-index set. NOMADS records times to the minute, which limits the precision of the measured gaps. Five GFS pairs and two AIFS ENS pairs come from the summary alone. The 24 archive-corroborated GFS pairs had a recorded median gap of 8 minutes 29 seconds. For AIFS ENS, the summary tracks 122 store markers for 2 m temperature, one for each forecast step and ensemble group. The summary can include backfilled records and gives no timing for other variables in these feeds.
- **RRFS and supplementary timetables.** The AWS charts and replay use recorded wxopticon availability for the runs dated in their captions. A pair is ready when both the file and its index are present. Readiness through an hour requires all inputs up to and including that hour. The supplementary GEFS plot uses grouped batch records. These timestamps describe recorded availability. Download, decoding and notification delivery are outside the measurements.
- **US scorecard.** We used the December 17, 2026 score file, equal station weights and directly observed arrival clocks from November 25–December 15. The materialized datasets’ completion clocks use final temperature indicators as proxies for rain readiness. For each model we added the median wait in days to the target day and linearly interpolated between published daily scores. We compared only pairs with scores in range before and after the shift. The alternative routes change the clocks while keeping the original score curves.

</details>
