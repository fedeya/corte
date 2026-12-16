---
title: The timeline
summary: Put shots on screen one after another, time a picture and a sound to the same moment, and read the laid-out film from a view.
order: 3
---

The timeline is the edit: which view is on screen when, and what plays under it. Write it as an Effect program where `yield*` means "then" and `Effect.sleep` waits in film time.

## Shots

`Film.shot(view, program)` puts a view on screen while `program` runs. What the program returns becomes the view's props. Here the ball's view gets the two moments it needs, when the ball drops and when it lands, and a thud plays exactly when it lands:

```ts
import { Effect, Schema } from "effect"
import { Animation, Easing, Film, Moment, Sound, Video } from "corte-video"

const thud = Sound.synth("thud", {
  length: "0.4 seconds",
  points: { hit: "15 millis" },
  render: (age, noise) => (age < 0.015 ? 0 : noise() * Math.exp(-(age - 0.015) * 12)),
})

const Ball = Video.view({
  name: "Ball",
  props: Schema.Struct({ drop: Moment.Moment, land: Moment.Moment }),
  reads: { time: Video.Time },
  view: (h) => {
    const { drop, land } = h.props
    const fall = Animation.progress(h.reads.time, { start: drop, end: land }, { easing: Easing.easeIn })
    return h.group
      .style({ fill: "#101018" })
      .children(
        h.ellipse
          .geometry({ at: { x: "50%", y: 80 + 460 * fall }, anchor: "center", width: 120, height: 120 })
          .style({ fill: "#E8543A" }),
      )
  },
})

export default Film.entry(
  Film.make({
    video: { width: 1280, height: 720, fps: 30 },
    timeline: () =>
      Film.shot(
        Ball,
        Effect.gen(function* () {
          yield* Effect.sleep("0.4 seconds")
          const drop = yield* Film.now
          yield* Effect.sleep("0.7 seconds")
          const land = yield* Film.now
          yield* Sound.play(thud, { sync: "hit" }) // the thud's hit point lands now
          yield* Effect.sleep("1 second")
          return { drop, land }
        }),
      ),
  }),
)
```

Nothing here counts frames. Change the sleep before the landing, and the ball's motion and the thud both move with it. The moments returned as props are the one source of truth the picture and the sound share. `Film.shot` returns what its program returns, so a later shot can use a moment from an earlier one.

- A film lasts until its last shot ends. `video` holds only the size and the frame rate.
- Frame rates are whole numbers, or NTSC rates written as a division, `30000 / 1001` for 29.97. corte keeps them exact.

## What a timeline may do

The timeline runs more than once while corte lays the film out, for example to measure how long each voice line takes. Only the shots, sounds and lines of the last run are kept. Anything else it does, such as a log or a write, happens once per run.

So don't do real work in it, such as fetching data. Load that in a Layer and read it as a service (see [Services](/docs/films/props-and-services#services)).

Film time never waits on the real world. A timeline that waits on a file, a request or a promise fails the layout with a `WaitsOutsideError` that names the shot. `Random` in a timeline is seeded, so every layout is the same.

## How long a shot lasts

When a view takes no props and nothing happens during its shot, give it just a `length`. A shot with a program lasts as long as the program, unless `length` says otherwise:

```ts
import { Effect } from "effect"
import { Film, Tempo, Video } from "corte-video"

const Title = Video.view({
  name: "Title",
  view: (h) => h.label.geometry({ align: "center" }).style({ fontSize: 72, fill: "#FFFFFF" }).children("Title"),
})
const Credits = Video.view({
  name: "Credits",
  view: (h) => h.label.geometry({ align: "center" }).style({ fontSize: 72, fill: "#FFFFFF" }).children("Fin"),
})

export const timeline = Effect.gen(function* () {
  yield* Film.shot(Title, { length: "3 seconds" }) // exactly 3 seconds
  yield* Film.shot(Title, { key: "again", length: yield* Tempo.bars(2) }) // two bars at the current tempo
  yield* Film.shot(Credits, Effect.sleep("2 seconds"), { length: { atLeast: "4 seconds" } }) // 4 seconds, or longer if the program runs longer
})
```

A program that runs past a fixed `length` fails the layout with a `ShotOverrunError` that says by how much. A later cut never moves without you noticing.

Two shots of the same view need different `key`s. A key is unique in the film: it names the shot in `corte timeline`, in `--shot` and in errors.

When a shot ends, its Scope closes. A loop or an overlay started in it stops at the cut. A sound played once keeps playing to its end. Cleanup that waits in film time delays the cut.

### Lengths in frames

A length in frames counts from the frame the cut falls in. For a one-frame insert, write `Film.shot(Title, { length: "1 frame" })`. At 10 fps, an insert that starts at 190 ms ends at 200 ms, which leaves its program 10 ms. A video's or a nest's `length` follows the same rule. A source trim (`from` or `to`) and a sound's length stay in time.

Other lengths in frames work the same way:

- `Transition.fade("5 frames")` blends the two frames before the cut and three starting with the cut.
- A caption can stay up for `linger: "2 frames"`.
- `Film.still(prepared, Title, { at: "1 frame" })` draws a shot's second frame.

`Film.make` uses the film's rate. To lay out a timeline alone that counts frames, give it one: `Film.layout(timeline, { fps: 24 })`. For another rate, lay it out again, so sounds and later cuts follow the edit.

## Reading the cut

`Cut.Cut` holds the film laid out. A view reads it to show another part of the film, as a cold open shows a moment from later, or a landing calls back to the opening:

```ts
import { Option } from "effect"
import { Cut, Video } from "corte-video"

const Hook = Video.view({ name: "Hook", reads: { time: Video.Time }, view: (h) => h.group() })

// The landing draws the opening's first frame again, as the film drew it.
export const Landing = Video.view({
  name: "Landing",
  reads: { cut: Cut.Cut },
  view: (h) => {
    const hook = Option.gen(function* () {
      const shot = yield* Cut.find(h.reads.cut, Hook)
      const now = yield* Cut.time(h.reads.cut, shot.start, { shot })
      return Video.at(h, { key: "hook", now }, () => Hook(h, { props: shot.props }))
    })
    return h.group(Option.getOrNull(hook))
  },
})
```

- `Cut.find(cut, View)` finds the shot a view is drawn in, with its start, end and props.
- `Cut.time(cut, moment, { shot })` is the `now` that shot's view gets at a moment, ready for `Video.at`.
- `Cut.at(cut, moment)` gives the shot on screen at a moment.
- `Cut.is(View)` tells a shot by its view: `Option.exists(Cut.at(cut, now.at), Cut.is(Night))`.

The shots in `prepared.shots` and the ones a view reads in `cut.shots` have the same shape, `Cut.Shot`. Each keeps its exact `start` and `end` alongside `startFrame` and `durationInFrames`. A transition has its own frame range, centred on the cut. If that range spans no frames, the picture cuts straight to the next shot.

For where a moment falls on the beat, see [Keeping time with the beat](/docs/films/beat).
