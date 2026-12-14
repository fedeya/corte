import * as Context from "effect/Context"
import * as Fiber from "effect/Fiber"
import * as Schema from "effect/Schema"
import type * as Types from "effect/Types"
import * as Data from "./data.ts"
import type { Size, Edge } from "./data.ts"
import { cooked, linkBlocks, linkedName } from "./template.ts"

export type { Edge, At } from "./data.ts"
/** Numbers over a box, made with `Pixels.grid`. @category models */
export type Grid<D extends 1 | 2 = 1 | 2, N extends Size = Size> = Data.Grid<D, N>
/** Packed entries, made with `Pixels.list`. @category models */
export type List<N extends Size = Size> = Data.List<N>
type Numbers = Float32Array | ReadonlyArray<number>
const noColumns = Schema.is(Schema.Never)

/**
 * A snapshot of `size` floats per entry (one by default). Give it to a list input with
 * the same size. A frame with more entries than the input's `max` fails.
 * @category constructors
 */
export function list(values: Numbers, options?: { readonly size?: 1 }): List<1>
export function list<N extends Size>(values: Numbers, options: { readonly size: N }): List<N>
export function list(values: Numbers, options?: { readonly size?: Size }): List {
  return Data.makeList("Pixels", noColumns, values, options)
}

/**
 * A snapshot of numbers over a line or rectangle, x fastest. `cells` counts cells per
 * axis, `low` and `high` set the box. Each cell holds `size` floats (one by default).
 * `at` places values at cell centers, or at lattice points including both corners.
 * @category constructors
 */
export function grid<const C extends readonly [number] | readonly [number, number]>(
  values: Numbers,
  options: Box<C> & { readonly size?: 1 },
): Grid<C["length"], 1>
export function grid<const C extends readonly [number] | readonly [number, number], N extends Size>(
  values: Numbers,
  options: Box<C> & { readonly size: N },
): Grid<C["length"], N>
export function grid(
  values: Numbers,
  options: {
    readonly cells: ReadonlyArray<number>
    readonly low: ReadonlyArray<number>
    readonly high: ReadonlyArray<number>
    readonly at?: Data.At
    readonly size?: Size
  },
): Data.Grid {
  return Data.makeGrid("Pixels", noColumns, values, options)
}
type Box<C extends readonly [number] | readonly [number, number]> = {
  readonly cells: C
  readonly low: Data.Axes<C["length"]>
  readonly high: Data.Axes<C["length"]>
  readonly at?: Data.At
}

export const Drawing = Context.Reference<boolean>("corte/Pixels/Drawing", { defaultValue: () => false })
const needs: unique symbol = Symbol.for("corte/Pixels/needs")
interface Piece<out R> {
  readonly [needs]: (_: never) => R
}
type Shape =
  | { readonly kind: "picture"; readonly edge: Edge }
  | { readonly kind: "grid"; readonly dimensions: 1 | 2; readonly size: Size; readonly edge: Edge }
  | { readonly kind: "list"; readonly size: Size; readonly max: number }
type Input<K extends string = string, S extends Shape = Shape> = S & { readonly name: K; readonly inView: boolean }
class Read<R> implements Piece<R> {
  declare readonly [needs]: (_: never) => R
  readonly input: Input
  readonly fn: "sample" | "load" | "cells" | "max" | "count"
  constructor(input: Input, fn: Read<R>["fn"]) {
    this.input = input
    this.fn = fn
  }
}
const reads = <K extends string, S extends Shape>(name: K, shape: S) => {
  const input: Input<K, S> = { ...shape, name, inView: Fiber.getCurrent()?.getRef(Drawing) === true }
  return (fn: Read<Input<K, S>>["fn"]) => new Read<Input<K, S>>(input, fn)
}
const sampled = <R>(read: (fn: Read<R>["fn"]) => Read<R>) => ({
  sample: read("sample"),
  load: read("load"),
  cells: read("cells"),
})
function field<K extends string, D extends 1 | 2>(
  name: K,
  shape: { readonly dimensions: D; readonly edge?: Edge; readonly size?: 1 },
): GridInput<K, D, 1>
function field<K extends string, D extends 1 | 2, N extends Size>(
  name: K,
  shape: { readonly dimensions: D; readonly size: N; readonly edge?: Edge },
): GridInput<K, D, N>
function field(name: string, shape: { readonly dimensions: 1 | 2; readonly size?: Size; readonly edge?: Edge }) {
  return sampled(
    reads(name, { kind: "grid", dimensions: shape.dimensions, size: shape.size ?? 1, edge: shape.edge ?? "clamp" }),
  )
}
function entries<K extends string>(name: K, shape: { readonly max: number; readonly size?: 1 }): ListInput<K, 1>
function entries<K extends string, N extends Size>(
  name: K,
  shape: { readonly max: number; readonly size: N },
): ListInput<K, N>
function entries(name: string, shape: { readonly max: number; readonly size?: Size }) {
  const read = reads(name, { kind: "list", size: shape.size ?? 1, max: shape.max })
  return { load: read("load"), count: read("count"), max: read("max") }
}
type Samples<R> = ReturnType<typeof sampled<R>>
/** Reads of a drawing in a SkSL template. @category models */
export type PictureInput<K extends string> = Samples<Input<K, { kind: "picture"; edge: Edge }>>
/** Reads of a field in a SkSL template. @category models */
export type GridInput<K extends string, D extends 1 | 2, N extends Size> = Samples<
  Input<K, { kind: "grid"; dimensions: D; size: N; edge: Edge }>
