import { cooked, linkedName, linkBlocks } from "@corte/core/internal/shader"
import * as Arr from "effect/Array"
import * as Schema from "effect/Schema"
import type { CameraRole, Definition, InputShape } from "@corte/core/internal/space-engine"
import type { Size } from "./computed.ts"
import type { Edge } from "./data.ts"

// What a GPU program reads and the WGSL it's written in. Code is a tagged template: what it
// interpolates decides what the program needs, in the types and when it's built. An input is made
// once, named; its reads interpolate as the functions corte gives the program for it. A shared
// declaration interpolates as its name, and the program gets it once, under a name of its own.

// Local reads belong to a simulation row, a grid cell or a particle-cell pair.
export interface ParticleRead {
  readonly _tag: "ParticleRead"
}
export interface CellRead {
  readonly _tag: "CellRead"
}
export interface OffsetRead {
  readonly _tag: "OffsetRead"
}
export type LocalRead = StepRead | ParticleRead | CellRead | OffsetRead
export interface StepRead {
  readonly _tag: "StepRead"
}

// A neighbor's fields are local to the loop that supplies them.
export interface NeighborRead {
  readonly _tag: "NeighborRead"
}

export const NeedsId: unique symbol = Symbol.for("corte/Space/Needs")

/**
 * What a piece of WGSL reads: the inputs it needs values for, and marks for reads that only some
 * blocks can make.
 *
 * @category models
 */
export interface Piece<out R> {
  readonly [NeedsId]: (_: never) => R
}

/**
 * A read that needs a camera that has drawn: only surface, composite and effect blocks have one.
 *
 * @category models
 */
export interface CameraRead {
  readonly _tag: "CameraRead"
}
/**
 * A read that counts a miss: a vertex block can't count, so it can't make one.
 *
 * @category models
 */
export interface CountedRead {
  readonly _tag: "CountedRead"
}
/**
 * A read of the main camera's layers: only an effect on the whole picture has them.
 *
 * @category models
 */
export interface MainRead {
  readonly _tag: "MainRead"
}

/**
 * One of an input's functions, as code interpolates it: `${field.sample}(p)`.
 *
 * @category models
 */
export class Read<R> implements Piece<R> {
  declare readonly [NeedsId]: (_: never) => R
  readonly input: AnyInput
  readonly fn: "sample" | "load" | "cells" | "count" | "first" | "next" | "cursor"

  constructor(input: AnyInput, fn: Read<R>["fn"]) {
    this.input = input
    this.fn = fn
  }
}

/**
 * A grid of numbers a program reads: `${field.sample}(p)` between cells at a point of its box,
 * `${field.load}(cell)` one cell, `${field.cells}()` the cells on each axis. Past its box it reads
 * as its `edge` says. Give it a `Space.grid` of its dimensions and size.
 *
 * @also volume sampling
 * @category models
 */
export class GridInput<K extends string, D extends 1 | 2 | 3, N extends Size> {
  readonly kind = "grid"
  readonly name: K
  readonly dimensions: D
  readonly size: N
  readonly edge: Edge
  readonly sample: Read<GridInput<K, D, N>>
  readonly load: Read<GridInput<K, D, N>>
  readonly cells: Read<GridInput<K, D, N>>

  constructor(name: K, dimensions: D, size: N, edge: Edge) {
    this.name = name
    this.dimensions = dimensions
    this.size = size
    this.edge = edge
    this.sample = new Read(this, "sample")
    this.load = new Read(this, "load")
    this.cells = new Read(this, "cells")
  }
}

/**
 * Grids of numbers of one shape a program reads by index: `${obstacles.sample}(i, p)` grid `i`
 * at a point of its own box, `${obstacles.load}(i, cell)` one cell of that grid and
 * `${obstacles.count}()` how many grids. Outside a grid, `edge` applies. An invalid
 * grid index fails the frame. Give it a `Space.grids`.
 *
 * @category models
 */
export class GridsInput<K extends string, D extends 1 | 2 | 3, N extends Size> {
  readonly kind = "grids"
  readonly name: K
  readonly dimensions: D
  readonly size: N
  readonly edge: Edge
  readonly sample: Read<GridsInput<K, D, N> | CountedRead>
  readonly load: Read<GridsInput<K, D, N> | CountedRead>
  readonly count: Read<GridsInput<K, D, N>>

