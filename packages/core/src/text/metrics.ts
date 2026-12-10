import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import * as SchemaTransformation from "effect/SchemaTransformation"
import * as Native from "../internal/native.ts"

/**
 * The face a font file holds, as renderers pick it: its family name from the `name` table, its
 * weight from `OS/2`, and whether it is italic. A composition names fonts by its own keys; the
 * SVG names faces this way, so a key needn't match the file.
 */
export const Face = Schema.Struct({
  family: Schema.String,
  weight: Schema.Int,
  style: Schema.Literals(["normal", "italic"]),
})
export type Face = typeof Face.Type

/** One font's character advances and vertical extent, in em. */
export const Metrics = Schema.Struct({
  /** The key the composition declared the font under. */
  family: Schema.String,
  face: Face,
  advances: Schema.Record(Schema.String, Schema.Finite),
  /** Width used for characters the table does not list: the average of the listed ones. */
  fallback: Schema.Finite,
  /** How far the glyphs reach above and below the baseline. */
  ascent: Schema.Finite,
  descent: Schema.Finite,
  /** The characters it has a glyph for, as ranges of code points, first and last, in order. */
  covers: Schema.optionalKey(Schema.Array(Schema.Tuple([Schema.Int, Schema.Int]))),
})
export type Metrics = typeof Metrics.Type

const FontData = Schema.Struct({
  /** The name of the face text that names none is set in; none when there is no face at all. */
  defaultFamily: Schema.optionalKey(Schema.String),
  /** Why there is no face at all: the film declares none, and Google's Inter couldn't be downloaded. */
  unavailable: Schema.optionalKey(Schema.String),
  families: Schema.Record(Schema.String, Metrics),
})
export type Fonts = typeof FontData.Type

interface TextRun {
  readonly text: string
  readonly key: string | undefined
  readonly size: number
}

type ShapedWidth = (runs: ReadonlyArray<TextRun>, spacing: number) => number | undefined

// Keep the native handle with the loaded fonts while the data shared by a view stays serializable.
const shaping = new WeakMap<Fonts, ShapedWidth>()
// Validation at the view boundary preserves the identity of live fonts. JSON carries their metrics.
export const Fonts = Schema.declare(Schema.is(FontData), {
  expected: "font metrics",
  toCodecJson: () => Schema.link<Fonts>()(FontData, SchemaTransformation.passthrough()),
})

const NativeFunction = Schema.declare(Predicate.isFunction)
interface NativeRun extends Omit<TextRun, "key"> {
  readonly font: number
}
interface Shaper {
  readonly width: (runs: ReadonlyArray<NativeRun>, spacing: number) => number
}
const decodeHandle = Schema.decodeUnknownSync(
  Schema.declare(
    (value): value is Shaper => Predicate.hasProperty(value, "width") && Predicate.isFunction(value.width),
  ),
)
const finite = Schema.is(Schema.Finite)

export const prepareShaping = Effect.fnUntraced(function* (
  fonts: Fonts,
  files: ReadonlyArray<{ readonly name: string; readonly bytes: Uint8Array }>,
) {
  const { SkiaText } = yield* binding
  const handle = yield* Effect.try(() => decodeHandle(Reflect.construct(SkiaText, [files.map(({ bytes }) => bytes)])))
  const indices = new Map(files.map(({ name }, index) => [name, index]))
  const cache = new Map<string, number>()
  shaping.set(fonts, (runs, spacing) => {
    const input: Array<NativeRun> = []
    for (const { key, size, text } of runs) {
      const family = key ?? fonts.defaultFamily
      const font = family === undefined ? undefined : indices.get(family)
      if (font === undefined) return undefined
      input.push({ font, size, text })
    }
    const cacheKey = JSON.stringify([spacing, input])
    const cached = cache.get(cacheKey)
    if (cached !== undefined) return cached
    let width: unknown
    try {
      width = handle.width(input, spacing)
    } catch {
      return undefined
    }
    if (!finite(width)) return undefined
    if (cacheKey.length > 4096) return width
    // Repeated passes over a frame and static titles can reuse a measurement. Keep animated text bounded.
    if (cache.size >= 512) {
      const oldest = cache.keys().next().value
      if (oldest !== undefined) cache.delete(oldest)
    }
    cache.set(cacheKey, width)
    return width
  })
})

/** Why font bytes can't be measured. */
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

/** Printable ASCII, Latin-1 and the punctuation and arrows that titles and code tend to use. */
export const defaultCharacters = [
  ...Array.from({ length: 95 }, (_, index) => String.fromCharCode(32 + index)),
  ...Array.from({ length: 96 }, (_, index) => String.fromCharCode(0xa0 + index)),
  // Code points, as a font's character map keys them.
  ...Array.from("…–—‘’“”•·→←↑↓✓✗×€™"),
]

/** The original sample used for fallback widths and conservative text bounds. */
export const defaultSample: ReadonlySet<string> = new Set(defaultCharacters)

// Whether `code` is in one of `ranges`, which are in order.
const within = (ranges: ReadonlyArray<readonly [number, number]>, code: number) => {
  let [low, high] = [0, ranges.length - 1]
  while (low <= high) {
    const middle = (low + high) >> 1
    const [start, end] = ranges[middle] ?? [0, -1]
    if (code < start) high = middle - 1
    else if (code > end) low = middle + 1
    else return true
  }
  return false
}

