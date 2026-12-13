import * as Schema from "effect/Schema"
import { Resolution, maxVertices } from "./grid.ts"

// The frame validator and the mesh constructors must count the same subdivisions.
export const subdivisions = { bevel: 4, round: 32, rings: 16 } as const

export const Vector = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite])
export const Positive = Schema.Finite.check(Schema.isGreaterThan(0))
export const NonNegative = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))
const Pair = Schema.Tuple([Schema.Finite, Schema.Finite])
const Polygon = Schema.Array(Pair).check(Schema.isMinLength(3))
const Segments = Schema.Int.check(Schema.isGreaterThanOrEqualTo(3))
const pathFields = {
  points: Schema.Array(Vector).check(Schema.isMinLength(2)),
  up: Schema.optionalKey(Vector),
  repeat: Schema.optionalKey(Pair),
}
const loop = { closed: Schema.Literal(true), caps: Schema.optionalKey(Schema.Never) }
const open = { closed: Schema.optionalKey(Schema.Literal(false)), caps: Schema.optionalKey(Schema.Boolean) }
const tube = { ...pathFields, radius: Schema.optionalKey(NonNegative), segments: Schema.optionalKey(Segments) }
const sweep = { ...pathFields, shape: Polygon, scale: Schema.optionalKey(NonNegative) }
const size = { width: Schema.optionalKey(Positive), height: Schema.optionalKey(Positive) }
const round = { radius: Schema.optionalKey(Positive), segments: Schema.optionalKey(Segments) }

export const PlaneShape = Schema.Struct({
  kind: Schema.Literal("plane"),
  ...size,
  repeat: Schema.optionalKey(Pair),
  resolution: Schema.optionalKey(Schema.toType(Resolution)),
})
const Solid = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("box"),
    ...size,
    depth: Schema.optionalKey(Positive),
    radius: Schema.optionalKey(NonNegative),
    segments: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
  }),
  Schema.Struct({
    kind: Schema.Literal("sphere"),
    ...round,
    rings: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(2))),
  }),
  Schema.Struct({ kind: Schema.Literal("cylinder"), ...round, height: Schema.optionalKey(Positive) }),
  Schema.Struct({
    kind: Schema.Literal("lathe"),
    profile: Schema.Array(Pair).check(Schema.isMinLength(2)),
    segments: Schema.optionalKey(Segments),
  }),
  Schema.Struct({ kind: Schema.Literal("extrude"), shape: Polygon, depth: Schema.optionalKey(Positive) }),
  Schema.Struct({ kind: Schema.Literal("tube"), ...tube, ...loop }),
  Schema.Struct({ kind: Schema.Literal("tube"), ...tube, ...open }),
  Schema.Struct({ kind: Schema.Literal("sweep"), ...sweep, ...loop }),
  Schema.Struct({ kind: Schema.Literal("sweep"), ...sweep, ...open }),
  Schema.Struct({
    kind: Schema.Literal("text"),
    font: Schema.NonEmptyString,
    text: Schema.String,
    depth: Schema.optionalKey(Positive),
    spacing: Schema.optionalKey(Schema.Finite),
  }),
])

// Bound the tessellation a small frame description can request, as for a plane grid.
const vertices = (shape: typeof Solid.Type) => {
  switch (shape.kind) {
    case "box":
      return (shape.radius ?? 0) > 0 ? 6 * (2 * ((shape.segments ?? subdivisions.bevel) + 1)) ** 2 : 24
    case "sphere":
      return ((shape.segments ?? subdivisions.round) + 1) * ((shape.rings ?? subdivisions.rings) + 1)
    case "cylinder":
      return ((shape.segments ?? subdivisions.round) + 1) * 6
    case "lathe":
      return ((shape.segments ?? subdivisions.round) + 1) * shape.profile.length
    case "tube":
      return ((shape.segments ?? subdivisions.round) + 1) * (shape.points.length + 2)
    case "sweep":
      return (2 * shape.shape.length + 1) * (shape.points.length + 2)
    case "extrude":
      return 6 * shape.shape.length
    case "text":
      return 0
  }
}
export const SolidShape = Solid.check(
  Schema.makeFilter(
    (shape) => vertices(shape) <= maxVertices || "Reduce the shape's subdivisions to fit 2,097,152 vertices",
  ),
)
