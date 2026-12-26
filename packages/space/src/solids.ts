import type { Mesh } from "@corte/core/Space"
import * as Effect from "effect/Effect"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import { evaluate, kernel, type Operation, type Problem, type Tree } from "./internal/solids.ts"
import { combine, type Part } from "./meshes.ts"

/**
 * A solid boolean can't be made. `part` is the part to blame, counted from 0 in the order the parts
 * were given, so for `Space.subtract` 0 is the base and 1 its first cutter, and `at` a point of it in
 * the result's coordinates, when there is one.
 * `message` says what to change.
 *
 * - `"open"`: the operand has an open edge, as a surface with no wall does. Give it
 *   `.wall({ thickness })` or close it.
 * - `"edge"`: more than two of its triangles share an edge, or it touches itself at a point.
 * - `"facing"`: two of its triangles across an edge face opposite ways.
 * - `"moves"`: it moves through a skeleton, morph targets or clips, which a boolean can't follow.
 * - `"mesh"`: its arrays don't make a mesh, such as a position that isn't a finite number.
 * - `"size"`: the result has more triangles than the kernel can index.
 *
 * @category errors
 */
export class SolidError extends Schema.TaggedError<SolidError>()("SolidError", {
  reason: Schema.Literals(["open", "edge", "facing", "moves", "mesh", "size"]),
  message: Schema.String,
  part: Schema.optionalKey(Schema.Int),
  at: Schema.optionalKey(Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite])),
}) {}

/** Why a mesh can't be an operand before any boolean runs, or undefined when it can. */
export const movesIssue = ({ scene }: Mesh): string | undefined =>
  scene !== undefined &&
  (scene.skin !== undefined ||
    scene.parts.some((part) => part.morph !== undefined) ||
    Object.keys(scene.clips).length > 0)
    ? "it moves by a skeleton, morph targets or clips, and a boolean is made once, from still triangles. Pose it in its file and export it still, or use a mesh made in code"
    : undefined

/** A kernel problem as an error naming the operand, `what` saying how the caller calls it. */
export const solidError = (found: Problem, what: (part: number) => string) =>
  new SolidError({
    reason: found.reason,
    message: found.leaf === undefined ? found.message : `${what(found.leaf)}: ${found.message}`,
    ...(found.leaf === undefined ? {} : { part: found.leaf }),
    ...(found.at === undefined ? {} : { at: found.at }),
  })

/** Each leaf's part of a boolean, from leaves already placed in the result's coordinates. */
export const solidPieces = (tree: Tree, leaves: ReadonlyArray<Mesh>): Effect.Effect<ReadonlyArray<Mesh>, Problem> =>
  Effect.flatMap(kernel, (top) =>
    Effect.fromResult(Result.map(evaluate(top, tree, leaves), (cuts) => cuts.map(({ mesh }) => mesh))),
  )

const solid = Effect.fnUntraced(function* (operation: Operation, parts: ReadonlyArray<Part>) {
  const leaves: Array<Mesh> = []
  for (const [index, part] of parts.entries()) {
    const moving = movesIssue(part.mesh)
    if (moving !== undefined) {
      return yield* new SolidError({
        reason: "moves",
        part: index,
        message: `Space.${operation}: part ${index}: ${moving}`,
      })
    }
    // Placed, colored and named as Space.combine places them, so a part's surfaces come along.
    const placed = Result.try(() => combine([part]))
    if (Result.isFailure(placed)) {
      return yield* new SolidError({
        reason: "mesh",
        part: index,
        message: `Space.${operation}: ${String(placed.failure)}`,
      })
    }
    leaves.push(placed.success)
  }
  const tree: Tree = { operation, operands: leaves.map((_, index) => index) }
  const made = yield* solidPieces(tree, leaves).pipe(
    Effect.mapError((found) => solidError(found, (index) => `Space.${operation}: part ${index}`)),
  )
  return combine(made.map((mesh) => ({ mesh })))
})

