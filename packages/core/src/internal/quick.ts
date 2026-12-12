import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as SchemaAST from "effect/SchemaAST"

// Schema's decoders for what a render decodes every frame: a scene a view built, a text the engine
// laid out. Schema's own carry, for every value, what it takes to say why one doesn't pass; these
// are plain functions made once from the same schema, that give a value that passes as Schema gives
// it, and leave any other to Schema, which then says whether it fails and why. They run the
// schema's own checks and transformations, and what they don't mirror (a template, a declaration,
// a record) is Schema's parser for that part. `quick.test.ts` holds them to Schema's answers.

// A value that doesn't match its schema, and a key that isn't there, as Schema's parsers pass it.
const fail = Symbol("corte/Quick/fail")
const missing = Symbol("corte/Quick/missing")
type Parser = (input: unknown) => unknown

const prototypeKeys = new Set<PropertyKey>([...Reflect.ownKeys(Object.prototype), "__proto__"])

const isRecord = (input: unknown): input is Readonly<Record<string, unknown>> =>
  typeof input === "object" && input !== null && !Array.isArray(input)

const plainLiteral = (ast: SchemaAST.AST): ast is SchemaAST.Literal =>
  ast._tag === "Literal" && ast.checks === undefined && ast.encoding === undefined

/**
 * A schema's decoder for the values that pass: the value Schema's own gives, or none for a value
 * that Schema has to decide, which fails or which this can't follow.
 */
