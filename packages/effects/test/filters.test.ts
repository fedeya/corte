import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Filters, Scene, Video, VideoUI } from "corte-video"
import { fonts, services, skia } from "../../../tests/support.ts"
import { black, difference, hexAt, layer, viewport } from "../../../tests/fixtures/layers.ts"

// Filters work on a layer's pixels once they're drawn.

const ink = "#2A1A17"
const paper = "#E9DEC8"
const gameBoy = ["#0F380F", "#306230", "#8BAC0F", "#9BBC0F"] as const
const gradient = (width = 120) =>
  Scene.Rect({
    at: { x: 0, y: 0 },
    width,
    height: 80,
    fill: {
      _tag: "Linear",
      from: { x: 0, y: 0 },
      to: { x: width, y: 0 },
      stops: [
        { offset: 0, color: "#000000" },
        { offset: 1, color: "#FFFFFF" },
      ],
    },
  })
const hex = (pixels: Uint8Array, index: number) =>
  `#${[0, 1, 2]
    .map((channel) => (pixels[index + channel] ?? 0).toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase()}`
const colorsOf = (pixels: Uint8Array) => {
  const found = new Set<string>()
  for (let index = 0; index < pixels.length; index += 4) found.add(hex(pixels, index))
  return found
}
/** The share of a column's pixels drawn in `color`. */
const shareAt = (pixels: Uint8Array, column: number, color: string) => {
  let count = 0
  for (let row = 0; row < viewport.height; row++) {
    if (hex(pixels, (row * viewport.width + column) * 4) === color) count++
  }
  return count / viewport.height
}

it.effect(
  "dithers a layer to its palette: patterns for the shades between, the nearest color without one, and a bias that fades",
  () =>
    Effect.gen(function* () {
      const { canvas } = yield* skia()
      const dithered = (filter: Scene.Filter) =>
        canvas.rgba(
          Scene.Frame({
            width: viewport.width,
            height: viewport.height,
            root: Scene.Group({ children: [layer({ filters: [filter] }, [gradient()])] }),
          }),
        )

      const pattern = yield* dithered(Filters.Dither.with({ palette: [ink, paper] }))
      expect(colorsOf(pattern)).toEqual(new Set([ink, paper]))
      // Lighter to the right: a column holds more paper the lighter its gray.
      const shares = [10, 40, 60, 80, 110].map((column) => shareAt(pattern, column, paper))
      expect(shares).toEqual([...shares].sort((a, b) => a - b))
      expect(shares[0]).toBeLessThan(0.25)
      expect(shares[4]).toBeGreaterThan(0.75)

      // Without a pattern each pixel takes the nearest color: dark on the left half, light on the right.
      const nearest = yield* dithered(Filters.Dither.with({ palette: [ink, paper], pattern: "none" }))
      expect(shareAt(nearest, 30, ink)).toBe(1)
      expect(shareAt(nearest, 90, paper)).toBe(1)

      // A bias pushes everything to one end of the palette.
      expect(colorsOf(yield* dithered(Filters.Dither.with({ palette: [ink, paper], bias: -1 })))).toEqual(
        new Set([ink]),
      )
      expect(colorsOf(yield* dithered(Filters.Dither.with({ palette: [ink, paper], bias: 1 })))).toEqual(
        new Set([paper]),
      )

      // Four colors, each where its shade is.
      const handheld = yield* dithered(Filters.Dither.with({ palette: [...gameBoy], pattern: "bayer8" }))
      expect(colorsOf(handheld)).toEqual(new Set(gameBoy))
      // Outside the palette's range, the end colors are solid.
      expect(shareAt(handheld, 0, gameBoy[0])).toBe(1)
      expect(shareAt(handheld, 119, gameBoy[3])).toBe(1)
    }).pipe(Effect.provide(services)),
)

