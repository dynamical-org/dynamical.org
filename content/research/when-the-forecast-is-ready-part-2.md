---
type: "Lab note"
title: "What makes a forecast ready?"
status: "Draft"
date: 2026-12-22T00:00:00Z
areas:
  - weather-product-design
summary: >-
  A faster source for HRRR looked promising until I tried copying the files.
  In this follow-up to Knowing the moment a forecast is ready, we look at what
  arrived, what held up a run, and why the answer depends on what you need.
---

Measuring when a forecast arrives turned out to be more complicated than I
thought. In [the first note](/research/when-the-forecast-is-ready/) I wrote
about wxopticon, our tool for watching forecast files arrive. I'd grouped
the files by how far into the forecast they went. I thought that would be
enough to tell me what was ready.

## HRRR looked faster on NOMADS

The first version of wxopticon showed HRRR files appearing on NOAA's NOMADS
before they showed up on AWS through NOAA Open Data Dissemination. I built
a mirror that polled NOMADS and started downloading within seconds of
seeing a file listed. Some downloads were slow. Some requests failed.
In our September 25 trial we copied 57 files per measured run to Cloudflare
R2, and the upload to R2 limited how fast we could copy them. By the time
a typical copy landed, it was a wash with AWS.

Let me back up. In July we compared 360 runs over 90 days. We timed one
pressure-level file per forecast hour on each source, tracking all the files
in that family through hours 0, 6, 18, and 48. The median times on NOMADS
were about four minutes earlier for the 6-, 18-, and 48-hour groups, and a
little under two minutes earlier at hour 0. That left out the other file
families. In our own [virtual HRRR store](/research/virtual-data-products/),
we had a similar blind spot. We used 2 m temperature to stand in for
everything else.

