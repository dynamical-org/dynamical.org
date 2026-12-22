---
type: "Lab note"
title: "What makes a forecast ready?"
status: "Draft"
date: 2026-12-22T00:00:00Z
areas:
  - weather-product-design
summary: >-
  When is a forecast ready for the job you're trying to run? In this follow-up
  to Knowing the moment a forecast is ready, we follow files from listing to
  download, look at an unexpected slowdown, and ask which mirror can make noon.
---

The same forecast can be done for one job and still arriving for another. It
depends on which forecast hours, ensemble members, and variables you need. We
started pulling on that thread in [Knowing the moment a forecast is ready](/research/when-the-forecast-is-ready/).

In the first version of wxopticon, our tool for watching forecast files
arrive, we used 2 m temperature to mark a lead group ready in our
[virtual HRRR store](/research/virtual-data-products/). A lead group covers
the forecast hours up to a given horizon. That one variable told us when
the temperature was there and left us guessing about the rest.

We ran into a similar problem upstream when we asked how much sooner we
could serve HRRR from NOAA's NOMADS than from NOAA Open Data Dissemination
(NODD) on AWS. NOMADS looked ahead on the [dashboard](/status/pipeline/)
based on the pressure files. To see how much sooner we could serve HRRR, we
had to track the files for the variables we wanted all the way to where
we'd serve them.

So we extended wxopticon with **arrival groups**. A group spells out what we
expect from the start of a run through a given forecast hour. Depending on
the feed, that can mean one or more markers in a store, or upstream file
families and their indexes. For an ensemble, it can include specific members.

Could we serve HRRR sooner? How much later was AIFS running? Which IFS mirror
would make a noon cutoff? And could we draw a frame from RRFS while an earlier
frame was still missing?

## HRRR from listing to mirror

In an August–September comparison of 15,770 matched data files from 95
six-hourly runs, NOMADS listed files earlier than AWS, with median leads of
about 80 seconds for surface files, 97 for pressure, and 125 for native levels.

<figure>
  <picture>
    <source media="(max-width: 640px)" srcset="/assets/notes/forecast-ready-part-2/noaa-hrrr-2026-11-02T0000Z-combined-narrow.png" width="750" height="1178">
    <img src="/assets/notes/forecast-ready-part-2/noaa-hrrr-2026-11-02T0000Z-combined.png" width="1600" height="1190" loading="lazy" alt="HRRR arrivals through forecast hour 48. The solid NOMADS listing lines are generally earlier than the dotted AWS arrival lines, which show several individual hours arriving later than their neighbors.">
  </picture>
  <figcaption>In this separate HRRR run, initialized November 2, 2026 at 00 UTC, each line shows when one file family finished arriving on one source, one forecast hour at a time. Farther left means earlier. NOMADS listings are solid and AWS arrivals are dotted.</figcaption>
</figure>

<figure>
  <picture>
    <source media="(max-width: 640px)" srcset="/assets/notes/forecast-ready-part-2/noaa-hrrr-2026-11-02T0000Z-narrow.png" width="750" height="2226">
    <img src="/assets/notes/forecast-ready-part-2/noaa-hrrr-2026-11-02T0000Z.png" width="1600" height="1222" loading="lazy" alt="Separate AWS and NOMADS plots label the subhourly, native-level, surface, and pressure file families for the same HRRR run. Several AWS hours arrive out of order, while NOMADS listing times progress more steadily.">
  </picture>
  <figcaption>Separate plots on the same scale label the four file families. On AWS, the pressure index for hour 44 arrived after every file and index for hour 48.</figcaption>
</figure>

Rounding NOMADS listing times down to the minute could overstate the listing
lead by nearly a minute. A file could appear in the listing before we could
download it successfully.

In a separate trial on September 25, we copied HRRR files from NOMADS into
Cloudflare R2. Some initial download attempts failed, and uploading took
time. We compared each of the 57 files per run with its AWS counterpart.
Across runs, the median per-file difference ranged from four seconds
behind AWS to ten seconds ahead.

For a typical file, copying to R2 left us about even with waiting for AWS.
A few late files on AWS could still hold up a whole set, and the trial left
open when a complete set would be ready to read. An Icechunk Zarr reader
for the R2 copies stayed a proposal.

## When AIFS slowed down

