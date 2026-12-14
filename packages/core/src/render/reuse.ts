import * as Cause from "effect/Cause"
import * as Clock from "effect/Clock"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Ref from "effect/Ref"
import * as Stream from "effect/Stream"
import type * as Scene from "../scene.ts"
import type { Loaded } from "../assets/assets.ts"
import {
  type Canvas,
  type DrawError,
  Rasterizer,
  type Recordable,
  type Recorded,
  type RecordOptions,
} from "./rasterizer.ts"
import type { FrameIndex } from "../time/frame-index.ts"
import { defaultConcurrency } from "./plan.ts"
import { make as dependencies, type Call, type Recording } from "./cache/dependencies.ts"
import * as Trace from "./trace.ts"
import * as Keys from "./cache/keys.ts"
import * as Frames from "./cache/frames.ts"
import * as Segments from "./cache/segments.ts"
import * as Storage from "./cache/storage.ts"
import { empty, type Options, type Reuse, type Stats } from "./cache/model.ts"

export {
  add,
  defaultLimit,
  defaultSegmentLimit,
  empty,
  Incremental,
  Kept,
  Stats,
  type Options,
  type Reuse,
  type SegmentRead,
} from "./cache/model.ts"
export { cutsOf, lengthsAt, type Lengths } from "./cache/segments.ts"
export { prune } from "./cache/storage.ts"

// Frames rasterized once and reused across renders: a render that asks for it looks each frame up by
// a key made of everything its pixels depend on, after its Scene IR is built and before it's drawn.
// The key is the frame as data, the bytes of the images it draws and of the fonts its text is set
// in, the background, and the code that draws: the same key, the same pixels, but for
// what the frame draws from code a key can't see. Its pixel sources, shader filters and video frames are
// traced as it's drawn, each with a digest of what it gave, and kept with it: before an entry is
// read, those are asked for again, a cheap part of drawing it, and it's read only if each gives the
// same. An entry that can't be read, or reads wrong, is drawn again: never a stale frame.

/** A frame being drawn, for the frames like it that wait: its pixels, or nothing when it was given up. */
type Flight = Deferred.Deferred<Option.Option<Uint8Array>, DrawError>

interface Pending {
  readonly key: string
  readonly scene: Scene.Frame
  readonly flight: Flight
  readonly recording: Recording
}

/**
 * A cache of frames and segments, for the life of the scope, which keeps its scratch files, for
 * frames drawn on the device identified by `drawnOn`: part of each key, as a GPU and the CPU draw a frame alike, not to the
 * bit, and two GPUs may differ too.
 */
