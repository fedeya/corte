---
title: Animation
summary: Every frame is a function of its moment. Windows, easing, interpolation, overshoot and randomness.
order: 5
---

There is no playhead to keep in sync and no state that carries from one frame to the next. A view reads its moment and returns what that moment looks like. A frame ten minutes in renders as fast as the first, and two renders of the same frame are identical.

The `Animation` module is plain math on that moment. A view computes with seconds and writes a length of time in words, `"0.4 seconds"`, so a motion lasts as long at 24 frames a second as at 60. Each example below is a view you can drop in a shot.

## Progress and easing

`Animation.progress(now, window, { easing })` says how far the film is through a window of time: 0 until the window opens, 1 from where it closes. Easing defaults to `Easing.linear`. Use `Easing.easeIn`, `Easing.easeOut`, `Easing.easeInOut`, `Easing.backIn`, `Easing.backOut`, `Easing.elasticOut` or `Easing.spring({ overshoot })` to change the motion between the two ends.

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

### Windows

A window is written one of four ways. A `start` or an `end` is a moment of the film, such as a mark the timeline returned (see [Films](/docs/films)), or a span of time into the shot, `"2 seconds"`. A length is always in words or a `Duration`, never a bare number.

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

A window opens on the frame its start falls in and is closed from the frame its end falls in, so two windows that meet at a mark never both draw on one frame. `Video.within(now, window)` says whether a window is open, for what is on or off: a color, a weight, a count. `Video.during(h, window, (now) => …)` draws only while it's open (see [Films](/docs/films)).

Use `Video.within(now, { start: hit, length: "1 frame" })` for a flash and `Animation.progress(now, { last: "4 frames" })` for a four-frame exit. These count whole frames of the current clock. A 24 fps reel inside a 60 fps film keeps its own rate. A motion written in seconds keeps its duration when the rate changes.

For plain arithmetic a view has three numbers, all in seconds: `now.age` since the shot began, `now.remaining` until it ends, and `Video.since(now, mark)` since a mark, below 0 before it. A wheel that turns a quarter turn a second is `rotation: 90 * now.age`.

`Animation.progress` also takes a number that isn't time, with the two numbers it runs between: `Animation.progress(level, { from: -60, to: 0 }, { easing: Easing.easeOut })` is how full a meter is at a level in dB.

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

`Easing.steps(4)` divides the span into four equal intervals and jumps at the end of each. It holds at 0 through the first interval, then returns 0.25 at 25% elapsed and reaches 1 at the end. Use `Easing.steps(1)` to hold until a single jump at the end. To see that final jump within a shot, end the window before the shot ends.

### Past the end and back

A pop, a slam and a settle run past their end and come back. That is the easing's job, and the window's length says how long it takes. `Easing.backOut` runs about a tenth past and settles once:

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

Where nothing should pass its end, as an opacity, use `Easing.easeOut`.

For what lands with weight, `Easing.spring({ overshoot })` runs past its end, swings back under it and settles, as something on a spring does. `overshoot` says how far past the first swing goes: `0.3` peaks at 130% of the way. Each swing is that much of the one before, so a larger number also rings for longer.

```ts
import { Animation, Easing, Video } from "corte-video"
import type { Moment } from "corte-video"

const bounce = Easing.spring({ overshoot: 0.3 })

export const pop = (now: Video.Now, hit: Moment.Moment) =>
  Animation.progress(now, { start: hit, length: "1 second" }, { easing: bounce })
```

The whole settling fits the window, so the motion is at rest when the window closes and the window's length says how long it takes: the same spring over `"0.5 seconds"` is twice as quick.

Pass the result straight to the view. corte clamps opacities to [0, 1] and sizes to 0 and up; a negative scale mirrors.

## Interpolate

`Animation.interpolate(now, points, { easing })` reads a value off a track of `[at, value]` points, and holds the first and last values outside them. Each `at` is a moment of the film or a span of time into the shot:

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

Two points at the same place make a step: `[["1 second", 0], ["1 second", 1]]` jumps to 1 a second in.

`Animation.interpolate` also takes a number, with points at numbers in ascending order: an angle against a level, or a move in seconds from a mark, `Animation.interpolate(Video.since(now, mark), [[0, 0], [0.5, 1]])`. There, points out of order throw. A track that comes as data, from a file or a model's answer, is decoded with `Animation.Track(Schema.Finite)` first:

