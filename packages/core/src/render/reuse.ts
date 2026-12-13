import * as Span from "@corte/runtime/Span"
import { constants, zstdCompress, zstdDecompress } from "node:zlib"
import * as Cause from "effect/Cause"
import * as Clock from "effect/Clock"
import * as Context from "effect/Context"
import * as Deferred from "effect/Deferred"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as FiberSet from "effect/FiberSet"
import * as FileSystem from "effect/FileSystem"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as Ref from "effect/Ref"
import * as Schema from "effect/Schema"
import * as Semaphore from "effect/Semaphore"
import * as Stream from "effect/Stream"
import * as Digest from "effect/crypto/Digest"
import * as Tiles from "../scene/tiles.ts"
import * as Scene from "../scene.ts"
import type * as Pixels from "../pixels.ts"
import type { DecodedVideo, Loaded } from "../assets/assets.ts"
import {
  type Canvas,
  type DrawError,
  Rasterizer,
  type Recordable,
  type Recorded,
  type RecordOptions,
} from "./rasterizer.ts"
import { FilterTrace } from "../pixels/filter-trace.ts"
import * as Sksl from "../pixels/sksl.ts"
import * as Cache from "@corte/runtime/Cache"
import type { FrameIndex } from "../time/frame-index.ts"
import { nativeSpaceBinders } from "../space/gpu.ts"
import { defaultConcurrency } from "./plan.ts"
import * as Native from "@corte/runtime/Native"

// Frames rasterized once and reused across renders: a render that asks for it looks each frame up by
// a key made of everything its pixels depend on, after its Scene IR is built and before it's drawn.
// The key is the frame as data, the bytes of the images it draws and of the fonts its text is set
// in, the background, and the code that draws: the same key, the same pixels, but for
// what the frame draws from code a key can't see. Its pixel sources, shader filters and video frames are
// traced as it's drawn, each with a digest of what it gave, and kept with it: before an entry is
// read, those are asked for again, a cheap part of drawing it, and it's read only if each gives the
// same. An entry that can't be read, or reads wrong, is drawn again: never a stale frame.

/** Bumped when an entry, or what a key is made of, changes: older entries are then never read. */
const format = 4

/** A canvas `width` by `height`, clear, for a source to draw on again. */
const clear = (width: number, height: number) => ({ width, height, rgba: new Uint8Array(width * height * 4) })

/**
 * What's kept on disk by default, the least recently used dropped first: 8 GiB, room for the frames
 * of a long film with grain, about 4 MiB each at 1080p, so a render doesn't drop its own frames.
 */
export const defaultLimit = 8 * 1024 ** 3

/** What reusing frames did in a render, or in a part of one, which tells its parent. */
export const Stats = Schema.Struct({
  /** Frames read from the cache, or shared with a frame like them drawn at the same time. */
  hits: Schema.Int,
  /** Frames drawn because no entry had them that could be read. */
  misses: Schema.Int,
  /** Of the misses, those whose entry was there and a source, filter or video changed. */
  changed: Schema.Int,
  /** Of the misses, those whose entry was there and couldn't be read or read wrong: dropped, and drawn again. */
  rejected: Schema.Int,
  /** Frames drawn and not kept: a filter or source needs the rendered input to verify it. */
  unkept: Schema.Int,
  /** Frames written to the cache, and those that couldn't be. */
  stored: Schema.Int,
  unstored: Schema.Int,
  /** Time spent making keys, reading entries, asking their sources and videos again, and writing. */
  keyMs: Schema.Finite,
  readMs: Schema.Finite,
  verifyMs: Schema.Finite,
  storeMs: Schema.Finite,
  /**
   * Segments of encoded movie: joined into the movie as they were kept, found and not joined because
   * a source, filter or video changed or the entry couldn't be read, kept for the next render, and not
   * kept because a frame of theirs couldn't be, or writing failed.
   */
  segments: Schema.Struct({
    reused: Schema.Int,
    changed: Schema.Int,
    rejected: Schema.Int,
    stored: Schema.Int,
    unkept: Schema.Int,
    unstored: Schema.Int,
  }),
})
export type Stats = typeof Stats.Type

/** Two parts' stats as one render's. */
export const add = (a: Stats, b: Stats): Stats => ({
  hits: a.hits + b.hits,
  misses: a.misses + b.misses,
  changed: a.changed + b.changed,
  rejected: a.rejected + b.rejected,
  unkept: a.unkept + b.unkept,
  stored: a.stored + b.stored,
  unstored: a.unstored + b.unstored,
  keyMs: a.keyMs + b.keyMs,
  readMs: a.readMs + b.readMs,
  verifyMs: a.verifyMs + b.verifyMs,
  storeMs: a.storeMs + b.storeMs,
  segments: {
    reused: a.segments.reused + b.segments.reused,
    changed: a.segments.changed + b.segments.changed,
    rejected: a.segments.rejected + b.segments.rejected,
    stored: a.segments.stored + b.segments.stored,
    unkept: a.segments.unkept + b.segments.unkept,
    unstored: a.segments.unstored + b.segments.unstored,
  },
})

