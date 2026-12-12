import { describe, expect, expectTypeOf, it } from "@effect/vitest"
import { Context, Effect, Layer, Schema, type Scope } from "effect"
import { Assets, Film, Pixels, Video } from "corte-video"
import { fonts, Inter, Mono, services, skiaOver } from "../../../tests/support.ts"
import { PrepareId } from "../src/internal/sources.ts"

// A source of pixels loads what it needs: a service of the film's own, which the film then
// needs, and a resource held until the preparation closes.

class Level extends Context.Service<Level, number>()("test/Level") {}
class Tone extends Context.Service<Tone, readonly [number, number, number]>()("test/Tone") {}

const opened: Array<string> = []

// Gray at the film's level, loaded with a lamp opened when the source gets ready and closed with
// the preparation.
const Gray = Pixels.source("Gray", {
  params: Schema.Struct({}),
  load: Pixels.load(
    Schema.Struct({ level: Schema.Int }),
    Effect.gen(function* () {
      const level = yield* Level
      yield* Effect.acquireRelease(
        Effect.sync(() => opened.push("lamp on")),
        () => Effect.sync(() => opened.push("lamp off")),
      )
      return { level }
    }),
  ),
  draw: ({ width, height, rgba }, _params, _inputs, { level }) => {
    for (let index = 0; index < width * height; index++) rgba.set([level, level, level, 255], index * 4)
  },
})

const Tinted = Pixels.source("Tinted", {
  params: Schema.Struct({}),
  load: Pixels.load(Schema.Tuple([Schema.Int, Schema.Int, Schema.Int]), Effect.service(Tone)),
  draw: ({ width, height, rgba }, _params, _inputs, [red, green, blue]) => {
    for (let index = 0; index < width * height; index++) rgba.set([red, green, blue, 255], index * 4)
  },
})

const shownWith = (gray: Pixels.Source<Record<never, never>>) =>
  Video.view({
    name: "Shown",
    view: (h) => h.pixels.source(gray.with({})).geometry({ at: { x: 0, y: 0 }, width: 20, height: 20 }),
  })

const film = Film.make({
  video: { width: 20, height: 20, fps: 10 },
  defaultFont: Inter,
  fallbackFonts: [Mono],
  timeline: () =>
    Effect.gen(function* () {
      const gray = yield* Gray.prepare
      yield* Tinted.prepare
      yield* Gray.prepare
      yield* Film.shot(shownWith(gray), Effect.sleep("1 second"))
    }),
})

