import { expect, it } from "@effect/vitest"
import { Duration, Effect, Schema } from "effect"
import { Filters, Scene, Video, VideoUI } from "corte-video"
import { Look } from "corte-video/kit"
import { fonts, services, skia } from "../../../tests/support.ts"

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

const data = Schema.decodeSync(Schema.Array(Scene.Filter))

/** The moment `frame` of a film at `fps`. */
const at = (frame: number, fps: number) => Video.makeNow({ age: frame / fps, length: Duration.seconds(600 / fps), fps })

it.effect("draws every look as filters a layer runs, each changing the card", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia(fonts)
    const plain = yield* canvas.rgba(card([]))
    for (const [name, filters] of Object.entries({
      grain: Look.grain(at(0, 30)),
      chalk: Look.chalk(),
      boil: Look.boil(at(0, 30)),
      sepia: Look.sepia(),
      thermal: Look.thermal(),
    })) {
      // Data a frame holds, as a layer's `filters` decode it.
      expect(data(filters), name).toEqual(filters.map(({ filter, params }) => ({ filter, params })))
      expect(yield* canvas.rgba(card(filters)), name).not.toEqual(plain)
    }
  }).pipe(Effect.provide(services)),
)

it.effect("takes looks and filters on a layer as a list of them, with holes, in order", () =>
  Effect.gen(function* () {
    const Worn = Video.view({
      name: "Worn",
      props: Schema.Struct({ worn: Schema.Boolean }),
      view: (h) => {
        const { worn } = h.props
        return h.layer
          .style({ filters: [Look.chalk(), worn && Filters.Holes.with({ amount: 0.5, size: 4 }), Look.sepia()] })
          .children(h.group())
      },
    })
    const filtersOf = (worn: boolean) =>
      VideoUI.prerender(Worn, { worn }, viewport).pipe(Effect.map(({ scene }) => scene.root.layer?.filters))
    expect(yield* filtersOf(false)).toEqual(data([...Look.chalk(), ...Look.sepia()]))
    expect(yield* filtersOf(true)).toEqual(
      data([...Look.chalk(), Filters.Holes.with({ amount: 0.5, size: 4 }), ...Look.sepia()]),
    )
  }).pipe(Effect.provide(services)),
)

it("boils a line again at a rate of the film's seconds, the same at any frame rate", () => {
  // 12 drawings a second: at 30 fps, frames 0 to 2 are the first drawing, frame 3 the second.
  expect(Look.boil(at(2, 30))).toEqual(Look.boil(at(0, 30)))
  expect(Look.boil(at(3, 30))).not.toEqual(Look.boil(at(2, 30)))
  // At 60 fps a drawing holds twice as many frames, the same in seconds.
  expect(Look.boil(at(6, 60))).toEqual(Look.boil(at(3, 30)))
  expect(Look.boil(at(3, 30), { perSecond: 6 })).toEqual(Look.boil(at(0, 30), { perSecond: 6 }))
  // A new drawing on the frame it falls on, not one late: 15 a second at 30 fps, every other frame.
  for (let frame = 0; frame < 300; frame += 2) {
    expect(Look.boil(at(frame + 1, 30), { perSecond: 15 }), `frame ${frame + 1}`).toEqual(
      Look.boil(at(frame, 30), { perSecond: 15 }),
    )
    expect(Look.boil(at(frame + 2, 30), { perSecond: 15 }), `frame ${frame + 2}`).not.toEqual(
      Look.boil(at(frame + 1, 30), { perSecond: 15 }),
    )
  }
  // Two layers that boil apart.
  expect(Look.boil(at(0, 30), { seed: 1 })).not.toEqual(Look.boil(at(0, 30), { seed: 2 }))
})

it("changes film grain at a rate of the film's seconds, omits the filter at amount 0, and defaults to size 2", () => {
  expect(Look.grain(at(0, 30))).toEqual([
    expect.objectContaining({ filter: "corte/Grain", params: expect.objectContaining({ amount: 0.06, size: 2 }) }),
  ])
  expect(Look.grain(at(2, 30))).toEqual(Look.grain(at(0, 30)))
  expect(Look.grain(at(3, 30))).not.toEqual(Look.grain(at(2, 30)))
  expect(Look.grain(at(6, 60))).toEqual(Look.grain(at(3, 30)))
  // perSecond: 0 holds the same grain on every frame.
  expect(Look.grain(at(90, 30), { perSecond: 0 })).toEqual(Look.grain(at(0, 30), { perSecond: 0 }))
  // amount <= 0 emits no filter so fading grain out keeps incremental frame reuse intact.
  expect(Look.grain(at(0, 30), { amount: 0 })).toEqual([])
  expect(Look.grain(at(3, 30), { amount: 0 })).toEqual([])
  // Two layers grained apart.
  expect(Look.grain(at(0, 30), { seed: 1 })).not.toEqual(Look.grain(at(0, 30), { seed: 2 }))
})

it.effect("fails with Pixels.SourceError when Look.grain receives non-finite seed or perSecond", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia(fonts)
    for (const filters of [
      Look.grain(at(0, 30), { seed: Number.NaN }),
      Look.grain(at(0, 30), { perSecond: Number.POSITIVE_INFINITY }),
      Look.grain(at(0, 30), { amount: 0, seed: Number.NaN }),
    ]) {
      const error = yield* Effect.flip(canvas.rgba(card(filters)))
      expect(error._tag).toBe("SourceError")
    }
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
