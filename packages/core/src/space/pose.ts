import { ClipFile, isClipSet, type ClipSet } from "@corte/assets/internal/meshes"
import { Vector } from "@corte/shapes/Solids"
import * as Schema from "effect/Schema"

export const Share = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }))

// A joint's axis and its stops, said in its group's axes, with what to write when they can't be used.
const axis = (joint: string, moves: string) =>
  Vector.check(
    Schema.makeFilter(
      (direction) =>
        Math.hypot(...direction) > 0 ||
        `A ${joint}'s axis has no length: give the direction it ${moves}, in its group's axes, as [0, 0, 1]`,
    ),
  )
const ordered = (joint: string, amount: string) =>
  Schema.makeFilter(
    ({ min, max }: { readonly min: number; readonly max: number }) =>
      min <= max ||
      `A ${joint}'s min (${min}) is above its max (${max}): give the stops in order, the least ${amount} first`,
  )

/**
 * A straight run a part moves along from its `position`, with a stop at either end, in its
 * group's axes and units: a drawer on its rails, a barrel out of a lens, a sheet through a slot.
 */
export const Slide = Schema.Struct({
  /**
   * The way it runs, a direction in the axes of the group it's in, the axes its `position` is
   * in: `[0, 0, 1]` toward the group's front. Only the direction counts, not its length.
   */
  axis: axis("slide", "runs along"),
  /** How far it has run along `axis` from its `position`, in the group's units, held between the stops. */
  travel: Schema.Finite,
  /** The least `travel` can be: a travel below it rests here, exactly. */
  min: Schema.Finite,
  /** The most `travel` can be: a travel above it rests here, exactly. */
  max: Schema.Finite,
}).check(ordered("slide", "travel"))

/**
 * A turn round a line through a part's `anchor`, with a stop at either end, in degrees: a lid on
 * its hinge, a door, a lever, a jaw.
 */
export const Hinge = Schema.Struct({
  /**
   * The line it turns round, a direction in the axes of the group it's in: `[1, 0, 0]` for a lid
   * hinged along the group's x. A positive angle is counterclockwise seen from the axis's
   * positive end, by the right hand, as a `rotation` turns. Only the direction counts.
   */
  axis: axis("hinge", "turns round"),
  /** How far it has turned, in degrees, held between the stops. */
  angle: Schema.Finite,
  /** The least `angle` can be: an angle below it rests here, exactly. */
  min: Schema.Finite,
  /** The most `angle` can be: an angle above it rests here, exactly. */
  max: Schema.Finite,
}).check(ordered("hinge", "angle"))