export const make = Effect.fnUntraced(function* (drawnOn: string, options: Options = {}) {
  const workers = options.concurrency ?? (yield* defaultConcurrency)

  const storage = yield* Storage.make(options, workers)
  const { inBackground } = storage
  const { keys, identify, segmentKey, hash } = yield* Keys.make(drawnOn)
  const { observing, same } = yield* dependencies(hash, workers)
  const stats = yield* Ref.make(empty)
  // Frames being drawn now, by key: a frame like one in flight waits for it rather than drawing too.
  // It's told the pixels, or how the drawing failed, or nothing when whoever drew it gave up
  // (interrupted, or its recording ended first): the frame is then the one waiting's to draw.
  const inFlight = new Map<string, Flight>()
  /** The pixels of a frame like this one being drawn now, once it is, or this frame's turn to draw it. */
  const claim = (
    key: string,
    share = true,
  ): Effect.Effect<
    { readonly _tag: "Shared"; readonly rgba: Uint8Array } | { readonly _tag: "Mine"; readonly flight: Flight },
    DrawError
  > =>
    Effect.suspend(() => {
      const pending = share ? inFlight.get(key) : undefined
      if (pending === undefined) {
        const flight: Flight = Deferred.makeUnsafe()
        if (share) inFlight.set(key, flight)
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
  const since = (start: number) => Effect.map(Clock.currentTimeMillis, (now) => now - start)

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

  const { lookUp, store } = Frames.make(storage, unchanged, count)
  const segments = Segments.make(storage, hash, segmentKey, unchanged, ledger, count)

  // A direct draw finishes here. A recorded frame finishes when its pixels come
  // back from the encoder. Both publish the same dependencies to their segment.
  const finish = Effect.fnUntraced(function* ({ key, scene, recording, flight }: Pending, rgba: Uint8Array) {
    ledger.set(key, recording.unverifiable ? undefined : recording.calls)
    yield* Deferred.succeed(flight, Option.some(rgba))
    if (recording.unverifiable) {
      land(key, flight)
      return yield* count((s) => ({ ...s, unkept: s.unkept + 1 }))
    }
    const release = Effect.sync(() => land(key, flight))
    yield* inBackground(
      Effect.gen(function* () {
        const started = yield* Clock.currentTimeMillis
        yield* store(key, scene, recording.calls, rgba)
        const storeMs = yield* since(started)
        yield* count((s) => ({ ...s, storeMs: s.storeMs + storeMs }))
      }).pipe(Effect.ensuring(release)),
    ).pipe(Effect.onInterrupt(() => release))
  })

  const through = (rasterizer: Rasterizer["Service"], hit?: (frame: number) => void): Rasterizer["Service"] =>
    Rasterizer.of({
      prepare: (assets: Loaded) =>
        Effect.gen(function* () {
          const canvas = yield* rasterizer.prepare(assets)
          if (!Trace.reports(rasterizer) && !Trace.reports(canvas)) return canvas
          const keyOf = yield* identify(assets)
          const serve = Effect.fnUntraced(function* <A>(
            scene: Scene.Frame,
            background: string | undefined,
            reuse: (rgba: Uint8Array) => Effect.Effect<A, DrawError>,
            draw: (pending: Pending) => Effect.Effect<A, DrawError>,
          ) {
            const started = yield* Clock.currentTimeMillis
            const { key, verifiable } = yield* keyOf(scene, background)
            const keyed = yield* Clock.currentTimeMillis
            yield* count((s) => ({ ...s, keyMs: s.keyMs + (keyed - started) }))
            // A JavaScript deformation can change without changing the scene.
            // Even a concurrent draw with this key cannot stand in for it.
            const claimed = yield* claim(key, verifiable)
            if (claimed._tag === "Shared") {
              yield* count((s) => ({ ...s, hits: s.hits + 1 }))
              return yield* reuse(claimed.rgba)
            }
            const { flight } = claimed
            return yield* Effect.gen(function* () {
              const found = verifiable ? yield* lookUp(key, scene, assets) : Option.none()
              const readMs = yield* since(keyed)
              yield* count((s) => ({ ...s, readMs: s.readMs + readMs }))
              if (Option.isSome(found)) {
                yield* count((s) => ({ ...s, hits: s.hits + 1 }))
                ledger.set(key, found.value.calls)
                yield* Deferred.succeed(flight, Option.some(found.value.rgba))
                land(key, flight)
                return yield* reuse(found.value.rgba)
              }
              const recording: Recording = { calls: [], unverifiable: !verifiable }
              const result = yield* draw({ key, scene, flight, recording }).pipe(observing(recording))
              yield* count((s) => ({ ...s, misses: s.misses + 1 }))
              return result
            }).pipe(Effect.onError((cause) => giveUp(key, flight, cause)))
          })
          const drawn: Canvas = {
            png: canvas.png,
            // Callers may write on their pixels while another frame or the writer still reads them.
            rgba: (frame, drawOptions) =>
              serve(
                frame,
                drawOptions?.background,
                (rgba) => Effect.succeed(new Uint8Array(rgba)),
                Effect.fnUntraced(function* (pending) {
                  const rgba = yield* canvas.rgba(frame, drawOptions)
                  yield* finish(pending, new Uint8Array(rgba))
                  return rgba
                }),
              ),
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
              const awaited = new Map<number, Pending & { readonly asked: boolean }>()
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
                  return yield* serve(
                    source.scene,
                    recordOptions.background,
                    (rgba) => {
                      hit?.(index)
                      return record({ _tag: "Pixels", rgba })
                    },
                    Effect.fnUntraced(function* (pending) {
                      awaited.set(index, { ...pending, asked: source.keep === true })
                      yield* record({ ...source, keep: true }).pipe(
                        Effect.onError(() => Effect.sync(() => awaited.delete(index))),
                      )
                      // Handed over as the recording ended: nothing will say it was drawn.
                      if (over) yield* abandon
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
                      if (Option.isNone(event.rgba)) {
                        return yield* Effect.die(`frame ${event.frame} was recorded without the pixels asked back`)
                      }
                      awaited.delete(event.frame)
                      const rgba = event.rgba.value
                      yield* finish(drawn, rgba)
                      const passed: Recorded = {
                        ...event,
                        rgba: drawn.asked ? Option.some(new Uint8Array(rgba)) : Option.none(),
                      }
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

  const reuse: Reuse = {
    through,
    keys,
    segments,
    stats: Effect.andThen(storage.flush, Ref.get(stats)),
    touch: storage.touch,
    prune: storage.prune,
  }
  return reuse
})
