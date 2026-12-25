import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import type * as Types from "effect/Types"
import type { Uniform } from "@corte/core/Pixels"
import {
  Attribute,
  type Definition,
  numbersOf,
  parseOpaque,
  shapeOf,
  shapeOfWgsl,
  wgslType,
} from "@corte/core/internal/space-engine"
import * as Pass from "./pass.ts"
import type { DistanceBinding } from "./distance-input.ts"
import type { roles } from "./engine/pass.ts"
import { type Computed, isComputed, type Size } from "./computed.ts"
import {
  type Grid,
  type Grids,
  isGrid,
  isGrids,
  isList,
  isMounted,
  type List,
  type Mounted,
  type Picture,
} from "./data.ts"
import {
  type AnyInput,
  type CameraRead,
  type Code,
  type CountedRead,
  type LocalRead,
  type DistanceInput,
  type GridInput,
  type GridsInput,
  type LayerInput,
  link,
  type ListInput,
  type MainRead,
  type NeighborsInput,
  type NeighborRead,
  type PassInput,
  type PictureInput,
} from "./wgsl.ts"

export type Params = Schema.Codec<Readonly<Record<string, Uniform>>, Schema.JsonObject> & {
  readonly fields: Schema.Struct.Fields & Readonly<Record<symbol, never>>
}
/** The parameters of a program that declares none. */
export const noParams = Schema.Struct({})
export type NoParams = typeof noParams
// A GPU program has a fixed layout. An open record or union cannot say which
// keys must be supplied on every call, or what a given key samples.
export type Fixed<I> = string extends keyof I
  ? never
  : true extends Types.IsUnion<I>
    ? never
    : { readonly [K in keyof I]-?: K extends string ? (true extends Types.IsUnion<I[K]> ? never : I[K]) : never }
export type Empty = Record<never, never>
// A material changes at least one stage.
type Staged =
  | { readonly vertex: unknown }
  | { readonly cutout: unknown }
  | { readonly surface: unknown }
  | { readonly composite: unknown }
// Attributes a program may or may not have can't be laid out: once declared, they're given.
type Given<K extends string, A> = keyof A extends never ? Empty : { readonly [P in K]: A }
export type Attributes = Readonly<Record<string, typeof Attribute.Type>>
// A compute run's elements are copies, never a mesh's vertices: only an instance attribute takes one.
export type Columns<A> = {
  readonly [K in keyof A]:
    | Float32Array
    | ReadonlyArray<number>
    | (A[K] extends { readonly step: "instance"; readonly size: infer N extends Size } ? Computed<N> : never)
}
type Sample<A> = { readonly [K in keyof A]: ReadonlyArray<number> }
type Layout<A extends Attributes> = Fixed<A> & {
  readonly [K in keyof A]: true extends Types.IsUnion<A[K]["step"]> | Types.IsUnion<A[K]["size"]> ? never : A[K]
}
export type OutsideExpression<R> = Refuse<R, LocalRead, "use local values in their step or transfer"> &
  Refuse<R, NeighborRead, "use neighbor fields inside their forEach loop">
export type OutsideCompute<R> = Refuse<
  R,
  NeighborsInput<string>,
  "use Space.input.neighbors in a compute inside a simulation update"
>
export type OutsideUpdate<R> = OutsideExpression<R> &
  OutsideCompute<R> &
  Refuse<R, DistanceInput<string>, "Space.input.distance requires a simulation update">
type Target = "material" | "post"

// ---- What a program's values are, from what its code reads

/** The value an input takes. */
export type ValueOf<I> =
  I extends DistanceInput<string>
    ? DistanceBinding
    : I extends GridInput<string, infer D, infer N>
      ? Grid<D, N>
      : I extends GridsInput<string, infer D, infer N>
        ? Grids<D, N>
        : I extends ListInput<string, infer N>
          ? List<N>
          : I extends PictureInput<string>
            ? Picture
            : I extends PassInput<string, infer C>
              ? Pass.Output<(typeof roles)[C]>
              : I extends LayerInput<string>
                ? Pass.Layer
                : never
