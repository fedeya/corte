import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path, Schema } from "effect"
import { Assets, Scene, Video, VideoUI } from "corte-video"
import * as Layers from "../src/render/layers.ts"
import * as Layout from "../src/render/layout.ts"
import * as Svg from "../src/render/svg.ts"
import { fonts, services, skia, withCache } from "../../../tests/support.ts"

const viewport = { width: 120, height: 80 }
const white = "#FFFFFF"
const black = Scene.Rect({ at: { x: 0, y: 0 }, width: 120, height: 80, fill: "#000000" })
const disc = Scene.Ellipse({ at: { x: 60, y: 40 }, anchor: "center", width: 60, height: 60, fill: white })
const frame = (...nodes: ReadonlyArray<Scene.Node>) =>
  Scene.Frame({ width: viewport.width, height: viewport.height, root: Scene.Group({ children: [black, ...nodes] }) })
const layer = (
  layer: Scene.Layer,
  children: ReadonlyArray<Scene.Node>,
  more: Partial<Scene.Group> = {},
): Scene.Node => ({ _tag: "Group", ...more, layer, children })
const pixelated = (resolution: number, ...children: ReadonlyArray<Scene.Node>) =>
  layer({ resolution, sampling: "pixelated" }, children)

/** Whether every `size` × `size` square of the picture, counted from its corner, is one color. */
const blocky = (pixels: Uint8Array, size: number, { width, height }: Scene.Viewport = viewport) => {
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const corner = ((y - (y % size)) * width + (x - (x % size))) * 4
      for (let channel = 0; channel < 3; channel++) {
        if (pixels[(y * width + x) * 4 + channel] !== pixels[corner + channel]) return false
      }
    }
  }
  return true
}

/** How far apart two pictures are: the largest difference in any channel of any pixel. */
const difference = (a: Uint8Array, b: Uint8Array) => {
  let largest = 0
  for (let index = 0; index < a.length; index++) {
    largest = Math.max(largest, Math.abs((a[index] ?? 0) - (b[index] ?? 0)))
  }
  return largest
}

/** The sizes, in pixels, of the layers a frame draws, innermost first. */
const layerSizes = (loaded: Assets.Loaded) =>
  Effect.fnUntraced(function* (scene: Scene.Frame) {
    const sizes: Array<[number, number]> = []
    yield* Layers.resolveLayers({
      scene: yield* Layout.laidOut(scene, loaded.fonts, new Map()),
      fonts: loaded.fonts,
      sources: loaded.sources,
      filters: loaded.filters,
      draw: (frame) => Effect.succeed(new Uint8Array(frame.width * frame.height * 4)),
      register: ({ width, height }) =>
        Effect.sync(() => {
          sizes.push([width, height])
          return `layer:${sizes.length}`
        }),
    })
    return sizes
  })

const lit = (pixels: Uint8Array) => pixels.some((value, index) => index % 4 === 0 && value > 128)

it.effect(
  "draws a layer with fewer pixels, scaled back up as squares or smoothly, and leaves the rest of the frame sharp",
  () =>
    Effect.gen(function* () {
      const { look, loaded } = yield* skia()
      const squares = yield* look(frame(pixelated(1 / 4, disc)))
      expect(lit(squares.pixels)).toBe(true)
      expect(blocky(squares.pixels, 4)).toBe(true)
      // A layer a quarter as fine has a quarter of the frame's pixels across.
      expect(yield* layerSizes(loaded)(frame(pixelated(1 / 4, disc)))).toEqual([[30, 20]])

      const smooth = yield* look(frame(layer({ resolution: 1 / 4 }, [disc])))
      expect(blocky(smooth.pixels, 4)).toBe(false)
      // Blended, the disc's edge goes through the grays in between.
      expect(difference(smooth.pixels, squares.pixels)).toBeGreaterThan(40)

      // A line a pixel wide, beside the layer, stays a pixel wide.
      const beside = yield* look(
        frame(pixelated(1 / 4, disc), Scene.Rect({ at: { x: 2, y: 0 }, width: 1, height: 80, fill: white })),
      )
      expect(beside.at(2, 40)).toEqual([255, 255, 255])
      expect(beside.at(1, 40)).toEqual([0, 0, 0])
      expect(beside.at(3, 40)).toEqual([0, 0, 0])
    }).pipe(Effect.provide(services)),
)

