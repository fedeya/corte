import { source as spaceSource } from "../../core/src/internal/space-source.ts"
import { expect, it } from "@effect/vitest"
import { Effect, Layer, Schema, Tracer } from "effect"
import { Filters, Assets, Pixels, Rasterizer, Scene, Skia, Space } from "corte-video"
import { spaceReady } from "../../../tests/space-support.ts"
import { services } from "../../../tests/support.ts"

const Ripple = Pixels.filter("Ripple", {
  params: Schema.Struct({ amount: Schema.Finite, phase: Schema.optionalKey(Schema.Finite) }),
  reach: ({ amount }) => Math.abs(amount),
  sksl: `
    uniform shader layer;
    uniform float amount;
    uniform float phase;
    half4 main(float2 p) {
      return layer.eval(p + float2(amount * cos(p.y / 1024.0 + phase), 0.0));
    }
  `,
})

const Half = Pixels.filter("Half", {
  params: Schema.Struct({}),
  sksl: `
    uniform shader layer;
    half4 main(float2 p) { return layer.eval(p) * 0.5; }
  `,
})

const PassThrough = Pixels.filter("PassThrough", { params: Schema.Struct({}), draw: () => {} })

const size = { width: 96, height: 56 }
const picture = (filters: ReadonlyArray<Scene.Filter>, x: number, scale: number) =>
  Scene.Frame({
    ...size,
    root: Scene.Group({
      children: [
        Scene.Group({
          translate: { x, y: 8 },
          transform: { scale },
          layer: { filters },
          children: [Scene.Rect({ at: { x: 12, y: 2 }, width: 14, height: 12, fill: "#FF0000", opacity: 0.5 })],
        }),
      ],
    }),
  })

const alpha = (pixels: Uint8Array, x: number, y: number) => pixels[(y * size.width + x) * 4 + 3]

it.effect("binds typed SkSL parameters and follows a translated, scaled layer in RGBA and SVG", () =>
  Effect.gen(function* () {
    const loaded = yield* Assets.load({ sources: [Ripple, Half, PassThrough] }, { width: size.width, fps: 30 })
    const skia = yield* Rasterizer.Rasterizer
    const canvas = yield* skia.prepare(loaded)
    const shift = Ripple.with({ amount: 6 })
    const half = Half.with({})
    const filters = [shift, half]
    const first = yield* canvas.rgba(picture(filters, 10, 1))
    expect(alpha(first, 12, 14)).toBe(0)
    expect(alpha(first, 18, 14)).toBe(64)
    expect(alpha(first, 29, 14)).toBe(64)
    expect(alpha(first, 35, 14)).toBe(0)
    const moved = picture(filters, 28, 2)
    const second = yield* canvas.rgba(moved)
    const unmoved = yield* canvas.rgba(picture([half], 28, 2))
    const edge = (rgba: Uint8Array) =>
      Array.from({ length: size.width }, (_, x) => x).findIndex((x) => alpha(rgba, x, 20) === 64)
    expect(edge(unmoved)).toBeGreaterThan(12)
    expect(edge(unmoved) - edge(second)).toBeCloseTo(12, 0)
    const mixed = yield* canvas.rgba(picture([shift, PassThrough.with({}), half], 28, 2))
    expect(mixed).toEqual(second)
    const fractional = Ripple.with({ amount: 0.5 })
    const resampled = yield* canvas.rgba(picture([fractional, half], 10, 1))
    expect(alpha(resampled, 21, 14)).toBe(32)
    expect(resampled[(14 * size.width + 21) * 4]).toBe(255)
    expect(alpha(resampled, 22, 14)).toBe(64)
    expect(yield* canvas.rgba(picture([fractional, PassThrough.with({}), half], 10, 1))).toEqual(resampled)
  }).pipe(Effect.provide(Skia.layer.pipe(Layer.provideMerge(services)))),
)

it.effect("names a shader and its compiler diagnostic at asset preparation", () =>
  Effect.gen(function* () {
    const Broken = Pixels.filter("BrokenRipple", {
      params: Schema.Struct({}),
      sksl: "uniform shader layer;\nhalf4 main(float2 p) { return layer.eval(unknown); }",
    })
    const problem = yield* Assets.load({ sources: [Broken] }, { width: size.width, fps: 30 }).pipe(Effect.flip)
    expect(problem.message).toContain("BrokenRipple")
    expect(problem.message).toContain("error: 2:")
  }).pipe(Effect.provide(services)),
)

