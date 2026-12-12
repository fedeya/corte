import { expect, it } from "@effect/vitest"
import { Duration, Effect, Schema, Tracer } from "effect"
import { Film, Moment, Video, VideoUI } from "corte-video"
import { Inter, Mono, services, skia, skiaOver } from "../../../tests/support.ts"

const viewport = { width: 48, height: 24 }
const fps = 30
const timeAt = (frame: number) => Video.makeNow({ age: frame / fps, length: Duration.seconds(10 / fps), fps })
const rgbaAt = (pixels: Uint8Array, x: number, y: number) => {
  const offset = (y * viewport.width + x) * 4
  return [...pixels.subarray(offset, offset + 4)]
}

const Track = Video.view({
  name: "Track",
  props: Schema.Struct({ x: Schema.Finite }),
  reads: { time: Video.Time },
  view: (h) =>
    h.rect
      .geometry({ at: { x: h.props.x, y: 2 }, width: 12, height: 8 })
      .style({ fill: Video.frame(h.reads.time) < 2 ? "#FF0000" : "#0000FF" }),
})

const Passing = Video.view({
  name: "Passing",
  props: Schema.Struct({ open: Schema.Finite, samples: Schema.Finite }),
  view: (h) =>
    h.group(
      Video.shutter(h, h.props, (now) => Track(h, { props: { x: Video.frame(now) * 8 } })),
      h.rect.geometry({ at: { x: 36, y: 2 }, width: 8, height: 8 }).style({ fill: "#FFFFFF" }),
    ),
})

it.effect("averages independent sample times as linear light and leaves siblings sharp", () =>
  Effect.gen(function* () {
    const { look } = yield* skia()
    const { scene } = yield* VideoUI.prerender(Passing, { open: 1, samples: 2 }, viewport, {
      shared: [[Video.Time, timeAt(2)]],
    })
    const picture = yield* look(scene)
    expect(rgbaAt(picture.pixels, 15, 4)).toEqual([255, 0, 0, 128])
    expect(rgbaAt(picture.pixels, 20, 4)).toEqual([188, 0, 188, 255])
    expect(rgbaAt(picture.pixels, 28, 4)).toEqual([0, 0, 255, 128])
    expect(rgbaAt(picture.pixels, 38, 4)).toEqual([255, 255, 255, 255])
  }).pipe(Effect.provide(services)),
)

it.effect("draws at the center for zero exposure or one sample, and fails invalid settings as frame errors", () =>
  Effect.gen(function* () {
    const normal = { shared: [[Video.Time, timeAt(2)]] } as const
    for (const settings of [
      { open: 0, samples: 8 },
      { open: 1, samples: 1 },
    ]) {
      const { scene } = yield* VideoUI.prerender(Passing, settings, viewport, normal)
      expect(scene.root.children[0]).toMatchObject({
        children: [{ children: [{ _tag: "Rect", at: { x: 16 }, fill: "#0000FF" }] }],
      })
    }
    for (const settings of [
      { open: 1.5, samples: 8 },
      { open: 0.5, samples: 1.5 },
      { open: 0.5, samples: 65 },
    ]) {
      const error = yield* Effect.flip(VideoUI.prerender(Passing, settings, viewport, normal))
      expect(error).toMatchObject({ _tag: "SceneTreeError" })
      expect(error.message).toMatch(/open|samples/)
    }
  }),
)

const Pair = Video.view({
  name: "Pair",
  props: Schema.Struct({ samples: Schema.Finite }),
  view: (h) =>
    h.group.row().children(
      Video.shutter(h, { ...h.props, key: "small", geometry: { width: 20, height: 12 } }, () =>
        h.rect.geometry({ align: "end", width: 6, height: 4 }).style({ fill: "#FF0000" }),
      ),
      Video.shutter(h, { ...h.props, key: "large", geometry: { width: 24, height: 24 } }, () =>
        h.rect.geometry({ width: "fill", height: "fill" }).style({ fill: "#0000FF" }),
      ),
    ),
})