/**
 * The solid all the parts fill: a handle welded to a mug, a boss on a housing, a lettered plate.
 * Each part is placed, turned, sized, colored and named as `Space.combine` does; where they overlap,
 * the faces inside are gone and the seams are cut where the surfaces cross, so the result is one
 * closed solid. Every face keeps the part it came from: its surfaces, texture coordinates, colors and
 * alphas, interpolated along a seam, and its normals, so a curve stays smooth up to the cut and the
 * cut stays sharp. A part's `name` names its faces for a thing's `materials`.
 *
 * Every part must be a closed solid, as a box, a sphere, a lathe that closes on its axis or a
 * surface with a wall are: an open one fails with a `SolidError` saying where it's open. Faces of two
 * parts that lie in one plane, and parts that only touch, are settled the same way every time.
 * It returns an `Effect`, where `Space.thicken` returns a `Result`, because the WebAssembly that
 * runs it loads the first time a boolean is made, in a few milliseconds. Unlike `Space.combine`,
 * which keeps every face of every part, overlaps included, the result is one solid with no face
 * inside another.
 *
 * ```ts
 * import { Effect } from "effect"
 * import { Space } from "corte-video"
 *
 * // A cross of two bars, made one solid, and its triangles counted.
 * export const cross = Space.union([
 *   { mesh: Space.box({ width: 1, height: 0.2, depth: 0.2 }) },
 *   { mesh: Space.box({ width: 0.2, height: 1, depth: 0.2 }) },
 * ]).pipe(Effect.map((mesh) => mesh.triangles.length / 3))
 * ```
 *
 * @also boolean, csg, boolean union, csg union
 * @category meshes
 */
export const union: (parts: readonly [Part, ...Array<Part>]) => Effect.Effect<Mesh, SolidError> = Effect.fn(
  "Space.union",
)(function* (parts) {
  return yield* solid("union", parts)
})

/**
 * The `base` with every one of the `cutters` taken out of it: a slot in a housing, a bore through
 * a block, a window in a wall, a bite out of an apple. The cut's faces are the cutters' surfaces,
 * turned to face out of what's left, so a cutter's `material`, `color` or `name` paints the inside
 * of the hole it makes: a raw edge in a painted part. Where a cutter misses the base it changes
 * nothing, and a cutter that takes all of it leaves a mesh of no triangles.
 *
 * As in `Space.union`, every part must be a closed solid and keeps its surfaces, texture
 * coordinates, colors and normals, and the result is closed.
 *
 * ```ts
 * import { Effect } from "effect"
 * import { Space } from "corte-video"
 *
 * // A block with a round bore through it, its inside named to paint apart.
 * export const block = Space.subtract({ mesh: Space.box({ width: 1, height: 1, depth: 1 }) }, [
 *   { mesh: Space.cylinder({ radius: 0.25, height: 2 }), name: "Bore" },
 * ])
 * ```
 *
 * @also boolean, csg, boolean difference, drill hole, csg difference
 * @category meshes
 */
export const subtract: (base: Part, cutters: ReadonlyArray<Part>) => Effect.Effect<Mesh, SolidError> = Effect.fn(
  "Space.subtract",
)(function* (base, cutters) {
  return yield* solid("subtract", [base, ...cutters])
})

/**
 * The solid every one of the parts fills at once: a lens from two spheres, a rounded block from a
 * box and a sphere, the half of a model on one side of a plane, given a box there, to show its
 * section. Faces come from the part whose surface they lie on, so a box's paint shows where it cut.
 * Parts that don't overlap leave a mesh of no triangles.
 *
 * As in `Space.union`, every part must be a closed solid and keeps its surfaces, texture
 * coordinates, colors and normals, and the result is closed.
 *
 * ```ts
 * import { Effect } from "effect"
 * import { Space } from "corte-video"
 *
 * // A lens: where two balls overlap.
 * export const lens = Space.intersect([
 *   { mesh: Space.sphere({ radius: 1 }), position: [0, 0, -0.8] },
 *   { mesh: Space.sphere({ radius: 1 }), position: [0, 0, 0.8] },
 * ])
 * ```
 *
 * @also boolean, csg, csg intersect, boolean intersection
 * @category meshes
 */
export const intersect: (parts: readonly [Part, ...Array<Part>]) => Effect.Effect<Mesh, SolidError> = Effect.fn(
  "Space.intersect",
)(function* (parts) {
  return yield* solid("intersect", parts)
})
