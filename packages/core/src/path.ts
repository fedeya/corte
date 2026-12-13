import * as Steps from "./internal/path-command.ts"
import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as SchemaIssue from "effect/SchemaIssue"
import * as SchemaTransformation from "effect/SchemaTransformation"
import * as SvgPath from "./internal/path-data.ts"
import * as Scene from "./scene.ts"
import { profile } from "./internal/stroke.ts"
import * as Regions from "./internal/path-region.ts"

/**
 * An absolute path command in the path's local coordinates. `M` moves, `L` draws a line, `Q`
 * draws a quadratic, `C` draws a cubic, `A` draws an elliptical arc, and `Z` closes the contour.
 * Use `Path.moveTo`, `Path.lineTo` and the curve constructors to build these tuples. Curve
 * points are ordered as controls followed by the endpoint. An `A` has nonnegative `radiusX`
 * and `radiusY`, axis rotation in degrees, a large-arc flag (`1` for the large arc), a sweep
 * flag (`1` for clockwise), and the endpoint. A zero radius draws a line. Moving an endpoint
 * reapplies SVG's radii correction if the ellipse needs to grow to reach it.
 *
 * @category models
 */
export const Command = Steps.numeric.command

/** A path command with finite local coordinates. @category models */
export type Command = typeof Command.Type

/**
 * Absolute commands beginning with a move. All coordinates must be finite. Use
 * `LinkedCommands` when a point depends on layout.
 *
 * @category models
 */
export const Commands = Steps.numeric.commands
export type Commands = typeof Commands.Type

/**
 * A step in a path drawn after layout. Each endpoint and control point can be a coordinate
 * or a reference to a drawing's box. Decode fragments with `Schema.Array(Path.LinkedCommand)`.
 *
 * @category models
 */
export const LinkedCommand = Scene.LinkedPath.fields.commands.rest[0]
export type LinkedCommand = typeof LinkedCommand.Type

/**
 * A complete path for `h.path.commands`, starting with a move. Coordinates are in the
 * parent group's pixels. References resolve in that same space after layout.
 *
 * @category models
 */
export const LinkedCommands = Scene.LinkedPath.fields.commands
export type LinkedCommands = typeof LinkedCommands.Type

type Point = LinkedCommands[0][1]

/**
 * Start a contour at a coordinate or a reference to a laid-out box. The constructors build
 * tuples without validation. `Path.fromCommands` checks coordinates when measuring a path,
 * and `h.path.commands` checks the steps when building the scene.
 *
 * @category constructors
 */
export const moveTo = <To extends Point>(to: To) => ["M", to] as const

/** Draw a straight segment to a point. @category constructors */
export const lineTo = <To extends Point>(to: To) => ["L", to] as const

/** Draw a quadratic Bézier curve with one control point. @category constructors */
export const quadraticTo = <Control extends Point, To extends Point>({
  control,
  to,
}: {
  readonly control: Control
  readonly to: To
}) => ["Q", control, to] as const

/** Draw a cubic Bézier curve with one control point at each end. @category constructors */
export const cubicTo = <First extends Point, Second extends Point, To extends Point>({
  control1,
  control2,
  to,
}: {
  readonly control1: First
  readonly control2: Second
  readonly to: To
}) => ["C", control1, control2, to] as const

/**
 * Draw an elliptical arc to a point. Both radii must be nonnegative. A zero radius draws
 * a line. The ellipse's axes rotate by `rotationDegrees`, which defaults to zero.
 *
 * @category constructors
 */
export const ellipticalArcTo = <To extends Point>({
  to,
  radiusX,
  radiusY,
  rotationDegrees = 0,
  size,
  direction,
}: {
  readonly to: To
  readonly radiusX: number
  readonly radiusY: number
  readonly rotationDegrees?: number
  readonly size: "small" | "large"
  readonly direction: "clockwise" | "counterclockwise"
}) => ["A", radiusX, radiusY, rotationDegrees, size === "large" ? 1 : 0, direction === "clockwise" ? 1 : 0, to] as const

/** Close the contour and return to its starting point. @category constructors */
export const closePath = () => ["Z"] as const

/** Shared curve geometry for layout and measurement. @internal @category geometry */
export * as PathCurves from "./internal/path-curves.ts"

/** Read absolute commands without requiring a measurable length. @internal @category geometry */
export const readCommands = SvgPath.readCommands

/** Cubic segments for Geometry's contour schema. @internal @category models */
export const CubicTo = Steps.numeric.cubic

/** Serialize a measured path's coordinates as SVG path data. @internal @category geometry */
export const writeCommands = (steps: Commands): string => Steps.write(steps)

