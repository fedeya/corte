import { BunServices } from "@effect/platform-bun"
import { expect, it } from "@effect/vitest"
import { expectTypeOf } from "vitest"
import { Effect, Schema } from "effect"
import { assets } from "../examples/hello-video/settings.ts"
import { Assets, Captions, Composition, Replay, Sequence, Video, VideoUI } from "corte"
import type { Scene } from "corte"

/** What a voice that was never recorded fails with. */
class NoSuchVoice extends Schema.TaggedError<NoSuchVoice>()("NoSuchVoice", { voice: Schema.String }) {}

const viewport = { width: 40, height: 24 }

const texts = (node: Scene.Node): ReadonlyArray<string> =>
  node.kind === "group" ? node.children.flatMap(texts) : node.kind === "text" ? [node.text] : []

const Line = (h: Video.H, text: string) =>
  h.label.geometry({ x: 0, y: 10 }).style({ fontSize: 8, fill: "#FFFFFF" }).children(text)

// A component that reads the moment, and takes no frame.
const Clock = Video.view({
  name: "Clock",
  props: Schema.Struct({ label: Schema.String }),
  reads: { time: Video.Time },
  view: (h, { label }) => {
    const now = h.reads.time
    return Line(h, `${label} ${now.frame}/${now.durationInFrames}`)
  },
})

// One that never reads the moment: its windows, and the readers and helpers in them, do.
const Film = Video.view({
  name: "Film",
  view: (h) =>
    h.group(
      Clock(h, { key: "shot", props: { label: "shot" } }),
      Video.during(h, { key: "late", from: 2, durationInFrames: 3 }, (now) =>
        h.group(
          Clock(h, { props: { label: "late" } }),
          Line(h, `helper ${now.frame} hit ${Video.cue(now, "hit").start} beat ${now.global}`),
          Video.during(h, { key: "inner", from: 1 }, () => Clock(h, { props: { label: "inner" } })),
        ),
      ),
    ),
})

const format = { width: 40, height: 24, fps: 10 }

it.effect("shares the shot's moment, and each window's, with the components below", () =>
  Effect.gen(function* () {
    const sequence = Sequence.make({
      format,
      assets,
      scenes: [
        { name: "a", durationInFrames: 4, render: VideoUI.shot(Film) },
        { name: "b", durationInFrames: 8, cues: { hit: 4 }, render: VideoUI.shot(Film) },
      ],
    })
    const prepared = yield* Composition.prepare(sequence, undefined)
    const at = (frame: number) =>
      prepared.sceneAt(Composition.FrameIndex.make(frame)).pipe(Effect.map((scene) => texts(scene.root)))

    // Before the window opens, and after it closes, nothing in it is drawn.
    expect(yield* at(4)).toEqual(["shot 0/8"])
    expect(yield* at(9)).toEqual(["shot 5/8"])
    // Inside it, frames, length and cues count from where it opens; the film's frame doesn't move.
    expect(yield* at(7)).toEqual(["shot 3/8", "late 1/3", "helper 1 hit 2 beat 7", "inner 0/2"])
    // Every shot has every cue of the film, in its own frames: the hit is at 8 in the first shot's.
    expect(yield* at(2)).toEqual(["shot 2/4", "late 0/3", "helper 0 hit 6 beat 2"])
  }).pipe(Effect.provide(BunServices.layer)),
)

it.effect("fails a frame that asks for a cue the film doesn't have, typed, with the names it has", () =>
  Effect.gen(function* () {
    const Late = Video.view({
      name: "Late",
      reads: { time: Video.Time },
      view: (h) => Line(h, `${Video.cue(h.reads.time, "late").start}`),
    })
    const sequence = Sequence.make({
      format,
      assets,
      scenes: [{ name: "only", durationInFrames: 4, cues: { hit: 2 }, render: VideoUI.shot(Late) }],
    })
    const prepared = yield* Composition.prepare(sequence, undefined)
    const error = yield* Effect.flip(prepared.sceneAt(Composition.FrameIndex.make(0)))
    expect(error).toMatchObject({
      _tag: "SceneError",
      cause: { _tag: "SceneTreeError", reason: { _tag: "MissingCue", cue: "late", known: ["hit"] } },
    })
    expect(error.message).toContain(`No cue is named "late": there are hit`)
  }).pipe(Effect.provide(BunServices.layer)),
)

