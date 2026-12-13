import { Command, Component, Subscription, UiSchema, View } from "effect/ui"
import { expect, it } from "@effect/vitest"
import { Effect, Predicate, Queue, Schema, Stream } from "effect"
import { expectTypeOf } from "vitest"
import { assets, defaultFont } from "../../../examples/hello-video/settings.ts"
import { Assets, Film, Pixels, Replay, Video, VideoUI } from "corte-video"
import * as Inspect from "../src/layout/inspect.ts"
import { Mono, services, skia } from "../../../tests/support.ts"

/** Every rect a value holds, in the order its JSON lists them: a scene's, its textures' included. */
const rectsOf = (value: unknown): ReadonlyArray<{ readonly width: unknown; readonly height: unknown }> => {
  if (Array.isArray(value)) return value.flatMap(rectsOf)
  if (!Predicate.isObject(value)) return []
  const own = Predicate.isTagged(value, "Rect")
    ? [{ width: "width" in value ? value.width : undefined, height: "height" in value ? value.height : undefined }]
    : []
  return [...own, ...Object.values(value).flatMap(rectsOf)]
}

const ReadyChildEvents = UiSchema.TaggedEnum({ Ready: {} })
const ReadyChild = Video.component({
  name: "ReadyChild",
  model: Schema.Struct({}),
  message: Schema.Never,
  events: ReadyChildEvents,
}).make({ init: ($) => $.set({}).emit(ReadyChildEvents.Ready()), update: {}, view: (h) => h.group() })

const ProbeMessage = UiSchema.TaggedEnum({ ReadiedChild: {}, ReceivedSubscription: {} })
const ProbeModel = Schema.Struct({ ready: Schema.Boolean, subscribed: Schema.Boolean })
const CommandPhase = Schema.Literals(["init", "update"])
const viewport = { width: 32, height: 32 }

it.effect("reuses a static drawing across views without sharing style changes", () =>
  Effect.gen(function* () {
    expectTypeOf(Video.tags).toEqualTypeOf<View.Tags<Video.Elements, never>>()
    const tile = Video.tags.rect.geometry({ width: 16, height: 16 })
    const red = tile.style({ fill: "#FF0000" })
    const blue = tile.style({ fill: "#0000FF" })
    const Pair = Video.view({ name: "Pair", view: (h) => h.group.row().children(red, blue) })
    const Single = Video.view({ name: "Single", view: () => Video.tags.group(red) })

    const { look } = yield* skia()
    const pair = yield* look((yield* VideoUI.prerender(Pair, {}, viewport)).scene)
    const single = yield* look((yield* VideoUI.prerender(Single, {}, viewport)).scene)
    expect(pair.at(8, 8)).toEqual([255, 0, 0])
    expect(pair.at(24, 8)).toEqual([0, 0, 255])
    expect(single.at(8, 8)).toEqual([255, 0, 0])
  }).pipe(Effect.provide(services)),
)

it.effect("places optional slots through keyed components in export and preview", () =>
  Effect.gen(function* () {
    const Shelf = Video.component({ name: "Shelf", model: Schema.Null, message: Schema.Never, slots: ["body"] }).make({
      init: () => null,
      update: {},
      view: (h) => h.group.geometry({ width: 14, height: 10 }).children(h.slots.body),
    })
    const Panel = Video.view({
      name: "Panel",
      props: Schema.Struct({ caption: Schema.String }),
      slots: ["header", "body", "extra"],
      view: (h) => {
        const shelf = Shelf(h, { slots: { body: h.slots.body } })
        return h.group
          .column()
          .geometry({ width: 14 })
          .children(h.label.children(h.props.caption, h.slots.header), shelf)
      },
    })
    const Unplaced = Video.view({
      name: "Unplaced",
      view: () => {
        throw new Error("content from an unplaced slot mounted")
      },
    })
    const Panels = Video.view({
      name: "Panels",
      props: Schema.Struct({ filled: Schema.Boolean }),
      view: (h) => {
        const bar = h.rect.geometry({ width: "fill", height: 5 }).style({ fill: "#FFFFFF" })
        const left = Panel(h, {
          key: "left",
          props: { caption: "Left" },
          slots: { header: " side", body: h.props.filled && View.toNode(bar), extra: Unplaced(h, {}) },
        })
        const right = Panel(h, { key: "right", props: { caption: "Right" } })
        return h.group.row({ gap: 4 }).geometry(viewport).children(left, right)
      },
    })
    const empty = yield* VideoUI.prerender(Panels, { filled: false }, viewport)
    const filled = yield* VideoUI.prerender(Panels, { filled: true }, viewport)
    expect(rectsOf(empty.scene.root)).toEqual([])
    expect(rectsOf(filled.scene.root)).toEqual([{ width: "fill", height: 5 }])
    const live = yield* VideoUI.mount(Panels, { filled: false }, viewport)
    expect((yield* live.capture()).scene).toEqual(empty.scene)
    const shown = yield* live.capture({ props: { filled: true } })
    expect(shown.scene).toEqual(filled.scene)
    const { fonts } = yield* Assets.fonts({ fonts: [Mono] })
    for (const scene of [filled.scene, shown.scene]) {
      const layout = Inspect.layout(scene, fonts, new Map())
      expect(layout.find(({ kind }) => kind === "Rect")?.place).toMatchObject({ left: 0, right: 14 })
      const panels = layout.flatMap(({ views }) => (views ?? []).filter(({ name }) => name === "Panel"))
      expect(panels).toHaveLength(2)
      expect(new Set(panels.map(({ instance }) => instance)).size).toBe(2)
    }
    expect((yield* live.capture({ props: { filled: false } })).scene).toEqual(empty.scene)
  }).pipe(Effect.provide(services)),
)

