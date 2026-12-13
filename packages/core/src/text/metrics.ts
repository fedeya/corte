import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import * as FontFiles from "@corte/assets/internal/fonts"
import * as Native from "@corte/runtime/Native"
import type { InkCommand } from "../layout/text-command.ts"
import * as Quick from "../internal/quick.ts"

export interface Metrics {
  readonly face: FontFiles.Face
  readonly ascent: number
  readonly descent: number
}

/** A stretch of a paragraph in one font and size, or a badge: a box `badge` wide on its line. */
export interface TextRun {
  readonly text: string
  readonly key: string | undefined
  readonly size: number
  readonly badge?: number | undefined
}

const TextInk = Schema.Struct({ left: Schema.Finite, top: Schema.Finite, right: Schema.Finite, bottom: Schema.Finite })

/**
 * A paragraph as the engine that draws it lays it out: its lines and each run's piece of each line,
 * in UTF-8 bytes of its runs' text joined (a badge as one object replacement character), from each
 * line's start on its baseline. Its clusters come only when it's inspected or given its lines'
 * origins: laying a paragraph out for its lines, which every frame does, doesn't pay for them.
 */
const Laid = Schema.Struct({
  text: Schema.String,
  starts: Schema.Array(Schema.Int),
  lines: Schema.Array(
    Schema.Struct({
      start: Schema.Int,
      end: Schema.Int,
      /** Without the spaces it breaks at; signed, as a letter spacing below the glyphs' runs it back. */
      advance: Schema.Finite,
      pieces: Schema.Array(
        Schema.Struct({
          run: Schema.Int,
          /** Its stretch of the text: from its first cluster on the line to its last. */
          start: Schema.Int,
          end: Schema.Int,
          x: Schema.Finite,
          width: Schema.Finite,
          advance: Schema.Finite,
          ink: Schema.optionalKey(Schema.NullOr(TextInk)),
        }),
      ),
      clusters: Schema.Array(
        Schema.Struct({
          run: Schema.Int,
          start: Schema.Int,
          end: Schema.Int,
          x: Schema.Finite,
          advance: Schema.Finite,
          missing: Schema.Boolean,
          outline: Schema.optionalKey(Schema.NullOr(Schema.String)),
        }),
      ),
      ink: Schema.optionalKey(Schema.NullOr(TextInk)),
    }),
  ),
})
export type Laid = typeof Laid.Type
export type LaidLine = Laid["lines"][number]

/** How to lay a paragraph out: where its lines break, and what else to read from it. */
export interface LayOptions {
  /** The width its lines break at. Without one it breaks only at "\n". */
  readonly width?: number | undefined
  /** Where each line puts ink, and each of its clusters. */
  readonly inspect?: boolean | undefined
  /** Where each line starts on its baseline, to give each cluster, and its outline there. */
  readonly origins?: ReadonlyArray<readonly [number, number]> | undefined
}

type Lay = (runs: ReadonlyArray<TextRun>, spacing: number, options: LayOptions) => Laid
const LayText: unique symbol = Symbol.for("corte/Fonts/lay")
const NativeEngine: unique symbol = Symbol.for("corte/Fonts/engine")
const emptyLaid: Laid = { text: "", starts: [], lines: [] }

// A view needs the live faces a film loaded. Keeping layout on the same value makes a copy
// of the metadata insufficient to act as those faces.
export class FontSet {
  readonly families: Readonly<Record<string, Metrics>>
  readonly defaultFamily?: string
  readonly unavailable?: string
  readonly #lay: Lay
  readonly #engine: Engine | undefined

  constructor(
    families: Readonly<Record<string, Metrics>>,
    lay: Lay,
    options: { readonly defaultFamily?: string; readonly unavailable?: string },
    engine?: Engine,
  ) {
    this.families = families
    this.#lay = lay
    this.#engine = engine
    if (options.defaultFamily !== undefined) this.defaultFamily = options.defaultFamily
    if (options.unavailable !== undefined) this.unavailable = options.unavailable
  }

  get [NativeEngine]() {
    return this.#engine
  }

  [LayText](runs: ReadonlyArray<TextRun>, spacing: number, options: LayOptions): Laid {
    return this.#lay(runs, spacing, options)
  }
}

/** The film's loaded faces and the engine that lays text out in them. */
export const Fonts = Schema.declare(isLoadedFonts, { expected: "loaded fonts from Assets.fonts or Assets.load" })
export type Fonts = typeof Fonts.Type

function isLoadedFonts(value: unknown): value is FontSet {
  return Predicate.hasProperty(value, LayText) && Predicate.isFunction(value[LayText])
}

export const empty = (unavailable?: string): Fonts =>
  new FontSet({}, () => emptyLaid, unavailable === undefined ? {} : { unavailable })

