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

*Prose to come. When a job can start with the first 18 hours.*

In 210 of 365 virtual HRRR runs, hour 18 arrived while earlier hours were still missing. Waiting for every hour through 18 still saved a median 33 minutes over waiting for the full run.

{% figure "/assets/notes/forecast-readiness-part-two/hrrr-virtual-readiness.png", "Four HRRR cycles show similar waits for missing earlier hours and about half an hour saved by using all hours through 18." %}
<a href="/assets/notes/forecast-readiness-part-two/hrrr-virtual-readiness.png">Open full-size HRRR start times</a>. The August 13–December 16 study window includes 365 matched, directly observed virtual runs from September 16 at 06 UTC through December 16 at 06 UTC, 2026. In the chart, “holes” are earlier hours still missing when hour 18 arrived. The median wait for those hours was 4m 30s in the 210 affected runs. The median time saved by starting with hours 0–18 instead of 0–48 was 32m 48s. Some interior marker times are upper bounds.
{% endfigure %}

## How can hour 24 be ready before hour 22?

*Prose to come. How out-of-order arrivals can hold up continuous coverage.*

Two RRFS members trade places, then the slow run stays ready through hour 21 for 104 minutes. At 21:38:59 UTC, 24 later hours are ready.

{% figure "/assets/notes/forecast-readiness-part-two/rrfs-detail.png", "RRFS member paths cross between hours 18 and 19. A teal step stays at hour 21 for 104 minutes before advancing to hour 30." %}
<a href="/assets/notes/forecast-readiness-part-two/rrfs-detail.png">Open full-size RRFS detail</a>. A crossing shows the members trading places on November 10 (00 UTC run). A line folding left shows a later hour arriving first. On December 7 (18 UTC run), the teal step stays flat from 19:55:05 to 21:39:01 UTC. Hour 24 was ready at 20:00:08, early in the stall. Hours 23, 25 and 27 became ready in the final 11 seconds of the stall. The hour 22 pressure file arrived at 21:38:58, three seconds before its index arrived and the run became ready through hour 30. The chart shows elapsed time since initialization.
{% endfigure %}

[Open the interactive RRFS arrival replay](/assets/notes/forecast-readiness-part-two/rrfs-arrivals.html) or [jump to 21:38:59 UTC in the slow run](/assets/notes/forecast-readiness-part-two/rrfs-arrivals.html?start=slow). At that moment, 362/366 2D field pairs and 351/366 pressure pairs are ready, and the run is ready through hour 21.

## What wxopticon can see

*Prose to come. How the arrival records describe files, indexes and ensemble groups.*

The ledger groups files and indexes by forecast hour, family and member. For RRFS, the median gap from first to last of six members reaches 36 minutes at hour 60. IFS exposes control and one combined perturbed group.

{% figure "/assets/notes/forecast-readiness-part-two/ensemble-dispersion.png", "Median and 95th-percentile arrival gaps widen at later forecast hours for both RRFS members and the two IFS groups." %}
<a href="/assets/notes/forecast-readiness-part-two/ensemble-dispersion.png">Open full-size ensemble spread chart</a>. RRFS uses 246 complete runs out of 248 scheduled, October 16–December 16, with 15,006 run-hour comparisons per family. IFS ENS 0.1° uses 46 direct runs, November 23–December 16, with 3,910 comparisons per family. All dates are in 2026 UTC. The chart measures the time from the first to the last ready pair at each forecast hour. File-family medians nearly overlap for each model, and pressure files give one time for the whole file. The 50 IFS perturbed members share one recorded group.
{% endfigure %}

## What July’s shortcut missed

*Prose to come. What remained after July’s readiness signal.*

For July’s readiness signal, wxopticon used HRRR pressure data files and GEFS control pgrb2a data files. On AWS, the median remaining wait was 42 seconds for HRRR through hour 18 and at least 32m 48s for GEFS through hour 384. [Part 1](/research/when-the-forecast-is-ready/) describes how wxopticon tracks readiness milestones.

{% figure "/assets/notes/forecast-readiness-part-two/aws-proxy-gaps.png", "Remaining waits after July’s readiness signal, grouped by the last required index or batch, are longest for GEFS." %}
<a href="/assets/notes/forecast-readiness-part-two/aws-proxy-gaps.png">Open full-size AWS comparison</a>. August 13–December 16, 2026 UTC. July’s readiness signal fired before HRRR was ready through hours 18 and 48 in all 502 recorded runs out of 504 scheduled. The median remaining wait through hour 48 was 40 seconds. A perturbed batch finished last in all 125 recorded GEFS runs out of 126 scheduled. The GEFS comparison starts the clock at the observed control batch, which includes indexes, so it gives a lower bound on the wait from the control data files alone. It covers GEFS through hour 384, excluding the 35-day extension’s later hours.
{% endfigure %}

## Could we have seen December 1 coming?

*Prose to come. What the archive can establish at NOAA’s first post.*

At NOAA’s first post, HRRR had zero recorded file-pair receipts against 133–147 on the prior 28 days. GFS had zero at that time on all 29 days. Without records of successful intervening scans confirming absence, the archive cannot establish when an earlier warning would have been possible.

{% figure "/assets/notes/forecast-readiness-part-two/timeline.png", "HRRR and GFS arrival milestones on December 1 compared with November 3–30, with vertical lines for NOAA’s two posts." %}
<a href="/assets/notes/forecast-readiness-part-two/timeline.png">Open full-size December 1 timeline</a>. December 1, 2026, 12 UTC runs on AWS, compared with the preceding 28 daily 12 UTC cycles. NOAA first posted at 13:39:47 UTC. At the 16:01:58 UTC update, GFS still had zero receipts against 152–232 on prior days. The first HRRR and GFS pairs were available at 14:28 and 16:59 UTC, 98 and 86 minutes after their respective medians. These milestones use recorded file availability. The counts at the advisory times use receipt times. The AWS timings cannot attribute individual delays to a cause.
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

- The comparisons use complete, directly observed runs in the December 17, 2026 snapshot of the public wxopticon archives. Reconstructed history, missing records and cycles whose archive windows were still open are excluded from the plotted comparisons. An absent record alone cannot establish a failed forecast.
- All dates and clock times are UTC. File pairs are ready at the later recorded availability time of their data and index. An hour is ready when all required pairs or virtual markers for that hour are present. Ready through an hour means continuous coverage, with every required hour up to and including it ready.
- Virtual HRRR uses native, pressure and surface markers. Subhourly files count only for the AWS HRRR comparison with July’s readiness signal, shown in “What July’s shortcut missed.” The AWS plots and replay use recorded availability. The December case compares receipt times (when wxopticon recorded a pair) with NOAA’s posting times. Subscriber delivery, decoding and individual pressure-level timing are outside these measurements.

</details>
