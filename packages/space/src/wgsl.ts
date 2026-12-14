import * as Schema from "effect/Schema"
import type { CameraRole, Definition, InputShape } from "@corte/core/internal/space-engine"
import type { Size } from "./computed.ts"
import type { Edge } from "./data.ts"

// What a GPU program reads and the WGSL it's written in. Code is a tagged template: what it
// interpolates decides what the program needs, in the types and when it's built. An input is made
// once, named; its reads interpolate as the functions corte gives the program for it. A shared
// declaration interpolates as its name, and the program gets it once, under a name of its own.

const NeedsId: unique symbol = Symbol.for("corte/Space/Needs")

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
  readonly fn: "sample" | "load" | "cells" | "count"

  constructor(input: AnyInput, fn: "sample" | "load" | "cells" | "count") {
    this.input = input
    this.fn = fn
  }
}

/**
 * A grid of numbers a program reads: `${field.sample}(p)` between cells at a point of its box,
 * `${field.load}(cell)` one cell, `${field.cells}()` the cells on each axis. Past its box it reads
 * as its `edge` says. Give it a `Space.grid` of its dimensions and size.
 *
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
 * at a point of its own box, `${obstacles.count}()` how many. Past its box each reads as its `edge`
 * says. Give it a `Space.grids`.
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
  readonly count: Read<GridsInput<K, D, N>>

  constructor(name: K, dimensions: D, size: N, edge: Edge) {
    this.name = name
    this.dimensions = dimensions
    this.size = size
    this.edge = edge
    this.sample = new Read(this, "sample")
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

/** Any input. */
export type AnyInput =
  | GridInput<string, 1 | 2 | 3, Size>
  | GridsInput<string, 1 | 2 | 3, Size>
  | ListInput<string, Size>
  | PictureInput<string>
  | PassInput<string, Channel>
  | LayerInput<string>

/** A grid of numbers of 1 to 3 dimensions, `size` floats a cell (1 by default), clamped past its box unless `edge` says. */
function grid<const K extends string, const D extends 1 | 2 | 3>(
  name: K,
  shape: { readonly dimensions: D; readonly edge?: Edge },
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
  shape: { readonly dimensions: D; readonly edge?: Edge },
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
 * @category constructors
 */
export const input = {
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

export const isCode = Schema.is(Schema.instanceOf(Code))
export const isDeclaration = Schema.is(Schema.instanceOf(Declaration))
const isRead = Schema.is(Schema.instanceOf(Read))
const isHoles = (hole: Hole): hole is ReadonlyArray<HolePiece> => Array.isArray(hole)

/**
 * WGSL a program runs, as a tagged template: a block's statements, or a fragment of them. It
 * interpolates an input's reads (`${field.sample}(p)`), shared declarations (`${bounce}(p, v)`),
 * other code, WGSL text as written, arrays of them, and `false`, `null` or `undefined`, which add
 * nothing. What it
 * interpolates, nested code and declarations included, is what the program needs: `.with` takes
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

// A template's text, as written: an escape WGSL doesn't have stays as it is.
const cooked = (strings: TemplateStringsArray) => strings.map((text, i) => text ?? strings.raw[i] ?? "")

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
  ...holes: Holes<V> & ReadonlyArray<Hole>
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

/** A declaration's name in the module, as the renderer links it. */
const linkedName = (index: number, name: string) => `film_own_${index}_${name}`

const roles: Readonly<Record<Channel, CameraRole>> = {
  color: "passColor",
  depth: "passDepth",
  normal: "passNormal",
  mask: "passMask",
}

/** The shape the renderer reads an input as. */
const shapeOf = (input: AnyInput): InputShape | undefined => {
  switch (input.kind) {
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
export const link = (program: string, blocks: Readonly<Record<string, Code<unknown> | undefined>>): Linked => {
  const order: Array<{ readonly declaration: Declaration<unknown>; wgsl: string; uses: Record<string, number> }> = []
  const index = new Map<Declaration<unknown>, number>()
  const inputs = new Map<string, AnyInput>()
  let issue: string | undefined
  const fail = (message: string) => {
    issue ??= `${program}: ${message}`
    return ""
  }
  const holeText = (
    hole: Hole,
    next: string,
    uses: Record<string, number>,
    visiting: Set<Declaration<unknown>>,
  ): string => {
    if (hole === false || hole === null || hole === undefined) return ""
    if (typeof hole === "string") return hole
    if (isHoles(hole)) return hole.map((item) => holeText(item, "", uses, visiting)).join("\n")
    if (isRead(hole)) {
      const { input } = hole
      if (!identifier.test(input.name)) {
        return fail(`give the input ${JSON.stringify(input.name)} a WGSL identifier starting with a letter`)
      }
      if (["count", "rate", "length"].includes(input.name)) {
        return fail(`"${input.name}" is a run's own option: give the input another name`)
      }
      const known = inputs.get(input.name)
      if (known === undefined) inputs.set(input.name, input)
      else if (known !== input) {
        return fail(
          `two inputs are named ${input.name}: ${describe(known)} and ${describe(input)}. Give each its own name, or interpolate the same Space.input`,
        )
      }
      return `${hole.fn}_${input.name}`
    }
    if (isDeclaration(hole)) {
      if (hole.issue !== undefined) return fail(hole.issue)
      return linkedName(declare(hole, visiting), hole.name)
    }
    if (isCode(hole)) {
      if (/^\s*\(/.test(next)) return fail("a block isn't a function: declare what you call with Space.declare")
      return text(hole, uses, visiting)
    }
    return fail("interpolate an input's read, Space.wgsl code, a Space.declare declaration or WGSL text")
  }
  const text = (code: Code<unknown>, uses: Record<string, number>, visiting: Set<Declaration<unknown>>) => {
    let out = code.strings[0] ?? ""
    code.holes.forEach((hole, i) => {
      const after = code.strings[i + 1] ?? ""
      out += holeText(hole, after, uses, visiting) + after
    })
    return out
  }
  // A declaration once, after the ones it reaches, by identity.
  const declare = (declaration: Declaration<unknown>, visiting: Set<Declaration<unknown>>): number => {
    const known = index.get(declaration)
    if (known !== undefined) return known
    if (visiting.has(declaration)) {
      fail(`${declaration.name} reaches itself: WGSL functions can't recurse`)
      return 0
    }
    const uses: Record<string, number> = {}
    const wgsl = text(declaration.code, uses, new Set([...visiting, declaration]))
    const at = order.length
    index.set(declaration, at)
    order.push({ declaration, wgsl, uses })
    return at
  }
  const programUses: Record<string, number> = {}
  const written: Record<string, string> = {}
  for (const [stage, code] of Object.entries(blocks)) {
    if (code === undefined) continue
    if (isDeclaration(code)) {
      fail(
        `${stage} takes a block's statements, and ${code.name || "this"} is a declaration: call it from a Space.wgsl block`,
      )
      continue
    }
    if (!isCode(code)) {
      fail(`write ${stage} with Space.wgsl\`...\`, so the inputs it reads are checked`)
      continue
    }
    written[stage] = text(code, programUses, new Set())
  }
  // What each declaration calls: every declaration listed by its linked name, which the renderer
  // keeps, and which declarations are reached it works out from the code.
  const all = Object.fromEntries(order.map(({ declaration }, i) => [linkedName(i, declaration.name), i]))
  const declarations = order.map(({ declaration, wgsl }, i) => ({
    name: declaration.name,
    wgsl,
    uses: Object.fromEntries(Object.entries(all).filter(([, j]) => j < i)),
  }))
  const reads = [...inputs.values()]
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
