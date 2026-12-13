import * as Cause from "effect/Cause"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Predicate from "effect/Predicate"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as SchemaIssue from "effect/SchemaIssue"
import * as SchemaTransformation from "effect/SchemaTransformation"
import * as CommandData from "./internal/path-command.ts"
import * as Curves from "./internal/path-curves.ts"
import * as SvgPath from "./internal/path-data.ts"
import * as Geometry from "./internal/path-geometry.ts"
import * as Scene from "./scene.ts"
import { profile } from "./internal/stroke.ts"
import * as Regions from "./internal/path-region.ts"

class MeasuredPath {
  readonly #geometry: Geometry.Geometry

  constructor(geometry: Geometry.Geometry) {
    this.#geometry = geometry
  }

  static geometry(path: MeasuredPath): Geometry.Geometry {
    return path.#geometry
  }

  static is(path: MeasuredPath | FilledRegion): path is MeasuredPath {
    return #geometry in path
  }
}

/**
 * A measurable vector path. Decode the SVG `d` string once when preparing a drawing. It must
 * describe a finite path with positive length. Encoding writes SVG path data again.
 *
 * ```ts
 * import { Schema } from "effect"
 * import { Path } from "corte-video"
 *
 * const route = Schema.decodeSync(Path.Path)("M 10 80 C 30 0 70 0 90 80")
 * const halfway = Path.sample(route, 0.5)
 * ```
 *
 * @category models
 */
export const Path: Schema.Codec<MeasuredPath, string> = Schema.String.pipe(
  Schema.decodeTo(
    Schema.instanceOf(MeasuredPath),
    SchemaTransformation.transformEffect({
      decode: (svg, options) => {
        const parsed = SvgPath.read(svg)
        if (parsed === undefined) {
          return Effect.fail(
            new SchemaIssue.InvalidValue({ expected: "complete SVG path data with finite coordinates" }, svg, options),
          )
        }
        const steps = CommandData.read(parsed)
        const geometry = steps === undefined ? undefined : Geometry.read(steps, svg)
        return geometry === undefined
          ? Effect.fail(
              new SchemaIssue.InvalidValue({ expected: "an SVG path with positive finite length" }, svg, options),
            )
          : Effect.succeed(new MeasuredPath(geometry))
      },
      encode: (path) => Effect.succeed(toSvg(path)),
    }),
  ),
)

/** A validated path with positive finite length. @category models */
export type Path = typeof Path.Type

/**
 * An absolute path command in the path's local coordinates. `M` moves, `L` draws a line, `Q`
 * draws a quadratic, `C` draws a cubic, `A` draws an elliptical arc, and `Z` closes the contour.
 * Tuples follow the order used by `Scene.PathCommand`, with local point coordinates. Curve
 * points are ordered as controls followed by the endpoint. An `A` has nonnegative `radiusX`
 * and `radiusY`, axis rotation in degrees, a large-arc flag (`1` for the large arc), a sweep
 * flag (`1` for clockwise), and the endpoint. A zero radius draws a line. Moving an endpoint
 * reapplies SVG's radii correction if the ellipse needs to grow to reach it.
 *
 * @category models
 */
export const Command = CommandData.Command

/** A path command with finite local coordinates. @category models */
export type Command = typeof Command.Type

/** A list of absolute commands that starts with a move. @category models */
export const Commands = CommandData.Commands

/** Commands for one or more contours, starting with a move. @category models */
export type Commands = typeof Commands.Type

/**
 * The path's immutable commands in drawing order. Relative coordinates become absolute,
 * horizontal and vertical lines become `L`, and shorthand curves expand into independent
 * control points. When editing a smooth join, move both handles to keep that relationship.
 * Rebuilding the list preserves geometry and closure within numerical precision. The SVG
 * spelling can change. A drawing command after `Z` starts at the closed contour's first point.
 * Draw the rebuilt path in its own box with `h.path.source`, or use the commands directly with
 * `h.path.commands` to draw in the parent group's coordinates after layout.
 *
 * @category geometry
 */
export const commands = (path: Path): Commands => MeasuredPath.geometry(path).commands

const decodeCommands = Schema.decodeUnknownResult(
  Commands.pipe(
    Schema.decodeTo(
      Schema.instanceOf(MeasuredPath),
      SchemaTransformation.transformEffect({
        decode: (steps, options) => {
          const geometry = Geometry.read(steps)
          return geometry === undefined
            ? Effect.fail(
                new SchemaIssue.InvalidValue({ expected: "a path with positive finite length" }, steps, options),
              )
            : Effect.succeed(new MeasuredPath(geometry))
        },
        encode: (path) => Effect.succeed(commands(path)),
      }),
    ),
  ),
)

