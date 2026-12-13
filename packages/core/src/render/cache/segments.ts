import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import { segmentFormat, type Count, type Reuse, type Hash, type Stats } from "./model.ts"
import { Call, type Verify } from "./dependencies.ts"
import type { Storage } from "./storage.ts"

const encoder = new TextEncoder()
// Pieces of encoded movie, kept across renders as frames are: a render that reuses frames cuts its
// movie where its frames' keys say, each piece starting on a keyframe none before it refers to, and
// keeps each piece under a key made of its frames' keys in order and of how it was encoded. A piece
// whose frames all have the keys of a kept one's, and whose sources and videos give what they gave,
// is joined into the movie as it was kept, without drawing or encoding any of it.

/** How long segments are, in frames: at least `min` and at most `max`, `min + every` on average. */
export interface Lengths {
  readonly min: number
  readonly every: number
  readonly max: number
}

/** Segments of one to six seconds, three on average: few enough keyframes, little encoded again. */
export const lengthsAt = (fps: number): Lengths => ({
  min: Math.max(1, Math.round(fps)),
  every: Math.max(1, Math.round(2 * fps)),
  max: Math.max(2, Math.round(6 * fps)),
})

/**
 * The first frame of each segment a movie of frames with these keys is cut into, from 0: at each of
 * `starts`, where its shots start, and where a frame's key says, `lengths` apart. The cuts follow
 * the frames, not their numbers: after frames added or taken away, the cuts fall where they did
 * among the frames that stayed, so the segments of those are found again.
 */
export const cutsOf = (keys: ReadonlyArray<string>, starts: ReadonlySet<number>, lengths: Lengths) => {
  const cuts = [0]
  let last = 0
  for (const [index, key] of keys.entries()) {
    if (index === 0) continue
    const length = index - last
    const chosen = length >= lengths.min && Number.parseInt(key.slice(0, 8), 16) % lengths.every === 0
    if (starts.has(index) || chosen || length >= lengths.max) {
      cuts.push(index)
      last = index
    }
  }
  return cuts
}

const SegmentMeta = Schema.fromJsonString(
  Schema.Struct({
    /** Each frame's average colour, for the render's barcode. */
    colors: Schema.Array(Schema.Int),
    /** What its frames asked their sources and videos for, each once. */
    calls: Schema.Array(Call),
    /** The SHA-256 of the movie, which reading checks. */
    digest: Schema.String,
  }),
)
const encodeSegmentMeta = Schema.encodeSync(SegmentMeta)
const decodeSegmentMeta = Schema.decodeUnknownOption(SegmentMeta)

// A segment entry: "CRTS", the format and the length of what's said of it, as JSON; then the movie.
const segmentMagic = [0x43, 0x52, 0x54, 0x53]
const segmentHeaderLength = 12

export const make = (
  storage: Storage,
  hash: Hash,
  keyOf: Reuse["segments"]["keyOf"],
  unchanged: Verify,
  ledger: ReadonlyMap<string, ReadonlyArray<Call> | undefined>,
  count: Count,
) => {
  const { fs, read, segmentFileOf, place, inBackground } = storage
  const countSegments = (change: (segments: Stats["segments"]) => Stats["segments"]) =>
    count((s) => ({ ...s, segments: change(s.segments) }))
  const segments: Reuse["segments"] = {
    keyOf,
    read: (key, assets, file, frames) =>
      Effect.gen(function* () {
        const entryFile = segmentFileOf(key)
        const bytes = yield* fs.readFile(entryFile).pipe(Effect.option)
        if (Option.isNone(bytes)) return { _tag: "Missing" } as const
        const entry = bytes.value
        const rejected = Effect.gen(function* () {
          yield* countSegments((s) => ({ ...s, rejected: s.rejected + 1 }))
          yield* fs.remove(entryFile).pipe(Effect.ignore)
          return { _tag: "Rejected" } as const
        })
        const view = new DataView(entry.buffer, entry.byteOffset, entry.byteLength)
        if (
          entry.length < segmentHeaderLength ||
          segmentMagic.some((byte, index) => entry[index] !== byte) ||
          view.getUint32(4) !== segmentFormat ||
          segmentHeaderLength + view.getUint32(8) > entry.length
        ) {
          return yield* rejected
        }
        const end = segmentHeaderLength + view.getUint32(8)
        const meta = decodeSegmentMeta(new TextDecoder().decode(entry.subarray(segmentHeaderLength, end)))
        if (Option.isNone(meta) || meta.value.colors.length !== frames) return yield* rejected
        const movie = entry.subarray(end)
        if ((yield* hash(movie)) !== meta.value.digest) return yield* rejected
        if (!(yield* unchanged(assets, meta.value.calls))) {
          yield* countSegments((s) => ({ ...s, changed: s.changed + 1 }))
          return { _tag: "Changed" } as const
        }
        const copied = yield* fs.writeFile(file, movie).pipe(Effect.option)
        if (Option.isNone(copied)) return { _tag: "Missing" } as const
        read.add(entryFile)
        yield* countSegments((s) => ({ ...s, reused: s.reused + 1 }))
        return { _tag: "Reused", colors: meta.value.colors } as const
      }),
    keep: (key, frames, file, colors) =>
      Effect.gen(function* () {
        // Each call once: frames that hold still ask for the same.
        const calls = new Map<string, Call>()
        for (const frame of frames) {
          const asked = ledger.get(frame)
          if (asked === undefined) {
            return yield* countSegments((s) => ({ ...s, unkept: s.unkept + 1 }))
          }
          for (const call of asked) calls.set(JSON.stringify(call), call)
        }
        const movie = yield* fs.readFile(file).pipe(Effect.option)
        if (Option.isNone(movie)) return yield* countSegments((s) => ({ ...s, unstored: s.unstored + 1 }))
        const meta = encoder.encode(
          encodeSegmentMeta({ colors, calls: Array.from(calls.values()), digest: yield* hash(movie.value) }),
        )
        const entry = new Uint8Array(segmentHeaderLength + meta.length + movie.value.length)
        const view = new DataView(entry.buffer)
        entry.set(segmentMagic)
        view.setUint32(4, segmentFormat)
        view.setUint32(8, meta.length)
        entry.set(meta, segmentHeaderLength)
        entry.set(movie.value, segmentHeaderLength + meta.length)
        yield* inBackground(
          place(segmentFileOf(key), entry).pipe(
            Effect.exit,
            Effect.flatMap((exit) =>
              countSegments((s) =>
                Exit.isSuccess(exit) ? { ...s, stored: s.stored + 1 } : { ...s, unstored: s.unstored + 1 },
              ),
            ),
          ),
        )
      }),
  }

  return segments
}
