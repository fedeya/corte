import * as Schema from "effect/Schema"
import type * as Types from "effect/Types"
import type { Uniform } from "@corte/core/Pixels"
import { components, type Definition, maxPoints } from "@corte/core/internal/space-engine"
import { type Bounds, Computed, isComputed, type Run, type Size, snapshot } from "./computed.ts"
import { type Empty, type Fixed, type Params, paramsIssue } from "./shader.ts"

/** `N` numbers, one a component. */
export type Tuple<N extends Size> = N extends 1
  ? readonly [number]
  : N extends 2
    ? readonly [number, number]
    : N extends 3
      ? readonly [number, number, number]
      : readonly [number, number, number, number]
/** Per-element attributes a program declares, each with its size. */
export type Layout = Readonly<Record<string, { readonly size: Size }>>
/** Each output's size, inferred from what it declares: a mapped type over the sizes themselves. */
export type Sizes = Readonly<Record<string, Size>>
/** The lowest and highest value of each component an output of `N` floats can take. */
export type Box<N extends Size> = { readonly low: Tuple<N>; readonly high: Tuple<N> }
type Declared<P, Z extends Sizes> = {
  // A function of no parameters isn't typed by its context, so its corners are checked when it's called.
  readonly [K in keyof Z]: { readonly size: Z[K]; readonly bounds?: Box<Z[K]> | ((params: P) => Bounds) }
}
/** An open record can't say which outputs a run writes. */
export type Known<Z> = string extends keyof Z ? never : unknown
// A run's count follows from its attributes when it has any: give it only to say so twice.
type Inputs<A extends Layout> = keyof A extends never
  ? { readonly count: number }
  : { readonly count?: number } & {
      readonly [K in keyof A]: Float32Array | ReadonlyArray<number> | Computed<A[K]["size"]>
    }
// What `.with` was given, read by name: the count and each attribute's column.
type Given = Readonly<Record<string, number | Float32Array | ReadonlyArray<number> | Computed | undefined>>
type Written<Z extends Sizes> = { readonly [K in keyof Z]: Computed<Z[K]> }

export const identifier = /^[A-Za-z][A-Za-z0-9_]*$/

/** Whether `value` holds a column of the declared size for every output declared, and nothing else. */
const writes = <P, Z extends Sizes>(
  declared: Declared<P, Z>,
  value: Readonly<Record<string, Computed>>,
): value is Written<Z> => {
  const specs: Readonly<Record<string, { readonly size: Size }>> = declared
  const keys = Object.keys(specs)
  return keys.length === Object.keys(value).length && keys.every((key) => value[key]?.size === specs[key]?.size)
}
export const packed = Schema.is(Schema.Union([Schema.instanceOf(Float32Array), Schema.Array(Schema.Finite)]))

/** The count a run is given, or the one its first attribute holds. */
const countOf = (
  attributes: ReadonlyArray<{ readonly name: string; readonly size: number }>,
  inputs: Given,
): number => {
  if (typeof inputs["count"] === "number") return inputs["count"]
  const [first] = attributes
  if (first === undefined) return Number.NaN
  const given = inputs[first.name]
  if (isComputed(given)) return given.count
  return packed(given) ? given.length / first.size : Number.NaN
}

export const boundsIssue = (output: string, size: number, bounds: Bounds, declared = "outputs") => {
  const { low, high } = bounds
  if (low.length !== size || high.length !== size) {
    return `${declared}.${output}.bounds gives low and high ${size} numbers each, one a component`
  }
  for (let k = 0; k < size; k++) {
    const [a = Number.NaN, b = Number.NaN] = [low[k], high[k]]
    if (!Number.isFinite(Math.fround(a)) || !Number.isFinite(Math.fround(b)) || a > b) {
      return `${declared}.${output}.bounds: component ${k} goes from ${a} to ${b}; give finite numbers, low no higher than high`
    }
  }
  return undefined
}

/**
 * A program the GPU runs once for each of `count` elements, at each shutter sample, before
 * anything is drawn. Each element reads its `input.index` (from 0) and `input.count`, the
 * program's `params` and its own row of each attribute, and writes `output.NAME` for each
 * declared output, starting at zero. Nothing carries from one sample to the next: give time
 * and a seed as parameters, and the same values make the same elements on any frame, in any
 * order. `random(index, seed)` gives a number from 0 up to 1 for two `u32`s: give a whole seed.
 *
 * `.with(params, { count, ...attributes })` returns one `Space.Computed` per output. Give them
 * to `h.points.geometry`, to a `Space.shader` instance attribute, or to another program's
 * attributes. With attributes, `count` follows from them and can be left out.
 * Computed columns stay on the GPU. The renderer waits for the GPU to return validation
 * counts each frame. Attributes can be arrays or another run's outputs with the same count.
 * Space uploads array values when they change. Declare `bounds` for an output that
 * places or sizes things, a cloud's positions or diameters, or copies' places and scales: Space
 * culls, sorts and fits shadows by them, and refuses such an output without them. The
 * GPU counts every element whose output isn't finite or falls outside its bounds, and the frame
 * fails, saying which output and how many. `corte frame --json` lists each run under `computes`,
 * a run before the runs that read it, with its count, values, columns and outputs.
 *
 * ```ts
 * import { Space } from "corte-video"
 * import { Schema } from "effect"
 *
 * const Swirl = Space.compute("Swirl", {
 *   params: Schema.Struct({ time: Schema.Finite, seed: Schema.Finite }),
 *   outputs: {
 *     position: { size: 3, bounds: { low: [-2, -0.5, -2], high: [2, 0.5, 2] } },
 *     color: { size: 3 },
 *   },
 *   wgsl: `
 *     let r = 2.0 * sqrt(random(input.index, u32(params.seed)));
 *     let turn = random(input.index, u32(params.seed) + 1u) * 6.2832 + params.time / max(r, 0.2);
 *     output.position = vec3f(r * cos(turn), 0.5 * random(input.index, 7u) - 0.25, r * sin(turn));
 *     output.color = mix(vec3f(1.0, 0.6, 0.2), vec3f(0.3, 0.5, 1.0), r / 2.0);`,
 * })
 *
 * const swirl = Swirl.with({ time: 1.5, seed: 4 }, { count: 50_000 })
 * export const cloud = Space.tags.points.geometry({
 *   positions: swirl.position,
 *   colors: swirl.color,
 *   diameter: 0.02,
 * })
 * ```
 * @category constructors
 */
