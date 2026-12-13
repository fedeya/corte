import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import type * as Types from "effect/Types"
import type { Uniform } from "@corte/core/Pixels"
import { type Definition, components, parseOpaque } from "@corte/core/internal/space-engine"
import type { Paint } from "./vocabulary.ts"
import * as Pass from "./pass.ts"

type SurfaceMap = NonNullable<Paint<unknown>["texture"]>

type Params = Schema.Codec<Readonly<Record<string, Uniform>>, Schema.JsonObject> & {
  readonly fields: Schema.Struct.Fields & Readonly<Record<symbol, never>>
}
type Roles = Definition["roles"]
type Inputs<I extends Roles> = {
  readonly [K in keyof I]: I[K] extends Pass.Role ? Pass.Output<I[K]> : I[K] extends "mask" ? Pass.Layer : SurfaceMap
}
// A GPU program has a fixed layout. An open record or union cannot say which
// keys must be supplied on every call, or what a given key samples.
type Fixed<I extends Roles> = string extends keyof I
  ? never
  : true extends Types.IsUnion<I>
    ? never
    : { readonly [K in keyof I]-?: K extends string ? (true extends Types.IsUnion<I[K]> ? never : I[K]) : never }
type Options<S extends Params, I extends Roles> = {
  readonly params: S & { readonly Type: { readonly [K in keyof S["fields"]]-?: Uniform } }
  readonly inputs?: I & Fixed<I>
}
type Target = "material" | "post"
type Vertex<P> = { readonly wgsl: string; readonly maxDisplacement: (params: P) => number }
type Composite = NonNullable<Definition["composite"]>
type CameraStage = { readonly surface: string } | { readonly composite: Composite }
type Stages<P> = {
  readonly vertex?: Vertex<P>
  readonly cutout?: string
  readonly surface?: string
  readonly composite?: Composite
} & (CameraStage | { readonly vertex: Vertex<P> } | { readonly cutout: string })

export class Call<B extends Readonly<Record<string, unknown>>, T extends Target = "material"> {
  // Spreading the call discards its identity and bypasses .with's binding checks.
  declare private readonly brand: B
  readonly target: T
  readonly program: Definition
  readonly bindings: B | undefined
  readonly params: Readonly<Record<string, Uniform>>
  readonly maxDisplacement: number
  readonly issue: string | undefined

  constructor(
    target: T,
    program: Definition,
    bindings: B | undefined,
    params: Readonly<Record<string, Uniform>>,
    maxDisplacement: number,
    issue: string | undefined,
  ) {
    this.target = target
    this.program = program
    this.bindings = bindings
    this.params = params
    this.maxDisplacement = maxDisplacement
    this.issue = issue
  }
}
export const isCall = Schema.is(Schema.instanceOf(Call))

