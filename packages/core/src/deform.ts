import * as Function from "effect/Function"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as Sources from "./internal/sources.ts"
import type { Vec3 } from "./space.ts"
import {
  definition,
  interpolate,
  curved,
  projection,
  project,
  validProjection,
  type Definition,
} from "./internal/deformation.ts"

/** The extent of one local axis before deformation. @category models */
export const Axis = Schema.Struct({ lo: Schema.Finite, hi: Schema.Finite, length: Schema.Finite })
/** Extent along an axis. @category models */
export type Axis = typeof Axis.Type
/** Rest bounds in the same coordinates as the point a field receives. @category models */
export const Bounds = Schema.Struct({ x: Axis, y: Axis, z: Axis })
/** A mesh's local bounds. @category models */
export type Bounds = typeof Bounds.Type

/** A field with its parameters for one sample of a view. Make one with the field's .with(params). @category models */
export interface Call<Name extends string = string, Params = unknown> {
  readonly [definition]: Definition<Name>
  readonly params: Params
}

/** A named, reusable map. Its schema determines which parameters .with takes. @category models */
export interface Field<Name extends string, Input, Params = Input> {
  readonly name: Name
  readonly [definition]: Definition<Name>
  readonly with: (params: Input) => Call<Name, Params>
}

/**
 * A pure map from a resting point to its new local position. Pass time through the parameters.
 * In Space, declare the field once in the catalog's fields. It runs before joint animation and
 * placement, in the mesh's fitted coordinates. Keep the map smooth and orientation preserving.
 * Lighting samples both sides of each vertex, including just outside the bounds. Only existing
 * vertices move, so give a bend enough subdivisions to show its curve.
 *
 * A drawing samples the centered unit square with y up and z zero, then scales the result
 * to the group's layout box and discards depth.
 *
 * ```ts
 * import { Deform, Space } from "corte-video"
 * import { Schema } from "effect"
 *
 * const Bend = Deform.field("Bend", {
 *   params: Schema.Struct({ amount: Schema.Finite }),
 *   map: ([x, y, z], { amount }, bounds) => [x, y + amount * (x - bounds.x.lo) ** 2, z],
 * })
 * const stage = Space.make("Stage", { fields: [Bend], meshes: { ball: Space.sphere() } })
 * export const bent = stage.mesh("ball").deform(Bend.with({ amount: 0.3 }))
 * ```
 * @category constructors
 */
export const field = <const N extends string, S extends Schema.Codec<unknown, Sources.Param>>(
  name: N,
  options: { readonly params: S; readonly map: (position: Vec3, params: S["Type"], bounds: Bounds) => Vec3 },
): Field<N, S["~type.make.in"], S["Type"]> => {
  const encode = Schema.encodeUnknownResult(options.params)
  const decode = Schema.decodeUnknownResult(options.params)
  const owner: Definition<N> = {
    name,
    encode: (input) => Result.map(encode(input), Sources.toJson),
    bind: (data) => Result.map(decode(data), (params) => (point, bounds) => options.map(point, params, bounds)),
  }
  return {
    name,
    [definition]: owner,
    with: (input) => {
      const params = options.params.make(input, { disableChecks: true })
      return { [definition]: owner, params }
    },
  }
}

/** A grid, projection or sample outside its domain. @category errors */
export class InvalidDeformation extends Schema.TaggedError<InvalidDeformation>("corte/Deform/InvalidDeformation")(
  "InvalidDeformation",
  { issue: Schema.String },
) {
  override get message() {
    return this.issue
  }
}

/** A point on the original sheet, from its top left (0, 0) to its bottom right (1, 1). @category models */
export const UV = Schema.Struct({
  u: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  v: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
})
/** Normalized rest coordinates. @category models */
export type UV = typeof UV.Type

const coordinate = Schema.Finite.check(
  Schema.makeFilter((n) => Number.isFinite(Math.fround(n)) || "Expected a finite GPU coordinate"),
)
/** A vertex destination in sheet units. @category models */
export const Point = Schema.Struct({ across: coordinate, down: coordinate, depth: coordinate })
/** Across in widths, down in heights, depth toward the viewer in heights. @category models */
export type Point = typeof Point.Type

const count = Schema.Int.check(Schema.isGreaterThan(0))
const resolution = Schema.Struct({ columns: count, rows: count }).check(
  Schema.makeFilter(
    ({ columns, rows }) => (columns + 1) * (rows + 1) <= 2 ** 21 || "A sheet can have at most 2,097,152 vertices",
  ),
)

// Spreading a checked object copies its data but cannot prove that the new
// corners or vertex count are still valid. This brand exists only in types.
declare class Checked {
  private readonly checkedByDeform: never
}

/** Cell counts checked before allocating a plane. Use Resolution.makeEffect for dynamic input. @category models */
export class Resolution extends Schema.Opaque<Resolution, Checked>()(resolution) {}

const destinations = Schema.Struct({ ...resolution.fields, points: Schema.Array(Point) }).check(
  Schema.makeFilter(
    (g) =>
      (Schema.is(resolution)(g) && g.points.length === (g.columns + 1) * (g.rows + 1)) ||
      "Supply one destination per grid vertex",
  ),
)

/** A checked sheet in row order, including the bottom and right edges. @category models */
export class Grid extends Schema.Opaque<Grid, Checked>()(destinations) {}