export type Inputs<R> = { readonly [I in Extract<R, AnyInput> as I["name"]]: ValueOf<I> }
// A name the types can't see, a computed one, would let a value go missing unnoticed.
type Unwritten<R> = R extends AnyInput ? (Empty extends Record<R["name"], 1> ? R["name"] : never) : never
type Clashes<R, All = R> = R extends AnyInput ? Exclude<Extract<All, { readonly name: R["name"] }>, R> : never

/**
 * What a program's values are: each parameter `P`, attribute `A` and input its code reads `R`,
 * by name, in one object, or what's wrong with them.
 */
export type Values<P, R, A> = ValuesWith<P, R, Columns<A>>
/** A program's values, with its attributes' columns `C` already typed. */
export type ValuesWith<P, R, C> = BindInputs<P, R, C, P & Inputs<R> & C>
export type BindInputs<P, R, C, Valid> = [Unwritten<R>] extends [never]
  ? [Clashes<Extract<R, AnyInput>>] extends [never]
    ? (keyof P | keyof C) & keyof Inputs<R> extends never
      ? keyof P & keyof C extends never
        ? Valid
        : { readonly "a parameter and an attribute share a name": keyof P & keyof C }
      : { readonly "a parameter or an attribute shares a name with an input": (keyof P | keyof C) & keyof Inputs<R> }
    : { readonly "two inputs share a name with different shapes": Clashes<Extract<R, AnyInput>> }
  : { readonly 'give each input a name written out, such as "field": a computed name can\'t be checked': Unwritten<R> }
/**
 * What `V` may not hold: the keys `T` doesn't have. Not intersected with `T`, which would compare
 * each picture `V` holds with every kind of picture, through the views it draws.
 */
export type Exact<T, V> = {
  readonly [K in Exclude<keyof V, keyof T>]: `${K & string} isn't a parameter, an attribute or an input of this program`
}
/**
 * A run's values `W` and its own options `O` in one object, or what's wrong: a parameter,
 * attribute or input can't take a name the run keeps for itself.
 */
export type WithRun<W, O> = [Extract<keyof W, keyof O>] extends [never]
  ? W & O
  : {
      readonly '"count", "rate" and "length" are a run\'s own: give the parameter, attribute or input another name': Extract<
        keyof W,
        keyof O
      >
    }
/** The argument `.with` takes: none when the program takes nothing. */
export type Args<W, V> = Empty extends W ? [values?: V & Exact<W, V>] : [values: V & Exact<W, V>]
/** What code reads that only some blocks can, refused with `Why` where it can't. */
export type Refuse<R, Mark, Why extends string> = [Extract<R, Mark>] extends [never]
  ? unknown
  : { readonly [K in Why]: true }

/**
 * A program, ready for `.with`: `T` is what it runs on, `P` its parameters, `R` what its code
 * reads and `A` its attributes.
 *
 * @category models
 */
export interface Program<T extends Target, P, R, A> {
  readonly name: string
  with<const V extends Values<P, R, A>>(...values: Args<Values<P, R, A>, V>): { readonly shader: Call<V, T> }
}

export class Call<B extends Readonly<Record<string, unknown>>, T extends Target = "material"> {
  // Spreading the call discards its identity and bypasses .with's binding checks.
  declare private readonly brand: B
  readonly target: T
  readonly program: Definition
  /** What it reads by position and of a camera, by input name. Its type is the brand's. */
  readonly bindings: Readonly<Record<string, Binding>> | undefined
  readonly params: Readonly<Record<string, Uniform>>
  readonly attributes: Readonly<Record<string, ReadonlyArray<number> | Computed>>
  readonly maxDisplacement: number
  readonly issue: string | undefined

  constructor(
    target: T,
    program: Definition,
    bindings: Readonly<Record<string, Binding>> | undefined,
    params: Readonly<Record<string, Uniform>>,
    attributes: Readonly<Record<string, ReadonlyArray<number> | Computed>>,
    maxDisplacement: number,
    issue: string | undefined,
  ) {
    this.target = target
    this.program = program
    this.bindings = bindings
    this.params = params
    this.attributes = attributes
    this.maxDisplacement = maxDisplacement
    this.issue = issue
  }
}
export const isCall = Schema.is(Schema.instanceOf(Call))

/** What a call gives an input. */
export type Binding = Grid | Grids | List | Pass.Output | Pass.Layer | Picture | Mounted

