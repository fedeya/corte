import * as Step from "./step.ts"
import * as Schema from "effect/Schema"
import type { Uniform } from "@corte/core/Pixels"
import { type Definition, maxPoints } from "@corte/core/internal/space-engine"
import { type Bounds, Computed, isComputed, type Run, type Size, snapshot } from "./computed.ts"
import {
  type Empty,
  extraIssue,
  type Fixed,
  inputIssue,
  noParams,
  type NoParams,
  type Params,
  paramsIssue,
  paramsOf,
  type Refuse,
  type OutsideUpdate,
  type OutsideExpression,
  type ValuesWith,
  type Args,
  type WithRun,
} from "./shader.ts"
import { type Grid, type Grids, isGrid, isGrids, isList, type List } from "./data.ts"
import { type CameraRead, type Code, link, type MainRead, type PictureInput } from "./wgsl.ts"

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
/** Each attribute's column: numbers, or another run's output of its size. */
export type Elements<A extends Layout> = {
  readonly [K in keyof A]: Float32Array | ReadonlyArray<number> | Computed<A[K]["size"]>
}
/** A run's options: how many elements, which follows from its attributes when it has any. */
type RunOptions<A extends Layout> = keyof A extends never ? { readonly count: number } : { readonly count?: number }
/** Code a run or a simulation can run: no camera has drawn yet, and no picture. */
export type BeforeCameras<R> = OutsideExpression<R> &
  Refuse<R, CameraRead | MainRead, "a compute run or a simulation runs before any camera draws"> &
  Refuse<R, PictureInput<string>, "a compute run or a simulation reads grids of numbers, not pictures">
/** Preserve which columns declare bounds, even when their values depend on parameters. */
export type BoundedKeys<D> = { [K in keyof D]: D[K] extends { readonly bounds: unknown } ? K : never }[keyof D]
export type Written<Z extends Sizes, B extends PropertyKey> = {
  readonly [K in keyof Z]: Computed<Z[K], K extends B ? true : boolean>
}

export const identifier = /^[A-Za-z][A-Za-z0-9_]*$/

/** Whether `value` holds a column of the declared size for every output declared, and nothing else. */
const writes = <P, Z extends Sizes, D extends object>(
  declared: Declared<P, Z> & D,
  value: Readonly<Record<string, Computed>>,
): value is Written<Z, BoundedKeys<D>> => {
  const specs: Readonly<Record<string, { readonly size: Size }>> = declared
  const keys = Object.keys(specs)
  return keys.length === Object.keys(value).length && keys.every((key) => value[key]?.size === specs[key]?.size)
}
export const packed = Schema.is(Schema.Union([Schema.instanceOf(Float32Array), Schema.Array(Schema.Finite)]))

