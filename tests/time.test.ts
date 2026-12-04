import { BunServices } from "@effect/platform-bun"
import { expect, it } from "@effect/vitest"
import { expectTypeOf } from "vitest"
import { Atom } from "effect/reactivity"
import { Component, UiAtom } from "effect/ui"
import { Duration, Effect, Option, Schema } from "effect"
import { assets } from "../examples/hello-video/settings.ts"
import { Assets, Captions, Composition, Cut, Film, Moment, Replay, type Scene, Speech, Video, VideoUI } from "corte"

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
const Reel = Video.view({
  name: "Reel",
  view: (h) =>
    h.group(
      Clock(h, { key: "shot", props: { label: "shot" } }),
      Video.during(h, { key: "late", from: 2, durationInFrames: 3 }, (now) =>
        h.group(
          Clock(h, { props: { label: "late" } }),
          Line(h, `helper ${now.frame} beat ${Moment.toFrame(now.at, now.fps)}`),
          Video.during(h, { key: "inner", from: 1 }, () => Clock(h, { props: { label: "inner" } })),
        ),
      ),
    ),
})

const format = { width: 40, height: 24, fps: 10 }

it.effect("shares the shot's moment, and each window's, with the components below", () =>
  Effect.gen(function* () {
    const film = Film.composition({
      video: format,
      assets,
      timeline: () =>
        Effect.gen(function* () {
          yield* Film.shot(Reel, Effect.sleep("0.4 seconds"), { key: "a" })
          yield* Film.shot(Reel, Effect.sleep("0.8 seconds"), { key: "b" })
        }),
    })
    const prepared = yield* Composition.prepare(film, undefined)
    const at = (frame: number) =>
      prepared.sceneAt(Composition.FrameIndex.make(frame)).pipe(Effect.map((scene) => texts(scene.root)))

    // Before the window opens, and after it closes, nothing in it is drawn.
    expect(yield* at(4)).toEqual(["shot 0/8"])
    expect(yield* at(9)).toEqual(["shot 5/8"])
    // Inside it, frames and length count from where it opens; the film's frame doesn't move.
    expect(yield* at(7)).toEqual(["shot 3/8", "late 1/3", "helper 1 beat 7", "inner 0/2"])
    expect(yield* at(2)).toEqual(["shot 2/4", "late 0/3", "helper 0 beat 2"])
  }).pipe(Effect.provide(BunServices.layer)),
)

