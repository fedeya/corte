import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientError from "effect/http/HttpClientError"
import * as HttpClientResponse from "effect/http/HttpClientResponse"
import * as Cache from "@corte/runtime/Cache"
import * as Files from "./files.ts"

// The font faces a film declares, as values: `Assets.font` makes one from a file, and
// `GoogleFonts` from a face of a Google Fonts family, which this module downloads into corte's cache.

const FontFileTypeId = "~corte/Assets/FontFile"

/** A face of a Google Fonts family. */
const GoogleFace = Schema.Struct({
  family: Schema.String,
  weight: Schema.Finite,
  style: Schema.Literals(["normal", "italic"]),
})
export type GoogleFace = typeof GoogleFace.Type

/**
 * A font face a film sets text in, made once as a value: `Assets.font("Brand", url)` for a
 * file, `GoogleFonts.Inter({ weight: 700 })` for a Google face. Set text
 * with `.style({ font: Brand })`: text names it by its value, so a misspelled name doesn't compile.
 *
 * @category models
 */
export const FontFile = Schema.Struct({
  [FontFileTypeId]: Schema.Literal(FontFileTypeId),
  name: Schema.String,
  origin: Schema.Union([
    Schema.TaggedStruct("File", { file: Files.FileSource, face: Schema.optionalKey(Schema.String) }),
    Schema.TaggedStruct("Google", GoogleFace.fields),
  ]),
})
export type FontFile = typeof FontFile.Type
export type FontOrigin = FontFile["origin"]

/**
 * Whether a value is an `Assets.FontFile`.
 *
 * @category guards
 */
export const isFontFile = (u: unknown): u is FontFile => Predicate.hasProperty(u, FontFileTypeId)

export const make = (name: string, origin: FontOrigin): FontFile => ({ [FontFileTypeId]: FontFileTypeId, name, origin })

/** The name a Google face goes by unless given one: `Inter`, `Inter 700`, `Inter 700 italic`. */
export const googleName = ({ family, weight, style }: GoogleFace): string =>
  [family, ...(weight === 400 ? [] : [String(weight)]), ...(style === "italic" ? ["italic"] : [])].join(" ")

/** The face of Google's Inter a film sets its text in when it declares no font. */
export const defaultFace: GoogleFace = { family: "Inter", weight: 400, style: "normal" }

/**
 * A Google face couldn't be downloaded: offline, or Google doesn't serve it. A face downloads once,
 * into corte's cache (`$CORTE_CACHE`, else `~/.cache/corte`), and loads offline from then on.
 *
 * @category errors
 */
export class FontDownloadError extends Schema.TaggedError<FontDownloadError>("corte/Assets/FontDownloadError")(
  "FontDownloadError",
  {
    asset: Schema.String,
    family: Schema.String,
    weight: Schema.Finite,
    style: Schema.Literals(["normal", "italic"]),
    url: Schema.String,
    /** The HTTP status Google answered with, when it answered: it doesn't serve the face. */
    status: Schema.optionalKey(Schema.Finite),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    const face = `${this.family} ${this.weight}${this.style === "italic" ? " italic" : ""}`
    return this.status === undefined
      ? `Cannot download the Google font "${this.asset}" (${face}) from ${this.url}: connect once to keep it in corte's cache, or declare a file with Assets.font`
      : `Google doesn't serve the font "${this.asset}" (${face}): ${this.url} answered ${this.status}. Pick a weight and style its family has, or declare a file with Assets.font`
  }
}

// How long a request to Google gets before the download fails.
const timeout = "15 seconds"

const cssUrl = ({ family, weight, style }: GoogleFace) =>
  `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family)}:${style === "italic" ? `ital,wght@1,${weight}` : `wght@${weight}`}`

/**
 * The file of a Google face: from corte's cache, or downloaded into it. Asked without a browser's
 * User-Agent, Google's CSS API serves one static TrueType file per face, every script in it.
 */
export const google = Effect.fnUntraced(function* (asset: string, face: GoogleFace) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const css = cssUrl(face)
  const { family, weight, style } = face
  const failed = (url: string) => (cause: unknown) => {
    const status = HttpClientError.isHttpClientError(cause) ? cause.response?.status : undefined
    return new FontDownloadError({
      asset,
      family,
      weight,
      style,
      url,
      ...(status === undefined ? {} : { status }),
      cause,
    })
  }
  const root = yield* Cache.directory.pipe(Effect.mapError(failed(css)))
  const file = path.join(
    root,
    "fonts",
    "google",
    face.family,
    `${face.weight}${face.style === "italic" ? "-italic" : ""}.ttf`,
  )
  if (yield* fs.exists(file).pipe(Effect.orElseSucceed(() => false))) return file
  const client = yield* HttpClient.HttpClient
  // A network that never answers fails the download in a while, as one that's down does at once.
  const answered = (url: string) =>
    Effect.timeoutOrElse({ duration: timeout, orElse: () => Effect.fail(failed(url)(`no answer in ${timeout}`)) })
  const stylesheet = yield* client.get(css).pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap((response) => response.text),
    Effect.mapError(failed(css)),
    answered(css),
  )
  const url = /url\((https:[^)]+)\)\s*format\('truetype'\)/.exec(stylesheet)?.[1]
  if (url === undefined) return yield* failed(css)("Google served no TrueType file for it")
  const bytes = yield* client.get(url).pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap((response) => response.arrayBuffer),
    Effect.mapError(failed(url)),
    answered(url),
  )
  // Written beside its place under a name of its own, then moved there: another render downloading
  // the same face at once never reads half a file.
  const partial = `${file}.${crypto.randomUUID()}.partial`
  yield* Effect.gen(function* () {
    yield* fs.makeDirectory(path.dirname(file), { recursive: true })
    yield* fs.writeFile(partial, new Uint8Array(bytes))
    yield* fs.rename(partial, file)
  }).pipe(Effect.mapError(failed(url)))
  return file
})

// Prepared drawers share the film's live font table. A later frame may add another face.
export const Faces = Context.Reference<ReadonlyArray<{ readonly name: string; readonly bytes: Uint8Array }>>(
  "corte/Assets/Faces",
  { defaultValue: () => [] },
)