/**
 * Build and measure a path from absolute commands. Accepts arrays produced by editing or
 * generating commands. Validates the leading move, command arguments, and positive finite
 * length in a `Result` with `Schema.SchemaError` on failure. Use `h.path.source` to draw the
 * path in its own layout box.
 *
 * ```ts
 * import { Result, Schema } from "effect"
 * import { Path } from "corte-video"
 *
 * const original = Schema.decodeSync(Path.Path)("M10 80 C40 20 120 20 150 80")
 * const steps = Path.commands(original).map((command): Path.Command =>
 *   command[0] === "C" ? ["C", command[1], { ...command[2], y: 45 }, command[3]] : command,
 * )
 * const edited = Result.getOrThrow(Path.fromCommands(steps))
 * const halfway = Path.sample(edited, 0.5)
 * ```
 *
 * @category constructors
 */
export const fromCommands = (steps: ReadonlyArray<Command>): Result.Result<Path, Schema.SchemaError> =>
  decodeCommands(steps)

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
 * One contour in local coordinates. Each curve is a cubic `Path.Command` with two
 * control points and an endpoint. Its start is the previous endpoint or the contour's
 * start for the first curve. A move alone gives a start with no curves.
 *
 * @category models
 */
export const CubicContour = Schema.Struct({
  start: Scene.Translation,
  closed: Schema.Boolean,
  curves: Schema.Array(CommandData.CubicTo),
})

/** A contour expressed entirely in cubic Bézier curves. @category models */
export type CubicContour = typeof CubicContour.Type

/**
 * Convert SVG path data or a measured path to cubic Bézier contours for deformation or
 * export. Lines and quadratics are exact. Elliptical arcs are approximated in spans of at
 * most a quarter turn. A close adds a straight segment if needed to reach the start.
 * Unlike a measured path, a drawing may have zero length. Invalid SVG or non-finite
 * coordinates fail.
 *
 * ```ts
 * import { Result } from "effect"
 * import { Path } from "corte-video"
 *
 * const contours = Result.getOrThrow(Path.cubicContours("M0 0 Q30 60 60 0 Z"))
 * const handles = contours.flatMap(({ curves }) => curves.flatMap(([, a, b]) => [a, b]))
 * ```
 *
 * @category geometry
 */
export const cubicContours = (source: Path | string): Result.Result<ReadonlyArray<CubicContour>, GeometryError> => {
  const invalid = () =>
    Result.fail(
      new GeometryError({
        operation: "cubicContours",
        message: "Path.cubicContours needs complete SVG path data with finite coordinates",
      }),
    )
  const parsed = SvgPath.read(typeof source === "string" ? source : toSvg(source))
  if (parsed === undefined) return invalid()
  const steps = CommandData.read(parsed.unshort().unarc())
  if (steps === undefined) return invalid()
  const contours: Array<CubicContour> = []
  for (const { start, closed, curves } of Geometry.readContours(steps)) {
    const cubics: Array<CubicContour["curves"][number]> = []
    for (const curve of curves) {
      const { start: from, end } = curve
      switch (curve.kind) {
        case "line":
          if (closed && curve === curves.at(-1) && from.x === end.x && from.y === end.y) continue
          cubics.push(["C", Curves.position(curve, 1 / 3), Curves.position(curve, 2 / 3), end])
          break
        case "cubic":
          cubics.push(["C", curve.control1, curve.control2, end])
          break
        case "arc":
          return invalid()
      }
    }
    contours.push({ start, closed, curves: cubics })
  }
  return Result.succeed(contours)
}

/**
 * The position on a path and the unit vector in its direction of travel, both in the path's own
 * coordinates.
 *
 * @category models
 */
export interface Sample {
  readonly position: Curves.Point
  readonly tangent: Curves.Point
}

