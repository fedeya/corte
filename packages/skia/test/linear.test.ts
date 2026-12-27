import { expect, it } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import { Assets, Rasterizer, Scene, Skia, Video, VideoUI } from "corte-video"
import { services } from "../../../tests/support.ts"
import { shutter, spaceReady } from "../../../tests/space-support.ts"
import { source } from "../../space/src/engine/source.ts"

const size = { width: 19, height: 16 }
const pixel = (bytes: Uint8Array) => Array.from(bytes.subarray(0, 4))
const encode = (x: number) => Math.round(255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055))
const near = (actual: ReadonlyArray<number>, expected: ReadonlyArray<number>, tolerance = 1) => {
  expect(actual).toHaveLength(expected.length)
  for (const [i, value] of expected.entries()) {
    expect(Math.abs((actual[i] ?? -255) - value), JSON.stringify({ actual, expected })).toBeLessThanOrEqual(tolerance)
  }
}
const group = (layer: Scene.Layer, ...children: Array<Scene.Node>) => Scene.Group({ ...size, layer, children })
const frame = (...children: Array<Scene.Node>) => Scene.Frame({ ...size, root: Scene.Group({ children }) })
const rect = (fill: string, opacity = 1) => Scene.Rect({ ...size, fill, opacity })

it("checks exposure and the single output boundary in saved scenes", () => {
  const valid = Schema.is(Scene.Layer)
  for (const exposure of [-16, 0, 16]) expect(valid({ linear: { exposure } })).toBe(true)
  for (const exposure of [-17, 16.01, Number.NaN, Number.POSITIVE_INFINITY]) {
    expect(valid({ linear: { exposure } })).toBe(false)
  }
  expect(valid({ linear: { tone: "other" } })).toBe(false)
  const decode = Schema.decodeUnknownSync(Scene.Frame)
  const inside = (child: Scene.Node) => () => decode(frame(group({ linear: {} }, group({}, child))))
  expect(valid({ linear: {}, filters: [{ filter: "grain" }] })).toBe(false)
  expect(valid({ linear: {}, composite: "average" })).toBe(false)
  expect(inside(group({ linear: {} }))).toThrow(/outer layer/)
  const shadow = { x: 10, y: 0, blur: 1, color: "#ff0000", opacity: 0.5 }
  expect(inside(Scene.Group({ blur: 1, children: [] }))).toThrow(/blur clips highlights/)
  expect(inside(Scene.Group({ shadow, children: [] }))).toThrow(/shadow clips highlights/)
  expect(() => decode(frame(Scene.Group({ layer: { linear: {} }, blur: 1, shadow, children: [] })))).not.toThrow()
  expect(inside(group({ filters: [{ filter: "grain" }] }))).toThrow(/grain/)
  expect(inside(group({ composite: "average" }))).toThrow(/Video.shutter/)
  expect(inside(Scene.Rect({ ...size, blend: "screen" }))).toThrow(/screen/)
})

const Camera = source("White", { meshes: {} })
const camera = { position: [0, 0, 5], target: [0, 0, 0], projection: { kind: "perspective", fov: 45 } } as const
const white = (exposure: number, tone?: "neutral" | "agx") => ({
  camera,
  background: "#ffffff",
  things: [],
  exposure,
  ...(tone ? { tone } : {}),
})

