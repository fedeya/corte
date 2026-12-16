---
title: Curves, surfaces and solids
summary: Model a track, a bottle, a hollow housing or a block with a bore, and bend a drawing or a mesh with a field.
order: 2
---

A coaster track, a bottle or a machined part needs more than boxes and spheres. Build them from curves and sections, give a surface a wall, cut and join solids, and bend a drawing or a mesh.

## Curves

`Space.curve` is a smooth path through points: a track, a cable, a camera's flight. A tube or a sweep follows it, and `Space.onCurve` places things on it, so a cart rides exactly the rail it's drawn on.

```ts
import { Film, Space, Video } from "corte-video"
import { Duration } from "effect"

const track = Space.curve(
  [
    [-6, 1, 0],
    [0, 1, -4],
    [5, 4, -2],
    [4, 1, 3],
    [-2, 2, 4],
  ],
  { closed: true, level: true },
)
const length = Space.curveLength(track)
const speed = 5 // units a second
// A tie every half unit or so, as many as fit evenly round.
const ties = Math.round(length / 0.5)

const Ride = Space.view({
  name: "Ride",
  reads: { time: Video.Time },
  view: (h) => {
    const distance = speed * h.reads.time.age
    const cart = Space.onCurve(track, { distance })
    // A seat above the cart, in the world, and a point above the track four units on to look at.
    const seat = Space.placement([cart])([0, 0.9, 0])
    const ahead = Space.placement([Space.onCurve(track, { distance: distance + 4 })])([0, 0.6, 0])
    return h.world
      .camera({
        position: seat,
        target: ahead,
        up: cart.up,
        projection: { kind: "perspective", fov: 65 },
      })
      .children(
        h.sweep.geometry({ curve: track, shape: [[-0.4, 0], [0.4, 0], [0.4, 0.06], [-0.4, 0.06]] }),
        h.instances
          .placements(Array.from({ length: ties }, (_, i) => Space.onCurve(track, { fraction: i / ties })))
          .children(h.box.geometry({ width: 1, height: 0.05, depth: 0.12 })),
        h.group.placement(cart).children(h.box.geometry({ width: 0.7, height: 0.4, depth: 1 }).position([0, 0.3, 0])),
      )
  },
})

// One lap, as long as the track makes it.
export default Film.entry(
  Film.make({
    video: { width: 1280, height: 720, fps: 30 },
    timeline: () =>
      Film.shot(
        Video.view({ name: "Lap", view: (h) => h.space(Ride(h, {})) }),
        { length: Duration.seconds(length / speed) },
      ),
  }),
)
```

The curve passes through every point without overshooting where they bunch up, so a few points make a long smooth line. A point given twice running makes a sharp corner. Give a tube or a sweep `curve` in place of `points`.

`Space.onCurve(curve, { distance })` is the point that far along, in the units of the points, so `speed * seconds` rides at a steady speed. `{ fraction }`, from 0 to 1, keeps its share when a revision lengthens the curve. An open curve holds at its ends; a closed one goes round and round. `Space.curveLength` times a lap or spaces ties.

The result is a placement for `.placement(...)` or a row of `h.instances`, in the group the curve's tube is in. It faces a thing's front (+z) along the curve and its top (+y) toward the curve's top, which it gives as `up`. `Space.placement([cart])` turns points in the cart's axes into the world's, for a camera that rides along. For a curve in a moved group, put the group first, and turn `up` with `Space.surfacePoint([group])`.

The top starts toward `up`, +y by default, and is carried with the least twist, so it never flips through a loop and it banks round bends. `level: true` keeps it toward `up` instead, as a road's is, except where the curve runs along `up`.

### Tubes and sweeps

A tube runs straight from each point to the next, so a smooth path takes many points, or a `Space.curve`. Its `radius` is a number, or a function of how far along it a point is by length, 0 to 1:

```ts
import { Space } from "corte-video"

// Three turns of a spring, 60 points a turn.
export const spring = Space.tube({
  points: Array.from({ length: 181 }, (_, i) => {
    const angle = (i / 60) * Math.PI * 2
    return [Math.cos(angle), i / 120, Math.sin(angle)] as const
  }),
  radius: 0.05,
})

// A party horn, wide at its mouth and coming to a point.
export const horn = Space.tube({
  points: Array.from({ length: 41 }, (_, i) => [i / 20, Math.sin(i / 8) * 0.3, 0] as const),
  radius: (along) => 0.3 * (1 - along),
})
```

A tube never twists or flips on a curve. It keeps its width round corners up to 120° and narrows on sharper ones. `up` is where its top faces at the start, `closed` makes a loop, and open ends are capped unless `caps` is false. A texture wraps round it once with its seam underneath, or `repeat: [round, along]` times: stripes on a scarf, ties under a rail.

