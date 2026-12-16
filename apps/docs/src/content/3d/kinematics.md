---
title: Moving parts
summary: Attach parts at a point, run them on slides and hinges to a stop, hold a fingertip on a moving key, and set things on a surface that moves.
order: 10
---

A drawer runs on its rails, a lid turns on its hinge, a finger presses a key, a buoy rides a swell. Reach for this guide when parts move against other parts: you say where they meet and how they move, and corte works out where everything goes.

## Attaching a part at a point

Say where two parts meet with one point of each. The part's `position` is the point in its parent. Its `anchor` is the point on itself, as an anchor point is in After Effects. The anchor lands on the position, and `rotation` and `scale` turn and size the part round it.

```ts
import { Space } from "corte-video"

// A lid hinged on its back edge, opening up to 110 degrees.
export const box = (open: number) =>
  Space.tags.group(
    Space.tags.box.geometry({ width: 1, height: 0.5, depth: 1 }),
    Space.tags.box
      .geometry({ width: 1, height: 0.05, depth: 1 })
      .position([0, 0.25, -0.5])
      .anchor([0, -0.025, -0.5])
      .hinge({ axis: [-1, 0, 0], angle: open, min: 0, max: 110 }),
  )
```

The lid's back bottom edge sits on the box's back top edge. Resize either and change the two points, and it stays attached.

## Slides and hinges

| Joint | Moves the part |
|---|---|
| `slide: { axis, travel, min, max }` | along `axis` by `travel`, in the parent's axes and units |
| `hinge: { axis, angle, min, max }` | round a line along `axis` through the anchor, by `angle` degrees, counterclockwise seen from the axis's positive end |

A travel or an angle past a stop rests exactly on it, so you can drive a part past its end and it holds. Joints belong to the parent and move with it. A part can slide and hinge at once, and its own `rotation` applies first, as it sits on the hinge.

A `Space.Placement` holds a position, anchor and joints in one value, to place a part and to find it again:

```ts
import { Space } from "corte-video"

// A small printer sits with its rear in a printer's slot, runs out until 40% of it is
// still inside, and nods its front down as it comes.
const fed = (run: number): Space.Placement => ({
  position: [0, 0.1, 0.6],
  anchor: [0, 0, -0.6],
  scale: 0.62,
  slide: { axis: [0, 0, 1], travel: -0.75 + 0.45 * run, min: -0.75, max: -0.3 },
  hinge: { axis: [1, 0, 0], angle: 16 * run, min: 0, max: 16 },
})

const printer = (inside?: Space.Content) =>
  Space.tags.group(Space.tags.box.geometry({ width: 1.6, height: 0.7, depth: 1.2 }), inside)

// A printer feeding a printer feeding a printer.
export const jam = (run: number) =>
  printer(Space.tags.group.placement(fed(run)).children(printer(Space.tags.group.placement(fed(run)).children(printer()))))

// A camera that watches the front of the last printer, from the same values.
export const camera = (run: number): Space.Camera => ({
  position: [2, 1.6, 3],
  target: Space.placement([fed(run), fed(run)])([0, 0, 0.6]),
  projection: { kind: "perspective", fov: 40 },
})
```

`Space.placement` takes the chain outermost first and follows anchors and joints as the renderer does. On a builder, `.anchor`, `.slide` and `.hinge` set one field each, `undefined` removes it, and `.placement` sets them all. Rows of `h.instances` take them too, so each drawer of a cabinet runs its own way. `Space.Slide` and `Space.Hinge` type a helper's return.

Nothing carries from frame to frame, so a frame drawn alone or after a seek places every part the same way.

## Joints on a model's nodes

A model's nodes take an `anchor`, a `slide` and a `hinge` among their edits, in the file's units and the parent node's axes. The barrels of an imported lens run out with `.nodes({ Barrel: { slide: { axis: [0, 0, 1], travel, min: 0, max: 0.4 } } })`. Give a node with an `anchor` its `position` too. Put the edits in a `Space.Pose` and `Space.nodePlacement(model, "Barrel", pose)` follows them. See [Animating models](/docs/3d/animating-models).