/** What `.with` is given for a name: a parameter, an attribute's column or an input's value. */
export type GivenValue = DistanceBinding | Uniform | Float32Array | Computed | Binding | undefined
/** What `.with` is given, by name. */
export type GivenValues = Readonly<Record<string, GivenValue>>

/** Whether a binding is a picture as given, not yet mounted. */
export const isPicture = (value: Binding): value is Picture =>
  !isGrid(value) &&
  !isGrids(value) &&
  !isList(value) &&
  !isMounted(value) &&
  !Pass.isOutput(value) &&
  !Pass.isLayer(value)

/**
 * A reusable GPU finish. Pass `.with(values)` to `.material` or `.materials`: its parameters,
 * attributes and inputs, by name, in one object, or nothing when it takes none. Time is an
 * ordinary parameter, sampled by the view. Read each as `params.NAME`, in the WGSL type its schema
 * says: a number is an `f32`, a whole one (`Schema.Int`) an `i32` and one checked by
 * `Schema.isUint32()` a `u32`, every bit of it; a boolean a `bool`, an opaque CSS color a linear
 * `vec3f`, a tuple of two to four of those a vector (`vec3f`, `vec2i`, `vec4<bool>`), and two to
 * four tuples of two to four numbers a matrix, a tuple a column (`Space.Matrix` is a `mat4x4f`).
 *
 * Write each block with `Space.wgsl`. What a block interpolates is what the shader reads: a grid,
 * a list or a picture from a `Space.input`, a camera from `Space.input.pass`, and shared
 * declarations from `Space.declare`, whose reads count too. `.with` takes a value for each input,
 * by its name. A read past a list's end fails the frame, naming the list; a vertex block can't
 * read a list.
 *
 * Declare up to four `attributes` with `step` ("instance" or "vertex") and `size` (1–4 floats),
 * and give each a packed numeric array, a Float32Array or, for an instance attribute, a
 * `Space.compute` output of the same size, which stays on the GPU. Read `attributes.NAME` in any
 * block or in `maxDisplacement(params, attributes)`. Vertex rows follow the original mesh
 * positions and interpolate across the triangle. Instance rows follow the nearest placements,
 * including invisible copies and other variants. Outside a batch, give a single row.
 *
 * In `vertex: { wgsl, maxDisplacement }`, edit `vertex.position`, `normal` and `tangent` in local
 * space after skinning, and give a conservative `maxDisplacement` in local units for fitting depth
 * and shadows. Both color and shadow passes run this block and `cutout`, which can discard
 * fragments. The `surface` block edits linear `surface.color`, `emission`, world-space `normal`,
 * `roughness` and `metalness` before lighting. All fragment blocks read `input.uv`, `tint`,
 * `localPosition`, `worldPosition` and `worldNormal`. Both `surface` and `composite` read
 * `input.viewDirection` toward the camera, `input.screenUV` (top left is zero), `input.screenSize`
 * (raster width and height in pixels as a `vec2f`) and `input.depth` (forward distance), and only
 * they can read a camera.
 *
 * In `composite: { alpha, wgsl }`, edit `pixel` after lighting and before fog. With
 * `alpha: "preserve"` it is linear RGB (`vec3f`). Depth and casting stay as the material
 * specifies. With `alpha: "blend"` it is straight linear RGBA (`vec4f`), starting at alpha 1. Mesh
 * coverage and material and instance opacity multiply the alpha you write. Blended surfaces are
 * sorted back to front, write no solid depth and only cast shadows with `.shadow(true)`. Only
 * `composite` reads `input.shadow`, the fraction of diffuse illumination blocked by shadows from
 * the sun, spots and point lights, from 0 to 1.
 *
 * `corte frame --json` lists the shaders a frame draws with under `shaders`: each surface's
 * program, the values and pictures it was given, and its `attributes` with their first row or the
 * compute output they read.
 *
 * ```ts
 * import { Space } from "corte-video"
 * import { Schema } from "effect"
 *
 * const Rim = Space.shader("Rim", {
 *   params: Schema.Struct({ gain: Schema.Finite }),
 *   surface: Space.wgsl`surface.emission += vec3f(params.gain * (1.0 - abs(dot(surface.normal, input.viewDirection))));`,
 * })
 * export const globe = Space.tags.sphere.material(Rim.with({ gain: 2 }))
 * ```
 *
 * @also custom material
 * @category constructors
 */