/**
 * A path that can be drawn or filled without measuring its curves again.
 * Decode `Path.Path` to make one. Use `Path.toSvg` to read its SVG path data.
 *
 * @category models
 */
export abstract class Drawing {
  readonly #svg: string

  protected constructor(svg: string) {
    this.#svg = svg
  }

  static is(path: Drawing | FilledRegion): path is Drawing {
    return #svg in path
  }

  static svg(path: Drawing): string {
    return path.#svg
  }
}

class FilledRegion {
  readonly #geometry: Regions.Region
  #svg: string | undefined

  constructor(geometry: Regions.Region) {
    this.#geometry = geometry
  }

  static geometry(region: FilledRegion): Regions.Region {
    return region.#geometry
  }

  static svg(region: FilledRegion): string {
    return (region.#svg ??= region.#geometry.toSvg())
  }
}

/** A geometry operation could not make a usable result. An empty region is a success. @category errors */
export class GeometryError extends Schema.TaggedError<GeometryError>()("GeometryError", {
  operation: Schema.Literals([
    "region",
    "union",
    "subtract",
    "intersect",
    "offset",
    "outline",
    "warp",
    "cubicContours",
    "membership",
  ]),
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

const regionResult = (
  operation: Regions.Operation | "region" | "outline" | "offset",
  compute: (binding: Effect.Success<typeof Regions.binding>) => Regions.Region,
): Result.Result<FilledRegion, GeometryError> =>
  Effect.runSync(
    Regions.binding.pipe(
      Effect.flatMap((binding) => Effect.try(() => new FilledRegion(compute(binding)))),
      Effect.mapError((cause) => {
        const detail = "cause" in cause && cause.cause !== undefined ? cause.cause : cause
        return new GeometryError({
          operation,
          message: `Path.${operation}: ${Predicate.isError(detail) ? detail.message : String(detail)}`,
          cause,
        })
      }),
      Effect.result,
    ),
  )

const makeRegion = (svg: string, evenOdd: boolean) =>
  regionResult("region", (binding) => new binding.PathRegion(svg, evenOdd))

/**
 * A filled area in local coordinates, possibly empty. The codec reads and writes SVG path data
 * with the nonzero fill rule. It closes open contours and resolves crossings when decoding. Its
 * oriented boundaries paint the same area with either fill rule. Contour order can change.
 * Use `Path.region(path, { fillRule: "evenodd" })` to interpret a measured path by parity instead.
 * Send a region directly to `h.path.source`, or serialize it with `Path.toSvg` for a clip.
 * Working with filled areas uses corte's native package. Regions keep double-precision curves between
 * operations. Intersections use a shared integer grid scaled to the operands.
 *
 * @category models
 */
export const Region: Schema.Codec<FilledRegion, string> = Schema.String.pipe(
  Schema.decodeTo(
    Schema.instanceOf(FilledRegion),
    SchemaTransformation.transformEffect({
      decode: (svg, options) => {
        if (!SvgPath.isPathData(svg)) {
          return Effect.fail(
            new SchemaIssue.InvalidValue({ expected: "complete SVG path data with finite coordinates" }, svg, options),
          )
        }
        return Effect.fromResult(makeRegion(svg, false)).pipe(
          Effect.mapError((error) => new SchemaIssue.InvalidValue({ expected: error.message }, svg, options)),
        )
      },
      encode: (area) => Effect.succeed(toSvg(area)),
    }),
  ),
)

/** A drawable filled area, including the empty area. @category models */
export type Region = typeof Region.Type

/**
 * Test points in a filled region in one batch, in its local coordinates. The byte at each
 * input index is 1 in the fill or on its boundary (including the edge of a hole), 0 outside.
 * A packed Float64Array stores x, y pairs in order. An incomplete pair or a non-finite
 * coordinate fails with a `GeometryError`.
 *
 * ```ts
 * import { Result, Schema } from "effect"
 * import { Path, Points } from "corte-video"
 *
 * const face = Schema.decodeSync(Path.Region)("M0 0H80V40H0Z")
 * const dots = Points.grid({ columns: 10, rows: 8, spacing: 10 })
 * const mask = Result.getOrThrow(Path.membership(face, dots))
 * const visible = dots.filter((_, i) => mask[i] === 1)
 * ```
 *
 * @category geometry
 */
export const membership = (
  area: Region,
  points: ReadonlyArray<Scene.Translation> | Float64Array,
): Result.Result<Uint8Array, GeometryError> => {
  const invalid = (message: string) => Result.fail(new GeometryError({ operation: "membership", message }))
  let sites: Float64Array
  if (ArrayBuffer.isView(points)) {
    if (points.length % 2 !== 0) return invalid("Path.membership needs complete x, y pairs")
    sites = points
  } else {
    sites = new Float64Array(points.length * 2)
    for (const [i, point] of points.entries()) {
      sites[2 * i] = point.x
      sites[2 * i + 1] = point.y
    }
  }
  for (let i = 0; i < sites.length; i++) {
    if (!Number.isFinite(sites[i])) {
      return invalid(`Path.membership needs finite coordinates at point ${Math.floor(i / 2)}`)
    }
  }
  return Result.succeed(FilledRegion.geometry(area).membership(sites))
}

/**
 * Take the area a path would fill, closing open contours and resolving overlaps. The fill rule
 * defaults to `nonzero`. An outline with no filled area gives a drawable empty region.
 *
 * @category geometry
 */
export const region = (
  path: Drawing,
  options?: { readonly fillRule?: "nonzero" | "evenodd" },
): Result.Result<Region, GeometryError> => makeRegion(toSvg(path), options?.fillRule === "evenodd")

const combine = (left: Region, right: Region, operation: Regions.Operation): Result.Result<Region, GeometryError> => {
  return regionResult(operation, () => FilledRegion.geometry(left).combine(FilledRegion.geometry(right), operation))
}

/** Combine both filled areas. The regions share one local coordinate space. @category geometry */
export const union = (left: Region, right: Region): Result.Result<Region, GeometryError> =>
  combine(left, right, "union")

/** Cut the second filled area out of the first, in their shared coordinates. @category geometry */
export const subtract = (left: Region, right: Region): Result.Result<Region, GeometryError> =>
  combine(left, right, "subtract")

/**
 * Keep the shared area in the regions' common coordinates. Disjoint regions give a successful
 * empty region. An empty region in `h.mask` masks the entire group.
 *
 * @category geometry
 */
export const intersect = (left: Region, right: Region): Result.Result<Region, GeometryError> =>
  combine(left, right, "intersect")

/**
 * The area a stroke covers in the path's coordinates, including its caps, joins and dashes.
 * Use the same geometry for a drawing, a clip or a boolean operation. A reversed or empty
 * range yields the empty region. The range never changes the profile's or dashes' origin.
 *
 * ```ts
 * import { Path } from "corte-video"
 *
 * export const ink = (path: Path.Path) =>
 *   Path.outline(path, { width: [[0, 0], [0.4, 16], [1, 0]], join: "round" })
 * ```
 *
 * @category geometry
 */
export const outline = (path: Drawing, options: Scene.StrokeGeometry): Result.Result<Region, GeometryError> => {
  const decoded = Schema.decodeResult(Scene.StrokeGeometry)(options)
  if (Result.isFailure(decoded)) {
    return Result.fail(
      new GeometryError({
        operation: "outline",
        message: `Path.outline: ${decoded.failure.message}`,
        cause: decoded.failure,
      }),
    )
  }
  const shape = decoded.success
  return regionResult("outline", (binding) => binding.PathRegion.outline(toSvg(path), { ...shape, ...profile(shape) }))
}

/**
 * Move the filled boundary by a signed distance in local units. Positive grows the area and
 * shrinks its holes, and can join islands. Negative shrinks the area and can split or erase it.
 * Zero returns the same region. A step too small to change any vertex or control point in
 * double precision leaves the boundary unchanged. Curved offsets use cubic Bézier approximations.
 * Join defaults to `round`. A `miter` join bevels when its length
 * exceeds the four-to-one limit.
 * Animate from the original region on each frame to preserve details when the distance reverses.
 *
 * @category geometry
 */
export const offset = (
  area: Region,
  options: { readonly distance: number; readonly join?: Regions.Join },
): Result.Result<Region, GeometryError> => {
  if (!Number.isFinite(options.distance)) {
    return Result.fail(new GeometryError({ operation: "offset", message: "Path.offset expects a finite distance" }))
  }
  return options.distance === 0
    ? Result.succeed(area)
    : regionResult("offset", () => FilledRegion.geometry(area).offset(options.distance, options.join ?? "round"))
}

/**
 * The outline as SVG path data, suitable for the `d` attribute on an SVG path or for `clip: { d }`.
 * Regions use the nonzero fill rule, including when their contours make holes. An empty region
 * encodes as a move with no drawing commands, so it works as an empty drawing or clip.
 *
 * @category encoding
 */
export const toSvg = (path: Drawing | Region): string => (Drawing.is(path) ? Drawing.svg(path) : FilledRegion.svg(path))
