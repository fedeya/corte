import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Look, Scene } from "corte-video"
import { fonts, services, skia } from "./support.ts"

// `Look`'s looks: chains of corte's own filters, each drawn over a gray card on a layer.

const viewport = { width: 120, height: 80 }

const card = (filters: ReadonlyArray<Scene.Filter>) =>
  Scene.Frame({
    ...viewport,
    root: Scene.Group({
      children: [
        Scene.Rect({ at: { x: 0, y: 0 }, width: 120, height: 80, fill: "#262927" }),
        Scene.Group({
          width: 120,
          height: 80,
          layer: { filters },
          children: [Scene.Rect({ at: { x: 20, y: 20 }, width: 80, height: 40, fill: "#A0A0A0" })],
        }),
      ],
    }),
  })

it.effect("draws every look as filters a layer runs, each changing the card", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia(fonts)
    const plain = yield* canvas.rgba(card([]))
    for (const [name, filters] of Object.entries({
      chalk: Look.chalk(),
      boil: Look.boil({ frame: 0 }),
      sepia: Look.sepia(),
      thermal: Look.thermal(),
      gameBoy: Look.gameBoy(),
    })) {
      // Data a frame holds, as a layer's `filters` decode it.
      expect(yield* Schema.decodeEffect(Schema.Array(Scene.Filter))(filters), name).toEqual(filters)
      expect(yield* canvas.rgba(card(filters)), name).not.toEqual(plain)
    }
  }).pipe(Effect.provide(services)),
)

it.effect("boils a line again every other frame, and the same on the frames between", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia(fonts)
    const at = (frame: number) => canvas.rgba(card(Look.boil({ frame })))
    expect(yield* at(1)).toEqual(yield* at(0))
    expect(yield* at(2)).not.toEqual(yield* at(1))
    expect(yield* canvas.rgba(card(Look.boil({ frame: 2, every: 3 })))).toEqual(yield* at(0))
  }).pipe(Effect.provide(services)),
)

it.effect("gives the same chalk for the same seed, and other specks for another", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia(fonts)
    const chalk = yield* canvas.rgba(card(Look.chalk({ seed: 4 })))
    expect(yield* canvas.rgba(card(Look.chalk({ seed: 4 })))).toEqual(chalk)
    expect(yield* canvas.rgba(card(Look.chalk({ seed: 5 })))).not.toEqual(chalk)
  }).pipe(Effect.provide(services)),
)
