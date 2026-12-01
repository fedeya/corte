import { createHash } from "node:crypto"
import * as Config from "effect/Config"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as Ref from "effect/Ref"
import * as Stream from "effect/Stream"
import * as FetchHttpClient from "effect/http/FetchHttpClient"
import * as HttpClient from "effect/http/HttpClient"
import { SpeechError } from "./synthesizer.ts"

/** Where corte keeps what it downloads and synthesizes: `$CORTE_CACHE`, else `~/.cache/corte`. */
export const directory = Effect.gen(function* () {
  const path = yield* Path.Path
  const read = (name: string) => Config.String(name).pipe(Config.option)
  const explicit = yield* read("CORTE_CACHE")
  if (Option.isSome(explicit)) return path.resolve(explicit.value)
  const xdg = yield* read("XDG_CACHE_HOME")
  if (Option.isSome(xdg)) return path.join(xdg.value, "corte")
  const home = yield* read("HOME")
  return Option.isSome(home) ? path.join(home.value, ".cache", "corte") : path.resolve(".corte-cache")
}).pipe(Effect.mapError((cause) => new SpeechError({ message: "Cannot tell where to cache speech", cause })))

/** A file to fetch once and check: its URL, how big it is, and its SHA-256. */
export interface Download {
  readonly url: string
  readonly file: string
  readonly size: number
  readonly sha256: string
}

/**
 * Fetches a file unless it is already there with the right size, checks its SHA-256 as it
 * streams in, and only then moves it into place.
 */
export const download = Effect.fn("Speech.download")(function* ({ url, file, size, sha256 }: Download) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const present = yield* fs.stat(file).pipe(Effect.option)
  if (Option.isSome(present) && Number(present.value.size) === size) return
  const failed = (message: string) => (cause: unknown) => new SpeechError({ message, cause })
  yield* fs
    .makeDirectory(path.dirname(file), { recursive: true })
    .pipe(Effect.mapError(failed(`Cannot create ${path.dirname(file)}`)))
  const partial = `${file}.partial`
  const response = yield* HttpClient.get(url).pipe(
    Effect.provide(FetchHttpClient.layer),
    Effect.mapError(failed(`Cannot download ${url}`)),
  )
  if (response.status !== 200) {
    return yield* new SpeechError({ message: `Downloading ${url} returned HTTP ${response.status}` })
  }
  const hash = createHash("sha256")
  const received = yield* Ref.make(0)
  const reported = yield* Ref.make(0)
  yield* Effect.logInfo(`Downloading ${path.basename(file)} (${(size / 1e6).toFixed(0)} MB)`)
  yield* response.stream.pipe(
    Stream.tap((chunk) =>
      Effect.gen(function* () {
        hash.update(chunk)
        const total = yield* Ref.updateAndGet(received, (bytes) => bytes + chunk.length)
        const tenths = Math.floor((10 * total) / size)
        if (tenths > (yield* Ref.get(reported)) && size > 20e6) {
          yield* Ref.set(reported, tenths)
          yield* Effect.logInfo(`${path.basename(file)}: ${tenths * 10}%`)
        }
      }),
    ),
    Stream.run(fs.sink(partial)),
    Effect.mapError(failed(`Cannot download ${url}`)),
  )
  const digest = hash.digest("hex")
  if (digest !== sha256) {
    yield* fs.remove(partial).pipe(Effect.ignore)
    return yield* new SpeechError({ message: `${url} did not match its checksum: got ${digest}` })
  }
  yield* fs.rename(partial, file).pipe(Effect.mapError(failed(`Cannot store ${file}`)))
})
