import { createHash } from "node:crypto"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as Predicate from "effect/Predicate"
import type { Linked } from "./program.ts"
import * as Data from "./data.ts"
import { InvalidParamsError, SourceError } from "./errors.ts"

const width = (base: string, n: number) => (n === 1 ? base : base + n)
const suffix = (n: number) => (n === 4 ? "" : "." + "rgba".slice(0, n))
const image = (key: string) => `corte_image_${key}`
const dimensions = (key: string) => `corte_dimensions_${key}`

// Uniform types and child names come from the same declarations the compiler sees.
export const assemble = (linked: Linked, params: ReadonlyArray<readonly [string, string]>) => {
  const uniforms = new Map(params)
  const children: Array<string> = []
  const lines: Array<string> = []
  const child = (key: string) => {
    children.push(key)
    lines.push(`uniform shader ${key};`)
  }
  if (linked.filter) {
    child("layer")
    uniforms.set("layerSize", "float2")
  } else uniforms.set("canvasSize", "float2")
  const functions: Array<string> = []
  for (const input of linked.inputs) {
    const key = input.name
    const shader = image(key)
    child(shader)
    const cells = dimensions(key)
    const read = `corte_load_${key}`
    const sample = `corte_sample_${key}`
    const count = `corte_count_${key}`
    if (input.kind === "list") {
      const n = `corte_length_${key}`
      uniforms.set(n, "float")
      const type = width("float", input.size)
      functions.push(`int ${count}() { return int(${n}); }
${type} ${read}(int i) {
  if (i < 0 || i >= ${count}()) return ${type}(0);
  return float4(${shader}.eval(float2(float(i)+0.5,0.5)))${suffix(input.size)};
}`)
      continue
    }
    const d = input.kind === "picture" ? 2 : input.dimensions
    const int = width("int", d)
    const float = width("float", d)
    uniforms.set(cells, float)
    functions.push(`${int} corte_cells_${key}() { return ${int}(${cells}); }`)
    const coords = (p: string) => (d === 1 ? `float2(${p},0.5)` : p)
    if (input.kind === "picture") {
      functions.push(`half4 ${read}(int2 i) { return ${shader}.eval(float2(i)+0.5); }
half4 ${sample}(float2 uv) { return ${shader}.eval(uv*${cells}); }`)
    } else {
      const type = width("float", input.size)
      const low = `corte_low_${key}`
      const high = `corte_high_${key}`
      const corner = `corte_corner_${key}`
      uniforms.set(low, float)
      uniforms.set(high, float)
      uniforms.set(corner, "float")
      const evalAt = (p: string) => `float4(${shader}.eval(${coords(p)}))${suffix(input.size)}`
      functions.push(`${type} ${read}(${int} i) { return ${evalAt(`${float}(i)+0.5`)}; }
${type} ${sample}(${float} p) {
  ${float} uv=(p-${low})/(${high}-${low});
  return ${evalAt(`uv*(${cells}-${corner})+0.5*${corner}`)};
}`)
    }
  }
  for (const [key, type] of uniforms) lines.push(`uniform ${type} ${key};`)
  const pieces = [
    { key: "generated bindings", source: [...lines, ...functions].join("\n") },
    ...linked.definitions,
    { key: "sksl", source: linked.written.sksl ?? "" },
  ]
  const source = pieces.map((p) => p.source).join("\n")
  const report = (message: string) =>
    message
      .replaceAll(/error: (\d+):/g, (match: string, at: string) => {
        let line = Number(at)
        for (const piece of pieces) {
          const n = piece.source.split("\n").length
          if (line <= n) return `${piece.key === "sksl" ? "" : piece.key + " "}error: ${line}:`
          line -= n
        }
        return match
      })
      .replaceAll(/corte_(?:sample|load|count|cells|image)_([A-Za-z]\w*)/g, "$1")
  return { source, report, uniformTypes: Object.fromEntries(uniforms), children }
}

// A scene and its cache key carry only the content address. The live entry
// owns the typed array by symbol, like a call owns its authoring definition.
// Cache verification can rebuild the program from the address alone.
export const floats = Symbol.for("corte/Pixels/floats")
const addresses = new WeakMap<Float32Array, string>()
const address = (values: Float32Array) => {
  const known = addresses.get(values)
  if (known !== undefined) return known
  const key = createHash("sha256").update(values).digest("hex")
  addresses.set(values, key)
  return key
}

const List = Schema.Struct({ kind: Schema.tag("list"), size: Schema.Int, count: Schema.Natural, buffer: Schema.String })
const Grid = Schema.Struct({
  kind: Schema.tag("grid"),
  size: Schema.Int,
  cells: Schema.Array(Schema.Int),
  low: Schema.Array(Schema.Finite),
  high: Schema.Array(Schema.Finite),
  at: Schema.Literals(["centers", "corners"]),
  buffer: Schema.String,
})
const decode = Schema.decodeUnknownEffect(Schema.Union([List, Grid, Schema.Struct({ issue: Schema.String })]))