  constructor(name: K, dimensions: D, size: N, edge: Edge) {
    this.name = name
    this.dimensions = dimensions
    this.size = size
    this.edge = edge
    this.sample = new Read(this, "sample")
    this.load = new Read(this, "load")
    this.count = new Read(this, "count")
  }
}

/**
 * Entries a program reads by index: `${path.load}(i)` entry `i`, `${path.count}()` how many. A read
 * past the end fails the frame. Give it a `Space.list` of its size.
 *
 * @category models
 */
export class ListInput<K extends string, N extends Size> {
  readonly kind = "list"
  readonly name: K
  readonly size: N
  readonly load: Read<ListInput<K, N> | CountedRead>
  readonly count: Read<ListInput<K, N>>

  constructor(name: K, size: N) {
    this.name = name
    this.size = size
    this.load = new Read(this, "load")
    this.count = new Read(this, "count")
  }
}

/**
 * A picture a program reads: `${photo.sample}(uv)` its linear light (or stored channels, with
 * `read: "data"`) at a point of its 0–1 picture space, v = 0 at the top, `${photo.load}(texel)` one
 * texel, `${photo.cells}()` its size in texels. Give it a picture: pixels, an image file or a
 * drawing.
 *
 * @also texture sampler
 * @category models
 */
export class PictureInput<K extends string> {
  readonly kind = "picture"
  readonly name: K
  readonly read: "color" | "data"
  readonly edge: Edge
  readonly sample: Read<PictureInput<K>>
  readonly load: Read<PictureInput<K>>
  readonly cells: Read<PictureInput<K>>

  constructor(name: K, read: "color" | "data", edge: Edge) {
    this.name = name
    this.read = read
    this.edge = edge
    this.sample = new Read(this, "sample")
    this.load = new Read(this, "load")
    this.cells = new Read(this, "cells")
  }
}

/** A channel a camera pass gives. */
export type Channel = "color" | "depth" | "normal" | "mask"

/**
 * What another camera sees, which a surface, composite or effect block reads:
 * `${feed.sample}(uv)` at a screen point, 0–1 from the top left. Give it the output of a
 * `Space.pass` of its channel: `pass.color`, `pass.depth`, `pass.normal` or `pass.mask(layer)`.
 *
 * @also render texture, render target
 * @category models
 */
export class PassInput<K extends string, C extends Channel> {
  readonly kind = "pass"
  readonly name: K
  readonly channel: C
  readonly sample: Read<PassInput<K, C> | CameraRead>

  constructor(name: K, channel: C) {
    this.name = name
    this.channel = channel
    this.sample = new Read(this, "sample")
  }
}

/**
 * Where a layer shows on the main camera, which an effect on the whole picture reads:
 * `${hero.sample}(uv)` is 1 where the layer is the nearest solid, 0 elsewhere. Give it a
 * `Space.layer`.
 *
 * @also object matte
 * @category models
 */
export class LayerInput<K extends string> {
  readonly kind = "layer"
  readonly name: K
  readonly sample: Read<LayerInput<K> | CameraRead | MainRead>

  constructor(name: K) {
    this.name = name
    this.sample = new Read(this, "sample")
  }
}

/**
 * A signed distance field read in a simulation update. Call the interpolated
 * `sample` with a world point. Its `valid` is false outside the field or where
 * the gradient gives no direction. On a valid sample, `distance` is negative
 * inside, `normal` points out, and `velocity` is the velocity at the queried
 * point in world units per second over the last step.
 *
 * @also sdf collision, sdf sampling
 * @category models
 */
export class DistanceInput<K extends string> {
  readonly kind = "distance"
  readonly name: K
  readonly sample: Declaration<DistanceInput<K>>

