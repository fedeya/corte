import * as Predicate from "effect/Predicate"
import type * as Types from "effect/Types"
import * as Schema from "effect/Schema"
import * as Struct from "effect/Struct"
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
  return (
    keys.length === Object.getOwnPropertyNames(a).length &&
    keys.every((key) => Object.prototype.propertyIsEnumerable.call(a, key) && same(a[key], b[key]))
  )
}

// Read each component once. A getter must not supply a different value after validation.
const vector = (value: Vec3 | undefined, before: Vec3 | number): Vec3 | undefined => {
  if (value === undefined || !Array.isArray(value) || value.length !== 3) return undefined
  const x = value[0]
  const y = value[1]
  const z = value[2]
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return undefined
  if (typeof before !== "number" && Object.is(x, before[0]) && Object.is(y, before[1]) && Object.is(z, before[2])) {
    return before
  }
  return Object.freeze([x, y, z])
}

// Only accept the exact shape already checked by Thing. Leave additions, removals and
// malformed placements to the full schema, which reports their paths in the world.
const update = (before: Thing, next: Thing): Thing | undefined => {
  const original: Schema.JsonObject = before
  const incoming: Schema.JsonObject = next
  const keys = Object.getOwnPropertyNames(incoming)
  if (keys.length !== Object.keys(original).length) return undefined
  for (const key of keys) {
    if (!Object.hasOwn(original, key)) return undefined
    if (key !== "position" && key !== "rotation" && key !== "scale" && !same(incoming[key], original[key])) {
      return undefined
    }
  }
  let changed: Types.Mutable<Thing> | undefined
  for (const key of ["position", "rotation"] as const) {
    const previous = before[key]
    if (previous === undefined) continue
    const current = vector(next[key], previous)
    if (current === undefined) return undefined
    if (current !== previous) (changed ??= { ...before })[key] = current
  }
  if (before.scale !== undefined) {
    const scale = next.scale
    const current = typeof scale === "number" ? scale : vector(scale, before.scale)
    if (current === undefined || (typeof current === "number" && !Number.isFinite(current))) return undefined
    if (!Object.is(current, before.scale)) (changed ??= { ...before }).scale = current
  }
  return changed === undefined ? before : Object.freeze(changed)
}

export const instances = (schema: typeof World, toJson: (input: unknown) => Schema.Json) => {
  const encodeWorld = Schema.encodeUnknownSync(schema)
  const settings = Struct.keys(schema.fields).filter((key) => key !== "things")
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
    const things = Object.hasOwn(value, "things") ? value.things : undefined
    const kept = things !== undefined && Array.isArray(things) ? reuse(things) : undefined
    if (kept !== undefined) {
      // World's checks relate the sky, light and background. Validate those settings
      // afresh while retaining the already checked things and their original field order.
      // Struct reads its own fields even if non-enumerable, and never visits unrelated getters.
      const fields = Object.fromEntries(
        settings.filter((key) => Object.hasOwn(value, key)).map((key) => [key, value[key]]),
      )
      const world = { ...encodeWorld({ ...fields, things: [] }), things: kept.things }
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
