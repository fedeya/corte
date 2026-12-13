import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Assets, Filters, Pixels, Scene } from "corte-video"
import { fonts, services, skia } from "../../../tests/support.ts"

// A layer's filters: corte's own and a film's own, run in order on the layer's pixels, each told
// where the layer's box is in them.

const viewport = { width: 120, height: 80 }
const red = "#FF0000"

const hexAt = (pixels: Uint8Array, x: number, y: number) => {
  const at = (y * viewport.width + x) * 4
  return `#${[...pixels.subarray(at, at + 3)].map((value) => value.toString(16).padStart(2, "0").toUpperCase()).join("")}`
}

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

it.effect("maps a layer's light along colors, and posterizes it to even steps", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia(fonts)
    const ramp = (filter: Scene.Filter) =>
      canvas.rgba(
        Scene.Frame({
          ...viewport,
          root: Scene.Group({
            width: 120,
            height: 80,
            layer: { filters: [filter] },
            children: [
              Scene.Rect({
                at: { x: 0, y: 0 },
                width: 120,
                height: 80,
                fill: Scene.Paint.Linear({
                  from: { x: 0, y: 0 },
                  to: { x: 120, y: 0 },
                  stops: [
                    { offset: 0, color: "#000000" },
                    { offset: 1, color: "#FFFFFF" },
                  ],
                }),
              }),
            ],
          }),
        }),
      )
    const mapped = yield* ramp(Filters.GradientMap.with({ colors: ["#FF0000", "#0000FF"] }))
    // Dark pixels take the first color, light ones the last, and none takes any green.
    expect(hexAt(mapped, 0, 40)).toMatch(/^#F[A-F]00[0-9]/)
    expect(hexAt(mapped, 119, 40)).toMatch(/^#0[0-9]00F[A-F]/)
    for (let x = 0; x < 120; x += 7) expect(hexAt(mapped, x, 40).slice(3, 5)).toBe("00")

    const banded = yield* ramp(Filters.Posterize.with({ levels: 3 }))
    const steps = new Set(Array.from({ length: 120 }, (_, x) => hexAt(banded, x, 40)))
    expect(steps).toEqual(new Set(["#000000", "#808080", "#FFFFFF"]))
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

// A layer that moves by a fraction of a pixel lands on the frame's pixels as it drew, so a pattern
// of single pixels stays sharp on every frame instead of blurring to gray on some (#207).
const dithered = (x: number, filters: ReadonlyArray<Scene.Filter>) =>
  Scene.Frame({
    ...viewport,
    root: Scene.Group({
      children: [
        Scene.Rect({ at: { x: 0, y: 0 }, width: 120, height: 80, fill: "#FFFFFF" }),
        Scene.Group({
          at: { x, y: 0.25 * x },
          width: 120,
          height: 80,
          layer: { filters },
          children: [Scene.Rect({ at: { x: 10, y: 10 }, width: 80, height: 50, fill: "#808080" })],
        }),
      ],
    }),
  })

/** The share of the pixels in the middle of the frame that are neither black nor white. */
const grayShare = (pixels: Uint8Array) => {
  let gray = 0
  let all = 0
  for (let y = 30; y < 50; y++) {
    for (let x = 40; x < 80; x++) {
      const at = (y * viewport.width + x) * 4
      const r = pixels[at] ?? 0
      all++
      if (r !== 0 && r !== 255) gray++
    }
  }
  return gray / all
}

const ditherBW = Filters.Dither.with({ palette: ["#000000", "#FFFFFF"], pattern: "bayer4" })

it.effect("keeps a dithered layer sharp at every fraction of a pixel it moves by", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia(fonts)
    for (const x of [0, 0.25, 0.5, 0.75, 2.5, 27.5, -3.3]) {
      expect(grayShare(yield* canvas.rgba(dithered(x, [ditherBW]))), `at ${x}`).toBe(0)
    }
  }).pipe(Effect.provide(services)),
)

/** A gray card on white, in a layer `x` pixels from the frame's left, put through `filters`. */
const grayCard = (x: number, filters: ReadonlyArray<Scene.Filter>) =>
  Scene.Frame({
    ...viewport,
    root: Scene.Group({
      children: [
        Scene.Rect({ at: { x: 0, y: 0 }, width: 120, height: 80, fill: "#FFFFFF" }),
        Scene.Group({
          at: { x, y: 0 },
          width: 120,
          height: 80,
          layer: { filters },
          children: [Scene.Rect({ at: { x: 20, y: 20 }, width: 40, height: 40, fill: "#808080" })],
        }),
      ],
    }),
  })

const everyPixel = (check: (x: number, y: number) => void) => {
  for (let y = 0; y < viewport.height; y++) for (let x = 0; x < viewport.width; x++) check(x, y)
}

it.effect("moves a layer's pixels by a noise, no farther than its amount, the same for the same seed", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia(fonts)
    const plain = yield* canvas.rgba(grayCard(0, []))
    expect(yield* canvas.rgba(grayCard(0, [Filters.Displace.with({ amount: 0, size: 4 })]))).toEqual(plain)

    const moved = yield* canvas.rgba(grayCard(0, [Filters.Displace.with({ amount: 3, size: 4, seed: 1 })]))
    expect(moved).not.toEqual(plain)
    expect(yield* canvas.rgba(grayCard(0, [Filters.Displace.with({ amount: 3, size: 4, seed: 1 })]))).toEqual(moved)
    expect(yield* canvas.rgba(grayCard(0, [Filters.Displace.with({ amount: 3, size: 4, seed: 2 })]))).not.toEqual(moved)
    // Well inside the card it stays gray; past 3 pixels, and one more for smoothing, nothing of it.
    everyPixel((x, y) => {
      if (x >= 24 && x < 56 && y >= 24 && y < 56) expect(hexAt(moved, x, y), `(${x}, ${y})`).toBe("#808080")
      if (x < 16 || x >= 64 || y < 16 || y >= 64) expect(hexAt(moved, x, y), `(${x}, ${y})`).toBe("#FFFFFF")
    })
  }).pipe(Effect.provide(services)),
)

