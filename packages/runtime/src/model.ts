// A download is hashed as it streams in, and Effect's Digest hashes only whole buffers: a model of
// hundreds of megabytes would sit in memory to be checked.
import { createHash } from "node:crypto"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as Ref from "effect/Ref"
import * as Stream from "effect/Stream"
import * as FetchHttpClient from "effect/http/FetchHttpClient"
import * as HttpClient from "effect/http/HttpClient"
import * as Schema from "effect/Schema"
import type * as OnnxRuntime from "onnxruntime-node"
import * as Cache from "./cache.ts"

export class ModelError extends Schema.TaggedError<ModelError>()("ModelError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

export const failed = (message: string) => (cause: unknown) => new ModelError({ message, cause })

const cacheDirectory = Cache.directory.pipe(Effect.mapError(failed("Cannot tell where to cache models")))

/** A file of a model, pinned by its size and SHA-256. */
export interface File {
  readonly path: string
  readonly size: number
  readonly sha256: string
  /**
   * The Hugging Face repository the file comes from, pinned to a commit, when it isn't the model's
   * own: a tokenizer or a decoder another export ships. It lands at the same `path`.
   */
  readonly from?: { readonly repository: string; readonly revision: string } | undefined
}

/** A model that corte downloads into its cache, once, and runs on this machine. */
export interface Download {
  /** What `corte install` calls it. */
  readonly name: string
  readonly title: string
  /** One line for `corte install`. */
  readonly description: string
  /** The license of the weights, and what it asks of the videos made with them. */
  readonly license: string
  /** The Hugging Face repository, pinned to a commit. */
  readonly repository: string
  readonly revision: string
  readonly files: ReadonlyArray<File>
  /** The npm packages it runs on, which a project that uses it installs next to corte. */
  readonly packages: ReadonlyArray<string>
}

/** A file to fetch once and check: its URL, how big it is, and its SHA-256. */
interface Transfer {
  readonly url: string
  readonly file: string
  readonly size: number
  readonly sha256: string
}

/**
 * Fetches a file unless it is already there with the right size, checks its SHA-256 as it
 * streams in, and only then moves it into place.
 */
const download = Effect.fn("Model.download")(function* ({ url, file, size, sha256 }: Transfer) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const present = yield* fs.stat(file).pipe(Effect.option)
  if (Option.isSome(present) && Number(present.value.size) === size) return
  yield* fs
    .makeDirectory(path.dirname(file), { recursive: true })
    .pipe(Effect.mapError(failed(`Cannot create ${path.dirname(file)}`)))
  const partial = `${file}.partial`
  const response = yield* HttpClient.get(url).pipe(
    Effect.provide(FetchHttpClient.layer),
    Effect.mapError(failed(`Cannot download ${url}`)),
  )
  if (response.status !== 200) {
    return yield* new ModelError({ message: `Downloading ${url} returned HTTP ${response.status}` })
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
    return yield* new ModelError({ message: `${url} did not match its checksum: got ${digest}` })
  }
  yield* fs.rename(partial, file).pipe(Effect.mapError(failed(`Cannot store ${file}`)))
})

/** How much a model downloads for a model, in bytes. */
export const size = (model: Download) => model.files.reduce((total, file) => total + file.size, 0)

/** Where a model lives in corte's cache: one directory per model and commit. */
export const directory = (model: Download) =>
  Effect.gen(function* () {
    const path = yield* Path.Path
    return path.join(yield* cacheDirectory, "models", `${model.name}-${model.revision.slice(0, 7)}`)
  })

/**
 * Downloads a model into corte's cache, checking every file against its SHA-256. Files already
 * there are kept. Returns the model's directory.
 */
export const install = Effect.fn("Model.install")(function* (model: Download) {
  const path = yield* Path.Path
  const root = yield* directory(model)
  yield* Effect.forEach(
    model.files,
    (file) =>
      download({
        url: `https://huggingface.co/${file.from?.repository ?? model.repository}/resolve/${file.from?.revision ?? model.revision}/${file.path}`,
        file: path.join(root, file.path),
        size: file.size,
        sha256: file.sha256,
      }),
    { discard: true },
  )
  return root
})

/** Whether every file of a model is in the cache, at its size. */
export const installed = (model: Download) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const root = yield* directory(model)
    const present = yield* Effect.forEach(model.files, (file) =>
      fs.stat(path.join(root, file.path)).pipe(
        Effect.map((info) => Number(info.size) === file.size),
        Effect.orElseSucceed(() => false),
      ),
    )
    return present.every(Boolean)
  })

/** A tensor's data, when the model gives floats. */
export const Float32Data = Schema.instanceOf(Float32Array)

export type Ort = typeof OnnxRuntime
export type Tensor = InstanceType<Ort["Tensor"]>
export type Session = OnnxRuntime.InferenceSession
export type Outputs = OnnxRuntime.InferenceSession.OnnxValueMapType

/** Load ONNX on first use in the calling tool. */
export const runtime = (task: string) =>
  Effect.tryPromise({
    try: (): Promise<Ort> => import("onnxruntime-node"),
    catch: failed(`${task} runs on onnxruntime-node. Install it next to corte: bun add onnxruntime-node`),
  })

/** An ONNX session released when its scope closes. */
export const session = (ort: Ort, file: string) =>
  Effect.acquireRelease(
    Effect.tryPromise({ try: () => ort.InferenceSession.create(file), catch: failed(`Cannot load ${file}`) }),
    (loaded) => Effect.promise(() => loaded.release()),
  )
