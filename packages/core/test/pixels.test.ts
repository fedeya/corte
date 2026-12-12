import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Filters, type Assets, Pixels, Scene, Video, VideoUI } from "corte-video"
import * as Layers from "../src/render/layers.ts"
import * as Layout from "../src/render/layout.ts"
import { fonts, services, skia } from "../../../tests/support.ts"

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

/** The sizes, in pixels, of the sources and layers a frame draws, innermost first. */
const drawnSizes = (loaded: Assets.Loaded) =>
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
          return `drawn:${sizes.length}`
        }),
    })
    return sizes
  })

const declared = { ...fonts, sources: [Stripes, Broken] }

it.effect("fills a box with a declared source's pixels, as many as the frame shows it with", () =>
  Effect.gen(function* () {
    const { look, loaded } = yield* skia(declared)
    const sized = drawnSizes(loaded)
    const shownFrame = frame(
      Scene.Pixels({ at: { x: 20, y: 10 }, ...Stripes.with({ count: 2 }), width: 80, height: 40 }),
    )
    const shown = yield* look(shownFrame)
    expect(yield* sized(shownFrame)).toEqual([[80, 40]])
    // Four stripes 20 wide: white, red, white, red.
    expect(shown.at(25, 30)).toEqual([255, 255, 255])
    expect(shown.at(45, 30)).toEqual([255, 0, 0])
    expect(shown.at(65, 30)).toEqual([255, 255, 255])
    expect(shown.at(85, 30)).toEqual([255, 0, 0])
    // Outside the box, the frame as it was.
    expect(shown.at(10, 5)).toEqual([0, 0, 0])

    // A quarter of the pixels, or as many as a half-size group shows.
    const coarse = frame(
      Scene.Pixels({
        at: { x: 20, y: 10 },
        ...Stripes.with({ count: 2 }),
        width: 80,
        height: 40,
        resolution: 0.25,
        sampling: "pixelated",
      }),
    )
    expect(yield* sized(coarse)).toEqual([[20, 10]])
    const shrunk = frame({
      _tag: "Group",
      transform: { origin: { x: 0, y: 0 }, scale: 0.5 },
      children: [Scene.Pixels({ at: { x: 0, y: 0 }, ...Stripes.with({ count: 2 }), width: 80, height: 40 })],
    })
    expect(yield* sized(shrunk)).toEqual([[40, 20]])
    // A box out of the frame draws nothing.
    const away = frame(Scene.Pixels({ at: { x: 500, y: 10 }, ...Stripes.with({ count: 2 }), width: 80, height: 40 }))
    expect(yield* sized(away)).toEqual([])
    expect((yield* look(away)).at(60, 40)).toEqual([0, 0, 0])
  }).pipe(Effect.provide(services)),
)

it.effect("draws a source inside a layer at the layer's resolution, under its filters", () =>
  Effect.gen(function* () {
    const { look, loaded } = yield* skia(declared)
    const ink = "#2A1A17"
    const paper = "#E9DEC8"
    const layered = frame({
      _tag: "Group",
      layer: { resolution: 1 / 4, sampling: "pixelated", filters: [Filters.Dither.with({ palette: [ink, paper] })] },
      children: [Scene.Pixels({ at: { x: 0, y: 0 }, ...Stripes.with({ count: 3 }), width: 120, height: 80 })],
    })
    const { pixels } = yield* look(layered)
    // The source drew the layer's 30 by 20 pixels, no more, and the layer is drawn from them.
    expect(yield* drawnSizes(loaded)(layered)).toEqual([
      [30, 20],
      [30, 20],
    ])
    const colors = new Set<string>()
    for (let index = 0; index < pixels.length; index += 4) {
      colors.add([pixels[index], pixels[index + 1], pixels[index + 2]].join())
    }
    expect(colors).toEqual(new Set(["42,26,23", "233,222,200"]))
  }).pipe(Effect.provide(services)),
)

