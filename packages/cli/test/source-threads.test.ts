import { expect, it } from "@effect/vitest"
import { fileURLToPath } from "node:url"
import { Context, Effect, Layer, Schema } from "effect"
import { BunServices } from "@effect/platform-bun"
import * as CoreThreads from "../../core/src/internal/source-threads.ts"
import * as SourceThreads from "@corte/core/internal/source-pool"
import { Pixels } from "corte-video"
import { PrepareId, type Definition } from "../../core/src/internal/sources.ts"

// A render draws a slow source on threads of its own, once three draws in a row, or one very slow
// one, show it's worth one. Each thread loads the film's module, finds the source among its
// film's, and draws it with the data the render's own thread loaded, sent once: it builds
// none of the film's services. These sources paint green there and red on the main thread.

const film = fileURLToPath(new URL("./fixtures/threads.ts", import.meta.url))
const threads = Layer.merge(SourceThreads.layer(film, 4), BunServices.layer).pipe(Layer.provide(BunServices.layer))
const Stray = Pixels.source("Stray", {
  params: Schema.Struct({ wait: Schema.Int }),
  draw: ({ rgba }, { wait }) => {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait)
    rgba.set([255, 0, 0, 255])
  },
})

const red = [255, 0, 0, 255]
const slow = 20

/** A source prepared as a render's assets prepare it: what each of its draws leaves in a canvas's first pixel. */
const prepared = <R>(source: Definition<Pixels.Drawer, never, R>) =>
  Effect.gen(function* () {
    const made = yield* source[PrepareId]
    const moving = yield* CoreThreads.Threads
    const drawer = moving === undefined ? made : CoreThreads.spreadSource(moving, source.name, made)
    return (params: unknown, inputs: Pixels.Inputs = new Map()) => {
      const canvas = { width: 4, height: 2, rgba: new Uint8Array(4 * 2 * 4) }
      return Effect.map(drawer.fill(canvas, params, inputs), () => [...canvas.rgba.subarray(0, 4)])
    }
  })

/** Three slow draws here, after which a source draws on threads. */
const tried = (draw: (params: unknown) => Effect.Effect<Array<number>, Pixels.SourceError>) =>
  Effect.forEach([0, 1, 2], (shade) => draw({ shade, wait: slow }))