it.effect("places each shutter once and keeps its layout when the sample count changes", () =>
  Effect.gen(function* () {
    const normal = { shared: [[Video.Time, timeAt(2)]] } as const
    const { look } = yield* skia()
    const single = yield* VideoUI.prerender(Pair, { samples: 1 }, viewport, normal)
    const many = yield* VideoUI.prerender(Pair, { samples: 8 }, viewport, normal)
    const still = yield* look(single.scene)
    expect(rgbaAt(still.pixels, 18, 9)).toEqual([255, 0, 0, 255])
    expect(rgbaAt(still.pixels, 20, 23)).toEqual([0, 0, 255, 255])
    expect((yield* look(many.scene)).pixels).toEqual(still.pixels)
  }).pipe(Effect.provide(services)),
)

it.effect("keeps samples before a retimed window's fractional end", () =>
  Effect.gen(function* () {
    const close = timeAt(1).at
    const Retime = Video.view({
      name: "Retime",
      view: (h) =>
        Video.at(h, { now: { ...timeAt(1.7), at: timeAt(0.95).at } }, () =>
          Video.during(h, { end: close }, () =>
            Video.shutter(h, { open: 1, samples: 4 }, (now) =>
              h.label.children(now.at.flicks < close.flicks && Video.frame(now) < 1.75 ? "inside" : "outside"),
            ),
          ),
        ),
    })
    const { scene } = yield* VideoUI.prerender(Retime, {}, viewport)
    expect(scene.root.children).toHaveLength(4)
    for (const sample of scene.root.children) expect(sample).toMatchObject({ children: [{ text: "inside" }] })
  }),
)

const Red = Video.view({ name: "Red", view: (h) => h.group.style({ fill: "#FF0000" }).children() })
const Incoming = Video.view({
  name: "Incoming",
  view: (h) =>
    Video.shutter(h, { open: 1, samples: 2 }, (now) =>
      h.rect
        .geometry({ at: { x: 8 + Video.frame(now) * 16, y: 2 }, width: 12, height: 8 })
        .style({
          fill: now.age < 0 || now.at.flicks < Moment.fromFrameUnsafe(3, now.fps).flicks ? "#FF0000" : "#00FF00",
        }),
    ),
})

it.effect("keeps both clocks on the selected side of a hard cut, independent of drawing order", () =>
  Effect.gen(function* () {
    const film = Film.make({
      video: { ...viewport, fps },
      defaultFont: Inter,
      fallbackFonts: [Mono],
      timeline: () =>
        Effect.gen(function* () {
          yield* Film.shot(Red, Effect.sleep("100 millis"))
          yield* Film.shot(Incoming, Effect.sleep("100 millis"))
        }),
    })
    const prepared = yield* Film.prepare(film, undefined)
    const { look } = yield* skiaOver(prepared.assets)
    const draw = (frame: number) => Effect.flatMap(prepared.sceneAt(Film.FrameIndex.make(frame)), look)
    const isolated = yield* draw(3)
    expect(rgbaAt(isolated.pixels, 11, 4)).toEqual([0, 255, 0, 128])
    expect(rgbaAt(isolated.pixels, 15, 4)).toEqual([0, 255, 0, 255])
    expect(rgbaAt(isolated.pixels, 7, 4)).toEqual([0, 0, 0, 0])
    const preceding = yield* draw(2)
    expect(rgbaAt(preceding.pixels, 7, 4)).toEqual([255, 0, 0, 255])
    expect((yield* draw(3)).pixels).toEqual(isolated.pixels)
  }).pipe(Effect.provide(services)),
)

it.effect("averages motion blur exposures inside Skia in one draw with tight layer bounds", () =>
  Effect.gen(function* () {
    const spans: Array<Tracer.Span> = []
    const tracer = Tracer.make({
      span: (options) => {
        const span = new Tracer.NativeSpan(options)
        spans.push(span)
        return span
      },
    })
    const { canvas } = yield* skia()
    const { scene } = yield* VideoUI.prerender(
      Passing,
      { open: 1, samples: 4 },
      { width: 320, height: 180 },
      { shared: [[Video.Time, timeAt(2)]] },
    )
    yield* canvas.rgba(scene).pipe(Effect.withTracer(tracer))
    const draws = spans.filter((span) => span.name === "Rasterizer.draw")
    expect(draws).toHaveLength(1)
    const layerPixels = draws[0]?.attributes.get("corte.layer.pixels")
    expect(Array.isArray(layerPixels) ? layerPixels[0] : undefined).toBeLessThan(320 * 180)
  }).pipe(Effect.provide(services)),
)