interface NativeRun {
  readonly font: number
  readonly size: number
  readonly text: string
  readonly badge?: number | undefined
}
interface Engine {
  readonly inkOverlap: (
    first: InkCommand,
    second: InkCommand,
    bounds: ReadonlyArray<number>,
  ) => typeof TextInk.Encoded | null
  readonly lay: (
    runs: ReadonlyArray<NativeRun>,
    spacing: number,
    width: number | undefined,
    inspect: boolean,
    origins: ReadonlyArray<readonly [number, number]> | undefined,
  ) => typeof Laid.Encoded
}
const decodeHandle = Schema.decodeUnknownSync(
  Schema.declare(
    (value): value is Engine =>
      Predicate.hasProperty(value, "lay") &&
      Predicate.isFunction(value.lay) &&
      Predicate.hasProperty(value, "inkOverlap") &&
      Predicate.isFunction(value.inkOverlap),
  ),
)
export const readOverlap = Schema.decodeUnknownSync(Schema.NullOr(TextInk))
const decodeLaid = Quick.decodeUnknownSync(Laid)

// The CLI and a film can import separate copies of corte. The engine, like
// layout itself, travels with the loaded faces and their stable fallback order.
export const engineOf = (fonts: FontSet) => fonts[NativeEngine]

// Text.layout runs synchronously inside a pure view. Only that draw records
// its requests. Film can load the faces and evaluate the view with them.
const requests = new WeakMap<
  FontSet,
  { readonly loaded: FontSet; readonly files: Set<FontFiles.FontFile>; pending: boolean }
>()
export const requesting = (defaults: FontSet, fonts: FontSet, files: Set<FontFiles.FontFile>) => {
  const local = new FontSet(
    defaults.families,
    (runs, spacing, options) => fonts[LayText](runs, spacing, options),
    fonts,
  )
  requests.set(local, { loaded: fonts, files, pending: false })
  return local
}
// A layout can be serialized and drawn by another film. The file it
// carries must be the one whose metrics produced the glyph positions.
const origins = new WeakMap<Metrics, FontFiles.FontOrigin>()
export const hasFace = (fonts: FontSet, file: FontFiles.FontFile) => {
  if (!FontFiles.isFontFile(file)) return false
  const metrics = metricsOf(fonts, file.name)
  const origin = metrics === undefined ? undefined : origins.get(metrics)
  return origin !== undefined && FontFiles.sameOrigin(origin, file.origin)
}
export const pending = (fonts: FontSet) => requests.get(fonts)?.pending === true
export const request = (fonts: FontSet, file: FontFiles.FontFile) => {
  const draw = requests.get(fonts)
  if (draw === undefined || draw.pending) return
  draw.files.add(file)
  draw.pending = !hasFace(draw.loaded, file)
}

export const prepare = Effect.fnUntraced(function* (
  files: ReadonlyArray<{ readonly name: string; readonly bytes: Uint8Array; readonly metrics: Metrics }>,
  fallbackCount: number = files.length,
  unavailable?: string,
) {
  const first = files[0]
  if (first === undefined) return empty()
  const { SkiaText } = yield* binding
  const handle = yield* Effect.try(() =>
    decodeHandle(Reflect.construct(SkiaText, [files.map(({ bytes }) => bytes), fallbackCount])),
  )
  const indices = new Map(files.map(({ name }, index) => [name, index]))
  const cache = new Map<string, Laid>()
  const lay: Lay = (runs, spacing, { width, inspect = false, origins }) => {
    const input: Array<NativeRun> = []
    for (const { key, size, text, badge } of runs) {
      if (key === undefined && fallbackCount === 0) return emptyLaid
      const font = indices.get(key ?? first.name)
      if (font === undefined) return emptyLaid
      input.push(badge === undefined ? { font, size, text } : { font, size, text, badge })
    }
    if (input.length === 0) return emptyLaid
    const key = origins === undefined ? JSON.stringify([inspect, spacing, width ?? null, input]) : undefined
    const cached = key === undefined ? undefined : cache.get(key)
    if (cached !== undefined) return cached
    const value = decodeLaid(handle.lay(input, spacing, width, inspect, origins))
    if (key === undefined || key.length > 4096) return value
    // Repeated passes over a frame and static titles reuse layouts. Bound the cache for animated text.
    if (cache.size >= 512) {
      const oldest = cache.keys().next().value
      if (oldest !== undefined) cache.delete(oldest)
    }
    cache.set(key, value)
    return value
  }
  return new FontSet(
    Object.fromEntries(files.map(({ name, metrics }) => [name, metrics])),
    lay,
    fallbackCount > 0 ? { defaultFamily: first.name } : unavailable === undefined ? {} : { unavailable },
    handle,
  )
})

