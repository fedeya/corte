import { Vector } from "@corte/shapes/Solids"
import * as Schema from "effect/Schema"

export const Share = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }))

export const placed = {
  position: Schema.optionalKey(Vector),
  /**
   * Turns in degrees: first round x, then round y, then round z, each round the axes of the world
   * or of the group it's in, not its own turned ones. A positive turn is counterclockwise seen
   * from the axis's positive end, by the right hand: round x it carries +y toward +z, nodding a
   * thing's front down; round y +z toward +x, turning its front to the right of a camera on +z;
   * round z +x toward +y. Space is right-handed with +y up, and a mesh's front is its +z, so a
   * camera on +z looking at the origin sees things face it, +x to its right. `Space.along` and
   * `Space.between` work these out from directions and points. With a `target`, it turns it in
   * its own axes before it's faced there: `[90, 0, 0]` makes its +y the side that faces.
   */
  rotation: Schema.optionalKey(Vector),
  /** One factor for every axis, or one each. */
  scale: Schema.optionalKey(Schema.Union([Schema.Finite, Vector])),
  /**
   * A point of the world, not of its group, that its front, its +z, faces, as a camera's target
   * is: wherever its group moves and turns it, it looks there. Its `rotation` turns it in its own
   * axes first, and it keeps its group's size. A head that follows a fly, an arrow at its mark, a
   * car's nose along its track.
   */
  target: Schema.optionalKey(Vector),
  /**
   * With a `target`, which way its top, its +y, leans, as a direction of the world: +y by
   * default. Turn it to roll the thing round the way it faces: a car banking into a turn. Where it
   * lies along the way it faces, the thing turns the least it can from facing +z: facing straight
   * up, it lies on its back, its top to -z; straight down, on its face, its top to +z.
   */
  up: Schema.optionalKey(Vector),
}

const ClipSample = Schema.Struct({
  clip: Schema.NonEmptyString,
  time: Schema.Finite,
  loop: Schema.optionalKey(Schema.Boolean),
  weight: Schema.optionalKey(Share),
})
const Playback = Schema.Union([ClipSample, Schema.Array(ClipSample)])

/**
 * Animation and local node edits for one copy of a model. Set either directly with
 * `h.mesh(model).animation({ clip, time })` or `.nodes({ Lid: { visible: false } })`.
 * Use `.pose(value)` to share both with `Space.nodePlacement(model, name, value)`.
 * Each animation replaces the previous selection. Node edits merge by name, field and morph target.
 * Mix clips with `.animation([{ clip: "Walk", time, weight: 1 - run }, { clip: "Run", time, weight: run }])`.
 * A layer on a node, such as `.nodes({ Arm: { animation: { clip: "Wave", time } } })`, affects its subtree.
 * Layers apply from ancestors to descendants, then explicit transform and morph edits win.
 * `.nodes({ Face: { morphs: { Smile: 0.8 } } })` sets just the smile, leaving other weights to the clip.
 * On a builder, zero suppresses a target and `undefined` returns it to the clip or its rest weight.
 * A pose applies only the fields it supplies. On a builder, clear a clip with
 * `.animation(undefined)` or release a channel with `.nodes({ Head: { rotation: undefined } })`.
 * Positions use the file's units before fitting. Rotations use degrees around x,
 * then y, then z. Scale is uniform or one factor per axis.
 *
 * @category worlds
 */
export const Pose = Schema.Struct({
  /**
   * One clip or a mix. Each samples its own `time` in seconds, looping unless `loop: false` holds
   * its endpoints. Each weight is 0 to 1 and defaults to 1. On each channel only clips that animate
   * it contribute. Below a total of 1, the underlying pose supplies the rest. Above 1, weights are
   * normalized. Rotations follow the shortest arc in list order, each by its weight divided by
   * the running total. The underlying rotation fills any remainder last. An empty mix keeps
   * the underlying pose, which starts at rest. All clip names are checked, including those at zero weight.
   */
  animation: Schema.optionalKey(Playback),
  /** Replace local transform channels and individual morph weights after sampling the clip. Hiding a node hides its subtree. */
  nodes: Schema.optionalKey(
    Schema.Record(
      Schema.NonEmptyString,
      Schema.Struct({
        /** Mix over the inherited pose on just this node and its descendants. */
        animation: Schema.optionalKey(Playback),
        position: placed.position,
        rotation: placed.rotation,
        scale: placed.scale,
        visible: Schema.optionalKey(Schema.Boolean),
        /** Absolute weights by target key, usually 0 to 1. Values outside that range extrapolate. */
        morphs: Schema.optionalKey(Schema.Record(Schema.NonEmptyString, Schema.Finite)),
      }),
    ),
  ),
})
export type Pose = typeof Pose.Type