it.effect("reads the caller's time and size inside a slot", () =>
  Effect.gen(function* () {
    const at = (frame: number) => Video.makeNow({ age: frame / 30, length: "1 second", fps: 30 })
    const Readout = Video.view({
      name: "Readout",
      reads: { time: Video.Time, size: Video.Size },
      view: (h) => h.label.children(`${Video.frame(h.reads.time)} at ${h.reads.size.width}`),
    })
    const Inset = Video.view({
      name: "Inset",
      slots: ["body"],
      view: (h) =>
        Video.sized(h, { width: 14, height: 14 }, () =>
          Video.at(h, { now: at(2) }, () => h.group(Readout(h, {}), h.slots.body)),
        ),
    })
    const Shot = Video.view({
      name: "Shot",
      props: Schema.Struct({ frame: Schema.Finite }),
      view: (h) =>
        Video.sized(h, { width: 24, height: 24 }, () =>
          Video.at(h, { now: at(h.props.frame) }, () => Inset(h, { slots: { body: Readout(h, {}) } })),
        ),
    })
    const exported = yield* VideoUI.prerender(Shot, { frame: 9 }, viewport)
    const live = yield* VideoUI.mount(Shot, { frame: 9 }, viewport)
    expect((yield* live.capture()).scene).toEqual(exported.scene)
    expect(JSON.stringify(exported.scene.root)).toContain('"text":"2 at 14"')
    expect(JSON.stringify(exported.scene.root)).toContain('"text":"9 at 24"')
    const next = yield* live.capture({ props: { frame: 14 } })
    expect(JSON.stringify(next.scene.root)).toContain('"text":"2 at 14"')
    expect(JSON.stringify(next.scene.root)).toContain('"text":"14 at 24"')
  }),
)

it.effect("attributes invalid slot content to the caller in export and preview", () =>
  Effect.gen(function* () {
    const Frame = Video.view({ name: "SlotFrame", slots: ["body"], view: (h) => h.group(h.slots.body) })
    const now = Video.makeNow({ age: 4 / 30, length: "1 second", fps: 30 })
    const Caller = Video.view({
      name: "SlotCaller",
      props: Schema.Struct({ text: Schema.Boolean }),
      view: (h) => {
        const body = h.props.text ? "bare text" : View.toNode(h.rect.geometry({ width: Infinity, height: 5 }))
        return Video.at(h, { now }, () => Frame(h, { slots: { body } }))
      },
    })
    for (const text of [true, false]) {
      const exported = yield* Effect.flip(VideoUI.prerender(Caller, { text }, viewport))
      const mounted = yield* VideoUI.mount(Caller, { text }, viewport)
      const previewed = yield* Effect.flip(mounted.capture())
      expect(exported.reason).toMatchObject({ _tag: "InvalidTreeError", view: "SlotCaller" })
      expect(previewed.message).toBe(exported.message)
    }
  }),
)

