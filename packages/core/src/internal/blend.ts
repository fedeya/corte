import { formatHex8, interpolateWithPremultipliedAlpha, parse as parseCss } from "culori"
import * as Cause from "effect/Cause"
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

// What animates, said where something doesn't.
const animates =
  "What animates: a number, a whole number, a Scene.Color, a literal, a boolean, a string, and a struct, a tuple or a record by name of those. Give any other schema its own way with Animation.overrideToInterpolator"

// A schema that doesn't animate, and why: what it is and where in the schema.
interface Refused {
  readonly refused: string
}
type Derived = Blend<unknown> | Refused
const refuse = (refused: string): Refused => ({ refused })
const isRefused = (derived: Derived): derived is Refused => typeof derived !== "function"
const within = (name: PropertyKey | number, derived: Derived): Derived =>
  isRefused(derived)
    ? refuse(`${typeof name === "number" ? `element ${name}` : `"${String(name)}"`}: ${derived.refused}`)
    : derived

// What doesn't animate, by what it is.
const refusals: Partial<Record<SchemaAST.AST["_tag"], string>> = {
  BigInt: "a bigint",
  Symbol: "a symbol",
  UniqueSymbol: "a symbol",
  Declaration: "a declared type, such as a Date, an Option or a Schema.Class",
  TemplateLiteral: "a template literal",
  Null: "null",
  Undefined: "undefined",
  Void: "void",
  Unknown: "unknown",
  Any: "any",
  Never: "never",
  ObjectKeyword: "an object of any shape",
  Suspend: "a schema that refers to itself",
}

// The blend of every value a schema's type takes, with `choice` for what doesn't ease: what it was
// given, numbers and the structs, tuples and records of them eased, literals, booleans and strings as
// `choice` says, and anything else refused with where and why.
const derive = (choice: Blend<unknown>) => {
  const self: (ast: SchemaAST.AST) => Derived = Function.memoize((ast: SchemaAST.AST): Derived => {
    const type = SchemaAST.toType(ast)
    const given = givenTo(type)
    if (given !== undefined) return given
    switch (type._tag) {
      case "Number":
        return isWhole(type) ? whole : number
      case "Literal":
      case "Boolean":
      case "String":
      case "Enum":
        return choice
      case "Union":
        return type.types.every((member) => SchemaAST.toType(member)._tag === "Literal")
          ? choice
          : refuse("a union of other than literals, such as a value that may be null")
      case "Objects": {
        const fields: Array<readonly [PropertyKey, Blend<unknown>]> = []
        for (const property of type.propertySignatures) {
          if (typeof property.name === "symbol") return refuse("a field named by a symbol")
          if (SchemaAST.isOptional(property.type)) return within(property.name, refuse("an optional field"))
          const derived = within(property.name, self(property.type))
          if (isRefused(derived)) return derived
          fields.push([property.name, derived])
        }
        // A record by name, a pose's joints or a model's nodes, goes name by name.
        const [record, ...more] = type.indexSignatures
        if (more.length > 0) return refuse("a record of more than one kind of name")
        if (record !== undefined && SchemaAST.toType(record.parameter)._tag !== "String") {
          return refuse("a record not keyed by strings")
        }
        const named = record === undefined ? choice : self(record.type)
        if (isRefused(named)) return named
        if (fields.every(([, blend]) => blend === choice) && named === choice) return choice
        const blends = new Map(fields)
        return (from, to, share) => {
          if (!Predicate.isObject(from) || !Predicate.isObject(to)) return choice(from, to, share)
          const entries = [...new Set([...Object.keys(from), ...Object.keys(to)])].flatMap((name) => {
            const a = Object.hasOwn(from, name) && Predicate.hasProperty(from, name) ? from[name] : absent
            const b = Object.hasOwn(to, name) && Predicate.hasProperty(to, name) ? to[name] : absent
            if (a !== absent && b !== absent) return [[name, (blends.get(name) ?? named)(a, b, share)] as const]
            // A name in a record one side leaves out is there or not as a choice is: the first's
            // along a track, the second's from halfway in a mix.
            const kept = choice(a, b, share)
            return kept === absent ? [] : [[name, kept] as const]
          })
          return Object.fromEntries(entries)
        }
      }
      case "Arrays": {
        if (type.rest.length > 0) return refuse("an array whose length can change")
        const elements: Array<Blend<unknown>> = []
        for (const [index, element] of type.elements.entries()) {
          if (SchemaAST.isOptional(element)) return within(index, refuse("an optional element"))
          const derived = within(index, self(element))
          if (isRefused(derived)) return derived
          elements.push(derived)
        }
        if (elements.every((blend) => blend === choice)) return choice
        return (from, to, share) =>
          isList(from) && isList(to)
            ? elements.map((blend, index) => blend(from[index], to[index], share))
            : choice(from, to, share)
      }
      default:
        return refuse(refusals[type._tag] ?? `a ${type._tag}`)
    }
  })
  // A schema that doesn't animate is a mistake in the code: it says which part and what does.
  return (ast: SchemaAST.AST, what: string): Blend<unknown> => {
    const derived = self(ast)
    if (isRefused(derived)) {
      throw new Cause.IllegalArgumentError(`${what}: ${derived.refused} doesn't animate. ${animates}`)
    }
    return derived
  }
}

// Along a track: a choice holds until its next key, where the track takes that key's value.
export const of = derive(hold)
// Mixed by a weight: a choice is the second's from halfway.
export const mixOf = derive(half)
