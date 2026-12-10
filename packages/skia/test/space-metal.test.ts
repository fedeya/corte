import { expect, it } from "@effect/vitest"
import { Effect, Layer, Tracer } from "effect"
import { Assets, Rasterizer, Scene, Skia, Space } from "corte-video"
import { withGpu } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"

const Room = Space.source("Room", { meshes: { box: Space.box() } })
const RgbaRoom = { ...Room, prepare: Room.prepare.pipe(Effect.map(({ fill }) => ({ fill }))) }

const frame = (index: number) =>
  Scene.Frame({
    width: 192,
    height: 108,
    root: Scene.Group({
      children: [
        Scene.Rect({ width: 192, height: 108, at: { x: 0, y: 0 }, fill: "#173347" }),
        ...[0, 1, 2, 3].map((column) =>
          Scene.Pixels({
            ...Room.with({
              camera: { position: [0, 1, 4], target: [0, 0, 0], projection: { kind: "perspective", fov: 45 } },
              things: [
                {
                  mesh: "box",
                  color: "#f04967",
                  position: [index * 0.15, 0, 0],
                  material: { unlit: true, opacity: 0.6 },
                },
              ],
            }),
            at: { x: 4.5 + column * 44, y: 5.5 },
            width: 40,
            height: 95,
          }),
        ),
        Scene.Rect({ width: 150, height: 13, at: { x: 17, y: 53 }, fill: "#e7aa24", opacity: 0.5 }),
      ],
    }),
  })

it.effect.skipIf(process.platform !== "darwin" || !spaceReady)(
  "composites multiple Space textures in flight through GPU Skia and preserves RGBA and SVG output",
  () =>
    Effect.gen(function* () {
      const rasterizer = yield* Rasterizer.Rasterizer
      const load = <R extends typeof Room>(source: R) => Assets.load({ sources: [source] }, { width: 192, fps: 30 })
      const canvas = yield* rasterizer.prepare(yield* load(Room))
      const rgba = yield* rasterizer.prepare(yield* load(RgbaRoom))
      const spans: Array<Tracer.NativeSpan> = []
      const tracer = Tracer.make({
        span: (options) => {
          const span = new Tracer.NativeSpan(options)
          spans.push(span)
          return span
        },
      })
      const frames = yield* Effect.forEach(
        [0, 1, 2, 3],
        (index) =>
          Effect.gen(function* () {
            const scene = frame(index)
            const actual = yield* canvas.rgba(scene).pipe(Effect.withTracer(tracer))
            const reference = yield* rgba.rgba(scene).pipe(Effect.withTracer(tracer))
            const delta = actual.reduce(
              (max, channel, offset) => Math.max(max, Math.abs(channel - (reference[offset] ?? 0))),
              0,
            )
            expect(delta).toBeLessThanOrEqual(2)
            return actual
          }),
        { concurrency: 4 },
      )
      expect(frames[0]).not.toEqual(frames[3])
      const draws = spans.filter((span) => span.name === "Rasterizer.draw")
      expect(draws.filter((span) => span.attributes.get("corte.images.metal") === 4)).toHaveLength(4)
      expect(draws.filter((span) => span.attributes.get("corte.images.metal") === 0)).toHaveLength(4)
      expect(draws.filter((span) => span.attributes.get("corte.images.bytes") === 0)).toHaveLength(4)
      expect(yield* canvas.svg(frame(0))).toContain("corte:layer:")
      const filtered = Scene.Frame({
        ...frame(0),
        root: Scene.Group({
          children: [frame(0).root],
          layer: { filters: [Scene.Filter.Grain({ amount: 0.2, seed: 7 })] },
        }),
      })
      spans.length = 0
      const filteredPixels = yield* canvas.rgba(filtered).pipe(Effect.withTracer(tracer))
      expect(filteredPixels).toEqual(yield* rgba.rgba(filtered))
      expect(spans.find((span) => span.name === "Rasterizer.draw")?.attributes.get("corte.images.metal")).toBe(0)
    }).pipe(Effect.provide(Skia.layerGpu.pipe(Layer.provideMerge(withGpu)))),
)