// The real clock: a source is timed to tell whether it is worth a thread.
const fixture = Effect.gen(function* () {
  const { Built, Inked, Inkwell, Local, Placing, Where } = yield* CoreThreads.discover(
    Effect.promise(() => import("./fixtures/threads.ts")),
  )
  return { Built, Inked, Inkwell, Local, Placing, Where }
})
class Fixture extends Context.Service<Fixture, Effect.Success<typeof fixture>>()("test/Fixture") {}
it.layer(Layer.effect(Fixture, fixture).pipe(Layer.provideMerge(threads)), { excludeTestServices: true })(
  "source threads",
  (it) => {
    it.effect("draw a slow source on threads after three draws here, the same pixels on each", () =>
      Effect.gen(function* () {
        const { Where } = yield* Fixture
        const draw = yield* prepared(Where)
        expect(yield* tried(draw)).toEqual([red, red, red])
        const shades = [0, 1, 2, 3, 4, 5, 6, 7]
        const there = yield* Effect.forEach(shades, (shade) => draw({ shade, wait: slow }), { concurrency: 8 })
        expect(there).toEqual(shades.map((shade) => [0, 255, shade, 255]))
        // Once there, it stays there, however fast.
        expect(yield* draw({ shade: 9, wait: 0 })).toEqual([0, 255, 9, 255])
      }),
    )

    it.effect(
      "draw on threads with what a source loaded from the film's service, sent, without building it there",
      () =>
        Effect.gen(function* () {
          const { Inked, Inkwell } = yield* Fixture
          const draw = yield* prepared(Inked).pipe(Effect.provideService(Inkwell, { green: 200 }))
          expect(yield* tried(draw)).toEqual([red, red, red])
          const shades = [0, 1, 2, 3, 4, 5, 6, 7]
          // As many draws at once as threads, so each thread is asked for it, and sent the data.
          const there = yield* Effect.forEach(shades, (shade) => draw({ shade, wait: slow }), { concurrency: 8 })
          expect(there).toEqual(shades.map((shade) => [0, 200, shade, 255]))
        }),
    )

    it.effect("build on each thread, with the source's Schema, what isn't data from the data it's sent", () =>
      Effect.gen(function* () {
        const { Built } = yield* Fixture
        const draw = yield* prepared(Built)
        expect(yield* tried(draw)).toEqual([red, red, red])
        const shades = [0, 1, 2, 3, 4, 5, 6, 7]
        const there = yield* Effect.forEach(shades, (shade) => draw({ shade, wait: slow }), { concurrency: 8 })
        expect(there).toEqual(shades.map((shade) => [0, 120, shade, 255]))
      }),
    )

    it.effect("draw on threads what a source loaded from what only the main thread has", () =>
      Effect.gen(function* () {
        const { Local } = yield* Fixture
        const draw = yield* prepared(Local)
        yield* tried(draw)
        expect(yield* draw({ shade: 1, wait: 0 })).toEqual([0, 150, 1, 255])
      }),
    )

    it.effect(
      "draw a slow filter on threads with what it loaded, told where the layer is, on a copy of the layer",
      () =>
        Effect.gen(function* () {
          const { Placing } = yield* Fixture
          const made = yield* Placing[PrepareId]
          const moving = yield* CoreThreads.Threads
          const drawer = moving === undefined ? made : CoreThreads.spreadFilter(moving, Placing.name, made)
          const placement = { box: { left: -3, top: 5, width: 10, height: 6 }, scale: 0.5 }
          const draw = (wait: number) => {
            const layer = { width: 4, height: 2, rgba: new Uint8Array(4 * 2 * 4).fill(7) }
            const canvas = { width: 4, height: 2, rgba: new Uint8Array(4 * 2 * 4) }
            return Effect.map(drawer.fill(canvas, { wait }, layer, placement), () => [...canvas.rgba.subarray(0, 8)])
          }
          const here = [255, 97, 50, 255, 7, 7, 7, 7]
          expect(yield* Effect.forEach([slow, slow, slow], draw)).toEqual([here, here, here])
          expect(yield* draw(0)).toEqual([0, 97, 50, 255, 7, 7, 7, 7])
        }),
    )

    it.effect("draw a quick source here, until it's slow three times in a row", () =>
      Effect.gen(function* () {
        const { Where } = yield* Fixture
        const draw = yield* prepared(Where)
        const waits = [slow, slow, 0, slow, 0, 0]
        const quick = yield* Effect.forEach(waits, (wait, shade) => draw({ shade, wait }))
        expect(quick).toEqual(waits.map(() => red))
        // It grew.
        expect(yield* tried(draw)).toEqual([red, red, red])
        expect(yield* draw({ shade: 1, wait: 0 })).toEqual([0, 255, 1, 255])
      }),
    )

    it.effect("draw a source on threads at once after one draw too long to be a pause", () =>
      Effect.gen(function* () {
        const { Where } = yield* Fixture
        const draw = yield* prepared(Where)
        expect(yield* draw({ shade: 0, wait: 150 })).toEqual(red)
        expect(yield* draw({ shade: 1, wait: 0 })).toEqual([0, 255, 1, 255])
      }),
    )

    it.effect("draw here, uncounted, a source on threads while a frame is measured alone, and leave it there", () =>
      Effect.gen(function* () {
        const { Where } = yield* Fixture
        const draw = yield* prepared(Where)
        yield* tried(draw)
        expect(yield* draw({ shade: 1, wait: 0 })).toEqual([0, 255, 1, 255])
        const before = (yield* SourceThreads.Drawn).get("Where") ?? 0
        const alone = yield* draw({ shade: 2, wait: 0 }).pipe(Effect.provideService(CoreThreads.Here, true))
        expect(alone).toEqual(red)
        expect((yield* SourceThreads.Drawn).get("Where") ?? 0).toBe(before)
        expect(yield* draw({ shade: 3, wait: 0 })).toEqual([0, 255, 3, 255])
      }),
    )

    it.effect("count the frames each source drew on threads", () =>
      Effect.gen(function* () {
        const before = (yield* SourceThreads.Drawn).get("Where") ?? 0
        const { Where } = yield* Fixture
        const draw = yield* prepared(Where)
        yield* tried(draw)
        yield* Effect.forEach([0, 1, 2, 3], (shade) => draw({ shade, wait: 0 }))
        expect((yield* SourceThreads.Drawn).get("Where")).toBe(before + 4)
      }),
    )

    it.effect("give a thread the frame's inputs", () =>
      Effect.gen(function* () {
        const { Where } = yield* Fixture
        const draw = yield* prepared(Where)
        yield* tried(draw)
        const under = { width: 4, height: 2, rgba: new Uint8Array(4 * 2 * 4).fill(9) }
        expect(yield* draw({ shade: 1, wait: 0 }, new Map([["under", under]]))).toEqual([9, 9, 9, 9])
      }),
    )

    it.effect("draw here a source the film doesn't declare, and say why", () =>
      Effect.gen(function* () {
        const draw = yield* prepared(Stray)
        yield* tried(draw)
        expect(yield* draw({ shade: 1, wait: 0 })).toEqual(red)
        expect(yield* draw({ shade: 2, wait: 0 })).toEqual(red)
        expect((yield* SourceThreads.Kept).get("Stray")).toEqual({
          reason: "not_declared",
          message: `Define "Stray" once at module scope to draw it on workers`,
        })
      }),
    )

    it.effect("fail on a thread as the source would here when its params don't fit or its draw throws", () =>
      Effect.gen(function* () {
        const { Where } = yield* Fixture
        const draw = yield* prepared(Where)
        yield* tried(draw)
        const unfit = yield* Effect.flip(draw({ shade: "dark", wait: 0 }))
        expect(unfit).toMatchObject({ _tag: "SourceError", source: "Where", reason: { _tag: "InvalidParamsError" } })
        const thrown = yield* Effect.flip(draw({ shade: 1, wait: 0, fail: true }))
        expect(thrown).toMatchObject({ _tag: "SourceError", source: "Where", reason: { _tag: "DrawFailedError" } })
        expect(thrown.message).toBe('The source "Where": The pen ran dry')
      }),
    )
  },
)