  constructor(name: K) {
    this.name = name
    const scalar = new Read<DistanceInput<K>>(this, "sample")
    const hit = declare`struct DistanceSample {
      valid: bool, distance: f32, normal: vec3f, velocity: vec3f
    }`
    const { transform, low, high } = distanceKeys(name)
    // The renderer's simulation prelude supplies the current step, its parameter
    // table, and the fixed rate. A matrix column holds one row of the affine pose.
    this.sample = declare`fn distanceSample(point: vec3f) -> ${hit} {
      let current = filmParamsAt(filmStepNow);
      let m = current.${transform};
      let turn = mat3x3f(m[0].xyz, m[1].xyz, m[2].xyz);
      let p = turn * (point - vec3f(m[0].w, m[1].w, m[2].w));
      let lo = current.${low};
      let hi = current.${high};
      var result: ${hit};
      if (any(p < lo.xyz) || any(p > hi)) { return result; }
      let d = ${scalar}(p);
      let h = lo.w * 0.5;
      let dx = vec3f(h, 0.0, 0.0);
      let dy = vec3f(0.0, h, 0.0);
      let dz = vec3f(0.0, 0.0, h);
      let gradient = vec3f(
        ${scalar}(p + dx) - ${scalar}(p - dx),
        ${scalar}(p + dy) - ${scalar}(p - dy),
        ${scalar}(p + dz) - ${scalar}(p - dz));
      result.distance = d;
      if (length(gradient) <= h * 0.00001) { return result; }
      let previous = filmParamsAt(filmStepNow - min(filmStepNow, 1u)).${transform};
      result.velocity = (vec4f(p, 1.0) * (m - previous)) * filmHeader.rate;
      result.normal = normalize(gradient) * turn;
      result.valid = true;
      return result;
    }`
  }
}

export const distanceKeys = (name: string) => ({
  transform: `filmDistancePose_${name}`,
  low: `filmDistanceLow_${name}`,
  high: `filmDistanceHigh_${name}`,
})

/**
 * Other rows within a radius of each position in a simulation step. Interpolate
 * `forEach` in a compute block. Its callback builds WGSL once. The GPU visits
 * each matching row once, including coincident positions and the radius itself,
 * excluding the current row. The order is stable for the same positions.
 *
 * Inside the loop `index` is the neighbor's original u32 row, `offset` is its
 * position minus the current position (vec3f), and `distanceSquared` is their
 * squared distance (f32). Use `break` or `continue` in the loop body as in WGSL.
 *
 * @also flocking
 * @category models
 */
export class NeighborsInput<K extends string> {
  readonly kind = "neighbors"
  readonly name: K
  readonly radius: number

  constructor(name: K, radius: number) {
    this.name = name
    this.radius = radius
  }

  forEach<R>(
    body: (neighbor: {
      readonly index: Code<NeighborRead>
      readonly offset: Code<NeighborRead>
      readonly distanceSquared: Code<NeighborRead>
    }) => Code<R>,
  ): Code<Exclude<R, NeighborRead> | NeighborsInput<K>> {
    const cursor = new Read<NeighborRead>(this, "cursor")
    const first = new Read<NeighborsInput<K>>(this, "first")
    const next = new Read<NeighborsInput<K>>(this, "next")
    const statements = body({
      index: wgsl`${cursor}.index`,
      offset: wgsl`${cursor}.offset`,
      distanceSquared: wgsl`${cursor}.distanceSquared`,
    })
    const loop = wgsl`for (var ${cursor} = ${first}(); ${cursor}.valid; ${cursor} = ${next}(${cursor})) {
      ${statements}
    }`
    return new Code(loop.strings, loop.holes)
  }
}

/** Any input. */
export type AnyInput =
  | NeighborsInput<string>
  | DistanceInput<string>
  | GridInput<string, 1 | 2 | 3, Size>
  | GridsInput<string, 1 | 2 | 3, Size>
  | ListInput<string, Size>
  | PictureInput<string>
  | PassInput<string, Channel>
  | LayerInput<string>

/** A grid of numbers of 1 to 3 dimensions, `size` floats a cell (1 by default), clamped past its box unless `edge` says. */
function grid<const K extends string, const D extends 1 | 2 | 3>(
  name: K,
  shape: { readonly dimensions: D; readonly size?: never; readonly edge?: Edge },
): GridInput<K, D, 1>
function grid<const K extends string, const D extends 1 | 2 | 3, const N extends Size>(
  name: K,
  shape: { readonly dimensions: D; readonly size: N; readonly edge?: Edge },
): GridInput<K, D, N>
function grid(name: string, shape: { readonly dimensions: 1 | 2 | 3; readonly size?: Size; readonly edge?: Edge }) {
  return new GridInput(name, shape.dimensions, shape.size ?? 1, shape.edge ?? "clamp")
}