// Drawings travel as mounted children, independently of the numeric buffers.
const isList = Schema.is(Schema.instanceOf(Data.List<Data.Size, unknown>))
const isGrid = Schema.is(Schema.instanceOf(Data.Grid<1 | 2 | 3, Data.Size, unknown>))
const isFloats = Schema.is(Schema.instanceOf(Float32Array))
const inputsKey = "corte/inputs"
export const encodeData = (linked: Linked, value: unknown): Record<string, Schema.Json> =>
  linked.inputs.length === 0
    ? {}
    : {
        [inputsKey]: Object.fromEntries(
          linked.inputs.map((input): readonly [string, Schema.Json] => {
            const { name } = input
            if (input.kind === "picture") return [name, { kind: "picture" }]
            const item = Predicate.hasProperty(value, name) ? value[name] : undefined
            if (isList(item) || isGrid(item)) {
              if (item.issue !== undefined) return [name, { issue: item.issue }]
              if (isFloats(item.values)) {
                const entry = { size: item.size, buffer: address(item.values), [floats]: item.values }
                if (isList(item)) {
                  return [
                    name,
                    { kind: "list", ...entry, count: item.count, ...(input.kind === "list" ? { max: input.max } : {}) },
                  ]
                }
                return [
                  name,
                  { kind: "grid", ...entry, cells: item.cells, low: item.low, high: item.high, at: item.at },
                ]
              }
            }
            return [name, { issue: `Give "${name}" a Pixels.list or Pixels.grid of numbers` }]
          }),
        ),
      }
export interface Image {
  readonly width: number
  readonly height: number
  readonly size: number
  readonly buffer: string
  readonly [floats]: Float32Array | undefined
}
export const bindData = Effect.fnUntraced(function* (program: string, linked: Linked, params: unknown) {
  const uniforms: Record<string, ReadonlyArray<number>> = {}
  const images: Record<string, Image> = {}
  const data = Predicate.hasProperty(params, inputsKey) ? params[inputsKey] : undefined
  for (const input of linked.data) {
    const key = input.name
    const fail = (issue: string) =>
      new SourceError({ source: program, reason: new InvalidParamsError({ issue: `${key}: ${issue}` }) })
    const entry = Predicate.hasProperty(data, key) ? data[key] : undefined
    const value = yield* decode(entry).pipe(Effect.mapError((e) => fail(e.message)))
    if ("issue" in value) return yield* fail(value.issue)
    const { size, buffer } = value
    const values = Predicate.hasProperty(entry, floats) && isFloats(entry[floats]) ? entry[floats] : undefined
    if (values !== undefined && address(values) !== buffer) {
      return yield* fail("The float buffer does not match its key")
    }
    if (size !== input.size || input.kind !== value.kind) {
      return yield* fail(`Give a ${input.kind} of ${input.size} floats per entry`)
    }
    if (input.kind === "list" && value.kind === "list") {
      if (value.count > input.max) {
        return yield* fail(
          `The list has ${value.count} entries, more than its maximum of ${input.max}. Raise max or give fewer entries`,
        )
      }
      if (values !== undefined && values.length !== value.count * size) {
        return yield* fail("The list length does not match its values")
      }
      uniforms[`corte_length_${key}`] = [value.count]
      images[image(key)] = {
        width: Math.max(1, value.count),
        height: 1,
        size,
        buffer,
        [floats]: value.count === 0 ? new Float32Array(size) : values,
      }
    } else if (input.kind === "grid" && value.kind === "grid") {
      const { cells, low, high, at } = value
      if (cells.length !== input.dimensions || cells.some((n) => n > 8192)) {
        return yield* fail(`Give ${input.dimensions} axes with at most 8192 cells each`)
      }
      const issue = Data.gridShape("Pixels", { cells, low, high, at, size: input.size })
      if (issue !== undefined) return yield* fail(issue)
      if (values !== undefined && values.length !== cells.reduce((total, count) => total * count, size)) {
        return yield* fail("The grid dimensions do not match its values")
      }
      uniforms[dimensions(key)] = cells
      uniforms[`corte_low_${key}`] = low
      uniforms[`corte_high_${key}`] = high
      uniforms[`corte_corner_${key}`] = [at === "corners" ? 1 : 0]
      images[image(key)] = { width: cells[0] ?? 1, height: cells[1] ?? 1, size, buffer, [floats]: values }
    }
  }
  return { uniforms, images }
})

// The inspector reads the same saved inputs, without walking the float buffers.
const summary = Schema.decodeUnknownOption(
  Schema.Record(
    Schema.String,
    Schema.Union([
      Schema.Struct({ kind: Schema.tag("picture") }),
      Schema.Struct({ kind: List.fields.kind, count: List.fields.count, size: List.fields.size, max: Schema.Int }),
      Schema.Struct({
        kind: Grid.fields.kind,
        size: Grid.fields.size,
        cells: Grid.fields.cells,
        low: Grid.fields.low,
        high: Grid.fields.high,
        at: Grid.fields.at,
      }),
    ]),
  ),
)
export const describe = (name: string, params: unknown) => {
  if (!Predicate.hasProperty(params, inputsKey)) return []
  const decoded = summary(params[inputsKey])
  return decoded._tag === "None" ? [] : [{ name, inputs: decoded.value }]
}