// The schema fixes the GPU layout once. Each .with supplies just one sample's values.
/**
 * A reusable GPU finish. Bind its schema values and named pictures with `.with` and pass that
 * paint to `.material` or `.materials`. Time is an ordinary parameter, sampled by the view.
 * Numbers, tuples of two to four numbers and opaque CSS colors become WGSL floats, vectors
 * and linear RGB. Texture roles are "color" for linearized pictures and "data" for raw channels.
 *
 * In `vertex.wgsl`, edit `vertex.position`, `normal` and `tangent` in local space after skinning.
 * Supply a conservative `maxDisplacement(params)` in local units for fitting depth and shadows.
 * Both color and shadow passes run this block and `cutout`, which can discard fragments.
 * The `surface` block edits linear `surface.color`, `emission`, world-space `normal`, `roughness`
 * and `metalness` before lighting. All fragment blocks read `input.uv`, `tint`, `localPosition`,
 * `worldPosition` and `worldNormal`. Both `surface` and `composite` read `input.viewDirection` toward the camera,
 * `input.screenUV` (top left is zero), `input.screenSize` (raster width and height
 * in pixels as a `vec2f`) and `input.depth` (forward distance).
 * These two blocks can sample `Space.pass` color, depth, normal and mask inputs.
 *
 * In `composite: { alpha, wgsl }`, edit `pixel` after lighting and before fog.
 * With `alpha: "preserve"` it is linear RGB (`vec3f`). Depth and casting stay as
 * the material specifies. With `alpha: "blend"` it is straight linear RGBA
 * (`vec4f`), starting at alpha 1. Mesh coverage and material and instance
 * opacity multiply the alpha you write. Blended surfaces are sorted back to
 * front, write no solid depth and only cast shadows with `.shadow(true)`.
 * Only `composite` reads `input.shadow`, the fraction of diffuse illumination
 * blocked by sun and spot shadows, from 0 to 1. It compares linear Rec. 709
 * luminance before material color, including ambient, sky and other lamps
 * as fill. Unlit surfaces and points with no incident light read zero.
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
  const I extends Readonly<Record<string, Exclude<Roles[string], "mask">>> = Record<never, never>,
>(
  name: string,
  options: Options<S, I> & Stages<S["Type"]> & (Extract<I[keyof I], Pass.Role> extends never ? unknown : CameraStage),
) => make<S, I, "material">(name, options, "material", options)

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
 * Programs declare the uniform layout once. As for materials, `.with` binds one sample's
 * values and pictures separately so a drawing retains its own view requirements.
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
  options: Options<S, I> & { readonly wgsl: string },
) => make<S, I, "post">(name, options, "post", { post: options.wgsl })

const make = <S extends Params, I extends Roles, T extends Target>(
  name: string,
  options: Options<S, I>,
  target: T,
  stages: Partial<Stages<S["Type"]>> & { readonly post?: string },
) => {
  const roles = options.inputs ?? {}
  const inputs = Object.keys(roles)
  const params = Object.entries(options.params.fields).map(([key, field]): readonly [string, number] => [
    key,
    components(field.ast) ?? 0,
  ])
  const program: Definition = {
    name,
    params,
    roles,
    inputs,
    ...(stages.post === undefined ? {} : { post: stages.post }),
    ...(stages.vertex === undefined ? {} : { vertex: stages.vertex.wgsl }),
    ...(stages.surface === undefined ? {} : { surface: stages.surface }),
    ...(stages.composite === undefined
      ? {}
      : { composite: { alpha: stages.composite.alpha, wgsl: stages.composite.wgsl } }),
    ...(stages.cutout === undefined ? {} : { cutout: stages.cutout }),
  }
  const invalidName = [...inputs, ...params.map(([key]) => key)].find((key) => !/^[A-Za-z][A-Za-z0-9_]*$/.test(key))
  const encode = Schema.encodeUnknownResult(options.params)
  const check = (
    values: Readonly<Record<string, Uniform>>,
    bindings: Readonly<Record<string, SurfaceMap | Pass.Output | Pass.Layer>> | undefined,
  ) => {
    if (!name.trim()) return "Give the shader a name"
    const verified = encode(values)
    if (Result.isFailure(verified)) return verified.failure.message
    if (invalidName !== undefined) return `Give "${invalidName}" a WGSL identifier starting with a letter`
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
    with<const A extends S["~type.make.in"], const B extends Inputs<I>>(
      values: A & Types.NoExcessProperties<S["~type.make.in"], A>,
      ...textures: keyof I extends never ? [] : [inputs: B & Readonly<Record<Exclude<keyof B, keyof I>, never>>]
    ) {
      const params = options.params.make(values, { disableChecks: true })
      const issue = check(params, textures[0])
      const extent = issue === undefined ? (stages.vertex?.maxDisplacement(params) ?? 0) : 0
      return {
        shader: new Call<NoInfer<B>, T>(
          target,
          program,
          issue === undefined ? textures[0] : undefined,
          params,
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
