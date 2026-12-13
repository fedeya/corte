import { createHash } from "node:crypto"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"
import * as Digest from "effect/crypto/Digest"
import * as Cache from "@corte/runtime/Cache"
import * as Output from "@corte/core/internal/output"
import * as Source from "@corte/core/internal/render-source"
import corte from "../../../corte/package.json" with { type: "json" }
import { prepare } from "../film.ts"

// A record belongs to one output path in this cache. Never store the film's input or source text.
const RecordJson = Schema.fromJsonString(
  Schema.Union([
    Schema.TaggedStruct("Started", {}),
    Schema.TaggedStruct("Written", {
      source: Schema.String,
      plan: Schema.optionalKey(Schema.String),
      start: Schema.Int,
      frames: Schema.Int,
      bytes: Schema.String,
    }),
  ]),
)
const decode = Schema.decodeOption(RecordJson)
const encode = Schema.encodeSync(RecordJson)

const hash = (text: string) =>
  Digest.Digest.use((digest) => digest.digestHex(Digest.sha256, new TextEncoder().encode(text)))

// Effect's Digest takes a complete buffer. Keep hashing a feature-length movie bounded.
const hashFile = Effect.fnUntraced(function* (file: string) {
  const fs = yield* FileSystem.FileSystem
  const digest = createHash("sha256")
  yield* Stream.runForEach(fs.stream(file, { chunkSize: 1024 * 1024 }), (chunk) =>
    Effect.sync(() => digest.update(chunk)),
  )
  return digest.digest("hex")
})

const recordPath = Effect.fnUntraced(function* (output: string) {
  const path = yield* Path.Path
  return path.join(yield* Cache.directory, "renders", "v1", (yield* hash(path.resolve(output))) + ".json")
})

const write = Effect.fnUntraced(function* (file: string, record: typeof RecordJson.Type) {
  const fs = yield* FileSystem.FileSystem
  yield* Output.publish(file, (temporary) => fs.writeFileString(temporary, encode(record)))
})

// Bun registers ESM imports here as well as CommonJS. Capture just the film's local modules
// during preparation, before rendering and analysis load their own, different backends.
export const open = Effect.fnUntraced(function* (
  film: string,
  input: Option.Option<Schema.Json>,
  nest: Option.Option<string>,
) {
  const path = yield* Path.Path
  const fs = yield* FileSystem.FileSystem
  const before = new Set(Object.keys(require.cache))
  const prepared = yield* prepare(film, input, nest)
  const entry = yield* fs.realPath(film)
  const files = new Set([entry])
  for (const file of Object.keys(require.cache)) {
    if (!before.has(file) && path.isAbsolute(file) && !file.split(path.sep).includes("node_modules")) files.add(file)
  }
  const modules = yield* Effect.forEach([...files].sort(), (file) =>
    Effect.map(hashFile(file), (digest) => [file, digest]),
  )
  const source = yield* hash(
    JSON.stringify({
      version: corte.version,
      entry,
      modules,
      input: Option.getOrUndefined(input),
      nest: Option.getOrUndefined(nest),
    }),
  )
  const plan = yield* Source.fingerprint(prepared)
  return { prepared, source, plan }
})

type Edit = Pick<Effect.Success<ReturnType<typeof open>>, "source" | "plan">

// Mark the attempt before loading the film. On failure or interruption the previous movie stays
// intact, but it cannot be mistaken for the result of this attempt, even for an identical edit.
export const begin = Effect.fnUntraced(function* (output: string) {
  const file = yield* recordPath(output)
  return yield* write(file, { _tag: "Started" }).pipe(
    Effect.as(Option.some(file)),
    Effect.catch((error) =>
      Effect.as(
        Effect.logWarning(`Cannot record this render for corte rhythm: ${error.message}`),
        Option.none<string>(),
      ),
    ),
  )
})

export const publish = <A, E, R>(
  record: Option.Option<string>,
  output: string,
  edit: Edit,
  start: number,
  frames: number,
  render: (temporary: string) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    if (Option.isNone(record)) return yield* render(output)
    // Bind the record to the exact bytes before another writer can replace the destination.
    const { result, bytes } = yield* Output.publish(output, (temporary) =>
      Effect.gen(function* () {
        const result = yield* render(temporary)
        return { result, bytes: yield* hashFile(temporary) }
      }),
    )
    yield* write(record.value, {
      _tag: "Written",
      source: edit.source,
      ...(edit.plan === undefined ? {} : { plan: edit.plan }),
      start,
      frames,
      bytes,
    }).pipe(
      Effect.catch((error) =>
        Effect.logWarning(`Cannot complete the render record for corte rhythm: ${error.message}`),
      ),
    )
    return result
  })

const mismatch = (message: string) => ({ status: "mismatch", message }) as const
const unverified = (message: string) => ({ status: "unverified", message }) as const

export const compare = Effect.fnUntraced(function* (movie: string, edit: Edit, start: number, frames: number) {
  const fs = yield* FileSystem.FileSystem
  const file = yield* recordPath(movie)
  const saved = yield* fs.readFileString(file).pipe(Effect.option, Effect.map(Option.flatMap(decode)))
  if (Option.isNone(saved)) {
    return unverified(
      "No usable local render record. Shot labels and timing assume this file matches the selected edit.",
    )
  }
  const record = saved.value
  if (record._tag === "Started") {
    return mismatch("The last render to this path did not finish successfully. The file may be from an earlier render.")
  }
  if (record.start !== start || record.frames !== frames) {
    return mismatch(
      `This render covers frames [${record.start}, ${record.start + record.frames}), but the selection covers [${start}, ${start + frames}).`,
    )
  }
  if (record.source !== edit.source) {
    return mismatch("The film, its local imports, input, selected nest or corte version changed.")
  }
  if (record.plan !== undefined && edit.plan !== undefined && record.plan !== edit.plan) {
    return mismatch("The prepared edit changed since this render.")
  }
  if ((yield* hashFile(movie)) !== record.bytes) return mismatch("The file contents changed after rendering.")
  if (edit.plan === undefined || record.plan === undefined) {
    return unverified("The file and source match, but the prepared edit cannot be compared.")
  }
  return { status: "matched" } as const
})