/** Frames' or segments' entries after a render, pruned to their limit. */
export const Kept = Schema.Struct({
  directory: Schema.String,
  entries: Schema.Int,
  bytes: Schema.Int,
  limit: Schema.Int,
  evicted: Schema.Int,
})
export type Kept = typeof Kept.Type

export const Incremental = Schema.Struct({
  stats: Stats,
  kept: Schema.Struct({ frames: Kept, segments: Kept }),
  segmented: Schema.optionalKey(
    Schema.Struct({ segments: Schema.Int, reused: Schema.Int, framesReused: Schema.Int, planMs: Schema.Finite }),
  ),
})

export const empty: Stats = {
  hits: 0,
  misses: 0,
  changed: 0,
  rejected: 0,
  unkept: 0,
  stored: 0,
  unstored: 0,
  keyMs: 0,
  readMs: 0,
  verifyMs: 0,
  storeMs: 0,
  segments: { reused: 0, changed: 0, rejected: 0, stored: 0, unkept: 0, unstored: 0 },
}

// --- What a frame's pixels depend on --------------------------------------------------------------

interface Needs {
  readonly images: Set<string>
  readonly fonts: Set<string>
  text: boolean
}

// Sources of pixels and videos aren't in the key: what they give is traced as the frame is drawn.
const walk = (node: Scene.Node, needs: Needs): void => {
  for (const tile of Tiles.of(node)) for (const child of tile.children) walk(child, needs)
  switch (node._tag) {
    case "Group":
      for (const child of node.children) walk(child, needs)
      for (const child of node.mask ?? []) walk(child, needs)
      return
    case "Instances":
    case "Pixels":
      for (const input of node.inputs ?? []) for (const child of input.children) walk(child, needs)
      return
    case "Image":
      needs.images.add(node.asset)
      return
    case "Text":
    case "TextPath":
      needs.text = true
      if (node.family !== undefined) needs.fonts.add(node.family)
      if (node._tag === "Text") {
        for (const run of node.runs ?? []) if (run.family !== undefined) needs.fonts.add(run.family)
      }
      return
    case "Rect":
    case "Ellipse":
    case "Path":
    case "LinkedPath":
    case "Video":
      return
  }
}

const needsOf = (frame: Scene.Frame): Needs => {
  const needs: Needs = { images: new Set(), fonts: new Set(), text: false }
  walk(frame.root, needs)
  return needs
}

// --- Traces ---------------------------------------------------------------------------------------

/** A source canvas's side, as a frame can have it: what a damaged entry can't make a canvas of isn't one. */
const Side = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 16_384 }))

