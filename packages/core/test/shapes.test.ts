import { expect, it } from "@effect/vitest"
import { Effect, Schema, Tracer } from "effect"
import { Filters, Pixels, Assets, type Rasterizer, Scene, Video, VideoUI } from "corte-video"
import { expectTypeOf } from "vitest"
import { fonts, services, skia } from "../../../tests/support.ts"

const viewport = { width: 180, height: 100 }
const nested = "M64 10H106V50H64Z M76 22H94V38H76Z"

const Shapes = Video.view({
  name: "Shapes",
  props: Schema.Struct({}),
  view: (h) =>
    h.group(
      h.rect
        .key("outline")
        .geometry({ at: { x: 10, y: 10 }, width: 44, height: 38 })
        .style({ stroke: { paint: "#FF0000", width: 4 }, radius: { x: 16, y: 6 } }),
      h.ellipse
        .geometry({ at: { x: 33, y: 75 }, anchor: "center", width: 40, height: 26 })
        .style({
          fill: "#00FF00",
          fillOpacity: 0.5,
          opacity: 0.5,
          stroke: { paint: "#0000FF", width: 8, opacity: 0.75 },
        }),
      h.path.source(nested).style({ fill: "#FF0000", fillRule: "evenodd" }),
      h.group.geometry({ at: { x: 50, y: 0 } }).children(h.path.d(nested).style({ fill: "#FF0000" })),
      h.path
        .source("M60 80H155")
        .style({
          stroke: {
            paint: "#FFFFFF",
            width: 4,
            cap: "butt",
            join: "miter",
            miterLimit: 2,
            dash: Array.from([10, 10]),
            dashOffset: 2,
          },
        }),
      h.rect.geometry({ at: { x: 0, y: 0 }, ...viewport }),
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
const box = { at: { x: 0, y: 0 }, width: 10, height: 10 }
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
    // A rect, an ellipse and a label draw as they are: their size comes from where they're laid out.
    expectTypeOf(h.rect).toExtend<Video.Content>()
    expectTypeOf(h.ellipse).toExtend<Video.Content>()
    expectTypeOf(h.label.children("text")).toExtend<Video.Content>()
    expectTypeOf(h.rect.key("a").style({ fill: "#FFFFFF" }).geometry(box)).toExtend<Video.Content>()
    expectTypeOf(h.rect.key("a").style({ fill: "#FFFFFF", opacity: 0.5 }).geometry(box)).toExtend<Video.Content>()

    // A path needs its outline, and the others what they show.
    expectTypeOf(h.path).not.toExtend<Video.Content>()
    expectTypeOf(h.path.style({ fill: "#FFFFFF" }).geometry(box)).not.toExtend<Video.Content>()
    const fitted = h.path.style({ fill: "#FFFFFF" }).geometry(box).id("outline")
    const fromSource = fitted.source(nested)
    const fromD = fitted.d(nested)
    expectTypeOf(fromSource).toExtend<Video.Content>()
    expectTypeOf(fromD).toEqualTypeOf(fromSource)
    expect(fromSource.elementProps).toEqual(fromD.elementProps)
    expect(fitted.source("M 0 0 L 10 10").d(nested).elementProps).toEqual(fromSource.elementProps)
    expect(fitted.d("M 0 0 L 10 10").source(nested).elementProps).toEqual(fromSource.elementProps)
    expectTypeOf(h.image.geometry(box)).not.toExtend<Video.Content>()
    expectTypeOf(h.image.geometry(box).source(picture)).toExtend<Video.Content>()
    expectTypeOf(h.video.source(clip).geometry(box)).not.toExtend<Video.Content>()
    expectTypeOf(h.video.time(1).geometry(box).source(clip)).toExtend<Video.Content>()
    expectTypeOf(h.pixels.geometry(box)).not.toExtend<Video.Content>()
    const rings = Pixels.source("rings", { params: Schema.Int, draw: () => {} })
    expectTypeOf(h.pixels.geometry(box).source(rings.with(0))).toExtend<Video.Content>()
    const screen = Video.texture({ width: 4, height: 4 }, h.rect)
    expectTypeOf(screen).not.toExtend<Video.Content>()
  }),
)