it.live("draws every source here without threads", () =>
  Effect.gen(function* () {
    const draw = yield* prepared(Stray)
    expect(yield* tried(draw)).toEqual([red, red, red])
    expect(yield* draw({ shade: 1, wait: 0 })).toEqual(red)
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
)

// The real clock, as above.
it.layer(
  Layer.merge(
    SourceThreads.layer(fileURLToPath(new URL("./fixtures/threads-broken.ts", import.meta.url)), 4),
    BunServices.layer,
  ).pipe(Layer.provide(BunServices.layer)),
  { excludeTestServices: true },
)("source threads of a film that doesn't load on them", (it) => {
  it.effect("draw its sources here, and say why", () =>
    Effect.gen(function* () {
      const { Where } = yield* CoreThreads.discover(Effect.promise(() => import("./fixtures/threads-broken.ts")))
      const draw = yield* prepared(Where)
      yield* tried(draw)
      expect(yield* draw({ shade: 1, wait: 0 })).toEqual(red)
      expect(yield* draw({ shade: 1, wait: 0 })).toEqual(red)
      expect((yield* SourceThreads.Kept).get("Where")).toEqual({
        reason: "film_not_loaded",
        message: "the film didn't load on a thread: This module only loads on the main thread",
      })
    }),
  )
})
