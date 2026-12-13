import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as Digest from "effect/crypto/Digest"
import * as Cache from "./cache.ts"
import { type Line, SpeechError } from "./line.ts"
import type { Voice } from "./voice.ts"

// The takes corte keeps: a line is said once, written into corte's cache under a key of everything
// that changes how it sounds, and read from there until one of them changes.

// With WebCrypto's SHA-256, which every runtime corte runs on has: a take's settings, not a secret.
export const sha256 = (bytes: Uint8Array) =>
  Digest.Digest.use((digest) => digest.digestHex(Digest.sha256, bytes)).pipe(Effect.provide(Digest.layerWebCrypto))

const encoder = new TextEncoder()

// A take's key: the first half of its description's SHA-256, in hex.
const keyOf = (described: string) => Effect.map(sha256(encoder.encode(described)), (hex) => hex.slice(0, 32))

// A take is the line, its settings and what said it. "as said" tells the takes kept as a model
// said them, which the film trims or plays whole, from those kept before under "trimmed", without
// the silence around them: a take kept that way can't be played whole, so it's said again.
export const takeKey = (engine: string, line: Line, recording: string | undefined) =>
  keyOf(
    JSON.stringify([
      "as said",
      engine,
      line.model ?? null,
      line.text,
      line.voice ?? null,
      line.language ?? null,
      line.speed ?? null,
      // Only when set, so a take said before intensities or recorded voices keeps its key.
      ...(line.intensity === undefined ? [] : [line.intensity]),
      ...(recording === undefined ? [] : [recording]),
    ]),
  )

// A take an engine of any kind said, by the cast's id: the line, its pace and how it's acted.
export const engineKey = (id: string, language: string | undefined, line: Voice.Line<Voice.Acting>) =>
  keyOf(JSON.stringify(["engine", id, language ?? null, line.text, line.speed ?? null, line.intensity ?? null]))

/**
 * Takes kept in corte's cache, a file each by its key: those missing are said, all at once, and
 * written aside and moved into place, so a cut-short run never leaves half a take; then every one is
 * read back, in order.
 */
export const keep = Effect.fnUntraced(function* <L extends { readonly text: string }>(
  wanted: ReadonlyArray<{ readonly key: string; readonly line: L }>,
  say: (lines: ReadonlyArray<L>) => Effect.Effect<ReadonlyArray<Uint8Array>, SpeechError>,
) {
  if (wanted.length === 0) return []
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const failed = (message: string) => (cause: unknown) => new SpeechError({ message, cause })
  const directory = path.join(yield* Cache.directory, "speech")
  yield* fs.makeDirectory(directory, { recursive: true }).pipe(Effect.mapError(failed(`Cannot create ${directory}`)))
  const files = wanted.map(({ key, line }) => ({ line, file: path.join(directory, `${key}.wav`) }))
  const missing = yield* Effect.filter(files, ({ file }) =>
    fs.exists(file).pipe(
      Effect.map((exists) => !exists),
      Effect.orElseSucceed(() => true),
    ),
  )
  if (missing.length > 0) {
    yield* Effect.logInfo(`Saying ${missing.length} ${missing.length === 1 ? "line" : "lines"}`)
    const said = yield* say(missing.map(({ line }) => line))
    yield* Effect.forEach(
      missing,
      Effect.fnUntraced(function* ({ file, line }, index) {
        const bytes = said[index]
        if (bytes === undefined) return yield* new SpeechError({ message: `Nothing was said for "${line.text}"` })
        yield* fs.writeFile(`${file}.partial`, bytes).pipe(Effect.mapError(failed(`Cannot write ${file}`)))
        yield* fs.rename(`${file}.partial`, file).pipe(Effect.mapError(failed(`Cannot write ${file}`)))
      }),
      { discard: true },
    )
  }
  return yield* Effect.forEach(files, ({ file }) =>
    fs.readFile(file).pipe(Effect.mapError(failed(`Cannot read ${file}`))),
  )
})
