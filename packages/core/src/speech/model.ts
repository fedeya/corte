import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import type * as OnnxRuntime from "onnxruntime-node"
import { mono16 } from "../internal/wav.ts"
import * as Cache from "./cache.ts"
import { SpeechError } from "./synthesizer.ts"
import type { Voice } from "./voice.ts"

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
  /** How much it acts, from 0 to 2; only for a model that `acts` it. */
  readonly intensity: number | undefined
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

/** A speech model that corte installs into its cache and runs on this machine. */
export interface Model<Acts extends Voice.Acting = never> extends Download {
  readonly voices: ReadonlyArray<string>
  readonly languages: ReadonlyArray<string>
  /** The voice and language of a line that names none. */
  readonly voice: string
  readonly language: string
  /** How it can act a line, as its `Speech.Cast` entry types it: none unless set. */
  readonly acts?: ReadonlyArray<Acts>
  /** Whether it copies a voice from a recording, named by its file URL, besides its own voices. */
  readonly copies?: boolean
  /**
   * Raised when corte changes how the model says a line, as a fix does: it keys the cache, so
   * takes said the old way are said again.
   */
  readonly takes?: number
  /** Says the takes, in order, with the model's files in `directory`. */
  readonly speak: (
    directory: string,
    takes: ReadonlyArray<Take>,
  ) => Effect.Effect<ReadonlyArray<Uint8Array>, SpeechError, FileSystem.FileSystem | Path.Path | Scope.Scope>
}

export const failed = (message: string) => (cause: unknown) => new SpeechError({ message, cause })

/** How much `corte install speech` downloads for a model, in bytes. */
export const size = (model: Download) => model.files.reduce((total, file) => total + file.size, 0)

/** Where a model lives in corte's cache: one directory per model and commit. */
export const directory = (model: Download) =>
  Effect.gen(function* () {
    const path = yield* Path.Path
    return path.join(yield* Cache.directory, "models", `${model.name}-${model.revision.slice(0, 7)}`)
  })

/**
 * Downloads a model into corte's cache, checking every file against its SHA-256. Files already
 * there are kept. Returns the model's directory.
 */
export const install = Effect.fn("Speech.install")(function* (model: Download) {
  const path = yield* Path.Path
  const root = yield* directory(model)
  yield* Effect.forEach(
    model.files,
    (file) =>
      Cache.download({
        url: `https://huggingface.co/${model.repository}/resolve/${model.revision}/${file.path}`,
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

// The runtime loads only when a line is said: a composition without speech never needs it.
export const runtime = Effect.tryPromise({
  try: (): Promise<Ort> => import("onnxruntime-node"),
  catch: failed("Speech runs on onnxruntime-node. Install it next to corte: bun add onnxruntime-node"),
})

/** An ONNX session for the scope that says the lines. */
export const session = (ort: Ort, file: string) =>
  Effect.acquireRelease(
    Effect.tryPromise({ try: () => ort.InferenceSession.create(file), catch: failed(`Cannot load ${file}`) }),
    (loaded) => Effect.promise(() => loaded.release()),
  )

/** Runs a session and takes one float output. */
export const run = (title: string, session: Session, feeds: Record<string, Tensor>, output: string) =>
  Effect.tryPromise({ try: () => session.run(feeds), catch: failed(`${title} failed to say a line`) }).pipe(
    Effect.flatMap((result) => {
      const data = result[output]?.data
      return Schema.is(Float32Data)(data)
        ? Effect.succeed(data)
        : Effect.fail(new SpeechError({ message: `${title} returned no ${output}` }))
    }),
  )

/**
 * Reads bytes of a model as little-endian float32s, into an array of their own. Bun reads files
 * into Buffers, whose `slice` shares memory instead of copying, so the bytes are read one by one.
 */
export const floats = (bytes: Uint8Array) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return Float32Array.from({ length: Math.floor(bytes.length / 4) }, (_, index) => view.getFloat32(index * 4, true))
}

/** Long text is said a few sentences at a time: parts of at most `limit` characters where sentences allow. */
export const chunks = (text: string, limit: number): ReadonlyArray<string> => {
  const result: Array<string> = []
  for (const paragraph of text
    .trim()
    .split(/\n\s*\n+/)
    .map((part) => part.trim())
    .filter((part) => part !== "")) {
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
  const joined = new Float32Array(
    parts.reduce((total, part) => total + part.length, 0) + gap * Math.max(0, parts.length - 1),
  )
  let offset = 0
  for (const part of parts) {
    joined.set(part, offset)
    offset += part.length + gap
  }
  return joined
}

/** Mono 16-bit PCM. */
export const wav = mono16