it.effect("draws a source the clips around it hide, where its group's shadow shows it", () =>
  Effect.gen(function* () {
    const { look } = yield* skia(declared)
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
    const { canvas } = yield* skia(declared)
    const missing = yield* Effect.flip(
      canvas.rgba(frame(Scene.Pixels({ at: { x: 0, y: 0 }, source: "nowhere", width: 10, height: 10 }))),
    )
    expect(missing).toMatchObject({ _tag: "MissingAsset", kind: "source", key: "nowhere" })
    expect(missing.message).toBe(
      `Source of pixels "nowhere" is missing: pass its definition in the sources list of Assets.load for a raw scene`,
    )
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

it.effect("fades a source's pixels, and draws one stretched as squares in a layer", () =>
  Effect.gen(function* () {
    const { look } = yield* skia(declared)
    const picture = frame(
      Scene.Pixels({ at: { x: 10, y: 10 }, ...Stripes.with({ count: 3 }), width: 60, height: 40, opacity: 0.8 }),
      // Whole pixels at whole scales.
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
    const { at } = yield* look(picture)
    const near = (actual: ReadonlyArray<number>, expected: ReadonlyArray<number>) =>
      expected.forEach((value, channel) => expect(Math.abs((actual[channel] ?? 0) - value)).toBeLessThanOrEqual(1))
    // Six stripes 10 wide, white then red, at 0.8 of their light over black.
    near(at(15, 30), [204, 204, 204])
    near(at(25, 30), [204, 0, 0])
    near(at(65, 30), [204, 0, 0])
    // Four stripes 10 wide, white then red, drawn on the layer's squares of 4.
    expect([at(74, 30), at(86, 30), at(96, 30), at(108, 30)]).toEqual([
      [255, 255, 255],
      [255, 0, 0],
      [255, 255, 255],
      [255, 0, 0],
    ])
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("keeps the drawing in its layout box as a source changes resolution", () =>
  Effect.gen(function* () {
    const Copy = Pixels.source("Copy", {
      params: Schema.Struct({}),
      inputs: ["picture", "screen"],
      draw: ({ width, height, rgba }, _params, inputs) => {
        const picture = inputs.get("picture")
        const screen = inputs.get("screen")
        if (picture?.width !== width || picture.height !== height || screen?.width !== 17 || screen.height !== 9) {
          throw new Error("Wrong texture dimensions")
        }
        rgba.set(picture.rgba)
      },
    })
    const Mark = Video.view({
      name: "Mark",
      reads: { size: Video.Size },
      view: (h) =>
        h.rect
          .geometry({ at: { x: h.reads.size.width / 2, y: h.reads.size.height / 2 }, width: 12, height: 8 })
          .style({ fill: "#FF0000" }),
    })
    const Shot = Video.view({
      name: "Shot",
      props: Schema.Struct({ resolution: Schema.Finite }),
      view: (h) =>
        h.group(
          h.rect.geometry(viewport).style({ fill: "#000000" }),
          h.pixels
            .source(Copy.with({}), { picture: Mark(h, {}), screen: Video.texture({ width: 17, height: 9 }, h.rect) })
            .geometry({ at: { x: 10, y: 12 }, width: 80, height: 40 })
            .style({ resolution: h.props.resolution }),
        ),
    })
    const { look } = yield* skia({ ...fonts, sources: [Copy] })
    for (const resolution of [1, 0.5]) {
      const { scene } = yield* VideoUI.prerender(Shot, { resolution }, viewport)
      const shown = yield* look(scene)
      expect(shown.at(54, 35)).toEqual([255, 0, 0])
      expect(shown.at(46, 35)).toEqual([0, 0, 0])
      expect(shown.at(66, 35)).toEqual([0, 0, 0])
      expect(shown.at(54, 43)).toEqual([0, 0, 0])
    }
  }).pipe(Effect.provide(services)),
)

it.effect("checks computed texture names while building the scene", () =>
  Effect.gen(function* () {
    const names: ReadonlyArray<string> = ["picture"]
    const Source = Pixels.source("Projected", { params: Schema.Struct({}), inputs: names, draw: () => {} })
    const Shot = Video.view({
      name: "ProjectedShot",
      props: Schema.Struct({ extra: Schema.Boolean }),
      view: (h) => h.pixels.source(Source.with({}), h.props.extra ? { other: h.rect } : {}),
    })
    for (const extra of [true, false]) {
      const error = yield* Effect.flip(VideoUI.prerender(Shot, { extra }, viewport))
      expect(error.reason).toMatchObject({
        _tag: "SourceError",
        source: "Projected",
        reason: extra ? { _tag: "UnknownInputError", input: "other" } : { _tag: "MissingInputError", input: "picture" },
      })
    }
  }),
)