## Holding a tip on a moving part

A fingertip on a key going down, a foot on a sliding platform: a tip holds to a point of a moving part, then lets go. Three pieces do it:

- `Space.surfacePoint(placements)` places a point of a part's surface and its normal as the renderer draws the part. With `{ in: placements }` it gives them in another part's coordinates, such as the hand's.
- `Gesture.touch`, from `corte-video/kit`, says where the tip is through a run of holds. It lands on each surface before `down`, rides it while it gives and comes back, and rises after `up`. Its `pressures` say how far each surface has given.
- `Kinematics.reach3D` bends a chain of fixed links to put its tip there.

Solve the chain in the coordinates of the part it hangs from and draw it in that part's group. Move the hand and the finger goes with it. Move the key and the fingertip follows.

```ts
import { Film, Kinematics, Space, Video } from "corte-video"
import { Gesture } from "corte-video/kit"

const g = Space.tags
const skin = { color: "#bc8668", roughness: 0.6 }
const keyboard: Space.Placement = { rotation: [6, -8, 0] }
// A key hinged along its back edge, pressed by `pressure` from 0 to 1.
const key = (note: number, pressure: number): Space.Placement => ({
  position: [note * 0.22, 0.11, -0.73],
  hinge: { axis: [1, 0, 0], angle: 3.6 * pressure, min: 0, max: 3.6 },
})
const top: Space.SurfacePoint = { point: [0, 0, 0.95], normal: [0, 1, 0] }

const Playing = Video.view({
  name: "Playing",
  reads: { time: Video.Time },
  view: (h) => {
    const time = h.reads.time
    // The wrist drifts to the right while the finger plays.
    const hand: Space.Placement = { position: [0.1 + 0.1 * time.age, 0.47, 1.08], rotation: [-12, 0, 0] }
    const tip = Gesture.touch({
      time,
      clearance: 0.077,
      hover: 0.09,
      holds: [
        { on: (pressure) => Space.surfacePoint([keyboard, key(0, pressure)], { in: [hand] })(top), down: "0.4 seconds", up: "1 second" },
        { on: (pressure) => Space.surfacePoint([keyboard, key(1, pressure)], { in: [hand] })(top), down: "1.5 seconds", up: "2 seconds" },
      ],
    })
    const finger = Kinematics.reach3D({
      root: [0, 0, -0.5],
      lengths: [0.25, 0.16, 0.12],
      joints: [{ min: 0, max: 105 }, { min: -8, max: 85, share: 0.67 }],
      bend: [0, 1, 0.45],
      target: tip.target,
    })
    return h.space(
      g.world
        .camera({ position: [2.4, 1.4, 1.6], target: [0.3, 0.2, 0.3], projection: { kind: "perspective", fov: 30 } })
        .environment({ light: { direction: [-0.3, 1, 0.5], ambient: 0.2 } })
        .children(
          g.group.placement(keyboard).children(
            // Each key turns by the pressure of the hold that plays it, in the order of the holds.
            ...[0, 1].map((note, hold) =>
              g.group
                .placement(key(note, tip.pressures[hold] ?? 0))
                .children(g.box.geometry({ width: 0.2, height: 0.2, depth: 1.57 }).position([0, -0.1, 0.79])),
            ),
          ),
          g.group.placement(hand).children(
            g.sphere.geometry({ segments: 24 }).scale([0.6, 0.2, 0.66]).position([0, 0, -0.22]).material(skin),
            g.tube.geometry({ points: finger.points, radius: 0.077 }).material(skin),
          ),
        ),
    )
  },
})

export default Film.entry(
  Film.make({ video: { width: 1280, height: 720, fps: 30 }, timeline: () => Film.shot(Playing, { length: "2.5 seconds" }) }),
)
```

`clearance` keeps the tip off the surface by a fingertip pad's radius. The joints bend toward `bend`, within each joint's `min` and `max`, and split the bend by their `share`. The pose gives back `finger.points`, from the knuckle to the tip, for a tube; `finger.links`, to place a part on each link with +y along it, such as a nail with `g.group.placement(finger.links[2]).children(nail)`; and `finger.joints`, each joint's bend in degrees.

