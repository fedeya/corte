import { expect, it } from "@effect/vitest"
import { expectTypeOf } from "vitest"
import { Atom } from "effect/reactivity"
import { Component, UiAtom, UiSchema } from "effect/ui"
import { Duration, Effect, Option, Result, Schema } from "effect"
import { assets } from "../../../examples/hello-video/settings.ts"
import {
  Assets,
  Captions,
  Cut,
  Film,
  Moment,
  Replay,
  type Scene,
  Speech,
  Text,
  Transition,
  Video,
  VideoUI,
} from "corte-video"
import * as Shots from "../src/internal/shots.ts"
import { services } from "../../../tests/support.ts"

const viewport = { width: 40, height: 24 }

const texts = (node: Scene.Node): ReadonlyArray<string> =>
  node._tag === "Group" ? node.children.flatMap(texts) : node._tag === "Text" ? [node.text] : []

const Line = (h: Video.H, text: string) =>
  h.label
    .geometry({ at: { x: 0, y: 10 }, anchor: { y: "baseline" } })
    .style({ fontSize: 8, fill: "#FFFFFF" })
    .children(text)

// Where a moment is in its stretch, counted in frames so a test reads whole numbers: its frame, of
// how many the stretch lasts.
const frames = (now: Video.Now) => `${Video.frame(now)}/${Math.round((now.age + now.remaining) * now.fps)}`

// A component that reads the moment, and takes none.
const Clock = Video.view({
  name: "Clock",
  props: Schema.Struct({ label: Schema.String }),
  reads: { time: Video.Time },
  view: (h) => Line(h, `${h.props.label} ${frames(h.reads.time)}`),
})

// A moment of a stretch a second long at ten frames a second, at one of its frames.
const moment = (frame: number) => Video.makeNow({ age: frame / 10, length: "1 second", fps: 10 })

// One that never reads the moment: its windows, and the readers and helpers in them, do.
const Reel = Video.view({
  name: "Reel",
  view: (h) =>
    h.group(
      Clock(h, { key: "shot", props: { label: "shot" } }),
      Video.during(h, { key: "late", start: "0.2 seconds", length: "0.3 seconds" }, (now) =>
        h.group(
          Clock(h, { props: { label: "late" } }),
          Line(h, `helper ${Video.frame(now)} beat ${Moment.toFrame(now.at, now.fps)}`),
          Video.during(h, { key: "inner", start: "0.1 seconds" }, () => Clock(h, { props: { label: "inner" } })),
        ),
      ),
    ),
})

const format = { width: 40, height: 24, fps: 10 }

it.effect("shares the shot's moment, and each window's, with the components below", () =>
  Effect.gen(function* () {
    const film = Film.make({
      video: format,
      fonts: assets.fonts,
      timeline: () =>
        Effect.gen(function* () {
          yield* Film.shot(Reel, Effect.sleep("0.4 seconds"), { key: "a" })
          yield* Film.shot(Reel, Effect.sleep("0.8 seconds"), { key: "b" })
        }),
    })
    const prepared = yield* Film.prepare(film, undefined)
    const at = (frame: number) =>
      prepared.sceneAt(Film.FrameIndex.make(frame)).pipe(Effect.map((scene) => texts(scene.root)))

    // Before the window opens, and after it closes, nothing in it is drawn.
    expect(yield* at(4)).toEqual(["shot 0/8"])
    expect(yield* at(9)).toEqual(["shot 5/8"])
    // Inside it, age and what remains count from where it opens; the film's moment doesn't move.
    expect(yield* at(7)).toEqual(["shot 3/8", "late 1/3", "helper 1 beat 7", "inner 0/2"])
    expect(yield* at(2)).toEqual(["shot 2/4", "late 0/3", "helper 0 beat 2"])
  }).pipe(Effect.provide(services)),
)

