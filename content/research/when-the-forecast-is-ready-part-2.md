---
type: "Lab note"
status: "Draft"
title: "Knowing the moment a forecast is ready, part 2"
date: 2026-12-19T00:00:00Z
areas:
  - weather-product-design
summary: >-
  The same forecast can be ready at different times for different jobs.
  We extended wxopticon to show which inputs have arrived, from a few
  surface forecast hours to a full ensemble run.
---

The same forecast can be ready at two different times. If you’re making a surface map from the first few hours of HRRR, you can start as soon as those files and their indexes land. If your job also reads pressure fields through all 48 hours, you might still be waiting on a single index.

In [Part 1](/research/when-the-forecast-is-ready/) we introduced wxopticon, the tool we built to watch forecast runs fill in. The first version of wxopticon gave us milestones with little detail about what had landed. In our virtual HRRR store, we used a single 2 m temperature marker as a proxy for whether a lead group was ready. Upstream, we ran a separate check on pressure GRIB files. The marker told us about temperature and left the other fields unverified. The pressure check could pass while the index was still missing. To tell when a job could start, we needed to know when each input it would read had arrived.

We extended the lead groups from Part 1 into finer arrival groups. Depending on the source, a group checks one or more variable-group markers in a store or the required upstream file families and indexes at each forecast hour. Where we can track individual ensemble members, the group can specify those too. A group is ready through a given hour when every required input up to and including that hour is available on the source the job reads.

That lets us put a number on the HRRR mirror lead, pick a route for a noon IFS outlook, and see whether switching mirrors helps when AIFS slows down. It also lets us tell when there’s enough RRFS for an animation and how long GEFS takes to fill in past day 16.

## Does the HRRR mirror matter?

How much sooner could we start an HRRR job on NOAA’s NOMADS server than on NOAA Open Data Dissemination (NODD) on AWS? We’d been calling NOMADS the fast route. The answer depended on which files the job needed.

Here’s the midnight run from November 2. In this railway timetable, forecast hours run down the page and the UTC clock runs left to right. Each dot shows when one forecast hour had the inputs for that panel. The lines join dots in forecast-hour order, so a line that bends left shows a later hour arriving ahead of an earlier one. Look for the rightmost dot among the hours you need.

<figure id="hrrr-full-surface">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/hrrr-full-surface-narrow.png" width="750" height="2272">
<img src="/assets/notes/forecast-readiness-part-two/hrrr-full-surface.png" width="1560" height="1162" alt="On AWS the surface inputs finish at 01:47:56 UTC. A pressure index for hour 44 keeps the full set waiting until 01:52:52. Both NOMADS sets are listed at 01:47.">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/hrrr-full-surface.png">Open full-size HRRR surface and full-input comparison</a>. HRRR CONUS, November 2, 2026, 00 UTC. The surface panel requires the surface GRIB and index at each hour. The full panel also requires native, pressure and applicable subhourly files and indexes.</figcaption>
</figure>

At 01:50 UTC we could have started reading the full 48-hour run on NOMADS, which listed the last inputs at 01:47. AWS still needed the hour-44 pressure index and finished at 01:52:52 UTC. By 02:00 UTC either route would do. If we only needed the surface files and indexes, both routes already had them in the 01:47 UTC minute.

Across 120 matched November runs, NOMADS finished the full set first every time. Its recorded median lead was 5 minutes 35 seconds for the full set and 1 minute 35 seconds for surface alone. NOMADS lists to the minute, leaving 17 same-minute surface pairs with unresolved order. Both routes had the full set within two hours on every run. For a full-run job that has to start at 01:50 UTC, we’d check NOMADS first. For a surface job already reading AWS, we’d check its surface group before adding a second route.

## Which IFS mirror should I check first?

<p id="ifs-bucket-question">Say we need to start generating a 15-day ensemble outlook by noon UTC, using surface and pressure fields from the midnight IFS ENS 0.1° run. Which mirror would we check first?</p>

<figure id="ifs-mirrors">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/ifs-mirrors-narrow.png" width="750" height="1396">
<img src="/assets/notes/forecast-readiness-part-two/ifs-mirrors.png" width="1560" height="1352" alt="At every forecast hour AWS is first, then Azure, then GCS. A dot means all four data files and their four indexes are available for that forecast hour. The GCS line folds back where later hours arrive before earlier ones.">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/ifs-mirrors.png">Open full-size IFS railway graph</a>. IFS ENS 0.1°, December 11, 2026, 00 UTC.</figcaption>
</figure>

