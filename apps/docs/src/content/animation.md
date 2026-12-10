---
title: Animation
summary: Every frame is a function of its moment. Easing, interpolation, springs, typing and randomness.
order: 5
---

There is no playhead to keep in sync and no state that carries from one frame to the next. A view reads its frame and returns what that frame looks like. Frame 600 renders as fast as frame 0, and two renders of the same frame are identical.

The `Animation` module is plain math on a frame number. Each example below is a view you can drop in a shot.

## Progress and easing

`Animation.progress(frame, { from, to, easing })` is 0 at the starting frame `from` and 1 at the ending frame `to`. It holds those values outside the span. If `to` is at or before `from`, it jumps to 1 at `to`. Easing defaults to `Easing.linear`. Use `Easing.easeIn`, `Easing.easeOut`, `Easing.easeInOut`, `Easing.backIn`, `Easing.backOut` or `Easing.elasticOut` to change the motion between the endpoints.

```ts
import { Animation, Easing, Video } from "corte-video"

export const Slide = Video.view({
  name: "Slide",
  reads: { time: Video.Time },
  view: (h) => {
    const slide = Animation.progress(h.reads.time.frame, { from: 30, to: 50, easing: Easing.easeOut })
    return h.rect.geometry({ at: { x: 120 + 600 * slide, y: 300 }, width: 120, height: 120 }).style({ fill: "#FF6443" })
  },
})
```

To animate between moments rather than frames, such as from when a line starts to when it ends, use `Moment.progress(now.at, { from, to, easing })` (see [Films](/docs/compositions)).

### Design a curve

Use the same curve in motion, a transition, an audio fade or a keyframe envelope. Changing the duration stretches the curve over the new span. Its input runs from 0 to 1, and the output can overshoot or move backwards between those endpoints. Transitions sample progress on the film's frame grid, so changing the frame rate can move the visible frame of a sharp jump.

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

`Easing.cubicBezier` uses the two control points of CSS `cubic-bezier`. In a `piecewise` curve, each point after the first can ease the way to it. Repeating a progress value makes a jump there. For a curve defined by a formula, `Easing.sample(t => t ** 1.5, { segments: 256 })` approximates it with straight lines between samples. Create that value once and reuse it. Read any curve with `Easing.evaluate(curve, progress)`, or put `Easing.Easing` in a Schema to store the curve in JSON or pass it to an Effect UI component.

`Easing.steps(4)` divides the span into four equal intervals and jumps at the end of each. It holds at 0 through the first interval, then returns 0.25 at 25% elapsed and reaches 1 at the end. Use `Easing.steps(1)` to hold until a single jump at the end. To see that final jump within a shot, end the motion on its last visible frame or earlier.

## Interpolate

`Animation.interpolate(frame, points, easing)` reads a value off `[frame, value]` points, and holds the first and last values outside them:

```ts
import { Animation, Easing, Video } from "corte-video"

export const Card = Video.view({
  name: "Card",
  reads: { time: Video.Time },
  view: (h) => {
    const { frame } = h.reads.time
    const y = Animation.interpolate(
      frame,
      [
        [0, 720],
        [24, 360],
        [90, 360],
        [110, -200],
      ],
      Easing.easeInOut,
    )
    // A point can carry the easing of the way to it.
    const lift = Animation.interpolate(frame, [
      [84, 0],
      [87, -0.08, Easing.easeOut],
      [108, 1, Easing.backOut],
    ])
    // The card's middle rides the frame's middle line at `y`, and it scales about its middle.
    return h.rect
      .geometry({ at: { x: "50%", y }, anchor: "center", width: 400, height: 240 })
      .style({ fill: "#FFFAED", radius: 16, transform: { scale: 1 + 0.2 * lift } })
  },
})
```

Two points on the same frame make a step: `[[30, 0], [30, 1]]` jumps to 1 on frame 30. Points out of order throw.