When ECMWF [opened up 0.1° IFS ensemble forecasts](https://www.ecmwf.int/en/forecasts/datasets/open-data),
both AIFS Single and AIFS ENS started arriving later. We wondered if the
schedule had changed. We reported the slowdown to the ECMWF team, who
confirmed it was a bug and fixed it.

In the weeks starting October 13 and 20 at 06 UTC, each with 28 AWS runs
per product, median time from initialization to completion rose from 5h 32m
to 7h 34m for Single and from 5h 59m to 7h 40m for ENS. The AWS arrival
records show both
[Single](https://assets.dynamical.org/wxopticon/archive/external-ecmwf-aifs-aws/2026-10-27.jsonl)
and [ENS](https://assets.dynamical.org/wxopticon/archive/external-ecmwf-aifs-ens-aws/2026-10-27.jsonl)
back to their earlier timing by the October 27 12 UTC run.

<figure>
  <picture>
    <source media="(max-width: 640px)" srcset="/assets/notes/forecast-ready-part-2/aifs-ens-narrow.png" width="750" height="1178">
    <img src="/assets/notes/forecast-ready-part-2/aifs-ens.png" width="1600" height="1190" loading="lazy" alt="AIFS ENS forecast hours clustered just under six hours after initialization on October 19. On October 26, arrivals were spread from about 6h 40m to 7h 40m after initialization.">
  </picture>
  <figcaption>For the October 19 and 26, 2026 runs at 12 UTC, each line shows when each forecast hour was ready on AWS, measured from initialization to the arrival of the last required control or perturbed file or index.</figcaption>
</figure>

## IFS ENS by noon

Say your job runs at noon UTC and needs all 15 days of ECMWF's 0.1° ensemble
forecast. We looked at eight midnight UTC runs from December 8–17. We left
December 14 and 16 out on all three mirrors because some Azure files had
different creation and modification times. AWS also made noon on both
omitted days. In the eight runs we compared, the full forecast made noon
on AWS for 8 of 8 runs, Azure for 5 of 8, and Google Cloud Storage for 0 of 8.
If I'd had to pick a mirror for that job, I'd have picked AWS.

We used wxopticon's completion times for AWS and Google Cloud Storage and the
latest last-modified time among the required files on Azure, so actual read
times may differ.

<figure>
  <picture>
    <source media="(max-width: 640px)" srcset="/assets/notes/forecast-ready-part-2/ecmwf-ifs-ens-15-day-0p1-2026-12-11T0000Z-narrow.png" width="750" height="1178">
    <img src="/assets/notes/forecast-ready-part-2/ecmwf-ifs-ens-15-day-0p1-2026-12-11T0000Z.png" width="1600" height="1190" loading="lazy" alt="ECMWF IFS ENS 0.1° arrivals by forecast hour through day 15. AWS and Azure reached hour 360 before noon UTC. Google Cloud Storage reached it later and showed more variation from hour to hour.">
  </picture>
  <figcaption>Each line tracks arrival times by forecast hour on one mirror for the December 11, 2026 run initialized at 00 UTC. Forecast hour 360 arrived at 10:02:04 on AWS, 10:58:43 on Azure, and 13:21:16 on Google Cloud Storage, all UTC.</figcaption>
</figure>

December 11 was Azure's earliest finish of the eight runs.

## A few runs worth looking at

### RRFS has a frame ready while an earlier one is missing

<figure>
  <picture>
    <source media="(max-width: 640px)" srcset="/assets/notes/forecast-ready-part-2/rrfs-members-narrow.png" width="750" height="1178">
    <img src="/assets/notes/forecast-ready-part-2/rrfs-members.png" width="1600" height="1190" loading="lazy" alt="RRFS arrival times for six members by forecast hour. All six were ready for hour 24 before hour 22 was complete, so an animation through hour 24 still had to wait.">
  </picture>
  <figcaption>For the December 7, 2026 RRFS run initialized at 18 UTC on AWS, the blue line shows Member 2 and the grey lines show the other five members. The left ring marks when all six members were ready for forecast hour 24 at 20:00:08 UTC. The right ring marks hour 22, which closed later at 21:39:01 UTC when Member 2’s pressure index arrived.</figcaption>
</figure>

You could draw a snapshot of one forecast hour with all six members 98 minutes
53 seconds before an animation could play through to it, because an earlier
frame was still missing. That was one of the longest gaps in the sample, where
50 of 246 complete runs from October 16 to December 16 had a gap of at least
five minutes.

### GFS hour 381 arrives after the final hour

<figure>
  <picture>
    <source media="(max-width: 640px)" srcset="/assets/notes/forecast-ready-part-2/gfs-detail-narrow.png" width="750" height="1178">
    <img src="/assets/notes/forecast-ready-part-2/gfs-detail.png" width="1600" height="1190" loading="lazy" alt="Among the final nine GFS forecast hours, hour 384 was ready just after 05:14 UTC. Hour 363 finished about 9 minutes later, and hour 381 about 14 minutes later.">
  </picture>
  <figcaption>For the December 13, 2026 GFS run initialized at 00 UTC, each dot shows when the last required file or index arrived on AWS for one of the final nine scheduled forecast hours (360–384). Hours 363 and 381 both finished after hour 384.</figcaption>
</figure>

GFS hour 381's last data file and its index both arrived about 14 minutes
after hour 384, the final forecast hour, was complete. In 13 of the 24 AWS
runs we checked, an earlier hour's index arrived after hour 384 was complete.
The wait for hour 381's index, 14 minutes 18 seconds, was the longest in
that comparison.

### GEFS delivers the extension in a later batch

<figure>
  <picture>
    <source media="(max-width: 640px)" srcset="/assets/notes/forecast-ready-part-2/gefs-35-day-narrow.png" width="750" height="1178">
    <img src="/assets/notes/forecast-ready-part-2/gefs-35-day.png" width="1600" height="1190" loading="lazy" alt="GEFS arrivals through day 16 cluster before 07 UTC. Extension forecast hours start arriving just before 01 UTC the next day and come in batches through day 35.">
  </picture>
  <figcaption>The line shows AWS arrival times at individual forecast hours for the December 14, 2026 run at 00 UTC. The long segment spans 18h 19m from readiness through day 16 to the first extension hour (390).</figcaption>
</figure>

The full run finished just over 21 hours after the first 16 days were ready.
The extension added more than 20 hours in each of the eight midnight runs
we looked at.

## How it works

wxopticon listens for file notifications where they're available and polls
source listings. In our Icechunk stores it checks for committed chunks of
marker variables that stand for the inputs we expect. Each product defines
its arrival groups from those expected inputs. For the 48-hour virtual HRRR,
the 18-hour group is ready once the markers for every required file family
through forecast hour 18 are there.

wxopticon records the arrival times in an event log and uses it to update the
[pipeline status page](/status/pipeline/) and the public
[JSON feed](https://assets.dynamical.org/wxopticon/feed.json). Anyone can poll
the feed. A job can also use the supported `progress:f018` trigger on the
48-hour virtual HRRR to receive a signed webhook. Webhook access is currently
by invitation, so [get in touch](mailto:feedback@dynamical.org) to try it.
wxopticon usually makes the first delivery attempt within about two minutes of
detecting the milestone. The [wxopticon guide](https://status.dynamical.org/guide)
describes the events and delivery.

<figure>
  <picture>
    <source media="(max-width: 640px)" srcset="/assets/notes/forecast-ready-part-2/overview-phone.png" width="718" height="1628">
    <img src="/assets/notes/forecast-ready-part-2/overview-desktop.png" width="1600" height="770" loading="lazy" alt="NOAA HRRR pipeline grid with rows for AWS and the 48-hour virtual forecast. Columns show initialization times and cells show readiness at 0, 6, 18, and 48 hours.">
  </picture>
  <figcaption>On the <a href="/status/pipeline/#pipeline-group-noaa-hrrr">live HRRR overview</a>, find the dynamical.org 48-hour row and follow your run's UTC column to the horizon you need. Open <strong>more details</strong> for the arrival times.</figcaption>
</figure>

<figure>
  <img src="/assets/notes/forecast-ready-part-2/run.png" width="430" height="179" loading="lazy" alt="Arrival table for the December 22 00 UTC HRRR run. All four groups are complete. The 18-hour group was ready 1 hour 25 minutes after initialization and the full run after 1 hour 57 minutes.">
  <figcaption>For the December 22 00 UTC run, the 18-hour group was ready about half an hour before the full 48-hour run. Open <strong>more details</strong> on the <a href="/status/pipeline/#pipeline-product-noaa-hrrr-forecast-48-hour-virtual">live 48-hour HRRR row</a> to see the latest runs.</figcaption>
</figure>