for (const gpu of [false, true]) {
  const backend = gpu ? "Metal" : "CPU"
  const runtime = (gpu ? Skia.layerGpu : Skia.layer).pipe(Layer.provideMerge(services))
  const skip = gpu && process.platform !== "darwin"
  it.effect.skipIf(skip)(`${backend} mixes premultiplied SDR children and develops before the group opacity`, () =>
    Effect.gen(function* () {
      const canvas = yield* (yield* Rasterizer.Rasterizer).prepare(
        yield* Assets.load({}, { width: size.width, fps: 24 }),
      )
      const Shot = Video.view({
        name: "Mix",
        view: (h) =>
          h.layer
            .geometry(size)
            .style({ linear: { exposure: -3 } })
            .style({ linear: {}, fill: "#000000" })
            .children(
              h.layer
                .geometry(size)
                .style({ resolution: 0.5, opacity: 0.5 })
                .children(h.rect.geometry(size).style({ fill: "#808080" })),
            ),
      })
      const { scene } = yield* VideoUI.prerender(Shot, {}, size)
      const bytes = yield* canvas.rgba(scene)
      near(Array.from(bytes.subarray(400, 404)), [92, 92, 92, 255])
      const under = rect("#397FC8")
      const title = rect("#F1F6FF")
      const empty = group({ linear: { exposure: 16 } }, rect("#000000", 0))
      expect(yield* canvas.rgba(frame(under, empty))).toEqual(yield* canvas.rgba(frame(under)))
      expect(yield* canvas.rgba(frame(group({ linear: { tone: "agx" } }, under), title))).toEqual(
        yield* canvas.rgba(frame(title)),
      )
      // Sparse CPU output can omit clear blocks. A partially covered last block
      // and the two pixels straddling a block boundary still have to survive.
      const grid = { width: 83, height: 49 }
      const dots = [15, 16, 82].map((x) =>
        Scene.Rect({ width: 1, height: 1, at: { x, y: 48 }, fill: "#ffffff", opacity: 0.5 }),
      )
      const sparse = (layer: Scene.Layer) =>
        Scene.Frame({ ...grid, root: Scene.Group({ ...grid, layer, children: dots }) })
      expect(yield* canvas.rgba(sparse({ linear: {} }))).toEqual(yield* canvas.rgba(sparse({})))
      const red = rect("#ff0000", 0.5)
      const blue = rect("#0000ff", 0.5)
      const over = group({ linear: {} }, red, blue)
      near(pixel(yield* canvas.rgba(frame(over))), [encode(1 / 3), 0, encode(2 / 3), 191], 2)
      const plus = group(
        { linear: { exposure: -1 } },
        red,
        Scene.Rect({ ...size, blend: "plus", opacity: 0.25, fill: "#0000ff" }),
      )
      near(pixel(yield* canvas.rgba(frame(plus))), [encode(1 / 3), 0, encode(1 / 6), 191], 2)
      near(
        pixel(yield* canvas.rgba(frame(rect("#00ff00"), plus))),
        [Math.round(0.75 * encode(1 / 3)), 64, Math.round(0.75 * encode(1 / 6)), 255],
        2,
      )
      near(
        pixel(yield* canvas.rgba(frame(rect("#000000"), Scene.Group({ ...over, opacity: 0.5 })))),
        [59, 0, 80, 255],
        2,
      )
      near(pixel(yield* canvas.rgba(frame(group({ linear: { exposure: 16 } }, rect("#000000", 0))))), [0, 0, 0, 0])
    }).pipe(Effect.provide(runtime)),
  )

  it.effect.skipIf(skip || !spaceReady)(
    `${backend} preserves highlights through Space shutter, over, plus and one camera curve`,
    () =>
      Effect.gen(function* () {
        const canvas = yield* (yield* Rasterizer.Rasterizer).prepare(
          yield* Assets.load({ sources: [Camera] }, { width: size.width, fps: 24 }),
        )
        const draw = (node: Scene.Node) => canvas.rgba(frame(node)).pipe(Effect.map(pixel))
        const black = rect("#000000")
        for (const stops of [0, 1, 2, 3]) {
          const light = Scene.Pixels({ ...size, ...Camera.with(white(stops)), opacity: 1 / 8 })
          near(yield* draw(group({}, black, light)), [32, 32, 32, 255])
          const n = encode(2 ** stops / 8)
          near(yield* draw(group({ linear: {} }, black, light)), [n, n, n, 255])
        }
        const pulse = Scene.Pixels({
          ...size,
          ...Camera.with(shutter({ samples: 4, open: 1 }, (offset) => white(-1.4 + (offset > 0.25 ? 4 : 0)))),
          opacity: 1 / 8,
        })
        const flash = Scene.Pixels({ ...pulse, opacity: 0.5, blend: "plus" })
        near(yield* draw(group({}, black, pulse, flash)), [160, 160, 160, 255], 2)
        const light = 2 ** -1.4 * 4.75 * (1 / 8 + 0.5)
        const n = encode(light / 2)
        near(yield* draw(group({ linear: { exposure: -1 } }, black, pulse, flash)), [n, n, n, 255])
        near(
          yield* draw(group({ linear: { exposure: -1 } }, pulse, flash)),
          [encode(light / 0.625 / 2), encode(light / 0.625 / 2), encode(light / 0.625 / 2), 159],
          2,
        )
        for (const tone of ["agx", "neutral"] as const) {
          const chromatic = { ...white(2), background: "#ff8137" }
          const single = Scene.Pixels({ ...size, ...Camera.with(chromatic) })
          const graded = Scene.Pixels({ ...size, ...Camera.with({ ...chromatic, tone }) })
          near(yield* draw(group({ linear: { tone } }, single)), yield* draw(graded), 2)
          const reference = Scene.Pixels({ ...size, ...Camera.with(white(Math.log2(light), tone)) })
          near(yield* draw(group({ linear: { tone } }, black, pulse, flash)), yield* draw(reference), 2)
          const error = yield* Effect.flip(draw(group({ linear: {} }, reference)))
          expect(error.message).toMatch(/tone/)
        }
      }).pipe(Effect.provide(runtime)),
  )
}
