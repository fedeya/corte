import { BunServices } from "@effect/platform-bun"
import { Html, HtmlServer } from "effect/ui/html"
import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { existsSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { Assets, Rasterizer, Scene, Skia, Video, VideoUI } from "corte"
import { expectTypeOf } from "vitest"
import { SceneSvg } from "../apps/docs/src/player/SceneSvg.ts"
import { resvg } from "./support.ts"

const viewport = { width: 180, height: 100 }
const nested = "M64 10H106V50H64Z M76 22H94V38H76Z"

const Shapes = Video.view({
  name: "Shapes",
  props: Schema.Struct({}),
  view: (h) =>
    h.group(
      h.rect
        .key("outline")
        .geometry({ x: 10, y: 10, width: 44, height: 38, radius: 16, radiusY: 6 })
        .style({ stroke: { color: "#FF0000", width: 4 } }),
      h.ellipse
        .geometry({ cx: 33, cy: 75, rx: 20, ry: 13 })
        .style({
          fill: "#00FF00",
          fillOpacity: 0.5,
          opacity: 0.5,
          stroke: { color: "#0000FF", width: 8, opacity: 0.75 },
        }),
      h.path.geometry({ d: nested }).style({ fill: "#FF0000", fillRule: "evenodd" }),
      h.group.translateBy({ x: 50, y: 0 }).children(h.path.geometry({ d: nested }).style({ fill: "#FF0000" })),
      h.path
        .geometry({ d: "M60 80H155" })
        .style({
          stroke: {
            color: "#FFFFFF",
            width: 4,
            cap: "butt",
            join: "miter",
            miterLimit: 2,
            dash: Array.from([10, 10]),
            dashOffset: 2,
          },
        }),
      h.rect.geometry({ x: 0, y: 0, ...viewport }),
    ),
})

const prerender = () => VideoUI.prerender(Shapes, {}, viewport)

const checkPixels = (canvas: Rasterizer.Canvas, scene: Scene.Frame) =>
  Effect.gen(function* () {
    const pixels = yield* canvas.rgba(scene)
    const at = (x: number, y: number) => [
      ...pixels.subarray((y * viewport.width + x) * 4, (y * viewport.width + x) * 4 + 4),
    ]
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

// What a tag can't draw without, the compiler asks for: a view that leaves it out doesn't compile.
const box = { x: 0, y: 0, width: 10, height: 10 }
const picture = Assets.image("still", "still.png")
const clip = Assets.video("clip", "clip.mp4")

/** Runs `check` with the `h` a view is given. */
const withH = (check: (h: Video.H) => void) =>
  VideoUI.prerender(
    Video.view({ name: "Check", props: Schema.Struct({}), view: (h) => (check(h), h.group()) }),
    {},
    viewport,
  )

it.effect("asks for what each element can't draw without, in any order", () =>
  withH((h) => {
    expectTypeOf(h.rect).not.toExtend<Video.Content>()
    expectTypeOf(h.ellipse).not.toExtend<Video.Content>()
    expectTypeOf(h.path).not.toExtend<Video.Content>()
    expectTypeOf(h.label).not.toExtend<Video.Content>()
    expectTypeOf(h.rect.key("a").style({ fill: "#FFFFFF" })).not.toExtend<Video.Content>()
    expectTypeOf(h.rect.geometry(box)).toExtend<Video.Content>()
    expectTypeOf(h.rect.key("a").style({ fill: "#FFFFFF" }).geometry(box)).toExtend<Video.Content>()
    expectTypeOf(
      h.rect.geometry(box).key("a").style({ fill: "#FFFFFF" }).style({ opacity: 0.5 }),
    ).toExtend<Video.Content>()
    expectTypeOf(h.label.geometry({ x: 0, y: 0 }).children("text")).toExtend<Video.Content>()

    expectTypeOf(h.image.source(picture)).not.toExtend<Video.Content>()
    expectTypeOf(h.image.geometry(box)).not.toExtend<Video.Content>()
    expectTypeOf(h.image.geometry(box).source(picture)).toExtend<Video.Content>()
    expectTypeOf(h.video.source(clip).geometry(box)).not.toExtend<Video.Content>()
    expectTypeOf(h.video.time(1).geometry(box).source(clip)).toExtend<Video.Content>()
    expectTypeOf(h.pixels.geometry(box)).not.toExtend<Video.Content>()
    expectTypeOf(h.pixels.geometry(box).source({ source: "rings" })).toExtend<Video.Content>()
    expectTypeOf(h.texture.name("screen")).not.toExtend<Video.Content>()
    expectTypeOf(h.texture.name("screen").geometry({ width: 4, height: 4 })).toExtend<Video.Content>()
  }),
)

it.effect("takes geometry and style as the Scene schemas check them", () =>
  withH((h) => {
    expectTypeOf<Parameters<Video.H["rect"]["geometry"]>[0]>().toEqualTypeOf<{
      readonly x: number
      readonly y: number
      readonly width: number
      readonly height: number
      readonly radius?: number | undefined
      readonly radiusY?: number | undefined
    }>()
    expectTypeOf<Parameters<Video.H["ellipse"]["geometry"]>[0]>().toEqualTypeOf<{
      readonly cx: number
      readonly cy: number
      readonly rx: number
      readonly ry: number
    }>()
    expectTypeOf<Parameters<Video.H["path"]["geometry"]>[0]>().toEqualTypeOf<{ readonly d: string }>()
    expectTypeOf<Parameters<Video.H["path"]["style"]>[0]>().toHaveProperty("fillRule")
    expectTypeOf<Parameters<Video.H["rect"]["style"]>[0]>().not.toHaveProperty("fillRule")
    expectTypeOf<Scene.RectGeometry & Scene.ShapeStyle>().toExtend<Scene.RectPaint>()
    expectTypeOf<Scene.PathGeometry & Scene.PathStyle>().toExtend<Scene.PathPaint>()
    expectTypeOf<{ x: number; y: number; height: number }>().not.toExtend<Scene.RectGeometry>()
    // A rect holds no children.
    expectTypeOf(h.rect.geometry(box)).not.toHaveProperty("children")

    const rejected = [
      // @ts-expect-error a fill is style, not geometry
      () => h.rect.geometry({ ...box, fill: "#FFFFFF" }),
      // @ts-expect-error a rect has to have its geometry to be drawn
      () => h.group(h.rect.style({ fill: "#FFFFFF" })),
      // @ts-expect-error text goes inside a label, not in a group
      () => h.group("bare"),
    ]
    expect(rejected).toHaveLength(3)
  }),
)

it.effect("sets the same paint in any order, and unsets a key with undefined", () =>
  Effect.gen(function* () {
    const ring = { color: "#FF0000", width: 2 }
    const Ordered = Video.view({
      name: "Ordered",
      props: Schema.Struct({}),
      view: (h) => {
        const first = h.rect.key("a").style({ fill: "#FFFFFF" }).geometry(box)
        const last = h.rect.geometry(box).style({ fill: "#FFFFFF", stroke: ring }).key("b").style({ stroke: undefined })
        expect(first.elementKey).toBe("a")
        expect(last.elementKey).toBe("b")
        expect(first.elementProps["paint"]).toEqual(last.elementProps["paint"])
        return h.group(
          first,
          last,
          h.rect
            .geometry({ ...box, radius: 4 })
            .geometry({ ...box, radius: undefined })
            .style({ stroke: ring }),
        )
      },
    })
    const { scene } = yield* VideoUI.prerender(Ordered, {}, viewport)
    expect(scene.root.children).toEqual([
      Scene.rect({ ...box, fill: "#FFFFFF" }),
      Scene.rect({ ...box, fill: "#FFFFFF" }),
      Scene.rect({ ...box, stroke: ring }),
    ])
  }),
)

it.effect("draws text without a style as CSS does, 16 pixels and black", () =>
  Effect.gen(function* () {
    const Plain = Video.view({
      name: "Plain",
      props: Schema.Struct({}),
      view: (h) => h.label.geometry({ x: 4, y: 20 }).children("Plain"),
    })
    const { scene } = yield* VideoUI.prerender(Plain, {}, viewport)
    expect(scene.root.children).toEqual([Scene.text({ x: 4, y: 20, fontSize: 16, fill: "#000000" }, "Plain")])
  }),
)

it.effect("rejects text in a group when the view runs, as when it compiles", () =>
  Effect.gen(function* () {
    // What it draws needs nothing, so its requirements are spelled out: the bare text below has none
    // to infer them from.
    const Bare = Video.view<"Bare", Record<never, never>, Record<never, never>, never>({
      name: "Bare",
      props: Schema.Struct({}),
      // @ts-expect-error text goes inside a label
      view: (h) => h.group("bare"),
    })
    const failure = yield* Effect.flip(VideoUI.prerender(Bare, {}, viewport))
    expect(failure.message).toContain("can't hold text")
  }),
)

it("accepts compact SVG path syntax and rejects malformed geometry at decode time", () => {
  const decode = Schema.decodeUnknownExit(Scene.PathData)
  expect(decode("m.5+.6 10,10a4 5 0 0110 20z M1e+2-1e-2h4v5c1 2 3 4 5 6s3 2 1 0q1 2 3 4t5 6")).toMatchObject({
    _tag: "Success",
  })
  for (const path of [" ", "L0 0", "M0", "M0 0L", "M0,,0", "M0 0H1,", "M0 0Z1", "M0 0A4 5 0 2 1 10 20", "M1e999 0"]) {
    expect(decode(path)._tag, path).toBe("Failure")
  }
})

it.effect("renders the shared shape paint and both path fill rules with resvg", () =>
  Effect.gen(function* () {
    const { scene } = yield* prerender()
    const { canvas } = yield* resvg()
    yield* checkPixels(canvas, scene)
  }).pipe(Effect.provide(BunServices.layer)),
)

const skiaBuild =
  process.platform === "darwin" &&
  process.arch === "arm64" &&
  existsSync(fileURLToPath(new URL("../packages/skia-darwin-arm64/corte_skia.node", import.meta.url)))

it.effect.skipIf(!skiaBuild)("renders the shared shape paint and both path fill rules with Skia", () =>
  Effect.gen(function* () {
    const { scene } = yield* prerender()
    const { loaded } = yield* resvg()
    const skia = yield* Rasterizer.Rasterizer.pipe(Effect.provide(Skia.layer))
    yield* checkPixels(yield* skia.prepare(loaded), scene)
  }).pipe(Effect.provide(BunServices.layer)),
)

it.effect("writes shape paint to the export SVG and to the browser preview", () =>
  Effect.gen(function* () {
    const { scene } = yield* prerender()
    const { look } = yield* resvg()
    const { svg } = yield* look(scene)
    const Preview = Html.component({
      name: "Preview",
      props: Schema.Struct({}),
      model: Schema.Struct({}),
      message: Schema.Never,
    }).make({ init: () => ({}), update: {}, view: (h) => SceneSvg(h, scene, "preview") })
    const { html } = yield* HtmlServer.renderToHtml(Preview, {}, { static: true })
    for (const output of [svg, html]) {
      for (const attribute of [
        'rx="16"',
        'ry="6"',
        'fill="none"',
        'fill-opacity="0.5"',
        'fill-rule="evenodd"',
        'stroke-opacity="0.75"',
        'stroke-linecap="butt"',
        'stroke-linejoin="miter"',
        'stroke-miterlimit="2"',
        'stroke-dasharray="10 10"',
        'stroke-dashoffset="2"',
      ]) {
        expect(output).toContain(attribute)
      }
    }
  }).pipe(Effect.provide(BunServices.layer)),
)
