import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import { read } from "@corte/runtime/Ffmpeg"
import { ratio } from "./media.ts"

const header = {
  format: Schema.Struct({ start_time: Schema.optionalKey(Schema.FiniteFromString) }),
  streams: Schema.Tuple([Schema.Struct({ time_base: Schema.String })]),
}
const packets = Schema.decodeEffect(Schema.fromJsonString(Schema.Struct({
  ...header,
  packets: Schema.Array(Schema.Struct({ pts: Schema.optionalKey(Schema.Int), flags: Schema.String })),
})))
const decoded = Schema.decodeEffect(Schema.fromJsonString(Schema.Struct({
  ...header,
  frames: Schema.Array(Schema.Struct({ best_effort_timestamp: Schema.Int })),
})))

const entries = "format=start_time:stream=time_base"
const options = ["-select_streams", "v:0"]

// AVC and HEVC samples in MP4 each describe a picture. Decode order can differ from
// presentation order, and an edit list can retain preroll packets for decoding only.
// Other containers and codecs can pack several pictures together or hide reference
// frames. Ask the decoder for the display timestamps in that case.
const timestamps = Effect.fnUntraced(function* (file: string, samples: boolean) {
  if (samples) {
    const data = yield* packets(yield* read(file, entries + ":packet=pts,flags", options))
    const ticks = []
    for (const packet of data.packets) {
      if (packet.flags.includes("D")) continue
      if (packet.pts === undefined) break
      ticks.push(packet.pts)
    }
    if (data.packets.every(p => p.flags.includes("D") || p.pts !== undefined)) {
      return { ...data, ticks: ticks.sort((a,b) => a-b) }
    }
  }
  const data = yield* decoded(yield* read(file, entries + ":frame=best_effort_timestamp", ["-threads","2",...options]))
  return { ...data, ticks: data.frames.map(frame => frame.best_effort_timestamp) }
})

export const presentation = Effect.fnUntraced(function* (file: string, samples: boolean) {
  const { streams, format, ticks } = yield* timestamps(file, samples)
  const unit = ratio(streams[0].time_base)
  if (unit === undefined || ticks.some((pts,i) => i > 0 && pts <= (ticks[i-1] ?? pts))) {
    return yield* Effect.fail("Expected distinct, increasing presentation timestamps")
  }
  // Duration rounds to nanoseconds. Compare both sides at that precision, never
  // round to a container tick (a millisecond in WebM) or to the film rate.
  const starts = ticks.map(pts => Math.round((pts * unit - (format.start_time ?? 0)) * 1e9))
  const indexAt = (seconds: number) => {
    const ns = Math.round(seconds * 1e9)
    let lo = 0, hi = starts.length
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2)
      if ((starts[mid] ?? Infinity) <= ns) lo = mid + 1
      else hi = mid
    }
    return Math.max(0,lo - 1)
  }
  const start = (index: number) => (starts[index] ?? Infinity) / 1e9
  return { ticks, indexAt, start }
})

// A bounded list of file indices, sorted in presentation order. Compress adjacent
// pictures into ranges and balance the expression to keep FFmpeg's parser stack small.
export const selection = (indices: ReadonlyArray<number>, ticks: ReadonlyArray<number>) => {
  const build = (left:number, right:number): string => {
    const first = indices[left] ?? 0, last = indices[right] ?? 0
    if (first === last) return `eq(pts,${ticks[first]})`
    if (last-first === right-left) return `between(pts,${ticks[first]},${ticks[last]})`
    const mid = Math.floor((left+right)/2)
    return `if(lte(pts,${ticks[indices[mid] ?? 0]}),${build(left,mid)},${build(mid+1,right)})`
  }
  return build(0,indices.length-1)
}
