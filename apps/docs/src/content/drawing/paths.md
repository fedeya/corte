---
title: Paths
summary: Draw lines between other drawings, measure and trim a path, place things along it, edit its points and cut filled shapes.
order: 2
---

An outline you can draw, measure and reshape: an arrow between two labels, a route drawn on with a marker riding it, lights along a cable, a window cut from a shape.

## Draw from another node's geometry

```ts
import { Video } from "corte-video"

export const Diagram = Video.view({
  name: "Diagram",
  view: (h) => {
    const input = Video.ref(h.id("input"))
    const output = Video.ref(h.id("output"))
    const outputTop = output.point({ x: "center", y: "start" })
    const [topLeft, topRight, bottomRight, bottomLeft] = output.box({ padding: 8 }).corners

    return h.group.overlap({ padding: 80 }).children(
      h.group.row({ gap: 120, align: "center" }).children(
        h.label.id(input.id).style({ fontSize: 42 }).children("Input"),
        h.label.id(output.id).style({ fontSize: 42 }).children("Output"),
      ),
      h.path.moveTo(input.point({ x: "end", y: "center" }))
        .lineTo(output.point({ x: "start", y: "center" }))
        .style({ stroke: { paint: "#BCB1FF", width: 3 } }),
      h.path.moveTo(topLeft).lineTo(topRight).lineTo(bottomRight).lineTo(bottomLeft).closePath()
        .style({ stroke: { paint: "#BCB1FF", width: 2 } }),
      h.label.geometry({ at: outputTop, anchor: { x: "center", y: "end" } })
        .style({ fontSize: 24 }).children("Final result"),
    )
  },
})
```

`Video.ref(h.id("name"))` follows a drawing's laid-out box. Give the drawing `.id(ref.id)`. `h.id` is scoped to the view instance. In a list, write `h.id("card", item.id)`, with keys that stay distinct as strings.

- `ref.point({ x, y })` is a point of the box: each axis is `start`, `center`, `end` or a percentage, and `offset` moves it in the target's pixels.
- `ref.box({ padding })` is the box grown by `padding` of the target's pixels, with its four `corners`.

The point turns and scales with its drawing and that drawing's groups.

`h.path.moveTo(point)` starts a path through such points or absolute `{ x, y }`. Continue with `.lineTo`, `.cubicTo({ control1, control2, to })`, another `.moveTo` for a new contour, and `.closePath()`. The points resolve in the group's coordinates after layout. These paths, and drawings placed with `geometry({ at, anchor })`, take no space in layout. `at` puts the drawing's `anchor` on the point, before its own `translate` or `transform`.

### Across views

A `Film.overlay` started inside a shot looks for IDs in its own drawing, then in the shot's picture: pass the target's ID to both views through props. In a transition, each shot's overlays follow their own picture. Other overlays, nests and textures resolve IDs on their own. Draw a dependent element only while its targets exist.

## A path in its own box

`h.path.source(...)` draws a path in a layout box of its own. Pass SVG path data, such as `"M 0 0 L 100 50"`, or a decoded `Path.Path`. A string is checked when the view builds its scene. `.d(...)` is the same setter for a string. Call `.viewBox()` after the source. The other methods go before or after it.

## Measure and trim a path

```ts
import { Option, Schema } from "effect"
import { Path, Video } from "corte-video"

const route = Schema.decodeSync(Path.Path)("M 20 150 C 90 0 210 0 280 150")

const DrawRoute = (h: Video.H, progress: number) => {
  const visible = Path.trim(route, { from: 0, to: progress })
  const { position } = Path.sample(route, progress)
  return h.group.geometry({ width: 300, height: 180 }).children(
    Option.isSome(visible) && h.path.source(visible.value)
      .geometry({ at: { x: 0, y: 0 }, anchor: "start", width: 300, height: 180 })
      .style({ stroke: { paint: "#FF9F1C", width: 6, cap: "round" } }),
    h.ellipse.geometry({ at: position, anchor: "center", width: 14, height: 14 })
      .style({ fill: "#FFFAED" }),
  )
}
```

