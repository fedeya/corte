import * as Effect from "effect/Effect"
import type * as FileSystem from "effect/FileSystem"
import type * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import * as SchemaAST from "effect/SchemaAST"
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import * as Css from "./internal/color.ts"
import { Gpu } from "./internal/gpu.ts"
import type * as Scene from "./scene.ts"

export {
  Gpu,
  GpuFailed,
  type Shader as GpuShader,
  type SolidText,
  type Stage as GpuStage,
  type WorldFrame,
} from "./internal/gpu.ts"

// Pixels from code: a source is a pure function from its params to pixels, which a frame names
// and gives params as data. Rasterizers call it while they draw the frame's layers, at the
// resolution the frame shows it, so a layer's filters work on it like on anything else.

/** The pixels a source fills: straight RGBA, `width` by `height` of them row by row, clear to start with. */
export interface Canvas {
  readonly width: number
  readonly height: number
  readonly rgba: Uint8Array
}

/** A source drew nothing: its params didn't decode, or its drawing threw. */
export class SourceFailed extends Schema.TaggedError<SourceFailed>()("SourceFailed", {
  source: Schema.String,
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

/** What a frame gives a source to draw with besides its params: its inputs, drawn to pixels, by name. */
export type Inputs = ReadonlyMap<string, Canvas>

/** A source, ready to draw: decodes params as a frame holds them and fills a canvas with them. */
export interface Drawer {
  readonly fill: (canvas: Canvas, params: unknown, inputs?: Inputs) => Effect.Effect<void, SourceFailed>
}

/**
 * A source of pixels. Declare it in the composition's `assets.sources`, and show it with
 * `h.pixels.source(Rings.with(params)).geometry({ x, y, width, height })`. `R` is what it needs to
 * get ready beyond the platform, such as `Gpu` for 3D and shaders; a composition that declares it
 * needs it too.
 */
export interface Source<P, R = never> {
  readonly name: string
  /** This source drawing `params`, as a `pixels` node holds it: its name, and the params as data. */
  readonly with: (params: P) => Scene.PixelsSource
  /** Gets the source ready, once a composition, when its assets load: reads what it needs. */
  readonly prepare: Effect.Effect<Drawer, SourceFailed, Platform | R>
}

/** What a source may use to get ready: the file system and paths, and processes such as FFmpeg. */
export type Platform = FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner

/** How a source draws a frame: a pure function of the canvas, its params and its inputs. */
export type Draw<P> = (canvas: Canvas, params: P, inputs: Inputs) => void

const describe = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))
const toJson = Schema.decodeUnknownSync(Schema.Json)

/**
 * A source named `name`, whose params `params` decodes, drawn into a canvas as many pixels across
 * as the frame shows it. Drawing must be a pure function of the canvas and the params, so the same
 * frame draws the same on every render: give it the frame number as a param for pixels that move.
 * A source that needs files, such as models, reads them in `prepare`, once, and returns its `draw`;
 * it may run processes, as FFmpeg decodes images.
 *
 * ```ts
 * const Rings = Pixels.source("rings", {
 *   params: Schema.Struct({ phase: Schema.Finite }),
 *   draw: ({ width, height, rgba }, { phase }) => { ... },
 * })
 * ```
 */
export const source = <S extends Schema.Codec<unknown, unknown>>(
  name: string,
  options: { readonly params: S } & (
    | { readonly draw: Draw<S["Type"]> }
    | { readonly prepare: Effect.Effect<Draw<S["Type"]>, SourceFailed, Platform> }
  ),
): Source<S["~type.make.in"]> => {
  const encode = Schema.encodeSync(options.params)
  const decode = Schema.decodeUnknownEffect(options.params)
  const ready = "draw" in options ? Effect.succeed(options.draw) : options.prepare
  return {
    name,
    with: (value) => ({ source: name, params: toJson(encode(options.params.make(value))) }),
    prepare: ready.pipe(
      Effect.map((draw): Drawer => ({
        fill: (canvas, input, inputs = new Map()) =>
          decode(input).pipe(
            Effect.mapError(
              (cause) => new SourceFailed({ source: name, message: `Its params don't fit: ${cause.message}`, cause }),
            ),
            Effect.flatMap((value) =>
              Effect.try({
                try: () => draw(canvas, value, inputs),
                catch: (cause) => new SourceFailed({ source: name, message: describe(cause), cause }),
              }),
            ),
          ),
      })),
    ),
  }
}

// Shaders: sources whose drawing is a fragment shader in WGSL, run on the GPU. Their params are a
// struct of numbers, colors and vectors, which become the shader's own uniform struct.

/** What a shader's params hold: a number, a color, or a vector of two to four numbers. */
export type Uniform =
  | number
  | string
  | readonly [number, number]
  | readonly [number, number, number]
  | readonly [number, number, number, number]

type Kind = "f32" | "vec2f" | "vec3f" | "vec4f" | "color"

