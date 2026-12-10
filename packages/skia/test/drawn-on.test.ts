import { BunServices } from "@effect/platform-bun"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Layer, Path, Result } from "effect"
import { Assets, Scene, Skia } from "corte-video"
import { Device, Rasterizer } from "corte-video/Rasterizer"
import { DrawSize } from "../src/draw-size.ts"
import { inter } from "../../../examples/hello-video/settings.ts"
import { services } from "../../../tests/support.ts"

const deviceOn = (layer: typeof Skia.layer) =>
  Device.pipe(
    Effect.map(({ info }) => info),
    Effect.provide(layer.pipe(Layer.provide(BunServices.layer))),
  )

const found = await Effect.runPromise(deviceOn(Skia.layerAuto))
const gpuDevice = await Effect.runPromise(Effect.result(deviceOn(Skia.layerGpu)))

const meanDifference = (a: Uint8Array, b: Uint8Array) => {
  let total = 0
  for (let i = 0; i < a.length; i += 4) {
    for (const channel of [0, 1, 2, 3]) total += Math.abs((a[i + channel] ?? 0) - (b[i + channel] ?? 0))
  }
  return a.length === b.length ? total / a.length : Number.POSITIVE_INFINITY
}

// An SVG that clips two squares as one under a circle's soft edge and casts a shadow.
const clipped =
  `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><filter id="s" x="-1" y="-1" width="3" height="3">` +
  `<feDropShadow dx="1" dy="1" stdDeviation="0.5" flood-color="#808080"/></filter>` +
  `<clipPath id="c"><circle cx="5" cy="5" r="4.3"/></clipPath>` +
  `<g clip-path="url(#c)" filter="url(#s)"><rect width="10" height="6" fill="#FFCC00"/><rect y="4" width="10" height="6" fill="#00CCFF"/></g></svg>`

/** A frame with what a film draws most: text, shapes, strokes, gradients, a faded clipped group, a blend, a blur, a shadow and an SVG. */
const busy = Scene.Frame({
  width: 320,
  height: 180,
  root: Scene.Group({
    children: [
      Scene.Rect({
        width: 320,
        height: 180,
        fill: Scene.Gradient.Linear({
          from: { x: 0, y: 0 },
          to: { x: 0, y: "100%" },
          stops: [
            { offset: 0, color: "#1D2B53" },
            { offset: 1, color: "#FF77A8" },
          ],
        }),
      }),
      Scene.Ellipse({
        at: { x: 60, y: 60 },
        anchor: "center",
        width: 70,
        height: 50,
        fill: {
          _tag: "Radial",
          center: { x: "50%", y: "50%" },
          radius: 40,
          stops: [
            { offset: 0, color: "#FFFFFF" },
            { offset: 1, color: "#008751" },
          ],
        },
        stroke: { color: "#FFEC27", width: 3 },
      }),
      Scene.Rect({
        at: { x: 120, y: 20 },
        width: 80,
        height: 60,
        radius: 14,
        fill: "#FF004D",
        shadow: { x: 4, y: 6, blur: 6, color: "#000000", opacity: 0.6 },
      }),
      Scene.Path({
        d: "M 20 150 C 80 90, 140 190, 200 120 S 290 150, 300 100",
        stroke: { color: "#FFFFFF", width: 5 },
      }),
      Scene.Group({
        opacity: 0.7,
        clip: { x: 220, y: 10, width: 90, height: 70 },
        children: [
          Scene.Ellipse({ at: { x: 265, y: 45 }, anchor: "center", width: 100, height: 100, fill: "#29ADFF" }),
          Scene.Rect({ at: { x: 230, y: 30 }, width: 60, height: 30, fill: "#FFA300", blend: "multiply" }),
        ],
      }),
      Scene.Rect({ at: { x: 30, y: 100 }, width: 50, height: 30, fill: "#83769C", blur: 4 }),
      Scene.Text({
        at: { x: 110, y: 160 },
        anchor: { y: "baseline" },
        fontSize: 28,
        fill: "#FFF1E8",
        opacity: 1,
        text: "corte, drawn",
      }),
      Scene.Image({ at: { x: 240, y: 100 }, asset: Scene.AssetId.make("Clipped"), width: 70, height: 70 }),
    ],
  }),
})

const drawnOn = Effect.fnUntraced(function* (layer: typeof Skia.layer, frame: Scene.Frame) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const file = path.join(yield* fs.makeTempDirectoryScoped(), "clipped.svg")
  yield* fs.writeFileString(file, clipped)
  const loaded = yield* Assets.load(
    { fonts: [Assets.font("Inter", inter)], images: [Assets.image("Clipped", file)] },
    { fps: 30, width: frame.width },
  )
  const canvas = yield* Rasterizer.pipe(
    Effect.flatMap((rasterizer) => rasterizer.prepare(loaded)),
    Effect.provide(layer),
  )
  return yield* canvas.rgba(frame)
})

describe("where frames are drawn", () => {
  it.effect("draws on the CPU by default", () =>
    Effect.gen(function* () {
      expect(yield* deviceOn(Skia.layer)).toMatchObject({ _tag: "Cpu", reason: "selected" })
      const drawn = yield* drawnOn(Skia.layer, busy)
      expect(drawn.length).toBe(320 * 180 * 4)
      // The red card is drawn where it was put.
      expect([...drawn.subarray((50 * 320 + 160) * 4, (50 * 320 + 160) * 4 + 3)]).toEqual([255, 0, 77])
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("automatically selects hardware or falls back to the CPU", () =>
    Effect.sync(() => {
      if (found._tag === "Gpu") {
        expect(found.name).not.toBe("")
        expect(["Metal", "Vulkan"]).toContain(found.api)
        expect(found.software).toBe(false)
        expect(gpuDevice).toEqual(Result.succeed(found))
      } else {
        expect(found.reason).toBe(Result.isFailure(gpuDevice) ? "missing" : "emulated")
        expect(found.detail).not.toBe("")
        if (Result.isSuccess(gpuDevice)) expect(gpuDevice.success).toMatchObject({ _tag: "Gpu", software: true })
      }
    }),
  )

  it.effect.runIf(Result.isFailure(gpuDevice))("fails with a typed reason when an explicit GPU is missing", () =>
    Effect.map(Effect.flip(deviceOn(Skia.layerGpu)), (error) => {
      expect(error.reason._tag).toBe("GpuUnavailableError")
    }),
  )

  it.effect.runIf(found._tag === "Gpu")("selects the CPU before drawing if the requested size exceeds GPU limits", () =>
    Effect.gen(function* () {
      const oversized = Layer.succeed(DrawSize, { width: 1_000_000, height: 2 })
      const selected = yield* deviceOn(Skia.layerAuto.pipe(Layer.provide(oversized)))
      expect(selected).toMatchObject({ _tag: "Cpu", reason: "missing", detail: expect.stringContaining("1000000×2") })
      const failure = yield* Effect.flip(deviceOn(Skia.layerGpu.pipe(Layer.provide(oversized))))
      expect(failure.reason._tag).toBe("GpuUnavailableError")
      expect(failure.message).toContain("1000000×2")
    }),
  )

  it.effect.runIf(Result.isSuccess(gpuDevice))("draws on the GPU as on the CPU", () =>
    Effect.gen(function* () {
      const gpu = yield* drawnOn(Skia.layerGpu, busy)
      const cpu = yield* drawnOn(Skia.layer, busy)
      expect(meanDifference(gpu, cpu)).toBeLessThan(1)
    }).pipe(Effect.scoped, Effect.provide(services)),
  )
})