it.effect("opens and closes a window on the film's moments, on the frames they fall in, wherever its shot is", () =>
  Effect.gen(function* () {
    const Marked = Video.view({
      name: "Marked",
      props: Schema.Struct({ opens: Moment.Moment, closes: Moment.Moment }),
      view: (h) => {
        const { opens, closes } = h.props
        return h.group(
          Video.during(h, { key: "line", start: opens, end: closes }, (now) =>
            h.group(Clock(h, { props: { label: "line" } }), Line(h, `film ${Moment.toFrame(now.at, now.fps)}`)),
          ),
          Video.during(h, { key: "two", start: opens, length: "0.2 seconds" }, () =>
            Clock(h, { props: { label: "two" } }),
          ),
          // Its first frame, whenever it's drawn.
          Video.at(h, { key: "first", start: opens, end: closes, age: 0 }, (now) =>
            Line(h, `first ${frames(now)} film ${Moment.toFrame(now.at, now.fps)}`),
          ),
        )
      },
    })
    const film = Film.make({
      video: format,
      fonts: assets.fonts,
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
    const prepared = yield* Film.prepare(film, undefined)
    const at = (frame: number) =>
      prepared.sceneAt(Film.FrameIndex.make(frame)).pipe(Effect.map((scene) => texts(scene.root)))
    // Open from the frame 1.35 s falls in, up to the frame 1.65 s falls in, which a window that
    // starts there would open on.
    expect(yield* at(12)).toEqual(["first 0/3 film 13"])
    expect(yield* at(13)).toEqual(["line 0/3", "film 13", "two 0/2", "first 0/3 film 13"])
    expect(yield* at(15)).toEqual(["line 2/3", "film 15", "first 0/3 film 13"])
    expect(yield* at(16)).toEqual(["first 0/3 film 13"])

    // Two that open alike, one lasting 0.2 s and one closing 0.2 s in, are two windows.
    const Twins = Video.view({
      name: "Twins",
      view: (h) =>
        h.group(
          Video.during(h, { start: "0.1 seconds", length: "0.2 seconds" }, (now) =>
            Line(h, `lasts ${Video.frame(now)}`),
          ),
          Video.during(h, { start: "0.1 seconds", end: "0.2 seconds" }, (now) => Line(h, `closes ${Video.frame(now)}`)),
        ),
    })
    const twins = (frame: number) =>
      Effect.map(
        VideoUI.prerender(
          Video.view({ name: "TwinsAt", view: (h) => Video.at(h, { now: moment(frame) }, () => Twins(h, {})) }),
          {},
          viewport,
        ),
        ({ scene }) => texts(scene.root),
      )
    expect(yield* twins(1)).toEqual(["lasts 0", "closes 0"])
    expect(yield* twins(2)).toEqual(["lasts 1"])

    // A clock set off the film's grid: 0.2 s in at 1.25 s, in the film's frame 12. A window opening
    // at 1.3 s, in frame 13, isn't open yet, and is half a frame in at 1.35 s.
    const offGrid = (
      frame: number,
      seconds: number,
      window: Video.Window = { start: Moment.makeUnsafe(Duration.seconds(1.3)), length: "0.2 seconds" },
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
                    age: frame / 10,
                    length: "3 seconds",
                    fps: 10,
                    at: Moment.makeUnsafe(Duration.seconds(seconds)),
                  }),
                },
                () => Video.during(h, window, (now) => Line(h, `open ${Video.frame(now)}`)),
              ),
          }),
          {},
          viewport,
        ),
        ({ scene }) => texts(scene.root),
      )
    expect(yield* offGrid(2, 1.25)).toEqual([])
    expect(yield* offGrid(3, 1.35)).toEqual(["open 0.5"])
    // Opening half a frame into its first frame and closing 0.3 s into the stretch, a window is open
    // on frames 1 and 2, and not on 3, its end, though it's two and a half frames from where it opened.
    const closing: Video.Window = { start: Moment.makeUnsafe(Duration.seconds(1.1)), end: "0.3 seconds" }
    expect(yield* offGrid(0, 1.05, closing)).toEqual([])
    expect(yield* offGrid(1, 1.15, closing)).toEqual(["open 0.5"])
    expect(yield* offGrid(2, 1.25, closing)).toEqual(["open 1.5"])
    expect(yield* offGrid(3, 1.35, closing)).toEqual([])

    const mark = Moment.zero
    const line = { start: mark, end: mark, text: "a line" }
    const Typed = Video.view({
      name: "Typed",
      view: (h) =>
        h.group(
          // Spans and moments at either end, and a range with fields of its own.
          Video.at(h, { start: "0 seconds", end: mark, age: 0 }, () => h.group()),
          Video.during(h, { start: mark, end: "3 seconds" }, () => h.group()),
          Video.during(h, line, () => h.group()),
        ),
    })
    expect(Typed).toBeDefined()
  }).pipe(Effect.provide(services)),
)

it.effect("draws a whole film from the moment and the fonts, with no props", () =>
  Effect.gen(function* () {
    const Measured = Video.view({
      name: "Measured",
      reads: { time: Video.Time, fonts: Video.Fonts },
      view: (h) =>
        Line(
          h,
          `${Video.frame(h.reads.time)} ${Result.getOrThrow(Text.layout("corte", { fonts: h.reads.fonts, fontSize: 10 })).width > 0 ? "measured" : "unmeasured"}`,
        ),
    })
    const whole = Film.make({
      video: format,
      fonts: assets.fonts,
      timeline: () => Film.shot(Measured, Effect.void, { length: "0.6 seconds" }),
    })
    const prepared = yield* Film.prepare(whole, undefined)
    expect(texts((yield* prepared.sceneAt(Film.FrameIndex.make(3))).root)).toEqual(["3 measured"])
  }).pipe(Effect.provide(services)),
)