it.effect("takes geometry and style as the Scene schemas check them", () =>
  withH((h) => {
    // Every node takes the same geometry: where it is and how big, pinned at a point or aligned.
    expectTypeOf<Parameters<Video.H["rect"]["geometry"]>[0]>().toEqualTypeOf<
      Parameters<Video.H["image"]["geometry"]>[0]
    >()
    h.rect.geometry({ at: { x: 10, y: 10 }, anchor: "center", width: "50%", height: 40 })
    h.rect.geometry({ align: "center", width: 40, height: 40 })
    h.rect.geometry({ grow: 1, minWidth: 20 })
    expectTypeOf<Parameters<Video.H["path"]["style"]>[0]>().toHaveProperty("fillRule")
    expectTypeOf<Parameters<Video.H["rect"]["style"]>[0]>().not.toHaveProperty("fillRule")
    expectTypeOf<Parameters<Video.H["rect"]["style"]>[0]>().toHaveProperty("radius")
    expectTypeOf<Scene.Geometry & Scene.ShapeStyle>().toExtend<Omit<Scene.Rect, "_tag">>()
    expectTypeOf<Scene.Geometry & Scene.PathStyle & { d: string }>().toExtend<Omit<Scene.Path, "_tag">>()
    // A rect holds no children.
    expectTypeOf(h.rect.geometry(box)).not.toHaveProperty("children")

    const rejected = [
      // @ts-expect-error a fill is style, not geometry
      () => h.rect.geometry({ ...box, fill: "#FFFFFF" }),
      // @ts-expect-error a node is placed in its own box, not by its corner's x and y
      () => h.rect.geometry({ x: 0, y: 0, width: 10, height: 10 }),
      // @ts-expect-error pinned at a point or aligned in its parent, not both
      () => h.rect.geometry({ at: { x: 0, y: 0 }, align: "center" }),
      // @ts-expect-error a path has to have its outline to be drawn
      () => h.group(h.path.style({ fill: "#FFFFFF" })),
      // @ts-expect-error text goes inside a label, not in a group
      () => h.group("bare"),
    ]
    expect(rejected).toHaveLength(5)
  }),
)

it.effect("sets the same paint in any order, and unsets a key with undefined", () =>
  Effect.gen(function* () {
    const ring = { paint: "#FF0000", width: 2 }
    const Ordered = Video.view({
      name: "Ordered",
      props: Schema.Struct({}),
      view: (h) => {
        const first = h.rect.key("a").style({ fill: "#FFFFFF" }).geometry(box)
        const last = h.rect.geometry(box).style({ fill: "#FFFFFF", stroke: ring }).key("b").style({ stroke: undefined })
        expect(first.elementKey).toBe("a")
        expect(last.elementKey).toBe("b")
        // The paint keeps the key too, so the frame names the node by it.
        expect(first.elementProps["paint"]).toEqual({ ...Object(last.elementProps["paint"]), key: "a" })
        return h.group(
          first,
          last,
          h.rect.geometry(box).style({ radius: 4 }).style({ stroke: ring, radius: undefined }),
        )
      },
    })
    const { scene } = yield* VideoUI.prerender(Ordered, {}, viewport)
    expect(scene.root.children).toEqual([
      Scene.Rect({ ...box, key: "a", fill: "#FFFFFF" }),
      Scene.Rect({ ...box, key: "b", fill: "#FFFFFF" }),
      Scene.Rect({ ...box, stroke: ring }),
    ])
  }),
)