Decode `Path.Path` once, from SVG path data. It needs a positive, finite length.

- `Path.sample(path, progress)` gives the `position` and tangent at a share of the length. For a distance, pass `distance / Path.length(path)`.
- `Path.trim(path, { from, to })` gives the piece between two shares, or `None`. Animate `to` to draw a line on, or both ends to send a highlight along it.

The stroke and the marker share an origin and a fixed box, so their group moves them together. A `viewBox` on the stroke alone would map only the stroke, not the points `Path.sample` reports.

To reveal a picture with a brush, put the trimmed stroke inside `h.mask`:

```ts
import { Option, Schema } from "effect"
import { Assets, Path, Video } from "corte-video"

const photo = Assets.image("Valley", new URL("./valley.jpg", import.meta.url))
const brush = Schema.decodeSync(Path.Path)("M 0 60 C 140 0 260 120 400 60")
const box = { width: 400, height: 120 }

const Reveal = (h: Video.H, progress: number) => {
  const visible = Path.trim(brush, { from: 0, to: progress })
  return h.group.geometry(box).children(
    Option.isSome(visible) && h.group.geometry(box).children(
      h.mask(h.path.source(visible.value).style({ stroke: { paint: "#FFFFFF", width: 64, cap: "round" } })),
      h.image.source(photo).geometry(box).style({ fit: "cover" }),
    ),
  )
}
```

:::Callout{tone="warning"}
A mask with no drawings leaves its group fully visible. When `Path.trim` gives `None`, leave out the whole masked group, as here, not just the mask.
:::

## Place points and deform an outline

```ts
import { Result, Schema } from "effect"
import { Path, Video } from "corte-video"

const cable = Schema.decodeSync(Path.Path)("M20 60 Q110 140 220 60")

const Lights = (h: Video.H, phase: number) => {
  const curve = Result.getOrThrow(Path.warp(cable, ({ x, y }) => ({ x, y: y + 10 * Math.sin(x / 36 - phase) })))
  const { x, y, width } = Path.bounds(curve)
  const lights = Path.resample(curve, { maxSpacing: 14 }).flatMap(({ points }) => points)
  return h.group.geometry({ width: 240, height: 160 }).children(
    h.path.source(curve).style({ stroke: { paint: "#64748B", width: 2 } }),
    h.label.geometry({ at: { x: x + width, y: y - 24 }, anchor: "end" }).style({ fontSize: 16, fill: "#BCCCDC" })
      .children(`${lights.length} lights`),
    lights.map((at) => h.ellipse.geometry({ at, anchor: "center", width: 6, height: 6 }).style({ fill: "#FFD48F" })),
  )
}
```

- `Path.warp(path, f)` moves every point through `f` and joins them with straight segments. Lower `maxSegmentLength` for a smoother curve.
- `Path.bounds(path)` is the box around the curve itself, before stroke or layout. A straight horizontal or vertical path has zero height or width: pad it before using it as a `.viewBox(...)`.
- `Path.resample(path, { maxSpacing })` places points evenly along each contour, ends included, a closed contour's seam once. Lengthening a curve can change their number.

## Edit a path's commands

A path is also a list of commands. Build one with `Path.moveTo`, `Path.lineTo` and the other constructors, and draw it with `h.path.commands`:

```ts
import { Result } from "effect"
import { Path, Video } from "corte-video"

const stops = [{ x: 100, y: 20 }, { x: 200, y: 80 }]
const steps: Path.Commands = [Path.moveTo({ x: 20, y: 80 }), ...stops.map(Path.lineTo)]
const route = Result.getOrThrow(Path.fromCommands(steps))

const Route = (h: Video.H, progress: number) =>
  h.group.geometry({ width: 220, height: 100 }).children(
    h.path.commands(steps).style({ stroke: { paint: "#BCB1FF", width: 3 } }),
    h.ellipse.geometry({ at: Path.sample(route, progress).position, anchor: "center", width: 12, height: 12 })
      .style({ fill: "#FFFAED" }),
  )
```

