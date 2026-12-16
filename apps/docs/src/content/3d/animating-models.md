---
title: Animating models
summary: Play a model's clips, move or hide its parts, blend a walk into a run, layer a wave on one arm, and direct its expressions.
order: 9
---

A model can bring its own animation: a fox's walk, a lid opening, a smile. This guide plays those clips when you choose, mixes them, and takes over single parts and shape keys. [Models from files](/docs/3d/models) covers loading the model.

## Playing a clip

`.animation` samples a clip at a time in seconds. A clip can move a whole object, a pivot with children, or a skeleton.

```ts
import { Assets, Space, Video } from "corte-video"

const fox = Assets.model(new URL("./Fox.glb", import.meta.url), { size: 2 })

const Fox = Space.view({
  name: "Fox",
  reads: { time: Video.Time },
  view: (h) => {
    const seconds = h.reads.time.age
    return h.world
      .camera({ position: [0, 3, 8], target: [0, 1, 0], projection: { kind: "perspective", fov: 40 } })
      .environment({ light: { direction: [-0.4, 1, 0.5], shadow: { softness: 0.1 } } })
      .children(
        h.box.geometry({ width: 40, height: 0.1, depth: 40 }).material({ color: "#7FA55A" }),
        h.mesh(fox).position([-4 + seconds, 0, 0]).rotation([0, 90, 0]).animation({ clip: "Walk", time: seconds }),
      )
  },
})

export const Walk = Video.view({ name: "Walk", view: (h) => h.space(Fox(h, {})) })
```

A clip loops by default. With `loop: false` it holds its first pose before it starts and its last after it ends, so a lid stays open. You pass the time, so you choose when the clip starts and how fast it plays. A misspelled clip name fails, even at zero weight. Clip names and durations are in `mesh.scene?.clips` after `Space.read`.

## Moving and hiding parts

`.nodes` edits parts by node name, with a clip or without:

```ts
import { Assets, Space } from "corte-video"

const laptop = Assets.model(new URL("./laptop.glb", import.meta.url))

export const open = (seconds: number) =>
  Space.tags.mesh(laptop)
    .animation({ clip: "Open", time: seconds, loop: false })
    .nodes({ Keyboard: { visible: false } })
```

An edit replaces just the fields it names, after the clip plays. `position` is relative to the parent node, in the file's units before `size`. `rotation` is in degrees round x, then y, then z. Hiding a node hides its children. Nodes also take anchors, slides and hinges: see [Moving parts](/docs/3d/kinematics#joints-on-a-model-s-nodes).

`.nodes` calls merge by node and field. A second `.animation` replaces the clips whole. To hand a part back, `.nodes({ Head: { rotation: undefined } })` returns its rotation to the clip, `.nodes({ Head: undefined })` clears all its edits, and `.animation(undefined)` drops the clip and keeps the edits.

Node names and parents are in `mesh.scene?.nodes`. Unnamed and repeated names get keys of their own. A name the model doesn't have fails with an `InvalidPartError` listing the keys it has.

## Mixing clips and layering a gesture

A character speeds up from a walk to a run and waves without breaking stride. Put the clips in a `Space.Pose`, each with its own time and a weight from 0 to 1, and layer the wave on the arm:

```ts
import { Space } from "corte-video"

export const performance = (model: Space.Mesh, time: number, run: number, waveTime: number) => {
  const pose: Space.Pose = {
    animation: [
      { clip: "Walk", time, weight: 1 - run },
      { clip: "Run", time, weight: run },
    ],
    nodes: {
      RightArm: { animation: { clip: "Wave", time: waveTime, loop: false } },
      Face: { morphs: { Smile: 0.8 } },
    },
  }
  return {
    actor: Space.tags.mesh(model).pose(pose),
    hand: Space.nodePlacement(model, "RightHand", pose),
  }
}
```

`.pose` applies `animation` and `nodes` as `.animation` and `.nodes` would. Giving the same pose to `Space.nodePlacement` follows a node, here the hand, for a label or a spark. It needs the read mesh: see [Models from files](/docs/3d/models#reading-a-model-before-the-film). Its point is in the fitted model's coordinates. Add the groups round the model with `Space.placement`, then `Space.project` puts it in the frame.

A missing weight means 1. Space mixes each node's position, rotation, scale and shape weights apart, counting only clips with a track for that channel: two clips at weight 1 share it equally, and one alone at 0.3 leaves 0.7 to the pose underneath. Rotations take the shortest arc. To line up footsteps in cycles of different lengths, multiply a shared fraction of the cycle by each clip's duration.

The wave under `RightArm` plays over the arm and what hangs from it, so its leg tracks do nothing. Layers apply from the root down, whatever order you write them in, and your own transforms and shape weights apply last. Release the layer with `.nodes({ RightArm: { animation: undefined } })`.

## Expressions and other shape keys

A clip can change a mesh's shape while its bones move. To direct just the mouth, set weights under `morphs` on the node that owns the shapes:

```ts
import { Assets, Space } from "corte-video"

const actor = Assets.model(new URL("./actor.glb", import.meta.url))

export const performance = (seconds: number, opening: number) => {
  const walk = Space.tags.mesh(actor).animation({ clip: "Walk", time: seconds })
  const speaking = walk.nodes({ Face: { morphs: { Smile: 0.8, JawOpen: opening } } })
  // The same walk twice: as the clip plays it, and smiling and talking.
  return Space.tags.group(walk.position([-1, 0, 0]), speaking.position([1, 0, 0]))
}
```

A weight starts at the node's default, then the mesh's, then 0. The clip sets what it animates and your edits replace the targets you name. 1 is the whole shape, 0 none, and values outside go past it. `morphs: { Smile: undefined }` releases one shape, `morphs: undefined` all of them.

Target names and rest weights are in each node's `morphs` in `mesh.scene?.nodes`. Unnamed targets get keys by position, so check them after reordering targets in the source file. Shapes apply before deformation fields, the skeleton and placement, and the shadow has the same shape. `Space.nodePlacement` follows a node's pivot, so a point on a moving lip can drift from it.

## Checking it

`corte frame --json` lists `animations`, as does each model's entry in `Movie.inspect`: for each clip at the first shutter sample, its sampled time after looping or holding, its weight, the node it's layered on, and how many tracks matched. Zero means the clip has no tracks in that subtree. It also lists each copy's shape weights under `morphs`.