it.effect("lays the noise on the layer, so it moves with the layer", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia(fonts)
    for (const filter of [
      Filters.Displace.with({ amount: 3, size: 4, seed: 5 }),
      Filters.Holes.with({ amount: 0.5, size: 3, seed: 5 }),
    ]) {
      const here = yield* canvas.rgba(grayCard(0, [filter]))
      const there = yield* canvas.rgba(grayCard(20, [filter]))
      everyPixel((x, y) => {
        if (x < 100) expect(hexAt(there, x + 20, y), `${filter.filter} at (${x}, ${y})`).toBe(hexAt(here, x, y))
      })
    }
  }).pipe(Effect.provide(services)),
)

it.effect("clears a share of the layer in holes, hard or soft at their edges, its colors kept", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia(fonts)
    const plain = yield* canvas.rgba(grayCard(0, []))
    expect(yield* canvas.rgba(grayCard(0, [Filters.Holes.with({ amount: 0, size: 3 })]))).toEqual(plain)
    const gone = yield* canvas.rgba(grayCard(0, [Filters.Holes.with({ amount: 1, size: 3 })]))
    everyPixel((x, y) => expect(hexAt(gone, x, y)).toBe("#FFFFFF"))

    // How much of the card is cleared: a pixel's gray goes from the card's, 128, to the white under it.
    const clearedOf = (rgba: Uint8Array) => {
      let cleared = 0
      for (let y = 20; y < 60; y++) {
        for (let x = 20; x < 60; x++) cleared += ((rgba[(y * 120 + x) * 4] ?? 0) - 128) / 127
      }
      return cleared / 1600
    }
    for (const amount of [0.15, 0.4, 0.8]) {
      const hard = yield* canvas.rgba(grayCard(0, [Filters.Holes.with({ amount, softness: 0, size: 2, seed: 3 })]))
      // A hard edge: each pixel of the card is the card's gray or cleared to the white under it.
      for (let y = 20; y < 60; y++) {
        for (let x = 20; x < 60; x++) expect(["#808080", "#FFFFFF"]).toContain(hexAt(hard, x, y))
      }
      // At any softness, the share cleared is the amount.
      for (const softness of [0, 0.5, 1]) {
        const holed = yield* canvas.rgba(grayCard(0, [Filters.Holes.with({ amount, softness, size: 2, seed: 3 })]))
        expect(clearedOf(holed), `${amount} at softness ${softness}`).toBeCloseTo(amount, 1)
      }
    }

    const soft = yield* canvas.rgba(grayCard(0, [Filters.Holes.with({ amount: 0.4, softness: 1, size: 2, seed: 3 })]))
    const between = new Set<string>()
    for (let y = 20; y < 60; y++) for (let x = 20; x < 60; x++) between.add(hexAt(soft, x, y))
    expect(between.size).toBeGreaterThan(10)
  }).pipe(Effect.provide(services)),
)

it.effect("takes any number for a seed, and moves the noise by its offset", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia(fonts)
    // A seed between whole numbers, as half the frame in slow motion is, is a noise of its own.
    const half = yield* canvas.rgba(grayCard(0, [Filters.Displace.with({ amount: 3, size: 4, seed: 0.5 })]))
    expect(half).not.toEqual(yield* canvas.rgba(grayCard(0, [Filters.Displace.with({ amount: 3, size: 4, seed: 0 })])))

    const still = yield* canvas.rgba(grayCard(0, [Filters.Holes.with({ amount: 0.5, size: 3, seed: 1 })]))
    const moved = yield* canvas.rgba(
      grayCard(0, [Filters.Holes.with({ amount: 0.5, size: 3, seed: 1, offset: { x: 6, y: 4 } })]),
    )
    for (let y = 20; y < 56; y++) {
      for (let x = 20; x < 54; x++) expect(hexAt(moved, x + 6, y + 4), `(${x}, ${y})`).toBe(hexAt(still, x, y))
    }
  }).pipe(Effect.provide(services)),
)

it.effect("moves pixels as far at any detail, the farthest nearly the amount", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia(fonts)
    const reaches: Array<number> = []
    for (const detail of [1, 2, 6]) {
      const moved = yield* canvas.rgba(grayCard(0, [Filters.Displace.with({ amount: 10, size: 4, detail, seed: 2 })]))
      // How far left of its edge, at 20, the card reaches.
      let farthest = 0
      everyPixel((x, y) => {
        if (x < 20 && hexAt(moved, x, y) !== "#FFFFFF") farthest = Math.max(farthest, 20 - x)
      })
      expect(farthest, `detail ${detail}`).toBeGreaterThanOrEqual(6)
      expect(farthest, `detail ${detail}`).toBeLessThanOrEqual(11)
      reaches.push(farthest)
    }
    // More detail doesn't move the pixels less.
    expect(Math.max(...reaches) - Math.min(...reaches)).toBeLessThanOrEqual(2)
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
    }).pipe(Effect.provide(services)),
)

// A source isn't a filter: its `with` makes what a pixels node shows.
const Sky = Pixels.source("Sky", { params: Schema.Struct({}), draw: () => {} })
// @ts-expect-error a source's with makes a PixelsSource, which has no `filter`
export const notAFilter: Scene.Filter = Sky.with({})
// @ts-expect-error a filter's with makes a Filter, which has no `source`
export const notASource: Scene.PixelsSource = Middle.with({})
