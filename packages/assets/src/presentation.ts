import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import { read } from "@corte/runtime/Ffmpeg"
import { indexAt, ratio } from "./media.ts"

const header = {
  format: Schema.Struct({ start_time: Schema.optionalKey(Schema.FiniteFromString) }),
  streams: Schema.Tuple([Schema.Struct({ time_base: Schema.String })]),
}
const packets = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      ...header,
      packets: Schema.Array(Schema.Struct({ pts: Schema.optionalKey(Schema.Int), flags: Schema.String })),
    }),
  ),
)
const decoded = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Struct({ ...header, frames: Schema.Array(Schema.Struct({ best_effort_timestamp: Schema.Int })) }),
  ),
)

const entries = "format=start_time:stream=time_base"
const options = ["-select_streams", "v:0"]

// AVC and HEVC samples in MP4 each describe a picture. Decode order can differ from
// presentation order, and an edit list can retain preroll packets for decoding only.
// Other containers and codecs can pack several pictures together or hide reference
// frames. Ask the decoder for the display timestamps in that case.
const timestamps = Effect.fnUntraced(function* (file: string, samples: boolean) {
  if (samples) {
    const data = yield* packets(yield* read(file, entries + ":packet=pts,flags", options))
    const ticks: Array<number> = []
    let complete = true
    for (const packet of data.packets) {
      if (packet.flags.includes("D")) continue
      if (packet.pts === undefined) {
        complete = false
        break
      }
      ticks.push(packet.pts)
    }
    ticks.sort((a, b) => a - b)
    // With repeated packet PTS the decoder can recover distinct presentation
    // times from DTS. Use its clock, the same one FFmpeg passes to filters.
    if (complete && ticks.every((tick, i) => tick !== ticks[i - 1])) return { ...data, ticks }
  }
  const data = yield* decoded(
    yield* read(file, entries + ":frame=best_effort_timestamp", ["-threads", "2", ...options]),
  )
  return { ...data, ticks: data.frames.map((frame) => frame.best_effort_timestamp) }
})

export const presentation = Effect.fnUntraced(function* (file: string, samples: boolean) {
  const { streams, format, ticks } = yield* timestamps(file, samples)
  const unit = ratio(streams[0].time_base)
  if (unit === undefined || ticks.some((pts, i) => i > 0 && pts <= (ticks[i - 1] ?? pts))) {
    return yield* Effect.fail("Expected distinct, increasing presentation timestamps")
  }
  const times = ticks.map((pts) => pts * unit - (format.start_time ?? 0))
  return { ticks, indexAt: (time: number) => indexAt(times, time), start: (index: number) => times[index] ?? Infinity }
})

// A bounded list of file indices, sorted in presentation order. Compress adjacent
// pictures into ranges and balance the expression to keep FFmpeg's parser stack small.
export const selection = (indices: ReadonlyArray<number>, ticks: ReadonlyArray<number>) => {
  const build = (left: number, right: number): string => {
    const first = indices[left] ?? 0,
      last = indices[right] ?? 0
    if (first === last) return `eq(pts,${ticks[first]})`
    if (last - first === right - left) return `between(pts,${ticks[first]},${ticks[last]})`
    const mid = Math.floor((left + right) / 2)
    return `if(lte(pts,${ticks[indices[mid] ?? 0]}),${build(left, mid)},${build(mid + 1, right)})`
  }
  return build(0, indices.length - 1)
}
