import { expect, it } from "@effect/vitest"
import { UiSchema } from "effect/ui"
import { Effect, Predicate, Schema } from "effect"
import { Assets, Captions, Film, Speech, Transition, Video, VideoUI } from "corte-video"
import * as Laying from "../src/layout/layout.ts"
import * as Metrics from "../src/text/metrics.ts"
import { Mono, services } from "../../../tests/support.ts"

const viewport = { width: 600, height: 300 }

// 470×80 pixels: set 40 high, 235 wide by its own shape.
const Stick = Assets.image("Stick", new URL("../../../examples/rollo/assets/space/stick.png", import.meta.url))

/** Every rect in a scene, depth first, with the width and height it was given. */
const rects = (node: unknown): ReadonlyArray<{ readonly width: unknown; readonly height: unknown }> => {
  const own =
    Predicate.isTagged(node, "Rect") && Predicate.hasProperty(node, "width") && Predicate.hasProperty(node, "height")
      ? [{ width: node.width, height: node.height }]
      : []
  const children = Predicate.hasProperty(node, "children") && Array.isArray(node.children) ? node.children : []
  return [...own, ...children.flatMap(rects)]
}

it.effect("gives a room the cell it's in, and draws again with it", () =>
  Effect.gen(function* () {
    // A swatch as wide as a tenth of its room, whichever grid it's in.
    const Swatch = Video.view({
      name: "Swatch",
      view: (h) => Video.room(h, (room) => h.rect.geometry({ width: room.width / 10, height: room.height / 10 })),
    })
    const Grid = Video.view({
      name: "Grid",
      view: (h) =>
        h.group
          .grid({ columns: 3 })
          .children(Swatch(h, { key: "a" }), Swatch(h, { key: "b" }), Swatch(h, { key: "c" })),
    })
    const { scene } = yield* VideoUI.prerender(Grid, {}, viewport)
    expect(rects(scene.root).map(({ width, height }) => `${String(width)}×${String(height)}`)).toEqual([
      "20×30",
      "20×30",
      "20×30",
    ])
  }).pipe(Effect.provide(services)),
)

it.effect("keeps a room the size it was offered, whatever it draws", () =>
  Effect.gen(function* () {
    const Spill = Video.view({
      name: "Spill",
      view: (h) =>
        h.group.column().children(
          Video.room(h, (room) => h.rect.geometry({ width: room.width * 4, height: 40 })),
          h.rect.geometry({ width: 10, height: 10 }),
        ),
    })
    const { scene } = yield* VideoUI.prerender(Spill, {}, viewport)
    // The room is the column's width: what it draws is four times that, and doesn't move the room.
    expect(rects(scene.root)[0]?.width).toBe(2400)
  }).pipe(Effect.provide(services)),
)

it.effect("lays out a room inside a room, a layout for each", () =>
  Effect.gen(function* () {
    const Nested = Video.view({
      name: "Nested",
      view: (h) =>
        Video.room(h, (outer) =>
          h.group
            .row()
            .geometry({ width: outer.width / 2, height: outer.height })
            .children(
              h.group
                .geometry({ grow: 1, height: "fill" })
                .children(Video.room(h, (inner) => h.rect.geometry({ width: inner.width, height: inner.height }))),
            ),
        ),
    })
    const { scene } = yield* VideoUI.prerender(Nested, {}, viewport)
    expect(rects(scene.root).map(({ width, height }) => `${String(width)}×${String(height)}`)).toEqual(["300×300"])
  }).pipe(Effect.provide(services)),
)

