import * as BunPath from "@effect/platform-bun/BunPath"
import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import * as SchemaTransformation from "effect/SchemaTransformation"
import * as Pixels from "../pixels.ts"
import * as Scene from "../scene.ts"
import * as Css from "../scene/color.ts"
import * as Native from "@corte/runtime/Native"
import * as Sources from "./sources.ts"

// Core decodes built-ins by name, including in saved scenes. Both paths run the same
// corte-effects operations. Skia runs a built-in chain on its worker. A mixed chain
// calls applyLayerFilters between the film's custom passes.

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

/** How many octaves `Displace` and `Holes` noise sums at most. */
const finestNoiseDetail = 6

const Colors = Schema.Array(Css.Opaque).check(Schema.isMinLength(2))

export const DitherParams = Schema.Struct({
  /** Two or more colors. The filter orders them by brightness. */
  palette: Colors,
  /**
   * What the shades in between become: an ordered grid of thresholds 2, 4 or 8 of the layer's pixels
   * across, which holds still from frame to frame (`bayer4` by default), or `none`, the nearest shade by brightness.
   */
  pattern: Schema.optional(Schema.Literals(["none", "bayer2", "bayer4", "bayer8"])),
  /** Pushes every pixel toward the darkest color (-1) or the lightest (1). Animate it to fade through the pattern. */
  bias: Schema.optional(between(-1, 1)),
})

export const GrainParams = Schema.Struct({
  /** How strong, from 0 to 1. */
  amount: between(0, 1),
  /**
   * How many of the layer's pixels across each grain is, 2 by default (classic 35 mm film grain at
   * 1080p, softer and much smaller in H.264 than 1 px digital noise; pass `1` for raw 1 px static
   * or `3`–`4` for coarser 16 mm stock). Measured in the layer's pixels, as `Dither` is.
   */
  size: Schema.optional(atLeast(1)),
  /**
   * The noise pattern, the same for the same seed, any finite number: keep it fixed for paper
   * texture, or step it every 2–3 frames (or use `Look.grain`) for grain that moves without
   * inflating H.264 bitrate.
   */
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
  /**
   * How the map mixes between two of its colors, as a gradient's `interpolation`: in OKLab when
   * left out. The colors are opaque, so their alpha plays no part.
   */
  interpolation: Schema.optional(Scene.ColorInterpolation),
})