/** A tight, unpainted box in the path's coordinate space. @category models */
export interface Bounds {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** The sampled points on one contour in drawing order. @category models */
export interface ResampledContour {
  readonly closed: boolean
  readonly points: readonly [Curves.Point, ...Array<Curves.Point>]
}

/**
 * Total distance along the path, in its own coordinate units. Moves between disconnected
 * contours add no length. Layout and drawing transforms are applied after measurement.
 *
 * @category measurements
 */
export const length = (path: Path): number => MeasuredPath.geometry(path).length

/**
 * Tight bounds of the path's segments, before layout or paint. A horizontal or vertical path can
 * have a zero dimension. Pad such a box before using it as a `viewBox`, which needs positive sizes.
 *
 * @category measurements
 */
export const bounds = (path: Path): Bounds => Geometry.bounds(MeasuredPath.geometry(path))

const clampFraction = (method: string, parameter: string, value: number): number => {
  if (!Number.isFinite(value)) {
    throw new Cause.IllegalArgumentError(`${method} expects ${parameter} to be a finite number`)
  }
  return Math.max(0, Math.min(1, value))
}

/**
 * Position and forward unit tangent at a fraction of the total length. Finite fractions outside
 * `[0, 1]` stop at the ends. At a corner, cusp or contour break, the result is from the side
 * reached by drawing up to that point. At the start it points out along the first curve.
 * For a distance in local units, pass `distance / Path.length(path)` as the fraction. A non-finite
 * fraction raises `Cause.IllegalArgumentError`.
 *
 * @category measurements
 */
export const sample = (path: Path, fraction: number): Sample => {
  const geometry = MeasuredPath.geometry(path)
  const { curve, t } = Geometry.at(geometry, clampFraction("Path.sample", "fraction", fraction) * geometry.length)
  return { position: { ...Curves.position(curve, t) }, tangent: Curves.tangent(curve, t) }
}

/**
 * A new path between two fractions of the original length. Finite values are limited to `[0, 1]`.
 * An empty or reversed interval yields `None`. A cut through a curve preserves its shape, and a
 * cut across disconnected contours keeps them separate. A fully included closed contour stays closed.
 * In a nonempty interval, a zero-length contour is included when `from < fraction <= to`, or when
 * it is at the very start and `from` is zero. The result can be drawn, measured or trimmed again.
 * Non-finite endpoints raise `Cause.IllegalArgumentError`.
 *
 * @category geometry
 */
export const trim = (path: Path, range: { readonly from: number; readonly to: number }): Option.Option<Path> => {
  const geometry = MeasuredPath.geometry(path)
  const from = clampFraction("Path.trim", "from", range.from) * geometry.length
  const to = clampFraction("Path.trim", "to", range.to) * geometry.length
  const visible = Geometry.trim(geometry, from, to)
  if (visible === undefined) return Option.none()
  return Option.some(visible === geometry ? path : new MeasuredPath(visible))
}

/**
 * Sample each contour independently at equal distances in local units, at most `maxSpacing`
 * apart along the curve. Open contours include both ends. Closed contours include their seam
 * once and respect the spacing across it. A zero-length contour gives one point. Revising the
 * length can change the count. A non-positive or non-finite spacing or a request for more than
 * one million points raises `Cause.IllegalArgumentError`.
 *
 * @category measurements
 */
export const resample = (path: Path, options: { readonly maxSpacing: number }): ReadonlyArray<ResampledContour> =>
  Geometry.resample(MeasuredPath.geometry(path), options.maxSpacing)

/**
 * Deform a path by mapping points in its own coordinates. Subdivide every source segment into
 * spans at most `maxSegmentLength` apart along the curve and join the mapped points with straight
 * segments. The setting controls sampling density on the input and defaults to 1/200 of the
 * total source length. Preserve contour order, corners and closure. A collapsed or non-finite
 * result or an invalid sampling request fails.
 *
 * @category geometry
 */
export const warp = (
  path: Path,
  mapPoint: (point: Curves.Point) => Curves.Point,
  options?: { readonly maxSegmentLength?: number },
): Result.Result<Path, GeometryError> => {
  try {
    const source = MeasuredPath.geometry(path)
    const maxSegmentLength = options?.maxSegmentLength ?? Math.max(Number.MIN_VALUE, source.length / 200)
    const geometry = Geometry.warp(source, mapPoint, maxSegmentLength)
    return geometry === undefined
      ? Result.fail(
          new GeometryError({ operation: "warp", message: "Path.warp needs a result with positive finite length" }),
        )
      : Result.succeed(new MeasuredPath(geometry))
  } catch (error) {
    return Result.fail(
      new GeometryError({
        operation: "warp",
        message: Predicate.isError(error) ? error.message : String(error),
        cause: error,
      }),
    )
  }
}

/**
 * Take the area a path would fill, closing open contours and resolving overlaps. The fill rule
 * defaults to `nonzero`. An outline with no filled area gives a drawable empty region.
 *
 * @category geometry
 */
export const region = (
  path: Path,
  options?: { readonly fillRule?: "nonzero" | "evenodd" },
): Result.Result<Region, GeometryError> => makeRegion(toSvg(path), options?.fillRule === "evenodd")

/** The measurable boundary of a filled region, or `None` for an empty region. @category geometry */
export const boundary = (area: Region): Option.Option<Path> => readBoundary(toSvg(area))

const readBoundary = Schema.decodeOption(Path)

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
export const outline = (path: Path, options: Scene.StrokeGeometry): Result.Result<Region, GeometryError> => {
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
export const toSvg = (path: Path | Region): string =>
  MeasuredPath.is(path) ? MeasuredPath.geometry(path).svg : FilledRegion.svg(path)