it.effect("settles nested rooms on the first export and capture, including after a resize", () =>
  Effect.gen(function* () {
    const Nested = Video.view({
      name: "Nested",
      props: Schema.Struct({ depth: Schema.Int, width: Schema.Finite }),
      view: (h) => {
        const inside = (depth: number): Video.Drawn<never> =>
          Video.room(h, { key: "level" + depth }, (room) =>
            depth === 1
              ? h.rect.geometry({ width: room.width, height: room.height })
              : h.group.geometry({ width: room.width - 1, height: room.height }).children(inside(depth - 1)),
          )
        return h.group.geometry({ width: h.props.width, height: 100 }).children(inside(h.props.depth))
      },
    })
    for (const depth of [7, 8, 9, 12]) {
      const props = { depth, width: 600 }
      const live = yield* VideoUI.mount(Nested, props, viewport)
      const { scene } = yield* VideoUI.prerender(Nested, props, viewport)
      expect(rects(scene.root)).toEqual([{ width: 601 - depth, height: 100 }])
      expect((yield* live.capture()).scene).toEqual(scene)
      expect((yield* live.capture()).scene).toEqual(scene)
      const narrower = { depth, width: 300 }
      const resized = yield* live.capture({ props: narrower })
      expect(rects(resized.scene.root)).toEqual([{ width: 301 - depth, height: 100 }])
      expect(resized.scene).toEqual((yield* VideoUI.prerender(Nested, narrower, viewport)).scene)
    }
  }).pipe(Effect.provide(services)),
)

it.effect("names paths as the view drawn at the root when it fails", () =>
  Effect.gen(function* () {
    const Swatch = Video.view({ name: "Swatch", view: (h) => Video.room(h, () => h.rect) })
    const Grid = Video.view({
      name: "Grid",
      view: (h) => h.group.grid({ columns: 2 }).children(Swatch(h, {}), Swatch(h, {})),
    })
    const error = yield* Effect.flip(VideoUI.prerender(Grid, {}, viewport))
    expect(error.message).toContain("/Grid")
    expect(error.message).not.toContain("Rooms")
  }).pipe(Effect.provide(services)),
)

it.effect("fills what a row leaves, as a node with a fill size does", () =>
  Effect.gen(function* () {
    const Beside = Video.view({
      name: "Beside",
      view: (h) =>
        h.group
          .row()
          .geometry({ width: "fill" })
          .children(
            h.rect.geometry({ width: 100, height: 5 }),
            Video.room(h, (room) => h.rect.geometry({ width: room.width, height: 5 })),
          ),
    })
    const { scene } = yield* VideoUI.prerender(Beside, {}, viewport)
    expect(rects(scene.root).map(({ width }) => width)).toEqual([100, 500])
  }).pipe(Effect.provide(services)),
)

it.effect("tells two rooms in one view apart by their keys", () =>
  Effect.gen(function* () {
    const Split = Video.view({
      name: "Split",
      view: (h) =>
        h.group
          .row()
          .geometry({ width: "fill", height: "fill" })
          .children(
            h.group
              .geometry({ width: 200, height: "fill" })
              .children(Video.room(h, { key: "left" }, (room) => h.rect.geometry({ width: room.width, height: 1 }))),
            h.group
              .geometry({ width: 400, height: "fill" })
              .children(Video.room(h, { key: "right" }, (room) => h.rect.geometry({ width: room.width, height: 1 }))),
          ),
    })
    const { scene } = yield* VideoUI.prerender(Split, {}, viewport)
    expect(rects(scene.root).map(({ width }) => width)).toEqual([200, 400])
  }).pipe(Effect.provide(services)),
)

it.effect("gives a view that reads Video.Size the room it's in, a fraction of a pixel too", () =>
  Effect.gen(function* () {
    // Sized by what it's drawn in: the frame, or the room it's put in.
    const Bar = Video.view({
      name: "Bar",
      reads: { size: Video.Size },
      view: (h) => h.rect.geometry({ width: h.reads.size.width, height: h.reads.size.height / 10 }),
    })
    const Thirds = Video.view({
      name: "Thirds",
      view: (h) =>
        h.group.grid({ columns: 3 }).children(
          Video.room(h, { key: "a" }, () => Bar(h, {})),
          Video.room(h, { key: "b" }, () => Bar(h, {})),
          Video.room(h, { key: "c" }, () => Bar(h, {})),
        ),
    })
    const { scene } = yield* VideoUI.prerender(Thirds, {}, { width: 700, height: 300 })
    const bars = rects(scene.root)
    expect(bars).toHaveLength(3)
    for (const { width, height } of bars) {
      expect(width).toBeCloseTo(700 / 3, 9)
      expect(height).toBe(30)
    }
  }).pipe(Effect.provide(services)),
)

