import { expect, it } from "@effect/vitest"
import { existsSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { Effect, Schema } from "effect"
import { Pixels, Rasterizer, Scene, Skia, Video, VideoUI } from "corte-video"
import { fonts, resvg, services } from "./support.ts"

const viewport = { width: 120, height: 80 }
const black = Scene.Rect({ at: { x: 0, y: 0 }, width: 120, height: 80, fill: "#000000" })
const frame = (...nodes: ReadonlyArray<Scene.Node>) =>
  Scene.Frame({ width: viewport.width, height: viewport.height, root: Scene.Group({ children: [black, ...nodes] }) })

/** Vertical stripes, white and red, `count` of each across whatever canvas it's given. */
const Stripes = Pixels.source("Stripes", {
  params: Schema.Struct({ count: Schema.Int.check(Schema.isGreaterThan(0)) }),
  draw: ({ width, height, rgba }, { count }) => {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const red = Math.floor((x / width) * count * 2) % 2 === 1
        rgba.set(red ? [255, 0, 0, 255] : [255, 255, 255, 255], (y * width + x) * 4)
      }
    }
  },
})

const Broken = Pixels.source("Broken", {
  params: Schema.Struct({}),
  draw: () => {
    throw new Error("The pen ran dry")
  },
})

/** The sizes of the PNGs a frame's SVG embeds. */
const embedded = (svg: string) =>
  [...svg.matchAll(/data:image\/png;base64,([A-Za-z0-9+/=]+)/g)].map(([, data = ""]) => {
    const png = Buffer.from(data, "base64")
    return [png.readUInt32BE(16), png.readUInt32BE(20)]
  })

const declared = { ...fonts, sources: [Stripes, Broken] }

it.effect("fills a box with a declared source's pixels, as many as the frame shows it with", () =>
  Effect.gen(function* () {
    const { look } = yield* resvg(declared)
    const shown = yield* look(
      frame(Scene.Pixels({ at: { x: 20, y: 10 }, ...Stripes.with({ count: 2 }), width: 80, height: 40 })),
    )
    expect(embedded(shown.svg)).toEqual([[80, 40]])
    // Four stripes 20 wide: white, red, white, red.
    expect(shown.at(25, 30)).toEqual([255, 255, 255])
    expect(shown.at(45, 30)).toEqual([255, 0, 0])
    expect(shown.at(65, 30)).toEqual([255, 255, 255])
    expect(shown.at(85, 30)).toEqual([255, 0, 0])
    // Outside the box, the frame as it was.
    expect(shown.at(10, 5)).toEqual([0, 0, 0])

    // A quarter of the pixels, or as many as a half-size group shows.
    const coarse = yield* look(
      frame(
        Scene.Pixels({
          at: { x: 20, y: 10 },
          ...Stripes.with({ count: 2 }),
          width: 80,
          height: 40,
          resolution: 0.25,
          sampling: "pixelated",
        }),
      ),
    )
    expect(embedded(coarse.svg)).toEqual([[20, 10]])
    const shrunk = yield* look(
      frame({
        _tag: "Group",
        transform: { origin: { x: 0, y: 0 }, scale: 0.5 },
        children: [Scene.Pixels({ at: { x: 0, y: 0 }, ...Stripes.with({ count: 2 }), width: 80, height: 40 })],
      }),
    )
    expect(embedded(shrunk.svg)).toEqual([[40, 20]])
    // A box out of the frame draws nothing.
    const away = yield* look(
      frame(Scene.Pixels({ at: { x: 500, y: 10 }, ...Stripes.with({ count: 2 }), width: 80, height: 40 })),
    )
    expect(embedded(away.svg)).toEqual([])
  }).pipe(Effect.provide(services)),
)

it.effect("draws a source inside a layer at the layer's resolution, under its filters", () =>
  Effect.gen(function* () {
    const { look } = yield* resvg(declared)
    const ink = "#2A1A17"
    const paper = "#E9DEC8"
    const { svg, pixels } = yield* look(
      frame({
        _tag: "Group",
        layer: { resolution: 1 / 4, sampling: "pixelated", filters: [Scene.Filter.Dither({ palette: [ink, paper] })] },
        children: [Scene.Pixels({ at: { x: 0, y: 0 }, ...Stripes.with({ count: 3 }), width: 120, height: 80 })],
      }),
    )
    // The layer's 30 by 20 pixels are all the frame embeds: the source drew into them.
    expect(embedded(svg)).toEqual([[30, 20]])
    const colors = new Set<string>()
    for (let index = 0; index < pixels.length; index += 4) {
      colors.add([pixels[index], pixels[index + 1], pixels[index + 2]].join())
    }
    expect(colors).toEqual(new Set(["42,26,23", "233,222,200"]))
  }).pipe(Effect.provide(services)),
)

