import { BunServices } from "@effect/platform-bun"
import { Html, HtmlServer } from "@effect/ui/html"
import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { existsSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { Rasterizer, Scene, Skia, Video, VideoUI } from "corte"
import { expectTypeOf } from "vitest"
import { SceneSvg } from "../apps/docs/src/player/SceneSvg.ts"
import { resvg } from "./support.ts"

const viewport = { width: 180, height: 100 }
const nested = "M64 10H106V50H64Z M76 22H94V38H76Z"

const Shapes = Video.view({
  name: "Shapes",
  props: Schema.Struct({}),
  view: (h) => h.group(
    h.rect.key("outline").geometry({ x: 10, y: 10, width: 44, height: 38, radius: 16, radiusY: 6 })
      .style({ stroke: { color: "#FF0000", width: 4 } }),
    h.ellipse.geometry({ cx: 33, cy: 75, rx: 20, ry: 13 }).style({
      fill: "#00FF00", fillOpacity: 0.5, opacity: 0.5,
      stroke: { color: "#0000FF", width: 8, opacity: 0.75 },
    }),
    h.path.geometry({ d: nested }).style({ fill: "#FF0000", fillRule: "evenodd" }),
    h.group.translateBy({ x: 50, y: 0 }).children(h.path.paint({ d: nested, fill: "#FF0000" })),
    h.path.paint({
      d: "M60 80H155",
      stroke: { color: "#FFFFFF", width: 4, cap: "butt", join: "miter", miterLimit: 2, dash: Array.from([10, 10]), dashOffset: 2 },
    }),
    h.rect.geometry({ x: 0, y: 0, ...viewport }),
  ),
})

const prerender = () => VideoUI.prerender(Shapes, {}, viewport)

const checkPixels = (canvas: Rasterizer.Canvas, scene: Scene.Frame) =>
  Effect.gen(function* () {
    const pixels = yield* canvas.rgba(scene)
    const at = (x: number, y: number) => [...pixels.subarray((y * viewport.width + x) * 4, (y * viewport.width + x) * 4 + 4)]
    const clear = [0, 0, 0, 0]
    const red = [255, 0, 0, 255]
    expect(at(10, 26)).toEqual(red)
    expect(at(32, 10)).toEqual(red)
    expect(at(10, 10)).toEqual(clear)
    expect(at(32, 26)).toEqual(clear)
    expect(at(33, 75)[3]).toBe(64)
    expect(at(55, 75)[3]).toBe(96)
    expect(at(70, 30)).toEqual(red)
    expect(at(85, 30)).toEqual(clear)
    expect(at(135, 30)).toEqual(red)
    expect(at(62, 80)).toEqual([255, 255, 255, 255])
    expect(at(72, 80)).toEqual(clear)
  })

it("requires a complete shape before it can be used as video content", () => {
  expectTypeOf<Video.H["rect"]>().not.toExtend<Video.Content>()
  expectTypeOf<Video.H["ellipse"]>().not.toExtend<Video.Content>()
  expectTypeOf<Video.H["path"]>().not.toExtend<Video.Content>()
  expectTypeOf<ReturnType<Video.H["rect"]["key"]>>().not.toExtend<Video.Content>()
  expectTypeOf<Video.H["rect"]["geometry"]>().parameter(0).toEqualTypeOf<{
    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number
    readonly radius?: number
    readonly radiusY?: number
  }>()
  expectTypeOf<Video.H["ellipse"]["geometry"]>().parameter(0).toEqualTypeOf<{
    readonly cx: number
    readonly cy: number
    readonly rx: number
    readonly ry: number
  }>()
  expectTypeOf<Video.H["path"]["geometry"]>().parameter(0).toEqualTypeOf<{ readonly d: string }>()
  expectTypeOf<ReturnType<Video.H["rect"]["geometry"]>["style"]>().parameter(0).toEqualTypeOf<Scene.ShapePaint>()
  expectTypeOf<ReturnType<Video.H["path"]["geometry"]>["style"]>().parameter(0).toHaveProperty("fillRule")
  expectTypeOf<ReturnType<Video.H["rect"]["geometry"]>>().toExtend<Video.Content>()
  expectTypeOf<ReturnType<Video.H["rect"]["geometry"]>>().not.toExtend<{ children(...children: Array<Video.Content>): unknown }>()
  expectTypeOf<Video.H["rect"]["paint"]>().parameter(0).toEqualTypeOf<Scene.RectPaint>()
  expectTypeOf<Video.H["ellipse"]["paint"]>().parameter(0).toEqualTypeOf<Scene.EllipsePaint>()
  expectTypeOf<Video.H["path"]["paint"]>().parameter(0).toEqualTypeOf<Scene.PathPaint>()
  expectTypeOf<ReturnType<Video.H["rect"]["paint"]>>().toExtend<Video.Content>()
  expectTypeOf<ReturnType<Video.H["rect"]["paint"]>>().not.toExtend<{ attrs(values: Record<string, string>): unknown }>()
  expectTypeOf<ReturnType<Video.H["rect"]["paint"]>>().not.toHaveProperty("prop")
  expectTypeOf<ReturnType<Video.H["rect"]["paint"]>>().not.toHaveProperty("on")
  expectTypeOf<{ x: number; y: number; height: number }>().not.toExtend<Scene.RectPaint>()
  expectTypeOf<{ cx: number; cy: number; rx: number }>().not.toExtend<Scene.EllipsePaint>()
  expectTypeOf<{ fill: Scene.Fill }>().not.toExtend<Scene.PathPaint>()
})

it.effect("keeps the element key and does not change geometry when styling a shape", () =>
  Effect.gen(function* () {
    const box = { x: 0, y: 0, width: 1, height: 1 }
    const Keyed = Video.view({
      name: "Keyed",
      props: Schema.Struct({}),
      view: (h) => {
        const rect = h.rect.key("outline").geometry(box)
        const styled = rect.style({ fill: "#FFFFFF" })
        const unkeyed = h.rect.geometry(box)
        expect(rect.elementKey).toBe("outline")
        expect(rect.props["paint"]).toEqual(box)
        expect(styled.elementKey).toBe("outline")
        expect(unkeyed.elementKey).toBeUndefined()
        return h.group(styled, unkeyed)
      },
    })
    const { scene } = yield* VideoUI.prerender(Keyed, {}, viewport)
    expect(scene.root.children).toEqual([Scene.rect({ ...box, fill: "#FFFFFF" }), Scene.rect(box)])
  }))

it("accepts compact SVG path syntax and rejects malformed geometry at decode time", () => {
  const decode = Schema.decodeUnknownExit(Scene.PathData)
  expect(decode("m.5+.6 10,10a4 5 0 0110 20z M1e+2-1e-2h4v5c1 2 3 4 5 6s3 2 1 0q1 2 3 4t5 6")).toMatchObject({ _tag: "Success" })
  for (const path of [" ", "L0 0", "M0", "M0 0L", "M0,,0", "M0 0H1,", "M0 0Z1", "M0 0A4 5 0 2 1 10 20", "M1e999 0"]) {
    expect(decode(path)._tag, path).toBe("Failure")
  }
})

it.effect("renders the shared shape paint and both path fill rules with resvg", () =>
  Effect.gen(function* () {
    const { scene } = yield* prerender()
    const { canvas } = yield* resvg()
    yield* checkPixels(canvas, scene)
  }).pipe(Effect.provide(BunServices.layer)))

const skiaBuild = process.platform === "darwin" && process.arch === "arm64" &&
  existsSync(fileURLToPath(new URL("../packages/skia-darwin-arm64/corte_skia.node", import.meta.url)))

it.effect.skipIf(!skiaBuild)("renders the shared shape paint and both path fill rules with Skia", () =>
  Effect.gen(function* () {
    const { scene } = yield* prerender()
    const { loaded } = yield* resvg()
    const skia = yield* Rasterizer.Rasterizer.pipe(Effect.provide(Skia.layer))
    yield* checkPixels(yield* skia.prepare(loaded), scene)
  }).pipe(Effect.provide(BunServices.layer)))

it.effect("writes shape paint to the export SVG and to the browser preview", () =>
  Effect.gen(function* () {
    const { scene } = yield* prerender()
    const { look } = yield* resvg()
    const { svg } = yield* look(scene)
    const Preview = Html.component({ name: "Preview", props: Schema.Struct({}), model: Schema.Struct({}), message: Schema.Never }).make({
      init: () => ({}),
      update: {},
      view: (h) => SceneSvg(h, scene, "preview"),
    })
    const { html } = yield* HtmlServer.renderToHtml(Preview, {}, { static: true })
    for (const output of [svg, html]) {
      for (const attribute of [
        'rx="16"', 'ry="6"', 'fill="none"', 'fill-opacity="0.5"', 'fill-rule="evenodd"',
        'stroke-opacity="0.75"', 'stroke-linecap="butt"', 'stroke-linejoin="miter"',
        'stroke-miterlimit="2"', 'stroke-dasharray="10 10"', 'stroke-dashoffset="2"',
      ]) expect(output).toContain(attribute)
    }
  }).pipe(Effect.provide(BunServices.layer)))
