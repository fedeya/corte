---
title: Nests
summary: Lay out a timeline of its own and play it as footage, for a split screen, a replay, a picture in a picture or a screen in 3D.
order: 6
---

A nest is a film inside the film. Reach for one when the same edit shows up more than once, or inside another picture: a split screen, a replay, a picture in a picture, a screen in a 3D scene.

## Making and playing a nest

`Film.nest` lays out a timeline of its own and hands it back as footage. Play it with `Footage.play` and draw it with `h.video.clip`, as many times as you like:

```ts
import { Effect, Schema } from "effect"
import { Film, Footage, Video } from "corte-video"

const Card = Video.view({
  name: "Card",
  view: (h) => h.group.style({ fill: "#22203A" }),
})

const Split = Video.view({
  name: "Split",
  props: Schema.Struct({ left: Footage.Clip, right: Footage.Clip }),
  reads: { time: Video.Time },
  view: (h) => {
    const { left, right } = h.props
    return h.group
      .row()
      .children(
        h.video.clip(left, h.reads.time).geometry({ width: "fill", height: "fill" }),
        h.video.clip(right, h.reads.time).geometry({ width: "fill", height: "fill" }),
      )
  },
})

export const timeline = Effect.gen(function* () {
  const edit = yield* Film.nest("edit", Film.shot(Card, Effect.sleep("4 seconds")), {
    size: { width: 960, height: 1080 },
  })
  yield* Film.shot(
    Split,
    Effect.gen(function* () {
      const left = yield* Footage.play(edit)
      const right = yield* Footage.play(edit, { length: "4 seconds", rate: 0.5, gain: 0 }) // half speed, silent
      yield* Film.until(left.end)
      return { left, right }
    }),
  )
})
```

Making a nest takes no time on the film's timeline. `Film.until(left.end)` holds the shot until the left copy ends.

A nest's sound is mixed once, alone, in its own time, as a film's is. Each placement plays that mix, with a stem for each role, as a clip of footage plays a video's sound.

A nest keeps its own speed. A title played at double speed in a replay still runs at its original speed when opened alone. Every nest keeps its own caption cues, and the root draws captions once, over the final picture.

## Working on one nest

Every command takes `--nest <name>` to work on one nest alone:

```sh
corte frame Film.ts --nest edit --at 1s
```

From code, start with the prepared film and open a nest by name with `Film.nestOf`. Nests inside nests open the same way:

```ts
import { Effect } from "effect"
import { Film } from "corte-video"

export const replayTitle = <E>(film: Film.Prepared<E>) =>
  Effect.gen(function* () {
    const replay = yield* Film.nestOf(film, "replay")
    return yield* Film.nestOf(replay, "title")
  })
```

The root lists every nest defined, even an unused one, and each nest lists the nests it plays at any depth. The keys of `layout.nests` are the names you can open. The same title used in two edits shares one prepared film.