it.effect("draws text without a style as CSS does, 16 pixels and black", () =>
  Effect.gen(function* () {
    const Plain = Video.view({
      name: "Plain",
      props: Schema.Struct({}),
      view: (h) => h.label.geometry({ at: { x: 4, y: 20 }, anchor: { y: "baseline" } }).children("Plain"),
    })
    const { scene } = yield* VideoUI.prerender(Plain, {}, viewport)
    expect(scene.root.children).toEqual([
      Scene.Text({ at: { x: 4, y: 20 }, anchor: { y: "baseline" }, fontSize: 16, fill: "#000000", text: "Plain" }),
    ])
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

it.effect("renders the shared shape paint and both path fill rules", () =>
  Effect.gen(function* () {
    const { scene } = yield* prerender()
    const { canvas } = yield* skia()
    yield* checkPixels(canvas, scene)
  }).pipe(Effect.provide(services)),
)

it.effect("prepares moving artwork once and writes SVG only for an explicit vector export", () =>
  Effect.gen(function* () {
    const spans: Array<Tracer.NativeSpan> = []
    const names = () => spans.map((span) => span.name)
    const tracer = Tracer.make({
      span: (options) => {
        const span = new Tracer.NativeSpan(options)
        spans.push(span)
        return span
      },
    })
    const logo = Assets.image("Logo", new URL("../../../tests/fixtures/logo.svg", import.meta.url))
    const { canvas } = yield* skia({ ...fonts, images: [logo] }).pipe(Effect.withTracer(tracer))
    const frame = (x: number) =>
      Scene.Frame({
        width: 1920,
        height: 1080,
        root: Scene.Group({
          children: [
            Scene.Group({
              layer: { filters: [Filters.Grain.with({ amount: 0.2, seed: 7 })] },
              children: [Scene.Rect({ at: { x: 0, y: 0 }, width: 32, height: 32, fill: "#808080" })],
            }),
            Scene.Text({ at: { x: 0, y: 50 }, text: "Skia", fontSize: 18, fill: "#ffffff" }),
            Scene.Image({ at: { x, y: 15 }, asset: Scene.AssetId.make("Logo"), width: 60, height: 30 }),
          ],
        }),
      })
    const first = frame(20)
    const moved = frame(110)
    const initial = yield* canvas.rgba(first).pipe(Effect.withTracer(tracer))
    const after = yield* canvas.rgba(moved).pipe(Effect.withTracer(tracer))
    const png = yield* canvas.png(moved).pipe(Effect.withTracer(tracer))
    expect([...png.subarray(0, 4)]).toEqual([137, 80, 78, 71])
    const alpha = (bytes: Uint8Array, x: number, y: number) => bytes[(y * first.width + x) * 4 + 3]
    expect(alpha(initial, 4, 4)).toBe(255)
    expect(alpha(initial, 50, 30)).toBeGreaterThan(0)
    expect(alpha(after, 50, 30)).toBe(0)
    expect(alpha(after, 140, 30)).toBe(alpha(initial, 50, 30))
    expect(names().filter((name) => name === "Skia.prepareVector")).toHaveLength(1)
    expect(names().filter((name) => name === "Rasterizer.draw")).toHaveLength(3)
    expect(spans.find((span) => span.name === "Rasterizer.draw")?.attributes.get("corte.layer.pixels")).toEqual([1024])
  }).pipe(Effect.provide(services)),
)

const photoInput = Pixels.input.picture("photo")
const depthInput = Pixels.input.picture("depth")

it.effect("checks the declared inputs and keeps the pixels builder after source", () =>
  withH((h) => {
    const matte = Pixels.source("Matte", {
      params: Schema.Struct({}),
      sksl: Pixels.sksl`half4 main(float2 p) {return ${photoInput.sample}(p/canvasSize) * ${depthInput.sample}(p/canvasSize).a;}`,
    })
    const photo = h.rect
    const depth = Video.texture({ width: 10, height: 10 }, [h.rect, h.ellipse])
    const call = matte.with({ photo, depth })
    const shot = h.pixels.geometry(box).key("stable").source(call).style({ resolution: 0.5 })
    expectTypeOf(shot).toExtend<Video.Content>()
    const dynamic = Pixels.source("Dynamic", { params: Schema.Struct({}), draw: () => {} })
    interface Panels {
      readonly art: Video.Texture
    }
    const panels: Panels = { art: depth }
    expectTypeOf(h.pixels.source(dynamic.with({}), panels)).toExtend<Video.Content>()
    const invalid = (
      input:
        | { photo: typeof photo; depth: typeof depth }
        | { photo: typeof photo; depth: typeof depth; extra: typeof photo },
    ) => {
      // @ts-expect-error both inputs required
      matte.with({})
      // @ts-expect-error depth required
      matte.with({ photo })
      // @ts-expect-error a spare name in either branch is an error
      matte.with(input)
      // @ts-expect-error text must be in a label
      matte.with({ photo: "hello", depth })
      // @ts-expect-error pass the view itself
      matte.with({ photo: { children: photo }, depth })
      expectTypeOf(shot).not.toHaveProperty("source")
      expectTypeOf(shot).not.toHaveProperty("children")
      // @ts-expect-error a fixed list cannot be widened to an unchecked dynamic call
      const wide: Pixels.SourceCall<string> = call
      return wide
    }
    expect(invalid).toBeDefined()
  }),
)