it.effect("keeps each palette color solid, even on a low-resolution pixelated layer", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia()
    for (const palette of [["#0E0E10", "#FFFFFF"], gameBoy]) {
      const stripes = palette.map((fill, i) => Scene.Rect({ at: { x: i * 32, y: 0 }, width: 32, height: 32, fill }))
      const picture = (filters: ReadonlyArray<Scene.Filter>) =>
        canvas.rgba(
          Scene.Frame({
            width: palette.length * 32,
            height: 32,
            root: Scene.Group({ children: [layer({ resolution: 1 / 4, sampling: "pixelated", filters }, stripes)] }),
          }),
        )
      const original = yield* picture([])
      expect(colorsOf(original)).toEqual(new Set(palette))
      for (const pattern of ["none", "bayer2", "bayer4", "bayer8"] as const) {
        const filtered = yield* picture([Filters.Dither.with({ palette, pattern })])
        expect(difference(original, filtered), pattern).toBe(0)
      }
    }
  }).pipe(Effect.provide(services)),
)

it.effect("dithers half-transparent pixels to opaque or clear, and keeps the pattern on the layer as it moves", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia()
    const filters: ReadonlyArray<Scene.Filter> = [Filters.Dither.with({ palette: [ink, paper] })]
    const veiled = yield* canvas.rgba(
      Scene.Frame({
        width: viewport.width,
        height: viewport.height,
        root: Scene.Group({
          children: [
            layer({ filters }, [Scene.Rect({ at: { x: 0, y: 0 }, width: 120, height: 80, fill: paper, opacity: 0.5 })]),
          ],
        }),
      }),
    )
    const alphas = new Set<number>()
    let opaque = 0
    for (let index = 3; index < veiled.length; index += 4) {
      alphas.add(veiled[index] ?? 0)
      if (veiled[index] === 255) opaque++
    }
    expect(alphas).toEqual(new Set([0, 255]))
    expect(opaque / (veiled.length / 4)).toBe(0.5)

    // Moved 3 pixels, the layer takes its pattern along: the picture is the same, 3 pixels over.
    const at = (x: number) =>
      Scene.Frame({
        width: viewport.width,
        height: viewport.height,
        root: Scene.Group({
          children: [black, Scene.Group({ at: { x, y: 0 }, children: [layer({ filters }, [gradient(60)])] })],
        }),
      })
    const still = yield* canvas.rgba(at(0))
    const moved = yield* canvas.rgba(at(3))
    let same = true
    for (let y = 0; y < viewport.height; y++) {
      for (let x = 0; x < 57; x++) {
        if (hex(still, (y * viewport.width + x) * 4) !== hex(moved, (y * viewport.width + x + 3) * 4)) same = false
      }
    }
    expect(same).toBe(true)
  }).pipe(Effect.provide(services)),
)

it.effect("adds grain that is the same for the same seed", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia()
    const grainy = (grain: Scene.Filter) =>
      canvas.rgba(
        Scene.Frame({
          width: viewport.width,
          height: viewport.height,
          root: Scene.Group({
            children: [
              layer({ filters: [grain] }, [
                Scene.Rect({ at: { x: 0, y: 0 }, width: 120, height: 80, fill: "#808080" }),
              ]),
            ],
          }),
        }),
      )
    const once = yield* grainy(Filters.Grain.with({ amount: 0.2, seed: 7 }))
    expect(difference(once, yield* grainy(Filters.Grain.with({ amount: 0.2, seed: 7 })))).toBe(0)
    expect(difference(once, yield* grainy(Filters.Grain.with({ amount: 0.2, seed: 8 })))).toBeGreaterThan(20)
    // Fractional seeds (as `Animation.random` produces) are distinct too, not truncated to an integer.
    expect(
      difference(
        yield* grainy(Filters.Grain.with({ amount: 0.2, seed: 0.12 })),
        yield* grainy(Filters.Grain.with({ amount: 0.2, seed: 0.87 })),
      ),
    ).toBeGreaterThan(20)
    expect(colorsOf(yield* grainy(Filters.Grain.with({ amount: 0 })))).toEqual(new Set(["#808080"]))
  }).pipe(Effect.provide(services)),
)