/** Each kind's alignment and size in bytes, as WGSL lays out a uniform struct, and its WGSL type. */
const layouts: Record<Kind, readonly [align: number, size: number, wgsl: string]> = {
  f32: [4, 4, "f32"],
  vec2f: [8, 8, "vec2f"],
  vec3f: [16, 12, "vec3f"],
  vec4f: [16, 16, "vec4f"],
  color: [16, 12, "vec3f"],
}

/** What a field of the params' Schema becomes in the struct, read from the type it decodes to. */
const kindOf = (ast: SchemaAST.AST): Kind | undefined => {
  const type = SchemaAST.toType(ast)
  if (type._tag === "Number") return "f32"
  if (type._tag === "String") return "color"
  if (type._tag !== "Arrays" || type.rest.length > 0) return undefined
  if (!type.elements.every((element) => SchemaAST.toType(element)._tag === "Number")) return undefined
  return type.elements.length === 2
    ? "vec2f"
    : type.elements.length === 3
      ? "vec3f"
      : type.elements.length === 4
        ? "vec4f"
        : undefined
}

// Names the module declares round the shader's own code.
const given = new Set([
  "params",
  "canvas",
  "bilinear",
  "nearest",
  "sample",
  "shade",
  "Params",
  "Canvas",
  "corte_vertex",
  "corte_fragment",
])

/** A name WGSL takes: letters, digits and `_`, not starting with a digit or `__`, and not `_` alone. */
const WgslName = Schema.String.check(
  Schema.makeFilter(
    (name: string) =>
      (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && name !== "_" && !name.startsWith("__")) ||
      `${JSON.stringify(name)} isn't a name WGSL takes: letters, digits and _, not starting with a digit or __`,
  ),
)

/** An input's name, which the module declares as a texture: a name WGSL takes, and none of corte's own. */
const InputName = WgslName.check(
  Schema.makeFilter(
    (name: string) =>
      !given.has(name) || `${JSON.stringify(name)} is one of the names corte declares: ${[...given].join(", ")}`,
  ),
)

const decodeParamNames = Schema.decodeUnknownEffect(Schema.Array(WgslName))
const decodeInputNames = Schema.decodeUnknownEffect(Schema.Array(InputName))

interface Field {
  readonly key: string
  readonly kind: Kind
  /** Where it starts in the struct, in floats. */
  readonly at: number
}

/** The params' struct as WGSL lays it out, or the first field it can't hold. */
const layoutOf = (
  fields: Schema.Struct.Fields,
): { readonly fields: ReadonlyArray<Field>; readonly floats: number } | string => {
  let offset = 0
  const laid: Array<Field> = []
  for (const [key, field] of Object.entries(fields)) {
    const kind = kindOf(field.ast)
    if (kind === undefined) return key
    const [align, size] = layouts[kind]
    offset = Math.ceil(offset / align) * align
    laid.push({ key, kind, at: offset / 4 })
    offset += size
  }
  return { fields: laid, floats: Math.max(16, Math.ceil(offset / 16) * 16) / 4 }
}

/** What corte declares after the shader's own code: its params, the canvas, samplers, inputs and entry points. */
const prelude = (fields: ReadonlyArray<Field>, inputs: ReadonlyArray<string>) =>
  [
    "",
    "// corte: what the shader is given, after its own code so errors point at its own lines.",
    ...(fields.length === 0
      ? []
      : [
          `struct Params {\n${fields.map(({ key, kind }) => `  ${key}: ${layouts[kind][2]},`).join("\n")}\n}`,
          "@group(0) @binding(0) var<uniform> params: Params;",
        ]),
    "struct Canvas { size: vec2f }",
    "@group(0) @binding(1) var<uniform> canvas: Canvas;",
    "@group(0) @binding(2) var bilinear: sampler;",
    "@group(0) @binding(3) var nearest: sampler;",
    ...inputs.map((input, index) => `@group(0) @binding(${4 + index}) var ${input}: texture_2d<f32>;`),
    "fn sample(picture: texture_2d<f32>, uv: vec2f) -> vec4f { return textureSampleLevel(picture, bilinear, uv, 0.0); }",
    "@vertex fn corte_vertex(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {",
    "  let x = f32((index << 1u) & 2u);",
    "  let y = f32(index & 2u);",
    "  return vec4f(x * 2.0 - 1.0, 1.0 - y * 2.0, 0.0, 1.0);",
    "}",
    "@fragment fn corte_fragment(@builtin(position) position: vec4f) -> @location(0) vec4f {",
    "  return clamp(shade(position.xy / canvas.size), vec4f(0.0), vec4f(1.0));",
    "}",
  ].join("\n")