it.effect("draws a layer's own box and its children's zIndex into its pixels", () =>
  Effect.gen(function* () {
    const { look } = yield* skia()
    const red = "#FF0000"
    const card = (children: ReadonlyArray<Scene.Node>) =>
      layer({ resolution: 1 / 4, sampling: "pixelated" }, children, { width: 120, height: 80, fill: red })
    // Its box is painted behind what it holds, in its pixels.
    const boxed = yield* look(frame(card([])))
    expect(boxed.at(60, 40)).toEqual([255, 0, 0])
    // The first child, raised by its zIndex, is drawn over the second.
    const raised = yield* look(
      frame(
        card([
          Scene.Rect({ width: 120, height: 80, fill: white, zIndex: 1 }),
          Scene.Rect({ width: 120, height: 80, fill: "#0000FF" }),
        ]),
      ),
    )
    expect(raised.at(60, 40)).toEqual([255, 255, 255])
  }).pipe(Effect.provide(services)),
)

it.effect("draws a full-resolution layer as the group would be drawn, transparency included", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia()
    const content: ReadonlyArray<Scene.Node> = [
      Scene.Ellipse({ at: { x: 40, y: 40 }, anchor: "center", width: 48, height: 36, fill: "#FF4B3A", opacity: 0.5 }),
      Scene.Text({ at: { x: 70, y: 50 }, anchor: { y: "baseline" }, fontSize: 28, fill: "#DCFF47", text: "Hi" }),
    ]
    // No background: what isn't drawn stays transparent, and the soft edges keep their alpha.
    const plain = yield* canvas.rgba(
      Scene.Frame({
        width: viewport.width,
        height: viewport.height,
        root: Scene.Group({ children: [Scene.Group({ children: [...content] })] }),
      }),
    )
    const layered = yield* canvas.rgba(
      Scene.Frame({
        width: viewport.width,
        height: viewport.height,
        root: Scene.Group({ children: [layer({}, content)] }),
      }),
    )
    expect(difference(plain, layered)).toBeLessThanOrEqual(2)
  }).pipe(Effect.provide(services)),
)

it.effect(
  "moves and scales a layer's pixels with the transforms on it, and moves what's drawn on them with the ones inside",
  () =>
    Effect.gen(function* () {
      const { look, loaded } = yield* skia()
      // Twice as big, the layer's squares are 8 pixels across.
      const doubled = yield* look(
        frame({
          _tag: "Group",
          transform: { origin: { x: 0, y: 0 }, scale: 2 },
          children: [
            pixelated(
              1 / 4,
              Scene.Ellipse({ at: { x: 30, y: 20 }, anchor: "center", width: 30, height: 30, fill: white }),
            ),
          ],
        }),
      )
      expect(lit(doubled.pixels)).toBe(true)
      expect(blocky(doubled.pixels, 8)).toBe(true)

      // Moved inside the layer, the disc slides over the same squares.
      const still = yield* look(frame(pixelated(1 / 4, disc)))
      const slid = yield* look(frame(pixelated(1 / 4, Scene.Group({ at: { x: 2, y: 0 }, children: [disc] }))))
      expect(blocky(slid.pixels, 4)).toBe(true)
      expect(difference(still.pixels, slid.pixels)).toBeGreaterThan(0)

      // A preview at half size draws the frame scaled by a half: the layer has the same pixels as in
      // the render, each half as big.
      const preview = { width: 60, height: 40 }
      const halvedFrame = Scene.Frame({
        width: preview.width,
        height: preview.height,
        root: Scene.Group({
          children: [
            {
              _tag: "Group",
              transform: { origin: { x: 0, y: 0 }, scale: 0.5 },
              children: [black, pixelated(1 / 4, disc)],
            },
          ],
        }),
      })
      const halved = yield* look(halvedFrame)
      expect(yield* layerSizes(loaded)(halvedFrame)).toEqual([[30, 20]])
      expect(blocky(halved.pixels, 2, preview)).toBe(true)

      // Shown at a quarter of its size, a full-resolution layer is drawn with the frame's pixels, no more.
      const shrunkFrame = frame({
        _tag: "Group",
        transform: { origin: { x: 0, y: 0 }, scale: 0.25 },
        children: [layer({}, [Scene.Rect({ at: { x: 0, y: 0 }, width: 480, height: 320, fill: white })])],
      })
      const shrunk = yield* look(shrunkFrame)
      expect(yield* layerSizes(loaded)(shrunkFrame)).toEqual([[120, 80]])
      expect(shrunk.at(60, 40)).toEqual([255, 255, 255])
    }).pipe(Effect.provide(services)),
)