it.effect("keeps the drawing view across an instance, a span and its pattern in export and preview", () =>
  Effect.gen(function* () {
    const Props = Schema.Struct({ broken: Schema.Boolean })
    const Stripe = Video.view({
      name: "Stripe",
      props: Props,
      view: (h) => h.rect.geometry({ width: h.props.broken ? Infinity : 2, height: 4 }),
    })
    const Badges = Video.view({
      name: "Badges",
      props: Props,
      view: (h) => {
        const fill = h.pattern.geometry({ width: 4, height: 4 }).children(Stripe(h, { props: h.props }))
        const badge = h.label.children(h.span.style({ fill }).children("A"))
        return h.instances.variants({ badge }).placements([{ x: 0, y: 0, variant: "badge" }])
      },
    })
    const mounted = yield* VideoUI.mount(Badges, { broken: false }, viewport)
    const { scene } = yield* VideoUI.prerender(Badges, { broken: false }, viewport)
    expect(rectsOf(scene)).toEqual([{ width: 2, height: 4 }])
    expect((yield* mounted.capture()).scene).toEqual(scene)

    const exported = yield* Effect.flip(VideoUI.prerender(Badges, { broken: true }, viewport))
    const previewed = yield* Effect.flip(mounted.capture({ props: { broken: true } }))
    expect(exported.reason).toMatchObject({ _tag: "InvalidTreeError", view: "Stripe" })
    expect(previewed.message).toBe(exported.message)
    expect((yield* mounted.capture({ props: { broken: false } })).scene).toEqual(scene)
  }),
)

it("checks slot names and carries requirements from the supplied content", () => {
  const Panel = Video.view({ name: "TypedPanel", slots: ["body"], view: (h) => h.group(h.slots.body) })
  const Clock = Video.view({
    name: "TypedClock",
    reads: { time: Video.Time },
    view: (h) => h.label.children(String(Video.frame(h.reads.time))),
  })
  const Good = Video.view({ name: "TypedBoard", view: (h) => Panel(h, { slots: { body: Clock(h, {}) } }) })
  expectTypeOf<Component.Requirements<typeof Good>>().toEqualTypeOf<Component.Shared<"TimeProvider">>()

  const wrong = (h: Video.H) =>
    // @ts-expect-error the panel declares body, so the name of its slot must match
    Panel(h, { slots: { content: Clock(h, {}) } })
  expectTypeOf(wrong).toBeFunction()
})

it.effect("applies child events in a frame, and rejects Commands in the export and the preview alike", () =>
  Effect.gen(function* () {
    const activity = yield* Queue.unbounded<typeof CommandPhase.Type | "subscription">()
    const RecordActivity = Command.make("RecordActivity", { args: { phase: CommandPhase } }, ({ phase }) =>
      Queue.offer(activity, phase).pipe(Effect.as(Component.noop)),
    )
    const subscription = Subscription.make(
      "probe",
      Stream.fromEffect(Queue.offer(activity, "subscription").pipe(Effect.as(ProbeMessage.ReceivedSubscription()))),
    )
    const Frame = Video.view({ name: "ProbeFrame", slots: ["body"], view: (h) => h.group(h.slots.body) })
    const probe = (commands: boolean) =>
      Video.component({ name: "Probe", model: ProbeModel, message: ProbeMessage }).make({
        init: ($) => $.set({ ready: false, subscribed: false }),
        update: {
          ReadiedChild: ($) =>
            commands
              ? $.evolve({ ready: true }).run(RecordActivity.make({ phase: "update" }))
              : $.evolve({ ready: true }),
          ReceivedSubscription: ($) => $.evolve({ subscribed: true }),
        },
        subscriptions: () => [subscription],
        view: (h) =>
          Frame(h, { slots: { body: ReadyChild(h, { onEmit: { Ready: () => ProbeMessage.ReadiedChild() } }) } }),
      })

    // A child's event reaches its parent within the frame; subscriptions never run.
    const quiet = yield* VideoUI.prerender(probe(false), {}, viewport)
    expect(quiet.model).toEqual({ ready: true, subscribed: false })

    // A Command would run in a live preview and not in the export, so both refuse it.
    const exported = yield* Effect.flip(VideoUI.prerender(probe(true), {}, viewport))
    expect(exported.reason).toMatchObject({ _tag: "CommandIssuedError", path: "/Probe", command: "RecordActivity" })
    const live = yield* VideoUI.mount(probe(true), {}, viewport)
    const previewed = yield* Effect.flip(live.capture())
    expect(previewed.reason).toMatchObject({ _tag: "CommandIssuedError", command: "RecordActivity" })
  }),
)

