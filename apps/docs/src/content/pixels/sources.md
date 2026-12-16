---
title: Sources of pixels
summary: Fill a box of the frame with pixels a TypeScript function draws, load what it needs once, and let the render draw it on every core.
order: 1
---

A source of pixels is code that fills a canvas, shown in the frame like an image: a pattern, a height map, a plot of a million points.

## Draw a source

```ts
import { Schema } from "effect"
import { Film, Pixels, Video } from "corte-video"

const Rings = Pixels.source("Rings", {
  params: Schema.Struct({ phase: Schema.Finite }),
  draw: ({ width, height, rgba }, { phase }) => {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const ring = Math.sin(Math.hypot(x - width / 2, y - height / 2) / 8 - phase) > 0 ? 255 : 0
        rgba.set([ring, ring, ring, 255], (y * width + x) * 4)
      }
    }
  },
})

const Hypnosis = Video.view({
  name: "Hypnosis",
  reads: { time: Video.Time },
  view: (h) => h.pixels.source(Rings.with({ phase: h.reads.time.age * 3 })),
})

export default Film.entry(
  Film.make({
    video: { width: 1280, height: 720, fps: 30 },
    timeline: () => Film.shot(Hypnosis, { length: "4 seconds" }),
  }),
)
```

`draw` fills a canvas of straight (not premultiplied) RGBA, as many pixels across as the frame shows. `h.pixels.source(Rings.with(params))` puts it in a view, and with no geometry it fills the room it's given. `draw` must be a pure function of the canvas and the params, so for pixels that move, pass the time as a param.

## Load what it needs first

A source that needs a file, a model or a service the film provides gets it first with `load`:

```ts
import { Effect, FileSystem, Schema } from "effect"
import { SharedMemory } from "effect/workers"
import { Film, Pixels, Video } from "corte-video"

// A height map read from a file once, drawn as gray, `rise` lifting it.
export const Terrain = Pixels.source("Terrain", {
  params: Schema.Struct({ rise: Schema.Finite }),
  load: Pixels.load(
    Schema.Struct({ heights: SharedMemory.schema(Uint8Array) }),
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const read = yield* fs.readFile(new URL("./heights.raw", import.meta.url).pathname)
      const heights = SharedMemory.make(Uint8Array, read.length)
      heights.set(read)
      return { heights }
    }),
  ),
  draw: ({ width, height, rgba }, { rise }, _inputs, { heights }) => {
    for (let at = 0; at < width * height; at++) {
      const shade = Math.min(255, (heights[at % heights.length] ?? 0) + rise)
      rgba.set([shade, shade, shade, 255], at * 4)
    }
  },
})

export const terrain = Film.make({
  video: { width: 640, height: 360, fps: 30 },
  timeline: () => Effect.gen(function* () {
    const ground = yield* Terrain.prepare
    const Hills = Video.view({
      name: "Hills",
      view: (h) => h.pixels.source(ground.with({ rise: 32 })),
    })
    yield* Film.shot(Hills, { length: "1 second" })
  }),
})
```

`Pixels.load(data, effect)` pairs a Schema with an Effect that returns the data in its encoded form. `draw` gets the decoded data as its last argument. Prepare the source in the timeline with `yield* Terrain.prepare` and draw what it gives you: the film's type then carries the load's errors and services. The load runs once, even if the timeline runs again.

## Drawing on every core

When a source is slow, `corte render` draws it on threads of its own, one for each frame it draws at once. Each thread loads the film's file again, finds the source by its definition at module scope, and is sent the loaded data. The load and the film's services run only on the render's own thread.

:::Callout{tone="warning"}
Define a source at module scope, and let `draw` read only its canvas, params, inputs and data. A seed picked with `Math.random()` as the file loads, or a value the film changes later, is a different value on each thread. Take randomness from `Animation.random(seed, ...keys)`, with the seed as a param.
:::

Each thread decodes the data with the Schema, so a decode can build a lookup structure on every thread. Each gets its own copy, except typed arrays described with `SharedMemory.schema`, which all threads share: use them for anything large.

## Resolution

A source draws only as many pixels as its box covers. `.style({ resolution, sampling: "pixelated" })` draws fewer and scales them up as squares. Inside a [layer](/docs/drawing/effects-and-layers), it draws at the layer's resolution under the layer's filters. A 3D world in one bit works the same way: a world with `antialias: false` inside a dithered layer, so its edges step like the layer's pixels.

## Checking it

`corte render --json` counts the frames each source drew on threads in `sourcesOnThreads`. A source no thread could draw is drawn on the main thread and named in `sourcesOnMainThread`, with a `reason` and a `message`. Data the Schema can't decode fails the preparation with a `Pixels.InvalidDataError`.
