import * as Cause from "effect/Cause"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as SchemaIssue from "effect/SchemaIssue"
import * as SchemaTransformation from "effect/SchemaTransformation"
import * as Curves from "./internal/path-curves.ts"
import * as SvgPath from "./internal/path-data.ts"
import * as Geometry from "./internal/path-geometry.ts"

class MeasuredPath {
  readonly #geometry: Geometry.Geometry

  constructor(geometry: Geometry.Geometry) {
    this.#geometry = geometry
  }

  static geometry(path: MeasuredPath): Geometry.Geometry {
    return path.#geometry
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
        const geometry = Geometry.read(parsed, svg)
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
 * The position on a path and the unit vector in its direction of travel, both in the path's own
 * coordinates.
 *
 * @category models
 */
export interface Sample {
  readonly position: Curves.Point
  readonly tangent: Curves.Point
}

/**
 * Total distance along the path, in its own coordinate units. Moves between disconnected
 * contours add no length. Layout and drawing transforms are applied after measurement.
 *
 * @category measurements
 */
export const length = (path: Path): number => MeasuredPath.geometry(path).length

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
 * The path as SVG path data, suitable for the `d` attribute on an SVG path or for `clip: { d }`.
 *
 * @category encoding
 */
export const toSvg = (path: Path): string => MeasuredPath.geometry(path).svg