it.effect("gives a picture's natural size its place beside a room in a film", () =>
  Effect.gen(function* () {
    // The picture, 235 wide, leaves the room 765 of the row.
    const Beside = Video.view({
      name: "Beside",
      view: (h) =>
        h.group
          .row()
          .geometry({ width: "fill", height: "fill" })
          .children(
            h.image.source(Stick).geometry({ height: 40 }),
            Video.room(h, (room) => h.rect.geometry({ width: room.width, height: 10 })),
          ),
    })
    const prepared = yield* Film.prepare(
      Film.make({
        video: { width: 1000, height: 700, fps: 10 },
        timeline: () => Film.shot(Beside, { length: "1 second" }),
      }),
      undefined,
    )
    const still = yield* Film.still(prepared, Beside)
    expect(rects(still.root).map(({ width }) => width)).toEqual([765])
  }).pipe(Effect.provide(services)),
)

it.effect("lays a mounted preview's rooms out again on every capture, messages and props alike", () =>
  Effect.gen(function* () {
    const Message = UiSchema.TaggedEnum({ Widened: { by: Schema.Finite } })
    // A bar as wide as its props and Model say, and a room beside it that takes the rest.
    const Panel = Video.component({
      name: "Panel",
      props: Schema.Struct({ bar: Schema.Finite }),
      model: Schema.Struct({ extra: Schema.Finite }),
      message: Message,
    }).make({
      init: () => ({ extra: 0 }),
      update: { Widened: ($, { by }) => $.evolve({ extra: (extra) => extra + by }) },
      view: (h, model) =>
        h.group
          .row()
          .geometry({ width: "fill", height: "fill" })
          .children(
            h.rect.geometry({ width: h.props.bar + model.extra, height: 5 }),
            Video.room(h, (room) => h.rect.geometry({ width: room.width, height: 5 })),
          ),
    })
    const widths = (scene: { readonly root: unknown }) => rects(scene.root).map(({ width }) => width)
    const live = yield* VideoUI.mount(Panel, { bar: 100 }, viewport)
    expect(widths((yield* live.capture()).scene)).toEqual([100, 500])
    expect(widths((yield* live.capture({ props: { bar: 200 } })).scene)).toEqual([200, 400])
    const widened = yield* live.capture({ messages: [Message.Widened({ by: 50 })] })
    expect(widths(widened.scene)).toEqual([250, 350])
    expect(widened.model).toEqual({ extra: 50 })
  }).pipe(Effect.provide(services)),
)

it.effect("measures a room inside a mask", () =>
  Effect.gen(function* () {
    const Masked = Video.view({
      name: "Masked",
      view: (h) =>
        h.group
          .geometry({ width: "fill", height: "fill" })
          .children(
            h.mask(Video.room(h, (room) => h.rect.geometry({ width: room.width / 2, height: room.height }))),
            h.rect.geometry({ width: "fill", height: "fill" }),
          ),
    })
    const { scene } = yield* VideoUI.prerender(Masked, {}, viewport)
    expect(JSON.stringify(scene.root)).toContain('"width":300')
  }).pipe(Effect.provide(services)),
)

it.effect("still tells a room with no room to take apart from one that's empty", () =>
  Effect.gen(function* () {
    // A row with no width of its own can't share any with a room in it.
    const Squeezed = Video.view({
      name: "Squeezed",
      view: (h) =>
        h.group
          .row()
          .geometry({ width: "fill" })
          .children(h.group.row().children(Video.room(h, (room) => h.rect.geometry({ width: room.width, height: 4 })))),
    })
    const { scene } = yield* VideoUI.prerender(Squeezed, {}, viewport)
    const laid = Laying.lay(scene, (yield* Assets.fonts({ fonts: [] })).fonts, new Map())
    expect(JSON.stringify(laid.errors.map(({ problem }) => problem))).toContain("WithoutRoom")
  }).pipe(Effect.provide(services)),
)