it.effect(
  "draws a layer inside another at its own resolution, never finer than the one around it, and keeps a layer's place in a stack",
  () =>
    Effect.gen(function* () {
      const { look, canvas, loaded } = yield* skia()
      // Resolutions are in the frame's units: a quarter inside a half is a quarter, not an eighth.
      const coarser = yield* look(frame(pixelated(1 / 2, pixelated(1 / 4, disc))))
      expect(blocky(coarser.pixels, 4)).toBe(true)
      expect(blocky(coarser.pixels, 8)).toBe(false)
      // The frame shows the outer layer's pixels, the inner one drawn on them.
      expect((yield* layerSizes(loaded)(frame(pixelated(1 / 2, pixelated(1 / 4, disc))))).at(-1)).toEqual([60, 40])
      // A half inside a quarter has only the quarter's pixels to be drawn on.
      const finer = yield* look(frame(pixelated(1 / 4, pixelated(1 / 2, disc))))
      expect(blocky(finer.pixels, 4)).toBe(true)
      expect((yield* layerSizes(loaded)(frame(pixelated(1 / 4, pixelated(1 / 2, disc))))).at(-1)).toEqual([30, 20])

      const square = (fill: string) => Scene.Rect({ width: 20, height: 20, fill })
      const row = (middle: Scene.Node) =>
        Scene.Frame({
          width: viewport.width,
          height: viewport.height,
          root: Scene.Group({
            children: [
              black,
              {
                _tag: "Group",
                at: { x: 10, y: 30 },
                layout: { direction: "row", gap: 10 },
                children: [square("#FF0000"), middle, square("#0000FF")],
              },
            ],
          }),
        })
      const plain = yield* canvas.rgba(row(Scene.Group({ children: [square(white)] })))
      const layered = yield* canvas.rgba(row(layer({}, [square(white)])))
      expect(difference(plain, layered)).toBeLessThanOrEqual(2)
    }).pipe(Effect.provide(services)),
)

it.effect("fades, clips and masks a layer's pixels with its group's own effects", () =>
  Effect.gen(function* () {
    const { look } = yield* skia()
    const { at } = yield* look(
      frame(
        layer(
          { resolution: 1 / 4, sampling: "pixelated" },
          [Scene.Rect({ at: { x: 0, y: 0 }, width: 120, height: 80, fill: white })],
          { opacity: 0.5, clip: { x: 10, y: 10, width: 50, height: 30 } },
        ),
      ),
    )
    // The clip cuts the squares where it says, not on their edges.
    expect(at(9, 20)).toEqual([0, 0, 0])
    expect(at(60, 20)).toEqual([0, 0, 0])
    for (const [x, y] of [
      [10, 20],
      [59, 20],
      [30, 10],
      [30, 39],
    ] as const) {
      expect(Math.abs((at(x, y)[0] ?? 0) - 128)).toBeLessThanOrEqual(1)
    }
    // A mask, like the clip, is drawn over the squares, sharp.
    const masked = yield* look(
      frame(
        layer(
          { resolution: 1 / 4, sampling: "pixelated" },
          [Scene.Rect({ at: { x: 0, y: 0 }, width: 120, height: 80, fill: white })],
          { mask: [Scene.Rect({ at: { x: 0, y: 0 }, width: 62, height: 80, fill: white })] },
        ),
      ),
    )
    expect(masked.at(61, 40)).toEqual([255, 255, 255])
    expect(masked.at(62, 40)).toEqual([0, 0, 0])
  }).pipe(Effect.provide(services)),
)