```ts
import { Schema } from "effect"
import { Animation, Video } from "corte-video"
import type { Moment } from "corte-video"

// Its points are seconds.
const track = Schema.decodeUnknownSync(Animation.Track(Schema.Finite))(
  JSON.parse('[[0, 0], [1, 1, { "_tag": "Preset", "name": "easeOut" }]]'),
)

export const at = (now: Video.Now, mark: Moment.Moment) => Animation.interpolate(Video.since(now, mark), track)
```

## Tracks of any value

`Animation.interpolate` reads a track of values a schema describes, given `{ as: schema }`. What a value does between two keys comes from its schema. A number eases, and so do a whole number, rounded so a count goes through each value, and a `Scene.Color`, through OKLab. A literal, a boolean and a string are choices that change at their key and hold until the next one. A struct, a tuple or a record by name of those goes field by field. That is what animates, as in the animation tools, whose controls are numbers, colors and choices: any other schema, a bigint, a date, an optional field, a value that may be null, fails saying where, unless `Animation.overrideToInterpolator` gives it its own way. Where an easing runs past a key to a value the schema doesn't take, such as a lid past fully shut, the value stops at the key.

```ts
import { Schema } from "effect"
import { Animation, Scene } from "corte-video"

// A sky from dawn to noon, a point that moves, and which of three drawings of a flag is shown.
export const sky = (t: number) => Animation.interpolate(t, [[0, "#F2A65A"], [1, "#7FB2E5"]], { as: Scene.Color })
export const spot = (t: number) =>
  Animation.interpolate(
    t,
    [
      [0, { x: 0, y: 0 }],
      [1, { x: 300, y: 80 }],
    ],
    { as: Scene.Translation },
  )
export const flag = (t: number) =>
  Animation.interpolate(t, [[0, 1], [0.3, 2], [0.6, 3]], { as: Schema.Literals([1, 2, 3]) })
```

`Animation.toInterpolator(schema)` mixes two values by a weight the same way, two colors or two whole poses, except that a choice is the second's from halfway. `Animation.overrideToInterpolator` gives a schema a way of its own, as `Schema.overrideToEquivalence` gives it its own equality: a zoom that doubles at each step.

```ts
import { Schema } from "effect"
import { Animation } from "corte-video"

const Zoom = Schema.Finite.pipe(
  Animation.overrideToInterpolator(() => (from: number, to: number, share: number) => from * (to / from) ** share),
)
export const zoom = (t: number) => Animation.interpolate(t, [[0, 1], [1, 4]], { as: Zoom })
```

## Poses

A character is a view whose props are its controls: how far its head is turned, how shut its lids are, which mouth and which eye drawing show. Its drawing reads them, and another view that takes the same props, a `Space.view` posing a model, is the same character in another style. A performance is those props over time, built the way an animator builds it: a rest pose, then gestures laid over it, one over the other.

`Animation.overlay(t, keys, { as })` lays keys of some of a struct's fields over the pose under it and gives back the whole pose, the pose it was given with those fields laid over it. Overlays stack in the order `pipe` gives them, so a performance reads top to bottom as it's layered. Each field is in from its first key to its last: before its first key the pose under it shows, or it comes in over `fadeIn`; after its last key it holds, or gives the pose back over `fadeOut`. `end` gives every field back at a point, keys after it or not, as a line that's cut short. `weight` is how much of it shows. A choice, such as which eye drawing, is the overlay's from halfway into a fade or a weight, and between its keys it changes at its key.

A control that poses others, a head's turn that moves its jaw and swaps its eye, is a track of a smaller struct's whole values read at that control and spread over the pose: it holds its ends.