it.effect("discards tentative room sizes when a mounted drawing fails", () =>
  Effect.gen(function* () {
    const Panel = Video.view({
      name: "Panel",
      props: Schema.Struct({ width: Schema.Finite }),
      view: (h) =>
        h.group
          .geometry({ width: h.props.width, height: 80 })
          .children(
            Video.room(h, (room) =>
              h.rect.geometry({ width: room.width === 200 ? Number.NaN : room.width, height: 40 }),
            ),
          ),
    })
    const live = yield* VideoUI.mount(Panel, { width: 100 }, viewport)
    expect(rects((yield* live.capture()).scene.root)).toEqual([{ width: 100, height: 40 }])
    const failed = yield* Effect.flip(live.capture({ props: { width: 200 } }))
    expect(failed.reason._tag).toBe("InvalidTreeError")
    expect((yield* Effect.flip(live.capture())).message).toBe(failed.message)
    const props = { width: 300 }
    expect((yield* live.capture({ props })).scene).toEqual((yield* VideoUI.prerender(Panel, props, viewport)).scene)
  }).pipe(Effect.provide(services)),
)

it.effect("measures a returning room before drawing it with new props", () =>
  Effect.gen(function* () {
    const Panel = Video.view({
      name: "Returning",
      props: Schema.Struct({ width: Schema.Finite, padding: Schema.Finite }),
      view: (h) =>
        h.props.width === 0
          ? h.group()
          : h.group
              .geometry({ width: h.props.width, height: 80 })
              .children(
                Video.room(h, (room) => h.rect.geometry({ width: 100 / (room.width - h.props.padding), height: 40 })),
              ),
    })
    const live = yield* VideoUI.mount(Panel, { width: 100, padding: 0 }, viewport)
    expect(rects((yield* live.capture()).scene.root)).toEqual([{ width: 1, height: 40 }])
    yield* live.capture({ props: { width: 0, padding: 0 } })
    // The old width, 100, would give the new drawing a zero denominator.
    const props = { width: 300, padding: 100 }
    const { scene } = yield* live.capture({ props })
    expect(rects(scene.root)).toEqual([{ width: 0.5, height: 40 }])
    expect(scene).toEqual((yield* VideoUI.prerender(Panel, props, viewport)).scene)
  }).pipe(Effect.provide(services)),
)

it.effect("allows mount events to revisit a room size and reports a layout that never settles", () =>
  Effect.gen(function* () {
    const Events = UiSchema.TaggedEnum({ Ready: {} })
    const Child = Video.component({ name: "Child", model: Schema.Null, message: Schema.Never, events: Events }).make({
      init: ($) => $.set(null).emit(Events.Ready()),
      update: {},
      view: (h) => h.group(),
    })
    const Message = UiSchema.TaggedEnum({ Flip: {} })
    const Panel = Video.component({
      name: "Panel",
      props: Schema.Struct({ loop: Schema.Boolean }),
      model: Schema.Struct({ flips: Schema.Int }),
      message: Message,
    }).make({
      init: () => ({ flips: 0 }),
      update: { Flip: ($) => $.evolve({ flips: (n) => n + 1 }) },
      view: (h, { flips }) =>
        h.group
          .geometry({ width: flips % 2 === 0 ? 100 : 200, height: 80 })
          .children(
            Video.room(h, (room) =>
              h.props.loop || flips < 4
                ? Child(h, { key: String(room.width), onEmit: { Ready: () => Message.Flip() } })
                : h.rect.geometry({ width: room.width, height: 40 }),
            ),
          ),
    })
    const finite = yield* VideoUI.mount(Panel, { loop: false }, viewport)
    const { scene, model } = yield* finite.capture()
    expect(model.flips).toBe(4)
    expect(rects(scene.root)).toEqual([{ width: 100, height: 40 }])
    const live = yield* VideoUI.mount(Panel, { loop: true }, viewport)
    const failed = yield* Effect.flip(live.capture())
    expect(failed.reason._tag).toBe("InvalidTreeError")
    expect(failed.message).toContain("Video.room")
    expect((yield* Effect.flip(live.capture())).message).toBe(failed.message)
    expect(rects((yield* live.capture({ props: { loop: false } })).scene.root)).toHaveLength(1)
  }).pipe(Effect.provide(services)),
)