/** Decoded params as the floats of their struct: colors are their red, green and blue from 0 to 1, a param left out 0. */
const pack = (fields: ReadonlyArray<Field>, floats: number, params: Readonly<Record<string, Uniform>>) => {
  const out = new Float32Array(floats)
  for (const { key, at } of fields) {
    const value = params[key]
    if (value === undefined) continue
    out.set(typeof value === "number" ? [value] : typeof value === "string" ? Css.channels(value) : value, at)
  }
  return out
}

/**
 * A source drawn by a fragment shader in WGSL, on the GPU. `wgsl` defines
 * `fn shade(uv: vec2f) -> vec4f`: `uv` runs from 0 to 1 across the canvas from its top left, and
 * it returns straight RGBA from 0 to 1. It reads `params.<name>` (a number is `f32`, a vector of
 * two to four numbers `vec2f` to `vec4f`, a color `vec3f`), `canvas.size` in pixels, and each of
 * `inputs` by name, a `texture_2d<f32>` of straight RGBA that `sample(name, uv)` reads smoothly
 * anywhere in the code; `bilinear` and `nearest` are its samplers. Colors are as stored, not linear
 * light. `with` takes the params as the Schema's `make` does, so a field with a constructor default
 * may be left out: `zoom: Schema.Finite.pipe(Schema.withConstructorDefault(Effect.succeed(1)))`.
 * An optional field left out is 0 in the shader.
 *
 * Like any source it's a pure function of its params: give it the time for pixels that move.
 * Compile errors fail the source, with the line in `wgsl` they're on.
 *
 * ```ts
 * const Tint = Pixels.shader("Tint", {
 *   params: Schema.Struct({ color: Scene.Color, amount: Schema.Finite }),
 *   inputs: ["picture"],
 *   wgsl: `fn shade(uv: vec2f) -> vec4f {
 *     let seen = sample(picture, uv);
 *     return vec4f(mix(seen.rgb, seen.rgb * params.color, params.amount), seen.a);
 *   }`,
 * })
 *
 * h.pixels.source(Tint.with({ color: "#FF00AA", amount: 0.5 })).geometry(box).children(
 *   h.texture.name("picture").geometry({ width: 1920, height: 1080 }).children(scene),
 * )
 * ```
 */
export const shader = <
  S extends Schema.Codec<Readonly<Record<string, Uniform>>, Readonly<Record<string, Uniform>>> & {
    readonly fields: Schema.Struct.Fields
  },
>(
  name: string,
  options: { readonly params: S; readonly inputs?: ReadonlyArray<string>; readonly wgsl: string },
): Source<S["~type.make.in"], Gpu> => {
  const encode = Schema.encodeSync(options.params)
  const decode = Schema.decodeUnknownEffect(options.params)
  const inputs = options.inputs ?? []
  const failed = (message: string, cause?: unknown) =>
    new SourceFailed({ source: name, message, ...(cause === undefined ? {} : { cause }) })
  return {
    name,
    with: (value) => ({ source: name, params: toJson(encode(options.params.make(value))) }),
    prepare: Effect.gen(function* () {
      yield* decodeParamNames(Object.keys(options.params.fields)).pipe(
        Effect.mapError((cause) => failed(`A param's name: ${cause.message}`, cause)),
      )
      yield* decodeInputNames(inputs).pipe(
        Effect.mapError((cause) => failed(`An input's name: ${cause.message}`, cause)),
      )
      const layout = layoutOf(options.params.fields)
      if (typeof layout === "string") {
        return yield* failed(`Its param "${layout}" isn't a number, a color, or a vector of two to four numbers`)
      }
      const gpu = yield* Gpu
      const { draw } = yield* gpu
        .shader(name, `${options.wgsl}\n${prelude(layout.fields, inputs)}`, inputs.length)
        .pipe(Effect.mapError((cause) => failed(cause.message, cause)))
      const fill = Effect.fnUntraced(function* (canvas: Canvas, input: unknown, frameInputs: Inputs = new Map()) {
        const params = yield* decode(input).pipe(
          Effect.mapError((cause) => failed(`Its params don't fit: ${cause.message}`, cause)),
        )
        const extra = [...frameInputs.keys()].find((key) => !inputs.includes(key))
        if (extra !== undefined) {
          return yield* failed(
            `It has no input named "${extra}"; ${inputs.length === 0 ? "it takes none" : `it takes ${inputs.join(", ")}`}`,
          )
        }
        const pictures = yield* Effect.forEach(inputs, (key) => {
          const picture = frameInputs.get(key)
          return picture === undefined
            ? Effect.fail(failed(`It reads an input named "${key}", and the frame gives it none`))
            : Effect.succeed(picture)
        })
        const bytes = yield* draw(
          canvas.width,
          canvas.height,
          pack(layout.fields, layout.floats, params),
          pictures,
        ).pipe(Effect.mapError((cause) => failed(cause.message, cause)))
        canvas.rgba.set(bytes)
      })
      const drawer: Drawer = { fill }
      return drawer
    }),
  }
}
