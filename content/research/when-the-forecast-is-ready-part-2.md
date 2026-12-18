---
type: "Lab note"
status: "Outline"
title: "Knowing the moment a forecast is ready, part 2"
date: 2026-12-18T00:00:00Z
areas:
  - weather-product-design
summary: >-
  A lab note outline about when forecast hours become usable, what the order
  of file arrivals can hide, and what wxopticon recorded during a NOAA disruption.
---

**Reader’s question.** If my job needs the first 18 hours, how soon can I start without missing data?

[Part 1](/research/when-the-forecast-is-ready/) · [Methods and exclusions](#methods-and-exclusions)

## When can I start?

Say you need to start a route forecast by 07:30 UTC, with surface and upper-air data for every hour from 0 through 18. In the October 10 06 UTC virtual 48-hour HRRR run, hour 18 was ready at 07:17:04 UTC, while hour 17 still lacked its pressure data. Wait for all of hours 0–18, then start as soon as they’re ready, just after 07:23:47 UTC in this run. Skip the wait for hours 19–48. The full run finished at 07:56:34 UTC.

*Prose to come.*

Earlier hours were still missing when hour 18 arrived in 210 of 365 virtual HRRR runs. For those 210 runs, it took a median 4m 30s more to fill the gaps. Across all 365 runs, a job that needed hours 0–18 could start a median 32m 48s sooner than a job waiting for all of hours 0–48.

{% figure "/assets/notes/forecast-readiness-part-two/hrrr-virtual-readiness.png", "Four HRRR cycles show similar waits for missing earlier hours and about half an hour saved by using all hours through 18." %}
<a href="/assets/notes/forecast-readiness-part-two/hrrr-virtual-readiness.png">Open full-size HRRR start times</a>. Matched, directly observed virtual runs from September 16 at 06 UTC through December 16 at 06 UTC, 2026. “Holes” are earlier hours still missing when hour 18 arrived. Some interior marker times are upper bounds.
{% endfigure %}

## How can hour 24 be ready before hour 22?

Suppose your dashboard needs an RRFS ensemble temperature map for hour 24 by 20:30 UTC. That snapshot uses all six members’ file pairs at hour 24. In the December 7 18 UTC run, the complete set was ready at 20:00:08 UTC. An hourly animation needs those pairs at every hour, and at your deadline the run was ready only through hour 21. Publish the animation through hour 21 with that cutoff marked, then extend it once the run is ready through hour 24, at 21:39:01 UTC in this case.

*Prose to come.*

{% figure "/assets/notes/forecast-readiness-part-two/rrfs-detail.png", "RRFS member paths cross between hours 18 and 19. A teal step stays at hour 21 for 104 minutes before advancing to hour 30." %}
<a href="/assets/notes/forecast-readiness-part-two/rrfs-detail.png">Open full-size RRFS detail</a>. A crossing shows the members trading places on November 10 (00 UTC run). A line folding left shows a later hour arriving first. On December 7, the run stalled at hour 21 for 104 minutes. Hours 23, 25 and 27 became ready in the last 11 seconds of the stall. The hour 22 pressure file arrived at 21:38:58 UTC. Its index followed at 21:39:01 UTC, when the run became ready through hour 30. The chart shows elapsed time since initialization.
{% endfigure %}

[Open the interactive RRFS arrival replay](/assets/notes/forecast-readiness-part-two/rrfs-arrivals.html) or [jump to 21:38:59 UTC in the slow run](/assets/notes/forecast-readiness-part-two/rrfs-arrivals.html?start=slow). At that moment, 362/366 2D field pairs and 351/366 pressure pairs are ready, and the run is ready through hour 21.

## What wxopticon can see

Imagine you need a six-member RRFS freezing rain probability map for hour 60 by 03:15 UTC. Your calculation uses the 2D and pressure file pairs from every member at that hour. In the November 10 00 UTC run, the first member had both families at 02:59:45 UTC. The files and indexes for all six at hour 60 were ready at 03:28:18 UTC. If the update has to go out at 03:15, leave the probability map out and add it once all six are ready. The map only needs hour 60.

*Prose to come.*

The ledger groups files and indexes by forecast hour, family and member. For RRFS, the median gap from first to last of six members reaches about 36 minutes at hour 60. IFS exposes control and one combined group for all 50 perturbed members.

{% figure "/assets/notes/forecast-readiness-part-two/ensemble-dispersion.png", "Median and 95th-percentile arrival gaps widen at later forecast hours for both RRFS members and the two IFS groups." %}
<a href="/assets/notes/forecast-readiness-part-two/ensemble-dispersion.png">Open full-size ensemble spread chart</a>. RRFS uses 246 complete runs out of 248 scheduled, October 16–December 16, with 15,006 run-hour comparisons per family. IFS ENS 0.1° uses 46 direct runs, November 23–December 16, with 3,910 comparisons per family. All dates are in 2026 UTC. The chart measures the time from the first to the last ready pair at each forecast hour. File-family medians nearly overlap for each model, and pressure files give one time for the whole file.
{% endfigure %}

<aside aria-labelledby="ifs-bucket-question" style="border-block: 1px solid var(--border-muted-color);">
<p><strong id="ifs-bucket-question">Which bucket should I check first?</strong></p>

<p>If your 15-day outlook needs the midnight IFS ENS 0.1° run through hour 360 by 12:00 UTC, check AWS first and confirm that milestone before starting. Of the ten matched 00 UTC runs in this sample, ten met the cutoff on AWS, an estimated five on Azure and zero on GCS.</p>

<p>wxopticon does not yet monitor IFS ENS on Azure.</p>

<figure>
<img src="/assets/notes/forecast-readiness-part-two/ifs-buckets.png" alt="Three step lines show six cumulative milestones for the December 11 00 UTC IFS ensemble run. In this run, AWS and Azure (estimated) reach hour 360 before noon UTC. GCS reaches it after noon.">
<figcaption><a href="/assets/notes/forecast-readiness-part-two/ifs-buckets.png">Open full-size IFS bucket timetable</a>. The December 11 00 UTC run reached hour 360 at 10:02 UTC on AWS, an estimated 10:59 on Azure and 13:21 on GCS. This run matched the median gap between GCS and AWS through hour 360 across 19 matched runs from December 8–17, 2026. Among the ten midnight runs, it had the earliest Azure estimate and the second-earliest GCS finish. Azure times are estimated from listing metadata.</figcaption>
</figure>
</aside>

## What July’s shortcut missed

Your data service has until 06:30 UTC to hand off all 0.5° GEFS control and perturbed files and their indexes through hour 384. For the August 13 00 UTC run on AWS, the control batch was ready at 06:11:24 UTC. The pgrb2b perturbed batch held up the complete set until 06:41:27 UTC. Tell the downstream team the handoff will be late and wait for the perturbed pgrb2a and pgrb2b batches and their indexes.

*Prose to come.*

For July’s readiness signal, wxopticon used HRRR pressure data files and GEFS control pgrb2a data files. On AWS, the median remaining wait was 42 seconds for HRRR through hour 18 and at least 32m 48s for GEFS through hour 384. [Part 1](/research/when-the-forecast-is-ready/) describes how wxopticon tracks readiness milestones.

{% figure "/assets/notes/forecast-readiness-part-two/aws-proxy-gaps.png", "Remaining waits after July’s readiness signal, grouped by the last required index or batch, are longest for GEFS." %}
<a href="/assets/notes/forecast-readiness-part-two/aws-proxy-gaps.png">Open full-size AWS comparison</a>. August 13–December 16, 2026 UTC. July’s readiness signal fired before HRRR was ready through hours 18 and 48 in all 502 recorded runs out of 504 scheduled. The median remaining wait through hour 48 was 40 seconds. A perturbed batch finished last in all 125 recorded GEFS runs out of 126 scheduled. The GEFS comparison starts the clock at the observed control batch, which includes indexes, so it gives a lower bound on the wait from the control data files alone. It covers GEFS through hour 384, excluding the 35-day extension’s later hours.
{% endfigure %}

## Could we have seen December 1 coming?

For a 14:00 UTC update on overnight winds, you plan to use hour 18 from the December 1 12 UTC HRRR run. Its first data-and-index pair on AWS was only available at 14:28 UTC, already past your deadline. Use hour 24 from the 06 UTC run if it’s available. It covers the same valid time. Label the run you used.

*Prose to come.*

At NOAA’s first post, HRRR had zero recorded file-pair receipts against 133–147 on the prior 28 days. GFS had zero at that time on all 29 days. Without records of successful intervening scans confirming absence, the archive cannot establish when an earlier warning would have been possible.

{% figure "/assets/notes/forecast-readiness-part-two/timeline.png", "HRRR and GFS arrival milestones on December 1 compared with November 3–30, with vertical lines for NOAA’s two posts." %}
<a href="/assets/notes/forecast-readiness-part-two/timeline.png">Open full-size December 1 timeline</a>. December 1, 2026, 12 UTC runs on AWS, compared with the preceding 28 daily 12 UTC cycles. NOAA first posted at 13:39:47 UTC. At the 16:01:58 UTC update, GFS still had zero receipts against 152–232 on prior days. The first GFS pair was available at 16:59 UTC. The first pairs were 98 minutes late for HRRR and 86 minutes late for GFS, relative to their medians. These milestones use recorded file availability. The counts at the advisory times use receipt times. The AWS timings cannot attribute individual delays to a cause.
{% endfigure %}

*Prose to come. A question for a possible part 3. If a more accurate forecast arrives hours later, how much of its advantage is left when you have to make a decision?*

<details>
<summary>Timetable comparisons</summary>

<figure>
<img src="/assets/notes/forecast-readiness-part-two/rrfs-comparison.png" alt="Six RRFS member paths compare a typical run with a slow run whose continuous coverage stalls at hour 21." loading="lazy">
<figcaption><a href="/assets/notes/forecast-readiness-part-two/rrfs-comparison.png">Open full-size six-member RRFS comparison</a>. RRFS on AWS, November 10 at 00 UTC and December 7 at 18 UTC, 2026. The examples are nearest the median and 95th-percentile completion times. Both panels use the same forecast-hour and elapsed-time scales.</figcaption>
</figure>

<figure>
<img src="/assets/notes/forecast-readiness-part-two/december-1.png" alt="The December 1 HRRR and GFS paths start later and finish about 105 minutes after their November 22 counterparts." loading="lazy">
<figcaption><a href="/assets/notes/forecast-readiness-part-two/december-1.png">Open full-size December 1 timetable</a>. The December 1 and November 22 12 UTC cycles on AWS. November 22 is the day closest to the prior 28 days’ typical first and last pair times across both products.</figcaption>
</figure>

<figure>
<img src="/assets/notes/forecast-readiness-part-two/gefs-batches.png" alt="The GEFS control batch reaches hour 384 about 30 minutes before the combined perturbed batch." loading="lazy">
<figcaption><a href="/assets/notes/forecast-readiness-part-two/gefs-batches.png">Open full-size GEFS batch timetable</a>. GEFS on AWS, August 13, 2026, 00 UTC. Each dot uses the later of two 0.5° batch records, including index evidence. The grouped records show batch timing only.</figcaption>
</figure>

</details>

<details id="methods-and-exclusions" open>
<summary>Methods and exclusions</summary>

- The archive studies use complete, directly observed file or virtual marker records in the December 17, 2026 snapshot of the public wxopticon archives. These studies exclude reconstructed archive records, missing records and cycles whose archive windows were still open. An absent record alone cannot establish a failed forecast.
- All dates and clock times are UTC. File pairs are ready at the later recorded availability time of their data and index. An hour is ready when all required pairs or virtual markers for that hour are present. Ready through an hour means continuous coverage, with every required hour up to and including it ready.
- Virtual HRRR uses native, pressure and surface markers. Subhourly files count only for the AWS HRRR comparison with July’s readiness signal, shown in “What July’s shortcut missed.” The AWS plots and replay use recorded availability. The December case compares receipt times (when wxopticon recorded a pair) with NOAA’s posting times. Subscriber delivery, decoding and individual pressure-level timing are outside these measurements.
- For the IFS bucket comparison, AWS and GCS milestone times come from the December 17 wxopticon summary. The summary has no per-file provenance, so we cannot apply the archive studies’ filter for directly observed records. We matched complete IFS ENS 0.1° 15-day runs by initialization time. The December 17 12 UTC run was still pending on both buckets. We used unrounded times for the noon cutoff.
- For Azure we used the December 18 Azure listing metadata. Each estimate takes the latest Last-Modified time across the required data and index objects through that milestone, 680 objects for the full run. Last-Modified can reflect a rewrite or metadata change. The surviving objects cannot establish first visibility.
- Using Azure creation times moved the December 14 00 UTC estimate through hour 24 from 10:17 to 10:03 UTC. GCS recorded 10:10 UTC, between those estimates. Both Azure clocks gave the same full-run times and noon cutoff results.

</details>