// The noise both filters read: its waves `size` of the layer's units across, its `detail` octaves.
const NoiseFields = {
  /** How far across its waves are, in the layer's units: the noise grows and shrinks with the layer. */
  size: atLeast(0.01),
  /** How many finer layers of waves it has, from 1, smooth, to 6, ragged, to the nearest whole one; 2 by default. */
  detail: Schema.optional(between(1, finestNoiseDetail)),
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

const packHex = (color: string): number => Number.parseInt(color.slice(1), 16)

// The filter steps straight between the colors it's handed, evenly spaced by light, so a map goes
// to it as `Css.mix` mixes its colors, at this many even steps of light, the film's colors kept
// exactly. A step is a thousandth of the way: even where a mix bends most, as `"srgb-linear"` does
// near black, a straight step strays by less than a tenth of a level.
const rampSteps = 1024
// A film animates few maps, so the last few are kept rather than mixed again every frame.
const ramps = new Map<string, ReadonlyArray<number>>()
const keptRamps = 32
const ramp = (colors: ReadonlyArray<string>, interpolation: Css.Interpolation | undefined): ReadonlyArray<number> => {
  const key = `${interpolation ?? Css.defaultInterpolation} ${colors.join(" ")}`
  const kept = ramps.get(key)
  if (kept !== undefined) return kept
  const each = Math.ceil(rampSteps / Math.max(1, colors.length - 1))
  const made = colors.flatMap((from, index) => {
    const to = colors[index + 1]
    if (to === undefined) return [packHex(from)]
    const mix = Css.between(from, to, interpolation)
    return Array.from({ length: each }, (_, step) => packHex(mix(step / each)))
  })
  if (ramps.size >= keptRamps) ramps.delete(ramps.keys().next().value ?? key)
  ramps.set(key, made)
  return made
}

const toNative = {
  Dither: ({ palette, pattern = "bayer4", bias = 0 }: typeof DitherParams.Type) => ({
    kind: "Dither" as const,
    colors: palette.map(packHex),
    pattern,
    bias,
  }),
  Grain: ({ amount, size = 2, seed = 0 }: typeof GrainParams.Type) => ({ kind: "Grain" as const, amount, size, seed }),
  Posterize: ({ levels }: typeof PosterizeParams.Type) => ({ kind: "Posterize" as const, levels }),
  GradientMap: ({ colors, interpolation }: typeof GradientMapParams.Type) => ({
    kind: "GradientMap" as const,
    colors: ramp(colors, interpolation),
  }),
  Displace: ({ amount, size, detail = 2, seed = 0, offset }: typeof DisplaceParams.Type) => ({
    kind: "Displace" as const,
    amount,
    size,
    detail,
    seed,
    offsetX: offset?.x ?? 0,
    offsetY: offset?.y ?? 0,
  }),
  Holes: ({ amount, softness = 0.2, size, detail = 2, seed = 0, offset }: typeof HolesParams.Type) => ({
    kind: "Holes" as const,
    amount,
    softness,
    size,
    detail,
    seed,
    offsetX: offset?.x ?? 0,
    offsetY: offset?.y ?? 0,
  }),
}

/** The native pass for each built-in, with its decoded parameters and defaults. */
export type NativeFilter = Readonly<ReturnType<(typeof toNative)[keyof typeof toNative]>>

type ApplyLayerFilters = (
  rgba: Uint8Array,
  width: number,
  height: number,
  boxLeft: number,
  boxTop: number,
  scale: number,
  filters: ReadonlyArray<NativeFilter>,
) => void

const isApplyLayerFilters = (u: unknown): u is ApplyLayerFilters => Predicate.isFunction(u)
const decodeApply = Schema.decodeUnknownEffect(
  Schema.Struct({ applyLayerFilters: Schema.declare(isApplyLayerFilters) }),
)

// Only a mixed chain needs the main thread's binding. An all-native chain runs
// on the rasterizer's worker, and a film with no filters never opens it here.
const nativeApply = Effect.runSync(
  Effect.cached(
    Native.open.pipe(
      Effect.flatMap(({ exports }) => decodeApply(exports)),
      Effect.map(({ applyLayerFilters }) => applyLayerFilters),
      Effect.provide(BunPath.layer),
    ),
  ),
)

const nativeFilter = <S extends Schema.Codec<unknown, Sources.Param>>(
  name: `corte/${NativeFilter["kind"]}`,
  params: S,
  convert: (value: S["Type"]) => NativeFilter,
  reach?: (value: S["Type"]) => number,
) => {
  const read = Schema.decodeUnknownEffect(params)
  const decode = (input: unknown) =>
    read(input === undefined ? {} : input).pipe(
      Effect.mapError(
        (error) =>
          new Pixels.SourceError({ source: name, reason: new Pixels.InvalidParamsError({ issue: error.message }) }),
      ),
    )
  const pass = (input: unknown) => decode(input).pipe(Effect.map(convert))
  const failed = (cause: unknown) =>
    new Pixels.SourceError({ source: name, reason: new Pixels.DrawFailedError({ cause }) })
  const drawer: Pixels.FilterDrawer = {
    reach: reach === undefined ? () => Effect.succeed(0) : (input) => decode(input).pipe(Effect.map(reach)),
    fill: (canvas, input, layer, { box, scale }) =>
      Effect.gen(function* () {
        const filter = yield* pass(input)
        if (canvas.width <= 0 || canvas.height <= 0) return
        const apply = yield* nativeApply.pipe(Effect.mapError(failed))
        if (canvas.rgba !== layer.rgba) canvas.rgba.set(layer.rgba)
        yield* Effect.try({
          try: () => apply(canvas.rgba, canvas.width, canvas.height, box.left, box.top, scale, [filter]),
          catch: failed,
        })
      }),
  }
  const filter = Sources.filter(name, params, Effect.succeed(drawer))
  return { filter, drawer, decode: pass, inPlace: reach === undefined }
}

export const Dither = nativeFilter("corte/Dither", DitherParams, toNative.Dither)
export const Grain = nativeFilter("corte/Grain", GrainParams, toNative.Grain)
export const Posterize = nativeFilter("corte/Posterize", PosterizeParams, toNative.Posterize)
export const GradientMap = nativeFilter("corte/GradientMap", GradientMapParams, toNative.GradientMap)
export const Displace = nativeFilter("corte/Displace", DisplaceParams, toNative.Displace, ({ amount }) => amount)
export const Holes = nativeFilter("corte/Holes", HolesParams, toNative.Holes)

const catalog = [Dither, Grain, Posterize, GradientMap, Displace, Holes]
export const byName: ReadonlyMap<string, (typeof catalog)[number]> = new Map(
  catalog.map((spec) => [spec.filter.name, spec]),
)
export const isBuiltIn = (name: string): boolean => byName.has(name)

export const decodeNative = (filter: string, params: unknown): Effect.Effect<NativeFilter, Pixels.SourceError> => {
  const spec = byName.get(filter)
  return spec === undefined ? Effect.die(new Error(`Not a built-in filter: ${filter}`)) : spec.decode(params)
}
