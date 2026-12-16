---
title: Shaders
summary: Write a source or a filter as an SkSL shader that reads drawings, lists of points and grids of numbers.
order: 3
---

A shader runs once for every pixel, so it draws whole frames fast where a TypeScript `draw` would loop. Write one when the picture is a formula of the pixel's position: a ripple, a glow, a title that melts.

```ts
import { Schema } from "effect"
import { Pixels, Scene, Video } from "corte-video"

const picture = Pixels.input.picture("picture")
export const Melt = Pixels.source("Melt", {
  params: Schema.Struct({ t: Schema.Finite, drip: Schema.Finite, tint: Scene.Color }),
  sksl: Pixels.sksl`
  half4 main(float2 p) {
    float2 uv = p / canvasSize;
    float fall = drip * (0.5 + 0.5 * sin(uv.x * 40.0 + t)) * uv.y;
    half4 seen = ${picture.sample}(float2(uv.x, uv.y - fall));
    return half4(seen.rgb * half3(tint), seen.a);
  }`,
})

export const Melting = Video.view({
  name: "Melting",
  reads: { time: Video.Time },
  view: (h) =>
    h.pixels
      .source(Melt.with({ t: h.reads.time.age, drip: 0.2, tint: "#FFD0F0",
        picture: h.label.geometry({ align: "center" }).style({ fontSize: 200, fill: "#FFFFFF" }).children("MELT"),
      }))
      .geometry({ width: "fill", height: "fill" }),
})
```

Give `Pixels.source` or `Pixels.filter` a `Pixels.sksl` template in place of `draw`. It defines `half4 main(float2 p)` and returns premultiplied RGBA. In a source, `p` is in pixels from the top left of `canvasSize`. In a filter, `p` is in the layer's units, as `reach` and `layerSize` are, and `layer.eval(p)` reads the layer or the filter before. `canvasSize`, `layerSize` and `layer` are reserved names.

## Params

Each param becomes a uniform of its name:

| Param | SkSL type |
|---|---|
| `Schema.Finite` | `float` |
| `Schema.Int`, `Schema.Boolean` | `int` (a boolean is 1 or 0) |
| `Scene.Color` | `float3`, red, green and blue |
| A tuple of 2 to 4 numbers | `float2` to `float4`, or `int2` to `int4` |
| A square tuple of tuples | `float2x2`, `float3x3` or `float4x4`, one column per inner tuple |

An optional param left out is zero. Time is a param like any other.

## Drawings a shader reads

Make an input once with `Pixels.input.picture(name)`, interpolate its reads in the template, and give `.with` the params and the drawings in one object. `${picture.sample}(uv)` reads the drawing from 0 to 1 on each axis, `${picture.cells}()` gives its size in pixels, and `${picture.load}(int2(x, y))` reads one pixel.

Each drawing fills the source's box, and a view inside reads that box through `Video.Size`. `Video.texture(size, drawing)` gives a drawing a size of its own. Changing the source's `resolution` changes how many pixels the shader samples, not the text or layout. If one view draws the same source twice, key each: `h.pixels.key("left").source(...)`.

## Shared functions, lists and grids

A `Pixels.declare` template defines one function any shader can call. A shader gets one copy of each function it calls, even through other functions, and needs every input they read.

```ts
import { Pixels, Video } from "corte-video"

const mask = Pixels.input.picture("mask")
const points = Pixels.input.list("points", { size: 2, max: 16 })
const glow = Pixels.declare`float glow(float2 uv) {
  float light = 0.0;
  for (int i = 0; i < ${points.max}; ++i) {
    if (i < ${points.count}()) {
      light += exp(-40.0 * distance(uv, ${points.load}(i)));
    }
  }
  return light * ${mask.sample}(uv).a;
}`
const Shine = Pixels.filter("Shine", {
  sksl: Pixels.sksl`half4 main(float2 p) {
    half4 c = layer.eval(p);
    return half4(mix(c.rgb, half3(c.a), half(min(1.0, ${glow}(p / layerSize)))), c.a);
  }`,
})

export const Light = Video.view({
  name: "Light",
  view: (h) => h.layer.style({
    fill: "#183355",
    filters: [Shine.with({
      mask: h.ellipse.style({ fill: "white" }),
      points: Pixels.list([0.3, 0.5, 0.7, 0.5], { size: 2 }),
    })],
  }),
})
```

`Shine` needs a `mask` and `points` because `glow` reads both. SkSL loops need a constant bound: `${points.max}` supplies it, and `${points.count}()` is how many entries this frame gave, down to zero. A load past the end reads zero.

A grid holds numbers over one or more axes, such as a curve to look up. Make the input with `Pixels.input.grid("curve", { dimensions: 1 })` and give it `Pixels.grid([0, 0.7, 1], { cells: [3], low: [0], high: [1], at: "corners" })`. A 2D grid lists x fastest. `sample` blends across the box and `load` reads one cell. Values sit at cell centers unless you say `at: "corners"`. Reads past the edge clamp; `edge: "repeat"` or `"zero"` on a picture or grid input changes that.

corte copies a list's or grid's numbers when it's made, so make one that doesn't change outside the view and reuse it.

## Limits

A list or grid holds one to four floats an entry and up to 8192 entries an axis, as raw float32 with no color conversion; the GPU may sample at half precision. More entries than `max` fails the frame. A shader that doesn't compile fails the first frame that uses it, with its name and line. `corte frame --json` lists shaders and list counts under `pixelPrograms`. A saved scene keeps a list's shape but not its numbers: to draw it apart from the film, give them again with `.with`.