it.effect("says which component threw, where, and with what", () =>
  Effect.gen(function* () {
    const Props = Schema.Struct({ frame: Film.FrameIndex })
    const Broken = Video.view({
      name: "Broken",
      props: Props,
      view: (h) => {
        const { frame } = h.props
        if (frame > 3) throw new TypeError("the title is undefined")
        return h.group()
      },
    })
    const root = yield* Effect.flip(VideoUI.prerender(Broken, { frame: Film.FrameIndex.make(5) }, viewport))
    expect(root.reason).toMatchObject({
      _tag: "ComponentFailedError",
      component: "Broken",
      path: "/Broken",
      phase: "view",
    })
    expect(root.reason._tag === "ComponentFailedError" && root.reason.cause).toBeInstanceOf(TypeError)
    expect(root.message).toBe("Broken (/Broken) failed in view: the title is undefined")

    const Parent = Video.view({
      name: "Parent",
      props: Props,
      view: (h) => {
        const { frame } = h.props
        return h.group(Broken(h, { props: { frame } }))
      },
    })
    const child = yield* Effect.flip(VideoUI.prerender(Parent, { frame: Film.FrameIndex.make(9) }, viewport))
    expect(child.reason).toMatchObject({ _tag: "ComponentFailedError", component: "Broken", phase: "view" })
    expect(child.message).toContain("the title is undefined")
  }),
)

it.effect("draws a stateless view as a whole film", () =>
  Effect.gen(function* () {
    const Bar = Video.view({
      name: "Bar",
      props: Schema.Struct({ label: Schema.String }),
      reads: { time: Video.Time },
      view: (h) => {
        const { label } = h.props
        return h.group(
          h.rect
            .geometry({ at: { x: 0, y: 0 }, width: Video.frame(h.reads.time) * 4, height: 4 })
            .style({ fill: "#FFFFFF" }),
          h.label
            .geometry({ at: { x: 0, y: 20 }, anchor: { y: "baseline" } })
            .style({ fontSize: 10, fill: "#FFFFFF" })
            .children(label),
        )
      },
    })
    const video = { width: 40, height: 24, fps: 10 }
    const whole = Film.make({
      video,
      defaultFont,
      timeline: () => Film.shot(Bar, Effect.succeed({ label: "whole" }), { length: "0.6 seconds" }),
    })
    const prepared = yield* Film.prepare(whole, undefined)
    const scene = yield* prepared.sceneAt(Film.FrameIndex.make(3))
    expect(scene.root.children[0]).toMatchObject({ _tag: "Rect", width: 12 })
  }).pipe(Effect.provide(services)),
)

it.effect("compiles groups, masks and video elements, and refuses attributes it would drop", () =>
  Effect.gen(function* () {
    const View = Video.view({
      name: "Layout",
      props: Schema.Struct({}),
      view: (h) =>
        h.group(
          h.group
            .key("card")
            .column({ gap: 4, align: "center" })
            .geometry({ at: { x: 16, y: 2 }, anchor: { x: "center", y: "start" } })
            .children(
              h.rect.geometry({ width: 10, height: 6 }).style({ fill: "#FFFFFF" }),
              h.rect.geometry({ width: 4, height: 6 }).style({ fill: "#FFFFFF" }),
            ),
          h.group.style({ blur: 2, shadow: { x: 1, y: 1, blur: 2, color: "#000000" }, blend: "screen" }).children(
            h.mask(
              h.ellipse
                .geometry({ at: { x: 8, y: 8 }, anchor: "center", width: 16, height: 16 })
                .style({ fill: "#FFFFFF" }),
            ),
            h.video
              .source(Assets.video("clip", "clip.mp4"))
              .time(0.5)
              .geometry({ at: { x: 0, y: 0 }, width: 16, height: 16 })
              .style({ fit: "cover" }),
          ),
        ),
    })
    const { scene } = yield* VideoUI.prerender(View, {}, viewport)
    expect(scene.root.children[0]).toMatchObject({
      _tag: "Group",
      key: "card",
      at: { x: 16, y: 2 },
      anchor: { x: "center", y: "start" },
      layout: { direction: "column", gap: 4, align: "center" },
    })
    expect(scene.root.children[1]).toMatchObject({
      blur: 2,
      blend: "screen",
      mask: [{ _tag: "Ellipse" }],
      children: [{ _tag: "Video", time: 0.5, fit: "cover" }],
    })

    const Attributed = Video.view({
      name: "Attributed",
      props: Schema.Struct({}),
      view: (h) => h.group.attr("class", "x"),
    })
    const error = yield* Effect.flip(VideoUI.prerender(Attributed, {}, viewport))
    expect(error.message).toBe("A video group takes no attributes (class); use its methods")
    expect(error.reason).toMatchObject({ _tag: "InvalidTreeError", view: "Attributed" })
  }),
)

