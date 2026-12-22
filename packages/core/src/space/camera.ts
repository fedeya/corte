import { Positive, NonNegative, Vector } from "@corte/shapes/Solids"
import * as Schema from "effect/Schema"
import { placed, Pose } from "./pose.ts"

export const perspectiveNear = 1e-3

/**
 * Where the camera is, what it looks at, and how it projects: `orthographic`, showing `height`
 * world units from the bottom of the picture to the top, so far things are as big as near ones,
 * or `perspective`, with a vertical field of view of `fov` degrees. An optional `aspect` keeps
 * the whole authored frame visible, extending the view on the extra axis. `near` and `far`
 * clip by distance along the view direction.
 *
 * @category worlds
 */
export const Camera = Schema.Struct({
  mesh: Schema.optionalKey(Schema.Never),
  node: Schema.optionalKey(Schema.Never),
  position: Vector,
  /**
   * What it looks at: the origin by default.
   *
   * @also aim point
   */
  target: Schema.optionalKey(Vector),
  /**
   * Which way is up in the picture: +y by default.
   *
   * @also camera roll, dutch angle, up vector
   */
  up: Schema.optionalKey(Vector),
  projection: Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("orthographic"),
      height: Positive,
      aspect: Schema.optionalKey(Positive),
      near: Schema.optionalKey(NonNegative),
      far: Schema.optionalKey(Positive),
    }),
    Schema.Struct({
      kind: Schema.Literal("perspective"),
      fov: Positive.check(Schema.isLessThan(180)),
      aspect: Schema.optionalKey(Positive),
      near: Schema.optionalKey(Positive),
      far: Schema.optionalKey(Positive),
    }),
  ]).check(
    Schema.makeFilter(
      (p) =>
        p.far === undefined ||
        p.far > (p.near ?? (p.kind === "perspective" ? perspectiveNear : 0)) ||
        "A camera's far plane must be beyond its near plane",
    ),
  ),
  /**
   * Depth of field: what's `distance` in front of the camera is sharp, the target's distance by
   * default, and the rest blurs the farther it is from there. `blur` is how wide the blur of
   * something infinitely far away is, as a share of the picture's height: 0.01 is a soft
   * background, 0.03 a portrait's. Things nearer than the focus blur faster. A blur of 0 is all
   * sharp, as no `focus` is, so a depth of field can ease down to none; one eased with an easing
   * that overshoots, such as `Easing.backOut` or a spring, goes below 0 on the way: hold it there with
   * `Math.max(0, blur)`.
   *
   * @also bokeh
   */
  focus: Schema.optionalKey(Schema.Struct({ distance: Schema.optionalKey(Positive), blur: NonNegative })),
})
export type Camera = typeof Camera.Type

export const CameraNode = Schema.Struct({
  projection: Schema.optionalKey(Schema.Never),
  position: Schema.optionalKey(Schema.Never),
  mesh: Schema.NonEmptyString,
  node: Schema.NonEmptyString,
  placements: Schema.Array(Schema.Struct(placed)),
  ...Pose.fields,
})
