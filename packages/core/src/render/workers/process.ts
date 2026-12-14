import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import * as Encoding from "../encoding/encode.ts"
import { FrameIndex } from "../../time/frame-index.ts"
import * as Measure from "../measure.ts"
import { Concurrency } from "../plan.ts"
import { Source } from "../source.ts"
import * as Reuse from "../reuse.ts"

/** A render worker failed or an incremental render lacks a device identity.
 * @category errors
 */
export class RenderError extends Schema.TaggedError<RenderError>("corte/Movie/RenderError")("RenderError", {
  reason: Schema.TaggedUnion({
    CacheUnsupported: {},
    WorkerFailed: { startFrame: FrameIndex, durationInFrames: Schema.Int, detail: Schema.String },
  }),
}) {
  override get message() {
    const reason = this.reason
    return reason._tag === "CacheUnsupported"
      ? "Incremental rendering needs Rasterizer.Device to identify cached pixels. Provide it with the rasterizer or turn off incremental rendering."
      : `Rendering frames ${reason.startFrame} to ${reason.startFrame + reason.durationInFrames - 1} ${reason.detail}`
  }
}

export const Work = Schema.Struct({
  cpuMs: Schema.Finite,
  waitMs: Schema.Finite,
  rssMiB: Schema.Finite,
  parts: Schema.Array(Measure.Part),
})

export const Range = Schema.Struct({
  startFrame: FrameIndex,
  durationInFrames: Schema.Int,
  directory: Schema.String,
  format: Encoding.Format,
  encoder: Encoding.H264Encoder,
  crf: Schema.optionalKey(Encoding.Crf),
  maxBitrate: Schema.optionalKey(Encoding.Bitrate),
  concurrency: Concurrency,
  encoderCores: Concurrency,
  cache: Schema.optionalKey(Schema.Struct({ device: Schema.String, directory: Schema.String })),
})
export type Range = typeof Range.Type

export const Job = Schema.fromJsonString(
  Schema.Struct({
    source: Source,
    takes: Schema.Array(Schema.String),
    readings: Schema.Boolean,
    fingerprint: Schema.String,
    range: Range,
    gpu: Schema.Boolean,
    device: Schema.String,
  }),
)
export type Job = typeof Job.Type

export const Origin = Schema.Literals(["drawn", "frame", "segment"])
export const Event = Schema.TaggedUnion({
  Frame: {
    frame: FrameIndex,
    color: Schema.String,
    sceneMs: Schema.Finite,
    rasterMs: Schema.Finite,
    origin: Origin,
    thumbnail: Schema.optionalKey(
      Schema.Struct({ width: Schema.Int, height: Schema.Int, rgba: Schema.Uint8ArrayFromBase64 }),
    ),
    worker: Schema.optionalKey(Work),
  },
  Finished: {
    pieces: Schema.Int,
    cpuMs: Schema.Finite,
    cache: Schema.optionalKey(Schema.Struct({ stats: Reuse.Stats, framesReused: Schema.Int, planMs: Schema.Finite })),
  },
})
export type Event = typeof Event.Type

const message = Schema.fromJsonString(Event)
const marker = "\u001ecorte "
const encode = Schema.encodeSync(message)
const decode = Schema.decodeOption(message)
export const line = (event: Event) => marker + encode(event)

export const spawn = (url: URL, job: Job) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
      const input = path.join(job.range.directory, "job.json")
      yield* fs.writeFileString(input, yield* Schema.encodeEffect(Job)(job))
      const script = yield* path.fromFileUrl(url)
      const child = yield* spawner.spawn(
        ChildProcess.make(process.execPath, [script, input], {
          ...(job.range.cache === undefined
            ? {}
            : { env: { CORTE_CACHE: job.range.cache.directory }, extendEnv: true }),
          stdin: "ignore",
          stdout: "ignore",
          forceKillAfter: "2 seconds",
        }),
      )
      const tail: Array<string> = []
      const { startFrame, durationInFrames } = job.range
      const failed = (why: string) =>
        new RenderError({
          reason: { _tag: "WorkerFailed", startFrame, durationInFrames, detail: `${why}.\n${tail.join("\n")}` },
        })
      let ended = false
      const frames = new Set<number>()
      const events = child.stderr.pipe(
        Stream.decodeText(),
        Stream.splitLines,
        Stream.mapEffect((text) =>
          Effect.gen(function* () {
            if (!text.startsWith(marker)) {
              tail.push(text)
              if (tail.length > 12) tail.shift()
              return Option.none<Event>()
            }
            const read = decode(text.slice(marker.length))
            if (Option.isNone(read) || ended) return yield* failed("received an invalid worker message")
            const event = read.value
            if (event._tag === "Finished") {
              if (
                event.pieces < 1 ||
                event.pieces > durationInFrames ||
                frames.size !== durationInFrames ||
                (job.range.cache !== undefined) !== (event.cache !== undefined)
              ) {
                return yield* failed("received an incomplete result")
              }
              ended = true
            } else {
              const { frame, thumbnail } = event
              if (
                frame < startFrame ||
                frame >= startFrame + durationInFrames ||
                frames.has(frame) ||
                (thumbnail !== undefined && thumbnail.rgba.length !== thumbnail.width * thumbnail.height * 4)
              ) {
                return yield* failed("received an invalid frame")
              }
              frames.add(frame)
            }
            return read
          }),
        ),
        Stream.filter(Option.isSome),
        Stream.map((read) => read.value),
      )
      return Stream.concat(
        events,
        Stream.fromEffectDrain(
          Effect.gen(function* () {
            const code = yield* child.exitCode
            if (code !== 0 || !ended) return yield* failed(`failed (worker exit ${code})`)
          }),
        ),
      )
    }),
  )