it.effect("updates the shader's local layer size when the layer is laid out again", () =>
  Effect.gen(function* () {
    const LeftHalf = Pixels.filter("LeftHalf", {
      params: Schema.Struct({}),
      sksl: `
        uniform shader layer;
        uniform float2 layerSize;
        half4 main(float2 p) {
          return p.x < layerSize.x * 0.5 ? layer.eval(p) : half4(0.0);
        }
      `,
    })
    const frame = (width: number) =>
      Scene.Frame({
        ...size,
        root: Scene.Group({
          children: [
            Scene.Group({ width, height: 34, fill: "#FF0000", layer: { filters: [LeftHalf.with({})] }, children: [] }),
          ],
        }),
      })
    const loaded = yield* Assets.load({ sources: [LeftHalf] }, { width: size.width, fps: 30 })
    const skia = yield* Rasterizer.Rasterizer
    const canvas = yield* skia.prepare(loaded)
    expect(alpha(yield* canvas.rgba(frame(32)), 22, 10)).toBe(0)
    expect(alpha(yield* canvas.rgba(frame(64)), 22, 10)).toBe(255)
  }).pipe(Effect.provide(Skia.layer.pipe(Layer.provideMerge(services)))),
)

const Room = spaceSource("Room", { meshes: { box: Space.box() } })
const Copy = Pixels.source("Copy", {
  params: Schema.Struct({}),
  inputs: ["picture"],
  sksl: "uniform shader picture; half4 main(float2 p) { return picture.eval(p); }",
})
const spaceFrame = Scene.Frame({
  ...size,
  root: Scene.Group({
    children: [
      Scene.Group({
        translate: { x: 4, y: 8 },
        layer: { filters: [Ripple.with({ amount: 3 }), Half.with({})] },
        children: [
          Scene.Pixels({
            ...Copy.with({}),
            width: 76,
            height: 40,
            inputs: [
              {
                name: "picture",
                width: 76,
                height: 40,
                children: [
                  Scene.Pixels({
                    ...Room.with({
                      camera: { position: [0, 1, 4], target: [0, 0, 0], projection: { kind: "perspective", fov: 45 } },
                      things: [{ mesh: "box", color: "#FF0000", material: { unlit: true } }],
                    }),
                    at: { x: 0, y: 0 },
                    width: 76,
                    height: 40,
                  }),
                ],
              },
            ],
          }),
        ],
      }),
    ],
  }),
})

it.effect.skipIf(process.platform !== "darwin" || !spaceReady)(
  "keeps a Space texture and its SkSL passes on Metal through a group fade and clip",
  () =>
    Effect.gen(function* () {
      const loaded = yield* Assets.load({ sources: [Ripple, Half, Copy, Room] }, { width: size.width, fps: 30 })
      const skia = yield* Rasterizer.Rasterizer
      const gpu = yield* skia.prepare(loaded)
      const cpu = yield* Effect.flatMap(Rasterizer.Rasterizer, (rasterizer) => rasterizer.prepare(loaded)).pipe(
        Effect.provide(Skia.layer),
      )
      const spans: Array<Tracer.NativeSpan> = []
      const tracer = Tracer.make({
        span: (options) => {
          const span = new Tracer.NativeSpan(options)
          spans.push(span)
          return span
        },
      })
      const fading = Scene.Frame({ ...size, root: Scene.Group({ opacity: 0.5, children: [spaceFrame.root] }) })
      const clipped = Scene.Frame({
        ...size,
        root: Scene.Group({ clip: { x: 36, y: 12, width: 18, height: 32 }, children: [fading.root] }),
      })
      for (const frame of [spaceFrame, fading, clipped]) {
        spans.length = 0
        const result = yield* gpu.rgba(frame).pipe(Effect.withTracer(tracer))
        const reference = yield* cpu.rgba(frame)
        expect(result.some((byte, offset) => offset % 4 === 3 && byte > 50)).toBe(true)
        const delta = result.reduce(
          (max, channel, offset) => Math.max(max, Math.abs(channel - (reference[offset] ?? 0))),
          0,
        )
        expect(delta).toBeLessThanOrEqual(2)
        const draw = spans.find((span) => span.name === "Rasterizer.draw")
        expect(draw?.attributes.get("corte.layers.sksl.gpu")).toBe(1)
        expect(draw?.attributes.get("corte.sources.sksl.gpu")).toBe(1)
        expect(draw?.attributes.get("corte.images.metal")).toBe(1)
        expect(draw?.attributes.get("corte.images.bytes")).toBe(0)
      }

      const softwareLayer = Scene.Frame({
        ...size,
        root: Scene.Group({
          layer: { filters: [Filters.Grain.with({ amount: 0.2, seed: 7 })] },
          children: [fading.root],
        }),
      })
      spans.length = 0
      const result = yield* gpu.rgba(softwareLayer).pipe(Effect.withTracer(tracer))
      expect(result).toEqual(yield* cpu.rgba(softwareLayer))
      const draw = spans.find((span) => span.name === "Rasterizer.draw")
      expect(draw?.attributes.get("corte.layers.sksl.gpu")).toBe(0)
      expect(draw?.attributes.get("corte.sources.sksl.gpu")).toBe(0)
    }).pipe(Effect.provide(Skia.layerGpu.pipe(Layer.provideMerge(services)))),
)