it.effect("reports conflicting layouts in the export and the preview alike", () =>
  Effect.gen(function* () {
    const Flipped = Video.view({
      name: "Flipped",
      view: (h) => {
        const row = h.group.row({ gap: 8, align: "baseline", wrap: true })
        // @ts-expect-error a film run without type checking must still report the conflict
        return row.column().children(h.rect.geometry({ width: 10, height: 10 }))
      },
    })
    const exported = yield* Effect.flip(VideoUI.prerender(Flipped, {}, viewport))
    const mounted = yield* VideoUI.mount(Flipped, {}, viewport)
    const previewed = yield* Effect.flip(mounted.capture())
    expect(exported.reason).toMatchObject({ _tag: "InvalidTreeError", view: "Flipped" })
    expect(exported.message).toBe(
      "This group already uses .row(). Choose .row() or .column(), or nest another group to use both.",
    )
    expect(previewed.message).toBe(exported.message)

    const Stack = Video.view({
      name: "Stack",
      // @ts-expect-error explicit overlap is a choice too, even through a layer's style
      view: (h) => h.layer.overlap().style({ resolution: 0.5 }).row(),
    })
    const error = yield* Effect.flip(VideoUI.prerender(Stack, {}, viewport))
    expect(error.message).toContain("This layer already uses .overlap()")
  }),
)

it.effect("keeps grid columns across revisions and lets a cell choose its own layout", () =>
  Effect.gen(function* () {
    const grid = Video.tags.group.grid({ columns: 2, gap: 4 })
    const Board = Video.view({
      name: "Board",
      view: (h) => grid.children(h.group(h.rect.geometry({ width: 8, height: 8 })).row()).grid({ gap: 8 }),
    })
    const { scene } = yield* VideoUI.prerender(Board, {}, viewport)
    expect(scene.root.layout).toEqual({ direction: "grid", columns: 2, gap: 8 })
    expect(scene.root.children).toMatchObject([{ layout: { direction: "row" } }])
  }),
)

it("keeps a layout choice through helpers, branches and new child requirements", () => {
  const base = Video.tags.group.geometry({ width: 360 })
  const stack = (panel: typeof base) => panel.column()
  // @ts-expect-error a row is no longer an undecided group
  stack(base.row())
  const maybeRow = (wide: boolean) => (wide ? base.row() : base)
  // @ts-expect-error one branch already chose a row
  maybeRow(true).column()
  // @ts-expect-error the first grid call needs columns
  Video.tags.layer.grid({ gap: 8 })
  // @ts-expect-error a grid always needs columns
  Video.tags.layer.grid({ columns: 2 }).grid({ columns: undefined })
  const Clock = Video.view({
    name: "Clock",
    reads: { time: Video.Time },
    view: (h) => h.label.children(String(Video.frame(h.reads.time))),
  })
  const Board = Video.view({
    name: "Board",
    view: (h) => {
      const wall = h.layer
        .grid({ columns: 2 })
        .children(Clock(h, {}))
        .forward((node) => node)
      // @ts-expect-error adding the clock preserves the grid
      wall.overlap()
      return wall.grid({ gap: 8 }).style({ sampling: "pixelated" })
    },
  })
  expectTypeOf<Component.Requirements<typeof Board>>().toEqualTypeOf<Component.Shared<"TimeProvider">>()
})

it.effect("refuses lines on a curve", () =>
  Effect.gen(function* () {
    const Curved = Video.view({
      name: "Curved",
      view: (h) =>
        h.label
          .geometry({ path: { d: "M 0 0 L 300 0" } })
          .style({ fontSize: 20, fill: "#FFFFFF", maxLines: 1 })
          .children("along"),
    })
    const error = yield* Effect.flip(VideoUI.prerender(Curved, {}, viewport))
    expect(error.message).toContain("one line along its curve, so maxLines has no say on it: remove it")
  }),
)

it.effect("takes a point past its box's edges, and clamps a size's share as it clamps pixels", () =>
  Effect.gen(function* () {
    const Edges = Video.view({
      name: "Edges",
      view: (h) =>
        h.group(
          h.rect.geometry({ at: { x: "110%", y: "-20%" }, width: `${1e-9 * 100}%`, height: "-0.4%" }),
          h.rect.geometry({ width: "100.5%", height: 4 }),
        ),
    })
    const { scene } = yield* VideoUI.prerender(Edges, {}, viewport)
    expect(scene.root.children).toMatchObject([
      { at: { x: "110%", y: "-20%" }, width: `${1e-9 * 100}%`, height: "0%" },
      { width: "100%" },
    ])
  }),
)

