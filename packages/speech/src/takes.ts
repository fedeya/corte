import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as Digest from "effect/crypto/Digest"
import * as Cache from "@corte/runtime/Cache"
import type { Line } from "./line.ts"
import type { Voice, Word } from "@corte/core/Speech"
import { SpeechError } from "./error.ts"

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
      // Named, so a description or a direction never reads as a recording or an intensity.
      ...(line.description === undefined ? [] : [{ description: line.description, audition: line.audition ?? 1 }]),
      ...(line.direction === undefined ? [] : [{ direction: line.direction }]),
      ...(line.parts === undefined ? [] : [{ parts: partsKey(line.parts) }]),
    ]),
  )

// A line's parts as they key a take: the text between, and each word as written, aliased and in IPA.
const partsKey = (parts: ReadonlyArray<string | Word>) =>
  parts.map((part) => (typeof part === "string" ? part : [part.written, part.alias ?? null, part.ipa ?? null]))

// A take an engine of any kind said, by the cast's id: the line, its pace and how it's acted.
export const engineKey = (id: string, language: string | undefined, line: Voice.Line<Voice.Acting>) =>
  keyOf(
    JSON.stringify([
      "engine",
      id,
      language ?? null,
      line.text,
      line.speed ?? null,
      line.intensity ?? null,
      // Only when set, so a take said before directions and pronunciations keeps its key.
      ...(line.direction === undefined ? [] : [{ direction: line.direction }]),
      ...(line.parts === undefined ? [] : [{ parts: partsKey(line.parts) }]),
    ]),
  )

const failed = (message: string) => (cause: unknown) => new SpeechError({ message, cause })

// Where corte keeps takes.
const directory = Effect.gen(function* () {
  const path = yield* Path.Path
  return path.join(yield* Cache.directory.pipe(Effect.mapError(failed("Cannot tell where to cache speech"))), "speech")
})

/** The file a take is kept in, by its key. */
export const takeFile = (key: string) =>
  Effect.gen(function* () {
    const path = yield* Path.Path
    return path.join(yield* directory, `${key}.wav`)
  })

/**
 * Takes kept in corte's cache, a file each by its key: those missing are said, all at once, and
 * written aside and moved into place, so a cut-short run never leaves half a take; then every one is
 * read back, in order.
 */
export const keep = Effect.fnUntraced(function* <L extends { readonly text: string }, E>(
  wanted: ReadonlyArray<{ readonly key: string; readonly line: L }>,
  say: (lines: ReadonlyArray<L>) => Effect.Effect<ReadonlyArray<Uint8Array>, E>,
) {
  if (wanted.length === 0) return []
  const fs = yield* FileSystem.FileSystem
  const kept = yield* directory
  yield* fs.makeDirectory(kept, { recursive: true }).pipe(Effect.mapError(failed(`Cannot create ${kept}`)))
  const files = yield* Effect.forEach(wanted, ({ key, line }) => Effect.map(takeFile(key), (file) => ({ line, file })))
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

/**
 * An engine of your own whose takes corte keeps in its cache, as it keeps a model's: a line is said
 * once, and again only when its text, pace, intensity or direction change, or the cast's `id` does. Give a
 * cloud voice one, so a render doesn't pay for lines already said. The `id` names what says the
 * lines, such as `"elevenlabs/eleven_v3/George"`: corte can't see inside an engine, so change the
 * id whenever the engine would say a line differently, with another voice, model or setting.
 * The cached voice keeps the engine's own errors. Cache failures are `SpeechError`s.
 * The takes are kept as the engine said them, and its `trim` stays the cast's: whether the film
 * takes the silence around them off isn't part of the id.
 *
 * ```ts
 * import { Effect } from "effect"
 * import { Speech } from "corte-video"
 *
 * class Narrator extends Speech.Voice<Narrator>()("film/Narrator") {}
 *
 * declare const say: (text: string) => Effect.Effect<Uint8Array, Speech.SpeechError>
 *
 * export const cast = Narrator.toLayer(
 *   Speech.cached("my-voice-service/v2/narrator", {
 *     language: "en",
 *     speak: (lines) => Effect.forEach(lines, ({ text }) => say(text)),
 *   }),
 * )
 * ```
 *
 * @also tts cache
 * @category voices
 */
export const cached = <const Acts extends Voice.Acting = never, E = never, R = never, Failure = never>(
  id: string,
  build: Voice.Implementation<Acts, Failure> | Effect.Effect<Voice.Implementation<Acts, Failure>, E, R>,
): Effect.Effect<Voice.Implementation<Acts, Failure | SpeechError>, E, R | FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const engine = Effect.isEffect(build) ? yield* build : build
    const platform = yield* Effect.context<FileSystem.FileSystem | Path.Path>()
    // Read off the engine and called on it, so one written as a class, with getters and methods
    // that use `this`, is cached as it is.
    const { language, acts, trim, reads, lexicon } = engine
    const implementation: Voice.Implementation<Acts, Failure | SpeechError> = {
      ...(language === undefined ? {} : { language }),
      ...(acts === undefined ? {} : { acts }),
      ...(reads === undefined ? {} : { reads }),
      ...(lexicon === undefined ? {} : { lexicon }),
      ...(trim === undefined ? {} : { trim }),
      speak: (lines) =>
        Effect.forEach(lines, (line) => Effect.map(engineKey(id, language, line), (key) => ({ line, key }))).pipe(
          Effect.flatMap((wanted) => keep(wanted, (missing) => engine.speak(missing))),
          Effect.provideContext(platform),
        ),
    }
    return implementation
  })
