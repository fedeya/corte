import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { type Component, View } from "effect/ui"
import { expectTypeOf } from "vitest"
import { type Text, Video, VideoUI } from "corte-video"

const Word = Video.view({ name: "Word", view: (h) => h.span.style({ fill: "#ffbe63" }).children("Sur") })
const Box = Video.view({ name: "Box", view: (h) => h.rect })
const Cut = Video.view({ name: "Cut", view: (h) => h.mask(h.rect) })
const Heading = Video.view({
  name: "Heading",
  slots: ["suffix"],
  view: (h) => h.label.children("Puerto ", h.slots.suffix),
})
const Title = Video.view({
  name: "Title",
  slots: ["word"],
  view: (h) => Heading(h, { slots: { suffix: h.slots.word } }),
})
const Styled = Video.view({ name: "Styled", slots: ["letters"], view: (h) => h.span.children(h.slots.letters) })
const Stateful = Video.component({ name: "Stateful", model: Schema.Null, message: Schema.Never }).make({
  init: () => null,
  update: {},
  view: (h) => h.span.children("Sur"),
})

const Caption = Video.component({
  name: "StatefulCaption",
  model: Schema.Null,
  message: Schema.Never,
  slots: ["word"],
}).make({ init: () => null, update: {}, view: (h) => h.label.children("Puerto ", h.slots.word) })
const Frame = <M, C extends Video.GroupChild<M>>(h: Video.H<M>, child: C) => h.group(child)

it("checks what a parent accepts through lists, components and forward", () => {
  const draw = (h: Video.H) => {
    h.layer(h.group(h.mask(h.rect), h.rect), Cut(h, {}))
    h.label.children("Puerto ", false, undefined, [null, h.span.children("Sur"), Stateful(h, {})])
    const Mixed = Video.component({ name: "Mixed", model: Schema.Boolean, message: Schema.Never }).make({
      init: () => false,
      update: {},
      view: (v, inline) => (inline ? v.span : v.group()),
    })
    // @ts-expect-error stateful branches must agree on which parent they need
    h.label.children(Mixed(h, {}))
    const framed = h.span.children("Sur").forward((word) => h.label.children(word))
    h.group(framed)
    Frame(h, h.mask(h.rect))
    Frame(
      h,
      h.span
        .forward((word) => h.label.children(word))
        .style({ fontSize: 42 })
        .children("Sur"),
    )
    // @ts-expect-error a generic group helper also checks its children
    Frame(h, h.span)
    // @ts-expect-error a stateful label slot also takes only words
    Caption(h, { slots: { word: h.rect } })
    // @ts-expect-error a drawable fallback cannot turn a span into a drawing
    h.group(Word(h, { fallback: () => h.rect }))
    // @ts-expect-error the fallback has to fit the label too
    h.label.children(Word(h, { fallback: () => h.rect }))
    // @ts-expect-error an inline fallback cannot turn a drawing into a span
    h.label.children(Box(h, { fallback: () => h.span }))
    // @ts-expect-error a mask cannot be rendered alone
    const invalidExport = VideoUI.prerender(Cut, {}, size)
    // @ts-expect-error a span cannot be mounted alone
    const invalidPreview = VideoUI.mount(Word, {}, size)
    expectTypeOf([invalidExport, invalidPreview]).toBeArray()
    // @ts-expect-error the inserted node is a label
    h.label.children(framed)
    // @ts-expect-error the inner span needs a label
    h.span.children("Sur").forward((word) => h.group(word))
    // @ts-expect-error a mask goes on a group or layer
    h.label.children(h.mask(h.rect))
    // @ts-expect-error a mask needs drawings
    h.mask(h.span.children("Sur"))
    // @ts-expect-error a mask cannot itself be a mask shape
    h.mask(Cut(h, {}))
    // @ts-expect-error a span holds only text
    h.span.children(h.span.children("Sur"))
    // @ts-expect-error a label holds only text and spans
    h.label.children([h.span, h.rect])
    // @ts-expect-error a span holds only text
    h.span.children(h.rect)
    // @ts-expect-error loose spans need a label
    h.group(h.span.children("Sur"))
    // @ts-expect-error a component returning a span needs a label
    h.group(Word(h, {}))
    // @ts-expect-error stateful components also keep their parent requirement
    h.layer.children(Stateful(h, {}))
    // @ts-expect-error a component returning a drawing cannot be a word
    h.label.children(Box(h, {}))
    // @ts-expect-error a loose span cannot be used as a texture
    Video.texture({ width: 10, height: 10 }, Word(h, {}))
    // @ts-expect-error the slot is placed inside a label
    Heading(h, { slots: { suffix: View.toNode(h.rect) } })
    // @ts-expect-error forwarding an outlet preserves its position
    Title(h, { slots: { word: h.rect } })
    const Stencil = Video.view({ name: "Stencil", slots: ["shape"], view: (v) => v.mask(v.slots.shape) })
    h.group(Stencil(h, { slots: { shape: h.rect } }))
    // @ts-expect-error the slot inside a mask cannot take another mask
    Stencil(h, { slots: { shape: h.mask(h.rect) } })
    // @ts-expect-error the slot inside a span only accepts text
    Styled(h, { slots: { letters: h.span } })
  }
  expectTypeOf(draw).toBeFunction()
})

