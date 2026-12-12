import * as Predicate from "effect/Predicate"
import type * as Types from "effect/Types"
import type * as Schema from "effect/Schema"
import type { Group, Thing, Vec3, World } from "../space.ts"

// Each frame carries its complete JSON. The source recognizes its own frozen snapshots and
// can place only the things that differ from their shared base, in any draw order.
export interface Instances {
  readonly base: ReadonlyArray<Thing>
  readonly world: World<string, string>
  readonly moved: ReadonlyArray<number>
}

const freeze = (value: Schema.Json): void => {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) return
  for (const child of Object.values(value)) freeze(child)
  Object.freeze(value)
}

// Film code may reuse an object and mutate its fields between calls. Compare to the
// snapshot by value each time, without caching equality by the author's object identity.
const same = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && b.every((value, index) => same(a[index], value))
  }
  if (!Predicate.isObject(a) || !Predicate.isObject(b)) return false
  const keys = Object.keys(b)
  return keys.length === Object.keys(a).length && keys.every((key) => Object.hasOwn(a, key) && same(a[key], b[key]))
}

const finite = (v: Vec3) =>
  Array.isArray(v) && v.length === 3 && Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2])

const sameVector = (a: Vec3, b: Vec3) => Object.is(a[0], b[0]) && Object.is(a[1], b[1]) && Object.is(a[2], b[2])
const copy = (v: Vec3): Vec3 => Object.freeze([v[0], v[1], v[2]])

// Only accept the exact shape already checked by Thing. Leave additions, removals and
// malformed placements to the full schema, which reports their paths in the world.
const update = (before: Thing, next: Thing): Thing | undefined => {
  const original: Schema.JsonObject = before
  const incoming: Schema.JsonObject = next
  let count = 0
  for (const key in incoming) {
    if (!Object.hasOwn(original, key) || !Object.hasOwn(incoming, key)) return undefined
    count++
    if (key !== "position" && key !== "rotation" && key !== "scale" && !same(incoming[key], original[key])) {
      return undefined
    }
  }
  if (count !== Object.keys(original).length) return undefined
  const { position, rotation, scale } = next
  let changed: Types.Mutable<Thing> | undefined
  if (before.position !== undefined) {
    if (position === undefined || !finite(position)) return undefined
    if (!sameVector(position, before.position)) (changed ??= { ...before }).position = copy(position)
  }
  if (before.rotation !== undefined) {
    if (rotation === undefined || !finite(rotation)) return undefined
    if (!sameVector(rotation, before.rotation)) (changed ??= { ...before }).rotation = copy(rotation)
  }
  if (before.scale !== undefined) {
    if (scale === undefined) return undefined
    if (typeof scale === "number") {
      if (!Number.isFinite(scale)) return undefined
      if (!Object.is(scale, before.scale)) (changed ??= { ...before }).scale = scale
    } else {
      if (!finite(scale)) return undefined
      if (typeof before.scale === "number" || !sameVector(scale, before.scale)) {
        ;(changed ??= { ...before }).scale = copy(scale)
      }
    }
  }
  return changed === undefined ? before : Object.freeze(changed)
}

export const instances = (
  encodeWorld: (world: World<string, string>) => typeof World.Encoded,
  toJson: (input: unknown) => Schema.Json,
) => {
  let base: ReadonlyArray<Thing> | undefined
  const frames = new WeakMap<object, Instances>()
  const reuse = (input: ReadonlyArray<Thing | Group>) => {
    if (base === undefined || input.length !== base.length) return undefined
    const things: Array<Thing> = []
    const moved: Array<number> = []
    for (let i = 0; i < input.length; i++) {
      const before = base[i]
      const next = input[i]
      if (
        before === undefined ||
        next === undefined ||
        next === null ||
        typeof next !== "object" ||
        !("mesh" in next)
      ) {
        return undefined
      }
      const thing = update(before, next)
      if (thing === undefined) return undefined
      things.push(thing)
      if (thing !== before) moved.push(i)
    }
    return { base, things: moved.length === 0 ? base : Object.freeze(things), moved }
  }
  const encode = (value: World<string, string>): Schema.Json => {
    const kept = Array.isArray(value.things) ? reuse(value.things) : undefined
    if (kept !== undefined) {
      // World's checks relate the sky, light and background. Validate those settings
      // afresh while retaining the already checked things and their original field order.
      const world = { ...encodeWorld({ ...value, things: [] }), things: kept.things }
      freeze(world)
      frames.set(world, { world, base: kept.base, moved: kept.moved })
      return world
    }
    const world = encodeWorld(value)
    if (world.things.every((thing) => "mesh" in thing)) {
      base = world.things
      const snapshot = { ...world, things: base }
      freeze(snapshot)
      frames.set(snapshot, { world: snapshot, base, moved: [] })
      return snapshot
    }
    return toJson(world)
  }
  return { encode, frames }
}