`Space.sweep` carries a polygon the same way. Corners of the polygon sharper than 30° stay sharp and gentler ones shade smooth: a square makes a beam, a 16-sided polygon a rod. Repeat a point to sharpen a corner.

`h.tube` and `h.sweep` in the tree take one number for the radius and scale. To vary them, build the mesh with `Space.tube` or `Space.sweep` and pass it to `h.mesh`.

## A surface through changing sections

When the outline changes along the way, as a car's body does from tail to nose, give `Space.loft` its sections: loops of 3D points, placed and tilted however you like, in order.

```ts
import { Space } from "corte-video"

// A bottle: square at its base, rounding into a round neck. Each section repeats the points at
// the square's corners, so the base keeps sharp edges; on the round neck the repeats don't show.
const round = 48 // a multiple of 8, so a point lands on each corner
const section = (height: number, width: number, squareness: number) =>
  Array.from({ length: round }, (_, i) => {
    const angle = (i / round) * Math.PI * 2
    const [x, z] = [Math.cos(angle), Math.sin(angle)]
    const reach = width * (1 + (1 / Math.max(Math.abs(x), Math.abs(z)) - 1) * squareness)
    return [x * reach, height, z * reach] as const
  }).flatMap((point, i) => (i % (round / 4) === round / 8 ? [point, point] : [point]))

export const bottle = Space.loft({
  sections: [section(0, 0.4, 1), section(0.9, 0.4, 1), section(1.15, 0.33, 0.5), section(1.35, 0.16, 0), section(1.7, 0.13, 0)],
})

// A ring whose section swells three times round: `closed` joins the last section to the first.
export const wreath = Space.loft({
  closed: true,
  sections: Array.from({ length: 60 }, (_, i) => {
    const turn = (i / 60) * Math.PI * 2
    const thickness = 0.15 + 0.06 * Math.cos(turn * 3)
    return Array.from({ length: 16 }, (_, j) => {
      const around = (j / 16) * Math.PI * 2
      const out = 1 + thickness * Math.cos(around)
      return [out * Math.cos(turn), thickness * Math.sin(around), out * Math.sin(turn)] as const
    })
  }),
})
```

Point i of each section joins point i of the next, so every section has the same number of points, starting at the same place and running round the same way. The surface runs straight between sections, so give more where the silhouette curves. A loft keeps no corner sharp by itself: repeat a point in every section for a sharp edge, or a whole section for an edge all round. An end section may close to a point; other ends are capped unless `caps` is false. A texture runs round each section once, or `repeat: [round, along]` times.

To change the sections every frame, as a palm does while the wrist moves, use `h.loft.geometry({ sections })`. Mismatched sections fail with what to change: `Space.loft` when it's called, `h.loft` before the frame draws.

## A wall for a surface

`.wall(...)` gives a loft, a lathe or another shape a thickness: a second surface faces the other way, and a rim joins them along each open edge.

```ts
import { Space } from "corte-video"

// A housing modeled as its outside skin: rounded-rectangle sections, open at the base, doming to a
// point. The wall goes inside it, so the outside keeps the size it was modeled at.
const section = (y: number, scale: number) =>
  Array.from({ length: 48 }, (_, i) => {
    const angle = (i / 48) * Math.PI * 2
    const [x, z] = [Math.cos(angle), Math.sin(angle)]
    const reach = scale / (Math.abs(x) ** 3 + Math.abs(z) ** 3) ** (1 / 3)
    return [x * reach * 0.6, y, z * reach * 0.36] as const
  })
const sections = [section(0, 1), section(0.12, 1), section(0.3, 0.9), section(0.4, 0.6), section(0.42, 0)]
export const housing = (thickness: number) =>
  Space.tags.loft
    .geometry({ sections, caps: false })
    .wall({ thickness, names: { rim: "Lip" } })
    .material({ color: "#d9d3c7" })
    .materials({ Lip: { color: "#e8603c" } })
```

`thickness` is square to the surface, in local units before scaling. `side: "back"`, the default, keeps the outside dimensions, `"front"` the inside ones, and `"center"` splits the wall. A closed shape becomes hollow, with no rim. `names.back` and `names.rim` name the inside and the edges to paint them apart. Animate `thickness` freely; `.wall(undefined)` removes the wall. A plane with a wall is a solid, so it can't be a flat mirror or a deformation grid.

For a mesh you already have, `Space.thicken(mesh, wall)` returns a `Result`. Its `ThickenError` says what to change, and where the surface curves too tightly, `fits` is the largest thickness there. A model animated by a skeleton, morph targets or clips needs a static mesh first.

