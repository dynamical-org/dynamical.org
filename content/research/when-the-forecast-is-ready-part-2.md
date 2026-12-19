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

<p id="ifs-bucket-question">Which mirror can get your 15-day forecast job started by noon UTC?</p>

<figure style="margin-top: 1rem;">
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/ifs-mirrors-narrow.png" width="750" height="1394">
<img src="/assets/notes/forecast-readiness-part-two/ifs-mirrors.png" width="1560" height="1368" alt="Three paths descend from forecast hour 0 to 360. At every step AWS is earliest, followed by reconstructed Azure times and then GCS. Azure’s reconstructed completion is 10:59 UTC. The GCS path repeatedly folds left as later forecast steps arrive ahead of earlier ones.">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/ifs-mirrors.png">Open full-size IFS railway graph</a>. IFS ENS 0.1°, December 11, 2026, 00 UTC. Each dot marks when all eight required objects (data files and indexes) for one forecast step were ready. On Google Cloud Storage (GCS), hour 108 was ready nearly 11 minutes before hour 105. Azure’s reconstructed times use Last-Modified timestamps from surviving blobs.</figcaption>
</figure>

## Which IFS mirror should I check first?

We'd check AWS first. Between December 8 and 17, 2026, it had the midnight IFS ENS 0.1° run through hour 360 by noon on all eight days with usable Azure timestamps. Azure made it on five of eight by our reconstructed estimates, and Google Cloud Storage (GCS) on zero of eight. Same model, three delivery routes. For the December 11 run above, hour 360 finished the run on all three mirrors. That happened at 10:02 UTC on AWS, a reconstructed 10:59 UTC on Azure, and 13:21 UTC on GCS. That was Azure's earliest reconstructed finish among the eight midnight runs.

We read these timetables from hour 0 down. The top and bottom show the same UTC clock, and the lines join forecast steps in forecast-hour order. The IFS steps are three hours apart through hour 144 and six hours apart after that. A steep line covers a lot of forecast hours in a little clock time. Look at the bends on the GCS line. Every time it folds left, a later step beat an earlier one. The rightmost dot among the steps you need gives you the recorded or reconstructed time for the full set.

<figure>
<picture>
<source media="(max-width: 600px)" srcset="/assets/notes/forecast-readiness-part-two/ifs-resolutions-narrow.png" width="750" height="1582">
<img src="/assets/notes/forecast-readiness-part-two/ifs-resolutions.png" width="1560" height="1534" alt="Six labeled paths show UTC times from forecast hour 0 to 360. All three solid 0.25° paths lie to the left of all three dashed 0.1° paths. Within each resolution AWS is earliest, reconstructed Azure times are next and GCS is last. Azure’s reconstructed completions are 07:57 UTC at 0.25° and 10:59 UTC at 0.1°. The paths fold left where a later forecast hour has an earlier time.">
</picture>
<figcaption><a href="/assets/notes/forecast-readiness-part-two/ifs-resolutions.png">Open full-size IFS ENS resolution comparison</a>. Each dot marks when the last required GRIB2 file or index was ready for one forecast step of the December 11, 2026, 00 UTC IFS ENS run. All three 0.25° paths were earlier than all three 0.1° paths at every matched step. Hour 360 has the latest time on all six paths. At 0.25° that was 07:46 UTC on AWS, a reconstructed 07:57 UTC on Azure, and 08:24 UTC on GCS. At 0.1° it was 10:02, a reconstructed 10:59, and 13:21 UTC, respectively. For the Azure paths labeled “estimate,” we reconstructed each step from the latest Last-Modified time on its surviving blobs.</figcaption>
</figure>

AWS had all the 0.25° steps by 08 UTC that day. None of the 0.1° mirrors had the full set yet. That's before download and processing. The two products use different file layouts, with four required objects per step at 0.25° and eight at 0.1°, including indexes. This run's timing leaves open why the clocks differ and whether the fields your job needs are interchangeable.

On Azure, we could compare 55 eligible pairs from 60 scheduled 00 and 12 UTC initializations from November 19 through December 18, 2026. The full 15-day 0.25° run finished before the 0.1° run in all 55 pairs, by a median of 3 hours 15 minutes. If either resolution works for your job on Azure, we'd check 0.25° first.

In [Part 1](/research/when-the-forecast-is-ready/) we introduced wxopticon, which watches for forecast arrivals and records milestones as runs fill in. A milestone for one variable can tell you when that variable showed up. A job waiting on several fields, their indexes, or a set of ensemble members has to wait for its own last input. The next timetable shows how easy it is to look at the wrong dot.

## Can the RRFS animation start yet?

At 02:15 UTC we want to publish a six-member RRFS animation from hour 0 through hour 16. The hour-16 row looks promising.

<figure style="margin-top: 1rem;">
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

<figure>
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
<img src="/assets/notes/forecast-readiness-part-two/rrfs-comparison.png" alt="Six RRFS member paths compare the run nearest median completion with the run nearest 95th-percentile completion, whose continuous coverage stalls at hour 21." loading="lazy">
<figcaption><a href="/assets/notes/forecast-readiness-part-two/rrfs-comparison.png">Open full-size six-member RRFS comparison</a>. RRFS on AWS. The November 10, 2026, run at 00 UTC was nearest the median completion time. The December 7, 2026, run at 18 UTC was nearest the 95th-percentile completion time. Both panels use the same forecast-hour and elapsed-time scales. The stair-step line shows how far all six members had both file pairs without a gap.</figcaption>
</figure>