/**
 * Lays styled runs out as one paragraph, as it's drawn: where its lines break and where each run's
 * piece of each line is, and each cluster when `inspect` or `origins` asks for them.
 */
export function lay(fonts: Fonts, runs: ReadonlyArray<TextRun>, spacing: number, options?: LayOptions): Laid
export function lay(fonts: unknown, runs: ReadonlyArray<TextRun>, spacing: number, options: LayOptions = {}): Laid {
  if (!isLoadedFonts(fonts)) {
    throw new TypeError(
      "Laying text out requires fonts loaded by Assets.fonts or Assets.load from the same version of corte",
    )
  }
  return fonts[LayText](runs, spacing, options)
}

export class FontMetricsError extends Schema.TaggedError<FontMetricsError>()("FontMetricsError", {
  problem: FontFiles.Problem,
}) {
  override get message(): string {
    return `The font can't be measured: ${FontFiles.describeProblem(this.problem)}`
  }
}

/** The metrics of the font `family` names, or of the default font. */
export const metricsOf = (fonts: Fonts, family?: string): Metrics | undefined => {
  const key = family ?? fonts.defaultFamily
  const loaded = requests.get(fonts)?.loaded ?? fonts
  return key === undefined || !Object.hasOwn(loaded.families, key) ? undefined : loaded.families[key]
}

// Joiners and variation selectors tell the shaper how to draw the character before them: they need
// no glyph of their own.
const joiners = /\u{200C}|\u{200D}|[\u{FE00}-\u{FE0F}]|[\u{E0100}-\u{E01EF}]/gu

/** Text no declared face has a glyph for, without what needs none. */
export const missingText = (text: string) => text.replaceAll(joiners, "")

/** Where styled runs set on one line put ink, and the characters no declared face could draw. */
export const inspect = (fonts: Fonts, runs: ReadonlyArray<TextRun>, spacing: number) => {
  const laid = lay(fonts, runs, spacing, { inspect: true })
  const bytes = new TextEncoder().encode(laid.text)
  const decoder = new TextDecoder()
  const missing = laid.lines
    .flatMap(({ clusters }) => clusters.filter((cluster) => cluster.missing))
    .map(({ start, end }) => decoder.decode(bytes.subarray(start, end)))
    .join("")
    .replaceAll(joiners, "")
  const inks = laid.lines.flatMap(({ ink }) => (ink === undefined || ink === null ? [] : [ink]))
  const [first] = inks
  return {
    missing,
    ...(first === undefined
      ? {}
      : {
          ink: {
            left: Math.min(...inks.map(({ left }) => left)),
            top: Math.min(...inks.map(({ top }) => top)),
            right: Math.max(...inks.map(({ right }) => right)),
            bottom: Math.max(...inks.map(({ bottom }) => bottom)),
          },
        }),
  }
}

/** Width of `text` set at `fontSize` in `family`, or in the default font, in pixels. */
export const width = (fonts: Fonts, text: string, fontSize: number, family?: string, letterSpacing = 0): number =>
  lineWidth(fonts, [{ text, size: fontSize, key: family }], letterSpacing)

/** Advance width of styled runs set on one line: the widest of its lines, if it has "\n"s. */
export const lineWidth = (fonts: Fonts, runs: ReadonlyArray<TextRun>, spacing: number): number => {
  const { lines } = lay(fonts, runs, spacing)
  return lines.length === 0 ? 0 : Math.max(...lines.map(({ advance }) => advance))
}

const NativeMetrics = Schema.Struct({ ...FontFiles.Face.fields, ascent: Schema.Finite, descent: Schema.Finite })

type NativeNames = (bytes: Uint8Array, index: number) => FontFiles.FontNames | null | undefined
type ReadMetrics = (bytes: Uint8Array) => typeof NativeMetrics.Type | FontFiles.Problem
const decodeBinding = Schema.decodeUnknownEffect(
  Schema.Struct({
    SkiaText: Schema.declare(Predicate.isFunction),
    fontNames: Schema.declare((value): value is NativeNames => Predicate.isFunction(value)),
    fontMetrics: Schema.declare((value): value is ReadMetrics => Predicate.isFunction(value)),
  }),
)
const decodeNames = Schema.decodeUnknownSync(Schema.NullishOr(FontFiles.FontNames))
const decodeMetrics = Schema.decodeUnknownSync(Schema.Union([NativeMetrics, FontFiles.Problem]))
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
export const parse = Effect.fnUntraced(function* (bytes: Uint8Array, origin: FontFiles.FontOrigin) {
  const native = yield* binding
  const data = yield* Effect.try(() => decodeMetrics(native.fontMetrics(bytes)))
  if (typeof data === "string") return yield* new FontMetricsError({ problem: data })
  const { ascent, descent, ...face } = data
  const metrics = { ascent, descent, face }
  origins.set(metrics, origin)
  return metrics
})