// Variation selectors choose how the character before them is drawn, as text or as an emoji: a font
// draws that character without a glyph of their own.
const selectors = /^[\u{FE00}-\u{FE0F}\u{E0100}-\u{E01EF}]$/u

/**
 * The characters of `text` its font lacks, each once, which draw as an empty box or nothing, since
 * corte never falls back to another font. Spaces, line breaks and invisible format characters,
 * such as a soft hyphen or an emoji's joiner, and variation selectors don't count. Metrics made without the font's
 * character map can only tell for the characters corte measures.
 */
export const missing = (metrics: Metrics, text: string): ReadonlyArray<string> => [
  ...new Set(
    Array.from(text).filter((character) => {
      if (/^[\p{Z}\p{Cc}\p{Cf}]$/u.test(character) || selectors.test(character)) return false
      const { covers } = metrics
      if (covers !== undefined) return !within(covers, character.codePointAt(0) ?? 0)
      return defaultSample.has(character) && metrics.advances[character] === undefined
    }),
  ),
]

/** Width of `text` set at `fontSize`, in pixels, with `letterSpacing` after every character. */
export const measure = (metrics: Metrics, text: string, fontSize: number, letterSpacing = 0): number => {
  let width = 0
  let characters = 0
  for (const character of text) {
    width += metrics.advances[character] ?? metrics.fallback
    characters++
  }
  return width * fontSize + characters * letterSpacing
}

/** The metrics of the font `family` names, or of the default font: none for a key not declared, or no font at all. */
export const metricsOf = (fonts: Fonts, family?: string): Metrics | undefined => {
  const key = family ?? fonts.defaultFamily
  return key === undefined ? undefined : fonts.families[key]
}

/** Width of `text` set at `fontSize` in `family`, or in the default font, in pixels. */
export const width = (fonts: Fonts, text: string, fontSize: number, family?: string, letterSpacing = 0): number =>
  lineWidth(fonts, [{ text, size: fontSize, key: family }], letterSpacing)

/** Advance width of a line of styled runs, with character metrics for fonts without the shaper. */
export const lineWidth = (fonts: Fonts, runs: ReadonlyArray<TextRun>, spacing: number): number =>
  shaping.get(fonts)?.(runs, spacing) ??
  runs.reduce((total, { key, size, text }) => {
    const metrics = metricsOf(fonts, key)
    return total + (metrics === undefined ? 0 : measure(metrics, text, size, spacing))
  }, 0)

const FontNames = Schema.Struct({
  full: Schema.optionalKey(Schema.String),
  postscript: Schema.optionalKey(Schema.String),
})
export type FontNames = typeof FontNames.Type
const NativeMetrics = Schema.Struct({
  ...Face.fields,
  advances: Metrics.fields.advances,
  ascent: Metrics.fields.ascent,
  descent: Metrics.fields.descent,
  covers: Schema.Array(Schema.Tuple([Schema.Int, Schema.Int])),
})

type NativeNames = (bytes: Uint8Array, index: number) => FontNames | null | undefined
type ReadMetrics = (bytes: Uint8Array) => typeof NativeMetrics.Type | Problem
const decodeBinding = Schema.decodeUnknownEffect(
  Schema.Struct({
    SkiaText: NativeFunction,
    fontNames: Schema.declare((value): value is NativeNames => Predicate.isFunction(value)),
    fontMetrics: Schema.declare((value): value is ReadMetrics => Predicate.isFunction(value)),
  }),
)
const decodeNames = Schema.decodeUnknownSync(Schema.NullishOr(FontNames))
const decodeMetrics = Schema.decodeUnknownSync(Schema.Union([NativeMetrics, Problem]))
const binding = Native.open("corte-skia").pipe(
  Effect.flatMap(({ exports, path, platform }) =>
    decodeBinding(exports).pipe(
      Effect.mapError((cause) => new Native.NativeLoadError({ module: "corte-skia", path, platform, cause })),
    ),
  ),
)

/** The full and PostScript names of one face, read by Skrifa in the native addon. */
export const namesOf = Effect.fnUntraced(function* (bytes: Uint8Array, index: number) {
  const native = yield* binding
  return yield* Effect.try(() => decodeNames(native.fontNames(bytes, index)) ?? undefined)
})

/** The nominal metrics of a font, read by Skrifa in the native addon. */
export const parse = Effect.fnUntraced(function* (
  bytes: Uint8Array,
  family: string,
  characters?: ReadonlyArray<string>,
) {
  const native = yield* binding
  const data = yield* Effect.try(() => decodeMetrics(native.fontMetrics(bytes)))
  if (typeof data === "string") return yield* new FontMetricsError({ problem: data })
  const { advances: all, ascent, descent, covers, ...face } = data
  const advances =
    characters === undefined
      ? all
      : Object.fromEntries(
          characters.flatMap((character) => {
            const advance = all[character]
            return advance === undefined ? [] : [[character, advance]]
          }),
        )
  // Retain the original Latin sample for approximate widths, or use the whole map for other scripts.
  const sampleWidths =
    characters === undefined
      ? Array.from(defaultSample).flatMap((character) => {
          const advance = advances[character]
          return advance === undefined ? [] : [advance]
        })
      : []
  const pool = sampleWidths.length > 0 ? sampleWidths : Object.values(advances)
  if (pool.length === 0) return yield* new FontMetricsError({ problem: "NoCharacters" })
  const fallback = Math.round((pool.reduce((total, width) => total + width, 0) / pool.length) * 10_000) / 10_000
  return { family, face, advances, ascent, descent, covers, fallback } satisfies Metrics
})