We added arrival groups in August. In early September, before the copy
trial, we compared individual files. For this note we went back to the
[AWS arrivals](https://assets.dynamical.org/wxopticon/archive/external-noaa-hrrr-aws/2026-08-20.jsonl)
and [NOMADS listings](https://assets.dynamical.org/wxopticon/archive/external-noaa-hrrr-ftp/2026-08-20.jsonl).
Across 96 six-hourly runs from August 12 through September 4, a median of
11 of 166 data files per run arrived on AWS more than five minutes after
the same files were listed on NOMADS, and one of those files arrived last
on AWS in 72 runs.

In those 15,936 file pairs, the median lead for NOMADS was 78 seconds for
surface, 97 for pressure, 127 for native levels, and 81 for subhourly files.
The last data file was listed on NOMADS before the last one arrived on AWS
in all 96 runs, by about seven minutes at the median. NOMADS listing times
round down to the minute, which can make it look up to a minute faster.
A listing can also show up before a download succeeds.

A single file can hold up the whole run. In this separate November 2 run,
AWS was still waiting on hour 44's pressure index after every file and
index for hour 48 had arrived.

<figure>
  <picture>
    <source media="(max-width: 640px)" srcset="/assets/notes/forecast-ready-part-2/noaa-hrrr-2026-11-02T0000Z-combined-narrow.png" width="750" height="1178">
    <img src="/assets/notes/forecast-ready-part-2/noaa-hrrr-2026-11-02T0000Z-combined.png" width="1600" height="1190" loading="lazy" alt="HRRR arrivals through forecast hour 48. The solid NOMADS listing lines are generally earlier than the dotted AWS arrival lines, which show several individual hours arriving later than their neighbors.">
  </picture>
  <figcaption>HRRR on November 2, 2026 at 00 UTC. Each line follows a file family one forecast hour at a time. Farther left is earlier. NOMADS listings are solid and AWS arrivals are dotted.</figcaption>
</figure>

<figure>
  <picture>
    <source media="(max-width: 640px)" srcset="/assets/notes/forecast-ready-part-2/noaa-hrrr-2026-11-02T0000Z-narrow.png" width="750" height="2226">
    <img src="/assets/notes/forecast-ready-part-2/noaa-hrrr-2026-11-02T0000Z.png" width="1600" height="1222" loading="lazy" alt="Separate AWS and NOMADS plots label the subhourly, native-level, surface, and pressure file families for the same HRRR run. Several AWS hours arrive out of order, while NOMADS listing times progress more steadily.">
  </picture>
  <figcaption>The same run split by source. The AWS panel shows the hour 44 pressure index arriving after hour 48.</figcaption>
</figure>

## Arrival groups

A lead group tells you how far into the forecast you have data, say
everything through hour 18. An **arrival group** also spells out which
files and indexes, pressure levels, or ensemble members need to be there.
If I'm mapping surface temperatures I might only need the surface files.
If I'm looking at winds aloft I might need pressure levels as well. For an
ensemble I might start with the control member, then wait for every member
before calculating the spread. Those jobs can all be ready at different
points in the same run.

## When AIFS slowed down

Starting October 20, two rows on the [pipeline dashboard](/status/pipeline/)
looked different. Both AIFS Single and AIFS ENS were finishing later, run
after run. We pulled the AWS arrival records and compared the weeks
starting October 13 and 20 at 06 UTC, with 28 runs per product each week.
Even the quickest run in the second week took longer than the slowest in
the first, for both products. Median time from initialization to completion
went from 5h 32m to 7h 34m for Single and from 5h 59m to 7h 40m for ENS.

We reported the shift to ECMWF. Their team found a bug and fixed it. The
arrival records for
[Single](https://assets.dynamical.org/wxopticon/archive/external-ecmwf-aifs-aws/2026-10-27.jsonl)
and [ENS](https://assets.dynamical.org/wxopticon/archive/external-ecmwf-aifs-ens-aws/2026-10-27.jsonl)
show both back to their earlier timing by the October 27 run at 12 UTC.

<figure>
  <picture>
    <source media="(max-width: 640px)" srcset="/assets/notes/forecast-ready-part-2/aifs-ens-narrow.png" width="750" height="1178">
    <img src="/assets/notes/forecast-ready-part-2/aifs-ens.png" width="1600" height="1190" loading="lazy" alt="AIFS ENS forecast hours clustered just under six hours after initialization on October 19. On October 26, arrivals were spread from about 6h 40m to 7h 40m after initialization.">
  </picture>
  <figcaption>AIFS ENS on AWS, October 19 and 26, 2026 at 12 UTC. Each hour is ready when its last required control or perturbed file or index arrives.</figcaption>
</figure>

## What arrival groups look like

### RRFS waits on one member

For the December 7 RRFS run at 18 UTC, all six members were ready at hour
24 while hour 22 still needed one member's pressure index. You could draw
the hour 24 snapshot about 99 minutes before an animation through that
hour had all its frames.

<figure>
  <picture>
    <source media="(max-width: 640px)" srcset="/assets/notes/forecast-ready-part-2/rrfs-members-narrow.png" width="750" height="1178">
    <img src="/assets/notes/forecast-ready-part-2/rrfs-members.png" width="1600" height="1190" loading="lazy" alt="RRFS arrival times for six members by forecast hour. All six were ready for hour 24 before hour 22 was complete, so an animation through hour 24 still had to wait.">
  </picture>
  <figcaption>On AWS, the rings mark hour 24 ready at 20:00:08 UTC and hour 22 ready at 21:39:01 UTC. The blue line is Member 2, whose pressure index held up hour 22.</figcaption>
</figure>

### GEFS delivers the extension later

For the December 14 GEFS run at 00 UTC on AWS, the first extension hour
arrived about 18 hours after day 16 was ready. The full 35-day run was
ready just over 21 hours after day 16.

<figure>
  <picture>
    <source media="(max-width: 640px)" srcset="/assets/notes/forecast-ready-part-2/gefs-35-day-narrow.png" width="750" height="1178">
    <img src="/assets/notes/forecast-ready-part-2/gefs-35-day.png" width="1600" height="1190" loading="lazy" alt="GEFS arrivals through day 16 cluster before 07 UTC. Extension forecast hours start arriving just before 01 UTC the next day and come in batches through day 35.">
  </picture>
  <figcaption>The long segment spans 18h 19m between readiness through day 16 and the arrival of hour 390, the first extension hour.</figcaption>
</figure>

### IFS ENS by noon

Of eight midnight UTC runs from December 8–17, the full 15 days of
ECMWF's 0.1° ensemble made noon UTC on AWS eight times, on Azure five
times, and on Google Cloud Storage zero times. We estimated Azure's arrival
from the latest modification time among the required files and dropped
December 14 and 16 from all three counts because some Azure files had
different creation and modification times.

<figure>
  <picture>
    <source media="(max-width: 640px)" srcset="/assets/notes/forecast-ready-part-2/ecmwf-ifs-ens-15-day-0p1-2026-12-11T0000Z-narrow.png" width="750" height="1178">
    <img src="/assets/notes/forecast-ready-part-2/ecmwf-ifs-ens-15-day-0p1-2026-12-11T0000Z.png" width="1600" height="1190" loading="lazy" alt="ECMWF IFS ENS 0.1° arrivals by forecast hour through day 15. AWS and Azure reached hour 360 before noon UTC. Google Cloud Storage reached it later and showed more variation from hour to hour.">
  </picture>
  <figcaption>December 11, 2026 at 00 UTC was Azure's earliest finish of the eight. The hour 360 times were 10:02:04 on AWS, 10:58:43 on Azure, and 13:21:16 on Google Cloud Storage, all UTC.</figcaption>
</figure>

## How it works

wxopticon listens for file notifications and polls source listings. In our
Icechunk stores it checks for committed chunks that mark the inputs we
expect. The arrival log powers the pipeline dashboard and the public
[JSON feed](https://assets.dynamical.org/wxopticon/feed.json). The
[wxopticon guide](https://status.dynamical.org/guide) describes the events.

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

If you really care when your forecast is ready, you have to track the
whole profile.
