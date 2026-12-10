import { expect, it } from "@effect/vitest"
import { Effect, Equal } from "effect"
import { Intro, IntroFrame, IntroMessage, direct, prepareIntro, video } from "../examples/hello-video/Intro.ts"
import { assets, title } from "../examples/hello-video/settings.ts"
import { VideoUI } from "corte-video"
import { skia, services } from "./support.ts"

// Whoever draws the intro decides its frame: a seek is a new `frame` prop, and the Model keeps its title.
const seek = (frame: number) => ({ props: { frame: IntroFrame.make(frame), initialModel: { title } } })

it.effect("preserves child order and object-valued props in the versioned scene", () =>
  Effect.gen(function* () {
    const intro = yield* prepareIntro({ title, titleEdits: [] })
    const frame = IntroFrame.make(15)
    const { model, scene } = yield* VideoUI.prerender(Intro, intro.propsAt(frame), video)

    expect(model).toEqual({ title })
    expect(scene).toEqual(direct(frame, model))
    expect(scene.root).toMatchObject({ fill: "#111525" })
    expect(scene.root.children.map((node) => node._tag)).toEqual(["Group"])
    expect(scene.root.children[0]).toMatchObject({
      layout: { direction: "column", gap: 18, padding: { left: 72 } },
      align: { x: "start", y: "center" },
      children: [{ _tag: "Text", text: title, translate: { x: 0 } }, { _tag: "Rect" }],
    })
  }),
)

it.effect("renders identical pixels and PNGs across fresh and persistent seeks", () =>
  Effect.gen(function* () {
    const intro = yield* prepareIntro({ title, titleEdits: [] })
    const { canvas } = yield* skia(assets)
    const rasterize = Effect.fnUntraced(function* (scene: Parameters<typeof canvas.png>[0]) {
      return {
        png: yield* canvas.png(scene),
        pixels: yield* canvas.rgba(scene),
        width: scene.width,
        height: scene.height,
      }
    })
    const prerender = Effect.fnUntraced(function* (number: number) {
      const { scene } = yield* VideoUI.prerender(Intro, intro.propsAt(IntroFrame.make(number)), video)
      return yield* rasterize(scene)
    })
    const zero = yield* prerender(0)
    const middle = yield* prerender(15)
    const last = yield* prerender(29)
    const reference = { 0: zero, 15: middle, 29: last }
    expect(Equal.equals(zero.png, middle.png)).toBe(false)
    expect(Equal.equals(last.png, middle.png)).toBe(false)
    expect([middle.width, middle.height]).toEqual([960, 540])

    const pixels = middle.pixels
    const background = pixels.subarray(0, 4)
    expect([...background]).toEqual([17, 21, 37, 255])
    const beforeBar = pixels.subarray(0, 312 * middle.width * 4)
    expect(beforeBar.some((channel, index) => channel !== background[index % 4])).toBe(true)

    const preview = yield* VideoUI.mount(Intro, intro.initialProps, video)
    for (const number of [0, 29, 15, 15, 0, 29] satisfies Array<keyof typeof reference>) {
      const { scene } = yield* preview.capture(seek(number))
      const live = yield* rasterize(scene)
      expect(Equal.equals(live.png, reference[number].png), `preview frame ${number}`).toBe(true)
    }

    const frames = [29, 15, 0] satisfies Array<keyof typeof reference>
    const parallelPreview = yield* Effect.forEach(frames, (frame) => preview.capture(seek(frame)), { concurrency: 3 })
    expect(parallelPreview.map(({ model }) => model)).toEqual(frames.map(() => ({ title })))
    parallelPreview.forEach(({ model, scene }, index) =>
      expect(scene).toEqual(direct(IntroFrame.make(frames[index] ?? 0), model)),
    )

    yield* Effect.forEach(
      frames,
      Effect.fnUntraced(function* (number) {
        const fresh = yield* prerender(number)
        const expected = reference[number]
        expect(Equal.equals(fresh.pixels, expected.pixels), `fresh frame ${number}`).toBe(true)
        expect(Equal.equals(fresh.png, expected.png)).toBe(true)
      }),
      { concurrency: 3, discard: true },
    )
  }).pipe(Effect.provide(services)),
)

it.effect("freezes export inputs and replays title edits in frame order", () =>
  Effect.gen(function* () {
    const edited = "Live <edit> & title"
    const input = {
      title,
      titleEdits: [
        { frame: 29, title: "Last frame" },
        { frame: 15, title: "First edit at 15" },
        { frame: 15, title: edited },
      ],
    }
    const intro = yield* prepareIntro(input)
    input.title = "Changed behind the renderer"
    input.titleEdits.reverse()
    input.titleEdits[0] = { frame: 0, title: "Mutated" }

    const preview = yield* VideoUI.mount(Intro, intro.initialProps, video)
    const live = yield* preview.capture({ ...seek(15), messages: [IntroMessage.UpdatedTitle({ title: edited })] })
    expect((yield* preview.capture(seek(0))).model.title).toBe(edited)

    for (const [number, expected] of [
      [29, "Last frame"],
      [14, title],
      [15, edited],
      [0, title],
    ] as const) {
      const exported = yield* VideoUI.prerender(Intro, intro.propsAt(IntroFrame.make(number)), video)
      expect(exported.model).toEqual({ title: expected })
      if (number === 15) expect(exported.scene).toEqual(live.scene)
    }

    const { look, loaded } = yield* skia(assets)
    const frame = yield* look(live.scene)
    expect(frame.inkColumns().length).toBeGreaterThan(0)
    const original = yield* VideoUI.prerender(Intro, intro.propsAt(IntroFrame.make(14)), video)
    expect(frame.pixels).not.toEqual((yield* look(original.scene)).pixels)
    expect(loaded.fonts.families).toBeDefined()
  }).pipe(Effect.provide(services)),
)

it.effect("rejects out-of-range edits before opening the renderer", () =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(prepareIntro({ title, titleEdits: [{ frame: 30, title }] }))
    expect(error._tag).toBe("SchemaError")
    expect(error.message).toContain("frame")
  }),
)

it.effect("rejects preview capture once the owning scope is closed", () =>
  Effect.gen(function* () {
    const intro = yield* prepareIntro({ title, titleEdits: [] })
    const preview = yield* Effect.scoped(VideoUI.mount(Intro, intro.initialProps, video))
    const error = yield* Effect.flip(preview.capture(seek(29)))
    expect(error).toMatchObject({ _tag: "SceneTreeError", message: "The video preview has closed" })
  }),
)