/** Grids of numbers of one dimensionality and size, read by index. */
function grids<const K extends string, const D extends 1 | 2 | 3>(
  name: K,
  shape: { readonly dimensions: D; readonly size?: never; readonly edge?: Edge },
): GridsInput<K, D, 1>
function grids<const K extends string, const D extends 1 | 2 | 3, const N extends Size>(
  name: K,
  shape: { readonly dimensions: D; readonly size: N; readonly edge?: Edge },
): GridsInput<K, D, N>
function grids(name: string, shape: { readonly dimensions: 1 | 2 | 3; readonly size?: Size; readonly edge?: Edge }) {
  return new GridsInput(name, shape.dimensions, shape.size ?? 1, shape.edge ?? "clamp")
}

function list<const K extends string>(name: K, shape?: { readonly size?: 1 }): ListInput<K, 1>
function list<const K extends string, const N extends Size>(name: K, shape: { readonly size: N }): ListInput<K, N>
function list(name: string, shape?: { readonly size?: Size }) {
  return new ListInput(name, shape?.size ?? 1)
}

/**
 * The inputs a GPU program reads, each made once with a name: the name is its identity, in the
 * program and in the values `.with` takes. A program reads one input of a name: two made apart,
 * even of one shape, are refused; interpolate the same input wherever it's read.
 *
 * ```ts
 * import { Space } from "corte-video"
 *
 * export const field = Space.input.grid("field", { dimensions: 3 })
 * export const path = Space.input.list("path", { size: 3 })
 * export const photo = Space.input.picture("photo", { read: "color" })
 * export const feed = Space.input.pass("feed", "color")
 * ```
 *
 * In a simulation update, bind a neighbors input to a column of 3D positions.
 * Its count follows the column. The radius is a positive distance in the units
 * of those positions. Bind the result of a prediction to query the new positions.
 *
 * ```ts
 * import { Space } from "corte-video"
 *
 * const near = Space.input.neighbors("near", { radius: 0.02 })
 * const Count = Space.compute("Count", {
 *   outputs: { nearby: { size: 1 } },
 *   wgsl: Space.wgsl`
 *     var n = 0.0;
 *     ${near.forEach(() => Space.wgsl`n += 1.0;`)}
 *     output.nearby = n;`,
 * })
 * export const Crowd = Space.simulation("Crowd", {
 *   state: { position: { size: 3 }, nearby: { size: 1 } },
 *   init: Space.wgsl`output.position = vec3f(f32(input.index) * 0.015, 0.0, 0.0);`,
 *   update: ({ state }) => ({
 *     position: state.position,
 *     nearby: Count.with({ near: state.position }).nearby,
 *   }),
 * })
 * ```
 *
 * @also shader parameters
 * @category constructors
 */
export const input = {
  /** Visit other rows within a radius of the current row in a step computation. */
  neighbors: <const K extends string>(name: K, options: { readonly radius: number }): NeighborsInput<K> =>
    new NeighborsInput(name, options.radius),
  /** A Space.distanceField and its optional rigid placement at each simulation step. */
  distance: <const K extends string>(name: K): DistanceInput<K> => new DistanceInput(name),
  grid,
  grids,
  /** Entries of `size` floats, 1 unless given, read by index. */
  list,
  /** A picture: `read: "color"` gives linear light, `"data"` its stored channels. */
  picture: <const K extends string>(
    name: K,
    options: { readonly read: "color" | "data"; readonly edge?: Edge },
  ): PictureInput<K> => new PictureInput(name, options.read, options.edge ?? "clamp"),
  /** What another camera sees, in one channel. */
  pass: <const K extends string, const C extends Channel>(name: K, channel: C): PassInput<K, C> =>
    new PassInput(name, channel),
  /** Where a layer shows on the main camera, for an effect on the whole picture. */
  layer: <const K extends string>(name: K): LayerInput<K> => new LayerInput(name),
}

// ---- Code

/** One thing a template may interpolate, an array's entries included. */
export type HolePiece = Piece<unknown> | string | false | null | undefined
/** What a template may interpolate: WGSL text as written, code, and an array of them, one deep. */
export type Hole = HolePiece | ReadonlyArray<HolePiece>