/**
 * Sample a field or a map of UV coordinates once per sheet vertex. A drawing ignores depth. A Space plane needs the same
 * resolution, passed as its `resolution` option. Cells split from top right to bottom left.
 *
 * ```ts
 * import { Deform } from "corte-video"
 * export const wave = Deform.grid({ columns: 32, rows: 4 }, ({ u, v }) => ({
 *   across: u, down: v + 0.1 * Math.sin(u * Math.PI * 2), depth: 0,
 * }))
 * ```
 * @category constructors
 */
export const grid = (
  size: typeof Resolution.Encoded,
  mapping: Call | ((point: UV) => Point),
): Result.Result<Grid, InvalidDeformation> => {
  const checked = Schema.decodeResult(resolution)(size)
  if (Result.isFailure(checked)) return Result.fail(new InvalidDeformation({ issue: checked.failure.message }))
  const { columns, rows } = checked.success
  let map: (point: UV) => Point
  if (typeof mapping === "function") map = mapping
  else {
    const owner = mapping[definition]
    const bound = Result.flatMap(owner.encode(mapping.params), owner.bind)
    if (Result.isFailure(bound)) {
      return Result.fail(new InvalidDeformation({ issue: owner.name + ": " + bound.failure.message }))
    }
    const axis = { lo: -0.5, hi: 0.5, length: 1 }
    const bounds = { x: axis, y: axis, z: { lo: 0, hi: 0, length: 0 } }
    map = ({ u, v }) => {
      const [x, y, z] = bound.success([u - 0.5, 0.5 - v, 0], bounds)
      return { across: x + 0.5, down: 0.5 - y, depth: z }
    }
  }
  const points = Array.from({ length: (columns + 1) * (rows + 1) }, (_, i) =>
    map({ u: (i % (columns + 1)) / columns, v: Math.floor(i / (columns + 1)) / rows }),
  )
  return Result.mapError(
    Schema.decodeResult(Grid)({ columns, rows, points }),
    (error) => new InvalidDeformation({ issue: error.message }),
  )
}

/**
 * Interpolate a sparse grid of independent controls with Catmull–Rom curves along rows and
 * columns. The output cell counts must be multiples of the control cell counts, so each control
 * lands on an actual vertex. The curves can overshoot. An unchanged edge stays fixed.
 * The result is a regular grid for either a drawing or a plane of that resolution.
 *
 * ```ts
 * import { Deform } from "corte-video"
 * import { Result } from "effect"
 *
 * export const banner = (height: number) => Result.gen(function* () {
 *   const handles = yield* Deform.grid({ columns: 4, rows: 2 }, ({ u, v }) => ({
 *     across: u, down: u === 0.5 && v === 0.5 ? height : v, depth: 0,
 *   }))
 *   return yield* Deform.smooth(handles, { columns: 48, rows: 24 })
 * })
 * ```
 * @category constructors
 */
export const smooth: {
  (size: typeof Resolution.Encoded): (controls: Grid) => Result.Result<Grid, InvalidDeformation>
  (controls: Grid, size: typeof Resolution.Encoded): Result.Result<Grid, InvalidDeformation>
} = Function.dual(2, (controls: Grid, size: typeof Resolution.Encoded): Result.Result<Grid, InvalidDeformation> => {
  if (size.columns % controls.columns !== 0 || size.rows % controls.rows !== 0) {
    return Result.fail(
      new InvalidDeformation({
        issue: `Use multiples of ${controls.columns} columns and ${controls.rows} rows to retain every control`,
      }),
    )
  }
  return grid(size, (at) => curved(controls, at))
})

const corner = Schema.Struct({ across: coordinate, down: coordinate })
const corners = Schema.Struct({ topLeft: corner, topRight: corner, bottomLeft: corner, bottomRight: corner }).check(
  Schema.makeFilter(
    (value) => validProjection(value) || "Give four distinct corners of a convex quadrilateral in drawing order",
  ),
)

/** A flat drawing attached to four corners in perspective. @category models */
export class Perspective extends Schema.Opaque<Perspective, Checked>()(corners) {}

/**
 * Corner pin a flat drawing to a convex quadrilateral. Each destination is measured in widths across
 * and heights down from the group's top left. Straight lines stay straight across the whole box.
 * Use a grid for folds and Space's camera for a plane in a 3D world.
 *
 * ```ts
 * import { Deform, Video } from "corte-video"
 * const poster = Deform.Perspective.make({
 *   topLeft: { across: 0.25, down: 0 }, topRight: { across: 0.75, down: 0 },
 *   bottomLeft: { across: 0, down: 1 }, bottomRight: { across: 1, down: 1 },
 * })
 * export const Sign = Video.view({
 *   name: "Sign",
 *   view: h => h.group.deform(poster).children(h.label.children("Departures")),
 * })
 * ```
 * @category constructors
 */
export const perspective = (value: typeof Perspective.Encoded): Result.Result<Perspective, InvalidDeformation> =>
  Result.mapError(Schema.decodeResult(Perspective)(value), (error) => new InvalidDeformation({ issue: error.message }))

/** Follow a point through the rendered triangles or the flat drawing's projection (depth zero). Both inputs must be in [0,1]. @category accessors */
export const sample: {
  (at: UV): (sheet: Grid | Perspective) => Result.Result<Point, InvalidDeformation>
  (sheet: Grid | Perspective, at: UV): Result.Result<Point, InvalidDeformation>
} = Function.dual(2, (sheet: Grid | Perspective, at: UV): Result.Result<Point, InvalidDeformation> =>
  Schema.is(UV)(at)
    ? Result.succeed("points" in sheet ? interpolate(sheet, at) : project(projection(sheet), at))
    : Result.fail(new InvalidDeformation({ issue: "Give u and v between 0 and 1" })),
)
