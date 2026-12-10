import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import * as Native from "../internal/native.ts"

/** The face renderers select from a font file. The composition can declare it under any name. */
export const Face = Schema.Struct({
  family: Schema.String,
  weight: Schema.Int,
  style: Schema.Literals(["normal", "italic"]),
})
export type Face = typeof Face.Type

export interface Metrics {
  readonly face: Face
  readonly ascent: number
  readonly descent: number
}

interface TextRun {
  readonly text: string
  readonly key: string | undefined
  readonly size: number
}

const TextInk = Schema.Struct({ left: Schema.Finite, top: Schema.Finite, right: Schema.Finite, bottom: Schema.Finite })

const Measurement = Schema.Struct({
  width: Schema.Finite,
  /** Each run's share of the width, the line shaped whole: the kerning between runs is in it. */
  runs: Schema.Array(Schema.Finite),
  /** Where each run's glyphs start and end on the line as drawn, right-to-left runs where bidi puts them. */
  extents: Schema.Array(Schema.Tuple([Schema.Finite, Schema.Finite])),
  ink: Schema.optionalKey(TextInk),
  missing: Schema.String,
})
type Measurement = typeof Measurement.Type

const emptyLine: Measurement = { width: 0, runs: [], extents: [], missing: "" }
type Measure = (runs: ReadonlyArray<TextRun>, spacing: number, inspect: boolean) => Measurement
const MeasureText: unique symbol = Symbol.for("corte/Fonts/measure")

/** A cluster of a shaped line: the stretch of its runs' text joined, in UTF-8 bytes, and its outline. */
const ShapedCluster = Schema.Struct({
  start: Schema.Int,
  end: Schema.Int,
  run: Schema.Int,
  x: Schema.Finite,
  advance: Schema.Finite,
  outline: Schema.String,
})
const Shaped = Schema.Struct({ width: Schema.Finite, clusters: Schema.Array(ShapedCluster) })
export type Shaped = typeof Shaped.Type
type Shape = (
  runs: ReadonlyArray<TextRun>,
  spacing: number,
  origin: { readonly x: number; readonly y: number },
) => Shaped
const ShapeText: unique symbol = Symbol.for("corte/Fonts/shape")
const emptyShape: Shaped = { width: 0, clusters: [] }

// A view needs the live faces a composition loaded. Keeping measurement on the same value
// makes a copy of the metadata insufficient to act as those faces.
export class FontSet {
  readonly families: Readonly<Record<string, Metrics>>
  readonly defaultFamily?: string
  readonly unavailable?: string
  readonly #measure: Measure
  readonly #shape: Shape

  constructor(
    families: Readonly<Record<string, Metrics>>,
    measure: Measure,
    options: { readonly defaultFamily?: string; readonly unavailable?: string; readonly shape?: Shape },
  ) {
    this.families = families
    this.#measure = measure
    this.#shape = options.shape ?? (() => emptyShape)
    if (options.defaultFamily !== undefined) this.defaultFamily = options.defaultFamily
    if (options.unavailable !== undefined) this.unavailable = options.unavailable
  }

  [MeasureText](runs: ReadonlyArray<TextRun>, spacing: number, inspect: boolean): Measurement {
    return this.#measure(runs, spacing, inspect)
  }

  [ShapeText](
    runs: ReadonlyArray<TextRun>,
    spacing: number,
    origin: { readonly x: number; readonly y: number },
  ): Shaped {
    return this.#shape(runs, spacing, origin)
  }
}

/**
 * A line of styled runs shaped as it's drawn, cluster by cluster, each cluster's outline with the
 * line's start on its baseline at `origin`.
 */
export const shapeLine = (
  fonts: Fonts,
  runs: ReadonlyArray<TextRun>,
  spacing: number,
  origin: { readonly x: number; readonly y: number },
): Shaped => fonts[ShapeText](runs, spacing, origin)

/** The composition's loaded faces and the shaper that measures them. */
export const Fonts = Schema.declare(isLoadedFonts, { expected: "loaded fonts from Assets.fonts or Assets.load" })
export type Fonts = typeof Fonts.Type

