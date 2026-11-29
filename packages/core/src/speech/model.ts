import { Effect, FileSystem, Path, type Scope } from "effect"
import * as Cache from "./cache.ts"
import { SpeechError } from "./synthesizer.ts"

/** A file of a model, pinned by its size and SHA-256. */
export interface File {
  readonly path: string
  readonly size: number
  readonly sha256: string
}

/** A line to say, with its voice and language settled and checked against the model. */
export interface Take {
  readonly text: string
  readonly voice: string
  readonly language: string
  readonly speed: number | undefined
}

/** A speech model that corte installs into its cache and runs on this machine. */
export interface Model {
  /** What `corte install speech` and `Speech.say` call it. */
  readonly name: string
  readonly title: string
  /** One line for `corte install speech`. */
  readonly description: string
  /** The license of the weights, and what it asks of the videos made with them. */
  readonly license: string
  /** The Hugging Face repository, pinned to a commit. */
  readonly repository: string
  readonly revision: string
  readonly files: ReadonlyArray<File>
  /** The npm packages it runs on, which a project that speaks installs next to corte. */
  readonly packages: ReadonlyArray<string>
  readonly voices: ReadonlyArray<string>
  readonly languages: ReadonlyArray<string>
  /** The voice and language of a line that names none. */
  readonly voice: string
  readonly language: string
  /** Says the takes, in order, with the model's files in `directory`. */
  readonly speak: (directory: string, takes: ReadonlyArray<Take>) => Effect.Effect<
    ReadonlyArray<Uint8Array>,
    SpeechError,
    FileSystem.FileSystem | Path.Path | Scope.Scope
  >
}

export const failed = (message: string) => (cause: unknown) => new SpeechError({ message, cause })

/** How much `corte install speech` downloads for a model, in bytes. */
export const size = (model: Model) => model.files.reduce((total, file) => total + file.size, 0)

/** Where a model lives in corte's cache: one directory per model and commit. */
export const directory = (model: Model) => Effect.gen(function* () {
  const path = yield* Path.Path
  return path.join(yield* Cache.directory, "models", `${model.name}-${model.revision.slice(0, 7)}`)
})

/**
 * Downloads a model into corte's cache, checking every file against its SHA-256. Files already
 * there are kept. Returns the model's directory.
 */
export const install = Effect.fn("Speech.install")(function* (model: Model) {
  const path = yield* Path.Path
  const root = yield* directory(model)
  yield* Effect.forEach(model.files, (file) => Cache.download({
    url: `https://huggingface.co/${model.repository}/resolve/${model.revision}/${file.path}`,
    file: path.join(root, file.path),
    size: file.size,
    sha256: file.sha256,
  }), { discard: true })
  return root
})

/** Whether every file of a model is in the cache, at its size. */
export const installed = (model: Model) => Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = yield* directory(model)
  const present = yield* Effect.forEach(model.files, (file) => fs.stat(path.join(root, file.path)).pipe(
    Effect.map((info) => Number(info.size) === file.size),
    Effect.orElseSucceed(() => false),
  ))
  return present.every(Boolean)
})

export type Ort = typeof import("onnxruntime-node")
export type Tensor = InstanceType<Ort["Tensor"]>
export type Session = import("onnxruntime-node").InferenceSession

// The runtime loads only when a line is said: a composition without speech never needs it.
export const runtime = Effect.tryPromise({
  try: (): Promise<Ort> => import("onnxruntime-node"),
  catch: failed("Speech runs on onnxruntime-node. Install it next to corte: bun add onnxruntime-node"),
})

/** An ONNX session for the scope that says the lines. */
export const session = (ort: Ort, file: string) => Effect.acquireRelease(
  Effect.tryPromise({ try: () => ort.InferenceSession.create(file), catch: failed(`Cannot load ${file}`) }),
  (loaded) => Effect.promise(() => loaded.release()),
)

/** Runs a session and takes one float output. */
export const run = (title: string, session: Session, feeds: Record<string, Tensor>, output: string) =>
  Effect.tryPromise({ try: () => session.run(feeds), catch: failed(`${title} failed to say a line`) }).pipe(
    Effect.flatMap((result) => {
      const data = result[output]?.data
      return data instanceof Float32Array
        ? Effect.succeed(data)
        : Effect.fail(new SpeechError({ message: `${title} returned no ${output}` }))
    }),
  )

/** Reads a file of the model as little-endian float32s. */
export const floats = (bytes: Uint8Array) => new Float32Array(bytes.slice().buffer, 0, Math.floor(bytes.length / 4))

/** Long text is said a few sentences at a time: parts of at most `limit` characters where sentences allow. */
export const chunks = (text: string, limit: number): ReadonlyArray<string> => {
  const result: Array<string> = []
  for (const paragraph of text.trim().split(/\n\s*\n+/).map((part) => part.trim()).filter((part) => part !== "")) {
    let current = ""
    for (const sentence of paragraph.split(/(?<=[.!?])\s+/)) {
      if (current.length + sentence.length + 1 <= limit) current += (current === "" ? "" : " ") + sentence
      else {
        if (current !== "") result.push(current)
        current = sentence
      }
    }
    if (current !== "") result.push(current)
  }
  return result.length === 0 ? [text] : result
}

/** The parts of a line one after another, `breath` seconds apart. */
export const join = (parts: ReadonlyArray<Float32Array>, sampleRate: number, breath: number) => {
  const gap = Math.floor(breath * sampleRate)
  const joined = new Float32Array(parts.reduce((total, part) => total + part.length, 0) + gap * Math.max(0, parts.length - 1))
  let offset = 0
  for (const part of parts) {
    joined.set(part, offset)
    offset += part.length + gap
  }
  return joined
}

/** Mono 16-bit PCM. */
export const wav = (samples: Float32Array, sampleRate: number) => {
  const bytes = new Uint8Array(44 + samples.length * 2)
  const view = new DataView(bytes.buffer)
  const ascii = (at: number, text: string) => {
    for (let index = 0; index < text.length; index++) view.setUint8(at + index, text.charCodeAt(index))
  }
  ascii(0, "RIFF")
  view.setUint32(4, bytes.length - 8, true)
  ascii(8, "WAVEfmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  ascii(36, "data")
  view.setUint32(40, samples.length * 2, true)
  for (let index = 0; index < samples.length; index++) {
    view.setInt16(44 + index * 2, Math.round(Math.max(-1, Math.min(1, samples[index] ?? 0)) * 32767), true)
  }
  return bytes
}
