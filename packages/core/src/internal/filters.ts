import * as Schema from "effect/Schema"
import * as SchemaTransformation from "effect/SchemaTransformation"
import * as Pixels from "../pixels.ts"
import * as Scene from "../scene.ts"
import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Path from "effect/Path"
import * as Native from "./native.ts"

// The film's parameter schemas are decoded here before Rust receives a filter.

// Animation lands on the edges of these ranges, as on a scene's: decoding clamps the params.
const clampTo = (minimum: number, maximum: number) =>
  SchemaTransformation.transform({
    decode: (value: number) => Math.min(maximum, Math.max(minimum, value)),
    encode: (value: number) => value,
  })
const between = (minimum: number, maximum: number) =>
  Schema.Finite.pipe(
    Schema.decodeTo(Schema.Finite.check(Schema.isBetween({ minimum, maximum })), clampTo(minimum, maximum)),
  )
const atLeast = (minimum: number) =>
  Schema.Finite.pipe(
    Schema.decodeTo(
      Schema.Finite.check(Schema.isGreaterThanOrEqualTo(minimum)),
      clampTo(minimum, Number.POSITIVE_INFINITY),
    ),
  )

/** The names a layer's `filters` give corte's own. */
export const names = {
  Dither: "corte/Dither",
  Grain: "corte/Grain",
  Posterize: "corte/Posterize",
  GradientMap: "corte/GradientMap",
  Displace: "corte/Displace",
  Holes: "corte/Holes",
} as const

const Colors = Schema.Array(Scene.Color).check(Schema.isMinLength(2))

export const DitherParams = Schema.Struct({
  /** Two colors or more, darkest to lightest: an array, so a palette worked out in code needs no tuple. */
  palette: Colors,
  /**
   * What the shades in between become: an ordered grid of thresholds 2, 4 or 8 of the layer's pixels
   * across, which holds still from frame to frame (`bayer4` by default), or `none`, the nearest color.
   */
  pattern: Schema.optional(Schema.Literals(["none", "bayer2", "bayer4", "bayer8"])),
  /** Pushes every pixel toward the palette's first color (-1) or its last (1): animated, it fades through the pattern. */
  bias: Schema.optional(between(-1, 1)),
})

export const GrainParams = Schema.Struct({
  /** How strong, from 0 to 1. */
  amount: between(0, 1),
  /** The noise, the same for the same seed, any number: give it the frame for grain that moves. */
  seed: Schema.optional(Schema.Finite),
})

export const PosterizeParams = Schema.Struct({
  /** How many even steps each of red, green and blue keeps, from 2 to 256. */
  levels: Schema.Int.pipe(
    Schema.decodeTo(Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 256 })), clampTo(2, 256)),
  ),
})

export const GradientMapParams = Schema.Struct({
  /** Two colors or more, for the darkest pixels to the lightest, evenly spaced. */
  colors: Colors,
})

// The noise both filters read: its waves `size` of the layer's units across, its `detail` octaves.
const NoiseFields = {
  /** How far across its waves are, in the layer's units: the noise grows and shrinks with the layer. */
  size: atLeast(0.01),
  /** How many finer layers of waves it has, from 1, smooth, to 6, ragged, to the nearest whole one; 2 by default. */
  detail: Schema.optional(between(1, 6)),
  /** The noise, the same for the same seed, any number: a new one is another noise, so changing it makes the pattern jump. */
  seed: Schema.optional(Schema.Finite),
  /** Moves the noise across the layer, in its units: animated, its waves flow, as heat rises or water runs. */
  offset: Schema.optional(Scene.Translation),
}

export const DisplaceParams = Schema.Struct({
  /** How far a pixel moves at most, in the layer's units: most move a fraction of it. */
  amount: atLeast(0),
  ...NoiseFields,
})

export const HolesParams = Schema.Struct({
  /** What share of the layer the holes clear, from 0, none, to 1, all of it. */
  amount: between(0, 1),
  /**
   * How gradually a hole's edge fades, from 0, hard, to 1, as soft as the amount allows: near 0
   * and 1 the edges sharpen, so the share cleared stays the amount. 0.2 by default.
   */
  softness: Schema.optional(between(0, 1)),
  ...NoiseFields,
})

const specs = [
  Schema.TaggedStruct("Dither", DitherParams.fields),
  Schema.TaggedStruct("Grain", GrainParams.fields),
  Schema.TaggedStruct("Posterize", PosterizeParams.fields),
  Schema.TaggedStruct("GradientMap", GradientMapParams.fields),
  Schema.TaggedStruct("Displace", DisplaceParams.fields),
  Schema.TaggedStruct("Holes", HolesParams.fields),
] as const
const Spec = Schema.Union(specs)
export type Spec = typeof Spec.Type
const decode = Schema.decodeUnknownEffect(Spec)
const tags = new Map<string, string>(Object.entries(names).map(([tag, name]) => [name, tag]))
export const isBuiltIn = (name: string) => tags.has(name)
export const spec = (name: string, input: unknown) =>
  decode(Predicate.isObject(input) && !Array.isArray(input) ? { ...input, _tag: tags.get(name) } : input).pipe(
    Effect.mapError(
      ({ message }) =>
        new Pixels.SourceError({ source: name, reason: new Pixels.InvalidParamsError({ issue: message }) }),
    ),
  )

type FilterPixels = (
  rgba: Uint8Array,
  width: number,
  height: number,
  placement: Pixels.Placement,
  filters: ReadonlyArray<Spec>,
) => Promise<Uint8Array>
const binding = Schema.decodeUnknownEffect(
  Schema.Struct({ filterPixels: Schema.declare((f): f is FilterPixels => Predicate.isFunction(f)) }),
)
const bytes = Schema.decodeUnknownEffect(Schema.Uint8Array)

// When a film's own filter consumes a native filter's result it needs the actual pixels.
// The ordinary all-native layer keeps its surface on the render worker.
export const drawers = Effect.gen(function* () {
  const path = yield* Path.Path
  const addon = yield* Effect.cached(
    Native.open("corte-skia").pipe(
      Effect.provideService(Path.Path, path),
      Effect.flatMap(({ exports }) => binding(exports)),
    ),
  )
  const result = new Map<string, Pixels.FilterDrawer>()
  for (const name of tags.keys()) {
    result.set(name, {
      reach: (input) =>
        name === names.Displace
          ? spec(name, input).pipe(Effect.map((s) => (s._tag === "Displace" ? s.amount : 0)))
          : Effect.succeed(0),
      fill: (canvas, input, layer, placement) =>
        Effect.gen(function* () {
          const filter = yield* spec(name, input)
          const failed = (cause: unknown) =>
            new Pixels.SourceError({ source: name, reason: new Pixels.DrawFailedError({ cause }) })
          const { filterPixels } = yield* addon.pipe(Effect.mapError(failed))
          const output = yield* Effect.tryPromise({
            try: () => filterPixels(layer.rgba, canvas.width, canvas.height, placement, [filter]),
            catch: failed,
          })
          canvas.rgba.set(yield* bytes(output).pipe(Effect.mapError(failed)))
        }),
    })
  }
  return result
})