/** What the holes of a template need. */
export type NeedsOf<V> = V extends ReadonlyArray<infer P> ? NeedsOf<P> : V extends Piece<infer R> ? R : never

/**
 * WGSL a program runs: a block's statements, or a fragment of them. Interpolated in other code, it
 * goes in where it's written. `R` is what it reads.
 *
 * @category models
 */
export class Code<R = never> implements Piece<R> {
  declare readonly [NeedsId]: (_: never) => R
  readonly strings: ReadonlyArray<string>
  readonly holes: ReadonlyArray<Hole>

  constructor(strings: ReadonlyArray<string>, holes: ReadonlyArray<Hole>) {
    this.strings = strings
    this.holes = holes
  }
}

/**
 * A WGSL `fn`, `struct`, `const` or `alias` programs share. Interpolated in code, it gives its
 * name, to call it or name its type; a program gets it once, under a name of its own, so two
 * declarations of one name never clash. `R` is what it reads.
 *
 * @category models
 */
export class Declaration<R = never> implements Piece<R> {
  declare readonly [NeedsId]: (_: never) => R
  readonly name: string
  readonly code: Code<R>
  readonly issue: string | undefined

  constructor(name: string, code: Code<R>, issue: string | undefined) {
    this.name = name
    this.code = code
    this.issue = issue
  }
}

// A template hole can also be a list of fragments. Preserve an unchanged block
// so the linker can still share declarations that capture no local values.
const many = (hole: Hole): hole is ReadonlyArray<HolePiece> => Arr.isArray(hole)
export const mapHoles = (code: Code<unknown>, piece: (value: HolePiece) => HolePiece): Code<unknown> => {
  const holes = code.holes.map((hole) => {
    if (!many(hole)) return piece(hole)
    const items = hole.map(piece)
    return items.every((item, i) => item === hole[i]) ? hole : items
  })
  return holes.every((hole, i) => hole === code.holes[i]) ? code : new Code(code.strings, holes)
}

export const isCode = Schema.is(Schema.instanceOf(Code))
export const isDeclaration = Schema.is(Schema.instanceOf(Declaration))
export const isRead = Schema.is(Schema.instanceOf(Read))
/**
 * WGSL a program runs, as a tagged template: a block's statements, or a fragment of them. It
 * interpolates an input's reads (`${field.sample}(p)`), shared declarations (`${bounce}(p, v)`),
 * other code, WGSL text as written, arrays of them, and `false`, `null` or `undefined`, which add
 * nothing. In an expression returned from a simulation update, interpolate a step column for
 * its value at this element, or a step parameter or clock value. Pass such values to a shared
 * function as arguments, since the declaration lives outside the step. Nested fragments insert
 * their text verbatim. Parenthesize a sum or difference before multiplying or dividing it.
 * What it interpolates, nested code and declarations included, is what the program needs: `.with` takes
 * a value for each input, by name.
 *
 * ```ts
 * import { Space } from "corte-video"
 * import { Schema } from "effect"
 *
 * const heat = Space.input.grid("heat", { dimensions: 2 })
 * const Glow = Space.shader("Glow", {
 *   params: Schema.Struct({ gain: Schema.Finite }),
 *   surface: Space.wgsl`surface.emission = vec3f(1.0, 0.4, 0.1) * ${heat.sample}(input.worldPosition.xz) * params.gain;`,
 * })
 * const temperatures = Space.grid([0, 1, 1, 0], { cells: [2, 2], low: [-1, -1], high: [1, 1] })
 * export const plate = Space.tags.plane.material(Glow.with({ gain: 2, heat: temperatures }))
 * ```
 *
 * @category constructors
 */
export const wgsl = <const V extends ReadonlyArray<Hole | number>>(
  strings: TemplateStringsArray,
  ...holes: Holes<V> & ReadonlyArray<Hole>
): Code<NeedsOf<V[number]>> => new Code(cooked(strings), holes)

// A number a film interpolates would be part of the code: each value another program to compile.
type Holes<V> = {
  readonly [K in keyof V]: V[K] extends number
    ? "give a number as a parameter, read as params.NAME: interpolated, it would change the code"
    : V[K]
}