function isLoadedFonts(value: unknown): value is FontSet {
  return Predicate.hasProperty(value, MeasureText) && Predicate.isFunction(value[MeasureText])
}

export const empty = (unavailable?: string): Fonts =>
  new FontSet({}, () => emptyLine, unavailable === undefined ? {} : { unavailable })

interface NativeRun extends Omit<TextRun, "key"> {
  readonly font: number
}
interface Shaper {
  readonly measure: (runs: ReadonlyArray<NativeRun>, spacing: number, inspect: boolean) => Measurement
  readonly shape: (runs: ReadonlyArray<NativeRun>, spacing: number, x: number, y: number) => Shaped
}
const decodeHandle = Schema.decodeUnknownSync(
  Schema.declare(
    (value): value is Shaper =>
      Predicate.hasProperty(value, "measure") &&
      Predicate.isFunction(value.measure) &&
      Predicate.hasProperty(value, "shape") &&
      Predicate.isFunction(value.shape),
  ),
)
const decodeMeasurement = Schema.decodeUnknownSync(Measurement)
const decodeShaped = Schema.decodeUnknownSync(Shaped)

export const prepare = Effect.fnUntraced(function* (
  files: ReadonlyArray<{ readonly name: string; readonly bytes: Uint8Array; readonly metrics: Metrics }>,
) {
  const first = files[0]
  if (first === undefined) return empty()
  const { SkiaText } = yield* binding
  const handle = yield* Effect.try(() => decodeHandle(Reflect.construct(SkiaText, [files.map(({ bytes }) => bytes)])))
  const indices = new Map(files.map(({ name }, index) => [name, index]))
  const cache = new Map<string, Measurement>()
  const line: Measure = (runs, spacing, inspect) => {
    const input: Array<NativeRun> = []
    for (const { key, size, text } of runs) {
      const font = indices.get(key ?? first.name)
      if (font === undefined) return emptyLine
      input.push({ font, size, text })
    }
    if (input.length === 0) return emptyLine
    const key = JSON.stringify([inspect, spacing, input])
    const cached = cache.get(key)
    if (cached !== undefined) return cached
    const value = decodeMeasurement(handle.measure(input, spacing, inspect))
    if (key.length > 4096) return value
    // Repeated passes over a frame and static titles reuse measurements. Bound the cache for animated text.
    if (cache.size >= 512) {
      const oldest = cache.keys().next().value
      if (oldest !== undefined) cache.delete(oldest)
    }
    cache.set(key, value)
    return value
  }
  const shape: Shape = (runs, spacing, origin) => {
    const input: Array<NativeRun> = []
    for (const { key, size, text } of runs) {
      const font = indices.get(key ?? first.name)
      if (font === undefined) return emptyShape
      input.push({ font, size, text })
    }
    return input.length === 0 ? emptyShape : decodeShaped(handle.shape(input, spacing, origin.x, origin.y))
  }
  return new FontSet(Object.fromEntries(files.map(({ name, metrics }) => [name, metrics])), line, {
    defaultFamily: first.name,
    shape,
  })
})

/** Why font bytes can't be read. */
export const Problem = Schema.Literals(["Malformed", "MissingTables", "NoFamilyName", "NoCharacterMap", "NoCharacters"])
export type Problem = typeof Problem.Type

export const describeProblem = (problem: Problem): string => {
  switch (problem) {
    case "Malformed":
      return "its tables are truncated or malformed"
    case "MissingTables":
      return "it lacks one of the head, hhea, hmtx, cmap or name tables"
    case "NoFamilyName":
      return "it has no family name"
    case "NoCharacterMap":
      return "it has no Unicode character map"
    case "NoCharacters":
      return "it maps none of the characters text is measured with"
  }
}

export class FontMetricsError extends Schema.TaggedError<FontMetricsError>()("FontMetricsError", { problem: Problem }) {
  override get message(): string {
    return `The font can't be measured: ${describeProblem(this.problem)}`
  }
}