describe("What a source of pixels needs", () => {
  it("uses the declared names for drawing with and without loaded data", () => {
    const params = Schema.Struct({})
    const Blend = Pixels.source("Blend", {
      params,
      inputs: ["art"],
      draw: (_canvas, _params, inputs) => {
        expectTypeOf(inputs.get("art")).toEqualTypeOf<Pixels.Canvas>()
        // @ts-expect-error misspelled input
        inputs.get("aat")
      },
    })
    expectTypeOf(Blend.with({})).toEqualTypeOf<Pixels.SourceCall<"art">>()
    const Tint = Pixels.source("LoadedTint", {
      params,
      inputs: ["art"],
      load: Pixels.load(Schema.Int, Effect.succeed(1)),
      draw: (_canvas, _params, inputs, data) => {
        expectTypeOf(data).toEqualTypeOf<number>()
        expectTypeOf(inputs.get("art")).toEqualTypeOf<Pixels.Canvas>()
        // @ts-expect-error misspelled input
        inputs.get("aat")
      },
    })
    expectTypeOf<Effect.Success<typeof Tint.prepare>>().toExtend<Pixels.Source<Record<never, never>, "art">>()
    const dynamic = (panel: `screen${number}`) =>
      Pixels.source("Panels", {
        params,
        inputs: [panel],
        draw: (_canvas, _params, inputs) => {
          expectTypeOf(inputs.get("screen42")).toEqualTypeOf<Pixels.Canvas | undefined>()
        },
      })
    expectTypeOf(dynamic("screen1").with({})).toEqualTypeOf<Pixels.SourceCall<string>>()
  })
  it("is what the film needs, for every source in the list", () => {
    expectTypeOf<typeof Gray>().not.toHaveProperty("with")
    expectTypeOf<typeof Gray>().not.toExtend<Pixels.Source<never>>()
    const assets = { ...fonts, sources: [Gray] }
    // @ts-expect-error: a variable must not smuggle a service requirement into the film's files.
    Film.make({ video: { width: 20, height: 20, fps: 10 }, assets, timeline: () => Effect.void })
    // @ts-expect-error: BigInt must encode to JSON to cross the scene boundary.
    Pixels.source("Bad", { params: Schema.BigInt, draw: () => {} })
    const large = Pixels.source("Large", { params: Schema.BigIntFromString, draw: () => {} })
    expect([4n].map(large.with)[0]?.params).toBe("4")
    expectTypeOf<Pixels.Services<typeof Gray>>().toEqualTypeOf<Level>()
    expectTypeOf<Pixels.Services<typeof Gray | typeof Tinted>>().toEqualTypeOf<Level | Tone>()
    // @ts-expect-error: the film needs Level and Tone, for Film.provide.
    Film.entry(film)
    // @ts-expect-error: and Tone, besides Level.
    Film.entry(film.pipe(Film.provide(Layer.succeed(Level, 1))))
    Film.entry(film.pipe(Film.provide(Layer.mergeAll(Layer.succeed(Level, 1), Layer.succeed(Tone, [0, 0, 0])))))
    // Loading them needs what they do, and fails with what their own load does.
    class Broke extends Schema.TaggedError<Broke>("test/Broke")("Broke", {}) {}
    const Fragile = Pixels.source("Fragile", {
      params: Schema.Struct({}),
      load: Pixels.load(Schema.Struct({}), Effect.fail(new Broke())),
      draw: () => {},
    })
    expectTypeOf<Pixels.Error<typeof Fragile | typeof Gray>>().toEqualTypeOf<Broke>()
    const loading = Assets.load({ ...fonts, sources: [Gray, Tinted, Fragile] }, { fps: 30, width: 20 })
    expectTypeOf<Effect.Services<typeof loading>>().toEqualTypeOf<Assets.LoadRequirements | Level | Tone>()
    expectTypeOf<Broke>().toExtend<Effect.Error<typeof loading>>()
    const layer = Assets.layer({ ...fonts, sources: [Gray] }, { fps: 30, width: 20 })
    expectTypeOf<Layer.Services<typeof layer>>().toEqualTypeOf<Exclude<Assets.LoadRequirements, Scope.Scope> | Level>()
    // A list's order and length are free: an annotation names what it holds, not where.
    const options: Assets.Options<typeof Gray | typeof Tinted> = { ...fonts, sources: [Tinted, Gray, Tinted] }
    expectTypeOf(options.sources).toEqualTypeOf<ReadonlyArray<typeof Gray | typeof Tinted> | undefined>()
  })

  it.effect("gets each source ready once, with the services provided, until the preparation closes", () =>
    Effect.gen(function* () {
      opened.length = 0
      const provided = film.pipe(
        Film.provide(Layer.mergeAll(Layer.succeed(Level, 200), Layer.succeed(Tone, [1, 2, 3]))),
      )
      yield* Effect.scoped(
        Effect.gen(function* () {
          const { sceneAt, assets } = yield* Film.prepare(provided)
          expect(opened).toEqual(["lamp on"])
          const { look } = yield* skiaOver(assets)
          const shown = yield* look(yield* sceneAt(Film.FrameIndex.make(0)))
          expect(shown.at(10, 10)).toEqual([200, 200, 200])
        }),
      )
      expect(opened).toEqual(["lamp on", "lamp off"])
    }).pipe(Effect.provide(services)),
  )

  it.effect("refuses another source under a declared source's name", () =>
    Effect.gen(function* () {
      const Impostor = Pixels.source("Gray", { params: Schema.Struct({}), draw: () => {} })
      const taken = yield* Effect.flip(
        Assets.load({ ...fonts, sources: [Impostor, Gray] }, { fps: 30, width: 20 }).pipe(
          Effect.provideService(Level, 0),
          Effect.scoped,
        ),
      )
      expect(taken.reason).toMatchObject({
        _tag: "AssetNameTakenError",
        key: "Gray",
        first: "source",
        second: "source",
      })
    }).pipe(Effect.provide(services)),
  )

  it.effect("fails the preparation when what load returns doesn't fit its data Schema", () =>
    Effect.gen(function* () {
      // A level out of its Schema's range: as data, it couldn't reach a thread as it is.
      const Bright = Pixels.source("Bright", {
        params: Schema.Struct({}),
        load: Pixels.load(
          Schema.Struct({ level: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 255 })) }),
          Effect.succeed({ level: 300 }),
        ),
        draw: () => {},
      })
      const failed = yield* Effect.flip(Bright[PrepareId].pipe(Effect.scoped))
      expect(failed).toMatchObject({ _tag: "SourceError", source: "Bright", reason: { _tag: "InvalidDataError" } })
    }).pipe(Effect.provide(services)),
  )
})