it.effect("names the view that drew a value the scene doesn't take, and the value", () =>
  Effect.gen(function* () {
    const Door = Video.view({
      name: "Door",
      props: Schema.Struct({ open: Schema.Finite }),
      // Half open, over a span that's 0 long: 0 / 0.
      view: (h) => {
        const { open } = h.props
        return h.group(
          h.rect.geometry({ at: { x: 0, y: 0 }, width: 10, height: 10 }),
          h.path.d(`M 12 ${open / open} L 40 ${open / open}`).style({ stroke: { paint: "#FFFFFF", width: 1 } }),
        )
      },
    })
    const Room = Video.view({
      name: "Room",
      props: Schema.Struct({ open: Schema.Finite }),
      view: (h) => {
        const { open } = h.props
        return h.group(
          h.group(h.rect.geometry({ at: { x: 0, y: 0 }, width: 4, height: 4 })),
          Door(h, { props: { open } }),
        )
      },
    })
    const error = yield* Effect.flip(VideoUI.prerender(Room, { open: 0 }, viewport))
    expect(error.reason).toMatchObject({ _tag: "InvalidTreeError", view: "Door" })
    expect(error.message).toBe(
      'The view "Door" drew an invalid scene: Expected SVG path data beginning with a move (M or m), with complete commands and finite coordinates, got "M 12 NaN L 40 NaN"\n  at ["root"]["children"][1]["children"][1]["d"]',
    )
    // A number the scene refuses is shown as it is, and the view that drew it named.
    const Bar = Video.view({
      name: "Bar",
      props: Schema.Struct({ scale: Schema.Finite }),
      view: (h) => {
        const { scale } = h.props
        return h.group(h.rect.geometry({ at: { x: 0, y: 0 }, width: 4 / scale, height: 4 }))
      },
    })
    const bar = yield* Effect.flip(VideoUI.prerender(Bar, { scale: 0 }, viewport))
    expect(bar.message).toMatch(/^The view "Bar" drew an invalid scene: .*Infinity/)

    // A view that returns a mask or a span is named for what's wrong inside it, not the view around.
    const Reveal = Video.view({
      name: "Reveal",
      props: Schema.Struct({ open: Schema.Finite }),
      view: (h) => {
        const { open } = h.props
        return h.mask(h.path.d(`M 0 0 L ${open / open} 4`).style({ fill: "#FFFFFF" }))
      },
    })
    const Badge = Video.view({
      name: "Badge",
      props: Schema.Struct({ open: Schema.Finite }),
      view: (h) => {
        const { open } = h.props
        return h.span.style({ fontSize: open / open }).children("new")
      },
    })
    const Hall = Video.view({
      name: "Hall",
      props: Schema.Struct({ open: Schema.Finite, badge: Schema.Boolean }),
      view: (h) => {
        const { open, badge } = h.props
        return badge
          ? h.label
              .geometry({ at: { x: 0, y: 10 }, anchor: { y: "baseline" } })
              .children("a ", Badge(h, { props: { open } }))
          : h.group(h.rect.geometry({ at: { x: 0, y: 0 }, width: 4, height: 4 }), Reveal(h, { props: { open } }))
      },
    })
    const masked = yield* Effect.flip(VideoUI.prerender(Hall, { open: 0, badge: false }, viewport))
    expect(masked.reason).toMatchObject({ _tag: "InvalidTreeError", view: "Reveal" })
    const spanned = yield* Effect.flip(VideoUI.prerender(Hall, { open: 0, badge: true }, viewport))
    expect(spanned.reason).toMatchObject({ _tag: "InvalidTreeError", view: "Badge" })

    // A bad texture size belongs to the view that supplied the input.
    const Plain = Pixels.source("Plain", { params: Schema.Struct({}), draw: ({ rgba }) => rgba.fill(255) })
    const Wall = Video.view({
      name: "Wall",
      props: Schema.Struct({ open: Schema.Finite }),
      view: (h) => {
        const { open } = h.props
        return h.pixels
          .source(Plain.with({}), {
            screen: Video.texture({ width: open / open, height: 4 }, h.rect.geometry({ width: 4, height: 4 })),
          })
          .geometry({ at: { x: 0, y: 0 }, width: 4, height: 4 })
      },
    })
    const textured = yield* Effect.flip(VideoUI.prerender(Wall, { open: 0 }, viewport))
    expect(textured.reason).toMatchObject({ _tag: "InvalidTreeError", view: "Wall" })
  }),
)

