---
title: Progress and easing
summary: Run a motion over a window of time, shape it with an easing curve, overshoot and settle, and read values off a keyframe track.
order: 1
---

Most motion in a film is a value going from one number to another over a stretch of time. This guide covers the two tools for it: `Animation.progress` for one move, and `Animation.interpolate` for a track of keyframes.

## Progress

```ts
import { Animation, Easing, Video } from "corte-video"

export const Slide = Video.view({
  name: "Slide",
  reads: { time: Video.Time },
  view: (h) => {
    // A second into the shot, it slides across in 0.7 seconds.
    const slide = Animation.progress(
      h.reads.time,
      { start: "1 second", length: "0.7 seconds" },
      { easing: Easing.easeOut },
    )
    return h.rect.geometry({ at: { x: 120 + 600 * slide, y: 300 }, width: 120, height: 120 }).style({ fill: "#FF6443" })
  },
})
```

`Animation.progress(now, window, { easing })` says how far the film is through a window of time: 0 until the window opens, 1 from where it closes. Multiply it into whatever moves: a position, a scale, an opacity.

The easing shapes the way between the two ends. It's `Easing.linear` unless you pass one. The common ones are `Easing.easeIn`, `Easing.easeOut`, `Easing.easeInOut`, `Easing.backIn`, `Easing.backOut`, `Easing.elasticOut` and `Easing.spring({ overshoot })`.

`Animation.progress` also takes a number that isn't time, with the two numbers it runs between. `Animation.progress(level, { from: -60, to: 0 }, { easing: Easing.easeOut })` is how full a meter is at a level in dB.

## Windows

```ts
import { Animation, Easing, Video } from "corte-video"
import type { Moment } from "corte-video"

export const moves = (now: Video.Now, drop: Moment.Moment, land: Moment.Moment, line: Moment.Range) => ({
  // A length from a start. Without a start, the shot's first while.
  slam: Animation.progress(now, { start: land, length: "0.4 seconds" }, { easing: Easing.backOut }),
  enter: Animation.progress(now, { length: "0.8 seconds" }, { easing: Easing.easeOut }),
  // Between a start and an end. A line, a sound or a shot is one, and passes whole.
  fall: Animation.progress(now, { start: drop, end: land }, { easing: Easing.easeIn }),
  read: Animation.progress(now, line),
  // A length up to an end: the lead-in to a line.
  lead: Animation.progress(now, { end: line.start, length: "0.3 seconds" }),
  // The last while of the shot.
  leave: 1 - Animation.progress(now, { last: "0.4 seconds" }),
  // No window: through the whole shot.
  whole: Animation.progress(now),
})
```

A `start` or an `end` is a moment of the film, such as a mark the [timeline](/docs/films/timeline) returned, or a span of time into the shot, `"2 seconds"`. A length is always in words or a `Duration`, never a bare number.

A window opens on the frame its start falls in, and is closed from the frame its end falls in. Two windows that meet at a mark never both draw on one frame.

- `Video.within(now, window)` says whether a window is open. Use it for what is on or off: a color, a weight, a count.
- `Video.during(h, window, (now) => …)` draws only while the window is open: see [The moment](/docs/films/time).
- `Video.within(now, { start: hit, length: "1 frame" })` is a one-frame flash, and `Animation.progress(now, { last: "4 frames" })` a four-frame exit. Frames count whole frames of the current clock, so a 24 fps reel inside a 60 fps film keeps its own rate. Seconds keep their duration at any rate.

For plain arithmetic a view has three numbers, all in seconds: `now.age` since the shot began, `now.remaining` until it ends, and `Video.since(now, mark)` since a mark, below 0 before it.

## Past the end and back

```ts
import { Animation, Easing, Video } from "corte-video"

export const Pop = Video.view({
  name: "Pop",
  reads: { time: Video.Time },
  view: (h) => {
    const scale = Animation.progress(
      h.reads.time,
      { start: "0.4 seconds", length: "0.4 seconds" },
      { easing: Easing.backOut },
    )
    return h.ellipse
      .geometry({ align: "center", width: 400, height: 400 })
      .style({ fill: "#5B3DD5", transform: { scale } })
  },
})
```

A pop, a slam and a settle run past their end and come back. That's the easing's job, and the window's length says how long it takes. `Easing.backOut` runs about a tenth past and settles once. Where nothing should pass its end, as an opacity, use `Easing.easeOut`.

