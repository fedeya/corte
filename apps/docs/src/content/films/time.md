---
title: The moment
summary: Animate a view from the moment it's drawn at, and draw parts of it in windows, replays, motion blur or another size.
order: 2
---

Every view draws one moment. This guide shows how a view reads that moment, how it marks points in the film, and how it draws a part of itself at another time or size.

## The moment

```ts
import { Animation, Video } from "corte-video"

export const Countdown = Video.view({
  name: "Countdown",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    return h.label
      .geometry({ align: "center" })
      .style({ fontSize: 160, fill: "#FFFAED", opacity: Animation.progress(now, { length: "0.4 seconds" }) })
      .children(String(Math.ceil(now.remaining)))
  },
})
```

`h.reads.time` is a `Video.Now`. Its `age` is the seconds since the shot began, and `remaining` the seconds until it ends. A view doesn't need to know where its shot falls in the film.

A view computes with seconds and writes a length of time in words, such as `"0.4 seconds"`, so a motion lasts as long at any frame rate. For a flash that keeps its frame count, write `"1 frame"`.

## Moments in the film

`now.at` is a `Moment`: a point in the whole film. The timeline hands moments to views as props, so a picture can start on the frame a sound is heard. [The timeline](/docs/films/timeline) shows how.

```ts
import { Schema } from "effect"
import { Animation, Easing, Moment, Video } from "corte-video"

// A card that slams in when the hit is heard, and shakes as it lands.
export const Card = Video.view({
  name: "Card",
  props: Schema.Struct({ hit: Moment.Moment }),
  reads: { time: Video.Time },
  view: (h) => {
    const { hit } = h.props
    const now = h.reads.time
    const scale = 2 - Animation.progress(now, { start: hit, length: "0.35 seconds" }, { easing: Easing.backOut })
    const t = Video.since(now, hit)
    const shake = t < 0 ? 0 : 10 * Math.exp(-t * 10) * Math.sin(t * 72)
    return h.label
      .geometry({ align: "center" })
      .style({ fontSize: 120, transform: { scale }, translate: { x: shake, y: 0 } })
      .children("Bang")
  },
})
```

`Animation.progress(now, { start, end })` is how far a motion between two moments has gone, from 0 to 1 (see [Animation](/docs/animation/easing)). `Video.since(now, moment)` is the seconds since a moment, as the picture shows them: 0 on the frame the moment falls in, and below 0 before it. Use it for arithmetic such as a shake that dies away.

The `Moment` module reads and makes moments:

- `Moment.toSeconds(now.at)` and `Moment.toFrame(now.at, now.fps)` read one.
- `Moment.add(mark, "0.5 seconds")` is the moment half a second later.
- `Moment.make("1.6 seconds")` and `Moment.fromFrame(48, fps)` make one.

A `Moment` isn't a number, so you can't pass one by mistake where frames or milliseconds go. It counts flicks, 1/705,600,000 of a second. Every common frame rate and sample rate divides a second of flicks evenly, so a picture and a sound placed at the same moment land on the same frame.

## Windows inside a view

`Video.during` draws part of a view only while a window is open.

```ts
import { Animation, Video } from "corte-video"

const Credits = Video.view({
  name: "Credits",
  reads: { time: Video.Time },
  view: (h) =>
    h.group
      .overlap({ padding: 32, align: { x: "center", y: "end" } })
      .children(
        h.label
          .style({ fontSize: 24, fill: "#FFFFFF", opacity: Animation.progress(h.reads.time, { length: "0.5 seconds" }) })
          .children("A film by Ada"),
      ),
})

export const Reveal = Video.view({
  name: "Reveal",
  view: (h) =>
    h.group
      .style({ fill: "#141222" })
      .children(
        // From a second in, for a second and a half: the title fades in all the while.
        Video.during(h, { start: "1 second", length: "1.5 seconds" }, (now) =>
          h.label
            .geometry({ align: "center" })
            .style({ fontSize: 96, fill: "#FFFAED", opacity: Animation.progress(now) })
            .children("Una pelota"),
        ),
        // From three seconds in until the shot ends.
        Video.during(h, { start: "3 seconds" }, () => Credits(h, {})),
      ),
})
```