## Cutting, joining and intersecting solids

`h.subtract(base, ...cutters)` takes the cutters out of the first solid, `h.union(...parts)` joins the parts into one, and `h.intersect(...parts)` keeps what they all fill. The result is placed, painted and lit as any thing is.

```ts
import { Space } from "corte-video"

const g = Space.tags
const section = (y: number, scale: number) =>
  Array.from({ length: 48 }, (_, i) => {
    const angle = (i / 48) * Math.PI * 2
    const [x, z] = [Math.cos(angle), Math.sin(angle)]
    const reach = scale / (Math.abs(x) ** 3 + Math.abs(z) ** 3) ** (1 / 3)
    return [x * reach * 0.6, y, z * reach * 0.36] as const
  })
const sections = [section(0, 1), section(0.12, 1), section(0.3, 0.9), section(0.4, 0.6), section(0.42, 0)]

// A housing with ribs inside, trimmed to its skin, and a slot through its front wall. The slot's
// faces are the cutter's, so its paint shows inside the cut.
export const housing = (thickness: number, slot: number) =>
  g
    .subtract(
      g.union(
        g.loft.geometry({ sections, caps: false }).wall({ thickness, names: { rim: "Lip" } }),
        g.intersect(
          [-0.3, 0.3].map((x) => g.box.geometry({ width: 0.012, height: 0.5, depth: 1 }).position([x, 0.27, 0])),
          g.loft.geometry({ sections, caps: true }),
        ),
      ),
      g.box.geometry({ width: slot, height: 0.03, depth: 0.3 }).position([0, 0.2, 0.3]).material({ color: "#e8603c" }),
    )
    .material({ color: "#d9d3c7", roughness: 0.42 })
    .materials({ Lip: { color: "#e8603c" } })
```

Each operand is a closed solid: a shape, a walled surface, `h.mesh` with a mesh value, or another boolean. The types refuse lights, groups, text, sprites and model files; read a file with `Space.read` and give its mesh to `h.mesh`. An open surface, such as a loft with `caps: false` and no wall, fails with where it's open. A list, such as `ribs.map(rib)`, is one operand, so `h.intersect(ribs.map(rib), skin)` trims every rib to the skin.

Each face keeps its operand's texture coordinates and normals, and its `material`: a red cutter shows red inside the hole. The boolean's `materials` reach its operands' names, such as a wall's rim. A shader's `step: "vertex"` attributes take a row per original vertex and blend where a cut crosses.

A boolean is made once, when a frame first draws it, in milliseconds for a few thousand triangles. Animate a dimension and each frame makes its own. An operand can't deform or animate its parts.

### Booleans on meshes

To work with the triangles, use `Space.union(parts)`, `Space.subtract(base, cutters)` or `Space.intersect(parts)` with the parts `Space.combine` takes. A part's `name` names the faces it brings, to paint the cut apart:

```ts
import { Effect } from "effect"
import { Space } from "corte-video"

// A block with a bore, and the bore's faces named to paint apart.
export const block = Space.subtract({ mesh: Space.box({ width: 1, height: 1, depth: 1 }) }, [
  { mesh: Space.cylinder({ radius: 0.25, height: 2 }), name: "Bore" },
]).pipe(Effect.map((mesh) => Space.tags.mesh(mesh).materials({ Bore: { color: "#e8603c" } })))
```

They return an `Effect`, since the solid kernel loads on first use, and fail with a `SolidError` naming the `part` to blame (from 0, the base first) and what to change. Unlike `Space.combine`, the result has no face inside another.

## Bending a drawing or a mesh

A field moves each point from where it rests. Declare it once and give each use its params. Here the right edge waves, on a drawing and on 3D shapes alike:

```ts
import { Deform, Space, Video } from "corte-video"
import { Schema } from "effect"

const Wave = Deform.field("Wave", {
  params: Schema.Struct({ seconds: Schema.Finite }),
  map: ([x, y, z], { seconds }, bounds) => {
    const u = bounds.x.length === 0 ? 0 : (x - bounds.x.lo) / bounds.x.length
    const phase = 2 * Math.PI * (u - seconds)
    return [x, y + u * 0.12 * Math.sin(phase), z + u * 0.2 * Math.cos(phase)]
  },
})
const resolution = Deform.Resolution.make({ columns: 48, rows: 12 })

export const Flags = Video.view({
  name: "Flags",
  reads: { time: Video.Time },
  view: h => {
    const wave = Wave.with({ seconds: h.reads.time.age })
    return h.group.row().children(
      h.group.geometry({ width: 320, height: 160 }).deform(wave, resolution)
        .children(h.label.style({ fontSize: 48 }).children("PORT")),
      h.space(Space.tags.world.camera({ position: [0, 0, 6], projection: { kind: "orthographic", height: 3 } }).children(
        Space.tags.plane.geometry({ width: 2, resolution }).deform(wave),
        Space.tags.sphere.position([2, 0, 0]).deform(wave),
      )).geometry({ width: 480, height: 240 }),
    )
  },
})
```