A track that comes as data, from a file or a model's answer, is decoded with `Animation.Track` first:

```ts
import { Schema } from "effect"
import { Animation } from "corte-video"

const track = Schema.decodeUnknownSync(Animation.Track)(
  JSON.parse('[[0, 0], [30, 1, { "_tag": "Preset", "name": "easeOut" }]]'),
)

export const at = (frame: number) => Animation.interpolate(frame, track)
```

## Springs

`Animation.spring` is a damped spring in physical units, so it feels the same at 24, 30 or 60 fps. Lower `damping` overshoots more; `delay` starts it later, in frames.

```ts
import { Animation, Video } from "corte-video"

export const Pop = Video.view({
  name: "Pop",
  reads: { time: Video.Time },
  view: (h) => {
    const { frame, fps } = h.reads.time
    const scale = Animation.spring({ frame, fps, delay: 12, damping: 9 })
    return h.ellipse
      .geometry({ align: "center", width: 400, height: 400 })
      .style({ fill: "#5B3DD5", transform: { scale } })
  },
})
```

Pass the result straight to the view. corte clamps opacities to [0, 1] and sizes to 0 and up; a negative scale mirrors.

## Typing

`Animation.typewriter` reveals text a character at a time. It counts graphemes, not code points, so emoji and accented letters appear whole.

```ts
import { Animation, Video } from "corte-video"

export const Typing = Video.view({
  name: "Typing",
  reads: { time: Video.Time },
  view: (h) =>
    h.group
      .overlap({ padding: { x: 160 }, align: { x: "start", y: "center" } })
      .children(
        h.label
          .style({ fontSize: 72, fill: "#FFFAED" })
          .children(Animation.typewriter("HELLO, WORLD. 👋", h.reads.time.frame, { start: 12, perFrame: 0.5 })),
      ),
})
```

## Randomness

Frames render in any order, several at once, so there's no "next" random number. `Animation.random(seed, ...keys)` returns a number in [0, 1) that is always the same for the same seed and keys:

```ts
import { Animation, Video } from "corte-video"

const stars = Array.from({ length: 40 }, (_, index) => ({
  x: `${100 * Animation.random(7, index, 0)}%` as const,
  y: `${55 * Animation.random(7, index, 1)}%` as const,
  size: 1 + 3 * Animation.random(7, index, 2),
}))

export const Sky = Video.view({
  name: "Sky",
  reads: { time: Video.Time },
  view: (h) => {
    const { frame } = h.reads.time
    return h.group(
      ...stars.map((star, index) =>
        h.ellipse
          .key(String(index))
          .geometry({ at: { x: star.x, y: star.y }, anchor: "center", width: 2 * star.size, height: 2 * star.size })
          // A flicker that changes every frame, and is the same every render.
          .style({ fill: "#FFFFFF", opacity: 0.6 + 0.4 * Animation.random(index, frame) }),
      ),
    )
  },
})
```

`Animation.noise(t, seed)` is smooth randomness: a value in [-1, 1) that eases between random values at whole numbers of `t`. A hand-held camera drifts by slow noise; a shake adds faster noise that dies away:

```ts
import { Animation, Video } from "corte-video"

export const Handheld = Video.view({
  name: "Handheld",
  reads: { time: Video.Time },
  view: (h) => {
    const { frame } = h.reads.time
    const hit = 45
    const shake = frame < hit ? 0 : 6 * Math.max(0, 1 - (frame - hit) / 20)
    // The picture moves, and is a twentieth bigger than the frame, so its edges never show.
    return h.rect.geometry({ width: "fill", height: "fill" }).style({
      fill: "#22203A",
      translate: {
        x: 12 * Animation.noise(frame / 40, 1) + shake * Animation.noise(frame / 2, 3),
        y: 8 * Animation.noise(frame / 40, 2) + shake * Animation.noise(frame / 2, 4),
      },
      transform: { scale: 1.05 },
    })
  },
})
```