Inside a window, `now.age` counts from where the window opens and `now.remaining` to where it closes, as they do in a shot. Components inside, such as `Credits`, read the window's moment through `Video.Time`.

Write a window as `{ start, end }`, `{ start, length }`, `{ end, length }` or `{ last }`. A `start` and an `end` also take moments, so a window can open and close with a line of dialogue. A line is a range and passes whole: `Video.during(h, line, …)`. Two windows of one view that open and last alike need a `key` each.

A window that leaves its end out closes with the shot. It stays open as long as the shot is drawn, so through a fade out, what was on at the shot's last frame is still on.

`Video.within(now, window)` says whether a window is open without drawing anything, for a color or a count that switches.

## Another moment

`Video.at` draws part of a view at another moment: a replay in slow motion, or another shot's first frame as a callback. It takes a window and an `age`, the seconds into it to draw at.

```ts
import { Animation, Video } from "corte-video"

const Recap = (h: Video.H, now: Video.Now) =>
  h.label.style({ fontSize: 96, opacity: 1 - Animation.progress(now) }).children("earlier")

// From four seconds in, the shot's first two seconds again, at half speed.
export const Shot = Video.view({
  name: "Shot",
  view: (h) =>
    Video.during(h, { start: "4 seconds", length: "4 seconds" }, (replaying) =>
      Video.at(h, { length: "2 seconds", age: replaying.age / 2 }, (replay) => Recap(h, replay)),
    ),
})
```

To draw another shot at one of its moments, give `Video.at` that shot's whole `now` instead, as [Reading the cut](/docs/films/timeline#reading-the-cut) shows.

## Motion blur

`Video.shutter` gives a moving part of a view motion blur.

```ts
import { Video } from "corte-video"

export const Spinner = Video.view({
  name: "Spinner",
  view: (h) =>
    Video.shutter(h, { open: 0.5, samples: 8 }, (now) =>
      h.group
        .geometry({ at: { x: 160, y: 90 } })
        .style({ transform: { origin: { x: 0, y: 0 }, rotation: now.age * 960 } })
        .children(h.rect.geometry({ width: 76, height: 9 }).style({ fill: "#FF6443" })),
    ),
})
```

`open` is the share of a frame the exposure spans, half by default. The callback runs once for each sample with that sample's `now`, and components inside read the same time through `Video.Time`. Put the moving shape and its animated transform inside the callback, and keep sharp elements beside it.

Each sample costs a drawing of what the callback returns, so keep the blurred part small. At a cut, the samples stay inside the current shot. The samples are drawn in one layer: its `geometry` places that layer in the parent, and `{ width: "fill", height: "fill" }` gives its contents a box to align in. Give sibling shutters distinct `key`s.

## Another size

`Video.sized` draws part of a view at another size, which the views inside read through `Video.Size`. A split screen lays the same card out twice, each at half the frame's width:

```ts
import { Video } from "corte-video"

const Card = Video.view({
  name: "Card",
  reads: { size: Video.Size },
  view: (h) =>
    h.group.overlap({ align: "center" }).children(h.label.style({ fontSize: h.reads.size.width / 12 }).children("hi")),
})

export const Split = Video.view({
  name: "Split",
  view: (h) =>
    h.group.row().children(
      Video.sized(h, { key: "left", width: 960, height: 1080 }, () => Card(h, {})),
      Video.sized(h, { key: "right", width: 960, height: 1080 }, () => Card(h, {})),
    ),
})
```

It clips nothing: add `.style({ clip: "box" })` to cut what spills. Two of the same size side by side need a `key` each.

## Limits

A shutter takes from 1 to 64 `samples`, 8 by default. With no exposure or one sample, it draws once at the current time.
