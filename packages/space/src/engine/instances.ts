import * as Predicate from "effect/Predicate"
import type { Group, Placement, Thing, World } from "../world.ts"

// A repeated template can produce a different number of rows per copy. Keep
// those worlds on the template renderer, including copies nested inside groups, and copies
// placed on the GPU, whose rows the GPU writes.
// So are groups that reflect what's round them, or are lit by it: each draw finds where they see
// it from.
interface Branch extends Placement {
  readonly things: Parts
  readonly placements?: never
  readonly copies?: never
  readonly reflections?: "sky"
  readonly ambient?: "sky"
}
type Parts = ReadonlyArray<Thing | Branch>
const single = (parts: ReadonlyArray<Thing | Group>): parts is Parts =>
  parts.every(
    (part) =>
      (part.reflections === undefined || part.reflections === "sky") &&
      part.ambient !== "surroundings" &&
      ("mesh" in part
        ? !part.materials ||
          !Object.values(part.materials).some((paint) => paint.reflections !== undefined || paint.ambient !== undefined)
        : "things" in part && part.placements === undefined && part.copies === undefined && single(part.things)),
  )

interface Move {
  readonly index: number
  readonly placement: Placement
}
type Sample = World<string, string>
export type Capture = (world: Sample) => Sample

// Every frame carries complete JSON. Its changes refer to a single frozen tree,
// so seeking and drawing multiple frames at once never depend on the last draw.
export interface Instances {
  readonly base: Parts
  readonly world: Sample
  readonly moved: ReadonlyArray<Move>
}

const freeze = (value: unknown): void => {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) return
  if (Array.isArray(value)) {
    for (const child of value) freeze(child)
  } else if (Predicate.isObject(value)) {
    for (const key in value) if (Object.hasOwn(value, key)) freeze(value[key])
  }
  Object.freeze(value)
}

// Both sides are fresh schema outputs or frozen subtrees of one. Compare by
// value because a film may edit and reuse its own objects between frames.
const same = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && b.every((value, index) => same(a[index], value))
  }
  if (!Predicate.isObject(a) || !Predicate.isObject(b)) return false
  const keys = Object.keys(b)
  return keys.length === Object.keys(a).length && keys.every((key) => Object.hasOwn(a, key) && same(a[key], b[key]))
}

const transforms = ["position", "anchor", "slide", "hinge", "rotation", "scale"] as const
const isTransform = (key: string) => transforms.some((name) => name === key)

const sameSurface = (before: Thing, next: Thing) => {
  const a: Readonly<Record<string, Thing[keyof Thing]>> = before
  const b: Readonly<Record<string, Thing[keyof Thing]>> = next
  for (const key in a) {
    if (!isTransform(key) && Object.hasOwn(a, key) && (!Object.hasOwn(b, key) || !same(a[key], b[key]))) return false
  }
  for (const key in b) {
    if (!isTransform(key) && Object.hasOwn(b, key) && !Object.hasOwn(a, key)) return false
  }
  return true
}

const reuse = (base: Parts, input: Parts) => {
  const moved: Array<Move> = []
  let index = 0
  const visit = (previous: Parts, current: Parts): Parts | undefined => {
    if (previous.length !== current.length) return undefined
    let updated: Array<Thing | Branch> | undefined
    for (let i = 0; i < current.length; i++) {
      const before = previous[i]
      const next = current[i]
      if (before === undefined || next === undefined) return undefined
      // Number groups before their children, exactly as the native tree does.
      const changed = transforms.some((name) => !same(before[name], next[name]))
      const at = index++
      if ("mesh" in next) {
        if (!("mesh" in before) || !sameSurface(before, next)) return undefined
        if (changed) {
          moved.push({ index: at, placement: next })
          const parts = (updated ??= previous.slice())
          parts[i] = next
        }
      } else {
        if ("mesh" in before || !same(before.target, next.target) || !same(before.up, next.up)) return undefined
        // Keep only the transform in the change list, so it cannot retain
        // a second copy of the entire subtree after sharing its children.
        const { things: children, ...placement } = next
        if (changed) moved.push({ index: at, placement })
        const things = visit(before.things, children)
        if (things === undefined) return undefined
        if (changed || things !== before.things) {
          const parts = (updated ??= previous.slice())
          parts[i] = { ...placement, things }
        }
      }
    }
    return updated ?? previous
  }
  const things = visit(base, input)
  return things === undefined ? undefined : { things, moved }
}

export const instances = () => {
  let base: Parts | undefined
  const frames = new WeakMap<object, Instances>()
  // Only capture a world just decoded by h.space or encoded by the source.
  const capture: Capture = (input) => {
    if (!single(input.things)) return input
    const kept = base === undefined ? undefined : reuse(base, input.things)
    if (base === undefined || kept === undefined) base = input.things
    const world = kept === undefined ? input : { ...input, things: kept.things }
    freeze(world)
    frames.set(world, { world, base, moved: kept?.moved ?? [] })
    return world
  }
  return { capture, frames }
}
