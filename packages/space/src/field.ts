import * as Function from "effect/Function"
import * as Schema from "effect/Schema"
import type { Vec3 } from "@corte/core/Space"
import { maxPoints } from "@corte/core/internal/space-engine"
import type { Grid } from "./data.ts"
import { axes, type Box, empty, lattice, positive, type SampledGrid } from "./sampled-grid.ts"
import { sampleSources } from "./field-sampling.ts"
import * as M from "./engine/math.ts"

const Vector = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite])
const common = { position: Vector, strength: Schema.optionalKey(Schema.Finite) }
const Ball = Schema.TaggedStruct("Ball", { ...common, radius: Schema.Finite })
const Ellipsoid = Schema.TaggedStruct("Ellipsoid", { ...common, radii: Vector, rotation: Schema.optionalKey(Vector) })
const Plane = Schema.TaggedStruct("Plane", { ...common, normal: Vector, radius: Schema.Finite })

type Scalar = Grid<3, 1>
type Local = typeof Ball.Type | typeof Ellipsoid.Type | Scalar
type Source = Local | typeof Plane.Type

// Keep sums as trees. Chaining sum in a pipe needn't copy the earlier sources.
class Sum<A extends Source> {
  declare private readonly brand: void
  readonly sources: ReadonlyArray<A | Sum<A>>
  constructor(items: Iterable<A | Sum<A>>) {
    this.sources = Object.freeze(Array.from(items))
    Object.freeze(this)
  }
}

/**
 * A scalar contribution or sum with finite support. A helper returning these
 * keeps automatic bounds available to `Space.field.toGrid`.
 *
 * @category models
 */
export type FiniteField = Local | Sum<Local>

/**
 * A scalar field in three dimensions. Includes analytic shapes, scalar grids
 * and their sums. A field that can contain a plane needs a sampling box.
 *
 * @category models
 */
export type Field = Source | Sum<Source>

const copy = (v: Vec3): Vec3 => Object.freeze(axes((i) => v[i]))

/** A radial contribution. Radius is the reach of the field, in scene units. */
const ball = (options: Omit<typeof Ball.Type, "_tag">): typeof Ball.Type =>
  Object.freeze({ ...options, _tag: "Ball", position: copy(options.position) })

/** A contribution with one radius per local axis. Rotate in degrees around x, then y, then z. */
const ellipsoid = (options: Omit<typeof Ellipsoid.Type, "_tag">): typeof Ellipsoid.Type =>
  Object.freeze({
    ...options,
    _tag: "Ellipsoid",
    position: copy(options.position),
    radii: copy(options.radii),
    ...(options.rotation && { rotation: copy(options.rotation) }),
  })

/** A layer reaching `radius` to either side of an infinite plane. */
const plane = (options: Omit<typeof Plane.Type, "_tag">): typeof Plane.Type =>
  Object.freeze({ ...options, _tag: "Plane", position: copy(options.position), normal: copy(options.normal) })

// Keep the public result independent of the tree that stores the sum.
// A single plane anywhere in the collection requires an explicit box.
type Combined<A extends Field> = [A] extends [FiniteField] ? FiniteField : Field

/** Sum an iterable in order. The empty sum is zero. */
function sumAll<A extends Field>(items: Iterable<A>): Combined<A>
function sumAll(items: Iterable<Field>): Field {
  return new Sum<Source>(items)
}

// In flow(sum(b), skin), skin can require a finite result before we know
// the left operand. Infer that requirement through Out. Without a consumer,
// Out defaults to never and the two operands alone determine the bounds.
type Operand<Out extends Field> = [Out] extends [never] ? Field : Combined<Out>

/** Add two fields without sampling either one. */
const sum: {
  <B extends Field, Out extends Field = never>(that: B): <A extends Operand<Out>>(self: A) => Out | Combined<A | B>
  <A extends Field, B extends Field>(self: A, that: B): Combined<A | B>
} = Function.dual(2, <A extends Field, B extends Field>(self: A, that: B) => sumAll<A | B>([self, that]))

