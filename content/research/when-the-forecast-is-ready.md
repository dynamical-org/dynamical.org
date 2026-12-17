---
type: "Lab note"
title: "Knowing the moment a forecast is ready"
date: 2026-07-07
areas:
  - weather-product-design
featured: 4
summary: >-
  Forecast files don't arrive all at once — they trickle in over minutes or
  hours, on a cadence set by whoever produces the model. To stop guessing, we
  built wxopticon to watch upstream weather sources and dynamical.org datasets.
  It tracks when a forecast is ready through the lead you need, when to expect
  the full run, and whether a run is on time while it arrives and after it finishes.
---

*Updated December 17, 2026. The figures and measurements on arrivals and delays come from the original July analysis.*

Forecast production is a factory assembly line, a fulfillment center, and a delivery route all in one. Lewis Fry Richardson's Weather Forecasting Factory was not too far off.

{% figure "/assets/notes/conlin-1.jpg" %}“Weather Forecasting Factory” by Stephen Conlin, 1986. Based on the description in Weather Prediction by Numerical Process, by L.F. Richardson, Cambridge University Press, 1922, and on advice from Prof. John Byrne, Trinity College Dublin. Image: ink and water colour, c. 50 x 38.5 cm. © Stephen Conlin 1986. All Rights Reserved. (Courtesy: Hendrik Hoffmann, School of Mathematics & Statistics, University College Dublin. <a href="https://www.emetsoc.org/resources/rff/">Source</a>){% endfigure %}

Every dataset in the dynamical.org catalog (so far) is downstream of a model run that
someone else produces on their own cadence. And the initialization is just the beginning (literally and philosophically). Then the files start landing, one by one, eventually
trickling in over tens of minutes (or even hours) rather than appearing all at once. If your
pipeline depends on that data, you have two bad options: pretend you can divine a cron schedule that will "always work," or poll wildly.

And to add to that, we had questions like:

- How often does the full GEFS run complete "late"?
- What does "late" even mean? What is the spread of the min to the max latencies from init?
- What does the rollout of a forecast look like, file by file, minute by minute?
- How do different delivery routes (read: file destinations) impact latency?

