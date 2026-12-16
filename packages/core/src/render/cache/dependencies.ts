import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as Semaphore from "effect/Semaphore"
import * as Scene from "../../scene.ts"
import * as Sksl from "../../pixels/sksl.ts"
import type { Loaded } from "../../assets/assets.ts"
import * as Trace from "../trace.ts"
import type { Hash } from "./model.ts"

/** A source canvas's side, as a frame can have it: what a damaged entry can't make a canvas of isn't one. */
const Side = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 16_384 }))

/** What a frame asked for, as it was drawn, that its key can't see: a source's pixels, a video's frame. */
export const Call = Schema.Union([
  Schema.TaggedStruct("Source", {
    name: Schema.String,
    /** Its params, as JSON. */
    params: Schema.String,
    width: Side,
    height: Side,
    digest: Schema.String,
  }),
  Schema.TaggedStruct("ShaderSource", {
    name: Schema.String,
    params: Schema.String,
    inputs: Schema.Array(Schema.String),
    digest: Schema.String,
  }),
  Schema.TaggedStruct("ShaderFilter", { name: Schema.String, params: Schema.String, digest: Schema.String }),
  Schema.TaggedStruct("DecodedVideo", {
    asset: Schema.String,
    time: Schema.Finite,
    width: Side,
    height: Side,
    digest: Schema.String,
  }),
])
export type Call = typeof Call.Type

/** A source call's params, kept as JSON. */
const decodeParams = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown))
/** A canvas `width` by `height`, clear, for a source to draw on again. */
const clear = (width: number, height: number) => ({ width, height, rgba: new Uint8Array(width * height * 4) })

export type Verify = (assets: Loaded, calls: ReadonlyArray<Call>) => Effect.Effect<boolean>
export interface Recording {
  readonly calls: Array<Call>
  unverifiable: boolean
}

const encoder = new TextEncoder()
export const make = Effect.fnUntraced(function* (hash: Hash, workers: number) {
  // Sources and videos asked again, by every frame and segment at once: each holds a canvas.
  const asking = yield* Semaphore.make(workers)

  const fingerprint = (value: Sksl.Program | readonly [Sksl.Program, number]) =>
    hash(encoder.encode(JSON.stringify(value)))

  const observing = (recording: Recording) => {
    const observer: Trace.Observer = {
      unverifiable: () => {
        recording.unverifiable = true
      },
      source: Effect.fnUntraced(function* (name, params, canvas) {
        recording.calls.push({
          _tag: "Source",
          name,
          params: JSON.stringify(params),
          width: canvas.width,
          height: canvas.height,
          digest: yield* hash(canvas.rgba),
        })
      }),
      video: Effect.fnUntraced(function* (asset, time, frame) {
        recording.calls.push({
          _tag: "DecodedVideo",
          asset,
          time,
          width: frame.width,
          height: frame.height,
          digest: yield* hash(frame.rgba),
        })
      }),
      shader: Effect.fnUntraced(function* (program, params, inputs) {
        recording.calls.push({
          _tag: "ShaderSource",
          name: program.name,
          params: JSON.stringify(params),
          inputs,
          digest: yield* fingerprint(program),
        })
      }),
      filter: Effect.fnUntraced(function* (name, drawer, params, reach) {
        const bind = Sksl.preparedFilters.get(drawer)
        // A JavaScript filter can close over arbitrary state and needs the rendered input.
        if (bind === undefined) return observer.unverifiable()
        const program = yield* bind(params)
        recording.calls.push({
          _tag: "ShaderFilter",
          name,
          params: JSON.stringify(params),
          digest: yield* fingerprint([program, reach]),
        })
      }),
    }
    return Effect.provideService(Trace.current, observer)
  }

  /** Whether each source and video a frame asked for gives what it gave when the frame was kept. */
  const same = (assets: Loaded, calls: ReadonlyArray<Call>) =>
    Effect.forEach(
      calls,
      (call) =>
        Effect.gen(function* () {
          if (call._tag === "DecodedVideo") {
            const video = assets.videos.get(Scene.AssetId.make(call.asset))
            if (video?.kind !== "raster") return false
            const p = yield* video.frameAt(Duration.seconds(call.time))
            return p.width === call.width && p.height === call.height && (yield* hash(p.rgba)) === call.digest
          }
          if (call._tag === "ShaderFilter") {
            const drawer = assets.filters.get(call.name)
            if (drawer === undefined) return false
            const bind = Sksl.preparedFilters.get(drawer)
            if (bind === undefined) return false
            const params = yield* decodeParams(call.params)
            const program = yield* bind(params)
            const reach = yield* drawer.reach(params)
            return (yield* fingerprint([program, reach])) === call.digest
          }
          const source = assets.sources.get(call.name)
          if (source === undefined) return false
          // Params as they were kept, which a damaged entry may not hold: then it isn't used.
          const params = yield* decodeParams(call.params)
          const bind = Sksl.preparedSources.get(source)
          if (call._tag === "ShaderSource") {
            if (bind === undefined) return false
            const program = yield* bind(params, call.inputs)
            return (yield* fingerprint(program)) === call.digest
          }
          if (bind !== undefined) return false
          const canvas = clear(call.width, call.height)
          // Only frames whose sources drew from no inputs are kept, so none are given again.
          yield* source.fill(canvas, params, new Map())
          return (yield* hash(canvas.rgba)) === call.digest
        }).pipe(asking.withPermits(1)),
      { concurrency: "unbounded" },
    ).pipe(
      Effect.map((each) => each.every(Boolean)),
      // One that can't draw now draws the frame, which says why.
      Effect.orElseSucceed(() => false),
    )
  return { observing, same }
})
