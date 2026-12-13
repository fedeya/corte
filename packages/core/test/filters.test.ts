import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Assets, Filters, Pixels, Scene } from "corte-video"
import { fonts, services, skia } from "../../../tests/support.ts"
import { hexAt, viewport } from "../../../tests/fixtures/layers.ts"

// A layer's filters: corte's own and a film's own, run in order on the layer's pixels, each told
// where the layer's box is in them.

const red = "#FF0000"

/** Marks the middle of the layer's box red, 5 units across. */
const Middle = Pixels.filter("Middle", {
  params: Schema.Struct({}),
  draw: ({ width, height, rgba, box, scale }) => {
    const middle = { x: box.left + box.width / 2, y: box.top + box.height / 2 }
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (Math.abs(x + 0.5 - middle.x) <= 2.5 * scale && Math.abs(y + 0.5 - middle.y) <= 2.5 * scale) {
          rgba.set([255, 0, 0, 255], (y * width + x) * 4)
        }
      }
    }
  },
})

/** Writes nothing: the layer stays as it drew. */
const Nothing = Pixels.filter("Nothing", { params: Schema.Struct({}), draw: () => {} })

/** Each pixel takes the one `by` units to its right: with `reach`, past the frame's edge too. */
const shift: Pixels.FilterDraw<{ readonly by: number }> = ({ width, height, rgba, scale }, { by }, layer) => {
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = (y * width + Math.min(width - 1, x + Math.round(by * scale))) * 4
      rgba.set(layer.rgba.subarray(from, from + 4), (y * width + x) * 4)
    }
  }
}
const Shift = Pixels.filter("Shift", {
  params: Schema.Struct({ by: Schema.Finite }),
  reach: ({ by }) => by,
  draw: shift,
})
const ShiftBlind = Pixels.filter("ShiftBlind", { params: Schema.Struct({ by: Schema.Finite }), draw: shift })

const card = (at: { readonly x: number; readonly y: number }, scale: number, filters: ReadonlyArray<Scene.Filter>) =>
  Scene.Frame({
    ...viewport,
    root: Scene.Group({
      children: [
        Scene.Group({
          at,
          width: 40,
          height: 20,
          transform: { scale },
          layer: { filters },
          children: [Scene.Rect({ at: { x: 0, y: 0 }, width: 40, height: 20, fill: "#808080" })],
        }),
      ],
    }),
  })

it.effect("prepares a requested built-in once and leaves the rest undeclared", () =>
  Effect.gen(function* () {
    const loaded = yield* Assets.load({ sources: [Filters.Grain, Filters.Grain] }, { fps: 30, width: 120 })
    expect([...loaded.filters.keys()]).toEqual(["corte/Grain"])
  }).pipe(Effect.provide(services)),
)

it.effect("tells a film's filter where the layer's box is as the layer moves, scales and runs off the frame", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia({ ...fonts, sources: [Middle] })
    // Scaled about its middle, a card's middle stays where its box's is.
    for (const [x, y, scale] of [
      [10, 10, 1],
      [60, 40, 1.5],
      [-20, 30, 1],
      [90, 50, 0.5],
    ] as const) {
      const pixels = yield* canvas.rgba(card({ x, y }, scale, [Middle.with({})]))
      expect(hexAt(pixels, Math.max(0, x + 20), y + 10), `a card at (${x}, ${y}) scaled ${scale}`).toBe(red)
    }
  }).pipe(Effect.provide(services)),
)

it.effect("starts a filter from the layer as it drew, and runs a layer's filters in order", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia({ ...fonts, sources: [Nothing, Middle] })
    const plain = yield* canvas.rgba(card({ x: 30, y: 20 }, 1, []))
    expect(yield* canvas.rgba(card({ x: 30, y: 20 }, 1, [Nothing.with({})]))).toEqual(plain)
    // Posterized to two levels, the middle's red stays red, and gray becomes white.
    const after = yield* canvas.rgba(
      card({ x: 30, y: 20 }, 1, [Middle.with({}), Filters.Posterize.with({ levels: 2 })]),
    )
    expect(hexAt(after, 50, 30)).toBe(red)
    expect(hexAt(after, 32, 22)).toBe("#FFFFFF")
  }).pipe(Effect.provide(services)),
)

it.effect("draws a layer as far past the frame as its filters read", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia({ ...fonts, sources: [Shift, ShiftBlind] })
    // Red just past the frame's right edge, in a layer as big as the frame.
    const past = (filter: Scene.Filter) =>
      canvas.rgba(
        Scene.Frame({
          ...viewport,
          root: Scene.Group({
            width: 120,
            height: 80,
            layer: { filters: [filter] },
            children: [
              Scene.Rect({ at: { x: 0, y: 0 }, width: 120, height: 80, fill: "#000000" }),
              Scene.Rect({ at: { x: 120, y: 0 }, width: 10, height: 80, fill: red }),
            ],
          }),
        }),
      )
    expect(hexAt(yield* past(Shift.with({ by: 5 })), 119, 40)).toBe(red)
    expect(hexAt(yield* past(ShiftBlind.with({ by: 5 })), 119, 40)).toBe("#000000")
  }).pipe(Effect.provide(services)),
)

it.effect("fails a frame whose filter isn't declared, and a declaration that takes a name corte's own have", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia(fonts)
    const missing = yield* Effect.flip(canvas.rgba(card({ x: 30, y: 20 }, 1, [Middle.with({})])))
    expect(missing.message).toBe(
      `Filter "Middle" is missing: pass its definition in the sources list of Assets.load for a raw scene`,
    )

    const Taken = Pixels.filter("corte/Dither", { params: Schema.Struct({}), draw: () => {} })
    const taken = yield* Effect.flip(skia({ ...fonts, sources: [Taken] }))
    expect(taken.message).toContain('Two filters are both named "corte/Dither"')
  }).pipe(Effect.provide(services)),
)