export const shader = <
  S extends Params = NoParams,
  const A extends Attributes = Empty,
  VR = never,
  CR = never,
  SR = never,
  KR = never,
>(
  name: string,
  options: {
    readonly params?: S & { readonly Type: { readonly [K in keyof S["fields"]]-?: Uniform } }
    readonly attributes?: A & Layout<A>
    readonly vertex?: {
      readonly wgsl: Code<VR> &
        Refuse<VR, CameraRead, "a vertex block runs before any camera draws: read the camera in surface or composite"> &
        Refuse<
          VR,
          CountedRead,
          "a vertex block can't count a read past the end of a list or collection of grids: read it in surface"
        >
      readonly maxDisplacement: (params: S["Type"], attributes: Sample<NoInfer<A>>) => number
    }
    readonly cutout?: Code<CR> &
      Refuse<
        CR,
        CameraRead,
        "a cutout runs in shadows too, before any camera draws: read the camera in surface or composite"
      >
    readonly surface?: Code<SR>
    readonly composite?: { readonly alpha: "preserve" | "blend"; readonly wgsl: Code<KR> }
  } & OutsideUpdate<VR | CR | SR | KR> &
    Refuse<VR | CR | SR | KR, MainRead, "a material can't read the main camera it's drawn in: read a Space.pass"> &
    NoInfer<Given<"attributes", A>> &
    Staged,
): Program<"material", S["~type.make.in"], VR | CR | SR | KR, A> =>
  make<"material", S["~type.make.in"], VR | CR | SR | KR, A>(
    name,
    "material",
    options.params ?? noParams,
    options.attributes,
    {
      vertex: options.vertex?.wgsl,
      cutout: options.cutout,
      surface: options.surface,
      composite: options.composite?.wgsl,
    },
    { vertex: options.vertex, composite: options.composite },
  )

/**
 * A full-screen effect for `world.post(...effects)`. Effects run in order on the main camera at
 * each shutter sample, after outlines and transparent surfaces and before rays, focus, bloom and
 * tone mapping. Its `wgsl` block, written with `Space.wgsl`, edits `pixel`, the previous image's
 * straight linear RGBA (`vec4f`). Read `input.screenUV` from the top left and `input.screenSize` in
 * pixels. Supply time explicitly in `params`. Pass `.with(values)` to `.post`.
 *
 * `colorAt(uv)` filters the previous image linearly. `depthAt(uv)` gives `.hit` and `.distance`
 * along the camera's forward axis in world units. `normalAt(uv)` gives view-space XYZ, zero on a
 * miss. `${hero.sample}(uv)`, for a `Space.input.layer`, is 1 where that layer is the nearest
 * solid. Geometry reads use the nearest pixel. Camera reads clamp at the edge. It reads grids,
 * lists, pictures and other cameras' passes as `Space.shader` does, except a mirror needs an
 * explicit plane. Use a distinct name for each program.
 * `corte frame --json` lists the effects with the surface shaders under `shaders`, in the order
 * they run, at `post[0]`, `post[1]` and so on.
 *
 * ```ts
 * import { Space } from "corte-video"
 * import { Schema } from "effect"
 *
 * const subject = Space.input.layer("subject")
 * const Isolate = Space.post("Isolate", {
 *   params: Schema.Struct({ gain: Schema.Finite }),
 *   wgsl: Space.wgsl`pixel = vec4f(pixel.rgb * mix(params.gain, 1.0, ${subject.sample}(input.screenUV)), pixel.a);`,
 * })
 * const hero = Space.layer("Bottle")
 * export const shot = Space.tags.world
 *   .camera({ position: [0, 0, 5], projection: { kind: "perspective", fov: 40 } })
 *   .post(Isolate.with({ gain: 0.2, subject: hero }))
 *   .children(Space.tags.box.material({ layer: hero }))
 * ```
 * @category constructors
 */
export const post = <S extends Params = NoParams, R = never>(
  name: string,
  options: {
    readonly params?: S & { readonly Type: { readonly [K in keyof S["fields"]]-?: Uniform } }
    readonly wgsl: Code<R> & OutsideUpdate<R>
    readonly attributes?: never
  },
): Program<"post", S["~type.make.in"], R, Empty> =>
  make<"post", S["~type.make.in"], R, Empty>(
    name,
    "post",
    options.params ?? noParams,
    undefined,
    { post: options.wgsl },
    {},
  )