We sought to answer these questions and many more so that the dynamical.org catalog would be resilient, low-latency, and designed around the minute details of its upstream sources. The prompt for actually sitting down and answering them was a [question Will Hobbs](https://www.linkedin.com/in/will-hobbs-93215023/) [posted on LinkedIn](https://www.linkedin.com/posts/will-hobbs-93215023_question-for-people-that-work-with-nwpaiwp-ugcPost-7449580009725267970-3FJU/) about NOAA model file availability.

So, we built a tool called **wxopticon** to remove that guesswork (I pronounce it "waxopticon", and I say it in a slightly mischievous voice and picture Saruman reaching for the Palantir — no, not THAT Palantir. Oh never mind). It watches upstream weather sources and dynamical.org's own catalog stores, and it answers three operational questions:

- **When can I expect lead group X for dataset Y?**
- **Was this run on time?**
- **Is this in-flight run trending on time?**

You can see all of this on the [pipeline status page](/status/pipeline/).

The second component is a system that enables consumers to create subscriptions
(via JSON or Slack webhooks) to meaningful events (e.g., "notify me
when IFS ENS is ready through hour 24" or "warn me when GEFS on AWS looks like it might arrive late").

## How it works, briefly

wxopticon keeps a log for each product and polls sources independently, so a
failed poll for one source needn't hold up the others. Where sources send push
notifications (e.g., AWS SNS), wxopticon uses them to detect arrivals and keeps
polling to catch anything it missed.

A summary pass uses arrival records and timing baselines to refresh status and
raise delay alarms. Webhook dispatch runs separately and tracks retries.

## What a year of arrivals actually looks like

In July, we replayed a year of recorded arrivals, the whole dang thing. It covered
roughly **1.9 million file arrivals across
9,150 completed product-runs** of thirteen upstream feeds.

**A run arrives over time.** The moment a run *starts* and the
moment it's *complete* can be many hours apart, and the shape of that arrival looks
different for every model.

{% figure "/assets/notes/arrival-staircase.png", "Scatter plots for four models, each point a forecast file positioned by its forecast hour (vertical) against hours after init time (horizontal). GFS traces a long diagonal, HRRR a tight one, GEFS two slopes with a plateau, AIFS a near-vertical band." %}Every file found in the year we replayed in July, by forecast hour and time since init. The dark line is the per-lead median. In these plots, GFS trickles out its 16 days of forecasts over two hours, HRRR climbs through its 48 hours in one, GEFS sprints to day 16 then delivers the 35-day tail a day later, and AIFS drops everything at once. (Some rewritten timestamps clipped.){% endfigure %}

This is why "ready" is a series of milestones; a short-range
consumer can start using GEFS when the early lead groups are ready, long before the full run completes.

**The feeds were punctualish!** Measured from init time to the last file of the run, the median completion time was about 1h47m for HRRR, 3h37m for DWD's ICON-EU, 5h15m for AIFS, 5h22m for GFS, and a full ~26h for GEFS's 35-day run.

{% figure "/assets/notes/time-to-complete.png", "A dumbbell chart ranking thirteen feeds by time from init to a complete run, from HRRR near two hours to GEFS 35-day near 26 hours, each showing median, 95th and 99th percentile." %}Init to complete run: median (filled) through the 95th to the 99th percentile (open). The striking part is how narrow most of these ranges are.{% endfigure %}

For GFS the band from its median to its 99th percentile was just 13 minutes, run after run. Regularity is exactly what makes a learned next-run expectation meaningful. A "late" signal is useful when on-time performance is that consistent.

## What "ready" actually means

wxopticon models each run's progress as a sequence of **readiness boundaries**.
A named lead group is cumulative. It's ready when all required inputs through
that horizon are available, so a missing earlier file or its required index can
hold up the group even after the last lead arrives. The groups and the full-run
horizon can vary by product and cycle. Where available, the pipeline page breaks
down what's missing at a horizon by file family or ensemble member group.
Those breakdowns help diagnose gaps. Readiness webhooks follow the named arrival
groups and the full run.

| kind         | fires when                                                        |
|--------------|-------------------------------------------------------------------|
| `progress`   | all required inputs through an intermediate lead-group horizon are available (e.g., `progress:f240`) |
| `complete`   | the full run is available — you don't need to know group names    |
| `in_flight`  | wxopticon detects a delay in the run or a lead group (one alarm per run) |
| `advisory`   | the upstream agency opens or resolves a dissemination advisory, or wxopticon infers resolution from resumed arrivals |

That table describes events, not run states. We initially mixed those concepts
together, which made it hard to say whether `delayed` meant "still running" or
"finished, but late." The current model has two orthogonal axes:

- **`status`** is lifecycle: `pending`, `in_flight`, `complete`, `failed`, or
  `unobserved`.
- **`timing`** is the judgment: `on_time` or `delayed`, when there is enough
  evidence to make one.

I went back and forth on the correct threshold for "delayed." Our first pass
split the question in two: an in-flight run was delayed at p95 plus one minute,
while a completed run was judged against p99. Raw p95 was obviously too harsh:
by definition, it would flag roughly one ordinary run in twenty. But adding one
minute still hugged very consistent feeds too tightly, and p99 was a volatile
tail statistic answering a different question.

We replayed a year of arrivals and compared several buffers above p95:

- a fixed 30 minutes, which ignores whether a product normally takes two hours
  or twenty-six;
- ten percent of p50, which scales with typical latency but not with the
  distribution's actual width;
- `p95 + (p95 - p50)`, which adapts to dispersion but collapses back toward p95
  on a very tight feed.

{% figure "/assets/notes/threshold-candidates.png", "A scatter plot of 1,653 HRRR-on-AWS runs, each point one run's completion latency against its date. The runs form a dense band between about 105 and 120 minutes. Three horizontal candidate lines cross the plot: a dash-dotted line at 125 minutes just above the band, a dashed line at 127, and a dotted line at 146 far above everything. A density curve along the right edge shows the packed band." %}Three candidates, three answers: 125, 127, and 146 minutes, flagging 10, 8, and 5 of 1,653 runs. HRRR's median and p95 sit 9 minutes apart, so raw dispersion lands where routine jitter crosses it. A flat 30 minutes is a 28% cushion here — and 2% on GEFS's 26-hour run.{% endfigure %}

The challenge was to come up with something formulaic that behaved sensibly across tight and wide distributions. What worked best was something not on our original list: a dispersion buffer with a floor:

`spreadf = p95 + max(p95 - p50, 15 minutes)`

Today, `spreadf` sets automatic historical deadlines using a trailing year of
available history, with at least 30 distinct UTC dates. An init cycle gets its own
baseline after 60 completed inits across at least 30 dates. Until then it uses the
product's pooled history where available, and individual lead groups can fall back
to pooled history too.
If wxopticon checks GFS past its day-10 deadline and still finds missing inputs,
it can mark the run `in_flight` and `delayed` before the full 16-day run reaches
its later deadline. The event names the lead group that triggered the warning.

{% figure "/assets/notes/delay-threshold-comparison.png", "A scatter plot of 443 GFS-on-NOMADS runs, each point one run's completion latency against its date. Almost every run sits in a flat band near 313 minutes; four sit above it, one as high as 441. Two horizontal lines cross the plot: a solid spreadf line at 331 minutes with four points above it, and a dashed p50frac line at 347 minutes with one point above it. A density curve along the right edge shows how tightly the band is packed." %}The floor earns its keep on the tightest feed in this sample. GFS on NOMADS had 3 minutes between median and p95. Unfloored, dispersion would sit at 319 and flag 10 ordinary runs. `spreadf` lifts it to 331 (solid) and catches the four real stragglers. `p50frac` at 347 (dashed) sees only the worst.{% endfigure %}

That historical clock applies to many products, and some use manual baselines.
For datasets with a source budget, the deadline is when the matched upstream
mirror finishes the inputs the dataset actually uses for the same init and
horizon, plus the dataset's allowance. That applies to each lead group and
to the full run. For AIFS Single, wxopticon measures lag by comparing when the
virtual dataset and its GCS source were ready for the same init and horizon.
The allowance is ten minutes after GCS, even though wxopticon also monitors AWS.
A late upstream run can still yield an on-time copy. The comparison uses recorded
availability at both ends. wxopticon may learn of an arrival later, and a webhook
can arrive later still.

## Can a delayed lead-group predict a delayed run?

We also wanted to explore the question: can delayed lead groups foretell the full run being delayed? In the July replay, we used `spreadf` with a trailing 90-day baseline and checked at five-minute intervals. Lead groups produced **46 observable early warnings**, or about 0.5% of runs:

- 20 (43.5%) persisted to a completed full-run delay;
- 26 (56.5%) recovered and completed on time;
- the median warning arrived 63 minutes before the run completed;
- for the warnings that persisted, the median lead over the full-run deadline
  was 57 minutes.

{% figure "/assets/notes/lead-group-stagger.png", "A scatter plot of GEFS 16-day arrivals on AWS over a year, colored by lead group. Six horizontal bands sit at increasing latencies, from f000 near 240 minutes up to f384 near 380, each with its own threshold line from 250 to 481 minutes. Red markers scattered above the bands mark delayed arrivals, some reaching past 1,000 minutes." %}GEFS's 16-day run, with genuinely staggered horizons: day 0 lands about four hours after init, day 16 around six and a half. That gap is what makes early warning possible — a run stuck at day 0's 250-minute threshold is in trouble four hours before the full run's deadline.{% endfigure %}

An `in_flight` event triggered by a lead group might be a useful warning depending
on one's sensitivity to delays. On a source-budgeted product, it can also report
a group that already finished late, even if the full run ends up on time. The
`complete_delayed` subscription filter is for confirmed late completions and
delivers a `complete` event with `timing: "delayed"`.

## How do delays correlate with agency advisories?

From time to time, ECMWF and NOAA, for example, issue dissemination advisories: memorable ones include the dramatic power outage impacting the Bologna data center, or the crazy summer when NOMADS FTP took early retirement (too soon?).

We ingest these separately from our delay alarms and surface them on our [status](/status/) and [pipeline](/status/pipeline/) pages. We have backfilled the archive through early 2022.

Using these, we asked yet another question: **Can lead-group delays detect official advisories early?**

{% figure "/assets/notes/advisory-overlay.png", "Lead-group arrivals for ECMWF's 15-day ensemble on AWS, with five vertical grey bands marking ECMWF dissemination advisories. Most arrivals sit in a flat band just under 480 minutes. Red delayed markers appear in clusters, some sitting on advisory bands and some far from any of them, with the worst reaching 870 minutes." %}Five ECMWF advisories (grey) over the 15-day ensemble. Some land on runs we flagged, some on ordinary stretches, and several of our delays have no advisory at all. Even where they coincide it isn't detection — the bands sit at init time, and our alarms fired 96 and 196 minutes *after* ECMWF posted.{% endfigure %}

Not conclusively, based on the archive we
have. We found 24 product/run matches with an opening agency advisory. Four
also experienced a lead-group delay, and those delays *followed* the agency
post by roughly 2, 11, 96, and 196 minutes. That is too small a sample for a
broad conclusion, but it is enough to reject the claim that lead-group spreadf
was an earlier advisory detector in this period.

## Subscriptions and feeds

If you can expose an inbound HTTPS endpoint, webhooks are a good way to be notified of specific dissemination events or delay conditions. wxopticon POSTs a signed JSON body after it records the event, with dispatch scheduled every two minutes. In this excerpt, `occurred_at` is the recorded availability time and `emitted_at` is when wxopticon recorded the event. The delivery also includes a `subscription_id`.

```json
{
  "event_id": "noaa-gfs/external-noaa-gfs-aws/2026-12-17T06:00Z/complete",
  "group_id": "noaa-gfs",
  "product_id": "external-noaa-gfs-aws",
  "product_label": "NOAA GFS forecast (AWS)",
  "init_time": "2026-12-17T06:00:00Z",
  "kind": "complete",
  "lead_group": "f384",
  "lead_group_label": "16d",
  "max_lead_hours": 384,
  "occurred_at": "2026-12-17T11:18:05Z",
  "emitted_at": "2026-12-17T11:20:13Z",
  "latency_s": 19085.0,
  "timing": "on_time"
}
```

Invited teams sign in with GitHub at
[status.dynamical.org/webhooks](https://status.dynamical.org/webhooks). Choose
an eligible product, a model target for eligible dynamical.org datasets, or a
broader wildcard, then pick the triggers for that target. To follow an upstream
mirror, choose its product separately from the datasets that read it. The
[webhook guide](https://status.dynamical.org/guide) covers the choices, and you
can [get in touch](mailto:feedback@dynamical.org) if you'd like to try it.

{% figure "/assets/notes/wxopticon-slack.png", "A Slack channel showing a wxopticon boundary notification delivered through an incoming webhook, with the run's product, init time, and the milestone it crossed." %}wxopticon also supports Slack-style incoming webhooks, so boundaries can land straight in a channel.{% endfigure %}

For those of you who hear the soft footfall of the IT team plodding imperceptibly, but threateningly, in the distance — coming closer, ever closer at the mention of *webhooks*, wxopticon publishes the same
events as a single JSON file you fetch on your own schedule, with no subscription or auth:

**<https://assets.dynamical.org/wxopticon/feed.json>**

It's a product-keyed snapshot covering monitored forecasts and analyses,
including products outside the webhook target list. It keeps up to five recent
runs per product, with events nested under each run. Active agency advisories
also appear in a top-level list and name the affected products. This excerpt
shows one run and one event.

```json
{
  "generated_at": "2026-12-17T19:06:05.447126+00:00",
  "runs_per_product": 5,
  "products": {
    "external-noaa-gfs-aws": {
      "kind": "forecast",
      "runs": [
        { "init_time": "2026-12-17T06:00:00+00:00", "status": "complete",
          "completion_pct": 1.0, "timing": "on_time",
          "events": [
            { "event_id": "noaa-gfs/external-noaa-gfs-aws/2026-12-17T06:00Z/progress/f240",
              "group_id": "noaa-gfs", "product_id": "external-noaa-gfs-aws",
              "product_label": "NOAA GFS forecast (AWS)",
              "init_time": "2026-12-17T06:00:00Z",
              "kind": "progress", "lead_group": "f240", "lead_group_label": "10d",
              "max_lead_hours": 240, "occurred_at": "2026-12-17T10:46:16Z",
              "emitted_at": "2026-12-17T10:50:13Z", "timing": "on_time" }
          ] }
      ]
    }
  },
  "advisories": []
}
```

The nested events share their fields and `event_id` with JSON webhooks.
Select the products you care about and dedupe on `event_id` across polls.
The file is refreshed about every three minutes and served with
`Cache-Control: public, max-age=5, stale-while-revalidate=10`, so feel free to slam it.

## Where to go from here

- Watch the pipeline live: [dynamical.org/status/pipeline](/status/pipeline/)
- Poll the feed: [assets.dynamical.org/wxopticon/feed.json](https://assets.dynamical.org/wxopticon/feed.json)
- Manage webhook subscriptions: [status.dynamical.org/webhooks](https://status.dynamical.org/webhooks)

We will continue to tune how "delayed" is determined. And as wxopticon ingests,
archives, and cross-references official source advisories (an ECMWF
dissemination delay, for example), we will continue to explore patterns.

wxopticon is a living but experimental piece of our infrastructure. If there's a source you'd like us to watch, or a boundary you wish you could subscribe to, [let us know](mailto:feedback@dynamical.org).