it.effect("lays a view out at another size, where it's placed", () =>
  Effect.gen(function* () {
    const Card = Video.view({
      name: "Card",
      reads: { size: Video.Size },
      view: (h) => h.rect.geometry({ at: { x: 0, y: 0 }, width: h.reads.size.width, height: h.reads.size.height }),
    })
    const Split = Video.view({
      name: "Split",
      view: (h) =>
        h.group(
          Video.sized(h, { key: "left", width: 20, height: 24 }, () => Card(h, {})),
          // Sized wider after, its box is wider, and what it draws is still laid out at 20 by 24.
          Video.sized(h, { key: "right", width: 20, height: 24 }, () => Card(h, {})).geometry({
            at: { x: 20, y: 0 },
            width: 30,
          }),
        ),
    })
    const { scene } = yield* VideoUI.prerender(Split, {}, { width: 50, height: 24 })
    expect(rectsOf(scene).map((rect) => rect.width === 20)).toEqual([true, true])
    expect(scene.root.children[1]).toMatchObject({
      key: "right",
      at: { x: 20, y: 0 },
      width: 30,
      children: [{ width: 20, height: 24 }],
    })
  }),
)

it.effect("lays out textures side by side, and one inside another, each at its own size", () =>
  Effect.gen(function* () {
    const Plain = Pixels.source("Plain", { params: Schema.Struct({}), draw: ({ rgba }) => rgba.fill(255) })
    const Fill = Video.view({
      name: "Fill",
      reads: { size: Video.Size },
      view: (h) => h.rect.geometry({ at: { x: 0, y: 0 }, width: h.reads.size.width, height: h.reads.size.height }),
    })
    // Two textures of one source, side by side, and a third in a pixels inside the second.
    const Screens = Video.view({
      name: "Screens",
      view: (h) =>
        h.pixels
          .source(Plain.with({}), {
            left: Video.texture({ width: 8, height: 6 }, Fill(h, {})),
            right: Video.texture({ width: 12, height: 10 }, [
              Fill(h, {}),
              h.pixels
                .source(Plain.with({}), { inner: Video.texture({ width: 4, height: 2 }, Fill(h, {})) })
                .geometry({ at: { x: 0, y: 0 }, width: 12, height: 10 }),
            ]),
          })
          .geometry({ at: { x: 0, y: 0 }, width: 40, height: 24 }),
    })
    // A world in a world, as a TV showing itself: one helper draws its texture at every depth,
    // and another view draws it again.
    const World = (h: Video.H, depth: number): Video.Content =>
      h.group(
        h.pixels
          .key(`screen-${depth}`)
          .source(Plain.with({}), { screen: Video.texture({ width: 6 + depth, height: 3 }, Fill(h, {})) })
          .geometry({ at: { x: 0, y: 0 }, width: 40, height: 24 }),
        depth > 0 ? World(h, depth - 1) : h.group(),
      )
    const Small = Video.view({ name: "Small", view: (h) => World(h, 0) })
    const Tv = Video.view({ name: "Tv", view: (h) => h.group(World(h, 2), Small(h, {})) })
    // `Video.Content`, which the helper returns, may read any of what a film shares.
    const { fonts } = yield* Assets.load(assets, { fps: 30, width: 40 })
    const nested = yield* VideoUI.prerender(
      Tv,
      {},
      { width: 40, height: 24 },
      {
        shared: [
          [Video.Size, { width: 40, height: 24 }],
          [Video.Fonts, fonts],
          [Video.Time, Video.makeNow({ age: 0, length: "1 second", fps: 30 })],
        ],
      },
    )
    expect(rectsOf(nested.scene).map((rect) => String(rect.width))).toEqual(["8", "7", "6", "6"])
    const { scene } = yield* VideoUI.prerender(
      Screens,
      {},
      { width: 40, height: 24 },
      { shared: [[Video.Size, { width: 40, height: 24 }]] },
    )
    const sizes = rectsOf(scene).map((rect) => `${String(rect.width)}×${String(rect.height)}`)
    expect(sizes).toEqual(["8×6", "12×10", "4×2"])
  }).pipe(Effect.provide(services)),
)