const isSum = Schema.is(Schema.instanceOf(Sum<Source>))

function* sources(root: Field) {
  const stack: Array<Field> = [root]
  while (stack.length) {
    const next = stack.pop()
    if (!next) continue
    if (isSum(next)) {
      for (let i = next.sources.length - 1; i >= 0; i--) {
        const child = next.sources[i]
        if (child) stack.push(child)
      }
    } else yield next
  }
}

type Crop = Box & { readonly cellSize: number }
type Automatic = { readonly cellSize: number; readonly low?: never; readonly high?: never }
type Options = Automatic | Crop
const zero: Vec3 = [0, 0, 0]
const finite = (x: number) => Number.isFinite(Math.fround(x))
const validRadius = (x: number) => positive(Math.fround(x)) && positive(Math.fround(1 / x))

// A shape is transformed into a unit ball. A plane needs just one coordinate,
// its signed distance in units of radius. Grids use their own sampling transform.
export type Contribution = Box &
  (
    | { readonly kind: "grid"; readonly grid: Scalar }
    | {
        readonly kind: "plane"
        readonly normal: Vec3
        readonly offset: number
        readonly width: number
        readonly strength: number
      }
    | {
        readonly kind: "shape"
        readonly center: Vec3
        readonly rows: readonly [Vec3, Vec3, Vec3]
        readonly strength: number
      }
  )

const contribution = (source: Source, crop: Crop | undefined): Contribution | string => {
  if (!("_tag" in source)) {
    if (source.issue !== undefined) return source.issue
    if (source.dimensions !== 3 || source.size !== 1) return "give a 3D grid with one scalar per sample"
    return { kind: "grid", grid: source, low: axes((i) => source.low[i] ?? 0), high: axes((i) => source.high[i] ?? 0) }
  }
  const strength = source.strength ?? 1
  if (!finite(strength)) return "give strength a finite GPU number"
  if (!source.position.every(finite)) return "give position three finite GPU coordinates"
  if (source._tag === "Plane") {
    if (!crop) return "a plane is infinite. Give toGrid low and high corners"
    const length = Math.hypot(...source.normal)
    if (!source.normal.every(finite) || !(length > 0)) return "give the plane a finite, nonzero normal"
    if (!validRadius(source.radius)) return "give the plane a positive finite radius"
    // A power of two preserves the ratios in the normal. Scale the signed
    // distance only after projection so a thin band keeps its zero set.
    const scale = 2 ** Math.floor(Math.log2(length))
    const normal = axes((i) => source.normal[i] / scale)
    const width = source.radius * (length / scale)
    // Store the implicit equation n·p = offset. A point on an infinite
    // plane may be arbitrarily far along it. Compensated summation keeps
    // the small term when two large contributions cancel (Neumaier).
    let sum = 0
    let correction = 0
    for (const i of [0, 1, 2] as const) {
      const term = source.position[i] * normal[i]
      const next = sum + term
      correction += Math.abs(sum) >= Math.abs(term) ? sum - next + term : term - next + sum
      sum = next
    }
    const offset = sum + correction
    if (!finite(offset)) return "move the plane closer to the origin to fit GPU precision"
    return { kind: "plane", strength, low: crop.low, high: crop.high, normal, offset, width }
  }
  const center = axes((i) => Math.fround(source.position[i]))
  const radii = source._tag === "Ball" ? axes(() => source.radius) : source.radii
  if (!radii.every(validRadius)) return "give each radius a positive finite GPU number"
  const rotation = source._tag === "Ellipsoid" ? (source.rotation ?? zero) : zero
  if (!rotation.every(finite)) return "give rotation three finite angles in degrees"
  const matrix = M.affine({ rotation })
  const row = (j: 0 | 1 | 2) => axes((i) => (matrix[4 * i + j] ?? 0) / radii[j])
  // The length of a row of R * diag(radii) is the maximum displacement
  // along that world axis over the rotated ellipsoid.
  const reach = axes((i) => Math.hypot(...axes((j) => (matrix[4 * i + j] ?? 0) * radii[j])))
  return {
    kind: "shape",
    center,
    strength,
    rows: [row(0), row(1), row(2)],
    low: axes((i) => center[i] - reach[i]),
    high: axes((i) => center[i] + reach[i]),
  }
}