`h.path.commands` draws in the parent group's coordinates. `Path.fromCommands` measures the same steps, to move the marker or to draw with `h.path.source` in a box of its own. `.append(...)` extends a path.

To change an outline, read it with `Path.commands(path)`, edit the list and measure it again:

```ts
import { Result, Schema } from "effect"
import { Path, Video } from "corte-video"

const original = Schema.decodeSync(Path.Path)("M20 160 C90 25 190 25 260 160")
const steps = Path.commands(original)

const Bend = (h: Video.H, drop: number) => {
  const updated = steps.map((command): Path.Command => {
    if (command[0] !== "C") return command
    const [, firstHandle, secondHandle, to] = command
    return Path.cubicTo({ control1: firstHandle, control2: { ...secondHandle, y: secondHandle.y + drop }, to })
  })
  const edited = Result.getOrThrow(Path.fromCommands(updated))
  return h.path.source(edited).geometry({ width: 280, height: 200 })
    .style({ stroke: { paint: "#C5F7D1", width: 4 } })
}
```

Each command is a letter and absolute points, such as `["L", { x: 120, y: 50 }]`. The list starts with `M`. `Z` closes a contour and a new `M` starts another. SVG shorthand comes out as explicit control points. The list is immutable: map it to a new one.

The constructors also take points from `Video.ref`, control points included. Such a path is known only after layout, so draw it with `h.path.commands`. To decode one from data, use `Path.LinkedCommands`, or `Schema.Array(Path.LinkedCommand)` for a fragment.

## Cut and offset filled shapes

A `Path.Region` is the area an outline fills. Regions combine like cut paper:

```ts
import { Effect, Result, Schema } from "effect"
import { Assets, Path, Video } from "corte-video"

const photo = Assets.image("Valley", new URL("./valley.jpg", import.meta.url))

// Two overlapping windows, joined once while the shot is prepared.
export const windows = Effect.gen(function* () {
  const decode = Schema.decodeEffect(Path.Region)
  const left = yield* decode("M20 20 H150 V120 H20 Z")
  const right = yield* decode("M120 40 H240 V140 H120 Z")
  return yield* Effect.fromResult(Path.union(left, right))
})

// A wipe that opens them from left to right.
export const Wipe = (h: Video.H, windows: Path.Region, progress: number) => {
  const front = Schema.decodeSync(Path.Region)(`M0 0 H${250 * progress} V160 H0 Z`)
  const opening = Result.getOrThrow(Path.intersect(windows, front))
  const box = { width: 260, height: 160 }
  return h.group.geometry(box).children(
    h.mask(h.path.source(opening).geometry(box).style({ fill: "#FFFFFF" })),
    h.image.source(photo).geometry(box).style({ fit: "cover" }),
  )
}
```

Decode a region with `Schema.decodeEffect(Path.Region)`, or turn a path into one with `Path.region(path, { fillRule })`. With `"evenodd"`, nested contours make holes. The default is `"nonzero"`. Open contours close.

- `Path.union(a, b)` joins two regions, and `Path.intersect(a, b)` keeps their overlap.
- `Path.subtract(plate, opening)` cuts a hole in a plate.
- `Path.offset(shape, { distance: 8, join: "round" })` grows a border. A negative distance shrinks the shape, and can erase it.
- `Path.outline(path, stroke)` is the area a stroke covers, caps, joins and dashes included.
- `Path.boundary(region)` is a region's outline as a path to measure or trim, or `None`.
- `Path.toSvg(region)` gives SVG path data, for `clip: { d }`.

They return a `Result`, so a view can use them directly. `Effect.fromResult` carries their errors into a shot's preparation. An empty intersection still draws a path in the mask, so it hides the image, unlike a mask with no drawings. Give the mask and the picture the same origin and box.

## Checking it

`corte inspect --json` shows a named drawing's resolved `geometry.corners` and `geometry.bounds`, and a path's `path.d` with the `path.transform` to frame pixels. A missing target, a duplicate ID or a cycle is a layout error naming the drawing and the frame. An ID can't be empty. An arc's radii can't be negative, and a zero radius draws a line.