/** What a frame asked for, as it was drawn, that its key can't see: a source's pixels, a video's frame. */
const Call = Schema.Union([
  Schema.TaggedStruct("Source", {
    name: Schema.String,
    /** Its params, as JSON. */
    params: Schema.String,
    width: Side,
    height: Side,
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
type Call = typeof Call.Type

/** A frame being drawn, for the frames like it that wait: its pixels, or nothing when it was given up. */
type Flight = Deferred.Deferred<Option.Option<Uint8Array>, DrawError>

/** A source call's params, kept as JSON. */
const decodeParams = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown))

const Trace = Schema.fromJsonString(Schema.Array(Call))
const encodeTrace = Schema.encodeSync(Trace)
const decodeTrace = Schema.decodeUnknownOption(Trace)

/** Where a frame being drawn records what it asks for: none for a frame drawn without a lookup. */
class Recording extends Context.Service<
  Recording,
  {
    readonly calls: Array<Call>
    /** Verifying this draw requires its input pixels, so only drawing the frame can verify it. */
    unverifiable: boolean
  }
>()("corte/Reuse/Recording") {}

// --- Digests --------------------------------------------------------------------------------------

const encoder = new TextEncoder()

// SHA-256 with WebCrypto, which every runtime corte runs on has.
const sha256 = (bytes: Uint8Array) => Digest.Digest.use((digest) => digest.digestHex(Digest.sha256, bytes))

/** Parts in order, each with its length, so no two lists of parts run together the same. */
const joined = (parts: ReadonlyArray<Uint8Array>): Uint8Array => {
  const total = parts.reduce((sum, part) => sum + 8 + part.length, 0)
  const out = new Uint8Array(total)
  const view = new DataView(out.buffer)
  let at = 0
  for (const part of parts) {
    view.setFloat64(at, part.length)
    out.set(part, at + 8)
    at += 8 + part.length
  }
  return out
}

/** Files that are code, or say which code: what draws a frame is made of them. */
const isCode = (name: string) =>
  /\.(?:[cm]?[jt]s|node|wasm)$/.test(name) || name === "package.json" || name === "Cargo.lock"

/** Directories that hold no code corte runs, or too much to read: built Rust, tests, dependencies. */
const skipped = new Set(["node_modules", "target", "test", ".git", ".turbo"])

/**
 * The code that draws frames, as one digest: corte's own files, every package of its workspace when
 * it runs from one, and the native addon it loads. A change to any of them makes every key new.
 */
const codeIdentity = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  let root = path.dirname(yield* path.fromFileUrl(new URL(import.meta.url)))
  while (!(yield* fs.exists(path.join(root, "package.json")))) {
    const up = path.dirname(root)
    if (up === root) break
    root = up
  }
  // Run from corte's workspace, the code that draws is spread over its packages: all of them.
  if (path.basename(path.dirname(root)) === "packages") root = path.dirname(root)
  const files: Array<string> = []
  const visit = (directory: string): Effect.Effect<void, never> =>
    fs.readDirectoryEntries(directory).pipe(
      Effect.orElseSucceed(() => []),
      Effect.flatMap((entries) =>
        Effect.forEach(
          [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
          (entry) => {
            const at = path.join(directory, entry.name)
            if (entry.type === "Directory") return skipped.has(entry.name) ? Effect.void : visit(at)
            if (isCode(entry.name)) files.push(at)
            return Effect.void
          },
          { discard: true },
        ),
      ),
    )
  yield* visit(root)
  // The native addon is installed alongside corte's JavaScript package.
  const addon = yield* Native.resolve.pipe(
    Effect.map(({ path }) => path),
    Effect.option,
  )
  if (Option.isSome(addon) && !files.includes(addon.value)) files.push(addon.value)
  const digests = yield* Effect.forEach(
    files,
    (file) =>
      fs.readFile(file).pipe(
        Effect.flatMap(sha256),
        Effect.map((digest) => `${path.relative(root, file)} ${digest}`),
        Effect.orElseSucceed(() => `${path.relative(root, file)} unreadable`),
      ),
    { concurrency: 16 },
  )
  return yield* sha256(encoder.encode(digests.join("\n")))
})

/** The digest of each image's bytes, by its id, and of the fonts' names and bytes in fallback order. */
const assetDigests = Effect.fnUntraced(function* (assets: Loaded) {
  const images = new Map<string, string>()
  const count = assets.fontStack.length
  const fonts = yield* sha256(
    joined(assets.files.slice(0, count).flatMap((font) => [encoder.encode(font.name), font.bytes])),
  )
  return { images, fonts, count, faces: new Map<string, string>() }
})

// --- Entries --------------------------------------------------------------------------------------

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

// --- Segments -----------------------------------------------------------------------------------

// Pieces of encoded movie, kept across renders as frames are: a render that reuses frames cuts its
// movie where its frames' keys say, each piece starting on a keyframe none before it refers to, and
// keeps each piece under a key made of its frames' keys in order and of how it was encoded. A piece
// whose frames all have the keys of a kept one's, and whose sources and videos give what they gave,
// is joined into the movie as it was kept, without drawing or encoding any of it.

/** Bumped when a segment entry, or what its key is made of, changes. */
const segmentFormat = 1

/** What's kept of segments by default: 2 GiB, hours of film at 1080p. */
export const defaultSegmentLimit = 2 * 1024 ** 3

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

/** What reading a segment came to. */
export type SegmentRead =
  | { readonly _tag: "Reused"; readonly colors: ReadonlyArray<number> }
  | { readonly _tag: "Missing" }
  | { readonly _tag: "Changed" }
  | { readonly _tag: "Rejected" }

// --- The cache ------------------------------------------------------------------------------------

/** Frames and segments reused across renders, and how a rasterizer draws through them. */
export interface Reuse {
  /** `rasterizer` drawing through the cache: what it draws for a frame is looked up first. */
  readonly through: (rasterizer: Rasterizer["Service"], hit?: (frame: number) => void) => Rasterizer["Service"]
  /**
   * How a frame drawn from `assets` is keyed, as `through` keys it: what cutting a movie into
   * segments goes by, before any of it is drawn.
   */
  readonly keys: (
    assets: Loaded,
  ) => Effect.Effect<(frame: Scene.Frame, background: string | undefined) => Effect.Effect<string>>
  readonly segments: {
    /** The key of a segment: how it's encoded, and its frames' keys in order. */
    readonly keyOf: (encoding: string, frames: ReadonlyArray<string>) => Effect.Effect<string>
    /**
     * Writes the kept segment `key` to `file` when it's there, whole, for `frames` frames, and each
     * source and video its frames asked for gives what it gave.
     */
    readonly read: (key: string, assets: Loaded, file: string, frames: number) => Effect.Effect<SegmentRead>
    /**
     * Keeps the movie at `file` as segment `key`, made of the frames with these keys, which this
     * render drew or read through the cache, and their colours; not if one of them couldn't be kept.
     */
    readonly keep: (
      key: string,
      frames: ReadonlyArray<string>,
      file: string,
      colors: ReadonlyArray<number>,
    ) => Effect.Effect<void>
  }
  /** What it did so far, once the frames being written are written. */
  readonly stats: Effect.Effect<Stats>
  /**
   * Marks the entries read so far as just used, so pruning drops them last: what a part of a render
   * in processes does before it ends, leaving pruning to the render that joins the parts.
   */
  readonly touch: Effect.Effect<void>
  /** Drops the least recently used entries until frames and segments are each under their limit. */
  readonly prune: Effect.Effect<{ readonly frames: Kept; readonly segments: Kept }>
}

export interface Options {
  /** Where frames and segments are kept: corte's cache by default. */
  readonly directory?: string | undefined
  /** How many bytes of frames are kept: `defaultLimit` by default. */
  readonly limit?: number | undefined
  /** How many bytes of segments are kept: `defaultSegmentLimit` by default. */
  readonly segmentLimit?: number | undefined
  /**
   * How many sources and videos are asked again at once, each with a canvas of its own, and how
   * many frames wait at most to be written: one per core by default.
   */
  readonly concurrency?: number | undefined
}

/** Where frames and segments are kept. */
const directoriesOf = (options: Options) =>
  Effect.gen(function* () {
    const path = yield* Path.Path
    const root = options.directory ?? (yield* Cache.directory)
    return {
      frames: path.join(root, "frames", `v${format}`),
      segments: path.join(root, "segments", `v${segmentFormat}`),
    }
  })

/** Drops the least recently used entries in `directory` until they're under `limit` bytes. */
const pruned = Effect.fnUntraced(function* (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  directory: string,
  limit: number,
) {
  const shards = yield* fs.readDirectory(directory).pipe(Effect.orElseSucceed(() => []))
  const entries: Array<{ readonly file: string; readonly bytes: number; readonly time: number }> = []
  for (const shard of shards) {
    if (shard.startsWith(".")) continue
    const names = yield* fs.readDirectory(path.join(directory, shard)).pipe(Effect.orElseSucceed(() => []))
    for (const name of names) {
      const file = path.join(directory, shard, name)
      const info = yield* fs.stat(file).pipe(Effect.option)
      if (Option.isNone(info) || info.value.type !== "File") continue
      entries.push({
        file,
        bytes: Number(info.value.size),
        time: Option.match(info.value.mtime, { onNone: () => 0, onSome: (date) => date.getTime() }),
      })
    }
  }
  let bytes = entries.reduce((sum, entry) => sum + entry.bytes, 0)
  let evicted = 0
  for (const entry of [...entries].sort((a, b) => a.time - b.time)) {
    if (bytes <= limit) break
    yield* fs.remove(entry.file).pipe(Effect.ignore)
    bytes -= entry.bytes
    evicted++
  }
  const kept: Kept = { directory, entries: entries.length - evicted, bytes, limit, evicted }
  return kept
})

/** Drops the least recently used entries until frames and segments are each under their limit. */
export const prune = Effect.fnUntraced(function* (options: Options = {}) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const directories = yield* directoriesOf(options)
  return {
    frames: yield* pruned(fs, path, directories.frames, options.limit ?? defaultLimit),
    segments: yield* pruned(fs, path, directories.segments, options.segmentLimit ?? defaultSegmentLimit),
  }
})