it.effect("keeps what a mounted preview's rooms hold mounted from one capture to the next", () =>
  Effect.gen(function* () {
    let mounts = 0
    const Counted = Video.component({ name: "Counted", model: Schema.Struct({}), message: Schema.Never }).make({
      init: () => {
        mounts += 1
        return {}
      },
      update: {},
      view: (h) => h.rect.geometry({ width: 4, height: 4 }),
    })
    const Holder = Video.view({
      name: "Holder",
      props: Schema.Struct({ bar: Schema.Finite }),
      view: (h) =>
        h.group
          .row()
          .geometry({ width: "fill", height: "fill" })
          .children(
            h.rect.geometry({ width: h.props.bar, height: 4 }),
            Video.room(h, () => Counted(h, {})),
          ),
    })
    const live = yield* VideoUI.mount(Holder, { bar: 100 }, viewport)
    yield* live.capture()
    yield* live.capture()
    yield* live.capture({ props: { bar: 200 } })
    expect(mounts).toBe(1)
  }).pipe(Effect.provide(services)),
)

it.effect("gives a mounted preview's Model as its rooms' contents left it", () =>
  Effect.gen(function* () {
    const ChildEvents = UiSchema.TaggedEnum({ Ready: {} })
    const Child = Video.component({
      name: "Child",
      model: Schema.Struct({}),
      message: Schema.Never,
      events: ChildEvents,
    }).make({ init: ($) => $.set({}).emit(ChildEvents.Ready()), update: {}, view: (h) => h.group() })
    const Message = UiSchema.TaggedEnum({ Readied: {} })
    const Parent = Video.component({
      name: "Parent",
      model: Schema.Struct({ ready: Schema.Boolean }),
      message: Message,
    }).make({
      init: () => ({ ready: false }),
      update: { Readied: ($) => $.set({ ready: true }) },
      view: (h) => Video.room(h, () => Child(h, { onEmit: { Ready: () => Message.Readied() } })),
    })
    const live = yield* VideoUI.mount(Parent, {}, viewport)
    expect((yield* live.capture()).model).toEqual({ ready: true })
  }).pipe(Effect.provide(services)),
)

it.effect("gives a burned-in caption's room what a picture beside it leaves", () =>
  Effect.gen(function* () {
    const Caption = Video.view({
      name: "Caption",
      props: Captions.Cue,
      view: (h) =>
        h.group
          .row()
          .geometry({ width: "fill", height: "fill" })
          .children(
            h.image.source(Stick).geometry({ height: 40 }),
            Video.room(h, (room) => h.rect.geometry({ width: room.width, height: 3 })),
          ),
    })
    class Voice extends Speech.Voice<Voice>()("room/Voice") {}
    const hush = Voice.toLayer({
      speak: (lines) =>
        Effect.succeed(lines.map(() => Speech.wav({ sampleRate: 48_000, channels: [new Float32Array(4800)] }))),
    })
    const Blank = Video.view({ name: "Blank", view: (h) => h.group() })
    const prepared = yield* Film.prepare(
      Film.make({
        video: { width: 1000, height: 100, fps: 10 },
        timeline: () => Film.shot(Blank, Effect.andThen(Voice.say("hi", { wait: false }), Effect.sleep("0.6 seconds"))),
        captions: { view: Caption },
      }).pipe(Film.provide(hush)),
      undefined,
    )
    const scene = yield* prepared.sceneAt(Film.FrameIndex.make(1))
    expect(rects(scene.root).map(({ width }) => width)).toContain(765)
  }).pipe(Effect.provide(services)),
)