/**
 * A WGSL `fn`, `struct`, `const` or `alias` programs share, as a tagged template, interpolating
 * what `Space.wgsl` does. Interpolate it where code calls it or names its type: `${bounce}(p, v)`.
 * Whatever it reads, a program that interpolates it needs. A function that takes an input as an
 * argument makes a declaration of its own for each.
 *
 * ```ts
 * import { Space } from "corte-video"
 *
 * const ground = Space.input.grid("ground", { dimensions: 2 })
 * export const height = Space.declare`fn height(p: vec3f) -> f32 {
 *   return ${ground.sample}(p.xz);
 * }`
 * export const Lift = Space.shader("Lift", {
 *   surface: Space.wgsl`surface.roughness = clamp(${height}(input.worldPosition), 0.0, 1.0);`,
 * })
 * ```
 *
 * @category constructors
 */
export const declare = <const V extends ReadonlyArray<Hole | number>>(
  strings: TemplateStringsArray,
  ...holes: Holes<V> &
    ReadonlyArray<Hole> &
    ([Extract<NeedsOf<V[number]>, LocalRead | NeighborRead>] extends [never]
      ? unknown
      : { readonly "pass step and neighbor values as arguments to the declared function": true })
): Declaration<NeedsOf<V[number]>> => {
  const code = new Code<NeedsOf<V[number]>>(cooked(strings), holes)
  const found = declared(strings.join(" "))
  return "name" in found ? new Declaration(found.name, code, undefined) : new Declaration("", code, found.issue)
}

const kinds = new Set(["fn", "struct", "const", "alias"])
const refused = new Set(["var", "override", "enable", "requires", "diagnostic", "const_assert"])

// A line comment can contain /* and a nested block comment can contain //.
// Scan both together so neither can hide the end of the other.
const withoutComments = (source: string) => {
  const parts: Array<string> = []
  let start = 0
  let depth = 0
  for (let i = 0; i < source.length; i++) {
    if (source.startsWith("/*", i)) {
      if (depth === 0) parts.push(source.slice(start, i))
      depth++
      i++
    } else if (depth > 0 && source.startsWith("*/", i)) {
      depth--
      i++
      start = i + 1
    } else if (depth === 0 && source.startsWith("//", i)) {
      parts.push(source.slice(start, i))
      while (i < source.length && source[i] !== "\n" && source[i] !== "\r") i++
      start = i
    }
  }
  if (depth === 0) parts.push(source.slice(start))
  return parts.join(" ")
}

// The words at module scope, outside comments, brackets and bodies.
const topLevel = (source: string) => {
  const code = withoutComments(source)
  const words: Array<string> = []
  let depth = 0
  for (const [token] of code.matchAll(/[A-Za-z_][A-Za-z0-9_]*|@\s*[A-Za-z_][A-Za-z0-9_]*|[{}()[\]]/g)) {
    if (token === "{" || token === "(" || token === "[") depth++
    else if (token === "}" || token === ")" || token === "]") depth = Math.max(0, depth - 1)
    else if (depth === 0 && !token.startsWith("@")) words.push(token)
  }
  return words
}

const declared = (source: string): { readonly name: string } | { readonly issue: string } => {
  const words = topLevel(source)
  const start = source.trim().split("\n")[0]?.slice(0, 40) ?? ""
  const which = `Space.declare\`${start}${start.length < source.trim().length ? "…" : ""}\``
  const other = words.find((word) => refused.has(word))
  if (other !== undefined) {
    return {
      issue: `${which} declares a ${other}. Declare a fn, struct, const or alias, and pass values through params and inputs`,
    }
  }
  const names = words.flatMap((word, i) => {
    const next = words[i + 1]
    return kinds.has(word) && next !== undefined ? [next] : []
  })
  const [name] = names
  if (name === undefined || names.length > 1) {
    return {
      issue:
        names.length === 0
          ? `${which} declares nothing. Start it with one fn, struct, const or alias; write a block's statements with Space.wgsl`
          : `${which} declares ${names.join(", ")}. Give each its own Space.declare and interpolate the ones it calls`,
    }
  }
  return { name }
}

// ---- Linking: a program's blocks, as the renderer reads them

const roles: Readonly<Record<Channel, CameraRole>> = {
  color: "passColor",
  depth: "passDepth",
  normal: "passNormal",
  mask: "passMask",
}

