import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Digest from "effect/crypto/Digest"
import * as Option from "effect/Option"
import * as Layer from "effect/Layer"
import * as Path from "effect/Path"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import { Timing } from "../film/timing.ts"
import * as Internal from "../film/definition.ts"
import * as Film from "../film/value.ts"
import * as Shots from "../film/shots.ts"
import * as Replay from "../speech/replay.ts"
import * as SourceThreads from "../pixels/threads.ts"

/** A film module couldn't be loaded or didn't export a film entry.
 * @category errors
 */
export class OpenError extends Schema.TaggedError<OpenError>("corte/Movie/OpenError")("OpenError", {
  file: Schema.String,
  detail: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  override get message() {
    return this.detail
  }
}

export const Source = Schema.Struct({
  file: Schema.String,
  input: Schema.optionalKey(Schema.Json),
  nest: Schema.optionalKey(Schema.String),
  roles: Schema.optionalKey(Schema.Array(Replay.Role)),
})
export type Source = typeof Source.Type

// Compare the actual prepared edit, including shot props, in every runtime.
// A timeline that cannot cross this boundary keeps its scene functions here.
const encodeTiming = Schema.encodeOption(Schema.fromJsonString(Schema.toCodecJson(Timing)))
export const fingerprint = <E>(prepared: Film.Prepared<E>) =>
  Effect.gen(function* () {
    const encoded = encodeTiming(prepared.layout.timing)
    if (Option.isNone(encoded)) return undefined
    // A child can change its shots without changing the duration or props of its parent.
    const nests = []
    for (const [name, { size, timing }] of prepared.layout.nests) {
      const nested = encodeTiming(timing)
      if (Option.isNone(nested)) return undefined
      nests.push([name, size, nested.value])
    }
    const input = new TextEncoder().encode(JSON.stringify([prepared.video, encoded.value, nests]))
    return yield* Digest.Digest.use((digest) => digest.digestHex(Digest.sha256, input)).pipe(
      Effect.provide(Digest.layerWebCrypto),
    )
  })

const sourceId = Symbol("corte/Movie/Source")
const isSource = Schema.is(Source)
const isFrameError = Schema.is(Film.FrameError)

// Only the exact prepared value can be reopened. A copy with a new sceneAt
// must execute that function, even if it was made by spreading the original.
export const sourceOf = <E>(prepared: Film.Prepared<E>) =>
  Predicate.hasProperty(prepared, sourceId) && isSource(prepared[sourceId]) ? prepared[sourceId] : undefined

const load = Effect.fn("Movie.open")(function* (file: string) {
  const path = yield* Path.Path
  const url = yield* path.toFileUrl(file)
  const module: unknown = yield* SourceThreads.discover(
    Effect.tryPromise({
      try: () => import(url.href),
      catch: (cause) =>
        new OpenError({
          file,
          cause,
          detail: `Cannot load the film ${file}: ${cause instanceof Error ? cause.message : String(cause)}`,
        }),
    }),
  )
  const film = Predicate.hasProperty(module, "default") ? module.default : undefined
  if (Film.isEntry(film)) return film
  return yield* new OpenError({
    file,
    detail: Film.isFilm(film)
      ? `${file} exports a film that isn't an entry. Export it as \`export default Film.entry(film)\`, which checks that it needs only what corte provides.`
      : `${file} must export its film as default: \`export default Film.entry(film)\``,
  })
})

const mark = <E>(prepared: Film.Prepared<E>, source: Source) => {
  // A provided Layer can load mutable data and must be acquired just once.
  if (Predicate.hasProperty(prepared, Internal.BoundId)) return prepared
  Object.defineProperty(prepared, sourceId, { value: source })
  for (const [nest, nested] of prepared[Internal.NestsId]) {
    Object.defineProperty(nested, sourceId, { value: { ...source, nest } })
  }
  return prepared
}

const read = Effect.fnUntraced(function* (source: Source) {
  const film = yield* load(source.file)
  const props = yield* Film.decodeInput(film, source.input)
  const session = yield* Replay.Session
  if (session?._tag === "Replay") return { prepared: yield* Film.prepare(film, props), source }
  const roles = new Map<string, typeof Replay.Role.Type>()
  const prepared = yield* Film.prepare(film, props).pipe(
    Effect.provideService(Replay.Session, { _tag: "Capture", roles }),
  )
  return { prepared, source: roles.size === 0 ? source : { ...source, roles: [...roles.values()] } }
})

export const prepare = Effect.fnUntraced(function* (source: Source) {
  const opened = yield* read(source)
  const prepared = mark(opened.prepared, opened.source)
  return source.nest === undefined ? prepared : yield* Shots.findNest(prepared, source.nest)
})

/** A dynamically loaded film failed during preparation or drawing. Its original error is in `cause`.
 * @category errors
 */
export class EntryError extends Schema.TaggedError<EntryError>("corte/Movie/EntryError")("EntryError", {
  file: Schema.String,
  cause: Schema.Defect(),
}) {
  override get message() {
    return `${this.file}: ${this.cause instanceof Error ? this.cause.message : String(this.cause)}`
  }
}

const checked = (film: Film.Prepared<unknown>, file: string): Film.Prepared<EntryError> => {
  const failure = (cause: unknown) => (isFrameError(cause) ? cause : new EntryError({ file, cause }))
  // Map each definition once, even when several cuts place the same nest.
  const nests = new Map<string, Film.Prepared<EntryError>>()
  const wrap = (cut: Film.Prepared<unknown>): Film.Prepared<EntryError> => ({
    ...cut,
    sceneAt: (frame) => Effect.mapError(cut.sceneAt(frame), failure),
    [Internal.StillId]: (...args) => Effect.mapError(cut[Internal.StillId](...args), failure),
    [Internal.NestsId]: nests,
  })
  for (const [name, nested] of film[Internal.NestsId]) nests.set(name, wrap(nested))
  return wrap(film)
}

/**
 * Opens and prepares the default `Film.entry` of a local module. Give it the JSON input a
 * film's props decode. Pick a nest with `Film.nestOf`. Use this for a file whose scene
 * code can be loaded in several processes. Keep the file, its imports and assets stable
 * until the render ends. For a film value, use `Film.prepare`.
 *
 * @category rendering
 */
export const open = Effect.fnUntraced(function* (file: string, options: { readonly input?: unknown } = {}) {
  const path = yield* Path.Path
  const source = yield* Schema.decodeUnknownEffect(Source)({
    file: path.resolve(file),
    ...(options.input === undefined ? {} : { input: options.input }),
  })
  const pool = yield* Effect.tryPromise({
    try: () => import("../pixels/workers/pool.ts"),
    catch: (cause) => new OpenError({ file, cause, detail: `Cannot load the source workers for ${file}` }),
  })
  const context = yield* Layer.build(pool.layer(source.file, undefined))
  const opened = yield* read(source).pipe(
    Effect.provide(context),
    Effect.mapError((cause) =>
      Schema.is(OpenError)(cause) || Schema.isSchemaError(cause) ? cause : new EntryError({ file: source.file, cause }),
    ),
  )
  return mark(checked(opened.prepared, source.file), opened.source)
})

// Supplied by renderers that can draw in a fresh process.
export const WorkerUrl = Context.Reference<URL | undefined>("corte/Movie/WorkerUrl", { defaultValue: () => undefined })