<figure>
<img src="/assets/notes/forecast-readiness-part-two/december-1.png" alt="The December 1 HRRR and GFS paths start later and finish about 105 minutes after their November 22 counterparts." loading="lazy">
<figcaption><a href="/assets/notes/forecast-readiness-part-two/december-1.png">Open full-size December 1 timetable</a>. The December 1 and November 22 12 UTC cycles on AWS. November 22 was the cycle closest to the prior 28 days’ median first and last pair times across both products. NOAA reported a production disruption on December 1, and the plotted times are AWS source timestamps for complete file-and-index pairs.</figcaption>
</figure>

<figure>
<img src="/assets/notes/forecast-readiness-part-two/gefs-batches.png" alt="The GEFS control batch reaches hour 384 about 30 minutes before the combined perturbed batch." loading="lazy">
<figcaption><a href="/assets/notes/forecast-readiness-part-two/gefs-batches.png">Open full-size GEFS batch timetable</a>. GEFS on AWS, August 13, 2026, 00 UTC. Each dot uses the later of two 0.5° batch records, including index evidence. The grouped records show batch timing only.</figcaption>
</figure>

</details>

<details id="methods-and-exclusions" open>
<summary>Methods and exclusions</summary>

- **IFS ENS.** Both charts use the December 11 midnight run, with 85 matched forecast steps per series. The AWS and GCS dots use directly recorded file and index times from the wxopticon archives. The 0.25° product uses two combined GRIB2 files and their indexes per step. The 0.1° product uses separate pressure and surface GRIB2 files and indexes for the control and perturbed groups. We captured the 0.1° Azure listing on December 18 and the 0.25° listing on December 19 (UTC). Each Azure dot uses the latest Last-Modified time among the blobs still listed for that step. The separate Azure scan on December 19 UTC gives one reconstructed completion time per run and agrees with both December 11 endpoints.
- **Azure exclusions.** We kept whole runs with all required objects and matching Creation-Time and Last-Modified on each blob. Any changed timestamp excluded the run, even if the last timestamp stayed the same. The noon comparison uses unrounded completion times and drops December 14 and 16 from all three mirrors. Its AWS and GCS milestones come from the December 17 wxopticon summary, which has no per-file provenance. The resolution comparison drops five initializations where one or both Azure copies had changed timestamps, then takes the median of the within-pair gaps. These estimates describe surviving copies. We didn't open the GRIB2 files. The metadata leaves it unclear when a copy first became visible or readable.
- **AIFS Single and HRRR.** The public wxopticon arrival archive gives directly observed times for required files and indexes on each mirror. AIFS Single counts 61 forecast steps at six-hour intervals. The three one-week windows start at 06 UTC on October 13, 20 and 27, with the last ending just before 06 UTC on November 3. The HRRR sample matches the 120 complete runs initialized November 1–30, with 332 files and indexes per mirror per run across native, pressure, surface and subhourly data. The surface comparison uses only surface files and their indexes. NOMADS’s minute precision limits the measured lead and leaves the order unresolved for arrivals in the same minute.
- **GEFS, GFS and AIFS ENS.** We matched complete runs by initialization time in the December 19, 2026 wxopticon summary. GEFS uses its through-day-16 and through-day-35 completion times based on grouped batch records (1,342 for the full run), and GFS uses its full 836-file-and-index set. NOMADS records times to the minute, which limits the precision of the measured gaps. Five GFS pairs and two AIFS ENS pairs come from the summary alone. The 24 archive-corroborated GFS pairs had a recorded median gap of 8 minutes 29 seconds. For AIFS ENS, the summary tracks 122 store markers for 2 m temperature, one for each forecast step and ensemble group. The summary can include backfilled records and gives no timing for other variables in these feeds.
- **RRFS and supplementary timetables.** The AWS charts and replay use recorded wxopticon availability for the runs dated in their captions. A pair is ready when both the file and its index are present. Readiness through an hour requires all inputs up to and including that hour. The supplementary GEFS plot uses grouped batch records. These timestamps describe recorded availability. Download, decoding and notification delivery are outside the measurements.
- **Deadline replay.** We used 120 GFS and 30 GEFS initializations from November 8–December 7, 2026, and 20 interior valid dates (November 18–December 7 UTC). The 24-hour temperature comparison matched 405,336 forecast–observation pairs across 160 valid times and 2,605 US stations, using exact-time ASOS observations. We compute root mean square error (RMSE) at each station, then average those errors with equal station weights. The rain comparison uses equitable threat scores and common six-hour observations, requiring all six hourly ASOS rates and excluding stations with undefined scores. Both comparisons use matched cases across models and timing assumptions, with missing observations or forecast values left out. The whole-product clocks use final temperature markers as a proxy for readiness of both fields. The ten-day GEFS clock checks for markers through the required lead, including steps needed for the rain interval. The replay holds the forecast archive fixed across clocks and uses raw forecasts.

</details>