it.effect("opens and closes a window on the film's moments, on the frames they fall in, wherever its shot is", () =>
  Effect.gen(function* () {
    const Marked = Video.view({
      name: "Marked",
      props: Schema.Struct({ opens: Moment.Moment, closes: Moment.Moment }),
      view: (h, { opens, closes }) =>
        h.group(
          Video.during(h, { key: "line", from: opens, until: closes }, (now) =>
            h.group(Clock(h, { props: { label: "line" } }), Line(h, `film ${Moment.toFrame(now.at, now.fps)}`)),
          ),
          Video.during(h, { key: "two", from: opens, durationInFrames: 2 }, () =>
            Clock(h, { props: { label: "two" } }),
          ),
          // Its first frame, whenever it's drawn.
          Video.at(h, { key: "first", from: opens, until: closes, frame: 0 }, (now) =>
            Line(h, `first ${now.frame}/${now.durationInFrames} film ${Moment.toFrame(now.at, now.fps)}`),
          ),
        ),
    })
    const film = Film.composition({
      video: format,
      assets,
      timeline: () =>
        Effect.gen(function* () {
          yield* Film.shot(Reel, Effect.sleep("1 second"))
          yield* Film.shot(
            Marked,
            Effect.gen(function* () {
              // Between frames: 1.35 s is in frame 13, and 1.65 s in frame 16.
              yield* Effect.sleep("0.35 seconds")
              const opens = yield* Film.now
              yield* Effect.sleep("0.3 seconds")
              const closes = yield* Film.now
              yield* Effect.sleep("0.5 seconds")
              return { opens, closes }
            }),
          )
        }),
    })
    const prepared = yield* Composition.prepare(film, undefined)
    const at = (frame: number) =>
      prepared.sceneAt(Composition.FrameIndex.make(frame)).pipe(Effect.map((scene) => texts(scene.root)))
    // Open from the frame 1.35 s falls in, on every frame that starts before 1.65 s.
    expect(yield* at(12)).toEqual(["first 0/4 film 13"])
    expect(yield* at(13)).toEqual(["line 0/4", "film 13", "two 0/2", "first 0/4 film 13"])
    expect(yield* at(16)).toEqual(["line 3/4", "film 16", "first 0/4 film 13"])
    expect(yield* at(17)).toEqual(["first 0/4 film 13"])

    // Two that open alike, one lasting two frames and one closing at frame 2, are two windows.
    const Twins = Video.view({
      name: "Twins",
      view: (h) =>
        h.group(
          Video.during(h, { from: 1, durationInFrames: 2 }, (now) => Line(h, `lasts ${now.frame}`)),
          Video.during(h, { from: 1, until: 2 }, (now) => Line(h, `closes ${now.frame}`)),
        ),
    })
    const twins = (frame: number) =>
      Effect.map(
        VideoUI.prerender(
          Video.view({
            name: "TwinsAt",
            view: (h) =>
              Video.at(h, { now: Video.makeNow({ frame, durationInFrames: 10, fps: 10 }) }, () => Twins(h, {})),
          }),
          {},
          viewport,
        ),
        ({ scene }) => texts(scene.root),
      )
    expect(yield* twins(1)).toEqual(["lasts 0", "closes 0"])
    expect(yield* twins(2)).toEqual(["lasts 1"])

    // A clock set off the film's grid: frame 2 at 1.25 s, in the film's frame 12. A window opening at
    // 1.3 s, in frame 13, isn't open yet, and is half a frame in at 1.35 s.
    const offGrid = (
      frame: number,
      seconds: number,
      window: Video.Window = { from: Moment.makeUnsafe(Duration.seconds(1.3)), durationInFrames: 2 },
    ) =>
      Effect.map(
        VideoUI.prerender(
          Video.view({
            name: "OffGrid",
            view: (h) =>
              Video.at(
                h,
                {
                  now: Video.makeNow({
                    frame,
                    durationInFrames: 30,
                    fps: 10,
                    at: Moment.makeUnsafe(Duration.seconds(seconds)),
                  }),
                },
                () => Video.during(h, window, (now) => Line(h, `open ${now.frame}`)),
              ),
          }),
          {},
          viewport,
        ),
        ({ scene }) => texts(scene.root),
      )
    expect(yield* offGrid(2, 1.25)).toEqual([])
    expect(yield* offGrid(3, 1.35)).toEqual(["open 0.5"])
    // Opening half a frame into its frame 0 and closing at its frame 3, a window is open on frames 1
    // and 2, and not on 3, its `until`, though it's two and a half frames from where it opened.
    const closing = { from: Moment.makeUnsafe(Duration.seconds(1.1)), until: 3 }
    expect(yield* offGrid(0, 1.05, closing)).toEqual([])
    expect(yield* offGrid(1, 1.15, closing)).toEqual(["open 0.5"])
    expect(yield* offGrid(2, 1.25, closing)).toEqual(["open 1.5"])
    expect(yield* offGrid(3, 1.35, closing)).toEqual([])

    const moment = Moment.zero
    const maybe: number | undefined = undefined
    const Typed = Video.view({
      name: "Typed",
      view: (h) =>
        h.group(
          // @ts-expect-error a window closes at a moment or lasts some frames, not both
          Video.during(h, { from: moment, until: moment, durationInFrames: 3 }, () => h.group()),
          Video.at(h, { from: 0, until: moment, frame: 0 }, () => h.group()),
          // Frames and moments at either end, and options that may be undefined.
          Video.during(h, { from: moment, until: 30 }, () => h.group()),
          Video.during(h, { key: undefined, from: undefined, durationInFrames: maybe }, () => h.group()),
        ),
    })
    expect(Typed).toBeDefined()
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
              Line(h, `global ${Moment.toFrame(now.at, now.fps)}`),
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
    const now = Video.makeNow({ frame: 0, durationInFrames: 30, fps: 10 })
    const Root = Video.view({
      name: "Root",
      view: (h) => Video.at(h, { key: "reel", now }, () => Clock(h, { props: { label: "reel" } })),
    })
    expect(texts((yield* VideoUI.prerender(Root, {}, viewport)).scene.root)).toEqual(["reel 0/30"])
    // A moment that can't be is refused when it's drawn.
    const Broken = Video.view({
      name: "Broken",
      view: (h) => Video.at(h, { now: { ...now, fps: 0 } }, () => Clock(h, { props: { label: "never" } })),
    })
    expect((yield* Effect.flip(VideoUI.prerender(Broken, {}, viewport))).message).toContain("fps")
  }).pipe(Effect.provide(BunServices.layer)),
)

