---
title: 2D rigs
summary: Pose legs, arms and whole characters by where their feet and hands should land, with outlines that bend along.
order: 4
---

Say where a foot or a hand should land and corte works out the joint angles: a foot stays planted as the hip drops, a sleeve follows a hand to a key.

## Articulated parts

`Kinematics.reach` aims two links of fixed length at a point:

```ts
import { Animation, Easing, Kinematics, Video } from "corte-video"

export const PlantedFoot = Video.view({
  name: "PlantedFoot",
  reads: { time: Video.Time },
  view: (h) => {
    const drop = Animation.progress(h.reads.time, { length: "0.8 seconds" }, { easing: Easing.easeInOut })
    const hip = { x: 80, y: 40 + 40 * drop }
    const floor = { x: 135, y: 169 }
    const pose = Kinematics.reach({
      root: hip,
      lengths: [65, 65],
      target: { x: floor.x, y: floor.y - 12 },
      bend: "left",
      jointAngle: { min: 5, max: 135 },
    })
    return h.group(
      h.path.source(`M ${hip.x} ${hip.y} L ${pose.joint.x} ${pose.joint.y} L ${pose.end.x} ${pose.end.y}`).style({
        stroke: { paint: "#BA654A", width: 16, cap: "round", join: "round" },
      }),
      h.rect
        .geometry({ at: pose.end, anchor: "center", width: 34, height: 24 })
        .style({ fill: "#193342", radius: 5 }),
    )
  },
})
```

Give `root` and `target` in the same drawing space. `bend` picks the joint's side, looking from root to target. `jointAngle` limits the fold in degrees, `0` straight and `180` folded back. The shoe sits level at `pose.end`.

To draw the links as separate pieces, draw each unrotated along +x with its pivot at the start of its link, and turn it by its entry in `pose.rotations`, in the parent space they share.

A target out of reach stops the pose at the nearest limit: `pose.reached` is `false` and `pose.miss` is how far `pose.end` falls short. A target on the root reaches along +x, so the pose stays the same.

The [Reach example](https://github.com/fedeya/corte/blob/main/examples/features/Reach.ts) adds a hand pressing a key. In 3D, `Kinematics.reach3D` poses any number of links: see [Moving parts](/docs/3d/kinematics).

## Reusable 2D rigs

`Rig2D` is for parts that share a joint hierarchy, or an outline that bends with a limb. Make the rig once, with named joints and SVG paths at rest, and pose it in each frame with a placement and targets.

```ts
import { Animation, Easing, Rig2D, Video } from "corte-video"

const puppet = Rig2D.make({
  joints: {
    body: { rest: { x: 0, y: 0 } },
    shoulder: { parent: "body", rest: { x: 20, y: 0 } },
    elbow: { parent: "shoulder", rest: { x: 60, y: 0 } },
    wrist: { parent: "elbow", rest: { x: 100, y: 0 } },
  },
  chains: {
    arm: { joints: ["shoulder", "elbow", "wrist"], bend: "left", jointAngle: { min: 8, max: 120 } },
  },
  paths: {
    sleeve: { d: "M 14 -10 H 99 V 10 H 14 Z", chain: "arm", blendWidth: 28 },
  },
})

export const ReachingPuppet = Video.view({
  name: "ReachingPuppet",
  reads: { time: Video.Time },
  view: (h) => {
    const t = Animation.progress(h.reads.time, { length: "1 second" }, { easing: Easing.easeInOut })
    const posed = Rig2D.pose(puppet, {
      root: { at: { x: 90, y: 100 } },
      targets: { arm: { x: 160 + 35 * t, y: 80 } },
    })
    return h.group(
      h.path.source(posed.paths.sleeve).style({ fill: "#BA654A" }),
      h.ellipse
        .geometry({ at: posed.joints.wrist.at, anchor: "center", width: 20, height: 16 })
        .style({ fill: "#193342" }),
    )
  },
})
```

The sleeve bends over `blendWidth` pixels around the elbow. A stripe on it takes the same `chain` and `blendWidth`. Where a cuff meets a rigid hand, end the blend before the cuff in the rest drawing, so the cuff follows the forearm alone. The hand at `posed.joints.wrist` follows the real wrist, even when `posed.reached.arm` is `false`.

A target poses the two rotations of its chain. `rotations` poses joints by hand, as local clockwise angles from rest. The [Rig2D example](https://github.com/fedeya/corte/blob/main/examples/features/Rig2D.ts) reuses one rig in two shots.
