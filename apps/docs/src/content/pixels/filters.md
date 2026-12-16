---
title: Filters of your own
summary: Write a filter that redraws a layer's pixels and stays on the layer as it moves, scales and leaves the frame.
order: 2
---

A layer's `filters` take corte's own, such as `Filters.Grain`, and yours: a vignette, a smear, a color rule of your own.

```ts
import { Effect, Schema } from "effect"
import { Film, Filters, Pixels, Video } from "corte-video"

// A vignette: the layer darker toward the edges of its box, wherever it is.
const Vignette = Pixels.filter("Vignette", {
  params: Schema.Struct({ amount: Schema.Finite }),
  draw: ({ width, height, rgba, box }, { amount }) => {
    const middle = { x: box.left + box.width / 2, y: box.top + box.height / 2 }
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const far = Math.hypot((x - middle.x) / box.width, (y - middle.y) / box.height) * 2
        const shade = 1 - amount * Math.min(1, far * far)
        const at = (y * width + x) * 4
        for (let channel = at; channel < at + 3; channel++) rgba[channel] = (rgba[channel] ?? 0) * shade
      }
    }
  },
})

const Postcard = Video.view({
  name: "Postcard",
  reads: { time: Video.Time },
  view: (h) =>
    h.layer
      .geometry({ at: { x: 160 + h.reads.time.age * 120, y: 160 }, width: 640, height: 400 })
      .style({
        fill: "#E8D5B0",
        filters: [
          // New grain every two frames: the seed is the frame a hold on twos began on.
          Filters.Grain.with({ amount: 0.08, size: 2, seed: Video.frame(Video.posterize(h.reads.time, { frames: 2 })) }),
          Vignette.with({ amount: 0.6 }),
        ],
      })
      .children(h.label.geometry({ align: "center" }).style({ fontSize: 72, fill: "#3A2A1A" }).children("Greetings")),
})

export default Film.entry(
  Film.make({
    video: { width: 1280, height: 720, fps: 30 },
    timeline: () => Film.shot(Postcard, Effect.void, { length: "4 seconds" }),
  }),
)
```

`Pixels.filter` is written like a [source](/docs/pixels/sources). Filters apply in the order of the layer's `filters`. `draw` gets the canvas it writes, its params, the layer as it drew, and the data its `load` made. The canvas starts as a copy of the layer, so write only what changes, and read neighbours from the layer, which doesn't change.

## Stay on the layer

The canvas holds what the frame shows of the layer. `canvas.box` says where the layer's box is on it, and `canvas.scale` how many pixels make one unit of the layer. Measure from them, as the vignette does, and what you draw stays on the layer as it moves, scales and runs off the frame.

A filter that reads pixels around the one it writes, such as a blur, says how far with `reach: (params) => units`, in the layer's units. The layer is then drawn that much past the frame's edge, so what the filter reads there is still the layer. The reaches of a layer's filters add up.

## Loading and threads

A filter loads and is prepared as a source is, and a slow one draws on threads under the [same rules](/docs/pixels/sources#drawing-on-every-core). Run `corte docs Pixels.filter.options.draw` for every field of the canvas. To write one as a shader, see [Shaders](/docs/pixels/shaders).