it.effect("draws a source the clips around it hide, where its group's shadow shows it", () =>
  Effect.gen(function* () {
    const { look } = yield* resvg(declared)
    // The source is at x 50 to 70, past the clip around it at 40; its group casts a green shadow 30
    // to the left, from 20 to 40, which shows.
    const cast = yield* look(
      frame(
        Scene.Group({
          clip: { x: 0, y: 0, width: 40, height: 80 },
          children: [
            Scene.Group({
              clip: { x: 50, y: 0, width: 20, height: 80 },
              shadow: { x: -30, y: 0, blur: 0, color: "#00FF00" },
              children: [Scene.Pixels({ at: { x: 50, y: 10 }, ...Stripes.with({ count: 1 }), width: 20, height: 40 })],
            }),
          ],
        }),
      ),
    )
    expect(cast.at(30, 30)).toEqual([0, 255, 0])
    expect(cast.at(10, 30)).toEqual([0, 0, 0])
  }).pipe(Effect.provide(services)),
)

it.effect("fails with the source that's missing, the params that don't fit, or what a drawing threw", () =>
  Effect.gen(function* () {
    const { canvas } = yield* resvg(declared)
    const missing = yield* Effect.flip(
      canvas.rgba(frame(Scene.Pixels({ at: { x: 0, y: 0 }, source: "nowhere", width: 10, height: 10 }))),
    )
    expect(missing).toMatchObject({ _tag: "MissingAsset", kind: "source", key: "nowhere" })
    expect(missing.message).toBe('Source of pixels "nowhere" is not declared in the composition assets')
    const unfit = yield* Effect.flip(
      canvas.rgba(
        frame(Scene.Pixels({ at: { x: 0, y: 0 }, source: "Stripes", params: { count: -1 }, width: 10, height: 10 })),
      ),
    )
    expect(unfit).toMatchObject({ _tag: "SourceError", source: "Stripes", reason: { _tag: "InvalidParamsError" } })
    const thrown = yield* Effect.flip(
      canvas.rgba(frame(Scene.Pixels({ at: { x: 0, y: 0 }, ...Broken.with({}), width: 10, height: 10 }))),
    )
    expect(thrown).toMatchObject({ _tag: "SourceError", source: "Broken", reason: { _tag: "DrawFailedError" } })
    expect(thrown.message).toBe('The source "Broken": The pen ran dry')
  }).pipe(Effect.provide(services)),
)

it.effect("compiles h.pixels to a pixels node whose params are data", () =>
  Effect.gen(function* () {
    const Striped = Video.view({
      name: "Striped",
      props: Schema.Struct({}),
      view: (h) =>
        h.group(
          h.pixels
            .source(Stripes.with({ count: 3 }))
            .geometry({ at: { x: 0, y: 0 }, width: 32, height: 32 })
            .style({ opacity: 0.5 }),
        ),
    })
    const { scene } = yield* VideoUI.prerender(Striped, {}, { width: 32, height: 32 })
    expect(scene.root.children[0]).toEqual({
      _tag: "Pixels",
      at: { x: 0, y: 0 },
      source: "Stripes",
      params: { count: 3 },
      width: 32,
      height: 32,
      opacity: 0.5,
    })
  }),
)

// The addon is built only on macOS ARM64 (bun run build:skia); elsewhere this comparison is skipped.
const skiaBuild =
  process.platform === "darwin" &&
  process.arch === "arm64" &&
  existsSync(fileURLToPath(new URL("../packages/skia-darwin-arm64/corte_skia.node", import.meta.url)))

it.effect.skipIf(!skiaBuild)("draws sources on Skia as on resvg", () =>
  Effect.gen(function* () {
    const reference = yield* resvg(declared)
    const skia = yield* Rasterizer.Rasterizer.pipe(Effect.provide(Skia.layer))
    const canvas = yield* skia.prepare(reference.loaded)
    const picture = frame(
      Scene.Pixels({ at: { x: 10, y: 10 }, ...Stripes.with({ count: 3 }), width: 60, height: 40, opacity: 0.8 }),
      // Whole pixels at whole scales: the two blend the edges of a stretched picture each their own way.
      {
        _tag: "Group",
        layer: { resolution: 1 / 4, sampling: "pixelated" },
        children: [
          Scene.Pixels({
            at: { x: 72, y: 20 },
            ...Stripes.with({ count: 2 }),
            width: 40,
            height: 48,
            sampling: "pixelated",
          }),
        ],
      },
    )
    const [expected, actual] = [yield* reference.canvas.rgba(picture), yield* canvas.rgba(picture)]
    let differing = 0
    for (let index = 0; index < expected.length; index += 4) {
      const delta = Math.max(
        ...[0, 1, 2].map((channel) => Math.abs((expected[index + channel] ?? 0) - (actual[index + channel] ?? 0))),
      )
      if (delta > 48) differing++
    }
    expect(differing / (expected.length / 4)).toBeLessThan(0.01)
  }).pipe(Effect.scoped, Effect.provide(services)),
)