```ts
import { pipe, Schema } from "effect"
import { Animation, Moment, Scene, Video } from "corte-video"

const Turn = Schema.Struct({
  jaw: Scene.Translation,
  farEye: Schema.Literals(["full", "threeQuarter", "none"]),
})
const Face = Schema.Struct({ ...Turn.fields, yaw: Schema.Finite, lid: Schema.Finite, cheek: Scene.Color })
type Face = typeof Face.Type
const rest: Face = { jaw: { x: 0, y: 0 }, farEye: "full", yaw: 0, lid: 0.15, cheek: "#E8B0A0" }

export const Head = Video.view({
  name: "Head",
  props: Face,
  view: (h) => {
    const { jaw, farEye, lid, cheek } = h.props
    const eye = { full: 24, threeQuarter: 14, none: 0 }[farEye]
    return h.group(
      h.ellipse.geometry({ width: 160, height: 200 }).style({ fill: "#F2D3B8" }),
      h.ellipse.geometry({ at: { x: 40, y: 90 }, width: 30, height: 18 }).style({ fill: cheek }),
      eye > 0 && h.ellipse.geometry({ at: { x: 50, y: 70 }, width: eye, height: 24 * (1 - lid) }),
      h.rect.geometry({ at: { x: 60 + jaw.x, y: 150 + jaw.y }, width: 40, height: 8 }),
    )
  },
})

// The turn, keyed at the head's yaw: the jaw goes, and the far eye is swapped at its keys.
const turn = (face: Face): Face => ({
  ...face,
  ...Animation.interpolate(
    face.yaw,
    [
      [-1, { jaw: { x: -40, y: 6 }, farEye: "none" }],
      [-0.5, { jaw: { x: -22, y: 3 }, farEye: "threeQuarter" }],
      [0, { jaw: { x: 0, y: 0 }, farEye: "full" }],
    ],
    { as: Turn },
  ),
})

// A blink, shut at its mark, for any pose with lids.
const Lids = Schema.Struct({ lid: Schema.Finite })
const blink = (t: number) => Animation.overlay(t, [[0, { lid: 1 }]], { as: Lids, fadeIn: 0.05, fadeOut: 0.1 })

// An idle that blinks every four seconds; a startled glance from a mark over it, with a blink of
// its own, the head coming round and the cheeks flushing; then the turn the glance's yaw makes.
export const Reaction = Video.view({
  name: "Reaction",
  props: Schema.Struct({ alarm: Moment.Moment }),
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    const since = Video.since(now, h.props.alarm)
    const face = pipe(
      rest,
      blink((now.age % 4) - 3.5),
      blink(since - 0.15),
      Animation.overlay(since, [[0.9, { yaw: -0.6, cheek: "#E85050" }]], { as: Face, fadeIn: 0.6 }),
      turn,
    )
    return Head(h, { props: face })
  },
})
```

A revision stays where it's made: dropping the glance's blink is deleting its line, retiming the reaction is moving the mark, and a new rest pose shows through every overlay that doesn't key what changed. Something added on top, a breath that adds to the yaw, is a function of the pose in the same `pipe`: `(face) => ({ ...face, yaw: face.yaw + 0.02 * Math.sin(now.age * 2) })`.

Keys that come as data, mouth cues from a file, decode with `Animation.Track` and the struct's fields made optional, and `end` closes the mouth where the line is cut:

```ts
import { Schema, Struct } from "effect"
import { Animation } from "corte-video"

const Mouth = Schema.Struct({ mouth: Schema.Literals(["rest", "open", "closed", "round"]) })
const cues = Schema.decodeUnknownSync(Animation.Track(Mouth.mapFields(Struct.map(Schema.optionalKey))))(
  JSON.parse('[[0, { "mouth": "open" }], [0.34, { "mouth": "closed" }], [0.38, { "mouth": "round" }]]'),
)
// The mouth over a face, `seconds` into a take that's cut after `length` seconds.
export const said = <A extends typeof Mouth.Type>(face: A, seconds: number, length: number) =>
  Animation.overlay(face, seconds, cues, { as: Mouth, end: length, fadeOut: 0.08 })
```

Keys can be at the film's marks too, read with the view's `now`, with fades as spans in words: `Animation.overlay(now, [[on, { lit: true }]], { as: Sign, fadeIn: "0.2 seconds" })`. A key that sets a value its field doesn't take, or a field the struct doesn't have, fails saying which.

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
    // Which frame this is: for what changes on every frame, never for a length of time.
    const frame = Video.frame(h.reads.time)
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

`Video.frame(now)` is the number of the frame being drawn, counted from the shot's first. It's for what is a frame's own, as that flicker or a frame counter. A motion written with it would change speed with the frame rate.

`Animation.noise(t, seed)` is smooth randomness: a value in [-1, 1) that eases between random values at whole numbers of `t`, so `Animation.noise(2 * now.age, seed)` changes its mind twice a second. A hand-held camera drifts by slow noise; a shake adds faster noise that dies away:

```ts
import { Animation, Video } from "corte-video"

export const Handheld = Video.view({
  name: "Handheld",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    // A hit a second and a half in, and a shake that dies away in the 0.7 seconds after it.
    const dying: Video.Window = { start: "1.5 seconds", length: "0.7 seconds" }
    const shake = Video.within(now, dying) ? 6 * (1 - Animation.progress(now, dying)) : 0
    // The picture moves, and is a twentieth bigger than the frame, so its edges never show.
    return h.rect.geometry({ width: "fill", height: "fill" }).style({
      fill: "#22203A",
      translate: {
        x: 12 * Animation.noise(0.75 * now.age, 1) + shake * Animation.noise(15 * now.age, 3),
        y: 8 * Animation.noise(0.75 * now.age, 2) + shake * Animation.noise(15 * now.age, 4),
      },
      transform: { scale: 1.05 },
    })
  },
})
```

## Many copies of a drawing

Use `h.instances.placements(rows).children(...drawings)` to repeat a component or several drawings together. The children form one group, drawn once per frame. Each row places a copy at `x` and `y` in the batch's box, in drawing order. Rotation is clockwise in degrees and scale is uniform around the group's center. A white drawing takes the color of its tint.

The group sizes itself from its children. An ellipse that fills its parent needs a size from its geometry or another child. Use `Video.sized(h, { width: 32, height: 32 }, () => Star(h, {}))` to give a component its own `Video.Size`. Otherwise it reads the surrounding size. Strokes and shadows can extend past the group's edges without changing the center. The batch's own `geometry` sets the box that clips all the copies.

```ts
import { Animation, Points, Video } from "corte-video"

const grid = Points.grid({ columns: 32, rows: 18, spacing: 40 })

export const Ripple = Video.view({
  name: "Ripple",
  reads: { time: Video.Time },
  view: (h) => {
    const dots = grid.map(({ id, x, y }) => ({
      id, x, y,
      scale: 1 + 0.5 * Math.sin(x / 80 + y / 60 - 5 * h.reads.time.age),
      tint: Animation.random(7, id) < 0.5 ? "gold" : "tomato",
    }))
    return h.group(
      h.instances.placements(dots).children(
        h.ellipse.geometry({ width: 20, height: 20 }).style({ fill: "white" }),
      ),
    )
  },
})
```

`Points.along(path, { spacing: 10 })` gives positions and unit tangents. Turn a copy to follow its tangent with `Math.atan2(tangent.y, tangent.x) * 180 / Math.PI`. For a filled region such as a text cluster's outline, `Points.inside(region, { spacing: 3 })` keeps grid points inside the ink. `Points.scatter(region, { count: 500, seed: 4 })` samples random positions and returns a Result because an empty or very sparse fill can run out of attempts.

### Choosing between drawings

For several different drawings in one ordered sequence, declare the variants first. Each row picks one name. The same two forms work in a Space view with spatial components and `Space.Instance` rows.

```ts
import { Scene, Video } from "corte-video"

export const Marks = Video.view({
  name: "Marks",
  view: h => {
    const shapes = {
      dot: h.ellipse.geometry({ width: 8, height: 8 }).style({ fill: "white" }),
      line: h.rect.geometry({ width: 24, height: 2 }).style({ fill: "white" }),
    }
    const rows: Scene.Placement<keyof typeof shapes>[] = [
      { x: 60, y: 50, variant: "dot", tint: "gold" },
      { x: 70, y: 50, variant: "line", opacity: 0.5 },
      { x: 80, y: 50, variant: "dot", tint: "tomato" },
    ]
    return h.instances.variants(shapes).placements(rows)
  },
})
```

### Births and lifetimes

`Animation.emit` gives the births alive at the requested time. For a moving source, sample its position at `born`. For its motion since birth, use `life.age` in seconds. Each birth keeps its own `id` as older ones leave.

```ts
import { Animation, Video } from "corte-video"

export const sparks = (now: Video.Now) =>
  Animation.emit(now, { during: { length: "2 seconds" }, perSecond: 800, lifetime: "1 second" })
    .map(({ id, born, life }) => ({
      id,
      x: 100 + 400 * born.age + (Animation.random(9, id) - 0.5) * 160 * life.age,
      y: 300 - 350 * life.age + 400 * life.age ** 2,
      opacity: 1 - Animation.progress(life),
    }))
```