it.effect("gives what a texture holds its size, so a view that reads it only there needs no other", () =>
  Effect.gen(function* () {
    const Plain = Pixels.source("Plain", { params: Schema.Struct({}), draw: ({ rgba }) => rgba.fill(255) })
    const Fill = Video.view({
      name: "Fill",
      reads: { size: Video.Size },
      view: (h) => h.rect.geometry({ at: { x: 0, y: 0 }, width: h.reads.size.width, height: 1 }),
    })
    // Rendered with nothing shared: the texture is the only owner of its size the view needs.
    const Screen = Video.view({
      name: "Screen",
      view: (h) =>
        h.pixels
          .source(Plain.with({}), { a: Video.texture({ width: 2, height: 2 }, Fill(h, {})) })
          .geometry({ at: { x: 0, y: 0 }, width: 4, height: 4 }),
    })
    const { scene } = yield* VideoUI.prerender(Screen, {}, { width: 4, height: 4 })
    expect(rectsOf(scene).map((rect) => String(rect.width))).toEqual(["2"])
  }),
)

it.effect("draws a stateful component's textures through a view, each at its own size", () =>
  Effect.gen(function* () {
    const Plain = Pixels.source("Plain", { params: Schema.Struct({}), draw: ({ rgba }) => rgba.fill(255) })
    const Fill = Video.view({
      name: "Fill",
      reads: { size: Video.Size },
      view: (h) => h.rect.geometry({ at: { x: 0, y: 0 }, width: h.reads.size.width, height: h.reads.size.height }),
    })
    const Screen = (h: Video.H, width: number) =>
      h.pixels
        .source(Plain.with({}), { screen: Video.texture({ width, height: 3 }, Fill(h, {})) })
        .geometry({ at: { x: 0, y: 0 }, width: 40, height: 24 })
    // Two textures of one name, drawn by a view the component places with its Model.
    const Screens = Video.view({
      name: "Screens",
      props: Schema.Struct({ wide: Schema.Finite }),
      view: (h) => {
        const { wide } = h.props
        return h.group(Screen(h, 5).key("left"), Screen(h, wide).key("right"))
      },
    })
    const Wall = Video.component({
      name: "Wall",
      model: Schema.Struct({ wide: Schema.Finite }),
      message: Schema.Never,
    }).make({ init: () => ({ wide: 9 }), update: {}, view: (h, model) => Screens(h, { props: { wide: model.wide } }) })
    const shared = { shared: [[Video.Size, { width: 40, height: 24 }]] } as const
    const { scene } = yield* VideoUI.prerender(Wall, {}, { width: 40, height: 24 }, shared)
    expect(rectsOf(scene).map((rect) => String(rect.width))).toEqual(["5", "9"])
    // The same helper works directly in the stateful view.
    const Direct = Video.component({ name: "Direct", model: Schema.Struct({}), message: Schema.Never }).make({
      init: () => ({}),
      update: {},
      view: (h) => Screen(h, 5),
    })
    const direct = yield* VideoUI.prerender(Direct, {}, { width: 40, height: 24 }, shared)
    expect(rectsOf(direct.scene).map((rect) => rect.width)).toEqual([5])
  }),
)

it.effect("replays recorded edits into a Model, and refuses edits that issue Commands", () =>
  Effect.gen(function* () {
    const Edit = UiSchema.TaggedEnum({ Retitle: { title: Schema.String }, Shout: {} })
    const Noisy = Command.make("Noisy", { args: {} }, () => Effect.succeed(Component.noop))
    const Titled = Video.component({
      name: "Titled",
      props: Schema.Struct({ title: Schema.String }),
      model: Schema.Struct({ title: Schema.String }),
      message: Edit,
      slots: ["body"],
    }).make({
      init: ({ props }) => ({ title: props.title }),
      update: { Retitle: ($, { title }) => $.evolve({ title }), Shout: ($) => $.run(Noisy.make({})) },
      view: (h, model) => h.group(h.label.children(model.title), h.slots.body),
    })
    // Written in the call: any frame is asked for, not only the ones recorded.
    const modelAt = Replay.prepare({
      component: Titled,
      initialProps: { title: "First" },
      events: [
        { frame: 5, message: Edit.Retitle({ title: "Second" }) },
        { frame: 8, message: Edit.Shout() },
      ],
    })
    const frame: number = 3
    expect(yield* modelAt(frame)).toEqual({ title: "First" })
    expect(yield* modelAt(6)).toEqual({ title: "Second" })
    const error = yield* Effect.flip(modelAt(9))
    expect(error).toMatchObject({ _tag: "ReplayError", frame: 9, issued: "Commands" })
    // Between two frames, as slow motion draws, it fails the same way.
    expect(yield* Effect.flip(modelAt(8.5))).toMatchObject({ _tag: "ReplayError", frame: 8.5 })
  }),
)