it.effect("crosses between two shots whose rooms differ, each drawn with its own", () =>
  Effect.gen(function* () {
    // The same view in both shots: its room is what its bar leaves, so it differs between them.
    const Beside = Video.view({
      name: "BesideBar",
      props: Schema.Struct({ bar: Schema.Finite }),
      view: (h) =>
        h.group
          .row()
          .geometry({ width: "fill", height: "fill" })
          .children(
            h.rect.geometry({ width: h.props.bar, height: 4 }),
            Video.room(h, (room) => h.rect.geometry({ width: room.width, height: 4 })),
          ),
    })
    const Both = Transition.make("Both", {
      view: (h, { outgoing, incoming }) =>
        h.group.geometry({ width: "fill", height: "fill" }).children(outgoing, incoming),
    })
    const prepared = yield* Film.prepare(
      Film.make({
        video: { width: 600, height: 100, fps: 10 },
        timeline: () =>
          Effect.gen(function* () {
            yield* Film.shot(Beside, Effect.as(Effect.sleep("1 second"), { bar: 100 }), { key: "narrow" })
            yield* Film.shot(Beside, Effect.as(Effect.sleep("1 second"), { bar: 300 }), {
              key: "wide",
              transition: Both("0.4 seconds"),
            })
          }),
      }),
      undefined,
    )
    const scene = yield* prepared.sceneAt(Film.FrameIndex.make(10))
    expect(
      rects(scene.root)
        .map(({ width }) => width)
        .sort((a, b) => Number(a) - Number(b)),
    ).toEqual([100, 300, 300, 500])
  }).pipe(Effect.provide(services)),
)

it.effect("measures rooms with the fonts views read under Video.Fonts, the last given", () =>
  Effect.gen(function* () {
    const Fell = Assets.font(
      "Fell",
      new URL("../../../examples/cuadro/assets/fonts/IMFellEnglish-Italic.ttf", import.meta.url),
    )
    const Inter = Assets.font(
      "Inter",
      new URL("../../../examples/hello-video/assets/Inter-SemiBold.otf", import.meta.url),
    )
    const first = (yield* Assets.fonts({ fonts: [Inter] })).fonts
    const second = (yield* Assets.fonts({ fonts: [Fell] })).fonts
    const Beside = Video.view({
      name: "BesideWord",
      view: (h) =>
        h.group
          .row()
          .geometry({ width: "fill", height: "fill" })
          .children(
            h.label.style({ fontSize: 60 }).children("measure"),
            Video.room(h, (room) => h.rect.geometry({ width: room.width, height: 4 })),
          ),
    })
    const { scene } = yield* VideoUI.prerender(Beside, {}, viewport, {
      shared: [
        [Video.Fonts, first],
        [Video.Fonts, second],
      ],
    })
    const word = Metrics.width(second, "measure", 60)
    expect(rects(scene.root)[0]?.width).toBeCloseTo(viewport.width - word, 3)
  }).pipe(Effect.provide(services)),
)

it.effect("measures the room beside a label with the face loaded by that label", () =>
  Effect.gen(function* () {
    const Beside = Video.view({
      name: "Beside",
      view: (h) =>
        h.group
          .row()
          .geometry({ width: "fill", height: "fill" })
          .children(
            h.label.style({ font: Mono, fontSize: 60 }).children("measure"),
            Video.room(h, (room) => h.rect.geometry({ width: room.width, height: 4 })),
          ),
    })
    const film = yield* Film.prepare(
      Film.make({ video: { ...viewport, fps: 10 }, timeline: () => Film.shot(Beside, { length: "1 second" }) }),
    )
    const scene = yield* film.sceneAt(Film.FrameIndex.make(0))
    const width = Metrics.width(film.assets.fonts, "measure", 60, Mono.name)
    expect(width).toBeGreaterThan(200)
    expect(rects(scene.root)[0]?.width).toBeCloseTo(viewport.width - width, 3)
  }).pipe(Effect.scoped, Effect.provide(services)),
)