export const placed = {
  /** Where it is in its group: where its origin goes, or its `anchor` when it has one. */
  position: Schema.optionalKey(Vector),
  /**
   * A point of its own, in the coordinates its mesh or its parts are in, that its `position` puts
   * in its group and that its `rotation` and `scale` turn and size it round: the rear of a part
   * held in a slot, the edge a lid hinges on, the base of a barrel. Its origin when left out. A
   * part attached at a point of its parent says both points, the parent's as its `position` and
   * its own as its `anchor`, and no other number has to be worked out to keep them together.
   */
  anchor: Schema.optionalKey(Vector),
  /**
   * A straight run it moves along from its `position`, with a stop at either end, in its group's
   * axes and units: a drawer on its rails, a barrel out of a lens, a sheet through a slot. Its
   * `travel` is held between `min` and `max`, so a part pushed past a stop rests on it, exactly.
   * The run is its group's, so it turns, moves and stretches with the group, and the stops stay
   * where they are on it; the part's own `rotation` doesn't turn it. `corte frame` reports where
   * each part's anchor lands and the travel it was held to.
   */
  slide: Schema.optionalKey(Slide),
  /**
   * A turn round a line through its `anchor`, with a stop at either end, in degrees: a lid on its
   * hinge, a door, a lever. Its `axis` is in its group's axes, so the line turns with the group and
   * goes along with a `slide`; its `angle` is held between `min` and `max`, so a lid swung past
   * its stop rests on it, exactly. Its own `rotation` turns it first, as it sits on the hinge.
   * With a `target`, it turns in its own axes after facing, as `rotation` does there.
   */
  hinge: Schema.optionalKey(Hinge),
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

/**
 * Where an animation clip comes from: a glTF file declared with `Assets.clip`, or a clip set read
 * with `Space.readClip`.
 *
 * @category models
 */
export type ClipSource = ClipFile | ClipSet
const ClipSourceSchema = Schema.Union([
  ClipFile,
  Schema.declare<ClipSet>(isClipSet, { expected: "a clip set from Space.readClip" }),
])
const clipFields = {
  clip: Schema.NonEmptyString,
  time: Schema.Finite,
  loop: Schema.optionalKey(Schema.Boolean),
  weight: Schema.optionalKey(Share),
} as const
const Playback = Schema.Union([
  Schema.Struct({
    ...clipFields,
    /**
     * Play the clip from another glTF file, binding its tracks to this model's nodes by name: a
     * file declared with `Assets.clip`, or a clip set read with `Space.readClip`.
     */
    from: Schema.optionalKey(ClipSourceSchema),
  }),
  Schema.Array(Schema.Struct({ ...clipFields, from: Schema.optionalKey(ClipSourceSchema) })),
])
const CapturedPlayback = Schema.Union([
  Schema.Struct({ ...clipFields, from: Schema.optionalKey(Schema.NonEmptyString) }),
  Schema.Array(Schema.Struct({ ...clipFields, from: Schema.optionalKey(Schema.NonEmptyString) })),
])

/**
 * Animation and local node edits for one copy of a model. Set either directly with
 * `h.mesh(model).animation({ clip, time })` or `.nodes({ Lid: { visible: false } })`.
 * Use `.pose(value)` to share both with `Space.nodePlacement(model, name, value)`.
 * Each animation replaces the previous selection. Node edits merge by name, field and morph target.
 * Mix clips with `.animation([{ clip: "Walk", time, weight: 1 - run }, { clip: "Run", time, weight: run }])`.
 * Give a clip a `from` to play it from another glTF file, matching its channels to this model's
 * nodes by name: `.animation({ clip: "Wave", from: wave, time })`, where `wave` is a file declared
 * with `Assets.clip` or a clip set read with `Space.readClip`. A channel whose node the model
 * lacks fails with an `InvalidPartError` naming it, and a weights channel needs as many morph
 * targets as the model's node has.
 * A layer on a node, such as `.nodes({ Arm: { animation: { clip: "Wave", time } } })`, affects its subtree.
 * Layers apply from ancestors to descendants, then explicit transform and morph edits win.
 * `.nodes({ Face: { morphs: { Smile: 0.8 } } })` sets just the smile, leaving other weights to the clip.
 * On a builder, zero suppresses a target and `undefined` returns it to the clip or its rest weight.
 * A pose applies only the fields it supplies. On a builder, clear a clip with
 * `.animation(undefined)` or release a channel with `.nodes({ Head: { rotation: undefined } })`.
 * Positions use the file's units before fitting. Rotations use degrees around x,
 * then y, then z. Scale is uniform or one factor per axis. An `anchor`, a point of the node, and
 * a `slide` and a `hinge` in its parent node's axes, work as on a thing: `.nodes({ Barrel: {
 * slide: { axis: [0, 0, 1], travel, min: 0, max: 0.4 } } })` runs a barrel out of its lens and
 * stops it there. With an `anchor`, give its `position` too: the anchor goes where it says.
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
        anchor: placed.anchor,
        slide: placed.slide,
        hinge: placed.hinge,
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

// What a world carries after capture: each clip's `from` is the key of its loaded clip resource.
export const CapturedPose = Schema.Struct({
  animation: Schema.optionalKey(CapturedPlayback),
  nodes: Schema.optionalKey(
    Schema.Record(
      Schema.NonEmptyString,
      Schema.Struct({
        animation: Schema.optionalKey(CapturedPlayback),
        position: placed.position,
        anchor: placed.anchor,
        slide: placed.slide,
        hinge: placed.hinge,
        rotation: placed.rotation,
        scale: placed.scale,
        visible: Schema.optionalKey(Schema.Boolean),
        morphs: Schema.optionalKey(Schema.Record(Schema.NonEmptyString, Schema.Finite)),
      }),
    ),
  ),
})
