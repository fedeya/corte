---
title: Many copies
summary: Draw thousands of copies of a drawing in one batch, pick a variant per copy, and emit sparks that are born and die over time.
order: 3
---

A field of dots, a swarm of sparks, marks along a path: when the same drawing repeats hundreds of times, draw it once and place copies of it. Each copy is a row of numbers, so a whole field is an array you compute from the moment.

## Copies of a drawing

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
    return h.instances.placements(dots).children(
      h.ellipse.geometry({ width: 20, height: 20 }).style({ fill: "white" }),
    )
  },
})
```

`h.instances.placements(rows).children(...drawings)` draws its children once per frame, as one group, and places a copy per row. A row centers its copy at `x` and `y` in the batch's box, in drawing order. It can also turn it (`rotation`, clockwise in degrees), scale it (`scale`, about the group's center), fade it (`opacity`) and tint it (`tint`). A white drawing takes the tint's color.

The group sizes itself from its children, so give them a size. A drawing that fills its parent, such as an ellipse without a size, needs a size from its geometry or from another child. To give a component its own `Video.Size`, wrap it: `Video.sized(h, { width: 32, height: 32 }, () => Star(h, {}))`. Strokes and shadows can run past the group's edges without moving its center. The batch's own `geometry` sets the box that clips every copy.

## Where to put them

`Points` makes the rows' positions:

- `Points.grid({ columns, rows, spacing })` lays them out in a grid, each with an `id`.
- `Points.along(path, { spacing: 10 })` spaces them along a path, each with a unit tangent. Turn a copy to follow it with `rotation: Math.atan2(tangent.y, tangent.x) * 180 / Math.PI`.
- `Points.inside(region, { spacing: 3 })` keeps the grid points inside a filled region, such as a text cluster's outline.
- `Points.scatter(region, { count: 500, seed: 4 })` picks random positions inside a region. It returns a `Result`, because an empty or very thin fill can run out of tries.

## Choosing between drawings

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

For several drawings in one sequence, declare the variants by name with `.variants`, and let each row pick one with `variant`. Copies still draw in row order, whatever their variant. A Space view repeats 3D components the same two ways, with `Space.Instance` rows: see [Copies and levels of detail](/docs/3d/instances).

## Births and lifetimes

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

`Animation.emit` returns the births alive at the moment you ask for. Each has its own `id`, kept as older ones die. `born` is the clock at its birth: read a moving source with it, as `born.age` above puts each spark where the source was when it was born. `life` is its own clock: `life.age` is the seconds since its birth, and `Animation.progress(life)` how far through its lifetime it is.

Pass the result to `h.instances.placements(sparks(now)).children(dot)`. For a burst rather than a stream, write `{ at: "1 second", count: 500, lifetime: "1 second" }`. Add `.style({ blendCopies: "plus" })` to the batch to add the sparks' light together before the batch is composited.

Every spark's motion is worked out from the moment of the frame being drawn. There is no simulation to replay, so any frame renders on its own. For motion that does need to remember, see [State that carries from step to step](/docs/animation/state).

## Limits

- `Animation.emit` looks only at births within the longest lifetime, up to a million of them. A lifetime that varies gives that bound as `{ max, duration }`.
- Preparing and drawing the copies still costs more the more there are.
- `corte frame --json` shows each batch's count and bounds, and how many copies chose each variant.