it("keeps time, size and font requirements when a label accepts a span", () => {
  const Readout = Video.view({
    name: "Readout",
    reads: { time: Video.Time, size: Video.Size, fonts: Video.Fonts },
    view: (h) => h.span.children(String(Video.frame(h.reads.time))),
  })
  const Shot = Video.view({
    name: "TimedTitle",
    view: (h) => h.group(Cut(h, {}), Title(h, { slots: { word: [false, Readout(h, {})] } })),
  })
  expectTypeOf<Component.Requirements<typeof Shot>>().toEqualTypeOf<
    Video.Timed | Component.Shared<"SizeProvider"> | Component.Shared<"FontsProvider">
  >()
})

it("takes only paint and motion on top of measured text", () => {
  const Large = Video.view({ name: "Large", view: (h) => h.span.style({ fontSize: 24 }).children("Sur") })
  const place = (h: Video.H, layout: Text.Layout) => {
    h.label.children(Large(h, {}))
    h.label.layout(layout).children(Word(h, {}))
    // @ts-expect-error the layout already set the font size
    h.label.layout(layout).children(Large(h, {}))
    // @ts-expect-error layout after children must check their metrics too
    h.label.children(Large(h, {})).layout(layout)
    // @ts-expect-error both branches must fit the measured label
    h.label.layout(layout).children(layout.width > 100 ? h.span : h.span.style({ fontSize: 30 }))
    // @ts-expect-error padding changes measured text
    h.label.layout(layout).children(h.span.style({ box: { fill: "#FFFFFF" } }).children("Sur"))
  }
  expectTypeOf(place).toBeFunction()
})

const size = { width: 240, height: 90 }
it.effect("places a span directly or through a slot in export and preview", () =>
  Effect.gen(function* () {
    const Shot = Video.view({
      name: "Port",
      view: (h) =>
        h.group(
          Heading(h, { slots: { suffix: h.span.children("Sur") } }),
          Title(h, { slots: { word: Word(h, {}) } }),
          h.label.children("Puerto ", Styled(h, { slots: { letters: "Sur" } })),
          h.label.children("Puerto ", Stateful(h, {})),
          Caption(h, { slots: { word: h.span.children("Sur") } }),
        ),
    })
    const exported = yield* VideoUI.prerender(Shot, {}, size)
    const mounted = yield* VideoUI.mount(Shot, {}, size)
    expect((yield* mounted.capture()).scene).toEqual(exported.scene)
    expect(JSON.stringify(exported.scene.root).match(/"text":"Puerto Sur"/g)).toHaveLength(5)
  }),
)

it.effect("rejects loose spans from untyped callers in export and preview", () =>
  Effect.gen(function* () {
    const Shot = Video.view({ name: "LooseWord", view: (h) => View.withContent(h.group(), [h.span.children("Sur")]) })
    const exported = yield* Effect.flip(VideoUI.prerender(Shot, {}, size))
    const mounted = yield* VideoUI.mount(Shot, {}, size)
    const previewed = yield* Effect.flip(mounted.capture())
    expect(exported.message).toContain("span belongs directly inside a label")
    expect(previewed.message).toBe(exported.message)
  }),
)