it.effect(
  "draws coarser grain smoothly as size grows, clamps size under 1, and keeps grain anchored to the layer",
  () =>
    Effect.gen(function* () {
      const { canvas } = yield* skia()
      const grainy = (grain: Scene.Filter, at = { x: 0, y: 0 }) =>
        canvas.rgba(
          Scene.Frame({
            width: viewport.width,
            height: viewport.height,
            root: Scene.Group({
              children: [
                Scene.Group({
                  at,
                  layer: { filters: [grain] },
                  children: [Scene.Rect({ at: { x: 0, y: 0 }, width: 120, height: 80, fill: "#808080" })],
                }),
              ],
            }),
          }),
        )
      // Mean absolute difference between horizontally adjacent pixels: coarser grain varies more slowly.
      const roughness = (pixels: Uint8Array) => {
        let sum = 0
        let count = 0
        for (let y = 0; y < viewport.height; y++) {
          for (let x = 0; x < viewport.width - 1; x++) {
            const at = (y * viewport.width + x) * 4
            sum += Math.abs((pixels[at] ?? 0) - (pixels[at + 4] ?? 0))
            count++
          }
        }
        return sum / count
      }
      const fine = yield* grainy(Filters.Grain.with({ amount: 0.2, size: 1, seed: 3 }))
      const medium = yield* grainy(Filters.Grain.with({ amount: 0.2, size: 2, seed: 3 }))
      const defaultGrain = yield* grainy(Filters.Grain.with({ amount: 0.2, seed: 3 }))
      const coarse = yield* grainy(Filters.Grain.with({ amount: 0.2, size: 4, seed: 3 }))
      const huge = yield* grainy(Filters.Grain.with({ amount: 0.2, size: 32, seed: 3 }))
      expect(difference(defaultGrain, medium)).toBe(0)
      expect(roughness(medium)).toBeLessThan(roughness(fine) * 0.75)
      expect(roughness(coarse)).toBeLessThan(roughness(medium) * 0.75)
      expect(roughness(huge)).toBeLessThan(roughness(coarse))
      // `size: 32` interpolates smoothly rather than repeating 2×2 nearest-neighbor blocks.
      let pairsDiffer = 0
      for (let y = 0; y < viewport.height; y += 2) {
        for (let x = 0; x < viewport.width; x += 2) {
          if (huge[(y * viewport.width + x) * 4] !== huge[(y * viewport.width + x + 1) * 4]) pairsDiffer++
        }
      }
      expect(pairsDiffer).toBeGreaterThan(100)
      // Sizes under 1 clamp to 1.
      expect(difference(fine, yield* grainy(Filters.Grain.with({ amount: 0.2, size: 0.2, seed: 3 })))).toBe(0)
      // Moving the layer by whole pixels carries its grain with it.
      const shifted = yield* grainy(Filters.Grain.with({ amount: 0.2, size: 2, seed: 3 }), { x: 11, y: 7 })
      let matched = true
      for (let y = 0; y < viewport.height - 7; y++) {
        for (let x = 0; x < viewport.width - 11; x++) {
          const a = (y * viewport.width + x) * 4
          const b = ((y + 7) * viewport.width + (x + 11)) * 4
          if (medium[a] !== shifted[b]) {
            matched = false
            break
          }
        }
      }
      expect(matched).toBe(true)
    }).pipe(Effect.provide(services)),
)