>
/** Reads of a bounded list in a SkSL template. @category models */
export type ListInput<K extends string, N extends Size> = Readonly<
  Record<"load" | "count" | "max", Read<Input<K, { kind: "list"; size: N; max: number }>>>
>

/**
 * Make each input once outside the view. A picture takes a drawing or `Video.texture`.
 * `${photo.sample}(uv)` samples premultiplied RGBA from the top left, 0–1 across
 * each axis. `${photo.cells}()` gives its int2 size. `${photo.load}(int2(x,y))`
 * reads a pixel by index. Grids use the same operations over their own box, with
 * scalar coordinates for a line. Samples blend linearly. Edges clamp by default.
 *
 * `${beads.max}` is a constant loop bound, `${beads.count}()` the current count,
 * `${beads.load}(i)` entry i or zero outside the list. Each data axis and list
 * holds up to 8192 cells. Values travel as raw float32, with SkSL half precision
 * possible on sampling. No color conversion or multiplication by alpha is applied to data.
 * @category constructors
 */
export const input = {
  picture: <K extends string>(name: K, options?: { readonly edge?: Edge }): PictureInput<K> =>
    sampled(reads(name, { kind: "picture", edge: options?.edge ?? "clamp" })),
  grid: field,
  list: entries,
}

type Part = Piece<unknown> | string | false | null | undefined
type Hole = Part | ReadonlyArray<Part>
type Needs<T> = T extends ReadonlyArray<infer Item> ? Needs<Item> : T extends Piece<infer R> ? R : never
type Holes<V> = {
  readonly [K in keyof V]: V[K] extends number
    ? "give a number as a parameter instead of changing the SkSL program"
    : V[K]
}

