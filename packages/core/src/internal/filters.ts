import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import * as SchemaTransformation from "effect/SchemaTransformation"
import * as Pixels from "../pixels.ts"
import * as Scene from "../scene.ts"
import * as Native from "./native.ts"
import * as Sources from "./sources.ts"

// corte's six built-in layer filters (`Dither`, `Grain`, `Posterize`, `GradientMap`, `Displace`,
// `Holes`). Their pixel math lives in one place — Skia's native Rust module
// (`layer_filters.rs`) — so there is no duplicated TypeScript implementation. Layers whose filters
// are all built-in run directly on the addon's worker threads without round-tripping pixels
// through JS; layers that mix a built-in filter with a custom `Pixels.filter` call the same Rust
// function via `applyLayerFilters`.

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

/** The names a layer's `filters` give corte's own. */
export const names = {
  Dither: "corte/Dither",
  Grain: "corte/Grain",
  Posterize: "corte/Posterize",
  GradientMap: "corte/GradientMap",
  Displace: "corte/Displace",
  Holes: "corte/Holes",
} as const

/** Corte's filters that change each pixel on its own and never read `layer`: they can run in place. */
export const inPlace: ReadonlySet<string> = new Set([
  names.Dither,
  names.Grain,
  names.Posterize,
  names.GradientMap,
  names.Holes,
])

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

const builtInNames: ReadonlySet<string> = new Set(Object.values(names))

/** Whether `name` is one of corte's built-in filters that Skia runs natively. */
export const isBuiltIn = (name: string): boolean => builtInNames.has(name)

/** A decoded built-in filter in the flat shape the native addon takes. */
export interface NativeFilter {
  readonly kind: "Dither" | "Grain" | "Posterize" | "GradientMap" | "Displace" | "Holes"
  readonly amount?: number | undefined
  readonly size?: number | undefined
  readonly detail?: number | undefined
  readonly seed?: number | undefined
  readonly softness?: number | undefined
  readonly offsetX?: number | undefined
  readonly offsetY?: number | undefined
  readonly levels?: number | undefined
  readonly pattern?: "none" | "bayer2" | "bayer4" | "bayer8" | undefined
  readonly bias?: number | undefined
  readonly colors?: ReadonlyArray<number> | undefined
}

const packHex = (color: string): number => Number.parseInt(color.slice(1), 16)

const toNative = {
  Dither: ({ palette, pattern = "bayer4", bias = 0 }: typeof DitherParams.Type): NativeFilter => ({
    kind: "Dither",
    colors: palette.map(packHex),
    pattern,
    bias,
  }),
  Grain: ({ amount, size = 2, seed = 0 }: typeof GrainParams.Type): NativeFilter => ({
    kind: "Grain",
    amount,
    size,
    seed,
  }),
  Posterize: ({ levels }: typeof PosterizeParams.Type): NativeFilter => ({ kind: "Posterize", levels }),
  GradientMap: ({ colors }: typeof GradientMapParams.Type): NativeFilter => ({
    kind: "GradientMap",
    colors: colors.map(packHex),
  }),
  Displace: ({ amount, size, detail = 2, seed = 0, offset }: typeof DisplaceParams.Type): NativeFilter => ({
    kind: "Displace",
    amount,
    size,
    detail,
    seed,
    offsetX: offset?.x ?? 0,
    offsetY: offset?.y ?? 0,
  }),
  Holes: ({ amount, softness = 0.2, size, detail = 2, seed = 0, offset }: typeof HolesParams.Type): NativeFilter => ({
    kind: "Holes",
    amount,
    softness,
    size,
    detail,
    seed,
    offsetX: offset?.x ?? 0,
    offsetY: offset?.y ?? 0,
  }),
}

const decodeDither = Schema.decodeUnknownEffect(DitherParams)
const decodeGrain = Schema.decodeUnknownEffect(GrainParams)
const decodePosterize = Schema.decodeUnknownEffect(PosterizeParams)
const decodeGradientMap = Schema.decodeUnknownEffect(GradientMapParams)
const decodeDisplace = Schema.decodeUnknownEffect(DisplaceParams)
const decodeHoles = Schema.decodeUnknownEffect(HolesParams)