const isAttribute = Schema.is(Attribute)

/** What is wrong with a program's parameter values, if anything: the schema's verdict, then the GPU's. */
export const paramsIssue = (
  params: ReadonlyArray<readonly [string, string]>,
  values: Readonly<Record<string, Uniform>>,
  encode: (input: unknown) => Result.Result<unknown, Schema.SchemaError>,
) => {
  const verified = encode(values)
  if (Result.isFailure(verified)) return verified.failure.message
  for (const [key, type] of params) {
    const shape = shapeOfWgsl(type)
    const value = values[key]
    if (shape === undefined || value === undefined) {
      return `Give "${key}" a number, a whole number, a boolean, an opaque color, a tuple of two to four of one of those, or a matrix: two to four columns of two to four numbers`
    }
    if (typeof value === "string") {
      if (!parseOpaque(value)) return `Give "${key}" an opaque CSS color`
      continue
    }
    const numbers = numbersOf(shape, value)
    if (typeof numbers === "string") return `"${key}": ${numbers}`
  }
  return undefined
}
const packed = Schema.is(Schema.Union([Schema.instanceOf(Float32Array), Schema.Array(Schema.Finite)]))
const complete = (
  layout: ReadonlyArray<{ readonly name: string }>,
  data: Readonly<Record<string, ReadonlyArray<number>>>,
) => layout.every(({ name }) => Object.hasOwn(data, name))

/** Grids, lists and pictures a program reads at most: each takes a header of the call's values. */
export const maxInputs = 8

/** The parameters a schema declares, by name and the WGSL type each is read as, empty for none. */
export const paramsOf = (params: Params): ReadonlyArray<readonly [string, string]> =>
  Object.entries(params.fields).map(([key, field]): readonly [string, string] => {
    const shape = shapeOf(field.ast)
    return [key, shape === undefined ? "" : wgslType(shape)]
  })

/**
 * What's wrong with the value given an input, if anything. `numbers` says the program reads only
 * numbers: a compute run or a simulation, which run before any picture or camera is drawn.
 */
export const inputIssue = (input: AnyInput, value: unknown, numbers: boolean): string | undefined => {
  const name = input.name
  if (value === undefined) return `Give ${name}: ${describe(input)}`
  switch (input.kind) {
    case "neighbors":
      return "bind Space.input.neighbors to a position column in a step compute"
    case "distance":
      return "Space.input.distance requires a simulation update"
    case "grid": {
      if (!isGrid(value)) return `Give ${name} a Space.grid of ${input.dimensions} dimensions`
      if (value.issue !== undefined) return `${name}: ${value.issue}`
      return value.dimensions === input.dimensions && value.size === input.size
        ? undefined
        : `${name} reads a grid of ${input.dimensions} dimensions and ${input.size} floats a cell, and is given one of ${value.dimensions} and ${value.size}`
    }
    case "grids": {
      if (!isGrids(value)) return `Give ${name} a Space.grids of grids of ${input.dimensions} dimensions`
      if (value.issue !== undefined) return `${name}: ${value.issue}`
      const wrong = value.grids.find((one) => one.dimensions !== input.dimensions || one.size !== input.size)
      return wrong === undefined
        ? undefined
        : `${name} reads grids of ${input.dimensions} dimensions and ${input.size} floats a cell, and is given one of ${wrong.dimensions} and ${wrong.size}`
    }
    case "list": {
      if (!isList(value)) return `Give ${name} a Space.list of ${input.size} floats an entry`
      if (value.issue !== undefined) return `${name}: ${value.issue}`
      return value.size === input.size
        ? undefined
        : `${name} reads ${input.size} floats an entry, and its list holds ${value.size}`
    }
    case "picture":
      if (numbers) return `${name} reads a picture: a compute run or a simulation reads grids of numbers`
      return isGrid(value) || isGrids(value) || isList(value) || Pass.isOutput(value) || Pass.isLayer(value)
        ? `Give ${name} a picture: pixels, an image file or a drawing`
        : undefined
    case "pass":
      if (numbers) return `${name} reads a camera, and a compute run or a simulation runs before any camera draws`
      return Pass.isOutput(value) && value.channel === input.channel
        ? undefined
        : `Give ${name} a Space.pass's ${input.channel}: ${input.channel === "mask" ? "pass.mask(layer)" : `pass.${input.channel}`}`
    case "layer":
      if (numbers) return `${name} reads the main camera, which a compute run or a simulation runs before`
      return Pass.isLayer(value) ? undefined : `Give ${name} a Space.layer`
  }
}