In that run, hour 360 finished the set at 10:02 UTC on AWS, at 10:59 UTC on Azure, and at 13:21 UTC on Google Cloud Storage (GCS). Across the eight comparable midnight runs from December 8–17, AWS made noon eight times, Azure five, and GCS zero. We’d check AWS first.

If 0.25° works for the job, we’d check that product too. In the [two-resolution timetable](#ifs-resolutions) for December 11, every 0.25° route finished ahead of every 0.1° route. Across 22 matched AWS and GCS runs, even the slower 0.25° copy finished day 15 a median of 97 minutes ahead of the faster 0.1° copy. The products have different file layouts, so make sure the coarser one has the inputs you need.

## Can switching mirrors rescue AIFS?

Around the [October 20 opening of 0.1° IFS ENS](https://www.ecmwf.int/en/forecasts/datasets/open-data), we saw both AIFS Single mirrors slow down together. The timing alone leaves the cause uncertain. On one run, initialized at 06 UTC on October 20, hour 0 came in last on both. For a noon job that needed the whole run, switching mirrors would have left us waiting until after 16:25 UTC. You can see that run in the public arrival records for [AWS](https://assets.dynamical.org/wxopticon/archive/external-ecmwf-aifs-aws/2026-10-20.jsonl) and [GCS](https://assets.dynamical.org/wxopticon/archive/external-ecmwf-aifs-gcs/2026-10-20.jsonl).

<figure id="aifs-three-weeks">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/aifs-single-three-weeks-narrow.png" width="750" height="3446">
<img src="/assets/notes/forecast-readiness-part-two/aifs-single-three-weeks.png" width="1560" height="2308" alt="Each dot shows the median time since initialization for one forecast hour. Shading spans the middle half of those times. The middle week takes longer on both AWS and GCS. The first and third weeks nearly overlap.">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/aifs-single-three-weeks.png">Open full-size three-week AIFS Single timetable</a>. AIFS Single on AWS and GCS, weeks starting October 13, 20 and 27, 2026 at 06 UTC. Times are since initialization, with 28 matched runs per week.</figcaption>
</figure>

The middle week is the one that stretches out. Counting completed runs separately from the step medians in the chart, each mirror went from 28 of 28 runs ready within six hours of initialization to 0 of 28. We told ECMWF about the delay, and their team resolved it. In the third week, both mirrors were back to 27 of 28. When both mirrors are running late, we check whether the previous complete run still covers the times we need.

## Can the RRFS animation start yet?

At 02:15 UTC, we could have pulled an hour-16 snapshot of all six RRFS members. Their hour-16 inputs had arrived by 02:14:38 UTC. For an animation from hour 0 through 16, trace member 0 back up to hour 14 in the timetable below. Its last index came at 02:15:51 UTC. That one missing input would have left a hole in the animation.

<figure id="rrfs-members">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/rrfs-members-narrow.png" width="750" height="1290">
<img src="/assets/notes/forecast-readiness-part-two/rrfs-members.png" width="1560" height="1296" alt="Each dot marks when one of the six RRFS members had both data files and both indexes for that forecast hour. Member 0’s hour 14 dot is to the right of its hour 16 dot. Member 0 and member 1 cross between hours 18 and 19.">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/rrfs-members.png">Open full-size RRFS railway graph</a>. RRFS on AWS, November 10, 2026, 00 UTC, showing forecast hours 0–24.</figcaption>
</figure>

[Open the interactive RRFS arrival replay](/assets/notes/forecast-readiness-part-two/rrfs-arrivals.html) and move the clock through 02:15 UTC to see when all six members have continuous coverage through hour 16.

## Do you need GEFS through day 16 or 35?

For the December 14 midnight GEFS run, both mirrors had the first 16 days before 06:40 UTC by their source timestamps. The day-35 set came in the next morning, after 03 UTC. In all eight matched midnight runs from December 10–17, the extension took more than 20 additional hours on both routes. If we’re making a 16-day outlook, we can start with the day-16 group while the extension is still hours away.

<figure id="gefs-long">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/gefs-day-35-narrow.png" width="750" height="1304">
<img src="/assets/notes/forecast-readiness-part-two/gefs-day-35.png" width="1560" height="1276" alt="Both sources reach day 16 on the morning of December 14. The next plotted step is after midnight, and the day-35 set finishes after 03 UTC on December 15.">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/gefs-day-35.png">Open full-size GEFS day-16 and day-35 timetable</a>. GEFS on NOMADS and AWS, December 14, 2026, 00 UTC. Batch records include index evidence. NOMADS times are recorded to the minute.</figcaption>
</figure>

For your own job, write down the forecast hours, fields, files and members you actually need. Work back from your deadline to leave time to fetch and process them, then look for a milestone that covers those inputs on the [live pipeline](/status/pipeline/). If your usual route is late, see whether another mirror has the group. If it’s still missing, check that the previous complete run covers the times you need.

If there’s a group you need for your job, [let us know](mailto:feedback@dynamical.org).

## Railway gallery

The gallery also includes a temperature-error aside and the [methods and exclusions](#methods-and-exclusions).

<details>
<summary>IFS ENS resolutions and mirror views</summary>

<figure id="ifs-resolutions">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/ifs-resolutions-narrow.png" width="750" height="1464">
<img src="/assets/notes/forecast-readiness-part-two/ifs-resolutions.png" width="1560" height="1414" alt="At every matched hour, all three 0.25° copies finish before any 0.1° copy. AWS leads each grid, then Azure, then GCS. Hour 360 finishes at 07:46, 07:57 and 08:24 UTC at 0.25°, and 10:02, 10:59 and 13:21 UTC at 0.1°." loading="lazy">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/ifs-resolutions.png">Open full-size IFS ENS resolution comparison</a>. December 11, 2026, 00 UTC. Hour 360 completes the run for both grids on all three mirrors.</figcaption>
</figure>

<figure id="ifs-cumulative">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/ifs-cumulative-narrow.png" width="750" height="1060">
<img src="/assets/notes/forecast-readiness-part-two/ifs-cumulative.png" width="1300" height="1030" alt="AWS has every required input through each of six forecast hours first, then Azure, then GCS. The gap is widest at day 15." loading="lazy">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/ifs-cumulative.png">Open full-size IFS ENS cumulative timetable</a>. IFS ENS 0.1°, December 11, 2026, 00 UTC. The six checkpoints span hour 0 through 360.</figcaption>
</figure>

<figure id="ifs-mirrors-alternate">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/ifs-01-mirror-steps-narrow.png" width="750" height="1206">
<img src="/assets/notes/forecast-readiness-part-two/ifs-01-mirror-steps.png" width="1560" height="1162" alt="AWS leads at each forecast hour, followed by Azure and then GCS. The GCS line doubles back where later hours finish before earlier ones." loading="lazy">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/ifs-01-mirror-steps.png">Open full-size alternate IFS ENS three-mirror timetable</a>. All 85 forecast steps of IFS ENS 0.1°, December 11, 2026, 00 UTC. A dot means all four data files and their four indexes are available for that forecast hour. The run finished at hour 360 at 10:02:04 UTC on AWS, 10:58:43 on Azure and 13:21:16 on GCS.</figcaption>
</figure>

</details>

<details>
<summary>AIFS Single slowdown and recovery in detail</summary>

<figure id="aifs-slowdown">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/aifs-single-october-narrow.png" width="750" height="2380">
<img src="/assets/notes/forecast-readiness-part-two/aifs-single-october.png" width="1560" height="1242" alt="Dots show median times since initialization for each forecast hour. Shading spans the middle half of those times. Before October 20 the AWS and GCS dots are closely bunched. The next week they spread out over nearly two hours and both curves finish later." loading="lazy">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/aifs-single-october.png">Open full-size AIFS Single slowdown timetable</a>. AIFS Single on the two public mirrors in the weeks beginning October 13 and October 20, 2026 at 06 UTC, 28 pairs per week. Calculating the finish separately for each run gives whole-run medians of about 5 hours 32 minutes before the slowdown and 7 hours 34 minutes during it on both mirrors.</figcaption>
</figure>

<figure id="aifs-recovery">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/aifs-single-later-weeks-narrow.png" width="750" height="2380">
<img src="/assets/notes/forecast-readiness-part-two/aifs-single-later-weeks.png" width="1560" height="1242" alt="Dots show median times since initialization for each forecast hour. Shading spans the middle half of those times. On each mirror the dots bunch together and the latest one is about two hours earlier in the week starting October 27." loading="lazy">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/aifs-single-later-weeks.png">Open full-size AIFS Single recovery timetable</a>. AIFS Single on AWS and GCS in the weeks starting October 20 and October 27, 2026 at 06 UTC, 28 paired runs per week. The separately measured count of whole runs ready within six hours rose from zero to 27 on each mirror.</figcaption>
</figure>

</details>

<details>
<summary>RRFS member order and continuous coverage</summary>

<figure id="rrfs-detail">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/rrfs-detail-narrow.png" width="750" height="1508">
<img src="/assets/notes/forecast-readiness-part-two/rrfs-detail.png" width="1300" height="1508" alt="Member 1 is ahead of member 0 at hour 18, then behind at hour 19. In the second run, coverage holds at hour 21 for 1 hour 43 minutes 56 seconds, then jumps to 30. Hour 24 is ready 1 hour 38 minutes 53 seconds before coverage reaches it." loading="lazy">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/rrfs-detail.png">Open full-size RRFS crossing and coverage-stall detail</a>. RRFS on AWS, November 10 at 00 UTC and December 7 at 18 UTC, 2026. In the first run, members 0 and 1 trade places between hours 18 and 19. In the second, member 2’s hour-22 pressure data arrives three seconds before the index that ends the stall. Hour 24 waits the longest for continuous coverage to reach it. Across 246 complete runs from October 16 to December 16, 50 had a later hour ready at least five minutes ahead of the full set through that hour.</figcaption>
</figure>

<figure id="rrfs-members-alternate">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/rrfs-member-order-narrow.png" width="750" height="1286">
<img src="/assets/notes/forecast-readiness-part-two/rrfs-member-order.png" width="1560" height="1214" alt="Six paths show the first 24 forecast hours. Member 0’s hour 14 arrives 73 seconds after its hour 16, even though all five other members already have hour 14." loading="lazy">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/rrfs-member-order.png">Open full-size alternate RRFS member timetable</a>. Another view of RRFS on AWS, November 10, 2026, 00 UTC. All six members had hour 16 at 02:14:38 UTC. The last missing index for hour 14 held up the full set through hour 16 until 02:15:51 UTC.</figcaption>
</figure>

<figure id="rrfs-two-runs-alternate">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/rrfs-two-runs-narrow.png" width="750" height="2396">
<img src="/assets/notes/forecast-readiness-part-two/rrfs-two-runs.png" width="1560" height="1214" alt="Two six-member runs share the same elapsed clock. Many later hours finish before the slow run’s late member 2 input at hour 22." loading="lazy">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/rrfs-two-runs.png">Open full-size alternate RRFS 60-hour comparison</a>. RRFS on AWS, November 10 at 00 UTC and December 7 at 18 UTC, 2026. These runs were nearest the sample’s median and 95th-percentile full completion times. This view shows all 61 steps per member on the same elapsed scale. All six members were complete through hour 60 at +3:29:23 and +3:45:37, respectively.</figcaption>
</figure>

<figure>
<img src="/assets/notes/forecast-readiness-part-two/rrfs-comparison.png" width="2556" height="2502" alt="Six RRFS member paths compare the run nearest median completion with the run nearest 95th-percentile completion, whose continuous coverage stalls at hour 21." loading="lazy">
<figcaption><a href="/assets/notes/forecast-readiness-part-two/rrfs-comparison.png">Open full-size six-member RRFS comparison</a>. RRFS on AWS. The November 10, 2026, run at 00 UTC was nearest the median completion time. The December 7, 2026, run at 18 UTC was nearest the 95th-percentile completion time. Both panels use the same forecast-hour and elapsed-time scales. The stair-step line shows how far all six members were ready without a gap.</figcaption>
</figure>

</details>

<details>
<summary>GEFS control and perturbed batches</summary>

<figure id="gefs-batches">
<img src="/assets/notes/forecast-readiness-part-two/gefs-batches.png" width="2556" height="1745" alt="The GEFS control batch reaches hour 384 about 30 minutes before the combined perturbed batch." loading="lazy">
<figcaption><a href="/assets/notes/forecast-readiness-part-two/gefs-batches.png">Open full-size GEFS batch timetable</a>. The 0.5° GEFS control and perturbed batches on AWS, August 13, 2026, 00 UTC. Each dot uses the later of two batch records for that hour, with indexes included. The records give times for whole batches.</figcaption>
</figure>

</details>

<details>
<summary>GFS forecast-hour order and the full set</summary>

<figure id="gfs-end">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/gfs-hours-360-384-narrow.png" width="750" height="2352">
<img src="/assets/notes/forecast-readiness-part-two/gfs-hours-360-384.png" width="1560" height="1214" alt="AWS hour 384 on December 13 is ready at 05:14:24 UTC but hour 381 is later at 05:28:42. On December 14, hour 384 is the rightmost dot." loading="lazy">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/gfs-hours-360-384.png">Open full-size GFS final 24 forecast hours</a>. GFS on NOMADS and AWS, December 13 and 14, 2026, 00 UTC, forecast hours 360–384. On AWS on December 13, the hour-381 index finished about 14 minutes 18 seconds after hour 384. On December 14, hour 384 finished the set on AWS. In the 24 archive-backed pairs, all 13 AWS runs with a positive wait still needed an index for an earlier hour. Five other pairs are covered by the whole-run summary alone.</figcaption>
</figure>

<figure id="gfs-00-18">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/gfs-dec15-00z-18z-narrow.png" width="750" height="2352">
<img src="/assets/notes/forecast-readiness-part-two/gfs-dec15-00z-18z.png" width="1560" height="1214" alt="The AWS path doubles back more times on the December 15 midnight run than the 18 UTC run. The NOMADS paths are smoother." loading="lazy">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/gfs-dec15-00z-18z.png">Open full-size GFS midnight and 18 UTC timetable</a>. GFS on NOMADS and AWS, December 15, 2026, 00 and 18 UTC. In the 24 archive-backed pairs, six per cycle, the AWS median count of adjacent steps where the earlier hour trailed the next by more than 10 minutes was 27½ at 00 UTC and 6½ at 18 UTC. The count was higher at midnight on all five dates with both cycles. These are reversals between adjacent steps, and several can share the same delay.</figcaption>
</figure>

<figure id="gfs-dec14">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/gfs-dec14-narrow.png" width="750" height="1206">
<img src="/assets/notes/forecast-readiness-part-two/gfs-dec14.png" width="1560" height="1162" alt="On AWS, hour 123 arrives almost 14 minutes before hour 120, and hour 384 finishes the full set." loading="lazy">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/gfs-dec14.png">Open full-size December 14 GFS timetable</a>. GFS on NOMADS and AWS, December 14, 2026, 00 UTC. A step requires both pressure GRIB families and their indexes. On NOMADS, hours 381 and 384 share the final listing minute at 05:13 UTC. On AWS, hour 384 finished the full set at 05:29:08 UTC.</figcaption>
</figure>

<figure id="gfs-dec15-midday">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/gfs-dec15-12z-narrow.png" width="750" height="1206">
<img src="/assets/notes/forecast-readiness-part-two/gfs-dec15-12z.png" width="1560" height="1162" alt="Two paths trace completion by forecast hour from 0 to 384. The AWS path folds back when later hours arrive before earlier ones." loading="lazy">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/gfs-dec15-12z.png">Open full-size December 15 midday GFS timetable</a>. GFS on NOMADS and AWS, December 15, 2026, 12 UTC. Each dot requires the data and index from both 0.25° pressure file families for that forecast hour. Clock times are UTC, with NOMADS at listing-minute precision. The AWS hour-384 dot was recorded at 17:14:47 UTC.</figcaption>
</figure>

<figure id="gfs-step-medians">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/gfs-paired-december-narrow.png" width="750" height="1342">
<img src="/assets/notes/forecast-readiness-part-two/gfs-paired-december.png" width="1560" height="1270" alt="Dots show median times for each forecast hour on NOMADS and AWS. Shading spans the middle half of those times. At hour 384 the AWS dot is a few minutes later. Five other runs lack archived step times and have whole-run times in the summary." loading="lazy">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/gfs-paired-december.png">Open full-size GFS paired-period step medians</a>. GFS on NOMADS and AWS, 24 archive-backed pairs from December 11 at 18 UTC through December 17 at 12 UTC, 2026. The separately calculated median of the 24 paired whole-run gaps was about 8 minutes 29 seconds.</figcaption>
</figure>

</details>

<details>
<summary>The December 1 HRRR and GFS disruption</summary>

<figure id="december-1">
<img src="/assets/notes/forecast-readiness-part-two/december-1.png" width="2556" height="2394" alt="The December 1 HRRR and GFS paths start later and finish about 105 minutes after their November 22 counterparts." loading="lazy">
<figcaption><a href="/assets/notes/forecast-readiness-part-two/december-1.png">Open full-size December 1 timetable</a>. The December 1 and November 22 12 UTC cycles on AWS. NOAA reported a production disruption on December 1. November 22 was closest to the prior 28 days’ median start and finish across both models. Each dot uses the AWS source time when every required file-and-index pair for that hour was complete.</figcaption>
</figure>

</details>

<details>
<summary>AIFS ENS temperature markers</summary>

The [public AIFS ENS virtual feed](/catalog/ecmwf-aifs-ens-forecast-virtual/) can show a temperature marker before the [restricted preschedule preview](/updates/2026-11-20/). In all 14 matched runs from December 12–18, the preview finished the monitored temperature sequence first. Twelve of the pairs are corroborated by the arrival archives.

<figure id="aifs-ens-markers">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/aifs-ens-temperature-markers-narrow.png" width="750" height="1286">
<img src="/assets/notes/forecast-readiness-part-two/aifs-ens-temperature-markers.png" width="1560" height="1214" alt="The restricted preview completes the required temperature marker sequence around 06:01 UTC. The public virtual feed completes it around 06:42 UTC." loading="lazy">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/aifs-ens-temperature-markers.png">Open full-size AIFS ENS temperature marker timetable</a>. AIFS ENS, December 14, 2026, 00 UTC. The public virtual feed had the first individual marker, at about 05:56 UTC. The plot only shows steps with both control and perturbed groups’ 2 m temperature markers. The first complete step was hour 0 on the restricted preview at 05:57:18 UTC. The restricted preview completed the sequence first, at about 06:01 UTC on hour 306. The public feed completed at about 06:42 UTC. The preview requires access, and the clocks describe the monitored temperature markers.</figcaption>
</figure>

</details>

<details>
<summary>Temperature error at a 24-hour deadline</summary>

We kept the forecasts fixed and changed which run was eligible at each deadline. Waiting for the full scorecard products gave GFS lower temperature error in this sample. Using the [ten-day virtual GEFS feed](/catalog/noaa-gefs-forecast-10-day-0-25-degree-virtual/) to time GEFS allowed newer runs into the comparison and gave GEFS lower error. See the [live US scorecard](/scorecard/) for the ongoing comparison.

<figure id="temperature-replay">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/scorecard-temperature-narrow.png" width="678" height="1128">
<img src="/assets/notes/forecast-readiness-part-two/scorecard-temperature.png" width="1560" height="796" alt="GFS and GEFS temperature RMSE in degrees Celsius by availability assumption at a 24-hour deadline. Valid dates are November 18–December 7, 2026 UTC, at 2,605 US stations. Lower RMSE is better. With immediate availability, GEFS is lower, 2.424 to 2.448. For whole scored products, GFS is lower, 2.494 to 2.620. With the GEFS ten-day clock, GEFS is lower, 2.447 to 2.494. Median GFS and GEFS forecast leads are 25.5 and 34.5 hours, 33 and 67.5 hours, and 33 and 40.5 hours, respectively." loading="lazy">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/scorecard-temperature.png">Open full-size temperature error comparison</a>. We replayed a decision made 24 hours before each valid time at 2,605 US stations from November 18 through December 7, 2026 UTC. Lower temperature RMSE is better. GEFS had lower temperature error with immediate availability. GFS led when we used the arrival times of both whole scored products. Using the ten-day arrival clock for GEFS put it back ahead, while GFS kept its whole-product clock. All three scenarios use the same forecast archive. Median forecast lead is the time from initialization to valid time.</figcaption>
</figure>

</details>

<details>
<summary>Methods and exclusions</summary>

<p id="methods-and-exclusions">We used recorded availability times from wxopticon and object metadata from Azure. We didn’t inspect the contents of the GRIB files for the arrival comparisons.</p>

- **IFS ENS.** The per-step IFS charts use the December 11 midnight run, with 85 matched forecast steps per series. The six-stop view takes the latest required step time through each checkpoint in the same 0.1° run. The AWS and GCS dots use directly recorded file and index times from the wxopticon archives. The 0.25° product uses two combined GRIB2 files and their indexes per step. The 0.1° product uses separate pressure and surface GRIB2 files and indexes for the control and perturbed groups. For the AWS and GCS resolution comparison, we matched 22 runs initialized from December 8 at 00 UTC through December 18 at 12 UTC across the December 17 and 19 wxopticon summaries, counting overlapping records once. The summaries give milestone times without per-file provenance, and the sample includes the eight midnight runs from the noon comparison.
- **Azure clock and exclusions.** We didn’t record Azure arrivals as they happened. The chart steps and whole-run comparisons use metadata we listed afterwards, which can’t tell us when the data first became visible or readable. We listed the surviving blobs for 0.1° on December 18 and for 0.25° on December 19 (UTC). For each step in the charts we used the latest Last-Modified time among the blobs required for that step. A separate scan on December 19 UTC took the latest time across all required blobs in each run for the whole-run comparisons. It agrees with both December 11 endpoints. For those comparisons we kept a run only if it had every required blob and each blob’s modification time matched its Creation-Time. Any mismatch excluded the run, even if it didn’t affect the run’s last timestamp. The noon comparison uses unrounded completion times and drops December 14 and 16 from all three mirrors. Its AWS and GCS milestones come from the December 17 wxopticon summary, which has no per-file provenance. For the Azure resolution comparison we started with 60 scheduled 00/12 UTC pairs from November 19–December 18. We dropped five pairs with changed timestamps in either copy. The 0.25° copy finished earlier in all 55 remaining pairs, by a paired median of 3 hours 15 minutes.
- **AIFS Single and HRRR.** The public wxopticon arrival archive gives directly observed times for required files and indexes on each mirror. AIFS Single counts 61 forecast steps at six-hour intervals. The three one-week windows start at 06 UTC on October 13, 20 and 27, with the last ending just before 06 UTC on November 3. The HRRR sample matches the 120 complete runs initialized November 1–30, with 332 files and indexes per mirror per run across native, pressure, surface and subhourly data. The surface comparison uses only surface files and their indexes. NOMADS’s minute precision limits the measured lead and leaves the order unresolved for arrivals in the same minute.
- **GEFS, GFS and AIFS ENS.** We matched complete runs by initialization time in the December 19, 2026 wxopticon summary. GEFS uses its through-day-16 and through-day-35 completion times based on grouped batch records (1,342 for the full run), and GFS uses its full 836-file-and-index set. NOMADS records times to the minute, which limits the precision of the measured gaps. Five GFS pairs and two AIFS ENS pairs come from the summary alone. The 24 archive-corroborated GFS pairs had a recorded median gap of 8 minutes 29 seconds. For AIFS ENS, the summary tracks 122 store markers for 2 m temperature, one for each forecast step and ensemble group. The summary can include backfilled records and gives no timing for other variables in these feeds.
- **RRFS and supplementary timetables.** The AWS charts and replay use recorded wxopticon availability for the runs dated in their captions. A pair is ready when both the file and its index are present. Readiness through an hour requires all inputs up to and including that hour. The supplementary GEFS plot uses grouped batch records. On December 14 the last AWS day-16 batch had a source time of 06:39:39 UTC. The monitor received it at 06:40:01.645 UTC. Download, decoding and notification delivery are outside the measurements.
- **Deadline replay.** We used 120 GFS and 30 GEFS initializations from November 8–December 7, 2026, and 20 interior valid dates (November 18–December 7 UTC). The 24-hour temperature comparison matched 405,336 forecast–observation pairs across 160 valid times and 2,605 US stations, using exact-time ASOS observations. We compute root mean square error (RMSE) at each station, then average those errors with equal station weights. The rain comparison uses equitable threat scores and common six-hour observations, requiring all six hourly ASOS rates and excluding stations with undefined scores. Both comparisons use matched cases across models and timing assumptions, with missing observations or forecast values left out. The whole-product clocks use final temperature markers as a proxy for readiness of both fields. The ten-day GEFS clock checks for markers through the required lead, including steps needed for the rain interval. The replay holds the forecast archive fixed across clocks and uses raw forecasts.

</details>