/** A SkSL block or fragment, with the inputs it reads. @category models */
export class Code<R = never> implements Piece<R> {
  declare readonly [needs]: (_: never) => R
  readonly strings: ReadonlyArray<string>
  readonly holes: ReadonlyArray<Hole>
  constructor(strings: TemplateStringsArray, holes: ReadonlyArray<Hole>) {
    this.strings = cooked(strings)
    this.holes = holes
  }
}
/** A shared SkSL function and the inputs it reads. @category models */
export class Declaration<R = never> implements Piece<R> {
  declare readonly [needs]: (_: never) => R
  readonly name: string
  readonly issue: string | undefined
  readonly code: Code<R>
  constructor(code: Code<R>) {
    this.code = code
    const signature = signatureOf(code.strings.join(" "))
    this.name = signature?.name ?? ""
    this.issue =
      signature === undefined
        ? "Give Pixels.declare one named SkSL function. Write fragments with Pixels.sksl"
        : undefined
  }
}
// Mask comments without shifting offsets. Rename only the defining token, never
// a local, field or reference to a different function with the same spelling.
const signatureOf = (source: string) => {
  const clean = source.replaceAll(/\/\/[^\n\r]*|\/\*[\s\S]*?\*\//g, (comment) => " ".repeat(comment.length))
  const match = /^\s*(?:(?:inline|noinline)\s+)?\w+\s+([A-Za-z_]\w*)\s*\([^{};]*\)\s*\{/.exec(clean)
  const name = match?.[1]
  if (!match || !name) return undefined
  let depth = 1
  for (let i = match[0].length; i < clean.length; i++) {
    if (clean[i] === "{") depth++
    if (clean[i] === "}" && --depth === 0) {
      if (clean.slice(i + 1).trim() !== "") return undefined
      break
    }
  }
  return { name, at: match[0].slice(0, match[0].indexOf("(")).lastIndexOf(name) }
}

/**
 * SkSL for a source or filter. Interpolate reads, declarations, other fragments,
 * static text, arrays of these, or holes (`false`, `null`, `undefined`). Give
 * changing numbers as parameters. The inputs reached are required by `.with`.
 * @category constructors
 */
export const sksl = <const V extends ReadonlyArray<Hole | number>>(
  strings: TemplateStringsArray,
  ...holes: Holes<V> & ReadonlyArray<Hole>
): Code<Needs<V[number]>> => new Code(strings, holes)

/**
 * Share one SkSL function. Interpolate it where it's called, as `${grain}(p)`.
 * A program gets it once, under a unique name, with every input it reads.
 * @category constructors
 */
export const declare = <const V extends ReadonlyArray<Hole | number>>(
  strings: TemplateStringsArray,
  ...holes: Holes<V> & ReadonlyArray<Hole>
): Declaration<Needs<V[number]>> => new Declaration(new Code(strings, holes))

export type ReadInputs<R> = Extract<R, Input>
type Value<I, Picture> = I extends { kind: "grid"; dimensions: infer D extends 1 | 2; size: infer N extends Size }
  ? Grid<D, N>
  : I extends { kind: "list"; size: infer N extends Size }
    ? List<N>
    : Picture
type Bindings<R, Picture> = { readonly [I in ReadInputs<R> as I["name"]]: Value<I, Picture> }
type Unwritten<I> = I extends Input
  ? string extends I["name"]
    ? I
    : Types.IsUnion<I["name"]> extends true
      ? I
      : never
  : never
type Clash<I, All = I> = I extends Input ? Exclude<Extract<All, { name: I["name"] }>, I> : never
export type Values<P, R, Picture> = [Unwritten<ReadInputs<R>>] extends [never]
  ? [Clash<ReadInputs<R>>] extends [never]
    ? P & Bindings<R, Picture>
    : { "two inputs share a name with different shapes": never }
  : { "give each input a single literal name": never }
export type Pictures<R, V> = Pick<V, Extract<ReadInputs<R>, { kind: "picture" }>["name"] & keyof V>
type Extra<V, W> = V extends unknown ? Exclude<keyof V, keyof W> : never
export type Args<W, V> =
  Record<never, never> extends W ? [values?: V & Record<Extra<V, W>, never>] : [values: V & Record<Extra<V, W>, never>]

const isCode = Schema.is(Schema.instanceOf(Code))
const isDeclaration = Schema.is(Schema.instanceOf(Declaration))
const isRead = Schema.is(Schema.instanceOf(Read))
export const link = (name: string, code: Code<unknown>, filter: boolean) => {
  const linked = linkBlocks(
    name,
    { sksl: code },
    {
      module: "Pixels",
      tag: "sksl",
      isCode,
      isDeclaration,
      isRead,
      describe: (input: Input) => "a " + input.kind,
      write: ({ input, fn }: Read<unknown>, fail) => {
        if (input.inView) {
          return fail(
            `Make Pixels.input.${input.kind}("${input.name}") once at module scope beside the program, outside the view`,
          )
        }
        if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(input.name)) {
          return fail(
            `Give ${JSON.stringify(input.name)} a name starting with a letter, using letters, digits and underscores`,
          )
        }
        if (input.kind === "list" && (!Number.isInteger(input.max) || input.max < 1 || input.max > 8192)) {
          return fail(`${input.name}: give max a whole number from 1 to 8192`)
        }
        if (input.kind === "list" && fn === "max") return String(input.max)
        return `corte_${fn}_${input.name}`
      },
    },
  )
  const pictures = linked.inputs.filter((i) => i.kind === "picture")
  const data = linked.inputs.filter((i) => i.kind !== "picture")
  const edges = Object.fromEntries(linked.inputs.map((i) => [i.name, i.kind === "list" ? "zero" : i.edge]))
  const definitions = linked.order.map(({ source, declaration }, index) => {
    const found = signatureOf(source)
    const key = declaration.name
    if (!found) return { key, source }
    return { key, source: source.slice(0, found.at) + linkedName(index, key) + source.slice(found.at + key.length) }
  })
  return { ...linked, filter, pictures, data, edges, definitions }
}
export type Linked = ReturnType<typeof link>
