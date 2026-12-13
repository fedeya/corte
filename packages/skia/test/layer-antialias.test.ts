import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Pixels, Scene, Video, VideoUI } from "corte-video"
import { fonts, services, skia } from "../../../tests/support.ts"

const size = { width: 64, height: 64 }
const alphas = (rgba: Uint8Array) => new Set(rgba.filter((_, index) => index % 4 === 3))
const solid = new Set([0, 255])
const disc = Scene.Ellipse({ width: 49, height: 49, fill: "white" })

it.effect("draws whole squares at the art resolution before enlarging the layer", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia()
    const render = Effect.fnUntraced(function* (style: Pick<Scene.Layer, "antialias" | "sampling">) {
      const Art = Video.view({
        name: "Art",
        view: (h) =>
          h.layer
            .geometry(size)
            .style({ resolution: 1 / 4, ...style })
            .children(h.ellipse.geometry({ width: 49, height: 49 }).style({ fill: "white" })),
      })
      const { scene } = yield* VideoUI.prerender(Art, {}, size)
      return yield* canvas.rgba(scene)
    })
    const smooth = yield* render({ sampling: "pixelated" })
    expect(alphas(smooth).size).toBeGreaterThan(2)
    expect(yield* render({ antialias: true, sampling: "pixelated" })).toEqual(smooth)
    const sharp = yield* render({ antialias: false, sampling: "pixelated" })
    expect(alphas(sharp)).toEqual(solid)
    for (let y = 0; y < size.height; y++) {
      for (let x = 0; x < size.width; x++) {
        const cell = (y - (y % 4)) * size.width + x - (x % 4)
        expect(sharp[(y * size.width + x) * 4 + 3]).toBe(sharp[cell * 4 + 3])
      }
    }
    expect(alphas(yield* render({ antialias: false })).size).toBeGreaterThan(2)
  }).pipe(Effect.provide(services)),
)

const Identity = Pixels.filter("Identity", { params: Schema.Struct({}), draw: () => {} })

it.effect("inherits through groups and masks and resets at each layer, including with custom filters", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia({ ...fonts, sources: [Identity] })
    const masked = Scene.Group({ mask: [disc], children: [Scene.Rect({ ...size, fill: "white" })] })
    for (const filters of [[], [Identity.with({})]]) {
      const render = (child: Scene.Group, antialias: boolean) =>
        canvas.rgba(
          Scene.Frame({ ...size, root: Scene.Group({ ...size, layer: { antialias, filters }, children: [child] }) }),
        )
      const nested = (layer: Scene.Layer) => Scene.Group({ ...size, layer, children: [masked] })
      expect(alphas(yield* render(masked, false))).toEqual(solid)
      expect(alphas(yield* render(nested({}), false)).size).toBeGreaterThan(2)
      expect(alphas(yield* render(nested({ antialias: false }), true))).toEqual(solid)
      expect(alphas(yield* render(Scene.Group({ opacity: 0.5, children: [disc] }), false))).toEqual(new Set([0, 128]))
    }
  }).pipe(Effect.provide(services)),
)

it.effect("uses the same coverage for text outlines and gradients along a stroke", () =>
  Effect.gen(function* () {
    const { canvas } = yield* skia()
    const paint = Scene.Paint.Linear({
      from: { x: 0, y: 0 },
      to: { x: "100%", y: 0 },
      stops: [
        { offset: 0, color: "red" },
        { offset: 1, color: "blue" },
      ],
    })
    const Art = Video.view({
      name: "Ink",
      view: (h) =>
        h.group(
          h.label.style({ fontSize: 24, fill: "white" }).children("O"),
          h.path.source("M4 30L60 58").style({ stroke: { paint, paintSpace: "stroke", width: 5 } }),
        ),
    })
    const { scene } = yield* VideoUI.prerender(Art, {}, size)
    expect(scene.root.children).toHaveLength(2)
    for (const child of scene.root.children) {
      const render = (antialias: boolean) =>
        canvas.rgba(Scene.Frame({ ...size, root: Scene.Group({ ...size, layer: { antialias }, children: [child] }) }))
      expect(alphas(yield* render(true)).size).toBeGreaterThan(2)
      expect(alphas(yield* render(false))).toEqual(solid)
    }
  }).pipe(Effect.provide(services)),
)