export const compute = <S extends Params, const Z extends Sizes, const A extends Layout = Empty>(
  name: string,
  options: {
    readonly params: S & { readonly Type: { readonly [K in keyof S["fields"]]-?: Uniform } }
    readonly attributes?: A & Fixed<A> & { readonly count?: never }
    readonly outputs: Declared<NoInfer<S["Type"]>, Z> & Known<Z>
    readonly wgsl: string
  },
) => {
  const params = Object.entries(options.params.fields).map(([key, field]): readonly [string, number] => [
    key,
    components(field.ast) ?? 0,
  ])
  const attributes = Object.entries(options.attributes ?? {}).map(([key, { size }]) => ({
    name: key,
    step: "instance" as const,
    size,
  }))
  const declared: Declared<S["Type"], Z> = options.outputs
  const specs: Readonly<Record<string, Declared<S["Type"], Z>[keyof Z]>> = declared
  const outputs = Object.entries(specs).map(([key, { size }]) => ({ name: key, size }))
  const program: Definition = {
    name,
    params,
    roles: {},
    inputs: [],
    ...(attributes.length ? { attributes } : {}),
    compute: { wgsl: options.wgsl, outputs },
  }
  const encode = Schema.encodeUnknownResult(options.params)
  const sizes = [...attributes, ...outputs].map(({ size }) => size)
  const invalid = [...params.map(([key]) => key), ...attributes, ...outputs]
    .map((field) => (typeof field === "string" ? field : field.name))
    .find((key) => !identifier.test(key))
  const shape = !name.trim()
    ? "Give the compute program a name"
    : invalid !== undefined
      ? `Give "${invalid}" a WGSL identifier starting with a letter`
      : outputs.length === 0
        ? "Declare one or more outputs, each with its size"
        : attributes.length > 4 || outputs.length > 4 || attributes.length + outputs.length > 6
          ? "Use up to four attributes and four outputs, six together"
          : attributes.some(({ name: key }) => key === "count")
            ? `"count" is how many elements a run has: give the attribute another name`
            : sizes.some((size) => ![1, 2, 3, 4].includes(size))
              ? "Give each attribute and output a size from 1 to 4"
              : undefined
  return {
    name,
    with<const P extends S["~type.make.in"], const B extends Inputs<A>>(
      values: P & Types.NoExcessProperties<S["~type.make.in"], P>,
      inputs: B & Readonly<Record<Exclude<keyof B, keyof A | "count">, never>>,
    ): Written<Z> {
      const made = options.params.make(values, { disableChecks: true })
      const bound: Given = inputs
      const count = countOf(attributes, bound)
      const read: Record<string, Float32Array | Computed> = {}
      const bounds: Record<string, Bounds> = {}
      const check = () => {
        if (shape !== undefined) return shape
        const wrong = paramsIssue(params, made, encode)
        if (wrong !== undefined) return wrong
        if (!Number.isInteger(count) || count < 0 || count > maxPoints) {
          return bound["count"] === undefined && attributes.length > 0
            ? `attributes.${attributes[0]?.name} doesn't say how many elements there are: give it ${attributes[0]?.size} numbers an element, or give count`
            : `count is ${count}: give a whole number of elements from 0 to ${maxPoints}`
        }
        for (const { name: key, size } of attributes) {
          const given = bound[key]
          if (isComputed(given)) {
            if (given.issue !== undefined) return given.issue
            if (given.size !== size) {
              return `attributes.${key} takes ${size} floats an element, and ${given.label} gives ${given.size}`
            }
            if (given.count !== count) {
              return `attributes.${key} comes from ${given.label}, which has ${given.count} elements, and this run has ${count}: give both the same count`
            }
            read[key] = given
            continue
          }
          if (!packed(given)) return `Give attributes.${key} an array of numbers or a Space.compute output`
          if (given.length !== count * size) {
            return `attributes.${key} holds ${given.length} numbers for ${count} elements: give ${size} an element`
          }
          const copy = snapshot(given)
          const at = copy.findIndex((value) => !Number.isFinite(value))
          if (at >= 0) return `attributes.${key}[${at}] is ${given[at]}: give finite GPU numbers`
          read[key] = copy
        }
        for (const [key, { size, bounds: declare }] of Object.entries(specs)) {
          if (declare === undefined) continue
          const box = typeof declare === "function" ? declare(made) : declare
          const wrong = boundsIssue(key, size, box)
          if (wrong !== undefined) return wrong
          bounds[key] = { low: Array.from(box.low, Math.fround), high: Array.from(box.high, Math.fround) }
        }
        return undefined
      }
      const issue = check()
      const run: Run = {
        program,
        params: made,
        count: Number.isInteger(count) ? count : 0,
        attributes: Object.freeze(read),
        bounds: Object.freeze(bounds),
        issue,
      }
      const written: Record<string, Computed> = {}
      for (const { name: key, size } of outputs) written[key] = new Computed(run, key, size)
      if (!writes(declared, written)) throw new TypeError(name + ": an output lost its size")
      return Object.freeze(written)
    },
  }
}