it.effect("scales images smoothly or as hard-edged pixels", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* fs.makeTempDirectoryScoped()
    // Two pixels, red and blue, drawn by corte itself.
    const reference = yield* skia()
    const pair = path.join(directory, "pair.png")
    yield* fs.writeFile(
      pair,
      yield* reference.canvas.png(
        Scene.Frame({
          width: 2,
          height: 1,
          root: Scene.Group({
            children: [
              Scene.Rect({ at: { x: 0, y: 0 }, width: 1, height: 1, fill: "#FF0000" }),
              Scene.Rect({ at: { x: 1, y: 0 }, width: 1, height: 1, fill: "#0000FF" }),
            ],
          }),
        }),
      ),
    )
    const { look } = yield* skia({ ...fonts, images: [Assets.image("pair", pair)] })
    const drawn = (sampling: Scene.Sampling) =>
      look(
        Scene.Frame({
          width: 40,
          height: 20,
          root: Scene.Group({
            children: [
              Scene.Image({
                at: { x: 0, y: 0 },
                asset: Scene.AssetId.make("pair"),
                width: 40,
                height: 20,
                fit: "fill",
                sampling,
              }),
            ],
          }),
        }),
      )
    const sharp = yield* drawn("pixelated")
    expect(sharp.at(19, 10)).toEqual([255, 0, 0])
    expect(sharp.at(20, 10)).toEqual([0, 0, 255])
    const soft = yield* drawn("smooth")
    const [red = 0, , blue = 0] = soft.at(19, 10)
    expect(red).toBeLessThan(250)
    expect(blue).toBeGreaterThan(5)
  }).pipe(Effect.provide(services)),
)

it.effect("compiles h.layer to a layer group, and clamps its resolution", () =>
  Effect.gen(function* () {
    const Pixelated = Video.view({
      name: "Pixelated",
      props: Schema.Struct({}),
      view: (h) =>
        h.layer
          .style({ resolution: 0.25, sampling: "pixelated", opacity: 0.5 })
          .children(h.rect.geometry({ at: { x: 0, y: 0 }, width: 32, height: 32 }).style({ fill: white })),
    })
    const { scene } = yield* VideoUI.prerender(Pixelated, {}, { width: 32, height: 32 })
    expect(scene.root).toMatchObject({
      _tag: "Group",
      layer: { resolution: 0.25, sampling: "pixelated" },
      opacity: 0.5,
    })

    const sharp = Video.view({ name: "Sharp", props: Schema.Struct({}), view: (h) => h.layer(h.group()) })
    expect((yield* VideoUI.prerender(sharp, {}, { width: 32, height: 32 })).scene.root).toMatchObject({ layer: {} })

    const decoded = yield* Scene.decode({
      version: 3,
      width: 32,
      height: 32,
      root: { _tag: "Group", layer: { resolution: 2 }, children: [] },
    })
    expect(decoded.root.layer).toEqual({ resolution: 1 })
  }),
)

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

      const pattern = yield* dithered(Scene.Filter.Dither({ palette: [ink, paper] }))
      expect(colorsOf(pattern)).toEqual(new Set([ink, paper]))
      // Lighter to the right: a column holds more paper the lighter its gray.
      const shares = [10, 40, 60, 80, 110].map((column) => shareAt(pattern, column, paper))
      expect(shares).toEqual([...shares].sort((a, b) => a - b))
      expect(shares[0]).toBeLessThan(0.25)
      expect(shares[4]).toBeGreaterThan(0.75)

      // Without a pattern each pixel takes the nearest color: dark on the left half, light on the right.
      const nearest = yield* dithered(Scene.Filter.Dither({ palette: [ink, paper], pattern: "none" }))
      expect(shareAt(nearest, 30, ink)).toBe(1)
      expect(shareAt(nearest, 90, paper)).toBe(1)

      // A bias pushes everything to one end of the palette.
      expect(colorsOf(yield* dithered(Scene.Filter.Dither({ palette: [ink, paper], bias: -1 })))).toEqual(
        new Set([ink]),
      )
      expect(colorsOf(yield* dithered(Scene.Filter.Dither({ palette: [ink, paper], bias: 1 })))).toEqual(
        new Set([paper]),
      )

      // Four colors, each where its shade is.
      const handheld = yield* dithered(Scene.Filter.Dither({ palette: [...gameBoy], pattern: "bayer8" }))
      expect(colorsOf(handheld)).toEqual(new Set(gameBoy))
      // The gradient's ends are nearly black and nearly white: a few dots of the next shade show.
      expect(shareAt(handheld, 0, gameBoy[0])).toBeGreaterThan(0.8)
      expect(shareAt(handheld, 119, gameBoy[3])).toBeGreaterThan(0.8)
    }).pipe(Effect.provide(services)),
)