For what lands with weight, `Easing.spring({ overshoot })` runs past its end, swings back under it and settles, as something on a spring does:

```ts
import { Animation, Easing, Video } from "corte-video"
import type { Moment } from "corte-video"

const bounce = Easing.spring({ overshoot: 0.3 })

export const pop = (now: Video.Now, hit: Moment.Moment) =>
  Animation.progress(now, { start: hit, length: "1 second" }, { easing: bounce })
```

`overshoot` says how far the first swing goes: `0.3` peaks at 130% of the way. Each swing is that much of the one before, so a larger number also rings longer. The whole settling fits the window, so the motion is at rest when the window closes. The same spring over `"0.5 seconds"` is twice as quick.

Pass the result straight to the view. corte clamps opacities to [0, 1] and sizes to 0 and up. A negative scale mirrors.

## Design a curve

```ts
import { Easing, Transition } from "corte-video"

export const glide = Easing.cubicBezier({ x1: 0.22, y1: 0.8, x2: 0.3, y2: 1 })
export const settle = Easing.piecewise([
  [0, 0],
  [0.68, 1.08, glide],
  [1, 1, Easing.easeInOut],
])
export const wipe = Transition.wipe("0.6 seconds").pipe(Transition.easing(glide))
```

A curve is a value you use anywhere: a motion, a transition, an audio fade or a keyframe track. Its input runs from 0 to 1. Its output can overshoot or move backwards in between. A longer window stretches the same curve over more time.

- `Easing.cubicBezier` takes the two control points of CSS `cubic-bezier`.
- `Easing.piecewise` runs through points. Each point after the first can name the easing of the way to it. Repeat a progress value to jump there.
- `Easing.sample(t => t ** 1.5, { segments: 256 })` follows a formula in straight lines between samples. Make it once and reuse it.
- `Easing.steps(4)` jumps at the end of each quarter: 0 through the first, 0.25 at 25%, 1 at the end. `Easing.steps(1)` holds until one jump at the end. To see that last jump in a shot, end the window before the shot ends.

Read any curve with `Easing.evaluate(curve, progress)`. To store a curve in JSON or pass it to an Effect UI component, put `Easing.Easing` in a Schema.

A transition samples its progress on the film's frame grid, so a change of frame rate can move a sharp jump to another frame.

## Keyframes

```ts
import { Animation, Easing, Video } from "corte-video"

export const Card = Video.view({
  name: "Card",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    const y = Animation.interpolate(
      now,
      [
        ["0 seconds", 720],
        ["0.8 seconds", 360],
        ["3 seconds", 360],
        ["3.7 seconds", -200],
      ],
      { easing: Easing.easeInOut },
    )
    // A point can carry the easing of the way to it.
    const lift = Animation.interpolate(now, [
      ["2.8 seconds", 0],
      ["2.9 seconds", -0.08, Easing.easeOut],
      ["3.6 seconds", 1, Easing.backOut],
    ])
    // The card's middle rides the frame's middle line at `y`, and it scales about its middle.
    return h.rect
      .geometry({ at: { x: "50%", y }, anchor: "center", width: 400, height: 240 })
      .style({ fill: "#FFFAED", radius: 16, transform: { scale: 1 + 0.2 * lift } })
  },
})
```

`Animation.interpolate(now, points, { easing })` reads a value off a track of `[at, value]` points. Each `at` is a moment of the film or a span of time into the shot. Before the first point and after the last, the track holds their values. Two points at the same time make a step: `[["1 second", 0], ["1 second", 1]]` jumps to 1 a second in.

`Animation.interpolate` also takes a plain number, with points at numbers in ascending order: an angle against a level, or a move in seconds from a mark, `Animation.interpolate(Video.since(now, mark), [[0, 0], [0.5, 1]])`. Points out of order throw.

A track that comes as data, from a file or a model's answer, is decoded with `Animation.Track` first. Its points are seconds:

```ts
import { Schema } from "effect"
import { Animation, Video } from "corte-video"
import type { Moment } from "corte-video"

const track = Schema.decodeUnknownSync(Animation.Track)(
  JSON.parse('[[0, 0], [1, 1, { "_tag": "Preset", "name": "easeOut" }]]'),
)

export const at = (now: Video.Now, mark: Moment.Moment) => Animation.interpolate(Video.since(now, mark), track)
```
