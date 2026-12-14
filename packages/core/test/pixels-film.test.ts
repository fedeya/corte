import { expect, expectTypeOf, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Film, Filters, Pixels, type Scene, Video } from "corte-video"
import { Inter, Mono, services, skiaOver } from "../../../tests/support.ts"

const video = { width: 20, height: 20, fps: 10 }
const first = Film.FrameIndex.make(0)
const plate = (red: number) =>
  Pixels.source("Plate", {
    params: Schema.Int,
    draw: ({ rgba }, green) => {
      for (let i = 0; i < rgba.length; i += 4) rgba.set([red, green, 0, 255], i)
    },
  })

const picture = (source: Pixels.Source<number>, filter: Pixels.Filter<number>) =>
  Video.view({
    name: "Picture",
    view: (h) =>
      h.layer
        .style({ filters: [{ ...filter.with(75) }] })
        .children(h.pixels.source({ ...source.with(50) }).geometry({ width: "fill", height: "fill" })),
  })

it("requires definitions in views and keeps raw names for scenes", () => {
  expectTypeOf<Scene.PixelsSource>().not.toExtend<Parameters<Video.H["pixels"]["source"]>[0]>()
  expectTypeOf<Scene.Filter>().not.toExtend<Pixels.FilterCall>()
})

it.effect("prepares only the built-in filters a view uses", () =>
  Effect.gen(function* () {
    const Card = Video.view({
      name: "Card",
      view: (h) =>
        h.layer.style({ filters: [Filters.Grain.with({ amount: 0.1 })] }).children(h.rect.style({ fill: "#FF0000" })),
    })
    const { assets, sceneAt } = yield* Film.prepare(
      Film.make({
        video,
        defaultFont: Inter,
        fallbackFonts: [Mono],
        timeline: () => Film.shot(Card, { length: "1 second" }),
      }),
    )
    expect(assets.filters.size).toBe(0)
    yield* sceneAt(first)
    expect([...assets.filters.keys()]).toEqual(["corte/Grain"])
  }).pipe(Effect.provide(services)),
)

it.effect("binds copied calls to each film, even when two films draw the same names concurrently", () =>
  Effect.gen(function* () {
    let loads = 0
    const Tint = Pixels.filter("Tint", {
      params: Schema.Int,
      load: Pixels.load(
        Schema.Int,
        Effect.sync(() => {
          loads++
          return 2
        }),
      ),
      draw: ({ rgba }, amount, _layer, gain) => {
        for (let i = 2; i < rgba.length; i += 4) rgba[i] = amount * gain
      },
    })
    expectTypeOf<typeof Tint>().not.toHaveProperty("with")
    const images = yield* Effect.forEach(
      [100, 200],
      (red) =>
        Effect.gen(function* () {
          const source = plate(red)
          const film = Film.make({
            video,
            defaultFont: Inter,
            fallbackFonts: [Mono],
            timeline: () =>
              Effect.gen(function* () {
                const tint = yield* Tint.prepare
                yield* Tint.prepare
                yield* Film.shot(picture(source, tint), { length: "1 second" })
              }),
          })
          const { assets, sceneAt } = yield* Film.prepare(film)
          const { look } = yield* skiaOver(assets)
          expect(assets.sources.has("Plate")).toBe(false)
          const scene = yield* sceneAt(first)
          expect(scene.root.layer?.filters).toEqual([{ filter: "Tint", params: 75 }])
          expect(assets.sources.has("Plate")).toBe(true)
          return (yield* look(scene)).at(10, 10)
        }),
      { concurrency: 2 },
    )
    expect(images).toEqual([
      [100, 50, 150],
      [200, 50, 150],
    ])
    expect(loads).toBe(2)
  }).pipe(Effect.provide(services)),
)

it.effect("reports a name collision in the film that uses both definitions", () =>
  Effect.gen(function* () {
    const left = plate(1)
    const right = plate(2)
    const Card = Video.view({
      name: "Card",
      view: (h) => h.group.children(h.pixels.source(left.with(0)), h.pixels.source(right.with(0))),
    })
    const { sceneAt } = yield* Film.prepare(
      Film.make({
        video,
        defaultFont: Inter,
        fallbackFonts: [Mono],
        timeline: () => Film.shot(Card, { length: "1 second" }),
      }),
    )
    expect(yield* Effect.flip(sceneAt(first))).toMatchObject({
      _tag: "SceneTreeError",
      reason: { _tag: "AssetError", reason: { _tag: "AssetNameTakenError", key: "Plate" } },
    })
  }).pipe(Effect.provide(services)),
)

it.effect("keeps the typed compilation error on the first frame that uses a shader", () =>
  Effect.gen(function* () {
    const Broken = Pixels.source("Broken", { params: Schema.Struct({}), sksl: Pixels.sksl`invalid program` })
    const Card = Video.view({ name: "Card", view: (h) => h.pixels.source(Broken.with({})) })
    const { sceneAt } = yield* Film.prepare(
      Film.make({
        video,
        defaultFont: Inter,
        fallbackFonts: [Mono],
        timeline: () => Film.shot(Card, { length: "1 second" }),
      }),
    )
    expect(yield* Effect.flip(sceneAt(first))).toMatchObject({
      _tag: "SceneTreeError",
      reason: { _tag: "SourceError", source: "Broken" },
    })
  }).pipe(Effect.provide(services)),
)

it.effect("does not compile a filter removed by the next style", () =>
  Effect.gen(function* () {
    const Broken = Pixels.filter("Broken", { params: Schema.Struct({}), sksl: Pixels.sksl`invalid program` })
    const Card = Video.view({
      name: "Card",
      view: (h) =>
        h.layer
          .style({ filters: [Broken.with({})] })
          .style({ filters: undefined })
          .children(h.group()),
    })
    const { sceneAt, assets } = yield* Film.prepare(
      Film.make({
        video,
        defaultFont: Inter,
        fallbackFonts: [Mono],
        timeline: () => Film.shot(Card, { length: "1 second" }),
      }),
    )
    yield* sceneAt(first)
    expect(assets.filters.has("Broken")).toBe(false)
  }).pipe(Effect.provide(services)),
)
