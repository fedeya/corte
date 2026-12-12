import * as Cause from "effect/Cause"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as Animation from "./animation.ts"
import * as Svg from "./internal/path-data.ts"
import * as Regions from "./internal/path-region.ts"
import * as Path from "./path.ts"
import * as Scene from "./scene.ts"

/**
 * A point in local coordinates. Its zero-based ordinal `id` stays with it when filtering or
 * reordering a distribution. Changing the distribution can assign different ordinals.
 *
 * @category models
 */
export const Point = Schema.Struct({ id: Schema.Natural, ...Scene.Translation.fields })
export type Point = typeof Point.Type

const maxPoints = 1_000_000
const checkCount = (n: number, name: string) => {
  if (!Number.isSafeInteger(n) || n < 0 || n > maxPoints) {
    throw new Cause.IllegalArgumentError(`Points.${name} must be a whole number from 0 to ${maxPoints}`)
  }
}
const checkSpacing = (n: number) => {
  if (!Number.isFinite(n) || n <= 0) throw new Cause.IllegalArgumentError("Points spacing must be positive and finite")
}

/**
 * Cell centers from left to right, a row at a time. The first is half a spacing in on each axis. Counts must be nonnegative integers,
 * spacing positive and finite. More than a million points raises `Cause.IllegalArgumentError`.
 *
 * @category constructors
 */
export const grid = ({
  columns,
  rows,
  spacing,
}: {
  readonly columns: number
  readonly rows: number
  readonly spacing: number
}): ReadonlyArray<Point> => {
  checkCount(columns, "grid columns")
  checkCount(rows, "grid rows")
  checkCount(columns * rows, "grid size")
  checkSpacing(spacing)
  if (!Number.isFinite(Math.max(columns - 0.5, rows - 0.5) * spacing)) {
    throw new Cause.IllegalArgumentError("Points.grid coordinates must be finite")
  }
  return Array.from({ length: columns * rows }, (_, id) => ({
    id,
    x: ((id % columns) + 0.5) * spacing,
    y: (Math.floor(id / columns) + 0.5) * spacing,
  }))
}

/**
 * Place a point with its forward unit tangent every `spacing` local units from the path's start, before its end.
 * Distance continues across contour breaks, skipping the gap. Extending the path keeps
 * earlier points in place. To fit samples to each contour instead use `Path.resample`.
 * Invalid spacing or more than a million points raises `Cause.IllegalArgumentError`.
 *
 * @category constructors
 */
export const along = (
  path: Path.Path,
  { spacing }: { readonly spacing: number },
): ReadonlyArray<Point & Pick<Path.Sample, "tangent">> => {
  checkSpacing(spacing)
  const length = Path.length(path)
  const count = Math.ceil(length / spacing)
  checkCount(count, "along count")
  return Array.from({ length: count }, (_, id) => {
    const { position, tangent } = Path.sample(path, (id * spacing) / length)
    return { id, ...position, tangent }
  })
}

// Translate the region and its probes together before Skia reads single-precision coordinates.
const probe = (region: Path.Region, box: Path.Bounds) => {
  const d = Svg.mapped(Path.toSvg(region), { scaleX: 1, scaleY: 1, moveX: -box.x, moveY: -box.y })
  const binding = Effect.runSync(Regions.binding)
  return (points: Float64Array) => binding.pathMembership(d, points)
}

/**
 * A grid of points in the fill, respecting holes. Centers are half a spacing from the origin on
 * each axis, including at negative coordinates, so different glyphs share one grid. Order is by
 * row, then column. Empty regions give no points. Invalid spacing or more than a million grid
 * sites in the bounding box raises `Cause.IllegalArgumentError`.
 *
 * @category constructors
 */
export const inside = (region: Path.Region, { spacing }: { readonly spacing: number }): ReadonlyArray<Point> => {
  checkSpacing(spacing)
  const path = Path.boundary(region)
  if (Option.isNone(path)) return []
  const box = Path.bounds(path.value)
  const x0 = Math.ceil(box.x / spacing - 0.5)
  const y0 = Math.ceil(box.y / spacing - 0.5)
  const columns = Math.ceil((box.x + box.width) / spacing - 0.5) - x0
  const rows = Math.ceil((box.y + box.height) / spacing - 0.5) - y0
  if (
    !Number.isSafeInteger(x0) ||
    !Number.isSafeInteger(y0) ||
    !Number.isSafeInteger(x0 + columns) ||
    !Number.isSafeInteger(y0 + rows)
  ) {
    throw new Cause.IllegalArgumentError(
      "Points.inside needs distinguishable grid coordinates. Move the region closer to the origin or increase spacing",
    )
  }
  const size = columns * rows
  checkCount(size, "inside grid size")
  if (size === 0) return []
  const sites = new Float64Array(2 * size)
  for (let i = 0; i < size; i++) {
    sites[i * 2] = (x0 + (i % columns) + 0.5) * spacing - box.x
    sites[i * 2 + 1] = (y0 + Math.floor(i / columns) + 0.5) * spacing - box.y
  }
  const mask = probe(region, box)(sites)
  const points: Array<Point> = []
  for (const [i, hit] of mask.entries()) {
    if (hit) {
      points.push({
        id: points.length,
        x: (x0 + (i % columns) + 0.5) * spacing,
        y: (y0 + Math.floor(i / columns) + 0.5) * spacing,
      })
    }
  }
  return points
}

/** A region was empty or too sparse to place every requested point. @category errors */
export class ScatterError extends Schema.TaggedError<ScatterError>()("Points/ScatterError", {
  count: Schema.Int,
  placed: Schema.Int,
}) {
  override get message(): string {
    return `Points.scatter placed ${this.placed} of ${this.count} points. Check the region is filled or split distant islands into separate regions`
  }
}

/**
 * Uniform random positions in a resolved fill, by rejection sampling. Increasing the count
 * preserves earlier points. Returns a failure for an empty or sparse fill if fewer than
 * `count` points land inside after max(4096, 64 × count) tries. An invalid seed or a count
 * outside the integers from zero to one million raises `Cause.IllegalArgumentError`.
 *
 * @category constructors
 */
export const scatter = (
  region: Path.Region,
  { count, seed }: { readonly count: number; readonly seed: number },
): Result.Result<ReadonlyArray<Point>, ScatterError> => {
  checkCount(count, "scatter count")
  if (!Number.isFinite(seed)) throw new Cause.IllegalArgumentError("Points.scatter seed must be finite")
  if (count === 0) return Result.succeed([])
  const path = Path.boundary(region)
  if (Option.isNone(path)) return Result.fail(new ScatterError({ count, placed: 0 }))
  const box = Path.bounds(path.value)
  const test = probe(region, box)
  const limit = Math.max(4096, count * 64)
  const points: Array<Point> = []
  let tried = 0
  while (tried < limit) {
    const n = Math.min(limit - tried, 65_536, Math.max(128, (count - points.length) * 2))
    const sites = new Float64Array(2 * n)
    for (let i = 0; i < n; i++) {
      sites[i * 2] = box.width * Animation.random(seed, tried + i, 0)
      sites[i * 2 + 1] = box.height * Animation.random(seed, tried + i, 1)
    }
    for (const [i, hit] of test(sites).entries()) {
      if (!hit) continue
      points.push({ id: points.length, x: box.x + (sites[i * 2] ?? 0), y: box.y + (sites[i * 2 + 1] ?? 0) })
      if (points.length === count) return Result.succeed(points)
    }
    tried += n
  }
  return Result.fail(new ScatterError({ count, placed: points.length }))
}
