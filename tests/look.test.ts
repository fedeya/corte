import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Look, Scene, Video, VideoUI } from "corte-video"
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

/** The moment `frame` of a film at `fps`. */
const at = (frame: number, fps: number) => Video.makeNow({ frame, durationInFrames: 600, fps })

it.effect("draws every look as filters a layer runs, each changing the card", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia(fonts)
    const plain = yield* canvas.rgba(card([]))
    for (const [name, filters] of Object.entries({
      chalk: Look.chalk(),
      boil: Look.boil(at(0, 30)),
      sepia: Look.sepia(),
      thermal: Look.thermal(),
    })) {
      // Data a frame holds, as a layer's `filters` decode it.
      expect(yield* Schema.decodeEffect(Schema.Array(Scene.Filter))(filters), name).toEqual(filters)
      expect(yield* canvas.rgba(card(filters)), name).not.toEqual(plain)
    }
  }).pipe(Effect.provide(services)),
)

it.effect("takes looks and filters on a layer as a list of them, with holes, in order", () =>
  Effect.gen(function* () {
    const Worn = Video.view({
      name: "Worn",
      props: Schema.Struct({ worn: Schema.Boolean }),
      view: (h, { worn }) =>
        h.layer
          .style({ filters: [Look.chalk(), worn && Scene.Filter.Holes({ amount: 0.5, size: 4 }), Look.sepia()] })
          .children(h.group()),
    })
    const filtersOf = (worn: boolean) =>
      VideoUI.prerender(Worn, { worn }, viewport).pipe(Effect.map(({ scene }) => scene.root.layer?.filters))
    expect(yield* filtersOf(false)).toEqual([...Look.chalk(), ...Look.sepia()])
    expect(yield* filtersOf(true)).toEqual([
      ...Look.chalk(),
      Scene.Filter.Holes({ amount: 0.5, size: 4 }),
      ...Look.sepia(),
    ])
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

it.effect("gives the same chalk for the same seed, and other specks for another", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia(fonts)
    const chalk = yield* canvas.rgba(card(Look.chalk({ seed: 4 })))
    expect(yield* canvas.rgba(card(Look.chalk({ seed: 4 })))).toEqual(chalk)
    expect(yield* canvas.rgba(card(Look.chalk({ seed: 5 })))).not.toEqual(chalk)
  }).pipe(Effect.provide(services)),
)