it.effect("dithers half-transparent pixels to opaque or clear, and keeps the pattern on the layer as it moves", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia()
    const filters: ReadonlyArray<Scene.Filter> = [Scene.Filter.Dither({ palette: [ink, paper] })]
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
    const once = yield* grainy(Scene.Filter.Grain({ amount: 0.2, seed: 7 }))
    expect(difference(once, yield* grainy(Scene.Filter.Grain({ amount: 0.2, seed: 7 })))).toBe(0)
    expect(difference(once, yield* grainy(Scene.Filter.Grain({ amount: 0.2, seed: 8 })))).toBeGreaterThan(20)
    // Fractional seeds (as `Animation.random` produces) are distinct too, not truncated to an integer.
    expect(
      difference(
        yield* grainy(Scene.Filter.Grain({ amount: 0.2, seed: 0.12 })),
        yield* grainy(Scene.Filter.Grain({ amount: 0.2, seed: 0.87 })),
      ),
    ).toBeGreaterThan(20)
    expect(colorsOf(yield* grainy(Scene.Filter.Grain({ amount: 0 })))).toEqual(new Set(["#808080"]))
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
      const fine = yield* grainy(Scene.Filter.Grain({ amount: 0.2, size: 1, seed: 3 }))
      const medium = yield* grainy(Scene.Filter.Grain({ amount: 0.2, size: 2, seed: 3 }))
      const defaultGrain = yield* grainy(Scene.Filter.Grain({ amount: 0.2, seed: 3 }))
      const coarse = yield* grainy(Scene.Filter.Grain({ amount: 0.2, size: 4, seed: 3 }))
      const huge = yield* grainy(Scene.Filter.Grain({ amount: 0.2, size: 32, seed: 3 }))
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
      expect(difference(fine, yield* grainy(Scene.Filter.Grain({ amount: 0.2, size: 0.2, seed: 3 })))).toBe(0)
      // Moving the layer by whole pixels carries its grain with it.
      const shifted = yield* grainy(Scene.Filter.Grain({ amount: 0.2, size: 2, seed: 3 }), { x: 11, y: 7 })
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
            .style({ resolution: 1 / 3, filters: [Scene.Filter.Dither({ palette: [ink, paper], bias: -2 })] })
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
          yield* dithered(Scene.Filter.Dither({ palette: [ink, paper], bias: -2 })),
          yield* dithered(Scene.Filter.Dither({ palette: [ink, paper], bias: -1 })),
        ),
      ).toBe(0)

      const lonely = yield* Effect.flip(dithered(Scene.Filter.Dither({ palette: [ink] })))
      expect(lonely.message).toMatch(/^The filter "corte\/Dither" on the layer at .+: Its params don't fit/)
      expect(lonely.message).toContain("palette")
    }).pipe(Effect.provide(services)),
)

