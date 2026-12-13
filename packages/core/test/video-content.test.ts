import { expect, it } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import { Component, View } from "effect/ui"
import { expectTypeOf } from "vitest"
import { Video, VideoUI } from "corte-video"

const size = { width: 240, height: 90 }
const Word = (h: Video.H) => h.span.style({ fill: "#FFBE63" }).children("Sur")

it("checks builder tags through helpers, lists and shorthand calls", () => {
  const draw = (h: Video.H) => {
    const title = h.label.children("Puerto ", false, [null, undefined, Word(h)])
    h.layer(h.group(title, h.mask(h.rect)), h.mask.children(h.ellipse))
    // @ts-expect-error a label holds text and spans
    h.label.children(h.rect)
    // @ts-expect-error a camera is a drawing, even after framing
    h.label.children(h.camera.frame(Video.ref("card").box()).children(h.rect))
    // @ts-expect-error every item in a list must fit its parent
    h.label.children([Word(h), h.rect])
    // @ts-expect-error a span holds only text
    h.span.children(h.rect)
    // @ts-expect-error spans cannot nest
    h.span.children(Word(h))
    // @ts-expect-error loose spans need a label
    h.group(Word(h))
    // @ts-expect-error the same rule applies after configuring a layer
    h.layer.geometry(size).children([false, Word(h)])
    // @ts-expect-error a mask holds drawings
    h.mask(h.span)
    // @ts-expect-error a mask goes on a group or a layer
    h.mask.children(h.mask(h.rect))
    // @ts-expect-error a loose span is not a texture
    Video.texture(size, Word(h))
  }
  expectTypeOf(draw).toBeFunction()
})

const Heading = Video.view({ name: "Heading", slots: ["word"], view: (h) => h.label.children("Puerto ", h.slots.word) })
const Caption = Video.component({ name: "Caption", model: Schema.Null, message: Schema.Never, slots: ["word"] }).make({
  init: () => null,
  update: {},
  view: (h) => h.label.children("Puerto ", h.slots.word),
})

const Provided = Component.provide(Heading, Layer.empty)
const Stateful = Component.provide(Caption, Layer.empty)

it("keeps shared requirements through native slots and layers", () => {
  const Readout = Video.view({
    name: "Readout",
    reads: { time: Video.Time, size: Video.Size, fonts: Video.Fonts },
    view: (h) => h.span.children(String(Video.frame(h.reads.time))),
  })
  const Shot = Video.view({
    name: "TimedTitle",
    view: (h) => h.group(Provided(h, { slots: { word: Readout(h, {}) } })),
  })
  expectTypeOf<Component.Requirements<typeof Shot>>().toEqualTypeOf<
    Video.Timed | Component.Shared<"SizeProvider"> | Component.Shared<"FontsProvider">
  >()
})

it.effect("renders slot content before and after Component.provide in export and preview", () =>
  Effect.gen(function* () {
    const Suffix = Video.view({ name: "Suffix", view: Word })
    const Letters = Video.component({ name: "Letters", model: Schema.Null, message: Schema.Never }).make({
      init: () => null,
      update: {},
      view: () => View.text("Sur"),
    })
    const Shot = Video.view({
      name: "Port",
      view: (h) =>
        h.group(
          h.label.children("Puerto ", h.span.children(Letters(h, {}))),
          Heading(h, { slots: { word: Suffix(h, {}) } }),
          Provided(h, { key: "provided", slots: { word: Suffix(h, {}) } }),
          Caption(h, { slots: { word: Suffix(h, {}) } }),
          Stateful(h, { key: "stateful", slots: { word: Suffix(h, {}) } }),
        ),
    })
    const exported = yield* VideoUI.prerender(Shot, {}, size)
    const mounted = yield* VideoUI.mount(Shot, {}, size)
    expect((yield* mounted.capture()).scene).toEqual(exported.scene)
    expect(JSON.stringify(exported.scene.root).match(/"text":"Puerto Sur"/g)).toHaveLength(5)
  }),
)

it.effect("resolves the outer element of a forwarded builder and the children of time providers", () =>
  Effect.gen(function* () {
    const now = Video.makeNow({ age: 0, length: "1 second", fps: 30 })
    const Shot = Video.view({
      name: "TimedPort",
      view: (h) => {
        const title = h.span.forward((word) => h.label.children("Puerto ", word)).children("Sur")
        return h.group(
          View.build(title, []),
          h.label.children(
            "Puerto ",
            Video.at(h, { now }, () => Word(h)),
          ),
          Video.during(h, { length: "1 second" }, () => h.mask(h.rect)),
        )
      },
    })
    const { scene } = yield* VideoUI.prerender(Shot, {}, size, { shared: [[Video.Time, now]] })
    expect(scene.root).toMatchObject({
      mask: [{ _tag: "Rect" }],
      children: [{ text: "Puerto Sur" }, { text: "Puerto Sur" }],
    })
  }),
)

it.effect("checks the actual nodes of components and slots in export and preview", () =>
  Effect.gen(function* () {
    const Suffix = Video.view({ name: "LooseWord", view: Word })
    const Box = Video.view({ name: "Box", view: (h) => h.rect })
    const Shot = Video.view({
      name: "InvalidTitle",
      props: Schema.Struct({ loose: Schema.Boolean }),
      view: (h) => (h.props.loose ? h.group(Suffix(h, {})) : Stateful(h, { slots: { word: Box(h, {}) } })),
    })
    for (const loose of [true, false]) {
      const exported = yield* Effect.flip(VideoUI.prerender(Shot, { loose }, size))
      const mounted = yield* VideoUI.mount(Shot, { loose }, size)
      const previewed = yield* Effect.flip(mounted.capture())
      expect(exported.message).toContain(
        loose ? "span belongs directly inside a label" : "label can only contain text and spans",
      )
      expect(previewed.message).toBe(exported.message)
    }
  }),
)