/** The count its first attribute holds. */
export const countOf = <G>(
  attributes: ReadonlyArray<{ readonly name: string; readonly size: number }>,
  inputs: Readonly<Record<string, G>>,
): number => {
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
 * Write its block with `Space.wgsl`. `.with(values)` returns one `Space.Computed` per output:
 * `values` holds its parameters, attributes and inputs, by name, and `count`, how many elements,
 * in one object. Give the outputs to `h.points.geometry`, to a `Space.shader` instance attribute,
 * or to another program's attributes. With attributes, `count` follows from them.
 * Computed columns stay on the GPU. The renderer waits for the GPU to return validation
 * counts each frame. Attributes can be arrays or another run's outputs with the same count.
 * Space uploads array values when they change. Declare `bounds` for an output that
 * places or sizes things, a cloud's positions or diameters, or copies' places and scales: Space
 * culls, sorts and fits shadows by them, and refuses such an output without them. The
 * GPU counts every element whose output isn't finite or falls outside its bounds, and the frame
 * fails, saying which output and how many. `corte frame --json` lists each run under `computes`,
 * a run before the runs that read it, with its count, values, columns and outputs.
 *
 * Inside a `Space.simulation` update, passing a symbolic step input to `.with` connects one
 * computation to the next. A column can supply an attribute of the same population or a
 * `Space.input.list` of the same element size for indexed reads across populations.
 * Bind `Space.input.neighbors` to a three-component position column. Each row can visit
 * nearby rows, and the call takes its count from that column. Supply the remaining
 * inputs, including any `Space.input.distance`, once at `.simulate`.
 * Step outputs are available only inside this update. Return the ones the state keeps.
 *
 * It reads whole grids and lists of numbers as `Space.shader` does, through `Space.input`s its
 * block interpolates, and calls the `Space.declare` declarations it interpolates. A read past a
 * list's end fails the frame, naming the list. It runs before any camera draws: it can't read a
 * camera or a picture.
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
 *   wgsl: Space.wgsl`
 *     let r = 2.0 * sqrt(random(input.index, u32(params.seed)));
 *     let turn = random(input.index, u32(params.seed) + 1u) * 6.2832 + params.time / max(r, 0.2);
 *     output.position = vec3f(r * cos(turn), 0.5 * random(input.index, 7u) - 0.25, r * sin(turn));
 *     output.color = mix(vec3f(1.0, 0.6, 0.2), vec3f(0.3, 0.5, 1.0), r / 2.0);`,
 * })
 *
 * const swirl = Swirl.with({ time: 1.5, seed: 4, count: 50_000 })
 * export const cloud = Space.tags.points.geometry({
 *   positions: swirl.position,
 *   colors: swirl.color,
 *   diameter: 0.02,
 * })
 * ```
 *
 * @also gpgpu
 * @category constructors
 */
export const compute = <
  S extends Params = NoParams,
  const Z extends Sizes = Sizes,
  const A extends Layout = Empty,
  R = never,
  const D extends object = object,
>(
  name: string,
  options: {
    readonly params?: S & { readonly Type: { readonly [K in keyof S["fields"]]-?: Uniform } }
    readonly attributes?: A & Fixed<A> & { readonly count?: never }
    readonly outputs: Declared<NoInfer<S["Type"]>, Z> & Known<Z> & D
    readonly wgsl: Code<R> & BeforeCameras<R>
  },
) => {
  const schema = options.params ?? noParams
  const params = paramsOf(schema)
  const attributes = Object.entries(options.attributes ?? {}).map(([key, { size }]) => ({
    name: key,
    step: "instance" as const,
    size,
  }))
  const declared: Declared<S["Type"], Z> = options.outputs
  const specs: Readonly<Record<string, Declared<S["Type"], Z>[keyof Z]>> = declared
  const outputs = Object.entries(specs).map(([key, { size }]) => ({ name: key, size }))
  const linked = link(name, { compute: options.wgsl }, true)
  const program: Definition = {
    name,
    params,
    ...linked.program,
    ...(attributes.length ? { attributes } : {}),
    compute: { wgsl: linked.blocks["compute"] ?? "", outputs },
  }
  const encode = Schema.encodeUnknownResult(schema)
  const sizes = [...attributes, ...outputs].map(({ size }) => size)
  const invalid = [...params.map(([key]) => key), ...attributes, ...outputs]
    .map((field) => (typeof field === "string" ? field : field.name))
    .find((key) => !identifier.test(key))
  const named = [
    ...params.map(([key]) => key),
    ...attributes.map(({ name: key }) => key),
    ...linked.inputs.map(({ name: key }) => key),
  ]
  const known = [...named, "count"]
  const twice = named.find((key, i) => named.indexOf(key) !== i)
  const shape = !name.trim()
    ? "Give the compute program a name"
    : linked.issue !== undefined
      ? linked.issue
      : twice !== undefined
        ? `${twice} names two things: give each parameter, attribute and input its own name`
        : named.includes("count")
          ? `"count" is a run's own: give the parameter, attribute or input another name`
          : invalid !== undefined
            ? `Give "${invalid}" a WGSL identifier starting with a letter`
            : outputs.length === 0
              ? "Declare one or more outputs, each with its size"
              : attributes.length > 4 || outputs.length > 4 || attributes.length + outputs.length > 6
                ? "Use up to four attributes and four outputs, six together"
                : sizes.some((size) => ![1, 2, 3, 4].includes(size))
                  ? "Give each attribute and output a size from 1 to 4"
                  : undefined
  type FrameArgs = WithRun<ValuesWith<S["~type.make.in"], R, Elements<A>>, RunOptions<A>> & OutsideUpdate<R>
  type StepArgs = Step.Arguments<S["~type.make.in"], A, R>
  /** Bind columns and values from a simulation step. Other inputs come from .simulate. */
  function withValues<const V extends StepArgs>(
    values: V & Step.HasStep<V> & Step.ExactKeys<StepArgs, V>,
  ): Step.ResultColumns<Z, R, V, A>
  /** Run at the frame's moment with arrays, computed columns and concrete parameters. */
  function withValues<const V extends FrameArgs>(...values: Args<FrameArgs, V>): Written<Z, BoundedKeys<D>>
  function withValues(bound: Step.Bindings = {}) {
    if (Object.values(bound).some(Step.symbolic)) {
      return Step.invoke(
        {
          name,
          attributes,
          outputs,
          inputs: linked.inputs,
          schema,
          code: options.wgsl,
          issue: shape,
          bounded: outputs.filter(({ name: key }) => specs[key]?.bounds !== undefined),
          bounds: (values) => {
            const made = schema.make(values, { disableChecks: true })
            const bounds: Record<string, Bounds> = {}
            for (const [key, { size, bounds: declare }] of Object.entries(specs)) {
              if (declare === undefined) continue
              const box = typeof declare === "function" ? declare(made) : declare
              const wrong = boundsIssue(key, size, box)
              if (wrong !== undefined) return Step.fail(name, wrong)
              bounds[key] = box
            }
            return bounds
          },
        },
        bound,
      )
    }
    const paramValues = Object.fromEntries(params.flatMap(([key]) => (key in bound ? [[key, bound[key]]] : [])))
    const made = schema.make(paramValues, { disableChecks: true })
    const given = typeof bound["count"] === "number" ? bound["count"] : undefined
    const count = given ?? countOf(attributes, bound)
    const read: Record<string, Float32Array | Computed> = {}
    const bounds: Record<string, Bounds> = {}
    const data: Record<string, Grid | Grids | List> = {}
    const check = () => {
      if (shape !== undefined) return shape
      const extra = extraIssue(name, bound, known)
      if (extra !== undefined) return extra
      const wrong = paramsIssue(params, made, encode)
      if (wrong !== undefined) return wrong
      if (!Number.isInteger(count) || count < 0 || count > maxPoints) {
        return given === undefined && attributes.length > 0
          ? `attributes.${attributes[0]?.name} doesn't say how many elements there are: give it ${attributes[0]?.size} numbers an element, or give count`
          : `count is ${count}: give a whole number of elements from 0 to ${maxPoints}`
      }
      for (const { name: key, size } of attributes) {
        const column = bound[key]
        if (isComputed(column)) {
          if (column.issue !== undefined) return column.issue
          if (column.size !== size) {
            return `attributes.${key} takes ${size} floats an element, and ${column.label} gives ${column.size}`
          }
          if (column.count !== count) {
            return `attributes.${key} comes from ${column.label}, which has ${column.count} elements, and this run has ${count}: give both the same count`
          }
          read[key] = column
          continue
        }
        if (!packed(column)) return `Give attributes.${key} an array of numbers or a Space.compute output`
        if (column.length !== count * size) {
          return `attributes.${key} holds ${column.length} numbers for ${count} elements: give ${size} an element`
        }
        const copy = snapshot(column)
        const at = copy.findIndex((value) => !Number.isFinite(value))
        if (at >= 0) return `attributes.${key}[${at}] is ${column[at]}: give finite GPU numbers`
        read[key] = copy
      }
      for (const input of linked.inputs) {
        const value = bound[input.name]
        const issue = inputIssue(input, value, true)
        if (issue !== undefined) return issue
        if (isGrid(value) || isGrids(value) || isList(value)) data[input.name] = value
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
      data: Object.freeze(data),
      issue,
    }
    const written: Record<string, Computed> = {}
    for (const { name: key, size } of outputs) written[key] = new Computed(run, key, size)
    if (!writes<S["Type"], Z, D>(options.outputs, written)) throw new TypeError(name + ": an output lost its size")
    return Object.freeze(written)
  }
  return { name, with: withValues }
}