/** The metrics of the font `family` names, or of the default font. */
export const metricsOf = (fonts: Fonts, family?: string): Metrics | undefined => {
  const key = family ?? fonts.defaultFamily
  return key === undefined ? undefined : fonts.families[key]
}

/** Width of `text` set at `fontSize` in `family`, or in the default font, in pixels. */
export const width = (fonts: Fonts, text: string, fontSize: number, family?: string, letterSpacing = 0): number =>
  lineWidth(fonts, [{ text, size: fontSize, key: family }], letterSpacing)

/** Advance width of a line of styled runs. */
export const lineWidth = (fonts: Fonts, runs: ReadonlyArray<TextRun>, spacing: number): number =>
  measureLine(fonts, runs, spacing, false).width

/**
 * Where each run of a line of styled runs starts and ends, from the line's start, shaped together
 * and ordered as the line is drawn: the kerning between runs is in it, and a right-to-left run
 * sits where bidi puts it.
 */
export const runExtents = (
  fonts: Fonts,
  runs: ReadonlyArray<TextRun>,
  spacing: number,
): ReadonlyArray<readonly [number, number]> => measureLine(fonts, runs, spacing, false).extents

/** Glyph ink and characters that none of the eligible faces could draw. */
export const inspectLine = (fonts: Fonts, runs: ReadonlyArray<TextRun>, spacing: number) =>
  measureLine(fonts, runs, spacing, true)

function measureLine(fonts: Fonts, runs: ReadonlyArray<TextRun>, spacing: number, inspect: boolean): Measurement
function measureLine(fonts: unknown, runs: ReadonlyArray<TextRun>, spacing: number, inspect: boolean): Measurement {
  if (!isLoadedFonts(fonts)) {
    throw new TypeError(
      "Measuring text requires fonts loaded by Assets.fonts or Assets.load from the same version of corte",
    )
  }
  return fonts[MeasureText](runs, spacing, inspect)
}

const FontNames = Schema.Struct({
  full: Schema.optionalKey(Schema.String),
  postscript: Schema.optionalKey(Schema.String),
})
export type FontNames = typeof FontNames.Type
const NativeMetrics = Schema.Struct({ ...Face.fields, ascent: Schema.Finite, descent: Schema.Finite })

type NativeNames = (bytes: Uint8Array, index: number) => FontNames | null | undefined
type ReadMetrics = (bytes: Uint8Array) => typeof NativeMetrics.Type | Problem
const decodeBinding = Schema.decodeUnknownEffect(
  Schema.Struct({
    SkiaText: Schema.declare(Predicate.isFunction),
    fontNames: Schema.declare((value): value is NativeNames => Predicate.isFunction(value)),
    fontMetrics: Schema.declare((value): value is ReadMetrics => Predicate.isFunction(value)),
  }),
)
const decodeNames = Schema.decodeUnknownSync(Schema.NullishOr(FontNames))
const decodeMetrics = Schema.decodeUnknownSync(Schema.Union([NativeMetrics, Problem]))
const binding = Native.open.pipe(
  Effect.flatMap(({ exports, path, platform }) =>
    decodeBinding(exports).pipe(Effect.mapError((cause) => new Native.NativeLoadError({ path, platform, cause }))),
  ),
)

/** The full and PostScript names of one face, read by Skrifa in the native addon. */
export const namesOf = Effect.fnUntraced(function* (bytes: Uint8Array, index: number) {
  const native = yield* binding
  return yield* Effect.try(() => decodeNames(native.fontNames(bytes, index)) ?? undefined)
})

/** The identity and vertical metrics of a font, read by Skrifa in the native addon. */
export const parse = Effect.fnUntraced(function* (bytes: Uint8Array) {
  const native = yield* binding
  const data = yield* Effect.try(() => decodeMetrics(native.fontMetrics(bytes)))
  if (typeof data === "string") return yield* new FontMetricsError({ problem: data })
  const { ascent, descent, ...face } = data
  return { ascent, descent, face } satisfies Metrics
})