it.effect("draws a whole composition from the moment and the fonts, with no props", () =>
  Effect.gen(function* () {
    const Measured = Video.view({
      name: "Measured",
      reads: { time: Video.Time, fonts: Video.Fonts },
      view: (h) =>
        Line(h, `${h.reads.time.frame} ${Video.textWidth(h.reads.fonts, "corte", 10) > 0 ? "measured" : "unmeasured"}`),
    })
    const whole = VideoUI.composition({ video: { ...format, durationInFrames: 6 }, assets, component: Measured })
    const prepared = yield* Composition.prepare(whole, undefined)
    expect(texts((yield* prepared.sceneAt(Composition.FrameIndex.make(3))).root)).toEqual(["3 measured"])
  }).pipe(Effect.provide(BunServices.layer)),
)

it.effect("draws at a moment of its own, whatever the moment around it", () =>
  Effect.gen(function* () {
    const Callback = Video.view({
      name: "Callback",
      reads: { time: Video.Time },
      view: (h) =>
        h.group(
          Line(h, `here ${h.reads.time.frame}`),
          // Another stretch of the same film, 30 frames on, at its frame 40: a window in it counts
          // from its moment, and its film's frame is where that stretch is.
          Video.at(h, { key: "then", from: 30, durationInFrames: 60, frame: 40 }, (now) =>
            h.group(
              Clock(h, { props: { label: "then" } }),
              Line(h, `global ${now.global}`),
              Video.during(h, { key: "late", from: 30 }, (late) => Line(h, `late ${late.frame}`)),
            ),
          ),
        ),
    })
    const whole = VideoUI.composition({ video: { ...format, durationInFrames: 6 }, assets, component: Callback })
    const prepared = yield* Composition.prepare(whole, undefined)
    expect(texts((yield* prepared.sceneAt(Composition.FrameIndex.make(3))).root)).toEqual([
      "here 3",
      "then 40/60",
      "global 70",
      "late 10",
    ])

    // A moment of its own needs nothing above it: a film inside the film keeps its own time.
    const moment = { frame: 0, durationInFrames: 30, fps: 10, global: 0, cues: {} }
    const Root = Video.view({
      name: "Root",
      view: (h) => Video.at(h, { key: "reel", moment }, () => Clock(h, { props: { label: "reel" } })),
    })
    expect(texts((yield* VideoUI.prerender(Root, {}, viewport)).scene.root)).toEqual(["reel 0/30"])
    // A moment that can't be is refused when it's drawn.
    const Broken = Video.view({
      name: "Broken",
      view: (h) => Video.at(h, { moment: { ...moment, fps: 0 } }, () => Clock(h, { props: { label: "never" } })),
    })
    expect((yield* Effect.flip(VideoUI.prerender(Broken, {}, viewport))).message).toContain("fps")
  }).pipe(Effect.provide(BunServices.layer)),
)

/** A moment of ten frames, at `frame`. */
const momentAt = (frame: number) => ({ frame, durationInFrames: 10, fps: 10, global: frame, cues: {} })