it.effect("lets go of a frame's layers once it's drawn, and draws frames of many sizes at once", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia()
    // Each frame lets go of its layers' pixels once it's drawn; drawing on still works after many.
    for (let round = 0; round < 3; round++) yield* canvas.png(frame(pixelated(1 / 4, disc)))
    // Frames of many sizes, at once and one after another, as crops are: a size let go of draws
    // as it did when drawn again.
    const sized = (width: number) =>
      Scene.Frame({
        width,
        height: 40,
        root: Scene.Group({ children: [black, { ...disc, at: { x: 20, y: 20 }, width: 30, height: 30 }] }),
      })
    const first = yield* canvas.rgba(sized(40))
    yield* Effect.forEach([41, 42, 43, 44, 45, 46, 47], (width) => canvas.rgba(sized(width)), { concurrency: 4 })
    expect(difference(yield* canvas.rgba(sized(40)), first)).toBe(0)
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("writes a layer as a plain group for a rasterizer that doesn't draw layers", () =>
  Effect.gen(function* () {
    const { canvas, loaded } = yield* skia()
    const scene = frame(pixelated(1 / 4, disc))
    const plain = yield* Svg.render({
      scene: yield* Layout.laidOut(scene, loaded.fonts, new Map()),
      fonts: loaded.fonts,
      hrefs: { image: () => undefined, video: () => undefined },
    })
    expect(plain).toContain("<ellipse")
    expect(plain).not.toContain("<image")
    // Drawn, the layer shows its pixels in its children's place, scaled up as squares.
    const drawn = yield* canvas.svg(scene)
    expect(drawn).not.toContain("<ellipse")
    expect(drawn).toContain('preserveAspectRatio="none" image-rendering="optimizeSpeed"')
  }).pipe(Effect.provide(services)),
)

// A still filmed as phone footage: zoomed far past the frame, turned, softened by a blur, in a
// layer. A renderer once drew the filter on a box grown from everything the group held and clamped
// the groups inside to a few frames around it, so a clipped picture in the shot came out cut in two.
it.effect("blurs a zoomed, turned picture in a layer as it draws it sharp", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* fs.makeTempDirectoryScoped()
    // Bands of color crossed by white lines, drawn by corte itself: wherever a part of it lands shows.
    const still = path.join(directory, "still.png")
    const bands = [
      "#D62828",
      "#F77F00",
      "#FCBF49",
      "#90BE6D",
      "#43AA8B",
      "#277DA1",
      "#577590",
      "#7B2CBF",
      "#C9184A",
      "#3A0CA3",
    ]
    yield* fs.writeFile(
      still,
      yield* (yield* skia()).canvas.png(
        Scene.Frame({
          width: 145,
          height: 255,
          root: Scene.Group({
            children: [
              ...bands.map((fill, band) =>
                Scene.Rect({ at: { x: 0, y: band * 25.5 }, width: 145, height: 25.5, fill }),
              ),
              ...Array.from({ length: 12 }, (_, line) =>
                Scene.Rect({ at: { x: line * 12, y: 0 }, width: 2, height: 255, fill: white }),
              ),
            ],
          }),
        }),
      ),
    )
    const { canvas } = yield* skia({ ...fonts, images: [Assets.image("still", still)] })
    const asset = Scene.AssetId.make("still")
    // A quarter of a 1080 × 1920 shot: the picture 1.9 times as big and turned 2.4 degrees, with
    // a smaller copy of it, clipped and turned, on top.
    const shown = { width: 270, height: 480 }
    const picture = Scene.Group({
      at: { x: -140, y: -140 },
      children: [
        Scene.Image({ at: { x: -10, y: -15 }, asset, width: 290, height: 510, fit: "cover" }),
        {
          _tag: "Group",
          clip: { x: 0, y: 0, width: 270, height: 254 },
          children: [
            {
              _tag: "Group",
              at: { x: 100, y: 75 },
              transform: { origin: { x: 0, y: 0 }, rotation: 12 },
              children: [Scene.Image({ at: { x: -25, y: -37.5 }, asset, width: 50, height: 75, fit: "cover" })],
            },
          ],
        },
      ],
    })
    const zoomed = (children: ReadonlyArray<Scene.Node>): Scene.Node => ({
      _tag: "Group",
      at: { x: 142, y: 298 },
      transform: { origin: { x: 0, y: 0 }, scale: 1.9, rotation: 2.4 },
      children,
    })
    const blurred = (blur: number, children: ReadonlyArray<Scene.Node>): Scene.Node => ({
      _tag: "Group",
      blur,
      children,
    })
    const filmed = (shot: Scene.Node) =>
      Scene.Frame({
        width: shown.width,
        height: shown.height,
        root: Scene.Group({
          children: [
            Scene.Rect({ at: { x: 0, y: 0 }, width: 270, height: 480, fill: "#000000" }),
            layer({ filters: [Scene.Filter.Grain({ amount: 0.07, seed: 3 })] }, [shot]),
          ],
        }),
      })
    // The blur around the zoom, as the footage had it, and inside it, measured in the picture's units.
    const shots = [
      (blur: number) => filmed(blurred(blur, [zoomed([picture])])),
      (blur: number) => filmed(zoomed([blurred(blur / 1.9, [picture])])),
    ]
    for (const shot of shots) {
      const [sharp, soft] = [yield* canvas.rgba(shot(0)), yield* canvas.rgba(shot(0.6))]
      const at = (x: number, y: number) => {
        const index = (y * shown.width + x) * 4
        return Math.max(
          ...[0, 1, 2].map((channel) => Math.abs((sharp[index + channel] ?? 0) - (soft[index + channel] ?? 0))),
        )
      }
      // The corners, and a row across the small picture, where the blurred one used to stop.
      const points = [
        [2, 2],
        [267, 2],
        [2, 477],
        [267, 477],
        [20, 200],
        [50, 200],
        [70, 200],
        [80, 200],
        [100, 200],
        [120, 200],
      ] as const
      for (const [x, y] of points) expect(at(x, y)).toBeLessThanOrEqual(64)
      let differing = 0
      for (let y = 0; y < shown.height; y++) for (let x = 0; x < shown.width; x++) if (at(x, y) > 64) differing++
      // A blur this small only softens the lines' edges.
      expect(differing / (shown.width * shown.height)).toBeLessThan(0.005)
    }
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("draws a layer at a fraction of a pixel as its children would draw without it", () =>
  Effect.gen(function* () {
    // Its pixels are the frame's: they land on them as drawn, and its children keep their place to
    // a fraction of a pixel, as they would without the layer.
    const { canvas } = yield* skia()
    const shape = Scene.Ellipse({ at: { x: 60, y: 40 }, anchor: "center", width: 37, height: 23, fill: "#E04020" })
    const at = (x: number, layered: boolean) =>
      frame({
        _tag: "Group",
        at: { x, y: x / 3 },
        width: 120,
        height: 80,
        ...(layered ? { layer: {} } : {}),
        children: [shape],
      })
    for (const x of [0.25, 0.5, 2.7, -3.3]) {
      expect(difference(yield* canvas.rgba(at(x, true)), yield* canvas.rgba(at(x, false))), `at ${x}`).toBe(0)
    }
  }).pipe(Effect.provide(services)),
)

it.effect("preserves node paths for missing fonts inside nested layers and pixel inputs", () =>
  withCache(
    Effect.gen(function* () {
      const { canvas, loaded } = yield* skia({})
      const missing = Scene.Text({ at: { x: 10, y: 30 }, fontSize: 18, fill: white, text: "Hello" })

      const nested = Scene.Frame({
        width: viewport.width,
        height: viewport.height,
        root: Scene.Group({ children: [layer({}, [layer({}, [missing])])] }),
      })
      const nestedChecked = yield* Effect.flip(
        Layers.checkTextWithoutFont({
          scene: yield* Layout.laidOut(nested, loaded.fonts, new Map()),
          fonts: loaded.fonts,
          filters: loaded.filters,
        }),
      )
      expect(nestedChecked).toMatchObject({ _tag: "TextWithoutFontError", node: "r.0.0.0", text: "Hello" })
      expect(yield* Effect.flip(canvas.rgba(nested))).toMatchObject({
        _tag: "TextWithoutFontError",
        node: "r.0.0.0",
        text: "Hello",
      })

      const inInput = Scene.Frame({
        width: viewport.width,
        height: viewport.height,
        root: Scene.Group({
          children: [
            Scene.Pixels({
              at: { x: 0, y: 0 },
              width: 80,
              height: 40,
              source: "Dummy",
              inputs: [{ name: "tex", width: 80, height: 40, children: [missing] }],
            }),
          ],
        }),
      })
      const inputChecked = yield* Effect.flip(
        Layers.checkTextWithoutFont({
          scene: yield* Layout.laidOut(inInput, loaded.fonts, new Map()),
          fonts: loaded.fonts,
          filters: loaded.filters,
        }),
      )
      expect(inputChecked).toMatchObject({ _tag: "TextWithoutFontError", node: "r.0:0.0", text: "Hello" })
      expect(yield* Effect.flip(canvas.rgba(inInput))).toMatchObject({
        _tag: "TextWithoutFontError",
        node: "r.0:0.0",
        text: "Hello",
      })
    }),
  ).pipe(Effect.scoped, Effect.provide(services)),
)