const invalid = (issue: string) => empty(1, "Space.field.toGrid: " + issue)

const sample = (self: Field, options: Options): SampledGrid => {
  const { cellSize } = options
  if (!positive(Math.fround(cellSize))) return invalid("give cellSize a positive finite GPU number")
  if ((options.low === undefined) !== (options.high === undefined)) return invalid("give both low and high corners")
  const crop = options.low === undefined ? undefined : options
  const parts: Array<Contribution> = []
  let low = axes(() => Infinity)
  let high = axes(() => -Infinity)
  let balls = 0,
    ellipsoids = 0,
    planes = 0,
    negative = 0
  for (const source of sources(self)) {
    const part = contribution(source, crop)
    if (typeof part === "string") return invalid(`source[${parts.length}]: ${part}`)
    if (parts.length === maxPoints) return invalid(`give at most ${maxPoints} sources`)
    parts.push(part)
    low = axes((i) => Math.min(low[i], part.low[i]))
    high = axes((i) => Math.max(high[i], part.high[i]))
    if ("_tag" in source) {
      if (source._tag === "Ball") balls++
      else if (source._tag === "Ellipsoid") ellipsoids++
      else planes++
      if ((source.strength ?? 1) < 0) negative++
    }
  }
  if (parts.length === 0 && !crop) return empty(cellSize)
  const box = lattice(cellSize, { low, high }, crop)
  if (typeof box === "string") return invalid(box)
  return sampleSources(parts, box, { balls, ellipsoids, planes, negative })
}

/** Sample at grid corners. Planes require an explicit box or a previous sampled grid. */
const toGrid: {
  (options: Crop): (self: Field) => SampledGrid
  (options: Automatic): (self: FiniteField) => SampledGrid
  (self: Field, options: Crop): SampledGrid
  (self: FiniteField, options: Automatic): SampledGrid
} = Function.dual(2, sample)

/**
 * Compose 3D scalar fields before choosing a sampling resolution.
 *
 * - `ball({ position, radius, strength? })` has equal reach in all directions.
 * - `ellipsoid({ position, radii, rotation?, strength? })` has a radius per axis.
 * - `plane({ position, normal, radius, strength? })` extends forever along its face.
 *
 * Each adds `strength * max(0, 1 - d²)⁴`. Strength defaults to one
 * and can be negative. Distance `d` is measured in radii along the local axes, or
 * perpendicular to a plane on either side. At half the radius a unit ball contributes
 * 0.31640625. Rotation is in degrees around x, then y, then z.
 *
 * `sum(a, b)` and `sumAll(iterable)` also accept scalar 3D grids. Aligned grids
 * read the stored values directly. Other grids interpolate within their box.
 * All grids contribute zero outside. `toGrid(field, { cellSize, low?, high? })`
 * samples the sum once, in input order. Without a box, finite sources get a
 * world-aligned box with one extra sample on each side and an empty sum gives
 * eight zeros. For a plane, give `low` and `high` spanning a whole
 * number of `cellSize` intervals, or reuse a grid from `density` or `toGrid`.
 *
 * ```ts
 * import { Space } from "corte-video"
 * import { flow } from "effect"
 *
 * const F = Space.field
 * const a = F.ball({ position: [-0.4, 0, 0], radius: 1 })
 * const b = F.ellipsoid({ position: [0.4, 0, 0], radii: [1, 0.5, 1], rotation: [0, 0, 30] })
 * const skin = flow(F.toGrid({ cellSize: 0.04 }), Space.isosurface({ level: 0.3, inside: "above" }))
 * const liquid = flow(F.sum(b), skin)
 * export const shape = liquid(a)
 * ```
 *
 * @category constructors
 */
export const field = { ball, ellipsoid, plane, sum, sumAll, toGrid }
