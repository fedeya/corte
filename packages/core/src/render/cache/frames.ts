import { constants, zstdCompress, zstdDecompress } from "node:zlib"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import type * as Scene from "../../scene.ts"
import type { Loaded } from "../../assets/assets.ts"
import { format, type Count } from "./model.ts"
import { Call, type Verify } from "./dependencies.ts"
import type { Storage } from "./storage.ts"

const encoder = new TextEncoder()
const Trace = Schema.fromJsonString(Schema.Array(Call))
const encodeTrace = Schema.encodeSync(Trace)
const decodeTrace = Schema.decodeUnknownOption(Trace)
// An entry: "CRTF", the format, the width, the height and the trace's length; the trace, as JSON;
// then the RGBA compressed with Zstandard with its checksum, which reading checks.
const magic = [0x43, 0x52, 0x54, 0x46]
const headerLength = 20

/** Zstandard couldn't pack a frame, or an entry can't be trusted: drawn again either way. */
class EntryError extends Schema.TaggedError<EntryError>()("EntryError", {
  reason: Schema.Literals(["compress", "decompress", "header", "trace", "size"]),
  cause: Schema.optional(Schema.Defect()),
}) {}

const compress = (rgba: Uint8Array) =>
  Effect.callback<Uint8Array, EntryError>((resume) => {
    zstdCompress(
      rgba,
      { params: { [constants.ZSTD_c_compressionLevel]: 1, [constants.ZSTD_c_checksumFlag]: 1 } },
      (error, out) =>
        resume(
          error === null ? Effect.succeed(out) : Effect.fail(new EntryError({ reason: "compress", cause: error })),
        ),
    )
  })

// Read back on the thread pool: the main thread builds the frames.
const decompress = (bytes: Uint8Array) =>
  Effect.callback<Uint8Array, EntryError>((resume) => {
    zstdDecompress(bytes, (error, out) =>
      resume(
        error === null ? Effect.succeed(out) : Effect.fail(new EntryError({ reason: "decompress", cause: error })),
      ),
    )
  })

const entryOf = (width: number, height: number, calls: ReadonlyArray<Call>, packed: Uint8Array) => {
  const trace = encoder.encode(encodeTrace(calls))
  const entry = new Uint8Array(headerLength + trace.length + packed.length)
  const view = new DataView(entry.buffer)
  entry.set(magic)
  view.setUint32(4, format)
  view.setUint32(8, width)
  view.setUint32(12, height)
  view.setUint32(16, trace.length)
  entry.set(trace, headerLength)
  entry.set(packed, headerLength + trace.length)
  return entry
}

/** An entry's trace and its packed pixels, or why it can't be trusted. */
const partsOf = (entry: Uint8Array, width: number, height: number) =>
  Effect.gen(function* () {
    const view = new DataView(entry.buffer, entry.byteOffset, entry.byteLength)
    if (
      entry.length < headerLength ||
      magic.some((byte, index) => entry[index] !== byte) ||
      view.getUint32(4) !== format ||
      view.getUint32(8) !== width ||
      view.getUint32(12) !== height ||
      headerLength + view.getUint32(16) > entry.length
    ) {
      return yield* new EntryError({ reason: "header" })
    }
    const end = headerLength + view.getUint32(16)
    const calls = decodeTrace(new TextDecoder().decode(entry.subarray(headerLength, end)))
    if (Option.isNone(calls)) return yield* new EntryError({ reason: "trace" })
    return { calls: calls.value, packed: entry.subarray(end) }
  })

/** The frame's RGBA from an entry's packed pixels, or why they can't be trusted. */
const pixelsOf = (packed: Uint8Array, width: number, height: number) =>
  Effect.gen(function* () {
    const rgba = yield* decompress(packed)
    if (rgba.length !== width * height * 4) return yield* new EntryError({ reason: "size" })
    // A plain Uint8Array, as Skia gives one.
    return new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength)
  })

export const make = (storage: Storage, unchanged: Verify, count: Count) => {
  const { fs, fileOf, read, place } = storage
  const lookUp = (key: string, frame: Scene.Frame, assets: Loaded) =>
    Effect.gen(function* () {
      const file = fileOf(key)
      const bytes = yield* fs.readFile(file).pipe(Effect.option)
      if (Option.isNone(bytes)) return Option.none<{ rgba: Uint8Array; calls: ReadonlyArray<Call> }>()
      const rejected = Effect.gen(function* () {
        yield* count((s) => ({ ...s, rejected: s.rejected + 1 }))
        yield* fs.remove(file).pipe(Effect.ignore)
        return Option.none<{ rgba: Uint8Array; calls: ReadonlyArray<Call> }>()
      })
      const parts = yield* partsOf(bytes.value, frame.width, frame.height).pipe(Effect.option)
      if (Option.isNone(parts)) return yield* rejected
      if (!(yield* unchanged(assets, parts.value.calls))) {
        yield* count((s) => ({ ...s, changed: s.changed + 1 }))
        return Option.none<{ rgba: Uint8Array; calls: ReadonlyArray<Call> }>()
      }
      const pixels = yield* pixelsOf(parts.value.packed, frame.width, frame.height).pipe(Effect.option)
      if (Option.isNone(pixels)) return yield* rejected
      read.add(file)
      return Option.some({ rgba: pixels.value, calls: parts.value.calls })
    })

  const store = (key: string, frame: Scene.Frame, calls: ReadonlyArray<Call>, rgba: Uint8Array) =>
    Effect.gen(function* () {
      yield* place(fileOf(key), entryOf(frame.width, frame.height, calls, yield* compress(rgba)))
    }).pipe(
      Effect.exit,
      Effect.flatMap((exit) =>
        count((s) => (Exit.isSuccess(exit) ? { ...s, stored: s.stored + 1 } : { ...s, unstored: s.unstored + 1 })),
      ),
    )

  return { lookUp, store }
}