Pass these to `h.instances.placements(sparks(now)).children(dot)`. For a burst use `{ at: "1 second", count: 500, lifetime: "1 second" }`. Use `.style({ blendCopies: "plus" })` to add their light together before compositing the batch.

A seek visits only births within the longest possible lifetime, up to a million candidates. A variable lifetime supplies that bound as `{ max, duration }`. Motion is a pure calculation at the frame being drawn. There is no simulation to replay or state shared between frames. The cost of preparing and drawing the placements still grows with their count. Use `corte frame --json` to see the count and bounds of each batch and the count for each selected variant.

## State that carries from step to step

What has to remember how it got where it is, a rope, a flock, a chain of springs, can't be worked
out from the time alone. `Animation.simulate` steps such a state at a fixed rate, in the timeline,
from the moment of the film it runs at, and keeps the numbers each step writes. Any view reads them
at its moment with `Animation.sample`: the two steps either side, in a straight line between them. Frame 500 then reads
the same drawn alone, after frame 900, in order or on another thread, and a moment between frames,
under a shutter or in slow motion, reads between steps.

```ts
import { Animation, Film, Video } from "corte-video"
import { Effect } from "effect"

// Ten beads on a string, pinned at the left and dropped from straight out.
const beads = 10
const rope = Animation.simulate({
  rate: 240,
  length: "5 seconds",
  values: beads * 2,
  start: () => Effect.sync(() => {
    const now = Float64Array.from({ length: beads * 2 }, (_, i) => (i % 2 === 0 ? (i / 2) * 40 : 0))
    const before = Float64Array.from(now)
    return {
      write: (into) => into.set(now),
      advance: (seconds) => {
        // Verlet: each bead keeps its speed and falls; then each link is pulled back to 40 apart.
        for (let i = 2; i < now.length; i += 2) {
          const [x, y] = [now[i] ?? 0, now[i + 1] ?? 0]
          now[i] = 2 * x - (before[i] ?? 0)
          now[i + 1] = 2 * y - (before[i + 1] ?? 0) + 900 * seconds * seconds
          before[i] = x
          before[i + 1] = y
        }
        for (let pass = 0; pass < 20; pass++) {
          for (let i = 2; i < now.length; i += 2) {
            const dx = (now[i] ?? 0) - (now[i - 2] ?? 0)
            const dy = (now[i + 1] ?? 0) - (now[i - 1] ?? 0)
            const pull = (Math.hypot(dx, dy) - 40) / Math.hypot(dx, dy) / (i === 2 ? 1 : 2)
            now[i] = (now[i] ?? 0) - dx * pull
            now[i + 1] = (now[i + 1] ?? 0) - dy * pull
            if (i > 2) {
              now[i - 2] = (now[i - 2] ?? 0) + dx * pull
              now[i - 1] = (now[i - 1] ?? 0) + dy * pull
            }
          }
        }
      },
    }
  }),
})

const Rope = (swing: Animation.Simulation) =>
  Video.view({
    name: "Rope",
    reads: { time: Video.Time },
    view: (h) => {
      const at = Animation.sample(swing, h.reads.time)
      return h.group.style({ fill: "#F4EFE6" }).children(
        ...Array.from({ length: beads }, (_, i) =>
          h.ellipse
            .geometry({ at: { x: 600 + (at[i * 2] ?? 0), y: 200 + (at[i * 2 + 1] ?? 0) }, width: 16, height: 16 })
            .style({ fill: "#202020" }),
        ),
      )
    },
  })

export default Film.make({
  video: { width: 1280, height: 720, fps: 30 },
  timeline: () =>
    Effect.gen(function* () {
      const swing = yield* rope
      yield* Film.shot(Rope(swing), { length: "5 seconds" })
    }),
})
```

The stepper's state is its own: start it fresh in `start`, which is given the moment the
simulation starts at, never share it with another simulation, and take anything random from
`Animation.random(seed, ...)`. Write numbers that read right on a straight line between steps: an
angle that keeps turning past 360 rather than one that wraps round. A step that writes a number that isn't
finite fails the simulation with `Animation.SimulationError`, naming the step. Records cost
`values` 32-bit numbers a step: a minute at 240 steps a second of 20 values is 1.1 MB. Bodies that
fall and collide are already simulated by [`Physics`](pixels-and-3d#bodies-that-fall-hit-and-stack).