/** The shape the renderer reads an input as. */
const shapeOf = (input: AnyInput): InputShape | undefined => {
  switch (input.kind) {
    case "distance":
      return { kind: "grid", dimensions: 3, size: 1, edge: "clamp" }
    case "grid":
      return { kind: "grid", dimensions: input.dimensions, size: input.size, edge: input.edge }
    case "grids":
      return { kind: "grids", dimensions: input.dimensions, size: input.size, edge: input.edge }
    case "list":
      return { kind: "list", size: input.size }
    case "picture":
      return { kind: "picture", read: input.read, edge: input.edge }
    default:
      return undefined
  }
}

/** How an input reads as a sentence, for an error. */
const describe = (input: AnyInput) => {
  switch (input.kind) {
    case "neighbors":
      return "a neighborhood of 3D positions"
    case "distance":
      return "a signed distance field"
    case "grid":
      return `a grid of ${input.dimensions} dimensions and ${input.size} floats a cell`
    case "grids":
      return `grids of ${input.dimensions} dimensions and ${input.size} floats a cell`
    case "list":
      return `a list of ${input.size} floats an entry`
    case "picture":
      return `a picture read as ${input.read}`
    case "pass":
      return `a pass's ${input.channel}`
    case "layer":
      return "a layer on the main camera"
  }
}

/** A program's blocks linked: their WGSL, the declarations they reach, and the inputs they read. */
export interface Linked {
  readonly blocks: Readonly<Record<string, string>>
  readonly inputs: ReadonlyArray<AnyInput>
  readonly program: Pick<Definition, "inputs" | "camera" | "declarations" | "uses">
  readonly issue: string | undefined
}

const identifier = /^[A-Za-z][A-Za-z0-9_]*$/

/**
 * Links `blocks`, by the stage each runs in, naming `program` in what's wrong: each block's WGSL
 * with every hole written out, the declarations they reach in dependency order, and the inputs.
 */
export const link = (
  program: string,
  blocks: Readonly<Record<string, Code<unknown> | undefined>>,
  stepCompute = false,
): Linked => {
  const {
    order,
    inputs: reads,
    written,
    issue,
  } = linkBlocks(program, blocks, {
    module: "Space",
    tag: "wgsl",
    isCode,
    isDeclaration,
    isRead,
    describe,
    write: ({ input, fn }: Read<unknown>, fail) => {
      if (!identifier.test(input.name)) {
        return fail(`give the input ${JSON.stringify(input.name)} a WGSL identifier starting with a letter`)
      }
      if (["count", "rate", "length"].includes(input.name)) {
        return fail(`"${input.name}" is a run's own option: give the input another name`)
      }
      if (input.kind === "neighbors") {
        if (!stepCompute) return fail("use Space.input.neighbors in a Space.compute inside a simulation update")
        const radius = Math.fround(input.radius)
        const squared = Math.fround(radius * radius)
        if (!Number.isFinite(squared) || squared < 2 ** -126) {
          return fail(`give ${input.name} a positive radius whose square is a normal finite f32`)
        }
        if (!(radius > 0)) return fail(`give ${input.name} a positive radius`)
      }
      return `${fn}_${input.name}`
    },
  })
  // What each declaration calls: every declaration listed by its linked name, which the renderer
  // keeps, and which declarations are reached it works out from the code.
  const all = Object.fromEntries(order.map(({ declaration }, i) => [linkedName(i, declaration.name), i]))
  const declarations = order.map(({ declaration, source: wgsl }, i) => ({
    name: declaration.name,
    wgsl,
    uses: Object.fromEntries(Object.entries(all).filter(([, j]) => j < i)),
  }))
  const shapes: Array<Definition["inputs"][number]> = []
  const camera: Array<readonly [string, CameraRole]> = []
  for (const read of reads) {
    if (read.kind === "pass") camera.push([read.name, roles[read.channel]])
    else if (read.kind === "layer") camera.push([read.name, "mask"])
    else {
      const shape = shapeOf(read)
      if (shape !== undefined) shapes.push({ name: read.name, ...shape })
    }
  }
  return {
    blocks: written,
    inputs: reads,
    program: { inputs: shapes, camera, ...(declarations.length ? { declarations, uses: all } : {}) },
    issue,
  }
}
