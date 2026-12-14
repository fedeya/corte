import * as Result from "effect/Result"
import * as Struct from "effect/Struct"
import * as Schema from "effect/Schema"
import type * as Types from "effect/Types"
import type { Uniform } from "@corte/core/Pixels"
import { Attribute, type Definition, components, parseOpaque } from "@corte/core/internal/space-engine"
import type { Paint } from "./vocabulary.ts"
import * as Pass from "./pass.ts"
import { type Computed, isComputed, type Size } from "./computed.ts"

type SurfaceMap = NonNullable<Paint<unknown>["texture"]>

export type Params = Schema.Codec<Readonly<Record<string, Uniform>>, Schema.JsonObject> & {
  readonly fields: Schema.Struct.Fields & Readonly<Record<symbol, never>>
}
type Roles = Definition["roles"]
type Inputs<I extends Roles> = {
  readonly [K in keyof I]: I[K] extends Pass.Role ? Pass.Output<I[K]> : I[K] extends "mask" ? Pass.Layer : SurfaceMap
}
// A GPU program has a fixed layout. An open record or union cannot say which
// keys must be supplied on every call, or what a given key samples.
export type Fixed<I> = string extends keyof I
  ? never
  : true extends Types.IsUnion<I>
    ? never
    : { readonly [K in keyof I]-?: K extends string ? (true extends Types.IsUnion<I[K]> ? never : I[K]) : never }
export type Empty = Record<never, never>
type Given<K extends string, A> = keyof A extends never ? Empty : { readonly [P in K]: A }
type Attributes = Readonly<Record<string, typeof Attribute.Type>>
// A compute run's elements are copies, never a mesh's vertices: only an instance attribute takes one.
type Columns<A> = {
  readonly [K in keyof A]:
    | Float32Array
    | ReadonlyArray<number>
    | (A[K] extends { readonly step: "instance"; readonly size: infer N extends Size } ? Computed<N> : never)
}
type Sample<A> = { readonly [K in keyof A]: ReadonlyArray<number> }
type Layout<A extends Attributes> = Fixed<A> & {
  readonly [K in keyof A]: true extends Types.IsUnion<A[K]["step"]> | Types.IsUnion<A[K]["size"]> ? never : A[K]
}
type Options<S extends Params, I extends Roles> = {
  readonly params: S & { readonly Type: { readonly [K in keyof S["fields"]]-?: Uniform } }
  readonly inputs?: I & Fixed<I>
  readonly uses?: Uses
}
type Target = "material" | "post"
type Vertex<P, A> = { readonly wgsl: string; readonly maxDisplacement: (params: P, attributes: Sample<A>) => number }
type Composite = NonNullable<Definition["composite"]>
type CameraStage = { readonly surface: string } | { readonly composite: Composite }
type Stages<P, A> = {
  readonly vertex?: Vertex<P, A>
  readonly cutout?: string
  readonly surface?: string
  readonly composite?: Composite
} & (CameraStage | { readonly vertex: Vertex<P, A> } | { readonly cutout: string })

export class Call<B extends Readonly<Record<string, unknown>>, T extends Target = "material"> {
  // Spreading the call discards its identity and bypasses .with's binding checks.
  declare private readonly brand: B
  readonly target: T
  readonly program: Definition
  readonly bindings: B | undefined
  readonly params: Readonly<Record<string, Uniform>>
  readonly attributes: Readonly<Record<string, ReadonlyArray<number> | Computed>>
  readonly maxDisplacement: number
  readonly issue: string | undefined