it.effect("draws at a moment of its own, whatever the moment around it", () =>
  Effect.gen(function* () {
    const Callback = Video.view({
      name: "Callback",
      reads: { time: Video.Time },
      view: (h) =>
        h.group(
          Line(h, `here ${Video.frame(h.reads.time)}`),
          // Another stretch of the same film, three seconds on, four seconds into it: a window in it
          // counts from its moment, and its film's moment is where that stretch is.
          Video.at(h, { key: "then", start: "3 seconds", length: "6 seconds", age: 4 }, (now) =>
            h.group(
              Clock(h, { props: { label: "then" } }),
              Line(h, `global ${Moment.toFrame(now.at, now.fps)}`),
              Video.during(h, { key: "late", start: "3 seconds" }, (late) => Line(h, `late ${Video.frame(late)}`)),
            ),
          ),
        ),
    })
    const whole = Film.make({
      video: format,
      fonts: assets.fonts,
      timeline: () => Film.shot(Callback, Effect.void, { length: "0.6 seconds" }),
    })
    const prepared = yield* Film.prepare(whole, undefined)
    expect(texts((yield* prepared.sceneAt(Film.FrameIndex.make(3))).root)).toEqual([
      "here 3",
      "then 40/60",
      "global 70",
      "late 10",
    ])

    // A moment of its own needs nothing above it: a film inside the film keeps its own time.
    const now = Video.makeNow({ age: 0, length: "3 seconds", fps: 10 })
    const Root = Video.view({
      name: "Root",
      view: (h) => Video.at(h, { key: "reel", now }, () => Clock(h, { props: { label: "reel" } })),
    })
    expect(texts((yield* VideoUI.prerender(Root, {}, viewport)).scene.root)).toEqual(["reel 0/30"])
    // A moment that can't be is refused when it's drawn.
    // @ts-expect-error A rate of 0 isn't a frame rate: it doesn't compile, and it's refused when drawn.
    const stopped: Video.Now = { ...now, fps: 0 }
    const Broken = Video.view({
      name: "Broken",
      view: (h) => Video.at(h, { now: stopped }, () => Clock(h, { props: { label: "never" } })),
    })
    expect((yield* Effect.flip(VideoUI.prerender(Broken, {}, viewport))).message).toContain("fps")
  }).pipe(Effect.provide(services)),
)

it.effect("lands a window drawn at a frame's age, and a held pose, on that frame at any rate", () =>
  Effect.gen(function* () {
    // At 11 and 29 frames a second a frame isn't a whole number of flicks, the film's unit of time:
    // an age counted to the nearest one can fall a flick short of the frame it names.
    for (const fps of [11, 29, 30, 30_000 / 1001]) {
      const rate = Moment.FrameRate.make(fps)
      const Jump = Video.view({
        name: "Jump",
        reads: { time: Video.Time },
        view: (h) => {
          const now = h.reads.time
          // The pose of each whole second, held from the frame that second falls in.
          const held = Video.posterize(now, { rate: 1 })
          return h.group(
            Line(h, `pose ${Moment.toFrame(held.at, now.fps)}`),
            ...Array.from({ length: 40 }, (_, frame) =>
              // The shot as it is `frame` frames in, whenever it's drawn.
              Video.at(h, { key: `at-${frame}`, age: frame / now.fps }, (then) => {
                const start = Moment.fromFrameUnsafe(frame, then.fps)
                return Line(
                  h,
                  `${Video.frame(then)} ${Moment.toFrame(then.at, then.fps)} ${Video.within(then, { start })}`,
                )
              }),
            ),
          )
        },
      })
      const prepared = yield* Film.prepare(
        Film.make({
          video: { ...format, fps },
          fonts: assets.fonts,
          timeline: () => Film.shot(Jump, Effect.void, { length: "3 seconds" }),
        }),
        undefined,
      )
      for (const drawn of [0, 7, 20, 30]) {
        const [pose, ...jumps] = texts((yield* prepared.sceneAt(Film.FrameIndex.make(drawn))).root)
        const second = Moment.makeUnsafe(Duration.seconds(Math.floor(drawn / fps + 1e-9)))
        expect(pose, `${fps} fps, frame ${drawn}`).toBe(`pose ${Moment.toFrame(second, rate)}`)
        expect(jumps, `${fps} fps, frame ${drawn}`).toEqual(
          Array.from({ length: 40 }, (_, frame) => `${frame} ${frame} true`),
        )
      }
    }
  }).pipe(Effect.provide(services)),
)

