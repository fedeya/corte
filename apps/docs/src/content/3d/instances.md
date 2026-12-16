---
title: Copies and levels of detail
summary: Share one mesh across a scene, repeat a part thousands of times, and draw a simpler version of what's far away.
order: 11
---

A chess set has sixteen pawns, a forest a thousand trees, a fountain three hundred sparks a second. Reach for this guide when a world holds many of the same thing.

## A mesh made once

Make a mesh outside the view and pass it to `h.mesh`. Every component that draws it shares it.

```ts
import { Space, Video } from "corte-video"
import { Schema } from "effect"

const pawn = Space.lathe({
  profile: [[0, 0], [0.34, 0], [0.3, 0.12], [0.12, 0.52], [0.2, 0.58], [0.12, 0.86], [0, 0.9]],
})

const Piece = Space.view({
  name: "Piece",
  props: Schema.Struct({ file: Schema.Finite, rank: Schema.Finite }),
  view: (h) => h.mesh(pawn).position([h.props.file, 0, h.props.rank]),
})

const Board = Space.view({
  name: "Board",
  view: (h) =>
    h.world
      .camera({ position: [8, 7, 8], projection: { kind: "orthographic", height: 9 } })
      .children(
        h.box.position([0, -0.1, 0]).scale([8, 0.2, 8]).material({ color: "#CBBFA9" }),
        Piece(h, { key: "white", props: { file: 0.5, rank: 2.5 } }),
        Piece(h, { key: "black", props: { file: -0.5, rank: -2.5 } }),
      ),
})

export const Chess = Video.view({ name: "Chess", view: (h) => h.space(Board(h, {})) })
```

Don't change a shared mesh's buffers. To animate geometry, use the builders in the tree, such as `h.tube.geometry(...)`, which remake it when their numbers change. Files from `Assets.image` and `Assets.model` load on first use and are shared the same way.

| Mesh | Makes |
|---|---|
| `Space.box({ width, height, depth, radius })` | A box, its edges rounded to `radius` |
| `Space.plane({ width, height, repeat })` | A flat rectangle facing +z |
| `Space.sphere({ radius })`, `Space.cylinder({ radius, height })` | A sphere, a cylinder |
| `Space.lathe({ profile })` | `[radius, height]` points turned round y: chess pieces, vases |
| `Space.extrude({ shape, depth })` | A flat `[x, y]` polygon made solid: arrows, logos |
| `Space.tube({ points, radius })` | A circle swept through 3D points: cables, rope, a horn |
| `Space.sweep({ points, shape })` | Any polygon swept along points: beams, rails, mouldings |
| `Space.loft({ sections })` | Loops of 3D points joined in order: a car's body, a bottle |
| `Space.thicken(mesh, { thickness })` | An open surface given a wall. Returns a `Result` |
| `Space.combine(parts)` | Several meshes merged into one, so a crowd is a thousand things, not a thousand times their parts |
| `Assets.model(path, { size })` | An OBJ, glTF or GLB file. See [Models from files](/docs/3d/models) |

[Curves, surfaces and solids](/docs/3d/modeling) covers curves, tubes, sweeps, lofts and walls.

## Repeating a component

Give `h.instances` the placements and put the part to repeat in its children: a mesh, a group with lamps, or a component. Here births from `Animation.emit` become a shower of sparks:

```ts
import { Animation, Space, Video } from "corte-video"

const Spark = Space.view({
  name: "Spark",
  view: (h) =>
    h.group(
      h.sphere.scale(0.07).material({ emission: 4 }),
      h.sphere.position([0, -0.1, 0]).scale([0.03, 0.2, 0.03]).material({ emission: 1 }),
    ),
})

export const Fountain = Space.view({
  name: "Fountain",
  reads: { time: Video.Time },
  view: (h) => {
    const sparks = Animation.emit(h.reads.time, { during: {}, perSecond: 300, lifetime: "2 seconds" })
    const rows = sparks.map(({ id, life }): Space.Instance => {
      const t = life.age
      const angle = id * 2.4
      return {
        position: [t * Math.cos(angle), 5 * t - 3 * t * t, t * Math.sin(angle)],
        tint: id % 3 ? "#FFB54C" : "#FFF4D0",
        opacity: 1 - Animation.progress(life),
      }
    })
    return h.world
      .camera({ position: [0, 1, 8], projection: { kind: "perspective", fov: 40 } })
      .children(h.instances.placements(rows).children(Spark(h, {})))
  },
})
```

A row can set `position`, `rotation`, `scale`, `target`, `up`, and the anchors and joints of [Moving parts](/docs/3d/kinematics). The batch moves like a group, and batches inside batches multiply. `tint` multiplies the copy's colors. Its alpha and `opacity` fade each surface and dim each lamp. Every lamp in every copy lights the whole scene, so give sparks an emissive material, not a lamp, when only they should glow.

The children are built once a shutter sample, and every copy shares their pose, materials and textures. To follow a point on one copy, put its row in the chain: `Space.placement([batch, row, part])`.

In a Video view, `h.instances` places drawings in pixels, and repeating `h.space(...)` repeats the finished picture. Repeat parts inside the world when each copy needs its own depth, light and shadows.

## Variants

For copies that differ, such as trees of two kinds or birds at different points of a wingbeat, name each version with `.variants` and pick one per row. Each can hold a whole subtree, lamps included.