  constructor(
    target: T,
    program: Definition,
    bindings: B | undefined,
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

const WgslTypeId: unique symbol = Symbol.for("corte/Space/Wgsl")

/**
 * One WGSL declaration programs can share: a `fn`, `struct`, `const` or `alias`, made with
 * `Space.wgsl`. `name` is the one its source declares.
 *
 * @category models
 */
export interface Wgsl {
  readonly [WgslTypeId]: typeof WgslTypeId
  readonly name: string
}

/**
 * What a program or a declaration calls, by the name its code calls it. With a shorthand
 * property the name is the variable's: `uses: { noise }`.
 *
 * @category models
 */
export type Uses = Readonly<Record<string, Wgsl>>

class Declaration implements Wgsl {
  readonly [WgslTypeId]: typeof WgslTypeId = WgslTypeId
  readonly name: string
  readonly wgsl: string
  readonly uses: Uses
  readonly issue: string | undefined

  constructor(name: string, wgsl: string, uses: Uses, issue: string | undefined) {
    this.name = name
    this.wgsl = wgsl
    this.uses = uses
    this.issue = issue
  }
}
const isDeclaration = Schema.is(Schema.instanceOf(Declaration))

// Blocks run inside functions whose own variables and helpers carry these names.
const blockNames = new Set(["input", "original", "params", "attributes", "vertex", "surface", "pixel"])
const readings = new Set(["colorAt", "depthAt", "normalAt"])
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
  const which = `Space.wgsl("${start}${start.length < source.trim().length ? "…" : ""}")`
  const other = words.find((word) => refused.has(word))
  if (other !== undefined) {
    return {
      issue: `${which} declares a ${other}. Declare a fn, struct, const or alias, and pass values through params and pictures through inputs`,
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
          ? `${which} declares nothing. Start it with one fn, struct, const or alias`
          : `${which} declares ${names.join(", ")}. Give each its own Space.wgsl and list what it calls in uses`,
    }
  }
  return { name }
}

// A name code calls a declaration by, checked where it is listed.
const key = (name: string, where: string) =>
  !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || name.startsWith("__")
    ? `${where}: give ${JSON.stringify(name)} a WGSL identifier`
    : blockNames.has(name)
      ? `${where}: ${name} is a variable of every block. Call the declaration by another name`
      : readings.has(name) || name.startsWith("sample_")
        ? `${where}: corte gives blocks ${name}. Call the declaration by another name`
        : /^film/i.test(name)
          ? `${where}: names starting with film are corte's. Call the declaration by another name than ${name}`
          : undefined

/**
 * A WGSL function, struct, constant or alias that `Space.shader` and `Space.post` programs
 * share. A program lists it in `uses` under the name its blocks call it by, and a declaration
 * lists the declarations it calls in its own `uses` the same way. Code sees only what it lists.
 *
 * Each declaration gets a name of its own in the compiled program, so two with one name, or a
 * name corte uses, never collide, and the name it is called by can differ from the one its
 * source declares: `uses: { grain: hash }`. A program receives each declaration once, however
 * many paths lead to it, and each compiled stage only the declarations its blocks reach, so an
 * unused one adds no work.
 *
 * A function reads only its arguments: pass it `params`, `input` and positions. It takes the
 * limits of the block that calls it: `discard` belongs in a cutout, derivatives such as `dpdx`
 * in fragment blocks, and a camera input where the block may sample one. Compile errors name
 * the declaration and its line.
 *
 * ```ts
 * import { Space } from "corte-video"
 * import { Schema } from "effect"
 *
 * const hash = Space.wgsl(`fn hash(cell: vec3i, seed: u32) -> f32 {
 *   let h = (bitcast<vec3u>(cell) * vec3u(1597334673u, 3812015801u, 2798796415u));
 *   return f32(((h.x ^ h.y ^ h.z ^ seed) * 747796405u) >> 8u) / 16777216.0;
 * }`)
 * const cells = Space.wgsl(`fn cells(p: vec3f, seed: u32) -> f32 {
 *   return hash(vec3i(floor(p)), seed);
 * }`, { uses: { hash } })
 *
 * const Speckle = Space.shader("Speckle", {
 *   params: Schema.Struct({ seed: Schema.Int }),
 *   uses: { cells },
 *   surface: "surface.roughness = mix(0.2, 0.9, cells(input.worldPosition * 8.0, u32(params.seed)));",
 * })
 * export const ball = Space.tags.sphere.material(Speckle.with({ seed: 3 }))
 * ```
 * @category constructors
 */
export const wgsl = (source: string, options: { readonly uses?: Uses } = {}): Wgsl => {
  const uses = options.uses ?? {}
  const found = declared(source)
  const name = "name" in found ? found.name : ""
  const issue =
    "issue" in found
      ? found.issue
      : Object.entries(uses).reduce<string | undefined>(
          (problem, [called, value]) =>
            problem ??
            (isDeclaration(value)
              ? called === name
                ? `${name} calls ${called} in uses, the name it declares. Call it by another name`
                : key(called, `${name}'s uses`)
              : `${name}'s uses.${called} isn't a Space.wgsl value`),
          undefined,
        )
  return new Declaration(name, source, uses, issue)
}

type Linked = {
  readonly declarations: ReadonlyArray<{
    readonly name: string
    readonly wgsl: string
    readonly uses: Readonly<Record<string, number>>
  }>
  readonly uses: Readonly<Record<string, number>>
}

// Dependencies first, each declaration once, by identity: two declarations with
// one name are two declarations.
const link = (uses: Uses | undefined): Linked | { readonly issue: string } => {
  const order: Array<Declaration> = []
  const index = new Map<Declaration, number>()
  const visit = (value: unknown, where: string): string | undefined => {
    if (!isDeclaration(value)) return `${where} isn't a Space.wgsl value`
    if (index.has(value)) return undefined
    if (value.issue !== undefined) return value.issue
    for (const [called, dependency] of Object.entries(value.uses)) {
      const problem = visit(dependency, `${value.name}'s uses.${called}`)
      if (problem !== undefined) return problem
    }
    index.set(value, order.length)
    order.push(value)
    return undefined
  }
  const positions = (record: Uses) =>
    Object.fromEntries(
      Object.entries(record).flatMap(([called, value]) => {
        const at = isDeclaration(value) ? index.get(value) : undefined
        return at === undefined ? [] : [[called, at] as const]
      }),
    )
  for (const [called, value] of Object.entries(uses ?? {})) {
    const problem = key(called, "uses") ?? visit(value, `uses.${called}`)
    if (problem !== undefined) return { issue: problem }
  }
  return {
    declarations: order.map(({ name, wgsl, uses }) => ({ name, wgsl, uses: positions(uses) })),
    uses: positions(uses ?? {}),
  }
}

// The schema fixes the GPU layout once. Each .with supplies just one sample's values.
/**
 * A reusable GPU finish. Bind its schema values and named pictures with `.with` and pass that
 * paint to `.material` or `.materials`. Time is an ordinary parameter, sampled by the view.
 * Numbers, tuples of two to four numbers and opaque CSS colors become WGSL floats, vectors
 * and linear RGB. Texture roles are "color" for linearized pictures and "data" for raw channels.
 *
 * Declare up to four `attributes` with `step` ("instance" or "vertex") and `size` (1–4 floats).
 * Supply packed numeric arrays or Float32Arrays alongside textures in the second argument
 * to `.with`, or for an instance attribute the output of a `Space.compute` run of the same size,
 * which stays on the GPU. Each call snapshots its values. Read `attributes.NAME` in any stage or in
 * `maxDisplacement(params, attributes)`. Vertex rows follow the original mesh positions and
 * interpolate across the triangle. Instance rows follow the nearest placements, including
 * invisible copies and other variants. Outside a batch, give a single row.
 *
 * In `vertex.wgsl`, edit `vertex.position`, `normal` and `tangent` in local space after skinning.
 * Supply a conservative `maxDisplacement` in local units for fitting depth and shadows.
 * Both color and shadow passes run this block and `cutout`, which can discard fragments.
 * The `surface` block edits linear `surface.color`, `emission`, world-space `normal`, `roughness`
 * and `metalness` before lighting. All fragment blocks read `input.uv`, `tint`, `localPosition`,
 * `worldPosition` and `worldNormal`. Both `surface` and `composite` read `input.viewDirection` toward the camera,
 * `input.screenUV` (top left is zero), `input.screenSize` (raster width and height
 * in pixels as a `vec2f`) and `input.depth` (forward distance).
 * These two blocks can sample `Space.pass` color, depth, normal and mask inputs.
 * List the `Space.wgsl` declarations the blocks call in `uses`, by the name they call them.
 *
 * In `composite: { alpha, wgsl }`, edit `pixel` after lighting and before fog.
 * With `alpha: "preserve"` it is linear RGB (`vec3f`). Depth and casting stay as
 * the material specifies. With `alpha: "blend"` it is straight linear RGBA
 * (`vec4f`), starting at alpha 1. Mesh coverage and material and instance
 * opacity multiply the alpha you write. Blended surfaces are sorted back to
 * front, write no solid depth and only cast shadows with `.shadow(true)`.
 * Only `composite` reads `input.shadow`, the fraction of diffuse illumination
 * blocked by shadows from the sun, spots and point lights, from 0 to 1. It compares linear Rec. 709
 * luminance before material color, including ambient, sky and other lamps
 * as fill. Unlit surfaces and points with no incident light read zero.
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
 *   surface: "surface.emission += vec3f(params.gain * (1.0 - abs(dot(surface.normal, input.viewDirection))));",
 * })
 * export const globe = Space.tags.sphere.material(Rim.with({ gain: 2 }))
 * ```
 * @category constructors
 */
export const shader = <
  S extends Params,
  const I extends Readonly<Record<string, Exclude<Roles[string], "mask">>> = Empty,
  const A extends Attributes = Empty,
>(
  name: string,
  options: Options<S, I> &
    Stages<S["Type"], NoInfer<A>> & {
      readonly attributes?: A & Layout<A> & Readonly<Record<Extract<keyof I, keyof A>, never>>
    } & NoInfer<Given<"inputs", I> & Given<"attributes", A>> &
    (Extract<I[keyof I], Pass.Role> extends never ? unknown : CameraStage),
) => make<S, I, "material", A>(name, options, "material", options)

/**
 * A full-screen effect for `world.post(...effects)`. Effects run in order on the main camera
 * at each shutter sample, after outlines and transparent surfaces and before rays, focus, bloom and tone mapping.
 * Edit `pixel`, the previous image's straight linear RGBA (`vec4f`). Read `input.screenUV`
 * from the top left and `input.screenSize` in pixels. Supply time explicitly in `params`.
 *
 * `colorAt(uv)` filters the previous image linearly. `depthAt(uv)` gives `.hit` and `.distance` along
 * the camera's forward axis in world units. `normalAt(uv)` gives view-space XYZ, zero on a miss.
 * Bind a `"mask"` input to a `Space.layer` for an f32 selection. Geometry reads use the nearest
 * pixel. Camera reads clamp at the edge. Depth, normals and masks always describe the nearest solid geometry.
 * Named `"color"` and `"data"` inputs take the same pictures as `Space.shader`. Read named
 * inputs with `sample_NAME(uv)`. Camera pass inputs work as in `Space.shader`, except a mirror
 * needs an explicit plane. Use a distinct name for each program. A mask reads the main camera.
 * List the `Space.wgsl` declarations the effect calls in `uses`, by the name it calls them.
 * Programs declare the uniform layout once. As for materials, `.with` binds one sample's
 * values and pictures separately so a drawing retains its own view requirements.
 * `corte frame --json` lists the effects with the surfaces' shaders under `shaders`, in the order
 * they run, at `post[0]`, `post[1]` and so on.
 *
 * ```ts
 * import { Space } from "corte-video"
 * import { Schema } from "effect"
 *
 * const hero = Space.layer("Bottle")
 * const Isolate = Space.post("Isolate", {
 *   params: Schema.Struct({ gain: Schema.Finite }),
 *   inputs: { subject: "mask" },
 *   wgsl: "pixel = vec4f(pixel.rgb * mix(params.gain, 1.0, sample_subject(input.screenUV)), pixel.a);"
 * })
 * export const shot = Space.tags.world
 *   .camera({ position: [0, 0, 5], projection: { kind: "perspective", fov: 40 } })
 *   .post(Isolate.with({ gain: 0.2 }, { subject: hero }))
 *   .children(Space.tags.box.material({ layer: hero }))
 * ```
 * @category constructors
 */
export const post = <S extends Params, const I extends Roles = Record<never, never>>(
  name: string,
  options: Options<S, I> & NoInfer<Given<"inputs", I>> & { readonly wgsl: string; readonly attributes?: never },
) => make<S, I, "post">(name, options, "post", { post: options.wgsl })

const isAttribute = Schema.is(Attribute)

/** What is wrong with a program's parameter values, if anything: the schema's verdict, then GPU widths. */
export const paramsIssue = (
  params: ReadonlyArray<readonly [string, number]>,
  values: Readonly<Record<string, Uniform>>,
  encode: (input: unknown) => Result.Result<unknown, Schema.SchemaError>,
) => {
  const verified = encode(values)
  if (Result.isFailure(verified)) return verified.failure.message
  for (const [key, width] of params) {
    const value = values[key]
    if (!width || value === undefined) {
      return `Give "${key}" a number, an opaque color or a fixed tuple of two to four numbers`
    }
    if (typeof value === "string") {
      if (!parseOpaque(value)) return `Give "${key}" an opaque CSS color`
    } else if (!(typeof value === "number" ? [value] : value).every((n) => Number.isFinite(Math.fround(n)))) {
      return `Give "${key}" finite GPU values`
    }
  }
  return undefined
}
const packed = Schema.is(Schema.Union([Schema.instanceOf(Float32Array), Schema.Array(Schema.Finite)]))
const complete = <A extends Attributes>(
  layout: ReadonlyArray<{ readonly name: string }>,
  data: Readonly<Record<string, ReadonlyArray<number>>>,
): data is Sample<A> => layout.every(({ name }) => Object.hasOwn(data, name))

const make = <S extends Params, I extends Roles, T extends Target, A extends Attributes = Empty>(
  name: string,
  options: Options<S, I> & { readonly attributes?: A },
  target: T,
  stages: Partial<Stages<S["Type"], A>> & { readonly post?: string },
) => {
  const roles = options.inputs ?? {}
  const inputs = options.inputs ? Struct.keys(options.inputs) : []
  const params = Object.entries(options.params.fields).map(([key, field]): readonly [string, number] => [
    key,
    components(field.ast) ?? 0,
  ])
  const attributes = Object.entries(options.attributes ?? {}).map(([name, spec]) => ({ ...spec, name }))
  const linked = link(options.uses)
  const program: Definition = {
    name,
    params,
    roles,
    inputs,
    ...(attributes.length ? { attributes } : {}),
    ...(stages.post === undefined ? {} : { post: stages.post }),
    ...(stages.vertex === undefined ? {} : { vertex: stages.vertex.wgsl }),
    ...(stages.surface === undefined ? {} : { surface: stages.surface }),
    ...(stages.composite === undefined
      ? {}
      : { composite: { alpha: stages.composite.alpha, wgsl: stages.composite.wgsl } }),
    ...(stages.cutout === undefined ? {} : { cutout: stages.cutout }),
    ...("declarations" in linked && linked.declarations.length
      ? { declarations: linked.declarations, uses: linked.uses }
      : {}),
  }
  const invalidName = [...inputs, ...attributes.map(({ name }) => name), ...params.map(([key]) => key)].find(
    (key) => !/^[A-Za-z][A-Za-z0-9_]*$/.test(key),
  )
  const encode = Schema.encodeUnknownResult(options.params)
  const check = (
    values: Readonly<Record<string, Uniform>>,
    bindings:
      | Readonly<
          Record<string, SurfaceMap | Pass.Output | Pass.Layer | ReadonlyArray<number> | Float32Array | Computed>
        >
      | undefined,
    data: Record<string, ReadonlyArray<number> | Computed>,
  ) => {
    if (!name.trim()) return "Give the shader a name"
    if ("issue" in linked) return linked.issue
    if (invalidName !== undefined) return `Give "${invalidName}" a WGSL identifier starting with a letter`
    const wrong = paramsIssue(params, values, encode)
    if (wrong !== undefined) return wrong
    if (attributes.length > 4) return "Use up to four attributes per material shader"
    for (const attribute of attributes) {
      const key = attribute.name
      if (!isAttribute(attribute)) return "Give " + key + " a vertex or instance step and size 1 to 4"
      if (inputs.includes(key)) return "Give the attribute and texture distinct names: " + key
      const column = bindings?.[key]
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
      const values = Array.from(column, Math.fround)
      if (!values.every(Number.isFinite)) return "Give attribute " + key + " finite GPU values"
      data[key] = Object.freeze(values)
    }
    for (const key of inputs) {
      if (!bindings || !Object.hasOwn(bindings, key) || bindings[key] === undefined) {
        return `Supply the texture "${key}"`
      }
      const binding = bindings[key]
      if (Pass.isLayer(binding) !== (program.roles[key] === "mask")) {
        return "Bind " + key + " to a Space.layer for a mask or a picture for a texture"
      }
      if (Pass.isOutput(binding) ? binding.role !== program.roles[key] : program.roles[key]?.startsWith("pass")) {
        return "Give " + key + " a matching " + program.roles[key] + " input"
      }
    }
    return undefined
  }
  return {
    name,
    with<const P extends S["~type.make.in"], const B extends Inputs<I> & Columns<A>>(
      values: P & Types.NoExcessProperties<S["~type.make.in"], P>,
      ...bindings: keyof I | keyof A extends never
        ? []
        : [inputs: B & Readonly<Record<Exclude<keyof B, keyof I | keyof A>, never>>]
    ) {
      const params = options.params.make(values, { disableChecks: true })
      const data: Record<string, ReadonlyArray<number> | Computed> = {}
      const checked = check(params, bindings[0], data)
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
        (stages.vertex !== undefined && unbounded !== undefined
          ? `${isComputed(unbounded[1]) ? unbounded[1].label : unbounded[0]} moves vertices from the GPU: declare bounds for it in its Space.compute outputs, so maxDisplacement can read them`
          : undefined)
      const extent =
        issue === undefined && complete<A>(attributes, corners)
          ? (stages.vertex?.maxDisplacement(params, corners) ?? 0)
          : 0
      return {
        shader: new Call<NoInfer<Pick<B, keyof I & string>>, T>(
          target,
          program,
          issue === undefined && bindings[0] ? Struct.pick(bindings[0], inputs) : undefined,
          params,
          data,
          extent,
          issue ??
            (Number.isFinite(Math.fround(extent)) && extent >= 0
              ? undefined
              : "maxDisplacement must be finite and non-negative"),
        ),
      }
    },
  }
}

// Raw shader channels share the same GPU upload and sampling path as normal maps.
export const mapRole = (program: Definition, key: string) => (program.roles[key] === "data" ? "normalMap" : "texture")

export const sameProgram = (a: Definition, b: Definition) => a === b || JSON.stringify(a) === JSON.stringify(b)
