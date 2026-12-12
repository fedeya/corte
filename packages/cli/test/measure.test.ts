import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { TestClock } from "effect/testing"
import { Filters, Scene } from "corte-video"
import * as Layout from "../../core/src/render/layout.ts"
import * as Measure from "../src/measure.ts"
import * as Contents from "../src/reading/contents.ts"
import { skia, services } from "../../../tests/support.ts"

// A span corte opens round `ms` on the test clock of its own, then `inner`.
const part = (
  name: string,
  ms: number,
  attributes: { readonly frame?: number; readonly "corte.name"?: string } = {},
  inner: Effect.Effect<void> = Effect.void,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    yield* TestClock.adjust(`${ms} millis`)
    yield* inner
  }).pipe(Effect.withSpan(name, { attributes }))

describe("measuring a render's parts", () => {
  it.effect("gives each frame its parts, each its own time without the parts inside it", () =>
    Effect.gen(function* () {
      const measured = yield* Measure.make
      // Frame 12: a source with a filter nested inside it, then the raster.
      const frame = Effect.gen(function* () {
        yield* part(
          "Pixels.draw",
          30,
          { "corte.name": "Rain" },
          part("Layer.filters", 10, { "corte.name": "corte/Grain" }),
        )
        yield* part("Rasterizer.draw", 50)
        yield* part("Rasterizer.draw", 5)
      }).pipe(Effect.withSpan("Movie.frame", { attributes: { frame: 12 } }))
      yield* frame.pipe(Effect.withTracer(measured.tracer))
      expect(measured.take(12)).toEqual([
        { kind: "raster", ms: 55 },
        { kind: "source", name: "Rain", ms: 30 },
        { kind: "filters", name: "corte/Grain", ms: 10 },
      ])
      // Taken once: what's kept for a frame goes with it.
      expect(measured.take(12)).toEqual([])
    }),
  )

  it.effect("keeps what preparing was made of apart from the frames, and leaves other spans out", () =>
    Effect.gen(function* () {
      const measured = yield* Measure.make
      const preparing = Effect.gen(function* () {
        yield* part("Assets.fonts", 8)
        yield* part("Film.timeline", 100, {}, part("Speech.speak", 70, { "corte.name": "kokoro" }))
        yield* part("Somebody.else", 1000)
      })
      yield* preparing.pipe(Effect.withTracer(measured.tracer))
      // The timeline took 170 ms, 70 of them speaking: its own are 100.
      expect(measured.prepared()).toEqual([
        { kind: "timeline", ms: 100 },
        { kind: "voices", name: "kokoro", ms: 70 },
        { kind: "fonts", ms: 8 },
      ])
    }),
  )
})

describe("what a frame draws", () => {
  it.effect("counts its nodes, and what costs a rasterizer most, laid out", () =>
    Effect.gen(function* () {
      const { loaded } = yield* skia()
      const frame = Scene.Frame({
        width: 1920,
        height: 1080,
        root: Scene.Group({
          children: [
            Scene.Rect({ width: 10, height: 10 }),
            Scene.Group({
              blur: 40,
              shadow: { x: 0, y: 4, blur: 8, color: "#000000" },
              layer: { filters: [Filters.Grain.with({ amount: 0.2 })] },
              children: [
                Scene.Text({ text: "Hola", fontSize: 20, fill: "#ffffff" }),
                Scene.Group({ blur: 4, children: [] }),
              ],
            }),
            Scene.Pixels({ source: "Rain", width: 100, height: 50 }),
          ],
        }),
      })
      expect(Contents.contents(Layout.lay(frame, loaded.fonts, new Map()).frame)).toEqual({
        nodes: 6,
        shapes: 1,
        texts: 1,
        sources: [{ name: "Rain", pixels: 5000 }],
        blurs: 2,
        widestBlur: 40,
        shadows: 1,
        layers: 1,
        filters: ["corte/Grain"],
      })
    }).pipe(Effect.provide(services)),
  )
})