const describe = (input: AnyInput) => {
  switch (input.kind) {
    case "neighbors":
      return "a step column of 3D positions"
    case "distance":
      return "a distance field for a simulation update"
    case "grid":
      return `a Space.grid of ${input.dimensions} dimensions and ${input.size} floats a cell`
    case "grids":
      return `a Space.grids of ${input.dimensions} dimensions and ${input.size} floats a cell`
    case "list":
      return `a Space.list of ${input.size} floats an entry`
    case "picture":
      return "a picture"
    case "pass":
      return `a Space.pass's ${input.channel}`
    case "layer":
      return "a Space.layer"
  }
}

/** What's wrong with the keys of `given`, if any isn't a parameter, an attribute or an input. */
export const extraIssue = <G>(program: string, given: Readonly<Record<string, G>>, known: ReadonlyArray<string>) => {
  const extra = Object.keys(given).find((key) => !known.includes(key))
  return extra === undefined ? undefined : `${extra} isn't a parameter, an attribute or an input of ${program}`
}

/** Whether a value is one a call keeps for an input; a picture is any object a material's texture takes. */
export const isBinding = (value: unknown): value is Binding => typeof value === "object" && value !== null

const make = <T extends Target, P, R, A>(
  name: string,
  target: T,
  paramsSchema: Params,
  attributeLayout: Attributes | undefined,
  blocks: Readonly<Record<string, Code<unknown> | undefined>>,
  stages: {
    // Method syntax: a film's maxDisplacement reads its own parameters' type, which `.with` makes.
    readonly vertex?:
      | {
          maxDisplacement(
            params: Readonly<Record<string, Uniform>>,
            attributes: Readonly<Record<string, ReadonlyArray<number>>>,
          ): number
        }
      | undefined
    readonly composite?: { readonly alpha: "preserve" | "blend" } | undefined
  },
): Program<T, P, R, A> => {
  const linked = link(name, blocks)
  const params = paramsOf(paramsSchema)
  const attributes = Object.entries(attributeLayout ?? {}).map(([key, spec]) => ({ ...spec, name: key }))
  const program: Definition = {
    name,
    params,
    ...linked.program,
    ...(attributes.length ? { attributes } : {}),
    ...(linked.blocks["post"] === undefined ? {} : { post: linked.blocks["post"] }),
    ...(linked.blocks["vertex"] === undefined ? {} : { vertex: linked.blocks["vertex"] }),
    ...(linked.blocks["surface"] === undefined ? {} : { surface: linked.blocks["surface"] }),
    ...(linked.blocks["composite"] === undefined || stages.composite === undefined
      ? {}
      : { composite: { alpha: stages.composite.alpha, wgsl: linked.blocks["composite"] } }),
    ...(linked.blocks["cutout"] === undefined ? {} : { cutout: linked.blocks["cutout"] }),
  }
  const known = [
    ...params.map(([key]) => key),
    ...attributes.map((field) => field.name),
    ...linked.inputs.map((input) => input.name),
  ]
  const invalidName = [...attributes.map((field) => field.name), ...params.map(([key]) => key)].find(
    (key) => !/^[A-Za-z][A-Za-z0-9_]*$/.test(key),
  )
  const shared = known.find((key, i) => known.indexOf(key) !== i)
  const encode = Schema.encodeUnknownResult(paramsSchema)
  const shape = !name.trim()
    ? "Give the shader a name"
    : linked.issue !== undefined
      ? linked.issue
      : invalidName !== undefined
        ? `Give "${invalidName}" a WGSL identifier starting with a letter`
        : shared !== undefined
          ? `${shared} names two things: give each parameter, attribute and input its own name`
          : Object.values(blocks).every((block) => block === undefined)
            ? "Give the program a block: vertex, cutout, surface or composite"
            : linked.inputs.length - program.camera.length > maxInputs
              ? `read up to ${maxInputs} grids, lists and pictures`
              : target === "material" && linked.inputs.some((input) => input.kind === "layer")
                ? "a material can't read the main camera it's drawn in: read a Space.pass"
                : attributes.length > 4
                  ? "Use up to four attributes per material shader"
                  : undefined
  const check = (
    values: Readonly<Record<string, Uniform>>,
    given: GivenValues,
    data: Record<string, ReadonlyArray<number> | Computed>,
    kept: Record<string, Binding>,
  ) => {
    if (shape !== undefined) return shape
    const extra = extraIssue(name, given, known)
    if (extra !== undefined) return extra
    const wrong = paramsIssue(params, values, encode)
    if (wrong !== undefined) return wrong
    for (const attribute of attributes) {
      const key = attribute.name
      if (!isAttribute(attribute)) return "Give " + key + " a vertex or instance step and size 1 to 4"
      const column = given[key]
      if (isComputed(column)) {
        if (attribute.step === "vertex") {
          return `Attribute ${key} is read a vertex at a time, and ${column.label} is computed a copy at a time: give it as an instance attribute, or move the vertices in the vertex block`
        }
        if (column.size !== attribute.size) {
          return `Attribute ${key} takes ${attribute.size} floats per ${attribute.step}, and ${column.label} gives ${column.size}`
        }
        if (column.issue !== undefined) return column.issue
        data[key] = column
        continue
      }
      if (!packed(column)) return "Supply a packed numeric array or a Space.compute output for attribute " + key
      if (column.length % attribute.size !== 0) {
        return `Attribute ${key} needs ${attribute.size} floats per ${attribute.step}, got ${column.length} floats`
      }
      const numbers = Array.from(column, Math.fround)
      if (!numbers.every(Number.isFinite)) return "Give attribute " + key + " finite GPU values"
      data[key] = Object.freeze(numbers)
    }
    for (const input of linked.inputs) {
      const value = given[input.name]
      const issue = inputIssue(input, value, false)
      if (issue !== undefined) return issue
      if (isBinding(value)) kept[input.name] = value
    }
    return undefined
  }
  const displace = stages.vertex
  function withValues<const V extends Values<P, R, A>>(...values: Args<Values<P, R, A>, V>) {
    const given: GivenValues = values[0] ?? {}
    const paramValues = Object.fromEntries(params.flatMap(([key]) => (key in given ? [[key, given[key]]] : [])))
    const made = paramsSchema.make(paramValues, { disableChecks: true })
    const data: Record<string, ReadonlyArray<number> | Computed> = {}
    const kept: Record<string, Binding> = {}
    const checked = check(made, given, data, kept)
    Object.freeze(data)
    // A computed attribute's numbers are on the GPU: maxDisplacement reads its two corners.
    const corners: Record<string, ReadonlyArray<number>> = {}
    const unbounded = Object.entries(data).find(([key, column]) => {
      if (!isComputed(column)) {
        corners[key] = column
        return false
      }
      if (column.bounds !== undefined) corners[key] = [...column.bounds.low, ...column.bounds.high]
      return column.bounds === undefined
    })
    const issue =
      checked ??
      (displace !== undefined && unbounded !== undefined
        ? `${isComputed(unbounded[1]) ? unbounded[1].label : unbounded[0]} moves vertices from the GPU: declare bounds for it in its Space.compute outputs, so maxDisplacement can read them`
        : undefined)
    const extent =
      issue === undefined && complete(attributes, corners) ? (displace?.maxDisplacement(made, corners) ?? 0) : 0
    return {
      shader: new Call<V, T>(
        target,
        program,
        issue === undefined ? kept : undefined,
        made,
        data,
        extent,
        issue ??
          (Number.isFinite(Math.fround(extent)) && extent >= 0
            ? undefined
            : "maxDisplacement must be finite and non-negative"),
      ),
    }
  }
  return { name, with: withValues }
}

// Raw shader channels share the same GPU upload and sampling path as normal maps.
export const mapRole = (read: "color" | "data") => (read === "data" ? "normalMap" : "texture")

export const sameProgram = (a: Definition, b: Definition) => a === b || JSON.stringify(a) === JSON.stringify(b)