it.effect(
  "keeps a layer's filters as data, clamps their params as they draw, and names the filter and the layer that fails",
  () =>
    Effect.gen(function* () {
      const Dithered = Video.view({
        name: "Dithered",
        props: Schema.Struct({}),
        view: (h) =>
          h.layer
            .style({ resolution: 1 / 3, filters: [Filters.Dither.with({ palette: [ink, paper], bias: -2 })] })
            .children(h.group()),
      })
      const { scene } = yield* VideoUI.prerender(Dithered, {}, { width: 32, height: 32 })
      expect(scene.root.layer?.filters).toEqual([
        { filter: "corte/Dither", params: { palette: [ink, paper], bias: -2 } },
      ])

      const { canvas } = yield* skia()
      const dithered = (filter: Scene.Filter) =>
        canvas.rgba(
          Scene.Frame({
            width: viewport.width,
            height: viewport.height,
            root: Scene.Group({ children: [layer({ filters: [filter] }, [gradient()])] }),
          }),
        )
      // The bias, like other animated values, is clamped to its range.
      expect(
        difference(
          yield* dithered(Filters.Dither.with({ palette: [ink, paper], bias: -2 })),
          yield* dithered(Filters.Dither.with({ palette: [ink, paper], bias: -1 })),
        ),
      ).toBe(0)

      const lonely = yield* Effect.flip(dithered(Filters.Dither.with({ palette: [ink] })))
      expect(lonely.message).toMatch(/^The filter "corte\/Dither" on the layer at .+: Its params don't fit/)
      expect(lonely.message).toContain("palette")
    }).pipe(Effect.provide(services)),
)

it.effect("maps a layer's light along colors, mixed as a gradient mixes them, and posterizes it to even steps", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia(fonts)
    // A ramp whose encoded values rise evenly from black to white, so a pixel's light is how far across it is.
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
                  interpolation: "srgb",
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
    const channels = (hex: string) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16))
    const close = (hex: string, expected: string) =>
      channels(hex).forEach((value, index) => expect(Math.abs(value - channels(expected)[index]!), hex).toBeLessThan(3))

    const mapped = yield* ramp(Filters.GradientMap.with({ colors: ["#FF0000", "#0000FF"] }))
    // Dark pixels take the first color and light ones the last. Halfway the map passes the color a
    // gradient and a keyframed color pass halfway from red to blue, in OKLab.
    // A pixel's light is its gray's share of white.
    const light = (x: number) => Math.round((255 * (x + 0.5)) / 120) / 255
    for (const x of [0, 30, 60, 90, 119]) {
      close(hexAt(mapped, x, 40), Scene.colorInterpolator("oklab")("#FF0000", "#0000FF", light(x)))
    }
    close(hexAt(mapped, 60, 40), "#8C53A2")
    // Mixed in sRGB, as most design tools do, it takes no green on the way.
    const encoded = yield* ramp(Filters.GradientMap.with({ colors: ["#FF0000", "#0000FF"], interpolation: "srgb" }))
    for (let x = 0; x < 120; x += 7) expect(hexAt(encoded, x, 40).slice(3, 5)).toBe("00")
    close(hexAt(encoded, 60, 40), "#800080")

    // Every pixel, in every interpolation, takes the color its light falls on between the map's
    // colors, the darkest included, where a mix like "srgb-linear" bends most.
    const maps = [
      ["#000000", "#FFFFFF"],
      ["#FF0000", "#0000FF"],
      ["#05030F", "#B7307A", "#FCE97A"],
    ]
    const along = (colors: ReadonlyArray<string>, interpolation: Scene.ColorInterpolation, share: number) => {
      const steps = colors.length - 1
      const step = Math.min(Math.floor(share * steps), steps - 1)
      return Scene.colorInterpolator(interpolation)(colors[step]!, colors[step + 1]!, share * steps - step)
    }
    for (const interpolation of Scene.ColorInterpolation.literals) {
      for (const colors of maps) {
        const drawn = yield* ramp(Filters.GradientMap.with({ colors, interpolation }))
        for (let x = 0; x < 120; x++) close(hexAt(drawn, x, 40), along(colors, interpolation, light(x)))
      }
    }

    const banded = yield* ramp(Filters.Posterize.with({ levels: 3 }))
    const steps = new Set(Array.from({ length: 120 }, (_, x) => hexAt(banded, x, 40)))
    expect(steps).toEqual(new Set(["#000000", "#808080", "#FFFFFF"]))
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