```ts
import { Space } from "corte-video"

export const Trees = Space.view({
  name: "Trees",
  view: (h) => {
    const tree = (width: number) =>
      h.group(h.cylinder.scale([0.2, 2, 0.2]), h.sphere.position([0, 1, 0]).scale([width, 2, width]))
    return h.instances.variants({ oak: tree(2), pine: tree(1) }).placements([
      { variant: "oak", position: [-2, 0, 0] },
      { variant: "pine", position: [1, 0, -1], tint: "green" },
    ])
  },
})
```

Type rows you build apart as `Space.Instance<"oak" | "pine">`.

## Copies placed on the GPU

A meadow in the wind has tens of thousands of copies that move every frame, too many to build a row each in JavaScript. Give `h.instances.placements` columns instead, one element a copy: `position`, and optionally `rotation`, `scale` and `tint`. A column is a `Float32Array` or an output of a `Space.compute` run, and a run whose outputs have those names can be given whole.

```ts
import { Space } from "corte-video"
import { Schema } from "effect"

// Reeds on a grid, each turned its own way and leaning as a gust runs across them.
const Gust = Space.compute("Gust", {
  params: Schema.Struct({ time: Schema.Finite }),
  outputs: {
    position: { size: 3, bounds: { low: [-10, 0, -10], high: [10, 0, 10] } },
    rotation: { size: 3 },
    scale: { size: 1, bounds: { low: [0.7], high: [1.3] } },
  },
  wgsl: Space.wgsl`
    let x = f32(input.index % 200u) / 10.0 - 10.0;
    let z = f32(input.index / 200u) / 10.0 - 10.0;
    output.position = vec3f(x, 0.0, z);
    output.rotation = vec3f(0.0, random(input.index, 1u) * 360.0, 15.0 * sin(x * 0.4 - params.time * 2.0));
    output.scale = 0.7 + 0.6 * random(input.index, 2u);`,
})

const h = Space.tags
export const reeds = (time: number) =>
  h.instances
    .placements(Gust.with({ time, count: 40_000 }))
    .children(h.box.position([0, 0.5, 0]).scale([0.02, 1, 0.02]).material({ color: "#7A8F3A" }))
```

`position` is in the batch's axes, `rotation` in degrees, `scale` one number a copy or three, and `tint` three numbers a copy. All columns must have the same count. A run with other outputs too doesn't compile given whole: pick its columns, as `{ position: gust.position }`. [Computing on the GPU](/docs/3d/gpu) explains `Space.compute`.

The copies are lit, cast and take shadows like any others. A `Space.shader` instance attribute reads the copy's own element, so a run's other outputs can bend or color each copy. Space can't see where the GPU puts them, so a computed `position` and `scale` need `bounds`: shadows and the camera's depth range are fitted to them.

A batch of columns moves and nests as a group, and a `target` turns it whole. To aim a part of each copy at a world point, use rows. Space refuses, with what to change, what needs each copy's place on the CPU: clear surfaces, sprites, ribbons, points, reflections, mirrors, lamps and `.variants`. Use rows for those too. A negative scale or tint fails the frame: to mirror copies, mirror the template.

Run `corte frame examples/features/Grove.ts --at 3s --output grove.png` in the repository for a meadow of 200,000 blades, 30,000 flowers and 1,500 trees in an evening wind.

## Levels of detail

A part that looks small needs fewer triangles. `h.detail.levels` holds its versions, finest first, each with the `pictureHeight` up to which a view draws it: how tall the picture is where the part stands, in the part's own units.

```ts
import { Space } from "corte-video"

const crown = Space.sphere({ segments: 96, rings: 48 })
const rough = Space.sphere({ segments: 12, rings: 6 })

export const Tree = Space.view({
  name: "Tree",
  view: (h) =>
    h.detail.levels([
      { pictureHeight: 15, children: [h.cylinder.scale([0.2, 2, 0.2]), h.mesh(crown).position([0, 2, 0]).scale(1.6)] },
      { pictureHeight: 60, children: h.mesh(rough).position([0, 2, 0]).scale(1.6) },
      { children: h.box.position([0, 2, 0]).scale(1.4) },
    ]),
})
```

This tree is 5 units tall. While the picture is under 15 units tall where it stands, the tree fills a third of it or more and draws its fine version. At exactly 15 it draws the next. A last level without `pictureHeight` is drawn however small the part looks; with one, the part vanishes past it.

The lens counts as much as the distance: a long lens draws a far tree's fine level, and an orthographic camera's picture is its `height` everywhere. So does scale: a copy twice as big sees the picture half as tall in its units.

Each view chooses for each copy at each shutter sample, so a monitor in the scene can draw the coarse version while the camera draws the fine one. A switch during a shutter blends the two. Shadows follow the camera's choice. Copies from rows or columns choose one by one. A light can't sit inside a level: place it beside `h.detail`. corte doesn't simplify meshes for you, and every level is loaded ahead, so a switch costs nothing. See `examples/features/Detail.ts`.

## Checking it

`corte frame` counts copies at the first shutter sample, before fading or clipping: three trees of twelve leaves report three trees and 36 leaves. A GPU batch says where each column comes from and lists its runs under `computes`.

For parts with levels, it lists what each view drew: each copy's level, how many drew none, and the picture's height where they stood (`chosen: "counted"`). For copies a compute run or simulation places, it lists the levels a copy may draw within the run's bounds (`chosen: "within bounds"`).

A batch holds up to 4,194,304 copies, at 144 bytes of GPU memory a copy for each surface: a million copies of a tree of three surfaces take about 430 MB.