A foot on a platform works the same way: a contact on the platform's top, a two-link leg bending forward, and a sole stood on the normal with `Space.along(target.normal)`.

A chain never stretches. A tip out of reach stops as near as it can and reports its `miss`. Near full stretch, a little more reach straightens the joints a lot, so leave a chain some bend where it holds a contact. The [contact study](https://github.com/fedeya/corte/blob/main/examples/6.3-astra/Contact.ts) plays Astra's fingertips on a tilting keyboard and steps a foot onto a sliding platform.

## Resting on a surface

A buoy on a swell asks the surface where it is instead of working out its height. `Space.hittable(parts)` takes the parts a view draws, the same values, and places their triangles as the renderer does. `Space.hit` gives the first surface a ray meets.

```ts
import { Deform, Space, Video } from "corte-video"
import { Option, Result, Schema } from "effect"

const Swell = Deform.field("Swell", {
  params: Schema.Struct({ seconds: Schema.Finite }),
  map: ([x, y, z], { seconds }) => [x, y, z + 0.3 * Math.sin(x + 1.5 * seconds)],
})
const resolution = Deform.Resolution.make({ columns: 80, rows: 80 })
const camera: Space.Camera = { position: [0, 4, 9], projection: { kind: "perspective", fov: 42 } }

export const Sea = Space.view({
  name: "Sea",
  reads: { time: Video.Time },
  view: (h) => {
    const seconds = h.reads.time.age
    const water = h.group.rotation([0, 9 * seconds, 0]).children(
      h.plane.geometry({ width: 20, height: 20, resolution }).rotation([-90, 0, 0]).deform(Swell.with({ seconds })),
    )
    // The water as it's drawn this frame, and the line straight down from above the buoy.
    const sea = Result.getOrThrow(Space.hittable(water))
    const below = Option.getOrThrow(Space.hit(sea, { origin: [1, 10, 2], direction: [0, -1, 0] }))
    return h.world.camera(camera).children(
      water,
      h.cylinder.position(below.point).rotation(Space.along(below.normal)).scale([0.2, 0.8, 0.2]),
    )
  },
})
```

`Space.hits` gives every surface a ray meets, nearest first, and `Space.nearest(parts, point)` the nearest point on them. `Space.ray(camera, box, point)` is the ray through a point of the picture, the reverse of `Space.project`, to ask what's under a spot of the frame.

A `Space.Hit` says where, how far, the normal, which side was met (`front`), and which part by its keys, batch rows, surface name and model node. `hit.local` is the point in that part's own coordinates, for `Space.surfacePoint` to follow as the part moves. Answers are in the coordinates of the parts you gave, so ask with the groups round a part, as `Space.placement` does.

Both sides of a triangle are met. A copy at zero opacity and a hidden model node aren't, and a picture's clear holes don't count. A ray costs a few microseconds. A mesh bent anew each frame is indexed anew, about 25 ms for 16,000 triangles.

## Limits

`Space.hittable` fails with `UnhittablePartError`, saying where and what to do, for what the CPU can't place:

- a model not read yet: read it with `Space.read`
- a skinned, morphed or deformed model
- a shader that moves vertices or cuts holes
- sprites, ribbons, points and solid text
- a rigid body before its simulation: ask the parts `Physics.at` gives
- a `Space.view` call: build its parts in a function both the view and the query call

A joint axis of no length, or stops out of order, fails at the element with what to write. A sprite takes no `anchor` or `hinge`, though it can slide.

## Checking it

`corte frame` lists parts with anchors or joints under `anchors`: where each anchor lands, how far each joint moved, what was asked when a stop held it short, and which stop it rests on.

`Kinematics.reach3D` reports how its chain did:

| Field | Says |
|---|---|
| `reached` | The tip is on its target |
| `miss` | How far the tip is from its target |
| `contact.gap` | How far off the surface beyond its clearance: positive above, negative pressed in |
| `contact.slip` | How far across the surface from its point |
| `joints[i].stop` | `"min"` or `"max"` when a joint rests on that stop |