/**
 * A cache of frames and segments, for the life of the scope, which keeps its scratch files, for
 * frames drawn on the device identified by `drawnOn`: part of each key, as a GPU and the CPU draw a frame alike, not to the
 * bit, and two GPUs may differ too.
 */
export const make = Effect.fnUntraced(function* (drawnOn: string, options: Options = {}) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const directories = yield* directoriesOf(options)
  const directory = directories.frames
  const scratchRoot = path.join(directory, ".scratch")
  yield* fs.makeDirectory(scratchRoot, { recursive: true })
  const scratch = yield* fs.makeTempDirectoryScoped({ directory: scratchRoot })
  // Frames being written, which what reports on the cache waits for.
  const storing = yield* FiberSet.make<void, never>()
  const workers = options.concurrency ?? (yield* defaultConcurrency)
  // Sources and videos asked again, by every frame and segment at once: each holds a canvas.
  const asking = yield* Semaphore.make(workers)
  // Entries waiting to be written, each a copy of its frame or its movie: one more waits for a
  // place, so a slow disk holds back the render rather than its frames piling up in memory.
  const writing = yield* Semaphore.make(workers)
  /** Writes in the background, once there's room for one more. */
  const inBackground = (write: Effect.Effect<void>) =>
    Effect.andThen(writing.take(1), FiberSet.run(storing, Effect.ensuring(write, writing.release(1))))
  // WebCrypto's SHA-256, which every runtime corte runs on has: made once, for every key.
  const digest = yield* Effect.provide(Effect.service(Digest.Digest), Digest.layerWebCrypto)
  const code = yield* codeIdentity.pipe(Effect.provideService(Digest.Digest, digest))
  const stats = yield* Ref.make(empty)
  const written = yield* Ref.make(0)
  // Frames being drawn now, by key: a frame like one in flight waits for it rather than drawing too.
  // It's told the pixels, or how the drawing failed, or nothing when whoever drew it gave up
  // (interrupted, or its recording ended first): the frame is then the one waiting's to draw.
  const inFlight = new Map<string, Flight>()
  /** The pixels of a frame like this one being drawn now, once it is, or this frame's turn to draw it. */
  const claim = (
    key: string,
  ): Effect.Effect<
    { readonly _tag: "Shared"; readonly rgba: Uint8Array } | { readonly _tag: "Mine"; readonly flight: Flight },
    DrawError
  > =>
    Effect.suspend(() => {
      const pending = inFlight.get(key)
      if (pending === undefined) {
        const flight: Flight = Deferred.makeUnsafe()
        inFlight.set(key, flight)
        return Effect.succeed({ _tag: "Mine", flight } as const)
      }
      return Effect.flatMap(
        Deferred.await(pending),
        Option.match({ onNone: () => claim(key), onSome: (rgba) => Effect.succeed({ _tag: "Shared", rgba } as const) }),
      )
    })
  /** A frame no longer in flight: one like it draws, or reads what was kept. */
  const land = (key: string, flight: Flight) => {
    if (inFlight.get(key) === flight) inFlight.delete(key)
  }
  /** A frame that wasn't drawn: whoever waits for it fails as it did, or draws it when it was given up. */
  const giveUp = (key: string, flight: Flight, cause?: Cause.Cause<DrawError>) =>
    Effect.suspend(() => {
      land(key, flight)
      return cause === undefined || Cause.hasInterruptsOnly(cause)
        ? Deferred.succeed(flight, Option.none())
        : Deferred.failCause(flight, cause)
    })
  // What each frame drawn or read in this render asked its sources and videos for, by key: what its
  // segment is kept with. `undefined` for one that drew from inputs, which can't be asked again.
  const ledger = new Map<string, ReadonlyArray<Call> | undefined>()
  const count = (change: (stats: Stats) => Stats) => Ref.update(stats, change)
  const countSegments = (change: (segments: Stats["segments"]) => Stats["segments"]) =>
    Ref.update(stats, (s) => ({ ...s, segments: change(s.segments) }))
  const since = (start: number) => Effect.map(Clock.currentTimeMillis, (now) => now - start)

  const fileOf = (key: string) => path.join(directory, key.slice(0, 2), key)
  const segmentFileOf = (key: string) => path.join(directories.segments, key.slice(0, 2), key)

  const hash = (bytes: Uint8Array) => sha256(bytes).pipe(Effect.provideService(Digest.Digest, digest))

  // A shader is completely described by its bound program and reach. A JS filter can close
  // over arbitrary code and data. Without the layer it read we cannot check what it produced.
  const observing = (recording: Recording["Service"]) =>
    Effect.provideService(FilterTrace, (name, drawer, params, reach) =>
      Effect.gen(function* () {
        const bind = Sksl.preparedFilters.get(drawer)
        if (bind === undefined) {
          recording.unverifiable = true
          return
        }
        const program = yield* bind(params)
        recording.calls.push({
          _tag: "ShaderFilter",
          name,
          params: JSON.stringify(params),
          digest: yield* hash(encoder.encode(JSON.stringify([program, reach]))),
        })
      }),
    )

  /** Writes `entry` to `file` whole: a reader sees the entry or nothing. */
  const place = (file: string, entry: Uint8Array) =>
    Effect.gen(function* () {
      const temporary = path.join(scratch, String(yield* Ref.getAndUpdate(written, (n) => n + 1)))
      yield* fs.makeDirectory(path.dirname(file), { recursive: true })
      yield* fs.writeFile(temporary, entry)
      yield* fs.rename(temporary, file)
    })

  /**
   * The assets Skia draws from, its sources of pixels and its videos recording what each gave
   * into the frame's recording, when it has one.
   */
  const traced = (assets: Loaded): Loaded => {
    // A prepared film can encounter another source on any frame. Wrap each drawer
    // once, including ones discovered after the rasterizer was prepared.
    const sources = new Map<string, Pixels.Drawer>()
    const videos = new Map<Scene.AssetId, DecodedVideo>()
    return {
      ...assets,
      get fonts() {
        return assets.fonts
      },
      get sources() {
        if (sources.size === assets.sources.size) return sources
        for (const [name, drawer] of assets.sources) {
          if (sources.has(name)) continue
          const wrapped: Pixels.Drawer = {
            fill: (canvas, params, inputs) =>
              Effect.gen(function* () {
                yield* drawer.fill(canvas, params, inputs)
                const recording = yield* Effect.serviceOption(Recording)
                if (Option.isNone(recording)) return
                if (inputs !== undefined && inputs.size > 0) {
                  recording.value.unverifiable = true
                  return
                }
                recording.value.calls.push({
                  _tag: "Source",
                  name,
                  params: JSON.stringify(params) ?? "null",
                  width: canvas.width,
                  height: canvas.height,
                  digest: yield* hash(canvas.rgba),
                })
              }),
          }
          const spaceBinder = nativeSpaceBinders.get(drawer)
          if (spaceBinder !== undefined) {
            nativeSpaceBinders.set(wrapped, (size, params, inputNames) =>
              Effect.gen(function* () {
                const recording = yield* Effect.serviceOption(Recording)
                if (Option.isSome(recording)) {
                  if (inputNames.length === 0) return undefined
                  recording.value.unverifiable = true
                }
                return yield* spaceBinder(size, params, inputNames)
              }),
            )
          }
          sources.set(name, wrapped)
        }
        return sources
      },
      get videos() {
        if (videos.size === assets.videos.size) return videos
        for (const [id, video] of assets.videos) {
          if (videos.has(id)) continue
          videos.set(id, {
            ...video,
            frameAt: (at) =>
              Effect.tap(video.frameAt(at), (p) =>
                Effect.gen(function* () {
                  const recording = yield* Effect.serviceOption(Recording)
                  if (Option.isSome(recording)) {
                    const duration = Span.durationOf(at, "frameAt")
                    const time = Duration.isFinite(duration) ? Duration.toSeconds(duration) : video.seconds
                    recording.value.calls.push({
                      _tag: "DecodedVideo",
                      asset: id,
                      time,
                      width: p.width,
                      height: p.height,
                      digest: yield* hash(p.rgba),
                    })
                  }
                }),
              ),
          })
        }
        return videos
      },
    }
  }

  /** Whether each source and video a frame asked for gives what it gave when the frame was kept. */
  const same = (assets: Loaded, calls: ReadonlyArray<Call>) =>
    Effect.forEach(
      calls,
      (call) =>
        Effect.gen(function* () {
          if (call._tag === "DecodedVideo") {
            const video = assets.videos.get(Scene.AssetId.make(call.asset))
            if (video === undefined) return false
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
            return (yield* hash(encoder.encode(JSON.stringify([program, reach])))) === call.digest
          }
          const source = assets.sources.get(call.name)
          if (source === undefined) return false
          // Params as they were kept, which a damaged entry may not hold: then it isn't used.
          const params = yield* decodeParams(call.params)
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

  /** `same`, timed as verifying. */
  const unchanged = (assets: Loaded, calls: ReadonlyArray<Call>) =>
    Effect.gen(function* () {
      if (calls.length === 0) return true
      const asking = yield* Clock.currentTimeMillis
      const result = yield* same(assets, calls)
      const verifyMs = yield* since(asking)
      yield* count((s) => ({ ...s, verifyMs: s.verifyMs + verifyMs }))
      return result
    })

  // Entries read in this render, touched when it's pruned: the last to be dropped.
  const read: Set<string> = new Set()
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

  // Each film's assets digested once, for every frame's key.
  const digested = new WeakMap<Loaded, Effect.Success<ReturnType<typeof assetDigests>>>()
  const keys: Reuse["keys"] = (assets) =>
    Effect.gen(function* () {
      const known = digested.get(assets)
      const digests = known ?? (yield* assetDigests(assets).pipe(Effect.provideService(Digest.Digest, digest)))
      digested.set(assets, digests)
      return (frame, background) =>
        Effect.gen(function* () {
          const needs = needsOf(frame)
          for (const id of needs.images) {
            if (digests.images.has(id)) continue
            const image = assets.images.get(Scene.AssetId.make(id))
            // A picture of light is read by a 3D sky from its file, not drawn from here.
            if (image === undefined || !("bytes" in image)) continue
            const parts = [encoder.encode(image.type), image.bytes]
            if (image.type === "image/svg+xml") {
              for (const font of image.fonts) parts.push(encoder.encode(font.name), font.bytes)
            }
            digests.images.set(id, yield* hash(joined(parts)))
          }
          const faces: Array<readonly [string, string]> = []
          if (needs.fonts.size > 0 && assets.files.length > digests.count) {
            for (const face of assets.files.slice(digests.count)) {
              if (!needs.fonts.has(face.name)) continue
              const key = digests.faces.get(face.name) ?? (yield* hash(face.bytes))
              digests.faces.set(face.name, key)
              faces.push([face.name, key])
            }
            faces.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          }
          const ids = Array.from(needs.images).sort()
          const images = ids.map((id) => [id, digests.images.get(id) ?? "missing"] as const)
          return yield* hash(
            encoder.encode(
              JSON.stringify([
                format,
                code,
                drawnOn,
                background ?? null,
                needs.text ? [digests.fonts, faces] : null,
                images,
                frame,
              ]),
            ),
          )
        })
    })

  const through = (rasterizer: Rasterizer["Service"], hit?: (frame: number) => void): Rasterizer["Service"] =>
    Rasterizer.of({
      prepare: (assets: Loaded) =>
        Effect.gen(function* () {
          const canvas = yield* rasterizer.prepare(traced(assets))
          const keyOf = yield* keys(assets)
          const drawn: Canvas = {
            png: canvas.png,
            rgba: (frame, drawOptions) =>
              Effect.gen(function* () {
                const started = yield* Clock.currentTimeMillis
                const key = yield* keyOf(frame, drawOptions?.background)
                const keyed = yield* Clock.currentTimeMillis
                yield* count((s) => ({ ...s, keyMs: s.keyMs + (keyed - started) }))
                // A frame like one being read or drawn now waits for it, rather than drawing too.
                const claimed = yield* claim(key)
                if (claimed._tag === "Shared") {
                  yield* count((s) => ({ ...s, hits: s.hits + 1 }))
                  // A copy: whoever takes a frame may write on its pixels.
                  return claimed.rgba.slice()
                }
                const { flight } = claimed
                const resolved = Effect.gen(function* () {
                  const found = yield* lookUp(key, frame, assets)
                  const readMs = yield* since(keyed)
                  yield* count((s) => ({ ...s, readMs: s.readMs + readMs }))
                  if (Option.isSome(found)) {
                    yield* count((s) => ({ ...s, hits: s.hits + 1 }))
                    ledger.set(key, found.value.calls)
                    return { rgba: found.value.rgba, recording: undefined }
                  }
                  // Drawn, with what its sources and videos give recorded as they're asked for.
                  const recording: Recording["Service"] = { calls: [], unverifiable: false }
                  const rgba = yield* canvas
                    .rgba(frame, drawOptions)
                    .pipe(Effect.provideService(Recording, recording), observing(recording))
                  yield* count((s) => ({ ...s, misses: s.misses + 1 }))
                  ledger.set(key, recording.unverifiable ? undefined : recording.calls)
                  return { rgba, recording }
                })
                // Whatever comes of it, interrupted too, whoever waits on it is told.
                const { rgba, recording } = yield* resolved.pipe(
                  Effect.onExit((done) =>
                    Exit.isSuccess(done)
                      ? Deferred.succeed(flight, Option.some(done.value.rgba))
                      : giveUp(key, flight, done.cause),
                  ),
                )
                if (recording === undefined || recording.unverifiable) {
                  if (recording !== undefined) yield* count((s) => ({ ...s, unkept: s.unkept + 1 }))
                  land(key, flight)
                  return rgba
                }
                // Kept while the frame goes on to the encoder, from a copy of its own: whoever takes
                // the frame may write on its pixels. Until it's kept, a frame like it waits for this one.
                const kept = rgba.slice()
                yield* inBackground(
                  Effect.gen(function* () {
                    const started = yield* Clock.currentTimeMillis
                    yield* store(key, frame, recording.calls, kept)
                    const storeMs = yield* since(started)
                    yield* count((s) => ({ ...s, storeMs: s.storeMs + storeMs }))
                  }).pipe(Effect.ensuring(Effect.sync(() => land(key, flight)))),
                ).pipe(Effect.onInterrupt(() => Effect.sync(() => land(key, flight))))
                return rgba
              }),
            // Recorded through the cache: a frame it has goes to its process as the pixels kept, and
            // one it hasn't is drawn where it's recorded, its pixels asked back to be kept.
            record: <E, R>(
              recordOptions: RecordOptions,
              frame: (
                frame: FrameIndex,
                record: (recordable: Recordable) => Effect.Effect<void, DrawError>,
              ) => Effect.Effect<void, E, R>,
            ) => {
              // Frames being drawn to be kept, by number, until their pixels come back.
              const awaited = new Map<
                number,
                {
                  readonly key: string
                  readonly scene: Scene.Frame
                  readonly recording: Recording["Service"]
                  readonly flight: Flight
                  readonly asked: boolean
                }
              >()
              // The recording over, however it ended: a frame still awaited won't have its pixels back.
              let over = false
              const abandon = Effect.suspend(() => {
                over = true
                const left = [...awaited.values()]
                awaited.clear()
                return Effect.forEach(left, ({ key, flight }) => giveUp(key, flight), { discard: true })
              })
              const through = (
                index: FrameIndex,
                source: Recordable,
                record: (recordable: Recordable) => Effect.Effect<void, DrawError>,
              ) =>
                Effect.gen(function* () {
                  if (source._tag === "Pixels") return yield* record(source)
                  const started = yield* Clock.currentTimeMillis
                  const key = yield* keyOf(source.scene, recordOptions.background)
                  const keyed = yield* Clock.currentTimeMillis
                  yield* count((s) => ({ ...s, keyMs: s.keyMs + (keyed - started) }))
                  // A frame like one being read or drawn now waits for its pixels, rather than drawing too.
                  const claimed = yield* claim(key)
                  if (claimed._tag === "Shared") {
                    yield* count((s) => ({ ...s, hits: s.hits + 1 }))
                    hit?.(index)
                    return yield* record({ _tag: "Pixels", rgba: claimed.rgba })
                  }
                  const { flight } = claimed
                  return yield* Effect.gen(function* () {
                    const found = yield* lookUp(key, source.scene, assets)
                    const readMs = yield* since(keyed)
                    yield* count((s) => ({ ...s, readMs: s.readMs + readMs }))
                    if (Option.isSome(found)) {
                      yield* count((s) => ({ ...s, hits: s.hits + 1 }))
                      ledger.set(key, found.value.calls)
                      yield* Deferred.succeed(flight, Option.some(found.value.rgba))
                      land(key, flight)
                      hit?.(index)
                      return yield* record({ _tag: "Pixels", rgba: found.value.rgba })
                    }
                    // Drawn, with what its sources and videos give recorded as they're asked for.
                    const recording: Recording["Service"] = { calls: [], unverifiable: false }
                    awaited.set(index, { key, scene: source.scene, recording, flight, asked: source.keep === true })
                    yield* record({ ...source, keep: true }).pipe(
                      Effect.provideService(Recording, recording),
                      observing(recording),
                    )
                    yield* count((s) => ({ ...s, misses: s.misses + 1 }))
                    // Handed over as the recording ended: nothing will say it was drawn.
                    if (over) yield* abandon
                  }).pipe(
                    // Whatever comes of it, interrupted too, whoever waits on it is told.
                    Effect.onExit((exit) => {
                      if (Exit.isSuccess(exit)) return Effect.void
                      awaited.delete(index)
                      return giveUp(key, flight, exit.cause)
                    }),
                  )
                })
              return canvas
                .record(recordOptions, (index, record) => frame(index, (source) => through(index, source, record)))
                .pipe(
                  Stream.mapEffect((event) =>
                    Effect.gen(function* () {
                      if (event._tag !== "Recorded") return event
                      const drawn = awaited.get(event.frame)
                      if (drawn === undefined) return event
                      const { key, scene, recording, flight, asked } = drawn
                      if (Option.isNone(event.rgba)) {
                        return yield* Effect.die(`frame ${event.frame} was recorded without the pixels asked back`)
                      }
                      awaited.delete(event.frame)
                      const rgba = event.rgba.value
                      ledger.set(key, recording.unverifiable ? undefined : recording.calls)
                      yield* Deferred.succeed(flight, Option.some(rgba))
                      // Whoever asked for the pixels gets a copy of its own: it may write on them.
                      const passed: Recorded = { ...event, rgba: asked ? Option.some(rgba.slice()) : Option.none() }
                      if (recording.unverifiable) {
                        yield* count((s) => ({ ...s, unkept: s.unkept + 1 }))
                        land(key, flight)
                        return passed
                      }
                      // Kept in the background. Until it's kept, a frame like it waits for this one.
                      yield* inBackground(
                        Effect.gen(function* () {
                          const started = yield* Clock.currentTimeMillis
                          yield* store(key, scene, recording.calls, rgba)
                          const storeMs = yield* since(started)
                          yield* count((s) => ({ ...s, storeMs: s.storeMs + storeMs }))
                        }).pipe(Effect.ensuring(Effect.sync(() => land(key, flight)))),
                      ).pipe(Effect.onInterrupt(() => Effect.sync(() => land(key, flight))))
                      return passed
                    }),
                  ),
                  // Ended early, by a frame that failed, a process that did or whoever stopped
                  // listening: the frames it never said drawn are given up, for whoever waits on them.
                  Stream.ensuring(abandon),
                )
            },
          }
          return drawn
        }),
    })

  const segments: Reuse["segments"] = {
    keyOf: (encoding, frames) => hash(encoder.encode(JSON.stringify([segmentFormat, code, encoding, frames]))),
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

  const touched = Effect.gen(function* () {
    const now = new Date(yield* Clock.currentTimeMillis)
    yield* Effect.forEach(read, (file) => fs.utimes(file, now, now).pipe(Effect.ignore), {
      concurrency: 16,
      discard: true,
    })
  })
  const reuse: Reuse = {
    through,
    keys,
    segments,
    stats: Effect.andThen(FiberSet.awaitEmpty(storing), Ref.get(stats)),
    touch: Effect.andThen(FiberSet.awaitEmpty(storing), touched),
    prune: FiberSet.awaitEmpty(storing).pipe(
      Effect.andThen(touched),
      Effect.andThen(
        Effect.all({
          frames: pruned(fs, path, directories.frames, options.limit ?? defaultLimit),
          segments: pruned(fs, path, directories.segments, options.segmentLimit ?? defaultSegmentLimit),
        }),
      ),
    ),
  }
  return reuse
})
