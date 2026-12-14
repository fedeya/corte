import { describe, expect, it } from "@effect/vitest"
import { Effect, Exit, Option, Schema, SchemaAST, SchemaGetter } from "effect"
import { Scene, Space } from "corte-video"
import * as Quick from "../src/internal/quick.ts"

// A quick decoder may only say what Schema says: for any value, when it answers, Schema passes the
// value and gives the same one, key for key in the same order. What it leaves to Schema is slower,
// never wrong, so the other half of the contract is that it answers for what a render decodes.

/** Numbers from 0 to 1, the same ones for the same seed: mulberry32. */
const random = (seed: number) => {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d_2b_79_f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** The same value, with its keys in the same order: what `toEqual` doesn't tell apart. */
const same = (one: unknown, other: unknown): boolean => {
  if (Array.isArray(one)) {
    return Array.isArray(other) && one.length === other.length && one.every((item, index) => same(item, other[index]))
  }
  if (isRecord(one)) {
    if (!isRecord(other)) return false
    const keys = Object.keys(one)
    const others = Object.keys(other)
    return (
      keys.length === others.length && keys.every((key, index) => key === others[index] && same(one[key], other[key]))
    )
  }
  return Object.is(one, other)
}

/** A value made to give a decoder: what JSON holds, and what it has no word for. */
type Sampled = undefined | null | boolean | number | bigint | string | Array<Sampled> | { [key: string]: Sampled }

/** What the two decoders say of each input: how many the quick one answered, and where they differ. */
const compared = <S extends Schema.ConstraintDecoder<unknown>>(
  schema: S,
  options: SchemaAST.ParseOptions,
  inputs: ReadonlyArray<Sampled>,
) => {
  const quick = Quick.decoder(schema, options)
  const whole = Schema.decodeUnknownExit(schema, options)
  const differing: Array<Sampled> = []
  const left: Array<Sampled> = []
  let answered = 0
  let passing = 0
  for (const input of inputs) {
    const fast = quick(input)
    const exit = whole(input)
    if (Exit.isSuccess(exit)) passing++
    if (Option.isNone(fast)) {
      if (Exit.isSuccess(exit)) left.push(input)
      continue
    }
    answered++
    if (!Exit.isSuccess(exit) || !same(fast.value, exit.value)) differing.push(input)
  }
  return { answered, passing, differing, left }
}

// --- Inputs made from a schema -------------------------------------------------------------------

const numbers: ReadonlyArray<Sampled> = [0, 1, 0.5, 2, 16, 48, 100, -20, 0.25, 1080, 3, 1.5, -89, 400, 1.2, -0.3]
const strings: ReadonlyArray<Sampled> = [
  "#ff0000",
  "#000",
  "red",
  "title",
  "a",
  "Hola, mundo",
  "50%",
  "100%",
  "M0 0L10 10Z",
  "main",
  "center",
  "DM Sans",
  "rgba(0,0,0,0.5)",
  "transparent",
  "clip_1",
  "k-1",
  "",
]
const json: ReadonlyArray<Sampled> = [
  1,
  "a",
  true,
  null,
  { speed: 2, tint: "#fff" },
  [1, 2, 3],
  { nested: { deep: [0.5] } },
]
const junk: ReadonlyArray<Sampled> = [
  undefined,
  null,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  "x",
  -1,
  1e9,
  {},
  [],
  true,
  0,
]

/** A value a schema's encoded side takes, picked by `next`: mostly one that passes. */
const sample = (schema: Schema.Top, next: () => number, depthLimit = 4): Sampled => {
  const pick = <A>(from: ReadonlyArray<A>) => from[Math.floor(next() * from.length)]
  const accepted = new WeakMap<SchemaAST.AST, (input: unknown) => boolean>()
  const accepts = (ast: SchemaAST.AST, input: unknown) => {
    let known = accepted.get(ast)
    if (known === undefined) {
      const decode = Schema.decodeUnknownExit(Schema.make<Schema.Codec<unknown, unknown>>(ast))
      known = (value) => Exit.isSuccess(decode(value))
      accepted.set(ast, known)
    }
    return known(input)
  }
  // A leaf is tried from its pool until the schema takes one.
  const leaf = (ast: SchemaAST.AST, pool: ReadonlyArray<Sampled>): Sampled => {
    for (let attempt = 0; attempt < 40; attempt++) {
      const value = pick(pool)
      if (accepts(ast, value)) return value
    }
    return pool.find((value) => accepts(ast, value)) ?? pick(pool)
  }
  const go = (ast: SchemaAST.AST, depth: number): Sampled => {
    const outermost = ast.encoding?.at(-1)
    if (outermost !== undefined) {
      const encoded = outermost.to
      if (encoded._tag === "Number") return leaf(ast, numbers)
      if (encoded._tag === "String" || encoded._tag === "TemplateLiteral") return leaf(ast, strings)
      return go(encoded, depth)
    }
    switch (ast._tag) {
      case "Number":
        return leaf(ast, numbers)
      case "String":
      case "TemplateLiteral":
        return leaf(ast, strings)
      case "Boolean":
        return next() < 0.5
      case "Literal":
        return ast.literal
      case "Undefined":
        return undefined
      case "Null":
        return null
      case "Declaration":
        return leaf(ast, json)
      case "Suspend":
        return go(ast.thunk(), depth + 1)
      case "Union": {
        // Past the depth it may go, the member that holds the least.
        const members = depth > depthLimit ? ast.types.filter((type) => type._tag !== "Objects") : ast.types
        const member = pick(members.length === 0 ? ast.types : members)
        return member === undefined ? undefined : go(member, depth)
      }
      case "Arrays": {
        const items = ast.elements.map((element) => go(element, depth))
        const [rest] = ast.rest
        if (rest !== undefined) {
          const count = depth > depthLimit ? 0 : Math.floor(next() * 4)
          for (let index = 0; index < Math.max(count, ast.checks === undefined ? 0 : 1); index++) {
            items.push(go(rest, depth))
          }
        }
        return items
      }
      case "Objects": {
        const out: { [key: string]: Sampled } = {}
        for (const { name, type } of ast.propertySignatures) {
          if (typeof name !== "string") continue
          // A key the schema fills when it's missing is one that may be left out too.
          const given = type.encoding?.at(-1)?.to ?? type
          // Mutually exclusive fields (as in a camera target) can only be absent.
          if (SchemaAST.isNever(given) && SchemaAST.isOptional(type)) continue
          if ((SchemaAST.isOptional(type) || SchemaAST.isOptional(given)) && next() < 0.6) continue
          out[name] = go(type, depth)
        }
        return out
      }
      default:
        return pick(junk)
    }
  }
  return go(schema.ast, 0)
}

/** `value` with one thing wrong somewhere in it: a key gone, a key too many, or a value of another kind. */
const broken = (value: Sampled, next: () => number): Sampled => {
  const copy = structuredClone(value)
  const holders: Array<{ [key: string]: Sampled } | Array<Sampled>> = []
  const walk = (node: Sampled) => {
    if (Array.isArray(node)) {
      holders.push(node)
      for (const item of node) walk(item)
    } else if (typeof node === "object" && node !== null) {
      holders.push(node)
      for (const item of Object.values(node)) walk(item)
    }
  }
  walk(copy)
  const holder = holders[Math.floor(next() * holders.length)]
  const wrong = junk[Math.floor(next() * junk.length)]
  if (holder === undefined) return wrong
  const kind = next()
  if (Array.isArray(holder)) {
    if (kind < 0.4) holder.push(wrong)
    else if (kind < 0.7 && holder.length > 0) holder[Math.floor(next() * holder.length)] = wrong
    else holder.pop()
    return copy
  }
  const keys = Object.keys(holder)
  const key = keys[Math.floor(next() * keys.length)]
  if (kind < 0.3 || key === undefined) holder["zz"] = wrong
  else if (kind < 0.6) delete holder[key]
  else holder[key] = wrong
  return copy
}

const inputsOf = (schema: Schema.Top, seed: number, count: number) => {
  const next = random(seed)
  const inputs: Array<Sampled> = []
  for (let index = 0; index < count; index++) {
    const whole = sample(schema, next)
    const turn = next()
    inputs.push(turn < 0.4 ? whole : turn < 0.8 ? broken(whole, next) : broken(broken(whole, next), next))
  }
  return inputs
}

// --- Schemas that use each thing a decoder mirrors, and some it leaves to Schema ---------------------

const clamped = (minimum: number, maximum: number) =>
  Schema.Finite.pipe(
    Schema.decodeTo(Schema.Finite.check(Schema.isBetween({ minimum, maximum })), {
      decode: SchemaGetter.transform((value: number) => Math.min(maximum, Math.max(minimum, value))),
      encode: SchemaGetter.passthrough(),
    }),
  )

interface Tree {
  readonly name: string
  readonly children?: ReadonlyArray<Tree> | undefined
}
const Tree: Schema.Codec<Tree> = Schema.Struct({
  name: Schema.NonEmptyString,
  children: Schema.optional(Schema.Array(Schema.suspend(() => Tree))),
})

const Shape = Schema.Union([
  Schema.TaggedStruct("Circle", { radius: clamped(0, 100), fill: Schema.optional(Schema.String) }),
  Schema.TaggedStruct("Box", {
    size: Schema.Tuple([Schema.Finite, Schema.Finite]),
    corners: Schema.optionalKey(Schema.NonEmptyArray(Schema.Int)),
  }),
  Schema.TaggedStruct("Label", {
    text: Schema.String,
    size: Schema.Finite.pipe(Schema.withDecodingDefaultType(Effect.succeed(16))),
    align: Schema.optional(Schema.Literals(["start", "center", "end"])),
  }),
])

const Everything = Schema.Struct({
  shapes: Schema.Array(Shape),
  tree: Tree,
  // Told apart by what they are, not by a tag.
  at: Schema.Union([Schema.Finite, Schema.Struct({ x: Schema.Finite, y: Schema.Finite }), Schema.Literal("center")]),
  flag: Schema.NullOr(Schema.Boolean),
  // Left to Schema, each alone so that the rest isn't: a template, a record, JSON, a tuple with a
  // rest and an element after it, and a struct with a key every object has.
  percent: Schema.optional(Schema.TemplateLiteral([Schema.Literals(["10", "50", "100"]), "%"])),
  params: Schema.optional(Schema.Record(Schema.String, Schema.Finite)),
  data: Schema.optional(Schema.Json),
  path: Schema.optional(Schema.TupleWithRest(Schema.Tuple([Schema.String]), [Schema.Finite, Schema.Boolean])),
  named: Schema.optional(Schema.Struct({ toString: Schema.optional(Schema.String) })),
})

describe("Quick.decoder", () => {
  for (const options of [{ onExcessProperty: "error" }, {}] as const) {
    const mode = options.onExcessProperty === "error" ? "refusing unknown keys" : "dropping unknown keys"

    it(`says what Schema says of a schema that uses every kind of part, ${mode}`, () => {
      const inputs = inputsOf(Everything, 7, 1500)
      const { answered, passing, differing, left } = compared(Everything, options, inputs)
      expect(differing).toEqual([])
      // It answers for every value that passes, and the inputs are a fair share of each.
      expect(left).toEqual([])
      expect(answered).toBe(passing)
      expect(passing).toBeGreaterThan(300)
      expect(passing).toBeLessThan(1200)
    })

    it(`says what Schema says of meshes and their placements, ${mode}`, () => {
      for (const schema of [Space.Thing, Space.Instance]) {
        const inputs = inputsOf(schema, 13, 600)
        const { answered, passing, differing, left } = compared(schema, options, inputs)
        expect(differing).toEqual([])
        expect(left).toEqual([])
        expect(answered).toBe(passing)
        expect(passing).toBeGreaterThan(0)
      }
    })

    it(`says what Schema says of scenes, ${mode}`, () => {
      // A random layer input rarely names a real filter pass. Sample enough scenes
      // to keep exercising at least a hundred successful decodes too.
      const inputs = inputsOf(Scene.Frame, 11, 900)
      const { answered, passing, differing, left } = compared(Scene.Frame, options, inputs)
      expect(differing).toEqual([])
      expect(left).toEqual([])
      expect(answered).toBe(passing)
      expect(passing).toBeGreaterThan(100)
      expect(passing).toBeLessThan(500)
    })
  }

  it("clamps, fills what a schema defaults and keeps the schema's order of keys", () => {
    const decode = Quick.decoder(Shape, { onExcessProperty: "error" })
    expect(decode({ radius: 250, _tag: "Circle" })).toEqual(Option.some({ _tag: "Circle", radius: 100 }))
    const label = decode({ text: "hola", _tag: "Label" })
    expect(label).toEqual(Option.some({ _tag: "Label", text: "hola", size: 16 }))
    expect(Option.map(label, Object.keys)).toEqual(Option.some(["_tag", "text", "size"]))
  })

  it("leaves to Schema a value that fails, one with a symbol for a key, and a check that throws", () => {
    const decode = Quick.decoder(Shape, { onExcessProperty: "error" })
    expect(decode({ _tag: "Circle", radius: Number.NaN })).toEqual(Option.none())
    expect(decode({ _tag: "Circle", radius: 1, colour: "red" })).toEqual(Option.none())
    expect(decode({ _tag: "Circle", radius: 1, [Symbol.for("corte/test")]: 1 })).toEqual(Option.none())
    const Throwing = Schema.Struct({
      value: Schema.Finite.check(
        Schema.makeFilter((value: number) => {
          if (value === 13) throw new Error("unlucky")
          return true
        }),
      ),
    })
    expect(Quick.decoder(Throwing)({ value: 12 })).toEqual(Option.some({ value: 12 }))
    expect(Quick.decoder(Throwing)({ value: 13 })).toEqual(Option.none())
  })

  it("leaves to Schema a transformation that isn't done at once", () => {
    const Later = Schema.Struct({
      value: Schema.Finite.pipe(
        Schema.decodeTo(Schema.Finite, {
          decode: SchemaGetter.transformEffect((value: number) => Effect.map(Effect.yieldNow, () => value * 2)),
          encode: SchemaGetter.passthrough(),
        }),
      ),
    })
    expect(Quick.decoder(Later)({ value: 2 })).toEqual(Option.none())
  })

  it.effect("fails as Schema does, with its error", () =>
    Effect.gen(function* () {
      const options = { onExcessProperty: "error" } as const
      const input = { _tag: "Circle", radius: 1, colour: "red" }
      const quick = yield* Effect.flip(Quick.decodeUnknownEffect(Shape, options)(input))
      const whole = yield* Effect.flip(Schema.decodeUnknownEffect(Shape, options)(input))
      expect(quick.message).toBe(whole.message)
      expect(() => Quick.decodeUnknownSync(Shape, options)(input)).toThrow(whole.message)
      expect(Quick.decodeUnknownSync(Shape, options)({ _tag: "Circle", radius: -4 })).toEqual({
        _tag: "Circle",
        radius: 0,
      })
    }),
  )
})