const invalidParams = (source: string) => (error: Schema.SchemaError) =>
  new Pixels.SourceError({ source, reason: new Pixels.InvalidParamsError({ issue: error.message }) })

/**
 * Decodes and validates one built-in filter's params into the native shape, failing with the exact
 * same `Pixels.SourceError` (`InvalidParamsError`) as a `Pixels.filter`.
 */
export const decodeNative = (filter: string, params: unknown): Effect.Effect<NativeFilter, Pixels.SourceError> => {
  const input = params === undefined ? {} : params
  switch (filter) {
    case names.Dither:
      return decodeDither(input).pipe(Effect.mapError(invalidParams(filter)), Effect.map(toNative.Dither))
    case names.Grain:
      return decodeGrain(input).pipe(Effect.mapError(invalidParams(filter)), Effect.map(toNative.Grain))
    case names.Posterize:
      return decodePosterize(input).pipe(Effect.mapError(invalidParams(filter)), Effect.map(toNative.Posterize))
    case names.GradientMap:
      return decodeGradientMap(input).pipe(Effect.mapError(invalidParams(filter)), Effect.map(toNative.GradientMap))
    case names.Displace:
      return decodeDisplace(input).pipe(Effect.mapError(invalidParams(filter)), Effect.map(toNative.Displace))
    case names.Holes:
      return decodeHoles(input).pipe(Effect.mapError(invalidParams(filter)), Effect.map(toNative.Holes))
    default:
      return Effect.die(new Error(`Not a built-in filter: ${filter}`))
  }
}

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

// Opened once a process so built-in filters mixed with a custom `Pixels.filter` call the same
// native Rust implementation as the Skia worker path. Missing addon stays `None` during prepare
// and only fails if a filter draws without the native addon.
const nativeApply = Effect.runSync(
  Effect.cached(
    Native.open.pipe(
      Effect.flatMap(({ exports }) => decodeApply(exports)),
      Effect.map(({ applyLayerFilters }) => applyLayerFilters),
      Effect.option,
    ),
  ),
)

const nativeFilter = <S extends Schema.Codec<unknown, unknown>>(
  name: string,
  params: S,
  convert: (value: S["Type"]) => NativeFilter,
  reach?: (value: S["Type"]) => number,
) => {
  // The addon, opened when the filter gets ready: a built-in filter draws only where it was
  // prepared, never on a render's threads.
  let apply: Option.Option<ApplyLayerFilters> = Option.none()
  const drawn = Pixels.filter(name, {
    params,
    ...(reach === undefined ? {} : { reach }),
    draw: (canvas, value) => {
      if (canvas.width <= 0 || canvas.height <= 0) return
      if (Option.isNone(apply)) {
        throw new Error(`The filter "${name}" needs corte's native addon installed`)
      }
      apply.value(canvas.rgba, canvas.width, canvas.height, canvas.box.left, canvas.box.top, canvas.scale, [
        convert(value),
      ])
    },
  })
  const made: Pixels.Filter<S["~type.make.in"]> = {
    ...drawn,
    [Sources.PrepareId]: nativeApply.pipe(
      Effect.tap((opened) =>
        Effect.sync(() => {
          apply = opened
        }),
      ),
      Effect.andThen(drawn[Sources.PrepareId]),
    ),
  }
  return made
}

/** corte's own filters, which every render knows without their being declared. */
export const builtIn: ReadonlyArray<Pixels.Filter<never>> = [
  nativeFilter(names.Dither, DitherParams, toNative.Dither),
  nativeFilter(names.Grain, GrainParams, toNative.Grain),
  nativeFilter(names.Posterize, PosterizeParams, toNative.Posterize),
  nativeFilter(names.GradientMap, GradientMapParams, toNative.GradientMap),
  nativeFilter(names.Displace, DisplaceParams, toNative.Displace, ({ amount }) => amount),
  nativeFilter(names.Holes, HolesParams, toNative.Holes),
]
