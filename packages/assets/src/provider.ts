import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientError from "effect/http/HttpClientError"
import * as HttpClientResponse from "effect/http/HttpClientResponse"
import { FontDownloadError } from "./fonts.ts"
import * as Cache from "@corte/runtime/Cache"
import { family, type GoogleFace } from "./google-family.ts"

// Keep the default independent of the generated catalog.
export const defaultFace = family<400>("Inter")()

// A missing default is reported where a frame first needs it.
export const unavailable = (error: FontDownloadError) =>
  `Could not download ${error.family} (${error.status === undefined ? String(error.cause) : `HTTP ${error.status}`}). Try again online`

// How long a request to Google gets before the download fails.
const timeout = "15 seconds"

const cssUrl = ({ family, weight, style }: GoogleFace) =>
  `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family)}:${style === "italic" ? `ital,wght@1,${weight}` : `wght@${weight}`}`

/**
 * The file of a Google face: from corte's cache, or downloaded into it. Asked without a browser's
 * User-Agent, Google's CSS API serves one static TrueType file per face, every script in it.
 */
export const resolve = Effect.fnUntraced(function* (asset: string, face: GoogleFace) {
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
