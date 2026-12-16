import { formatHex8, interpolateWithPremultipliedAlpha, parse as parseCss } from "culori"
import * as Function from "effect/Function"
import * as Predicate from "effect/Predicate"
import type * as Schema from "effect/Schema"
import * as SchemaAST from "effect/SchemaAST"

// How a value of a schema goes from one key to the next: `share` is how far, eased, so it can run
// past 1 or below 0 on an easing that overshoots.
export type Blend<A> = (from: A, to: A, share: number) => A

// The annotation `Animation.overrideToInterpolator` sets, as `Schema.overrideToEquivalence` sets
// `toEquivalence`: a thunk of the way between keys, read wherever the schema is.
export const key = "corte/toInterpolator"
declare module "effect/Schema" {
  namespace Annotations {
    interface Annotations {
      readonly "corte/toInterpolator"?: (() => Blend<unknown>) | undefined
    }
  }
}

// A way given for one schema's values, used on those values only.
export const given =
  <A>(is: (u: unknown) => u is A, blend: Blend<A>): Blend<unknown> =>
  (from, to, share) =>
    is(from) && is(to) ? blend(from, to, share) : from

// A choice keeps the value it was given until the next key gives another.
export const hold: Blend<unknown> = (from) => from

const number: Blend<unknown> = (from, to, share) =>
  typeof from === "number" && typeof to === "number" ? from + (to - from) * share : from
const whole: Blend<unknown> = (from, to, share) => {
  const value = number(from, to, share)
  return typeof value === "number" ? Math.round(value) : value
}

// A number that only takes whole values, a count, goes through each whole value on the way: it
// eases, then rounds. A drawing's number that should hold is a literal.
const isInt = (check: SchemaAST.Check<unknown>): boolean =>
  check._tag === "Filter"
    ? Predicate.hasProperty(check.annotations?.["representation"], "id") &&
      check.annotations["representation"].id === "effect/schema/isInt"
    : check.checks.some(isInt)
const isWhole = (ast: SchemaAST.AST): boolean => (ast.checks ?? []).some(isInt)

// A color goes through OKLab, its alpha premultiplied, as CSS Color 4 interpolates by default.
export const color: Blend<unknown> = given(Predicate.isString, (from, to, share) => {
  const a = parseCss(from.toLowerCase())
  const b = parseCss(to.toLowerCase())
  if (a === undefined || b === undefined) return from
  const hex = formatHex8(interpolateWithPremultipliedAlpha([a, b], "oklab")(share)).toUpperCase()
  return hex.endsWith("FF") ? hex.slice(0, 7) : hex
})

// The way a schema was given, wherever along it: annotating a schema with checks annotates its last
// check, and a check added after it, such as a narrower range, keeps it. The last one given wins.
const checksOf = (check: SchemaAST.Check<unknown>): ReadonlyArray<SchemaAST.Check<unknown>> =>
  check._tag === "Filter" ? [check] : [check, ...check.checks.flatMap(checksOf)]
const givenTo = (ast: SchemaAST.AST): Blend<unknown> | undefined => {
  const annotations: ReadonlyArray<Schema.Annotations.Annotations | undefined> = [
    ast.annotations,
    ...(ast.checks ?? []).flatMap(checksOf).map((check) => check.annotations),
  ]
  return [...annotations]
    .reverse()
    .find((annotation) => annotation?.[key] !== undefined)
    ?.[key]?.()
}

const isList = (u: unknown): u is ReadonlyArray<unknown> => globalThis.Array.isArray(u)

// A mark for a field or a name one side leaves out.
const absent = Symbol("absent")

// A choice mixed by a weight, as a fade or a crossfade mixes it: the second's from halfway.
const half: Blend<unknown> = (from, to, share) => (share >= 0.5 ? to : from)

// The blend of every value a schema's type takes, with `choice` for what doesn't ease: what it was
// given, numbers and the records and tuples of them eased, and the rest as `choice` says.
const derive = (choice: Blend<unknown>) => {
  const self: (ast: SchemaAST.AST) => Blend<unknown> = Function.memoize((ast: SchemaAST.AST): Blend<unknown> => {
    const type = SchemaAST.toType(ast)
    const given = givenTo(type)
    if (given !== undefined) return given
    switch (type._tag) {
      case "Number":
        return isWhole(type) ? whole : number
      case "Objects": {
        const fields = type.propertySignatures.map((property) => [property.name, self(property.type)] as const)
        // A record by name, a pose's joints or a model's nodes, goes name by name.
        const [record] = type.indexSignatures
        const named = record === undefined ? choice : self(record.type)
        if (fields.every(([, blend]) => blend === choice) && named === choice) return choice
        const blends = new Map<PropertyKey, Blend<unknown>>(fields)
        return (from, to, share) => {
          if (!Predicate.isObject(from) || !Predicate.isObject(to)) return choice(from, to, share)
          const names = new Set<PropertyKey>([
            ...Object.keys(from),
            ...Object.getOwnPropertySymbols(from),
            ...Object.keys(to),
            ...Object.getOwnPropertySymbols(to),
          ])
          const entries = [...names].flatMap((name) => {
            const a = Object.hasOwn(from, name) && Predicate.hasProperty(from, name) ? from[name] : absent
            const b = Object.hasOwn(to, name) && Predicate.hasProperty(to, name) ? to[name] : absent
            if (a !== absent && b !== absent) return [[name, (blends.get(name) ?? named)(a, b, share)] as const]
            // A field or a name one side leaves out is there or not as a choice is: the first's along
            // a track, the second's from halfway in a mix.
            const kept = choice(a, b, share)
            return kept === absent ? [] : [[name, kept] as const]
          })
          return Object.fromEntries(entries)
        }
      }
      case "Arrays": {
        // A tuple goes element by element; an array whose length can change is a choice.
        if (type.rest.length > 0) return choice
        const elements = type.elements.map(self)
        if (elements.every((blend) => blend === choice)) return choice
        // An optional element one side leaves out has nothing to go between: the tuple is a choice.
        return (from, to, share) =>
          isList(from) && isList(to) && from.length === to.length
            ? from.map((value, index) => (elements[index] ?? choice)(value, to[index], share))
            : choice(from, to, share)
      }
      default:
        return choice
    }
  })
  return self
}

// Along a track: a choice holds until its next key, where the track takes that key's value.
export const of = derive(hold)
// Mixed by a weight: a choice is the second's from halfway.
export const mixOf = derive(half)
