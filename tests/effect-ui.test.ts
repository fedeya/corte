import { BunServices } from "@effect/platform-bun"
import { Command, Component, Subscription, UiSchema } from "@effect/ui"
import { expect, it } from "@effect/vitest"
import { Effect, Queue, Schema, Stream } from "effect"
import { assets } from "../examples/hello-video/settings.ts"
import { Captions, Composition, Replay, Scene, Sequence, Video, VideoUI } from "corte"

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
        view: (h) => h.group(ReadyChild(h, { onEmit: { Ready: () => ProbeMessage.ReadiedChild() } })),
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
    const Props = Schema.Struct({ frame: Composition.FrameIndex })
    const Broken = Video.view({
      name: "Broken",
      props: Props,
      view: (h, { frame }) => {
        if (frame > 3) throw new TypeError("the title is undefined")
        return h.group()
      },
    })
    const root = yield* Effect.flip(VideoUI.prerender(Broken, { frame: Composition.FrameIndex.make(5) }, viewport))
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
      view: (h, { frame }) => h.group(Broken(h, { props: { frame } })),
    })
    const child = yield* Effect.flip(VideoUI.prerender(Parent, { frame: Composition.FrameIndex.make(9) }, viewport))
    expect(child.reason).toMatchObject({ _tag: "ComponentFailedError", component: "Broken", phase: "view" })
    expect(child.message).toContain("the title is undefined")
  }),
)

it.effect("draws a stateless view as a whole composition, as sequence shots, and as burned-in captions", () =>
  Effect.gen(function* () {
    const Bar = Video.view({
      name: "Bar",
      props: Schema.Struct({ frame: Composition.FrameIndex, label: Schema.String }),
      view: (h, { frame, label }) =>
        h.group(
          h.rect.geometry({ x: 0, y: 0, width: frame * 4, height: 4 }).style({ fill: "#FFFFFF" }),
          h.label.geometry({ x: 0, y: 20 }).style({ fontSize: 10, fill: "#FFFFFF" }).children(label),
        ),
    })
    const video = { width: 40, height: 24, fps: 10, durationInFrames: 6 }
    const whole = VideoUI.composition({ video, assets, component: Bar, props: (frame) => ({ frame, label: "whole" }) })
    const prepared = yield* Composition.prepare(whole, undefined)
    const scene = yield* prepared.sceneAt(Composition.FrameIndex.make(3))
    expect(scene.root.children[0]).toMatchObject({ kind: "rect", paint: { width: 12 } })

    const Caption = Video.view({
      name: "Caption",
      props: Schema.Struct({ caption: Captions.Active }),
      view: (h, { caption }) =>
        h.label
          .geometry({ x: 20, y: 22 })
          .style({ fontSize: 8, fill: "#FFFF00", anchor: "middle" })
          .children(caption.text),
    })
    const sequence = Sequence.make({
      format: { width: 40, height: 24, fps: 10 },
      assets,
      captions: { draw: VideoUI.overlay(Caption, (caption) => ({ caption })) },
      scenes: [
        { name: "a", durationInFrames: 4, render: VideoUI.shot(Bar, (frame) => ({ frame, label: "a" })) },
        {
          name: "b",
          durationInFrames: 4,
          render: VideoUI.shot(Bar, (frame, at) => ({ frame, label: `b at ${at.global}` })),
          clips: [{ source: { kind: "wav", bytes: new Uint8Array(0) }, durationInFrames: 3, caption: "hi" }],
        },
      ],
    })
    const shots = yield* Composition.prepare(sequence, undefined)
    const sixth = yield* shots.sceneAt(Composition.FrameIndex.make(5))
    const texts = (node: Scene.Node): ReadonlyArray<string> =>
      node.kind === "group" ? node.children.flatMap(texts) : node.kind === "text" ? [node.text] : []
    expect(texts(sixth.root)).toEqual(["b at 5", "hi"])
  }).pipe(Effect.provide(BunServices.layer)),
)

it.effect("compiles stacks, masks and video elements, and refuses attributes it would drop", () =>
  Effect.gen(function* () {
    const View = Video.view({
      name: "Layout",
      props: Schema.Struct({}),
      view: (h) =>
        h.group(
          h.stack
            .gap(4)
            .align("center")
            .translateBy({ x: 16, y: 2 })
            .children(
              h.rect.geometry({ x: 0, y: 0, width: 10, height: 6 }).style({ fill: "#FFFFFF" }),
              h.rect.geometry({ x: 0, y: 0, width: 4, height: 6 }).style({ fill: "#FFFFFF" }),
            ),
          h.group
            .blur(2)
            .shadow({ x: 1, y: 1, blur: 2, color: "#000000" })
            .blend("screen")
            .children(
              h.mask(h.ellipse.geometry({ cx: 8, cy: 8, rx: 8, ry: 8 }).style({ fill: "#FFFFFF" })),
              h.video
                .source(Scene.AssetId.make("clip"))
                .time(0.5)
                .geometry({ x: 0, y: 0, width: 16, height: 16 })
                .style({ fit: "cover" }),
            ),
        ),
    })
    const { scene } = yield* VideoUI.prerender(View, {}, viewport)
    expect(scene.root.children[0]).toMatchObject({
      kind: "group",
      stack: { gap: 4, align: "center" },
      translate: { x: 16, y: 2 },
    })
    expect(scene.root.children[1]).toMatchObject({
      blur: 2,
      blend: "screen",
      mask: [{ kind: "ellipse" }],
      children: [{ kind: "video", paint: { time: 0.5, fit: "cover" } }],
    })

    const Attributed = Video.view({
      name: "Attributed",
      props: Schema.Struct({}),
      view: (h) => h.group.attr("class", "x"),
    })
    const error = yield* Effect.flip(VideoUI.prerender(Attributed, {}, viewport))
    expect(error.message).toBe("A video group takes no attributes (class); use its methods")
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
    }).make({
      init: ({ props }) => ({ title: props.title }),
      update: { Retitle: ($, { title }) => $.evolve({ title }), Shout: ($) => $.run(Noisy.make({})) },
      view: (h) => h.group(),
    })
    const edits: ReadonlyArray<{ readonly frame: number; readonly message: typeof Edit.Type }> = [
      { frame: 5, message: Edit.Retitle({ title: "Second" }) },
      { frame: 8, message: Edit.Shout() },
    ]
    const modelAt = Replay.prepare({ component: Titled, initialProps: { title: "First" }, events: edits })
    expect(yield* modelAt(3)).toEqual({ title: "First" })
    expect(yield* modelAt(6)).toEqual({ title: "Second" })
    const error = yield* Effect.flip(modelAt(9))
    expect(error).toMatchObject({ _tag: "ReplayError", frame: 9, issued: "Commands" })
  }),
)