it.effect("renders and mounts a component under the shared values it's given, by key", () =>
  Effect.gen(function* () {
    const moment = (frame: number) => Video.makeNow({ frame, durationInFrames: 10, fps: 10 })
    const once = yield* VideoUI.prerender(Clock, { label: "once" }, viewport, { shared: [[Video.Time, moment(4)]] })
    expect(texts(once.scene.root)).toEqual(["once 4/10"])

    const live = yield* VideoUI.mount(Clock, { label: "live" }, viewport, { shared: [[Video.Time, moment(0)]] })
    expect(texts((yield* live.capture()).scene.root)).toEqual(["live 0/10"])
    expect(texts((yield* live.capture({ shared: [[Video.Time, moment(7)]] })).scene.root)).toEqual(["live 7/10"])
    // The same moment again draws the same frame.
    expect(texts((yield* live.capture({ shared: [[Video.Time, moment(7)]] })).scene.root)).toEqual(["live 7/10"])
    expect(texts((yield* live.capture({ props: { label: "edited" } })).scene.root)).toEqual(["edited 7/10"])

    const { fonts } = yield* Assets.load(assets, { fps: 10, width: 40 })
    const Measured = Video.view({
      name: "Measured",
      reads: { fonts: Video.Fonts },
      view: (h) => Line(h, `${Math.round(Video.textWidth(h.reads.fonts, "corte", 10))}`),
    })
    const measured = yield* VideoUI.prerender(Measured, {}, viewport, { shared: [[Video.Fonts, fonts]] })
    expect(Number(texts(measured.scene.root)[0])).toBeGreaterThan(0)

    // A component's Model comes back from under the owners, mounted or not.
    const Counter = Video.component({
      name: "Counter",
      props: Schema.Struct({ from: Schema.Int }),
      model: Schema.Struct({ count: Schema.Int }),
      message: Schema.Never,
      reads: { time: Video.Time },
    }).make({
      init: ({ props }) => ({ count: props.from }),
      update: {},
      view: (h, { count }) => Line(h, `${count} at ${h.reads.time.frame}`),
    })
    const counted = yield* VideoUI.prerender(Counter, { from: 3 }, viewport, { shared: [[Video.Time, moment(2)]] })
    expect([texts(counted.scene.root), counted.model]).toEqual([["3 at 2"], { count: 3 }])
    const counting = yield* VideoUI.mount(Counter, { from: 5 }, viewport, { shared: [[Video.Time, moment(1)]] })
    expect((yield* counting.capture({ shared: [[Video.Time, moment(6)]] })).model).toEqual({ count: 5 })

    // Each value is decoded with its key's Schema before anything is drawn.
    const refused = yield* Effect.flip(
      VideoUI.prerender(Clock, { label: "never" }, viewport, { shared: [[Video.Time, { ...moment(0), fps: 0 }]] }),
    )
    expect(refused.reason).toMatchObject({ _tag: "InvalidSharedValueError", key: "Video.Time" })
    expect(refused.message).toContain("The value given for Video.Time isn't one it takes")

    const count = UiAtom.share(Atom.make(0), { name: "Count", schema: Schema.Int })
    const Counted = Video.view({ name: "Counted", reads: { count }, view: (h) => Line(h, `${h.reads.count}`) })
    const misuses = [
      // @ts-expect-error It reads the moment, which it isn't given.
      VideoUI.prerender(Clock, { label: "alone" }, viewport),
      // @ts-expect-error A moment's key takes a moment.
      VideoUI.prerender(Clock, { label: "wrong" }, viewport, { shared: [[Video.Time, fonts]] }),
      // @ts-expect-error An atom's key reads its atom, from a registry: it can't be given a value.
      VideoUI.prerender(Counted, {}, viewport, { shared: [[count, 5]] }),
      // @ts-expect-error A capture gives only the keys the mount was given.
      live.capture({ shared: [[Video.Fonts, fonts]] }),
    ]
    expect(misuses).toHaveLength(4)
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
)

it.effect("draws a component that reads the cut alone, at the moment the film gives it", () =>
  Effect.gen(function* () {
    const Day = Video.view({ name: "Day", view: (h) => h.group() })
    const Night = Video.view({ name: "Night", view: (h) => h.group() })
    const Which = Video.view({
      name: "Which",
      reads: { time: Video.Time, cut: Cut.Cut },
      view: (h) => {
        const night = Option.exists(Cut.at(h.reads.cut, h.reads.time.at), Cut.is(Night))
        return Line(h, `${h.reads.time.frame}/${h.reads.time.durationInFrames} ${night ? "night" : "day"}`)
      },
    })
    const layout = yield* Film.layout(
      Effect.gen(function* () {
        yield* Film.shot(Day, Effect.sleep("0.3 seconds"))
        yield* Film.shot(Night, Effect.sleep("0.5 seconds"))
      }),
    )
    const cut = Cut.fromTiming(layout.timing, 10)
    const seconds = (value: number) => Moment.makeUnsafe(`${value} seconds`)

    // The film's moment, as a caption has it.
    const once = (at: Moment.Moment) =>
      Effect.map(
        VideoUI.prerender(Which, {}, viewport, {
          shared: [
            [Video.Time, Cut.time(cut, at)],
            [Cut.Cut, cut],
          ],
        }),
        ({ scene }) => texts(scene.root),
      )
    expect(yield* once(seconds(0.2))).toEqual(["2/8 day"])
    expect(yield* once(seconds(0.3))).toEqual(["3/8 night"])
    // The night shot's, counted from its first frame, as its view has it.
    const night = yield* Effect.fromOption(Cut.find(cut, Night))
    const shot = Cut.time(cut, seconds(0.5), { shot: night })
    expect(shot).toMatchObject({ frame: 2, durationInFrames: 5, fps: 10 })
    expect(Cut.time(seconds(0.5), { shot: night })(cut)).toEqual(shot)
    // With the fonts too.
    const { fonts } = yield* Assets.load(assets, { fps: 10, width: 40 })
    const all = yield* VideoUI.prerender(Which, {}, viewport, {
      shared: [
        [Video.Time, shot],
        [Video.Fonts, fonts],
        [Cut.Cut, cut],
      ],
    })
    expect(texts(all.scene.root)).toEqual(["2/5 night"])

    // Mounted, each capture moves the moment under the same cut.
    const live = yield* VideoUI.mount(Which, {}, viewport, {
      shared: [
        [Video.Time, Cut.time(cut, seconds(0))],
        [Cut.Cut, cut],
      ],
    })
    expect(texts((yield* live.capture()).scene.root)).toEqual(["0/8 day"])
    expect(texts((yield* live.capture({ shared: [[Video.Time, Cut.time(cut, seconds(0.6))]] })).scene.root)).toEqual([
      "6/8 night",
    ])

    // A cut at a rate no film has is refused, naming its key.
    const refused = yield* Effect.flip(
      VideoUI.prerender(Which, {}, viewport, {
        shared: [
          [Video.Time, Cut.time(cut, seconds(0))],
          [Cut.Cut, Cut.fromTiming(layout.timing, 29.97)],
        ],
      }),
    )
    expect(refused.reason).toMatchObject({ _tag: "InvalidSharedValueError", key: "Cut.Cut" })
    // @ts-expect-error Without the cut, it doesn't compile: it reads it.
    expect(VideoUI.prerender(Which, {}, viewport, { shared: [[Video.Time, shot]] })).toBeDefined()
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
)

it.effect("gives each shot alone, on every frame, the moment the film gives it", () =>
  Effect.gen(function* () {
    const fps = 30
    // A view that says its moment and the shot the cut has on screen.
    const Probe = <const Name extends string>(name: Name) =>
      Video.view({
        name,
        reads: { time: Video.Time, cut: Cut.Cut },
        view: (h) => {
          const now = h.reads.time
          const on = Option.match(Cut.at(h.reads.cut, now.at), { onNone: () => "none", onSome: ({ view }) => view })
          return Line(h, `${name} ${now.frame}/${now.durationInFrames} ${now.at.flicks} on ${on}`)
        },
      })
    const A = Probe("A")
    const B = Probe("B")
    const C = Probe("C")
    const Stage = Component.sharedKey({ name: "StageProvider", schema: Schema.Struct({ title: Schema.String }) })
    const Staged = Video.view({
      name: "Staged",
      reads: { time: Video.Time, stage: Stage },
      view: (h) => Line(h, `Staged ${h.reads.stage.title} ${h.reads.time.frame}/${h.reads.time.durationInFrames}`),
    })
    // Lengths between frames, a transition, a shot that shares, and a last shot.
    const timeline = () =>
      Effect.gen(function* () {
        yield* Film.shot(A, Effect.sleep("0.31 seconds"))
        yield* Film.shot(B, Effect.sleep("0.47 seconds"), { enter: { kind: "fade", over: "0.2 seconds" } })
        yield* Film.shot(Staged, Effect.as(Effect.sleep("0.23 seconds"), { title: "Act I" }), { shares: Stage })
        yield* Film.shot(C, Effect.sleep("0.55 seconds"))
      })
    const prepared = yield* Composition.prepare(Film.composition({ video: { ...viewport, fps }, assets, timeline }))
    const cut = Cut.fromTiming((yield* Film.layout(timeline())).timing, fps)
    const alone = (said: string, at: Moment.Moment) => {
      if (said.startsWith("Staged")) {
        const shot = Option.getOrThrow(Cut.find(cut, Staged))
        const now = Cut.time(cut, at, { shot })
        return VideoUI.prerender(Staged, {}, viewport, {
          shared: [
            [Video.Time, now],
            [Stage, { title: "Act I" }],
          ],
        })
      }
      const view = said.startsWith("A") ? A : said.startsWith("B") ? B : C
      const shot = Option.getOrThrow(Cut.find(cut, view))
      return VideoUI.prerender(view, {}, viewport, {
        shared: [
          [Video.Time, Cut.time(cut, at, { shot })],
          [Cut.Cut, cut],
        ],
      })
    }
    const differ: Array<string> = []
    let drawn = 0
    for (let frame = 0; frame < prepared.video.durationInFrames; frame++) {
      const at = Moment.fromFrameUnsafe(frame, fps)
      // The film's own moment is a caption's.
      expect(Cut.time(cut, at)).toMatchObject({ frame, durationInFrames: prepared.video.durationInFrames })
      for (const said of texts((yield* prepared.sceneAt(Composition.FrameIndex.make(frame))).root)) {
        drawn++
        const own = texts((yield* alone(said, at)).scene.root).join()
        if (own !== said) differ.push(`${frame}: the film "${said}", alone "${own}"`)
      }
    }
    // Both shots over the transition are drawn on its frames.
    expect(drawn).toBeGreaterThan(prepared.video.durationInFrames)
    expect(differ).toEqual([])
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
)

it.effect("hands burned-in captions the film's moment", () =>
  Effect.gen(function* () {
    const Caption = Video.view({
      name: "Caption",
      props: Schema.Struct({ caption: Captions.Active }),
      reads: { time: Video.Time },
      view: (h, { caption }) => Line(h, `${caption.text} at ${h.reads.time.frame}`),
    })
    // A voice that says anything in a tenth of a second of silence.
    class Voice extends Speech.Voice<Voice>()("time/Voice") {}
    const hush = Voice.toLayer({
      speak: (lines) =>
        Effect.succeed(lines.map(() => Speech.wav({ sampleRate: 48_000, channels: [new Float32Array(4800)] }))),
    })
    const whole = Film.composition({
      video: format,
      assets,
      timeline: () => Film.shot(Reel, Effect.andThen(Voice.say("hi", { wait: false }), Effect.sleep("0.6 seconds"))),
      captions: { draw: VideoUI.overlay(Caption) },
    }).pipe(Composition.provide(hush))
    const prepared = yield* Composition.prepare(whole, undefined)
    expect(texts((yield* prepared.sceneAt(Composition.FrameIndex.make(1))).root)).toContain("hi at 1")
  }).pipe(Effect.provide(BunServices.layer)),
)

it.effect("hands burned-in captions the film's cut, to style one by the shot it's over", () =>
  Effect.gen(function* () {
    const Day = Video.view({ name: "Day", view: (h) => h.group() })
    const Night = Video.view({ name: "Night", view: (h) => h.group() })
    const Caption = Video.view({
      name: "Caption",
      props: Schema.Struct({ caption: Captions.Active }),
      reads: { time: Video.Time, cut: Cut.Cut },
      view: (h, { caption }) => {
        const shot = Cut.at(h.reads.cut, h.reads.time.at)
        const over = Option.match(shot, { onNone: () => "nothing", onSome: ({ view }) => view })
        const night = Option.exists(shot, Cut.is(Night))
        return Line(h, `${caption.text} over ${over}${night ? ", in gold" : ""}`)
      },
    })
    // Half a second of speech, said across the cut.
    class Voice extends Speech.Voice<Voice>()("time/Voice") {}
    const hush = Voice.toLayer({
      speak: (lines) =>
        Effect.succeed(lines.map(() => Speech.wav({ sampleRate: 48_000, channels: [new Float32Array(24_000)] }))),
    })
    // What each caption is drawn with, to draw another caption with.
    const frames: Array<Captions.CaptionFrame> = []
    const draw = VideoUI.overlay(Caption)
    const whole = Film.composition({
      video: format,
      assets,
      timeline: () =>
        Effect.gen(function* () {
          yield* Film.shot(Day, Effect.andThen(Voice.say("hi", { wait: false }), Effect.sleep("0.3 seconds")))
          yield* Film.shot(Night, Effect.sleep("0.5 seconds"))
        }),
      captions: {
        draw: (caption, at) => {
          frames.push(at)
          return draw(caption, at)
        },
      },
    }).pipe(Composition.provide(hush))
    const prepared = yield* Composition.prepare(whole, undefined)
    const at = (frame: number) =>
      Effect.map(prepared.sceneAt(Composition.FrameIndex.make(frame)), (scene) => texts(scene.root))
    expect(yield* at(1)).toContain("hi over Day")
    expect(yield* at(4)).toContain("hi over Night, in gold")
    const [frame] = frames
    if (frame === undefined) return yield* Effect.die("no caption was drawn")
    // A shot is told by its view, typed by the view's name.
    expectTypeOf(Option.filter(Cut.at(frame.cut, frame.cut.end), Cut.is(Night))).toEqualTypeOf<
      Option.Option<Cut.Placement & { readonly view: "Night" }>
    >()
    // A caption reads what a shot's view reads, and takes the caption alone unless it's mapped.
    const Mood = Component.sharedKey({ name: "MoodProvider", schema: Schema.String })
    const Moody = Video.view({
      name: "Moody",
      props: Schema.Struct({ caption: Captions.Active }),
      reads: { mood: Mood },
      view: (h, { caption }) => Line(h, `${h.reads.mood} ${caption.text}`),
    })
    const Sized = Video.view({
      name: "Sized",
      props: Schema.Struct({ caption: Captions.Active, size: Schema.Finite }),
      view: (h, { caption, size }) => Line(h, `${caption.text} ${size}`),
    })
    // A composition's component is drawn with no film, so with no cut.
    const OnCut = Video.view({ name: "OnCut", reads: { cut: Cut.Cut }, view: (h) => Line(h, String(h.reads.cut.fps)) })
    const misuses = [
      // @ts-expect-error A caption reads only Video.Time, Video.Fonts and Cut.Cut.
      VideoUI.overlay(Moody),
      // @ts-expect-error A caption with props of its own needs them mapped from the caption.
      VideoUI.overlay(Sized),
      // @ts-expect-error A composition's component reads only Video.Time and Video.Fonts.
      VideoUI.composition({ video: { ...format, durationInFrames: 6 }, assets, component: OnCut }),
    ]
    expect(misuses).toHaveLength(3)
    const sized = yield* VideoUI.overlay(Sized, (caption) => ({ caption, size: 44 }))(
      { text: "hi", age: 0, remaining: 3 },
      frame,
    )
    expect(texts(sized.root)).toEqual(["hi 44"])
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
    const now = Video.makeNow({ frame: 5, durationInFrames: 10, fps: 10 })
    expect(texts((yield* VideoUI.prerender(Maybe, {}, viewport, { shared: [[Video.Time, now]] })).scene.root)).toEqual([
      "frame 5",
    ])
  }),
)

it("needs a moment above every reader and every window, before it runs", () => {
  // A reader has no moment to read without a Video.Time above it, nor has a window, to open.
  const orphans = [
    // @ts-expect-error It reads the moment, which it isn't given.
    VideoUI.prerender(Clock, { label: "orphan" }, viewport),
    // @ts-expect-error Its windows read the moment, which it isn't given.
    VideoUI.prerender(Reel, {}, viewport),
  ]
  expect(orphans).toHaveLength(2)
  // Given one, neither needs anything.
  const given = VideoUI.prerender(Reel, {}, viewport, {
    shared: [[Video.Time, Video.makeNow({ frame: 0, durationInFrames: 1, fps: 10 })]],
  })
  expectTypeOf(given).toExtend<Effect.Effect<unknown, unknown>>()
  // The key names the moment; only VideoUI, a window or `Video.at` provide one.
  expectTypeOf(Video.Time).not.toBeFunction()
})

it.effect("takes slow motion and unkeyed windows", () =>
  Effect.gen(function* () {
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
    const whole = VideoUI.composition({ video: { ...format, durationInFrames: 6 }, assets, component: Slow })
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