it.effect("draws a component under the shared values it's given, by key", () =>
  Effect.gen(function* () {
    const once = yield* VideoUI.prerender(Clock, { label: "once" }, viewport, { shared: [[Video.Time, moment(4)]] })
    expect(texts(once.scene.root)).toEqual(["once 4/10"])
    // A list built before the call keeps which key is which when it's `as const`.
    const given = [[Video.Time, moment(5)]] as const
    const built = yield* VideoUI.prerender(Clock, { label: "built" }, viewport, { shared: given })
    expect(texts(built.scene.root)).toEqual(["built 5/10"])

    const { fonts } = yield* Assets.load(assets, { fps: 10, width: 40 })
    const copied = { families: fonts.families, defaultFamily: fonts.defaultFamily }
    expectTypeOf(copied).not.toExtend<Video.Fonts>()
    const Measured = Video.view({
      name: "Measured",
      reads: { fonts: Video.Fonts },
      view: (h) => Line(h, String(Result.getOrThrow(Text.layout("AV", { fonts: h.reads.fonts, fontSize: 100 })).width)),
    })
    const measured = yield* VideoUI.prerender(Measured, {}, viewport, { shared: [[Video.Fonts, fonts]] })
    const width = Result.getOrThrow(Text.layout("AV", { fonts, fontSize: 100 })).width
    expect(width).toBeLessThan(
      Result.getOrThrow(Text.layout("A", { fonts, fontSize: 100 })).width +
        Result.getOrThrow(Text.layout("V", { fonts, fontSize: 100 })).width -
        5,
    )
    expect(texts(measured.scene.root)).toEqual([String(width)])

    // A component's Model comes back from under the owners.
    const Counter = Video.component({
      name: "Counter",
      props: Schema.Struct({ from: Schema.Int }),
      model: Schema.Struct({ count: Schema.Int }),
      message: Schema.Never,
      reads: { time: Video.Time },
    }).make({
      init: ({ props }) => ({ count: props.from }),
      update: {},
      view: (h, { count }) => Line(h, `${count} at ${Video.frame(h.reads.time)}`),
    })
    const counted = yield* VideoUI.prerender(Counter, { from: 3 }, viewport, { shared: [[Video.Time, moment(2)]] })
    expect([texts(counted.scene.root), counted.model]).toEqual([["3 at 2"], { count: 3 }])

    // A failure names the component's own path, as drawn alone, not the owners above it.
    const Boom = Video.view({
      name: "Boom",
      reads: { time: Video.Time },
      view: (h) => {
        if (h.reads.time.age > 0.2) throw new Error("boom")
        return Line(h, "fine")
      },
    })
    const failed = yield* Effect.flip(VideoUI.prerender(Boom, {}, viewport, { shared: [[Video.Time, moment(3)]] }))
    expect(failed.reason).toMatchObject({ _tag: "ComponentFailedError", path: "/Boom" })

    // Each value is decoded with its key's Schema before anything is drawn.
    const refused = yield* Effect.flip(
      // @ts-expect-error A rate of 0 isn't a frame rate: it doesn't compile, and it's refused when decoded.
      VideoUI.prerender(Clock, { label: "never" }, viewport, { shared: [[Video.Time, { ...moment(0), fps: 0 }]] }),
    )
    expect(refused.reason).toMatchObject({ _tag: "InvalidSharedValueError", key: "Video.Time" })
    expect(refused.message).toContain("The value given for Video.Time isn't one it takes")

    const count = UiAtom.share(Atom.make(0), { name: "Count", schema: Schema.Int })
    const Counted = Video.view({ name: "Counted", reads: { count }, view: (h) => Line(h, `${h.reads.count}`) })
    const PanelMessage = UiSchema.TaggedEnum({ Opened: {} })
    const Panel = Component.sharedKey({
      name: "PanelProvider",
      schema: Schema.Boolean,
      message: PanelMessage,
      receives: ["Opened"],
    })
    const Paneled = Video.view({ name: "Paneled", reads: { panel: Panel }, view: (h) => Line(h, `${h.reads.panel}`) })
    const misuses = [
      // @ts-expect-error It reads the moment, which it isn't given.
      VideoUI.prerender(Clock, { label: "alone" }, viewport),
      // @ts-expect-error A moment's key takes a moment.
      VideoUI.prerender(Clock, { label: "wrong" }, viewport, { shared: [[Video.Time, fonts]] }),
      // @ts-expect-error An atom's key reads its atom, from a registry: it can't be given a value.
      VideoUI.prerender(Counted, {}, viewport, { shared: [[count, 5]] }),
      // @ts-expect-error A key whose owner receives messages needs that owner, which a value isn't.
      VideoUI.prerender(Paneled, {}, viewport, { shared: [[Panel, true]] }),
      // @ts-expect-error Mounted, it reads only what it's under, and nothing's above it.
      VideoUI.mount(Clock, { label: "live" }, viewport),
    ]
    expect(misuses).toHaveLength(5)
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("gives the moment a film gives a view, the film's or a shot's", () =>
  Effect.gen(function* () {
    const Day = Video.view({ name: "Day", view: (h) => h.group() })
    const Night = Video.view({ name: "Night", view: (h) => h.group() })
    const Which = Video.view({
      name: "Which",
      reads: { time: Video.Time, cut: Cut.Cut },
      view: (h) => {
        const night = Option.exists(Cut.at(h.reads.cut, h.reads.time.at), Cut.is(Night))
        return Line(h, `${frames(h.reads.time)} ${night ? "night" : "day"}`)
      },
    })
    const layout = yield* Film.layout(
      Effect.gen(function* () {
        yield* Film.shot(Day, Effect.sleep("0.3 seconds"))
        yield* Film.shot(Night, Effect.sleep("0.5 seconds"))
      }),
    )
    const cut = Cut.fromTiming(layout.timing, Moment.FrameRate.make(10))
    const seconds = (value: number) => Moment.makeUnsafe(`${value} seconds`)

    // The film's moment, as a caption has it.
    const once = (at: Moment.Moment) =>
      Effect.map(
        VideoUI.prerender(Which, {}, viewport, {
          shared: [
            [Video.Time, Option.getOrThrow(Cut.time(cut, at))],
            [Cut.Cut, cut],
          ],
        }),
        ({ scene }) => texts(scene.root),
      )
    expect(yield* once(seconds(0.2))).toEqual(["2/8 day"])
    expect(yield* once(seconds(0.3))).toEqual(["3/8 night"])
    // The night shot's, counted from its first frame, as its view has it.
    const night = yield* Effect.fromOption(Cut.find(cut, Night))
    const shot = Option.getOrThrow(Cut.time(cut, seconds(0.5), { shot: night }))
    expect(shot).toMatchObject({ age: 0.2, remaining: 0.3, fps: 10 })
    expect(Cut.time(seconds(0.5), { shot: night })(cut)).toEqual(Option.some(shot))
    const { fonts } = yield* Assets.load(assets, { fps: 10, width: 40 })
    const all = yield* VideoUI.prerender(Which, {}, viewport, {
      shared: [
        [Video.Time, shot],
        [Video.Fonts, fonts],
        [Cut.Cut, cut],
      ],
    })
    expect(texts(all.scene.root)).toEqual(["2/5 night"])

    // None past the film's last frame, as `Cut.at` gives, and for a shot this cut doesn't have.
    expect(Option.isNone(Cut.time(cut, seconds(0.8)))).toBe(true)
    expect(Option.isNone(Cut.time(cut, seconds(0.8), { shot: night }))).toBe(true)
    expect(Option.isNone(Cut.time(cut, seconds(0.5), { shot: { ...night, key: "elsewhere" } }))).toBe(true)

    // Assigning frames requires a real rate, and a forged cut is refused at the shared state boundary.
    // @ts-expect-error A bare number is not a Moment.FrameRate.
    expect(() => Cut.fromTiming(layout.timing, 29.97)).toThrow("30000 / 1001")
    const refused = yield* Effect.flip(
      VideoUI.prerender(Which, {}, viewport, {
        shared: [
          [Video.Time, shot],
          // @ts-expect-error 29.97 isn't a frame rate: it doesn't compile, and it's refused when decoded.
          [Cut.Cut, { ...cut, fps: 29.97 }],
        ],
      }),
    )
    expect(refused.reason).toMatchObject({ _tag: "InvalidSharedValueError", key: "Cut.Cut" })
    // @ts-expect-error Without the cut, it doesn't compile: it reads it.
    expect(VideoUI.prerender(Which, {}, viewport, { shared: [[Video.Time, shot]] })).toBeDefined()
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("draws each shot of a film alone as the film draws it, on every frame it's on", () =>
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
          return h.group
            .geometry({ at: { x: Video.frame(now), y: 0 } })
            .children(Line(h, `${name} ${frames(now)} ${now.at.flicks} on ${on}`))
        },
      })
    const A = Probe("A")
    const B = Probe("B")
    const C = Probe("C")
    const Stage = Component.sharedKey({ name: "StageProvider", schema: Schema.Struct({ title: Schema.String }) })
    // Its title comes from inside it, from the value its shot shares.
    const Title = Video.view({
      name: "Title",
      reads: { stage: Stage, time: Video.Time },
      view: (h) => Line(h, `${h.reads.stage.title} ${frames(h.reads.time)}`),
    })
    const Staged = Video.view({ name: "Staged", view: (h) => h.group(Title(h, {})) })
    // Lengths between frames, a fade and a wipe, a shot that shares, and a last shot.
    const timeline = () =>
      Effect.gen(function* () {
        yield* Film.shot(A, Effect.sleep("0.31 seconds"))
        yield* Film.shot(B, Effect.sleep("0.47 seconds"), { transition: Transition.fade("0.2 seconds") })
        yield* Film.shot(Staged, Effect.as(Effect.sleep("0.23 seconds"), { title: "Act I" }), { shares: Stage })
        yield* Film.shot(C, Effect.sleep("0.55 seconds"), { transition: Transition.wipe("0.1 seconds") })
      })
    const prepared = yield* Film.prepare(Film.make({ video: { ...viewport, fps }, fonts: assets.fonts, timeline }))
    const views = [A, B, C, Staged]
    // The frames a transition blends, where the film draws two shots.
    const blending = new Set(
      prepared.shots.flatMap(({ transition }) =>
        transition === undefined
          ? []
          : Array.from({ length: transition.durationInFrames }, (_, index) => transition.startFrame + index),
      ),
    )
    const json = (node: Scene.Node) => JSON.stringify(node)
    const has = (node: Scene.Node, wanted: string): boolean =>
      json(node) === wanted || (node._tag === "Group" && node.children.some((child) => has(child, wanted)))
    const differ: Array<string> = []
    let blended = 0
    for (const shot of prepared.shots) {
      // Each shot's key is its view's name here.
      const view = views.find(({ definition }) => definition.name === shot.key)
      if (view === undefined) {
        differ.push(`${shot.key}: no view`)
        continue
      }
      for (let frame = 0; frame < shot.durationInFrames; frame++) {
        const at = shot.startFrame + frame
        const film = yield* prepared.sceneAt(Film.FrameIndex.make(at))
        const alone = yield* Film.still(prepared, view, { at: Duration.seconds(frame / fps) })
        // Elsewhere the shot alone is the frame; over a transition, it's in it, under the blend.
        const same = blending.has(at) ? has(film.root, json(alone.root)) : json(film.root) === json(alone.root)
        if (blending.has(at)) blended++
        if (!same) differ.push(`${shot.key} ${frame}: ${texts(film.root).join()} | ${texts(alone.root).join()}`)
      }
    }
    expect(blended).toBeGreaterThan(0)
    expect(differ).toEqual([])

    // A shot the film doesn't have, a key of another view's shot, a moment before the shot, past it or
    // past any end: each says what's wrong.
    const unknown = yield* Effect.flip(Film.still(prepared, Probe("D")))
    expect(unknown.message).toBe("The film has no shot of D. Its shots: A, B, Staged, C")
    const elsewhere = yield* Effect.flip(Film.still(prepared, A, { key: "C" }))
    expect(elsewhere.message).toBe('The shot "C" is a shot of C, not of A')
    const past = yield* Effect.flip(Film.still(prepared, C, { at: "10 seconds" }))
    expect(past).toMatchObject({ reason: { _tag: "OutsideShotError", key: "C" } })
    expect(past).not.toHaveProperty(["reason", "meant"])
    // C starts 1.01 s in: 1.2 s, counted from the film's start, is C's, and the error asks if that was meant.
    const counted = yield* Effect.flip(Film.still(prepared, C, { at: "1.2 seconds" }))
    expect(counted).toMatchObject({ reason: { _tag: "OutsideShotError", key: "C", meant: expect.any(Number) } })
    expect(counted.message).toContain("did you mean its frame")
    const before = yield* Effect.flip(Film.still(prepared, C, { at: Duration.seconds(-0.1) }))
    expect(before).toMatchObject({ reason: { _tag: "OutsideShotError", key: "C" } })
    const never = yield* Effect.flip(Film.still(prepared, C, { at: Duration.infinity }))
    expect(never).toMatchObject({ reason: { _tag: "OutsideShotError", key: "C" } })
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("finds a view's shot as corte frame --shot does: keyed by its name, else its first", () =>
  Effect.gen(function* () {
    const Title = Video.view({
      name: "Title",
      props: Schema.Struct({ text: Schema.String }),
      reads: { time: Video.Time },
      view: (h) => {
        const { text } = h.props
        return Line(h, `${text} ${Video.frame(h.reads.time)}`)
      },
    })
    const Plain = Video.view({ name: "Plain", view: (h) => Line(h, "plain") })
    // The view's first shot is keyed "night"; the one keyed by its name comes after.
    const timeline = () =>
      Effect.gen(function* () {
        yield* Film.shot(Title, Effect.as(Effect.sleep("0.5 seconds"), { text: "Night" }), { key: "night" })
        yield* Film.shot(Title, Effect.as(Effect.sleep("0.5 seconds"), { text: "Day" }))
        yield* Film.shot(Plain, Effect.sleep("0.3 seconds"), { key: "first" })
        yield* Film.shot(Plain, Effect.sleep("0.3 seconds"), { key: "second" })
      })
    const prepared = yield* Film.prepare(Film.make({ video: format, fonts: assets.fonts, timeline }))
    const title = prepared.shots.find(({ key }) => key === "Title")
    expect(title).toBeDefined()

    // With no key, the shot keyed by the view's name, as `--shot Title` finds it.
    const day = yield* Film.still(prepared, Title, { at: "0.2 seconds" })
    expect(texts(day.root)).toEqual(["Day 2"])
    const night = yield* Film.still(prepared, Title, { key: "night" })
    expect(texts(night.root)).toEqual(["Night 0"])
    // With none keyed by its name, the view's first.
    const first = yield* Film.still(prepared, Plain)
    const film = yield* prepared.sceneAt(Film.FrameIndex.make(10))
    expect(JSON.stringify(first.root)).toBe(JSON.stringify(film.root))

    // `--shot` and a render's `shot` ask by key alone, and a key names one shot: a view's name that
    // is no shot's key finds none, so a second shot of the view never changes which one a command draws.
    const keyed = (key: string) => Effect.map(Shots.findShot(prepared, key), (shot) => shot.key)
    expect(yield* keyed("Title")).toBe("Title")
    expect(yield* keyed("night")).toBe("night")
    const guessed = yield* Effect.flip(keyed("Plain"))
    expect(guessed.reason).toMatchObject({ _tag: "UnknownShotError", asked: { _tag: "Key", key: "Plain" } })
    expect(guessed.message).toBe(
      'The film has no shot "Plain". Its shots: "night" (Title), Title, "first" (Plain), "second" (Plain)',
    )

    // `Cut.find` picks the same shots.
    const cut = Cut.fromTiming((yield* Film.layout(timeline())).timing, Moment.FrameRate.make(10))
    const found = Cut.find(cut, Title)
    expect(Cut.find(Title)(cut)).toEqual(found)
    expect(Cut.find(Title, { key: "night" })(cut)).toEqual(Cut.find(cut, Title, { key: "night" }))
    expect(Cut.at(Moment.zero)(cut)).toEqual(Cut.at(cut, Moment.zero))
    expect(Option.map(found, ({ key, props }) => [key, props])).toEqual(Option.some(["Title", { text: "Day" }]))
    expect(Option.map(Cut.find(cut, Title, { key: "night" }), ({ key }) => key)).toEqual(Option.some("night"))
    expect(Option.map(Cut.find(cut, Plain), ({ key }) => key)).toEqual(Option.some("first"))
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("starts a caption clock at its cue and keeps the film moment", () =>
  Effect.gen(function* () {
    const Caption = Video.view({
      name: "Caption",
      props: Captions.Cue,
      reads: { time: Video.Time },
      view: (h) => {
        const caption = h.props
        const now = h.reads.time
        return Line(h, `${caption.text} ${now.age}/${now.remaining} at ${Moment.toSeconds(now.at)}`)
      },
    })
    // A voice that says anything in a tenth of a second of silence.
    class Voice extends Speech.Voice<Voice>()("time/Voice") {}
    const hush = Voice.toLayer({
      speak: (lines) =>
        Effect.succeed(lines.map(() => Speech.wav({ sampleRate: 48_000, channels: [new Float32Array(4800)] }))),
    })
    const whole = Film.make({
      video: format,
      fonts: assets.fonts,
      timeline: () =>
        Film.shot(
          Reel,
          Effect.gen(function* () {
            yield* Effect.sleep("0.2 seconds")
            yield* Voice.say("hi")
            yield* Effect.sleep("0.5 seconds")
          }),
        ),
      captions: { view: Caption, linger: "0.3 seconds" },
    }).pipe(Film.provide(hush))
    const prepared = yield* Film.prepare(whole, undefined)
    const at = (frame: number) =>
      Effect.map(prepared.sceneAt(Film.FrameIndex.make(frame)), (scene) => texts(scene.root))
    expect(yield* at(5)).toContain("hi 0.3/0.1 at 0.5")
    expect(yield* at(2)).toContain("hi 0/0.4 at 0.2")
    expect(yield* at(6)).not.toContainEqual(expect.stringContaining("hi "))
  }).pipe(Effect.provide(services)),
)

it.effect("hands burned-in captions the film's cut, to style one by the shot it's over", () =>
  Effect.gen(function* () {
    const Day = Video.view({ name: "Day", view: (h) => h.group() })
    const Night = Video.view({ name: "Night", view: (h) => h.group() })
    const Caption = Video.view({
      name: "Caption",
      props: Captions.Cue,
      reads: { time: Video.Time, cut: Cut.Cut },
      view: (h) => {
        const caption = h.props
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
    const whole = Film.make({
      video: format,
      fonts: assets.fonts,
      timeline: () =>
        Effect.gen(function* () {
          yield* Film.shot(Day, Effect.andThen(Voice.say("hi", { wait: false }), Effect.sleep("0.3 seconds")))
          yield* Film.shot(Night, Effect.sleep("0.5 seconds"))
        }),
      captions: { view: Caption },
    }).pipe(Film.provide(hush))
    const prepared = yield* Film.prepare(whole, undefined)
    const at = (frame: number) =>
      Effect.map(prepared.sceneAt(Film.FrameIndex.make(frame)), (scene) => texts(scene.root))
    expect(yield* at(1)).toContain("hi over Day")
    expect(yield* at(4)).toContain("hi over Night, in gold")
    const cut = Cut.fromLayout(prepared.layout, prepared.video.fps)
    // A shot is told by its view, typed by the view's name.
    expectTypeOf(Option.filter(Cut.at(cut, cut.end), Cut.is(Night))).toEqualTypeOf<
      Option.Option<Cut.Shot & { readonly view: "Night" }>
    >()
    // @ts-expect-error A view's name alone cannot stand in for a component.
    Cut.is({ definition: { name: "Nigth" } })
    // @ts-expect-error Every view in the list must be a component.
    Cut.isAnyOf([Day, { definition: { name: "Nigth" } }])
    // A caption reads what an overlay reads and takes the cue as props.
    const Mood = Component.sharedKey({ name: "MoodProvider", schema: Schema.String })
    const Moody = Video.view({
      name: "Moody",
      props: Captions.Cue,
      reads: { mood: Mood },
      view: (h) => {
        const caption = h.props
        return Line(h, `${h.reads.mood} ${caption.text}`)
      },
    })
    const Sized = Video.view({
      name: "Sized",
      props: Schema.Struct({ caption: Captions.Cue, size: Schema.Finite }),
      view: (h) => {
        const { caption, size } = h.props
        return Line(h, `${caption.text} ${size}`)
      },
    })
    const misuses: Array<Captions.Options> = [
      // @ts-expect-error The film supplies no MoodProvider.
      { view: Moody },
      // @ts-expect-error The film supplies no size prop.
      { view: Sized },
      // @ts-expect-error A length needs a unit.
      { linger: 2 },
    ]
    expect(misuses).toHaveLength(3)
    const Mapped = Video.view({
      name: "Mapped",
      props: Captions.Cue,
      view: (h) => Sized(h, { props: { caption: h.props, size: 44 } }),
    })
    const erased: Component.Mountable<Captions.Cue, never> = Mapped
    // @ts-expect-error A host-independent child may belong to another vocabulary.
    const untyped: Captions.Options = { view: erased }
    expect(untyped.view).toBe(Mapped)
    const sized = yield* VideoUI.prerender(
      Mapped,
      { text: "hi", startFrame: Film.FrameIndex.make(0), endFrame: Film.FrameIndex.make(3) },
      viewport,
    )
    expect(texts(sized.scene.root)).toEqual(["hi 44"])
  }).pipe(Effect.provide(services)),
)

it.effect("reads the moment where there is one, and goes without where there isn't", () =>
  Effect.gen(function* () {
    const Maybe = Video.view({
      name: "Maybe",
      reads: { time: { owner: Video.Time, optional: true } },
      view: (h) => Line(h, h.reads.time === undefined ? "still" : `frame ${Video.frame(h.reads.time)}`),
    })
    expect(texts((yield* VideoUI.prerender(Maybe, {}, viewport)).scene.root)).toEqual(["still"])
    const shared = { shared: [[Video.Time, moment(5)]] } as const
    expect(texts((yield* VideoUI.prerender(Maybe, {}, viewport, shared)).scene.root)).toEqual(["frame 5"])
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
  const given = VideoUI.prerender(Reel, {}, viewport, { shared: [[Video.Time, moment(0)]] })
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
          // Half speed: the same stretch of the film, drawn at half its age.
          Video.at(h, { age: now.age / 2 }, (slow) => Line(h, `slow ${Video.frame(slow)}`)),
          // Two windows with no key: each is keyed by where it opens.
          Video.during(h, { length: "0.3 seconds" }, () => Line(h, "first")),
          Video.during(h, { start: "0.3 seconds" }, () => Line(h, "then")),
        )
      },
    })
    const whole = Film.make({
      video: format,
      fonts: assets.fonts,
      timeline: () => Film.shot(Slow, Effect.void, { length: "0.6 seconds" }),
    })
    const prepared = yield* Film.prepare(whole, undefined)
    expect(texts((yield* prepared.sceneAt(Film.FrameIndex.make(5))).root)).toEqual(["slow 2.5", "then"])
  }).pipe(Effect.provide(services)),
)

it.effect("refuses to replay an edit that reads shared state, typed", () =>
  Effect.gen(function* () {
    const Edited = Video.component({
      name: "Edited",
      model: Schema.Struct({ at: Schema.Finite }),
      message: Schema.TaggedStruct("Edited", {}),
      reads: { time: Video.Time },
    }).make({ init: () => ({ at: 0 }), update: ($) => ({ at: $.reads.time.age }), view: (h) => h.group() })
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