it.effect("keeps a filter's params as given, and fails the frame that draws ones its schema rejects", () =>
  Effect.gen(function* () {
    const Fade = Pixels.filter("Fade", {
      params: Schema.Struct({ amount: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })) }),
      draw: () => {},
    })
    // Written, it's data; drawn, its params decode, and the error names the filter and the layer.
    const over = Fade.with({ amount: 2 })
    expect(yield* Schema.decodeEffect(Scene.Filter)(over)).toEqual({ filter: "Fade", params: { amount: 2 } })
    const { canvas } = yield* skia({ ...fonts, sources: [Fade] })
    const failed = yield* Effect.flip(canvas.rgba(card({ x: 30, y: 20 }, 1, [over])))
    expect(failed.message).toMatch(/^The filter "Fade" on the layer at .+: Its params don't fit/)
  }).pipe(Effect.provide(services)),
)

it.effect("gives a filter and a source params of null as null, not as an empty object", () =>
  Effect.gen(function* () {
    const Bare = Pixels.filter("Bare", { params: Schema.Null, draw: () => {} })
    const Blank = Pixels.source("Blank", { params: Schema.Null, draw: ({ rgba }) => rgba.fill(255) })
    const { canvas } = yield* skia({ ...fonts, sources: [Bare, Blank] })
    const pixels = yield* canvas.rgba(
      Scene.Frame({
        ...viewport,
        root: Scene.Group({
          width: 120,
          height: 80,
          layer: { filters: [Bare.with(null)] },
          children: [Scene.Pixels({ at: { x: 0, y: 0 }, width: 120, height: 80, ...Blank.with(null) })],
        }),
      }),
    )
    expect(hexAt(pixels, 60, 40)).toBe("#FFFFFF")
  }).pipe(Effect.provide(services)),
)

it.effect(
  "matches pixel-for-pixel when a built-in filter runs on the native worker path or mixed with a custom filter",
  () =>
    Effect.gen(function* () {
      const { canvas } = yield* skia({ ...fonts, sources: [Nothing] })
      const sceneFor = (filters: ReadonlyArray<Scene.Filter>) =>
        Scene.Frame({
          ...viewport,
          root: Scene.Group({
            children: [
              Scene.Rect({ at: { x: 0, y: 0 }, width: viewport.width, height: viewport.height, fill: "#202830" }),
              Scene.Group({
                at: { x: 13, y: 9 },
                width: 84,
                height: 54,
                layer: { filters },
                children: [
                  Scene.Rect({ at: { x: 0, y: 0 }, width: 42, height: 54, fill: "#384860" }),
                  Scene.Rect({ at: { x: 42, y: 0 }, width: 42, height: 54, fill: "#D4B890" }),
                  Scene.Ellipse({ at: { x: 24, y: 13 }, width: 36, height: 28, fill: "#C84838", opacity: 0.7 }),
                ],
              }),
            ],
          }),
        })
      const builtIns: ReadonlyArray<readonly [string, Scene.Filter]> = [
        ["Dither bayer4", Filters.Dither.with({ palette: ["#0F380F", "#306230", "#8BAC0F", "#9BBC0F"], bias: 0.1 })],
        ["Dither none", Filters.Dither.with({ palette: ["#111111", "#EEEEEE"], pattern: "none" })],
        ["Grain size=1", Filters.Grain.with({ amount: 0.18, size: 1, seed: 7 })],
        ["Grain size=2", Filters.Grain.with({ amount: 0.18, size: 2, seed: 0.42 })],
        ["Grain size=32", Filters.Grain.with({ amount: 0.18, size: 32, seed: 11 })],
        ["Posterize", Filters.Posterize.with({ levels: 5 })],
        ["GradientMap", Filters.GradientMap.with({ colors: ["#2B1B12", "#8C6A48", "#F4E9D8"] })],
        ["Displace", Filters.Displace.with({ amount: 4, size: 12, detail: 3, seed: 2.5, offset: { x: 3, y: -2 } })],
        [
          "Holes",
          Filters.Holes.with({ amount: 0.35, softness: 0.6, size: 6, detail: 2, seed: 4, offset: { x: 2, y: 5 } }),
        ],
      ]
      const saved = Schema.fromJsonString(Scene.Filter)
      for (const [label, call] of builtIns) {
        const filter = yield* Schema.decodeEffect(saved)(yield* Schema.encodeEffect(saved)(call))
        // `[filter]` runs inside `Render::compute`; appending `Nothing` runs through `applyLayerFilters`.
        const native = yield* canvas.rgba(sceneFor([filter]))
        const mixed = yield* canvas.rgba(sceneFor([filter, Nothing.with({})]))
        expect(native, label).toEqual(mixed)
      }

      const shift = Filters.Displace.with({ amount: 1.25, size: 12, seed: 3 })
      const grain = Filters.Grain.with({ amount: 0.15, seed: 7 })
      const chain = yield* canvas.rgba(sceneFor([shift, grain, shift]))
      const split = yield* canvas.rgba(sceneFor([shift, Nothing.with({}), grain, shift]))
      expect(split).toEqual(chain)
    }).pipe(Effect.provide(services)),
)

// A source isn't a filter: its `with` makes what a pixels node shows.
const Sky = Pixels.source("Sky", { params: Schema.Struct({}), draw: () => {} })
// @ts-expect-error a source's with makes a PixelsSource, which has no `filter`
export const notAFilter: Scene.Filter = Sky.with({})
// @ts-expect-error a filter's with makes a Filter, which has no `source`
export const notASource: Scene.PixelsSource = Middle.with({})
