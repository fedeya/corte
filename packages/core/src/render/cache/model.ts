import type * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import type * as Scene from "../../scene.ts"
import type { Loaded } from "../../assets/assets.ts"
import type { Rasterizer } from "../rasterizer.ts"

/** Bumped when an entry, or what a key is made of, changes: older entries are then never read. */
export const format = 5

/** Bumped when a segment entry, or what its key is made of, changes. */
export const segmentFormat = 2

/** What's kept of segments by default: 2 GiB, hours of film at 1080p. */
export const defaultSegmentLimit = 2 * 1024 ** 3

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

/** What reading a segment came to. */
export type SegmentRead =
  | { readonly _tag: "Reused"; readonly colors: ReadonlyArray<number> }
  | { readonly _tag: "Missing" }
  | { readonly _tag: "Changed" }
  | { readonly _tag: "Rejected" }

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

export type Hash = (bytes: Uint8Array) => Effect.Effect<string>
export type Count = (update: (stats: Stats) => Stats) => Effect.Effect<void>