On a drawing, the field sees the group's box as a unit square centered on the origin, y up. The whole group bends, what leaves the box is cropped, and the layout doesn't move. A label attached with `Video.ref(id).point(...)` follows the bent point; one attached into a folded group needs a unique destination.

On a mesh, coordinates are the mesh's own, before joints and placement. A bend moves the vertices there are, so give a plane enough `resolution`. Keep the map smooth: a fold fails with the object and the vertex.

### The same grid on a drawing and a mesh

To bend a drawing and a plane with the same triangles, sample once with `Deform.grid(resolution, wave)`, or a function of each point. `across` and `down` are fractions from the top left; `depth`, in heights toward the viewer, is ignored on a drawing.

```ts
import { Deform, Space, Video } from "corte-video"
import { Result } from "effect"

const resolution = Deform.Resolution.make({ columns: 48, rows: 12 })

export const banner = (h: Video.H, phase: number) => Result.gen(function* () {
  const sheet = yield* Deform.grid(resolution, ({ u, v }) => ({
    across: u,
    down: v + u * 0.1 * Math.sin(6 * u - phase),
    depth: u * 0.2 * Math.cos(6 * u - phase),
  }))
  const pin = yield* Deform.sample(sheet, { u: 0.87, v: 0.08 })
  const drawing = h.group.deform(sheet).children(h.label.children("PORT"))
  const cloth = Space.tags.plane.geometry({ resolution }).deform(sheet)
  return { drawing, cloth, pin }
})
```

`Deform.sample` says where a point lands, to pin a label there.

## Moving a few controls or pinning four corners

For cloth or an illustration, move a few controls on a sparse grid and let `Deform.smooth` pass a Catmull-Rom curve through them into a denser one:

```ts
import { Deform, Video } from "corte-video"
import { Result } from "effect"

export const Flag = Video.view({
  name: "Flag",
  reads: { time: Video.Time },
  view: h => {
    const phase = h.reads.time.age * Math.PI
    const cloth = Deform.grid({ columns: 4, rows: 2 }, ({ u, v }) => ({
      across: u,
      down: v + u * 0.12 * Math.sin(phase - 5 * u + v),
      depth: 0,
    })).pipe(Result.flatMap(Deform.smooth({ columns: 48, rows: 24 })))
    return Result.match(cloth, {
      onFailure: error => h.label.children(error.message),
      onSuccess: sheet => h.group.geometry({ width: 480, height: 240 }).deform(sheet)
        .children(h.label.style({ fontSize: 60 }).children("PORT")),
    })
  },
})
```

Make the dense grid a multiple of the sparse one, so every control lands on a vertex. Between controls the curve can overshoot.

For a flat sign at an angle, pin its four corners with `Deform.perspective`, which keeps every straight line straight:

```ts
import { Deform, Video } from "corte-video"
import { Result } from "effect"

export const Poster = Video.view({
  name: "Poster",
  reads: { time: Video.Time },
  view: h => {
    const inset = 0.2 + 0.1 * Math.sin(h.reads.time.age)
    const sign = Deform.perspective({
      topLeft: { across: inset, down: 0 }, topRight: { across: 1 - inset, down: 0 },
      bottomLeft: { across: 0, down: 1 }, bottomRight: { across: 1, down: 1 },
    })
    return Result.match(sign, {
      onFailure: error => h.label.children(error.message),
      onSuccess: plane => h.group.deform(plane).children(h.label.children("Departures")),
    })
  },
})
```

Corners that cross, collapse or make a concave shape fail with `InvalidDeformation`, so handle it for moving corners, as here. For fixed corners, use `make` on `Deform.Perspective`.

A joint from `Rig2D.pose` can drive a control, for a character (see [2D rigs](/docs/drawing/rigs)). A bend works on the composed picture; for the bent vector outline, use `Path.warp`. A field can't pull apart two parts that rest on the same points.

## Checking it

`corte frame --json` gives each wall's thickness, side and names under `shapes[].wall`, and each boolean's pieces: which operand brought each and its triangles, or that a cutter missed.

`Space.curve` throws for fewer than two different points (three closed) or a coordinate that isn't a number. For points from a file, `Schema.decodeUnknownResult(Space.Curve)` gives the same message as a failure; a decoded curve may be closed, so a tube along it takes no `caps`.