export const decoder = <S extends Schema.ConstraintDecoder<unknown>>(
  schema: S,
  options: SchemaAST.ParseOptions = {},
): ((input: unknown) => Option.Option<S["Type"]>) => {
  const strict = options.onExcessProperty === "error"
  const compiled = new WeakMap<SchemaAST.AST, Parser>()
  // Set by a parser that met what only Schema can follow: the answer is then Schema's.
  let abandoned = false
  const abandon = () => {
    abandoned = true
    return fail
  }

  // Schema's own parser for a part this doesn't mirror: it says the same, slower.
  const delegated = (ast: SchemaAST.AST): Parser => {
    const decode = Schema.decodeUnknownExit(Schema.make<Schema.Codec<unknown, unknown>>(ast), options)
    const transformed = ast.encoding !== undefined
    return (input) => {
      // A missing key through a transformation is Schema's to follow.
      if (input === missing) return transformed ? abandon() : missing
      const exit = decode(input)
      return Exit.isSuccess(exit) ? exit.value : fail
    }
  }

  const compile = (ast: SchemaAST.AST): Parser => {
    const known = compiled.get(ast)
    if (known !== undefined) return known
    const made = mirrored(ast) ?? delegated(ast)
    compiled.set(ast, made)
    return made
  }

  // A transformation's decoding side, over a value or a missing key.
  const turning = ({ transformation }: SchemaAST.Link): Parser | undefined => {
    if (transformation._tag !== "Transformation") return undefined
    const getter = transformation.decode
    switch (getter._tag) {
      case "Passthrough":
        return (value) => value
      case "Transform": {
        const { transform } = getter
        return (value) => {
          if (value === missing) return missing
          const turned: unknown = transform(value)
          return turned
        }
      }
      case "TransformOptional": {
        const { transform } = getter
        return (value) => {
          const turned: Option.Option<unknown> = transform(value === missing ? Option.none() : Option.some(value))
          return Option.getOrElse(turned, () => missing)
        }
      }
      case "TransformEffect": {
        const { transform } = getter
        return (value) => {
          if (value === missing) return missing
          const result = transform(value, options)
          // One that waits or needs a service runs in Schema's decoder.
          if (!Exit.isExit(result)) return abandon()
          if (!Exit.isSuccess(result)) return fail
          const turned: unknown = result.value
          return turned
        }
      }
      case "TransformOptionalEffect": {
        const { transform } = getter
        return (value) => {
          const result = transform(value === missing ? Option.none() : Option.some(value), options)
          if (!Exit.isExit(result)) return abandon()
          if (!Exit.isSuccess(result)) return fail
          const held: unknown = result.value
          return Option.isOption(held) ? Option.getOrElse(held, () => missing) : abandon()
        }
      }
    }
  }

  const passes = (checks: SchemaAST.Checks, value: unknown, ast: SchemaAST.AST): boolean => {
    for (const check of checks) {
      if (check._tag === "FilterGroup") {
        if (!passes(check.checks, value, ast)) return false
      } else if (check.run(value, ast, options) !== undefined) return false
    }
    return true
  }

  // A node's parser as Schema composes it: what it's encoded as, each transformation, then the node
  // itself and its checks. None for a node with a part this doesn't mirror.
  const mirrored = (ast: SchemaAST.AST): Parser | undefined => {
    if ("encodingChecks" in ast && ast.encodingChecks !== undefined) return undefined
    const base = baseOf(ast)
    if (base === undefined) return undefined
    const { checks, encoding } = ast
    const local: Parser =
      checks === undefined
        ? base
        : (input) => {
            const value = base(input)
            return value === fail || value === missing || passes(checks, value, ast) ? value : fail
          }
    if (encoding === undefined) return local
    const steps: Array<{ readonly from: Parser; readonly turn: Parser }> = []
    for (const link of encoding) {
      const turn = turning(link)
      if (turn === undefined) return undefined
      steps.push({ from: compile(link.to), turn })
    }
    const [only] = steps
    if (only !== undefined && steps.length === 1) {
      const { from, turn } = only
      return (input) => {
        const value = from(input)
        if (value === fail) return fail
        const turned = turn(value)
        return turned === fail ? fail : local(turned)
      }
    }
    // The last link is the outermost encoding: each is parsed as its schema says before it's turned.
    return (input) => {
      let value = input
      for (let index = steps.length - 1; index >= 0; index--) {
        const step = steps[index]
        if (step === undefined) return abandon()
        value = step.from(value)
        if (value === fail) return fail
        value = step.turn(value)
        if (value === fail) return fail
      }
      return local(value)
    }
  }

  const baseOf = (ast: SchemaAST.AST): Parser | undefined => {
    switch (ast._tag) {
      case "String":
        return (input) => (typeof input === "string" || input === missing ? input : fail)
      case "Number":
        return (input) => (typeof input === "number" || input === missing ? input : fail)
      case "Boolean":
        return (input) => (typeof input === "boolean" || input === missing ? input : fail)
      case "Undefined":
        return (input) => (input === undefined || input === missing ? input : fail)
      case "Null":
        return (input) => (input === null || input === missing ? input : fail)
      case "Literal": {
        const { literal } = ast
        return (input) => (input === literal || input === missing ? input : fail)
      }
      case "Suspend": {
        let parser: Parser | undefined
        return (input) => (parser ??= compile(ast.thunk()))(input)
      }
      case "Objects":
        return objects(ast)
      case "Arrays":
        return arrays(ast)
      case "Union":
        return union(ast)
      default:
        return undefined
    }
  }

  const objects = (ast: SchemaAST.Objects): Parser | undefined => {
    if (ast.indexSignatures.length > 0) return undefined
    const names: Array<string> = []
    const parsers: Array<Parser> = []
    const optional: Array<boolean> = []
    for (const { name, type } of ast.propertySignatures) {
      // A key of `Object.prototype` is read as an own property only, and a symbol isn't a JSON key.
      if (typeof name !== "string" || prototypeKeys.has(name)) return undefined
      names.push(name)
      parsers.push(compile(type))
      optional.push(SchemaAST.isOptional(type))
    }
    const expected = new Set(names)
    const count = names.length
    return (input) => {
      if (input === missing) return missing
      if (!isRecord(input)) return fail
      if (strict) {
        for (const key in input) if (!expected.has(key) && Object.hasOwn(input, key)) return fail
        if (Object.getOwnPropertySymbols(input).length > 0) return abandon()
      }
      const out: Record<string, unknown> = {}
      for (let index = 0; index < count; index++) {
        const name = names[index]
        const parse = parsers[index]
        if (name === undefined || parse === undefined) return abandon()
        const value = parse(name in input ? input[name] : missing)
        if (value === fail) return fail
        if (value === missing) {
          if (optional[index] === true) continue
          return fail
        }
        out[name] = value
      }
      return out
    }
  }

  const arrays = (ast: SchemaAST.Arrays): Parser | undefined => {
    // Elements after the rest and optional ones are rare, and Schema's to place.
    if (ast.rest.length > 1 || ast.elements.some(SchemaAST.isOptional)) return undefined
    const elements = ast.elements.map(compile)
    const [spread] = ast.rest
    const rest = spread === undefined ? undefined : compile(spread)
    const fixed = elements.length
    return (input) => {
      if (input === missing) return missing
      if (!Array.isArray(input)) return fail
      const items: ReadonlyArray<unknown> = input
      const length = items.length
      if (rest === undefined && length > fixed) return fail
      const out: Array<unknown> = []
      for (let index = 0; index < fixed; index++) {
        const parse = elements[index]
        if (parse === undefined) return abandon()
        const value = parse(index < length ? items[index] : missing)
        if (value === fail || value === missing) return fail
        out[index] = value
      }
      if (rest !== undefined) {
        for (let index = fixed; index < length; index++) {
          const value = rest(items[index])
          if (value === fail) return fail
          // An item a transformation takes away leaves a hole only Schema knows the shape of.
          if (value === missing) return abandon()
          out[index] = value
        }
      }
      return out
    }
  }

  // The first member that passes, in the union's order, as Schema's `anyOf` gives it.
  const union = (ast: SchemaAST.Union): Parser | undefined => {
    if (ast.options?.mode === "oneOf") return undefined
    const { types } = ast
    // Only literals: one lookup.
    if (types.every(plainLiteral)) {
      const literals = new Set<unknown>(types.map(({ literal }) => literal))
      return (input) => (literals.has(input) || input === missing ? input : fail)
    }
    const members = types.map(compile)
    // Structs told apart by a `_tag`: only those with the value's can pass.
    const tags = types.map((type) => {
      if (type._tag !== "Objects" || type.encoding !== undefined) return undefined
      const tag = type.propertySignatures.find(({ name }) => name === "_tag")?.type
      return tag !== undefined && plainLiteral(tag) && !SchemaAST.isOptional(tag) ? tag.literal : undefined
    })
    if (tags.every((tag) => typeof tag === "string")) {
      const byTag = new Map<unknown, Array<Parser>>()
      for (const [index, tag] of tags.entries()) {
        const member = members[index]
        if (member === undefined) continue
        const held = byTag.get(tag)
        if (held === undefined) byTag.set(tag, [member])
        else held.push(member)
      }
      return (input) => {
        if (input === missing) return missing
        if (!isRecord(input)) return fail
        const candidates = byTag.get(input["_tag"])
        if (candidates === undefined) return fail
        for (const member of candidates) {
          const value = member(input)
          if (value !== fail) return value
        }
        return fail
      }
    }
    return (input) => {
      if (input === missing) return missing
      for (const member of members) {
        const value = member(input)
        if (value !== fail) return value
      }
      return fail
    }
  }

  const root = compile(schema.ast)
  return (input) => {
    abandoned = false
    try {
      const value = root(input)
      // The parsers give what the schema's own would: the test beside this holds them to it.
      return abandoned || value === fail || value === missing ? Option.none() : Option.some(value)
    } catch {
      // What a check or a transformation threw is Schema's to report.
      return Option.none()
    }
  }
}

/**
 * `Schema.decodeUnknownEffect`, through the schema's quick decoder: a value that passes costs no
 * more than reading it, and any other is Schema's to decode, so it fails with Schema's error.
 */
export const decodeUnknownEffect = <S extends Schema.ConstraintDecoder<unknown>>(
  schema: S,
  options?: SchemaAST.ParseOptions,
): ((input: unknown) => Effect.Effect<S["Type"], Schema.SchemaError>) => {
  const quick = decoder(schema, options)
  const whole = Schema.decodeUnknownEffect(schema, options)
  return (input) => {
    const decoded = quick(input)
    return Option.isSome(decoded) ? Effect.succeed(decoded.value) : whole(input)
  }
}

/** `Schema.decodeUnknownSync`, through the schema's quick decoder. */
export const decodeUnknownSync = <S extends Schema.ConstraintDecoder<unknown>>(
  schema: S,
  options?: SchemaAST.ParseOptions,
): ((input: unknown) => S["Type"]) => {
  const quick = decoder(schema, options)
  const whole = Schema.decodeUnknownSync(schema, options)
  return (input) => {
    const decoded = quick(input)
    return Option.isSome(decoded) ? decoded.value : whole(input)
  }
}
