---
type: "Lab note"
status: "Draft"
title: "Knowing the moment a forecast is ready, part 2"
date: 2026-12-19T00:00:00Z
areas:
  - weather-product-design
summary: >-
  If a newer run misses your deadline, you may need to use an older forecast.
  Arrival timetables show when your inputs are ready and when another mirror
  could help.
---

## Latest

- [Which IFS mirror made noon?](#ifs-mirrors) For eight matched midnight 0.1° runs, AWS had every step through day 15 by noon UTC eight times, reconstructed Azure five, and GCS zero.
- [Would 0.25° get you started sooner?](#ifs-resolutions) In 55 eligible reconstructed Azure pairs, it finished 3 hours 15 minutes sooner at the median. Across 22 AWS and GCS pairs, the GCS lag grew with the horizon. At day 15, even the slower 0.25° copy beat the faster 0.1° copy by a median of 97 minutes.
- [When both AIFS Single mirrors slowed](#aifs-three-weeks), AWS and GCS each went from 28 of 28 full runs within six hours of initialization to zero, then back to 27. The slowdown coincided with the 0.1° IFS ENS opening.
- [GFS’s last dot can be early](#gfs-end). In 13 of 24 archived AWS runs, hour 384 was ready before the full set. Ten still had at least five minutes to wait. [Earlier hours fell behind later ones](#gfs-00-18) more often at 00 than at 18 UTC in this sample. The full-run summary comparison includes 29 pairs.
- [HRRR surface or full?](#hrrr-full-surface) At 110 minutes after initialization, AWS had all surface inputs in 80 of 120 November runs and the full set in 46. NOMADS lists to the minute.
- [GEFS day 16 or day 35?](#gefs-long) Finishing the extension took over 20 more hours on both sources in all eight midnight pairs. The source timestamp and the monitor’s receipt can straddle a deadline. A [separate August run](#gefs-batches) shows about 30 minutes between the control and perturbed day-16 batch dots.
- [RRFS snapshot or animation?](#rrfs-members) In 50 of 246 complete runs, all six members had a later hour at least five minutes before an earlier one. In the [crossing and stall examples](#rrfs-detail), member order flips between two hours, and continuous coverage stalls at hour 21 for 104 minutes on a slower run.
- [Which AIFS ENS feed finished every 2 m temperature marker first?](#aifs-ens-markers) The restricted preschedule preview did in all 14 summary pairs, 12 of them corroborated by the archives. The public feed showed the first single-group marker in eight archived pairs.
- [One December 1 disruption](#december-1) put AWS’s HRRR and GFS finish times about 105 minutes behind their November 22 counterparts.
- [Which forecast had lower temperature error?](#temperature-replay) At a 24-hour deadline over 20 valid days and 2,605 stations, GFS had lower RMSE using whole-product clocks. GEFS led using its ten-day feed clock with the same forecast values.

## Which IFS mirror should I check first?

<p id="ifs-bucket-question">Which mirror can get your 15-day forecast job started by noon UTC?</p>

<figure id="ifs-mirrors" style="margin-top: 1rem;">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/ifs-mirrors-narrow.png" width="750" height="1394">
<img src="/assets/notes/forecast-readiness-part-two/ifs-mirrors.png" width="1560" height="1368" alt="Three paths descend from forecast hour 0 to 360. At every step AWS is earliest, followed by reconstructed Azure times and then GCS. Azure’s reconstructed completion is 10:59 UTC. The GCS path repeatedly folds left as later forecast steps arrive ahead of earlier ones.">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/ifs-mirrors.png">Open full-size IFS railway graph</a>. IFS ENS 0.1°, December 11, 2026, 00 UTC. Each dot marks when all eight required objects (data files and indexes) for one forecast step were ready. On Google Cloud Storage (GCS), hour 108 was ready nearly 11 minutes before hour 105. Azure’s reconstructed times use Last-Modified timestamps from surviving blobs.</figcaption>
</figure>

We'd check AWS first. Between December 8 and 17, 2026, it had the midnight IFS ENS 0.1° run through hour 360 by noon on all eight days with usable Azure timestamps. Azure made it on five of eight by our reconstructed estimates, and Google Cloud Storage (GCS) on zero of eight. Same model, three delivery routes. For the December 11 run above, hour 360 finished the run on all three mirrors. That happened at 10:02 UTC on AWS, a reconstructed 10:59 UTC on Azure, and 13:21 UTC on GCS. That was Azure's earliest reconstructed finish among the eight midnight runs.

We read these timetables from hour 0 down. The top and bottom show the same UTC clock, and the lines join forecast steps in forecast-hour order. The IFS steps are three hours apart through hour 144 and six hours apart after that. A steep line covers a lot of forecast hours in a little clock time. Look at the bends on the GCS line. Every time it folds left, a later step beat an earlier one. The rightmost dot among the steps you need gives you the recorded or reconstructed time for the full set.

<figure id="ifs-resolutions">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/ifs-resolutions-narrow.png" width="750" height="1582">
<img src="/assets/notes/forecast-readiness-part-two/ifs-resolutions.png" width="1560" height="1534" alt="Six labeled paths show UTC times from forecast hour 0 to 360. All three solid 0.25° paths lie to the left of all three dashed 0.1° paths. Within each resolution AWS is earliest, reconstructed Azure times are next and GCS is last. Azure’s reconstructed completions are 07:57 UTC at 0.25° and 10:59 UTC at 0.1°. The paths fold left where a later forecast hour has an earlier time.">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/ifs-resolutions.png">Open full-size IFS ENS resolution comparison</a>. Each dot marks when the last required GRIB2 file or index was ready for one forecast step of the December 11, 2026, 00 UTC IFS ENS run. All three 0.25° paths were earlier than all three 0.1° paths at every matched step. Hour 360 has the latest time on all six paths. At 0.25° that was 07:46 UTC on AWS, a reconstructed 07:57 UTC on Azure, and 08:24 UTC on GCS. At 0.1° it was 10:02, a reconstructed 10:59, and 13:21 UTC, respectively. For the Azure paths labeled “estimate,” we reconstructed each step from the latest Last-Modified time on its surviving blobs.</figcaption>
</figure>

AWS had all the 0.25° steps by 08 UTC that day. None of the 0.1° mirrors had the full set yet. That's before download and processing. The two products use different file layouts, with four required objects per step at 0.25° and eight at 0.1°, including indexes. This run's timing leaves open why the clocks differ and whether the fields your job needs are interchangeable.

We checked AWS and GCS at both resolutions across 22 matched 00 and 12 UTC runs from December 8–18, 2026. At each of six checkpoints (hours 0, 24, 72, 144, 240 and 360), both 0.25° copies had all their steps before either 0.1° copy did. The GCS lag behind AWS grew at each checkpoint in every run, at both resolutions. Through day 15, the slower 0.25° copy beat the faster 0.1° copy by a median of 97 minutes.

On Azure, we could compare 55 eligible pairs from 60 scheduled 00 and 12 UTC initializations from November 19 through December 18, 2026. The full 15-day 0.25° run finished before the 0.1° run in all 55 pairs, by a median of 3 hours 15 minutes. If either resolution works for your job on Azure, we'd check 0.25° first.

In [Part 1](/research/when-the-forecast-is-ready/) we introduced wxopticon, which watches for forecast arrivals and records milestones as runs fill in. A milestone for one variable can tell you when that variable showed up. A job waiting on several fields, their indexes, or a set of ensemble members has to wait for its own last input. The next timetable shows how easy it is to look at the wrong dot.

## Can the RRFS animation start yet?

At 02:15 UTC we want to publish a six-member RRFS animation from hour 0 through hour 16. The hour-16 row looks promising.

<figure id="rrfs-members" style="margin-top: 1rem;">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/rrfs-members-narrow.png" width="750" height="1288">
<img src="/assets/notes/forecast-readiness-part-two/rrfs-members.png" width="1560" height="1312" alt="Six paths show when each RRFS member had the inputs for each forecast hour. Member 0’s hour 14 dot is to the right of its hour 16 dot. Member 0 and member 1 cross between hours 18 and 19.">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/rrfs-members.png">Open full-size RRFS railway graph</a>. RRFS on AWS, November 10, 2026, 00 UTC, showing forecast hours 0–24. Each dot marks when one member had both data files and both indexes for that hour. Member 1 leads member 0 at hour 18 and trails it at hour 19. The crossing shows that change in order between the two measured hours.</figcaption>
</figure>

Every member had its hour-16 files and indexes by 02:14:38 UTC. If an hour-16 snapshot would do, its inputs were ready by 02:15. For the animation, follow member 0 back up to hour 14. Its last index arrived at 02:15:51 UTC, 73 seconds after the snapshot inputs were ready. That's the difference between *hour 16* and *through hour 16*. Either way, leave yourself time to fetch the data and draw the frames.

[Open the interactive RRFS arrival replay](/assets/notes/forecast-readiness-part-two/rrfs-arrivals.html) to watch the six members fill in. Try the slower run and see how long coverage stalls at hour 21 (104 minutes).

## Can switching mirrors rescue AIFS?

On October 20, 2026, the very first forecast step of the 06 UTC AIFS Single run came in last. Hour 0 arrived after 16:25 UTC on both AWS and GCS. If your noon update needed every step through hour 360, a mirror switch would still leave you waiting. We'd keep the previous complete run handy, check that it covers the times we need, and label the run we used.

The slowdown appeared on both mirrors around the time [ECMWF opened 0.1° IFS ENS](https://www.ecmwf.int/en/forecasts/datasets/open-data). The timing alone leaves any connection between the two events uncertain. In the week before October 20, all 28 runs landed within six hours of initialization on each mirror. The following week it was zero, and the week after that it was 27 of 28. The two mirrors moved together in this stretch. When they move on different clocks, the deadline tells us whether switching helps.

## Does the HRRR mirror matter?

On November 2, 2026, NOMADS listed the full midnight CONUS 48-hour HRRR run at 01:47 UTC. AWS was still waiting on a pressure index for an earlier forecast hour and finished shortly before 01:53. If your job needed to start reading the whole run at 01:50, NOMADS had the inputs. At 02:00, either route had the set. If you needed only surface files and their indexes, both were ready in the 01:47 minute. The NOMADS listing has minute precision, so we can't order those two surface times.

NOMADS finished the whole set first in all 120 matched November runs, with a recorded median advantage of 5 minutes 35 seconds. Both made the two-hour cutoff every time. Our earlier HRRR readiness check watched only 2 m temperature in the surface files, so it couldn't see that late pressure index. For an AWS job that also needs pressure fields, we'd watch the AWS files and indexes the job reads.

## Do you need GEFS through day 16 or 35?

GEFS gives us a good reason to start before an entire run finishes. For the eight midnight runs from December 10–17, 2026, the day-16 portion was ready by 06:40 UTC on both NOMADS and AWS, going by the source timestamps. The day-35 extension was a different story. By 03:30 UTC the next morning, NOMADS had it eight times and AWS twice. For the December 14 run, that last batch landed at 03:08 UTC the next morning on NOMADS and around 03:54 UTC on AWS. If our cutoff is 03:30 and the extension is still filling in, we can publish the shorter outlook and say how far it goes.

The 06:40 cutoff shows another little trap. wxopticon had received the last day-16 batch by then on all eight NOMADS runs and six AWS runs. On December 14, the last AWS batch was stamped 06:39:39 UTC and wxopticon received it at 06:40:01.645 UTC. The source clock tells us when the source stamped the input, and the receipt clock tells us when the monitor saw it. Our job has its own usable time, after any download and processing. If a few seconds matter, budget for all three.

## Can GFS meet a tight cutoff?

At 05:25 UTC on December 14, 2026, you could have found the midnight GFS run on either mirror. To compare forecasts through hour 384 using both pressure file families and their indexes, you'd still have been waiting on AWS. NOMADS completed that set at 05:13 UTC and AWS at about 05:29.

We checked that five-hour-and-25-minute cutoff on 29 paired runs from December 11 at 18 UTC through December 18 at 18 UTC. NOMADS made it 29 times and AWS 21. The recorded median difference was only 169 seconds, but the recorded gap was over ten minutes on 12 of 29 runs. NOMADS records times to the minute. The median gives you a typical wait. The cutoff count tells you how often it would have worked in this sample.

## Which AIFS ENS feed finishes first?

What if we picked a feed based on who showed the first sign of life? On December 14, 2026, the [public AIFS ENS virtual feed](/catalog/ecmwf-aifs-ens-forecast-virtual/), which references ECMWF's open-data files, showed its first midnight-run marker around 05:56 UTC. That was about a minute and a half ahead of the [restricted preschedule preview](/updates/2026-11-20/). Virtual opened with control at hours 42, 48, 66 and 72. Preschedule opened with control at hour 0. About four seconds after its first marker, at 05:57:18 UTC, it had both groups at hour 0. Virtual reached that same point at 06:05:16 UTC.

For a 15-day temperature outlook that uses both the control and perturbed groups, we'd look for all 122 temperature markers. Preschedule reached that milestone at 06:01 UTC and virtual at 06:42. Across 14 paired 00 and 12 UTC runs from December 12–18, virtual showed the first marker earlier eight times. Preschedule showed the last marker earlier all 14 times and always made a six-hour-and-15-minute cutoff. Virtual missed that cutoff every time. These are clocks for 2 m temperature references. Download and readiness for other variables are separate questions. If virtual is your route, leave more time or check whether a previous run covers your outlook.

## How much forecast skill is left?

The GEFS source clocks showed how long the extension could keep us waiting. We wanted to see what waiting for an entire dataset might cost in forecast skill, even for a next-day outlook. For each target time we set a common deadline and picked the newest run of each model that covered the target and counted as ready by the cutoff. An older run has to forecast farther out to reach the very same target.

Take midnight UTC on November 27, 2026, for midnight UTC on November 28. If every run were ready at initialization, we'd use a 24-hour forecast from both GFS and the 31-member GEFS mean. If we wait for the complete GFS and 35-day GEFS datasets used by the scorecard, we'd pick the November 26 18 UTC GFS run for a 30-hour forecast and the November 25 00 UTC GEFS run for a 72-hour forecast. Use the [ten-day virtual GEFS feed](/catalog/noaa-gefs-forecast-10-day-0-25-degree-virtual/) to set GEFS arrival times, while keeping GFS on its whole-product clock. We still score the same archived values and choose from the same pool of 30 midnight GEFS runs. The newer November 26 00 UTC GEFS run now qualifies, giving us a 48-hour forecast for the same target.

That's one choice on one date. When we replayed the same decision across 20 valid days, changing the arrival clock changed which model had lower temperature error. Using whole-product arrival times at the 24-hour deadline raised station-average temperature RMSE from 2.42 to 2.62 °C for GEFS and from 2.45 to 2.49 °C for GFS.

<figure id="temperature-replay">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/scorecard-temperature-narrow.png" width="678" height="1128">
<img src="/assets/notes/forecast-readiness-part-two/scorecard-temperature.png" width="1560" height="796" alt="GFS and GEFS temperature RMSE in degrees Celsius by availability assumption at a 24-hour deadline. Valid dates are November 18–December 7, 2026 UTC, at 2,605 US stations. Lower RMSE is better. With immediate availability, GEFS is lower, 2.424 to 2.448. For whole scored products, GFS is lower, 2.494 to 2.620. With the GEFS ten-day clock, GEFS is lower, 2.447 to 2.494. Median GFS and GEFS forecast leads are 25.5 and 34.5 hours, 33 and 67.5 hours, and 33 and 40.5 hours, respectively.">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/scorecard-temperature.png">Open full-size temperature error comparison</a>. We replayed a decision made 24 hours before each valid time at 2,605 US stations from November 18 through December 7, 2026 UTC. Lower temperature RMSE is better. GEFS had lower temperature error with immediate availability. GFS led when we used the arrival times of both whole scored products. Using the ten-day arrival clock for GEFS put it back ahead, while GFS kept its whole-product clock. All three scenarios use the same forecast archive. Median forecast lead is the time from initialization to valid time.</figcaption>
</figure>

We saw the same temperature ranking changes at 72 hours. The rain winner stayed the same under the different clocks at each deadline we tested. This was a short experiment alongside the [live US scorecard](/scorecard/). It leaves two questions for a longer test. Do the feeds give us identical values? And how much time does each route need before the data is actually usable? Our replay used the same archived values throughout and left out download and processing time. We'd want more dates and a record of when each job's inputs were usable, so we could see how consistently those small differences hold up.

For your next forecast job, work backward from when you need the result. Leave room to fetch and process the data, then check for the last input your job actually needs. That tells you when to use the newer run, when to keep the older one, and when a different route could buy back some forecast time. Check the [live pipeline](/status/pipeline/) for arrival times on the feeds your job uses.

[Part 1](/research/when-the-forecast-is-ready/) · [Methods and exclusions](#methods-and-exclusions)

<details>
<summary>Timetable comparisons</summary>

<figure>
<img src="/assets/notes/forecast-readiness-part-two/rrfs-comparison.png" width="2556" height="2502" alt="Six RRFS member paths compare the run nearest median completion with the run nearest 95th-percentile completion, whose continuous coverage stalls at hour 21." loading="lazy">
<figcaption><a href="/assets/notes/forecast-readiness-part-two/rrfs-comparison.png">Open full-size six-member RRFS comparison</a>. RRFS on AWS. The November 10, 2026, run at 00 UTC was nearest the median completion time. The December 7, 2026, run at 18 UTC was nearest the 95th-percentile completion time. Both panels use the same forecast-hour and elapsed-time scales. The stair-step line shows how far all six members had both file pairs without a gap.</figcaption>
</figure>

<figure id="december-1">
<img src="/assets/notes/forecast-readiness-part-two/december-1.png" width="2556" height="2394" alt="The December 1 HRRR and GFS paths start later and finish about 105 minutes after their November 22 counterparts." loading="lazy">
<figcaption><a href="/assets/notes/forecast-readiness-part-two/december-1.png">Open full-size December 1 timetable</a>. The December 1 and November 22 12 UTC cycles on AWS. November 22 was the cycle closest to the prior 28 days’ median first and last pair times across both products. NOAA reported a production disruption on December 1, and the plotted times are AWS source timestamps for complete file-and-index pairs.</figcaption>
</figure>

<figure id="gefs-batches">
<img src="/assets/notes/forecast-readiness-part-two/gefs-batches.png" width="2556" height="1745" alt="The GEFS control batch reaches hour 384 about 30 minutes before the combined perturbed batch." loading="lazy">
<figcaption><a href="/assets/notes/forecast-readiness-part-two/gefs-batches.png">Open full-size GEFS batch timetable</a>. GEFS on AWS, August 13, 2026, 00 UTC. Each dot uses the later of two 0.5° batch records, including index evidence. The grouped records show batch timing only.</figcaption>
</figure>

</details>

## Railway gallery

<details>
<summary>IFS ENS mirror views</summary>

<figure id="ifs-cumulative">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/ifs-cumulative-narrow.png" width="750" height="1060">
<img src="/assets/notes/forecast-readiness-part-two/ifs-cumulative.png" width="1300" height="1030" alt="At six forecast horizons on December 11, AWS completes each horizon first, followed by reconstructed Azure times and then GCS. The separation is widest at day 15." loading="lazy">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/ifs-cumulative.png">Open full-size IFS ENS cumulative timetable</a>. IFS ENS 0.1° on AWS, Azure and GCS, December 11, 2026, 00 UTC. Each marker is the latest required time through one of six forecast hours, from hour 0 through 360. The Azure markers are reconstructed from surviving blobs’ Last-Modified times.</figcaption>
</figure>

<figure id="ifs-mirrors-alternate">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/ifs-01-mirror-steps-narrow.png" width="750" height="1352">
<img src="/assets/notes/forecast-readiness-part-two/ifs-01-mirror-steps.png" width="1560" height="1280" alt="Eighty-five forecast steps per mirror trace the December 11 run, with AWS first, reconstructed Azure in the middle and GCS last. The GCS curve doubles back at several steps." loading="lazy">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/ifs-01-mirror-steps.png">Open full-size alternate IFS ENS three-mirror timetable</a>. Another view of IFS ENS 0.1°, December 11, 2026, 00 UTC, with four data files and four indexes per step. AWS and GCS use recorded source clocks. Azure uses a reconstruction from surviving blobs’ Last-Modified times. The full set ended at hour 360 on all three routes, at 10:02:04, 10:58:43 (reconstructed) and 13:21:16 UTC, respectively.</figcaption>
</figure>

</details>

<details>
<summary>RRFS member order and continuous coverage</summary>

<figure id="rrfs-detail">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/rrfs-detail-narrow.png" width="750" height="1508">
<img src="/assets/notes/forecast-readiness-part-two/rrfs-detail.png" width="1300" height="1508" alt="Member 1 is ahead of member 0 at hour 18, then behind at hour 19. In the second run, continuous coverage stays at hour 21 for about 104 minutes, then jumps to 30 when hour 22 completes." loading="lazy">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/rrfs-detail.png">Open full-size RRFS crossing and coverage-stall detail</a>. RRFS on AWS, November 10 at 00 UTC and December 7 at 18 UTC, 2026. In the first run, members 0 and 1 trade places between hours 18 and 19. In the second, continuous coverage stays at hour 21 for 1 hour 43 minutes 56 seconds. At the end of that wait, member 2’s hour-22 pressure data arrives three seconds before its index. Hour 24 finished 1 hour 38 minutes 53 seconds before continuous coverage reached it, the longest such wait in that run. Across 246 complete runs from October 16 to December 16, 50 had a later hour ready at least five minutes ahead of the full set through that hour.</figcaption>
</figure>

<figure id="rrfs-members-alternate">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/rrfs-member-order-narrow.png" width="750" height="1352">
<img src="/assets/notes/forecast-readiness-part-two/rrfs-member-order.png" width="1560" height="1252" alt="Six paths show the first 24 forecast hours. Member 0’s hour 14 arrives 73 seconds after its hour 16, even though all five other members already have hour 14." loading="lazy">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/rrfs-member-order.png">Open full-size alternate RRFS member timetable</a>. Another view of RRFS on AWS, November 10, 2026, 00 UTC. A dot requires both data files and both indexes for one member and hour. All six members had hour 16 at 02:14:38 UTC. The last missing index for hour 14 held up the full set through hour 16 until 02:15:51 UTC.</figcaption>
</figure>

<figure id="rrfs-two-runs-alternate">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/rrfs-two-runs-narrow.png" width="750" height="2462">
<img src="/assets/notes/forecast-readiness-part-two/rrfs-two-runs.png" width="1560" height="1252" alt="Two six-member runs share the same elapsed clock. Many later hours finish before the slow run’s late member 2 input at hour 22." loading="lazy">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/rrfs-two-runs.png">Open full-size alternate RRFS 60-hour comparison</a>. RRFS on AWS, November 10 at 00 UTC and December 7 at 18 UTC, 2026. These runs were nearest the sample’s median and 95th-percentile full completion times. This view shows all 61 steps per member on the same elapsed scale. All six members were complete through hour 60 at +3:29:23 and +3:45:37, respectively.</figcaption>
</figure>

</details>

<details>
<summary>AIFS Single before, during and after the slowdown</summary>

<figure id="aifs-three-weeks">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/aifs-single-three-weeks-narrow.png" width="750" height="3512">
<img src="/assets/notes/forecast-readiness-part-two/aifs-single-three-weeks.png" width="1560" height="2346" alt="The middle week takes longer along the forecast horizon on both AWS and GCS. The first and third weeks nearly overlap." loading="lazy">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/aifs-single-three-weeks.png">Open full-size three-week AIFS Single timetable</a>. AIFS Single on AWS and GCS, three weeks starting October 13, 20 and 27, 2026 at 06 UTC. Each line shows 61 per-step medians from 28 matched runs in one week, with shading for the middle half of the sample. Measured within each run and then summarized, the median gap between the hour-0 and hour-360 dots was about 2½, 109 and 2 minutes on both mirrors.</figcaption>
</figure>

<figure id="aifs-slowdown">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/aifs-single-october-narrow.png" width="750" height="2446">
<img src="/assets/notes/forecast-readiness-part-two/aifs-single-october.png" width="1560" height="1280" alt="Before October 20 the AWS and GCS median steps arrive closely bunched. The next week the dots spread out over nearly two hours and both curves finish later." loading="lazy">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/aifs-single-october.png">Open full-size AIFS Single slowdown timetable</a>. AIFS Single on the two public mirrors in the weeks beginning October 13 and October 20, 2026 at 06 UTC, 28 pairs per week. Each dot is a median for one forecast step. Calculating the finish separately for each run gives whole-run medians of about 5 hours 32 minutes before the slowdown and 7 hours 34 minutes during it on both mirrors.</figcaption>
</figure>

<figure id="aifs-recovery">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/aifs-single-later-weeks-narrow.png" width="750" height="2446">
<img src="/assets/notes/forecast-readiness-part-two/aifs-single-later-weeks.png" width="1560" height="1280" alt="On each mirror, the step medians bunch together and the latest of them is about two hours earlier in the week starting October 27." loading="lazy">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/aifs-single-later-weeks.png">Open full-size AIFS Single recovery timetable</a>. AIFS Single on AWS and GCS in the weeks starting October 20 and October 27, 2026 at 06 UTC, 28 paired runs per week. Each point is a per-step median. The separately measured count of whole runs ready within six hours rose from zero to 27 on each mirror.</figcaption>
</figure>

</details>

<details>
<summary>GFS forecast-hour order and the full set</summary>

<figure id="gfs-end">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/gfs-hours-360-384-narrow.png" width="750" height="2418">
<img src="/assets/notes/forecast-readiness-part-two/gfs-hours-360-384.png" width="1560" height="1252" alt="AWS hour 384 on December 13 is ready at 05:14:24 UTC but hour 381 is later at 05:28:42. On December 14, hour 384 is the rightmost dot." loading="lazy">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/gfs-hours-360-384.png">Open full-size GFS final 24 forecast hours</a>. GFS on NOMADS and AWS, December 13 and 14, 2026, 00 UTC, forecast hours 360–384. On AWS on December 13, the hour-381 index finished about 14 minutes 18 seconds after hour 384. On December 14, hour 384 finished the set on AWS. In the 24 archive-backed pairs, all 13 AWS runs with a positive wait still needed an index for an earlier hour. Five other pairs are covered by the whole-run summary alone.</figcaption>
</figure>

<figure id="gfs-00-18">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/gfs-dec15-00z-18z-narrow.png" width="750" height="2418">
<img src="/assets/notes/forecast-readiness-part-two/gfs-dec15-00z-18z.png" width="1560" height="1252" alt="The AWS path doubles back more times on the December 15 midnight run than the 18 UTC run. The NOMADS paths are smoother." loading="lazy">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/gfs-dec15-00z-18z.png">Open full-size GFS midnight and 18 UTC timetable</a>. GFS on NOMADS and AWS, December 15, 2026, 00 and 18 UTC. In the 24 archive-backed pairs, six per cycle, the AWS median count of adjacent steps where the earlier hour trailed the next by more than 10 minutes was 27½ at 00 UTC and 6½ at 18 UTC. The count was higher at midnight on all five dates with both cycles. These are reversals between adjacent steps, and several can share the same delay.</figcaption>
</figure>

<figure id="gfs-dec14">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/gfs-dec14-narrow.png" width="750" height="1352">
<img src="/assets/notes/forecast-readiness-part-two/gfs-dec14.png" width="1560" height="1252" alt="On AWS, hour 123 arrives almost 14 minutes before hour 120, and hour 384 finishes the full set." loading="lazy">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/gfs-dec14.png">Open full-size December 14 GFS timetable</a>. GFS on NOMADS and AWS, December 14, 2026, 00 UTC. A step requires both pressure GRIB families and their indexes. On NOMADS, hours 381 and 384 share the final listing minute at 05:13 UTC. On AWS, hour 384 finished the full set at 05:29:08 UTC.</figcaption>
</figure>

<figure id="gfs-dec15-midday">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/gfs-dec15-12z-narrow.png" width="750" height="1352">
<img src="/assets/notes/forecast-readiness-part-two/gfs-dec15-12z.png" width="1560" height="1252" alt="Two paths trace completion by forecast hour from 0 to 384. The AWS path folds back when later hours arrive before earlier ones." loading="lazy">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/gfs-dec15-12z.png">Open full-size December 15 midday GFS timetable</a>. GFS on NOMADS and AWS, December 15, 2026, 12 UTC. Each dot requires the data and index from both 0.25° pressure file families for that forecast hour. Clock times are UTC, with NOMADS at listing-minute precision. The AWS hour-384 dot was recorded at 17:14:47 UTC.</figcaption>
</figure>

<figure id="gfs-step-medians">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/gfs-paired-december-narrow.png" width="750" height="1380">
<img src="/assets/notes/forecast-readiness-part-two/gfs-paired-december.png" width="1560" height="1280" alt="Median forecast-step times for NOMADS and AWS across 24 paired runs. The median AWS hour-384 dot falls only a few minutes to the right of the NOMADS dot." loading="lazy">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/gfs-paired-december.png">Open full-size GFS paired-period step medians</a>. GFS on NOMADS and AWS, 24 archive-backed pairs from December 11 at 18 UTC through December 17 at 12 UTC, 2026. Each dot is the median time for one step and the shading spans the middle half of the sample. The separately calculated median of the 24 paired whole-run gaps was about 8 minutes 29 seconds.</figcaption>
</figure>

</details>

<details>
<summary>HRRR surface inputs and GEFS horizons</summary>

<figure id="hrrr-full-surface">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/hrrr-full-surface-narrow.png" width="750" height="2390">
<img src="/assets/notes/forecast-readiness-part-two/hrrr-full-surface.png" width="1560" height="1252" alt="On AWS the surface inputs finish at 01:47:56 UTC. A pressure index for hour 44 keeps the full set waiting until 01:52:52. Both NOMADS sets are listed at 01:47." loading="lazy">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/hrrr-full-surface.png">Open full-size HRRR surface and full-input comparison</a>. HRRR CONUS on NOMADS and AWS, November 2, 2026, 00 UTC. Both panels show hours 0–48 on the same clock. The surface set needs the surface GRIB and index. The full set also needs native, pressure and applicable subhourly files and indexes. The NOMADS surface listing and the AWS surface time fall in the same minute, leaving their order unresolved.</figcaption>
</figure>

<figure id="gefs-long">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/gefs-day-35-narrow.png" width="750" height="1380">
<img src="/assets/notes/forecast-readiness-part-two/gefs-day-35.png" width="1560" height="1324" alt="Both sources reach day 16 on the morning of December 14. The next plotted step is after midnight, and the day-35 set finishes after 03 UTC on December 15." loading="lazy">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/gefs-day-35.png">Open full-size GEFS day-16 and day-35 timetable</a>. GEFS on NOMADS and AWS, December 14, 2026, 00 UTC. Dots show complete batches for one step and include index evidence. The day-16 source clocks read 06:31 and 06:39:39 UTC, respectively. The monitor received the last AWS day-16 batch at 06:40:01.645. On December 15 the AWS hour-840 dot reads 03:53:27 UTC, three seconds before hour 798 completed the day-35 set.</figcaption>
</figure>

</details>

<details>
<summary>AIFS ENS temperature marker arrivals</summary>

<figure id="aifs-ens-markers">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/aifs-ens-temperature-markers-narrow.png" width="750" height="1352">
<img src="/assets/notes/forecast-readiness-part-two/aifs-ens-temperature-markers.png" width="1560" height="1252" alt="The restricted preview completes the required temperature marker sequence around 06:01 UTC. The public virtual feed completes it around 06:42 UTC." loading="lazy">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/aifs-ens-temperature-markers.png">Open full-size AIFS ENS temperature marker timetable</a>. AIFS ENS, December 14, 2026, 00 UTC. The public virtual feed had the first individual marker, at about 05:56 UTC. The plot only shows steps with both control and perturbed groups’ 2 m temperature markers. The first complete step was hour 0 on the restricted preview at 05:57:18 UTC. The restricted preview completed the sequence first, at about 06:01 UTC on hour 306. The public feed completed at about 06:42 UTC. The preview requires access, and the clocks describe the monitored temperature markers.</figcaption>
</figure>

</details>

<details id="methods-and-exclusions" open>
<summary>Methods and exclusions</summary>

- **IFS ENS.** The per-step IFS charts use the December 11 midnight run, with 85 matched forecast steps per series. The six-stop view takes the latest required step time through each checkpoint in the same 0.1° run. The AWS and GCS dots use directly recorded file and index times from the wxopticon archives. The 0.25° product uses two combined GRIB2 files and their indexes per step. The 0.1° product uses separate pressure and surface GRIB2 files and indexes for the control and perturbed groups. For the AWS and GCS resolution comparison, we matched 22 runs initialized from December 8 at 00 UTC through December 18 at 12 UTC across the December 17 and 19 wxopticon summaries, counting overlapping records once. The summaries give milestone times without per-file provenance, and the sample includes the eight midnight runs from the noon comparison. We captured the 0.1° Azure listing on December 18 and the 0.25° listing on December 19 (UTC). Each Azure dot uses the latest Last-Modified time among the blobs still listed for that step. The separate Azure scan on December 19 UTC gives one reconstructed completion time per run and agrees with both December 11 endpoints.
- **Azure exclusions.** We kept whole runs with all required objects and matching Creation-Time and Last-Modified on each blob. Any changed timestamp excluded the run, even if the last timestamp stayed the same. The noon comparison uses unrounded completion times and drops December 14 and 16 from all three mirrors. Its AWS and GCS milestones come from the December 17 wxopticon summary, which has no per-file provenance. The resolution comparison drops five initializations where one or both Azure copies had changed timestamps, then takes the median of the within-pair gaps. These estimates describe surviving copies. We didn't open the GRIB2 files. The metadata leaves it unclear when a copy first became visible or readable.
- **AIFS Single and HRRR.** The public wxopticon arrival archive gives directly observed times for required files and indexes on each mirror. AIFS Single counts 61 forecast steps at six-hour intervals. The three one-week windows start at 06 UTC on October 13, 20 and 27, with the last ending just before 06 UTC on November 3. The HRRR sample matches the 120 complete runs initialized November 1–30, with 332 files and indexes per mirror per run across native, pressure, surface and subhourly data. The surface comparison uses only surface files and their indexes. NOMADS’s minute precision limits the measured lead and leaves the order unresolved for arrivals in the same minute.
- **GEFS, GFS and AIFS ENS.** We matched complete runs by initialization time in the December 19, 2026 wxopticon summary. GEFS uses its through-day-16 and through-day-35 completion times based on grouped batch records (1,342 for the full run), and GFS uses its full 836-file-and-index set. NOMADS records times to the minute, which limits the precision of the measured gaps. Five GFS pairs and two AIFS ENS pairs come from the summary alone. The 24 archive-corroborated GFS pairs had a recorded median gap of 8 minutes 29 seconds. For AIFS ENS, the summary tracks 122 store markers for 2 m temperature, one for each forecast step and ensemble group. The summary can include backfilled records and gives no timing for other variables in these feeds.
- **RRFS and supplementary timetables.** The AWS charts and replay use recorded wxopticon availability for the runs dated in their captions. A pair is ready when both the file and its index are present. Readiness through an hour requires all inputs up to and including that hour. The supplementary GEFS plot uses grouped batch records. These timestamps describe recorded availability. Download, decoding and notification delivery are outside the measurements.
- **Deadline replay.** We used 120 GFS and 30 GEFS initializations from November 8–December 7, 2026, and 20 interior valid dates (November 18–December 7 UTC). The 24-hour temperature comparison matched 405,336 forecast–observation pairs across 160 valid times and 2,605 US stations, using exact-time ASOS observations. We compute root mean square error (RMSE) at each station, then average those errors with equal station weights. The rain comparison uses equitable threat scores and common six-hour observations, requiring all six hourly ASOS rates and excluding stations with undefined scores. Both comparisons use matched cases across models and timing assumptions, with missing observations or forecast values left out. The whole-product clocks use final temperature markers as a proxy for readiness of both fields. The ten-day GEFS clock checks for markers through the required lead, including steps needed for the rain interval. The replay holds the forecast archive fixed across clocks and uses raw forecasts.

</details>