it.effect("renders and mounts a component that reads the moment, at the moment it's given", () =>
  Effect.gen(function* () {
    const once = yield* VideoUI.prerender(Clock, { label: "once" }, viewport, { moment: momentAt(4) })
    expect(texts(once.scene.root)).toEqual(["once 4/10"])

    const live = yield* VideoUI.mount(Clock, { label: "live" }, viewport, { moment: momentAt(0) })
    expect(texts((yield* live.capture()).scene.root)).toEqual(["live 0/10"])
    expect(texts((yield* live.capture({ moment: momentAt(7) })).scene.root)).toEqual(["live 7/10"])
    // The same moment again draws the same frame.
    expect(texts((yield* live.capture({ moment: momentAt(7) })).scene.root)).toEqual(["live 7/10"])
    expect(texts((yield* live.capture({ props: { label: "edited" } })).scene.root)).toEqual(["edited 7/10"])

    const { fonts } = yield* Assets.load(assets, { fps: 10, width: 40 })
    const Measured = Video.view({
      name: "Measured",
      reads: { fonts: Video.Fonts },
      view: (h) => Line(h, `${Math.round(Video.textWidth(h.reads.fonts, "corte", 10))}`),
    })
    const measured = yield* VideoUI.prerender(Measured, {}, viewport, { moment: momentAt(0), fonts })
    expect(Number(texts(measured.scene.root)[0])).toBeGreaterThan(0)
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
)

it.effect("hands burned-in captions the film's moment, cues included", () =>
  Effect.gen(function* () {
    const Caption = Video.view({
      name: "Caption",
      props: Schema.Struct({ caption: Captions.Active }),
      reads: { time: Video.Time },
      view: (h, { caption }) =>
        Line(h, `${caption.text} at ${h.reads.time.frame}, hit ${Video.cue(h.reads.time, "hit").start}`),
    })
    const sequence = Sequence.make({
      format,
      assets,
      captions: { draw: VideoUI.overlay(Caption, (caption) => ({ caption })) },
      scenes: [
        {
          name: "only",
          durationInFrames: 6,
          cues: { hit: 2 },
          render: VideoUI.shot(Film),
          clips: [{ source: { kind: "wav", bytes: new Uint8Array(0) }, durationInFrames: 4, caption: "hi" }],
        },
      ],
    })
    const prepared = yield* Composition.prepare(sequence, undefined)
    expect(texts((yield* prepared.sceneAt(Composition.FrameIndex.make(1))).root)).toContain("hi at 1, hit 2")
  }).pipe(Effect.provide(BunServices.layer)),
)

it.effect("reads the moment where there is one, and goes without where there isn't", () =>
  Effect.gen(function* () {
    const Maybe = Video.view({
      name: "Maybe",
      reads: { time: { owner: Video.Time, optional: true } },
      view: (h) => Line(h, h.reads.time === undefined ? "still" : `frame ${h.reads.time.frame}`),
    })
    expect(texts((yield* VideoUI.prerender(Maybe, {}, viewport)).scene.root)).toEqual(["still"])
    const moment = { frame: 5, durationInFrames: 10, fps: 10, global: 5, cues: {} }
    expect(texts((yield* VideoUI.prerender(Maybe, {}, viewport, { moment })).scene.root)).toEqual(["frame 5"])
  }),
)

it("needs a moment above every reader and every window, before it runs", () => {
  // A reader has no moment to read without a Video.Time above it, nor has a window, to open.
  expectTypeOf(VideoUI.prerender(Clock, { label: "orphan" }, viewport)).not.toExtend<Effect.Effect<unknown, unknown>>()
  expectTypeOf(VideoUI.prerender(Film, {}, viewport)).not.toExtend<Effect.Effect<unknown, unknown>>()
  // Given one, neither needs anything.
  const given = VideoUI.prerender(Film, {}, viewport, {
    moment: { frame: 0, durationInFrames: 1, fps: 10, global: 0, cues: {} },
  })
  expectTypeOf(given).toExtend<Effect.Effect<unknown, unknown>>()
  // The key names the moment; only VideoUI, a window or `Video.at` provide one.
  expectTypeOf(Video.Time).not.toBeFunction()
})

it.effect("waits for no audio it doesn't keep time with, and takes slow motion and unkeyed windows", () =>
  Effect.gen(function* () {
    // The audio is an Effect that fails: a component that reads no cue never asks for it.
    const audio = Effect.fail(new NoSuchVoice({ voice: "narrator" }))
    const Slow = Video.view({
      name: "Slow",
      reads: { time: Video.Time },
      view: (h) => {
        const now = h.reads.time
        return h.group(
          // Half speed: another stretch of the film, drawn at half its frame.
          Video.at(h, { from: 0, durationInFrames: now.durationInFrames, frame: now.frame / 2 }, (now) =>
            Line(h, `slow ${now.frame}`),
          ),
          // Two windows with no key: each is keyed by where it opens.
          Video.during(h, { durationInFrames: 3 }, () => Line(h, "first")),
          Video.during(h, { from: 3 }, () => Line(h, "then")),
        )
      },
    })
    const whole = VideoUI.composition({ video: { ...format, durationInFrames: 6 }, assets, audio, component: Slow })
    const prepared = yield* Composition.prepare(whole, undefined)
    expect(texts((yield* prepared.sceneAt(Composition.FrameIndex.make(5))).root)).toEqual(["slow 2.5", "then"])
  }).pipe(Effect.provide(BunServices.layer)),
)

it.effect("refuses to replay an edit that reads shared state, typed", () =>
  Effect.gen(function* () {
    const Edited = Video.component({
      name: "Edited",
      model: Schema.Struct({ at: Schema.Finite }),
      message: Schema.TaggedStruct("Edited", {}),
      reads: { time: Video.Time },
    }).make({ init: () => ({ at: 0 }), update: ($) => ({ at: $.reads.time.frame }), view: (h) => h.group() })
    const edits: ReadonlyArray<{ readonly frame: number; readonly message: { readonly _tag: "Edited" } }> = [
      { frame: 2, message: { _tag: "Edited" } },
    ]
    const modelAt = Replay.prepare({ component: Edited, initialProps: {}, events: edits })
    expect(yield* modelAt(1)).toEqual({ at: 0 })
    expect(yield* Effect.flip(modelAt(3))).toMatchObject({ _tag: "ReplayError", frame: 3, issued: "reads" })
  }),
)

it("takes in a view's reads only what a view can use", () => {
  const Changing = Video.view({
    name: "Changing",
    // @ts-expect-error A view has no messages to send when the moment changes.
    reads: { time: { owner: Video.Time, onChange: () => 42 } },
    view: (h) => h.group(),
  })
  expect(Changing).toBeDefined()
})
