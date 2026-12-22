---
type: "Lab note"
title: "What makes a forecast ready?"
status: "Draft"
date: 2026-12-22T00:00:00Z
areas:
  - weather-product-design
summary: >-
  When is a forecast ready for the job you're trying to run? In this follow-up
  to Knowing the moment a forecast is ready, we look at what changes when you
  need a particular set of files, a mirror that finishes by noon, or every
  member of an ensemble.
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

Could we serve HRRR sooner? Which IFS mirror would make a noon cutoff?
How much later was AIFS running? And could we draw a frame from RRFS while
an earlier frame was still missing?

## HRRR from listing to mirror

In an August–September comparison of 15,770 matched data files from 95
six-hourly runs, NOMADS led AWS at the median by about 80 seconds for surface
files, 97 for pressure, and 125 for native levels. NOMADS listing times were
rounded down to the minute.

In a separate trial on September 25, we copied HRRR files from NOMADS into
Cloudflare R2. Some initial download attempts failed, and uploading took
time. We compared each of the 57 files per run with its AWS counterpart.
Across runs, the median per-file difference ranged from four seconds
behind AWS to ten seconds ahead.

For a typical file, copying to R2 left us about even with waiting for AWS.
A few late files on AWS could still hold up a whole set, and the trial left
open when a complete set would be ready to read. We planned an Icechunk Zarr
reader that would read directly from the copies on R2. It stayed a proposal.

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

*Figure placeholder — Completion times for the eight runs on each mirror, with noon UTC marked.*

## When AIFS Single slowed down

When ECMWF [opened up 0.1° IFS ensemble forecasts](https://www.ecmwf.int/en/forecasts/datasets/open-data),
AIFS Single started arriving later. We wondered if the new schedule was
intentional. We raised the slowdown publicly, and the ECMWF team found a bug
and fixed it.

On both AWS and Google Cloud Storage, the 28 runs before October 20 at
06 UTC took about 5 hours 32 minutes from initialization to completion at
the median. Over the next 28 runs, that median rose by about two hours to
7 hours 34 minutes on both mirrors. The slowdown lasted about a week. By the
October 27 12 UTC run, both mirrors were back to about 5 hours 36 minutes.
You can see examples in the AWS records for
[October 20](https://assets.dynamical.org/wxopticon/archive/external-ecmwf-aifs-aws/2026-10-20.jsonl)
and [October 27](https://assets.dynamical.org/wxopticon/archive/external-ecmwf-aifs-aws/2026-10-27.jsonl).

## RRFS one frame at a time

If you're drawing a snapshot from the six-member RRFS ensemble, you can start
as soon as your hour has all six members' files. For an animation, an
arrival group can check for all six members at every hour through the
frame you want to draw.

In 50 of 246 complete runs from October 16 to December 16, at least one
forecast hour had all six members' files while an earlier hour still needed
five or more minutes. One smaller gap shows how this looks. In the midnight
UTC run on November 10, forecast hour 16 had all six members 73 seconds
before hour 14 did.

*Figure placeholder — RRFS file arrivals for a run where a later frame was ready first.*

So when you ask whether a forecast is ready, which inputs does your job
need before it can start?
