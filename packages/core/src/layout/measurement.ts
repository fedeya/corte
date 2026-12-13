import type * as Scene from "../scene.ts"
import type { Diagnostics } from "./diagnostics.ts"
import { fills, isShape, type Axis, type BoxNode, type Lay } from "./sizing.ts"

/** Share measurements across groups for this frame, including each child's content-only sizes. */
export const measurements = (lay: Lay, measure: Diagnostics["measure"]) => {
  // A child measured by its content along the axes it would fill, as CSS's stretch measures it.
  // Axes marked here are being measured by content on behalf of a parent that doesn't know its size
  // yet, so growing grandchildren inside don't collapse to zero while measured.
  const contentOnly = new WeakMap<BoxNode, Map<string, BoxNode>>()
  const strippedAxes = new WeakMap<BoxNode, ReadonlySet<Axis>>()
  const byContent = (child: BoxNode, axes: ReadonlyArray<Axis>, mark: ReadonlyArray<Axis> = []): BoxNode => {
    const along = axes.filter((axis) => fills(child, axis))
    const marked = new Set([...along, ...mark])
    if (marked.size === 0) return child
    const key = `${along.join(",")}|${[...marked].sort().join(",")}`
    let held = contentOnly.get(child)
    if (held === undefined) contentOnly.set(child, (held = new Map<string, BoxNode>()))
    const cached = held.get(key)
    if (cached !== undefined) return cached
    // A shape by content is nothing; anything else is as big as what it holds.
    const unsized = isShape(child) ? 0 : undefined
    const made: Scene.Node = {
      ...child,
      ...(along.includes("width") ? { width: unsized } : {}),
      ...(along.includes("height") ? { height: unsized } : {}),
    }
    strippedAxes.set(made, marked)
    held.set(key, made)
    return made
  }
  const measuredByContent = (child: BoxNode, axis: Axis) => strippedAxes.get(child)?.has(axis) === true
  return { lay, measure, byContent, measuredByContent }
}
export type Measurements = ReturnType<typeof measurements>
export type MeasureChildren = Pick<Measurements, "lay" | "measure" | "byContent">
